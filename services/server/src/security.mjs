import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scryptCallback);

// OWASP Password Storage Cheat Sheet minimum interactive scrypt parameters (N=2^14, r=8, p=1, 64B dkLen, 16B salt).
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;

export function createDeviceToken() {
  return `mm_${randomBytes(32).toString("base64url")}`;
}

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  const size = Math.max(a.length, b.length, 1);
  const paddedA = Buffer.alloc(size);
  const paddedB = Buffer.alloc(size);
  a.copy(paddedA);
  b.copy(paddedB);
  return timingSafeEqual(paddedA, paddedB) && a.length === b.length;
}

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_PASSPHRASE_MIN_LENGTH = 16;
export const PASSWORD_POLICY_HINT =
  "密码长度需为 12-128 位，且满足以下任一条件：(1) 包含大写字母、小写字母、数字、符号中至少 3 类且至少 6 个不同字符；(2) 不少于 16 位且包含至少 2 类字符和至少 8 个不同字符的口令";

export function validatePasswordPolicy(password) {
  const plain = String(password || "");
  if (plain.length < PASSWORD_MIN_LENGTH || plain.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `密码长度需为 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位。${PASSWORD_POLICY_HINT}`,
    };
  }
  if (plain.trim().length === 0) {
    return {
      ok: false,
      error: `密码不能仅包含空白字符。${PASSWORD_POLICY_HINT}`,
    };
  }
  let classes = 0;
  if (/[a-z]/.test(plain)) classes += 1;
  if (/[A-Z]/.test(plain)) classes += 1;
  if (/[0-9]/.test(plain)) classes += 1;
  if (/[^a-zA-Z0-9]/.test(plain)) classes += 1;

  const uniqueChars = new Set([...plain]).size;
  const meetsMixedClassRule = classes >= 3 && uniqueChars >= 6;
  const meetsPassphraseRule =
    plain.length >= PASSWORD_PASSPHRASE_MIN_LENGTH && classes >= 2 && uniqueChars >= 8;

  if (!meetsMixedClassRule && !meetsPassphraseRule) {
    return {
      ok: false,
      error: `密码强度不足。${PASSWORD_POLICY_HINT}`,
    };
  }
  return { ok: true, error: null };
}

export async function hashPassword(password) {
  const plain = String(password || "");
  const validation = validatePasswordPolicy(plain);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await scryptAsync(plain, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${Buffer.from(derived).toString("base64")}`;
}

export async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(N) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    N < 1024 ||
    r < 1 ||
    p < 1
  ) {
    return false;
  }
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || expected.length < 16) return false;
  const derived = await scryptAsync(String(password || ""), salt, expected.length, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
  const actual = Buffer.from(derived);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
