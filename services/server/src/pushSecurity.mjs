import { lookup as dnsLookup } from "node:dns/promises";
import net from "node:net";

export const MAX_PUSH_ENDPOINT_LENGTH = 2048;
export const DEFAULT_PUSH_DNS_TIMEOUT_MS = 3_000;
export const DEFAULT_PUSH_TIMEOUT_MS = 10_000;
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5;

/**
 * Built-in suffix allowlist for standard browser Web Push services:
 * - Chrome / Chromium / Android: Firebase Cloud Messaging (fcm.googleapis.com, legacy android.googleapis.com)
 * - Firefox: Mozilla Push Service (*.push.services.mozilla.com)
 * - Safari / iOS / macOS: Apple Push Notification service (*.push.apple.com)
 * - Edge / Windows: Windows Notification Services (*.notify.windows.com)
 */
export const DEFAULT_PUSH_ALLOWED_HOSTS = Object.freeze([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
]);

const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export class PushEndpointValidationError extends Error {
  constructor(message, { code = "INVALID_PUSH_ENDPOINT", shouldPrune = true } = {}) {
    super(message);
    this.name = "PushEndpointValidationError";
    this.code = code;
    this.shouldPrune = shouldPrune;
  }
}

function normalizeHostname(rawHostname) {
  const lower = String(rawHostname || "")
    .trim()
    .toLowerCase();
  if (!lower) return "";
  // Reject bracketed IPv6 literals or strings containing colons/whitespace.
  if (lower.includes("[") || lower.includes("]") || lower.includes(":") || /\s/.test(lower)) {
    return "";
  }
  const stripped = lower.endsWith(".") ? lower.slice(0, -1) : lower;
  if (!stripped || stripped.startsWith(".") || stripped.endsWith(".") || stripped.includes("..")) {
    return "";
  }
  if (net.isIP(stripped) !== 0) {
    return "";
  }
  const labels = stripped.split(".");
  if (labels.length < 2) {
    return "";
  }
  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) {
      return "";
    }
  }
  return stripped;
}

/**
 * Parse PUSH_ALLOWED_HOSTS env value (comma-separated string or string array)
 * into normalized domain suffixes.
 */
export function parsePushAllowedHosts(value) {
  if (value === undefined || value === null || value === "") {
    return [];
  }
  const rawItems = Array.isArray(value)
    ? value
    : String(value)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

  const normalized = [];
  const seen = new Set();
  for (const raw of rawItems) {
    const cleaned = String(raw || "")
      .trim()
      .replace(/^\.+/, "");
    const host = normalizeHostname(cleaned);
    if (!host) {
      throw new Error(`PUSH_ALLOWED_HOSTS 包含无效域名: ${raw}`);
    }
    if (!seen.has(host)) {
      seen.add(host);
      normalized.push(host);
    }
  }
  return normalized;
}

export function isHostAllowed(rawHostname, extraAllowedHosts = []) {
  const hostname = normalizeHostname(rawHostname);
  if (!hostname) return false;
  const allowlist = [
    ...DEFAULT_PUSH_ALLOWED_HOSTS,
    ...(Array.isArray(extraAllowedHosts) ? extraAllowedHosts : []),
  ];
  for (const rawAllowed of allowlist) {
    const allowed = normalizeHostname(String(rawAllowed || "").replace(/^\.+/, ""));
    if (!allowed) continue;
    if (hostname === allowed || hostname.endsWith(`.${allowed}`)) {
      return true;
    }
  }
  return false;
}

function parseIpv4Bytes(ip) {
  const parts = String(ip || "").split(".");
  if (parts.length !== 4) return null;
  const bytes = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}

function isPublicIpv4Bytes(bytes) {
  const [a, b, c] = bytes;
  // 0.0.0.0/8 (unspecified / this network)
  if (a === 0) return false;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return false;
  // 100.64.0.0/10 (CGNAT / RFC 6598)
  if (a === 100 && b >= 64 && b <= 127) return false;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return false;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return false;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return false;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return false;
  // 192.0.2.0/24 (TEST-NET-1 documentation)
  if (a === 192 && b === 0 && c === 2) return false;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return false;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return false;
  // 198.51.100.0/24 (TEST-NET-2 documentation)
  if (a === 198 && b === 51 && c === 100) return false;
  // 203.0.113.0/24 (TEST-NET-3 documentation)
  if (a === 203 && b === 0 && c === 113) return false;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return false;
  return true;
}

function parseIpv6Groups(rawIp) {
  const ip = String(rawIp || "")
    .trim()
    .toLowerCase();
  // Scoped / zone-indexed IPv6 addresses (e.g. fe80::1%eth0) are non-public.
  if (!ip || ip.includes("%")) return null;
  if (net.isIPv6(ip) === false) return null;

  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(":");
    const words = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes(".")) {
        // Embedded IPv4 tail is only valid as the final token of the address.
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4Bytes(token);
        if (!ipv4) return null;
        words.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        words.push(parseInt(token, 16));
      }
    }
    return words;
  };

  if (doubleColonParts.length === 1) {
    const words = parseSide(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPublicIpv6Groups(groups) {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // ::ffff:0:0/96 (IPv4-mapped IPv6) -> validate embedded IPv4
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPublicIpv4Bytes([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix) -> validate embedded IPv4
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPublicIpv4Bytes([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }

  // Only allow IPv6 Global Unicast (2000::/3).
  // This automatically blocks ::/128, ::1/128, fc00::/7 (ULA), fe80::/10 (link-local),
  // fec0::/10 (site-local), ff00::/8 (multicast), 100::/64 (discard), etc.
  if ((g0 & 0xe000) !== 0x2000) {
    return false;
  }

  // 2001:db8::/32 (documentation)
  if (g0 === 0x2001 && g1 === 0x0db8) return false;
  // 2001:0::/32 (Teredo tunneling)
  if (g0 === 0x2001 && g1 === 0x0000) return false;
  // 2001:2::/48 (benchmarking)
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0x0000) return false;
  // 2001:10::/28 and 2001:20::/28 (ORCHID / ORCHIDv2)
  if (g0 === 0x2001 && ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020)) return false;
  // 2002::/16 (6to4) -> validate embedded IPv4 in g1..g2
  if (g0 === 0x2002) {
    return isPublicIpv4Bytes([(g1 >> 8) & 0xff, g1 & 0xff, (g2 >> 8) & 0xff, g2 & 0xff]);
  }

  return true;
}

/**
 * Returns true strictly when `ip` is a valid, globally routable public IPv4 or IPv6 address.
 * Fails closed (returns false) for any unparseable, private, loopback, link-local, metadata,
 * CGNAT, multicast, unspecified, ULA, or IPv4-mapped private address.
 */
export function isPublicIpAddress(ip) {
  const trimmed = String(ip || "").trim();
  if (!trimmed) return false;

  const ipv4 = parseIpv4Bytes(trimmed);
  if (ipv4) {
    return isPublicIpv4Bytes(ipv4);
  }

  const ipv6 = parseIpv6Groups(trimmed);
  if (ipv6) {
    return isPublicIpv6Groups(ipv6);
  }

  return false;
}

async function resolveWithTimeout(lookupFn, hostname, timeoutMs) {
  let timer = null;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error("DNS lookup timed out");
        err.code = "ETIMEOUT";
        reject(err);
      }, timeoutMs);
    });
    return await Promise.race([
      Promise.resolve(lookupFn(hostname, { all: true, verbatim: true })),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Validate a Web Push subscription endpoint URL:
 * 1. Non-empty string, <= 2048 chars
 * 2. Valid URL with https: scheme, standard port 443, and no embedded userinfo credentials
 * 3. Non-IP hostname matching built-in push provider allowlist or configured extra allowed hosts
 * 4. DNS resolution succeeds within timeout and every resolved IP is globally routable public
 */
export async function validatePushEndpoint(
  endpoint,
  { allowedHosts = [], lookup = dnsLookup, dnsTimeoutMs = DEFAULT_PUSH_DNS_TIMEOUT_MS } = {},
) {
  if (typeof endpoint !== "string") {
    throw new PushEndpointValidationError("Push endpoint must be a string", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }
  const trimmed = endpoint.trim();
  if (!trimmed || trimmed.length > MAX_PUSH_ENDPOINT_LENGTH) {
    throw new PushEndpointValidationError("Push endpoint length is invalid", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PushEndpointValidationError("Push endpoint URL is malformed", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  if (parsed.protocol !== "https:") {
    throw new PushEndpointValidationError("Push endpoint must use HTTPS", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    throw new PushEndpointValidationError("Push endpoint must use standard port 443", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new PushEndpointValidationError("Push endpoint must not include credentials", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    throw new PushEndpointValidationError("Push endpoint hostname is invalid or an IP literal", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  if (!isHostAllowed(hostname, allowedHosts)) {
    throw new PushEndpointValidationError("Push endpoint host is not in allowlist", {
      code: "INVALID_PUSH_ENDPOINT",
      shouldPrune: true,
    });
  }

  let records;
  try {
    records = await resolveWithTimeout(lookup, hostname, dnsTimeoutMs);
  } catch {
    throw new PushEndpointValidationError("Push endpoint DNS resolution failed", {
      code: "PUSH_DNS_LOOKUP_FAILED",
      shouldPrune: false,
    });
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new PushEndpointValidationError("Push endpoint DNS returned no addresses", {
      code: "PUSH_DNS_LOOKUP_FAILED",
      shouldPrune: false,
    });
  }

  const addresses = [];
  for (const entry of records) {
    const addr = typeof entry === "string" ? entry : entry?.address;
    if (typeof addr !== "string" || !isPublicIpAddress(addr)) {
      throw new PushEndpointValidationError(
        "Push endpoint resolved to a non-public or invalid IP address",
        {
          code: "INVALID_PUSH_ENDPOINT",
          shouldPrune: true,
        },
      );
    }
    addresses.push(addr);
  }

  return {
    endpoint: trimmed,
    hostname,
    addresses,
  };
}
