import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/config.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  DEFAULT_PUSH_TIMEOUT_MS,
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  PushEndpointValidationError,
  isHostAllowed,
  isPublicIpAddress,
  parsePushAllowedHosts,
  validatePushEndpoint,
} from "../src/pushSecurity.mjs";
import { ReminderScheduler, createWebPushSender } from "../src/reminderScheduler.mjs";
import { MemoryRepository, PostgresRepository } from "../src/repository.mjs";

const publicLookup = async () => [{ address: "142.250.190.10", family: 4 }];

test("pushSecurity: protocol, port 443, credentials, length, and bare IP literal checks", async () => {
  await assert.rejects(
    validatePushEndpoint("http://fcm.googleapis.com/fcm/send/1", { lookup: publicLookup }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com:8443/fcm/send/1", { lookup: publicLookup }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint("https://user:secret@fcm.googleapis.com/fcm/send/1", {
      lookup: publicLookup,
    }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint("https://user@fcm.googleapis.com/fcm/send/1", { lookup: publicLookup }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint(`https://fcm.googleapis.com/${"x".repeat(2040)}`, {
      lookup: publicLookup,
    }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint("https://8.8.8.8/push", { lookup: publicLookup }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
  await assert.rejects(
    validatePushEndpoint("https://[2606:4700:4700::1111]/push", { lookup: publicLookup }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );

  // Explicit :443 on an allowlisted host is accepted
  const ok = await validatePushEndpoint("https://fcm.googleapis.com:443/fcm/send/1", {
    lookup: publicLookup,
  });
  assert.equal(ok.hostname, "fcm.googleapis.com");
});

test("pushSecurity: built-in provider suffix allowlist and PUSH_ALLOWED_HOSTS config extension", async () => {
  // Built-in providers: Chrome/FCM, Firefox/Mozilla, Safari/Apple, Edge/WNS
  assert.equal(isHostAllowed("fcm.googleapis.com"), true);
  assert.equal(isHostAllowed("android.googleapis.com"), true);
  assert.equal(isHostAllowed("updates.push.services.mozilla.com"), true);
  assert.equal(isHostAllowed("web.push.apple.com"), true);
  assert.equal(isHostAllowed("sg1.push.apple.com"), true);
  assert.equal(isHostAllowed("wns2-bl2p.notify.windows.com"), true);
  assert.equal(isHostAllowed("FCM.GOOGLEAPIS.COM."), true);

  // Suffix boundary and non-allowlisted domains
  assert.equal(isHostAllowed("evilfcm.googleapis.com"), false);
  assert.equal(isHostAllowed("fcm.googleapis.com.evil.com"), false);
  assert.equal(isHostAllowed("cli-proxy-api"), false);
  assert.equal(isHostAllowed("push.example.com"), false);
  assert.equal(isHostAllowed("push.example.com", ["push.example.com"]), true);
  assert.equal(isHostAllowed("eu.push.example.com", ["push.example.com"]), true);

  // Config parsing & validation
  const cfg = readConfig({ PUSH_ALLOWED_HOSTS: " .push.example.com , custom.push.vendor.org " });
  assert.deepEqual(cfg.pushAllowedHosts, ["push.example.com", "custom.push.vendor.org"]);
  assert.equal(cfg.pushTimeoutMs, DEFAULT_PUSH_TIMEOUT_MS);

  assert.throws(() => parsePushAllowedHosts("https://push.example.com"), /PUSH_ALLOWED_HOSTS/);
  assert.throws(() => parsePushAllowedHosts("127.0.0.1"), /PUSH_ALLOWED_HOSTS/);
  assert.throws(() => parsePushAllowedHosts("com"), /PUSH_ALLOWED_HOSTS/);
  assert.throws(() => parsePushAllowedHosts("*.example.com"), /PUSH_ALLOWED_HOSTS/);
  assert.throws(() => readConfig({ PUSH_REQUEST_TIMEOUT_MS: "500" }), /PUSH_REQUEST_TIMEOUT_MS/);
});

test("pushSecurity: IPv4 and IPv6 non-public range blocking and public IP acceptance", () => {
  const blockedIps = [
    // IPv4 non-public
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.254",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.0.1.1",
    "169.254.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6 non-public
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%eth0",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "2001::1",
    // IPv4-mapped IPv6 pointing to private/loopback/metadata
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:192.168.1.10",
    "::ffff:7f00:1",
    "64:ff9b::10.0.0.1",
    "2002:0a00:0001::1",
    // Unparseable
    "",
    "not-an-ip",
    "999.1.1.1",
  ];
  for (const ip of blockedIps) {
    assert.equal(isPublicIpAddress(ip), false, `Expected ${ip} to be blocked`);
  }

  const publicIps = [
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "142.250.190.10",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "::ffff:93.184.216.34",
  ];
  for (const ip of publicIps) {
    assert.equal(isPublicIpAddress(ip), true, `Expected ${ip} to be allowed`);
  }
});

test("pushSecurity: fails closed on DNS failure, timeout, empty result, mixed public+private, and unparseable IP", async () => {
  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com/fcm/send/1", {
      lookup: async () => {
        throw new Error("ENOTFOUND");
      },
    }),
    (err) =>
      err instanceof PushEndpointValidationError &&
      err.code === "PUSH_DNS_LOOKUP_FAILED" &&
      err.shouldPrune === false,
  );

  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com/fcm/send/1", {
      lookup: () => new Promise(() => {}),
      dnsTimeoutMs: 25,
    }),
    (err) =>
      err instanceof PushEndpointValidationError &&
      err.code === "PUSH_DNS_LOOKUP_FAILED" &&
      err.shouldPrune === false,
  );

  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com/fcm/send/1", {
      lookup: async () => [],
    }),
    (err) => err instanceof PushEndpointValidationError,
  );

  // Mixed public + private DNS records must be rejected and marked prunable
  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com/fcm/send/1", {
      lookup: async () => [
        { address: "142.250.190.10", family: 4 },
        { address: "10.0.0.9", family: 4 },
      ],
    }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );

  // Unparseable IP returned by lookup fails closed
  await assert.rejects(
    validatePushEndpoint("https://fcm.googleapis.com/fcm/send/1", {
      lookup: async () => [{ address: "invalid-ip-string", family: 4 }],
    }),
    (err) => err instanceof PushEndpointValidationError && err.shouldPrune === true,
  );
});

test("createWebPushSender & ReminderScheduler: re-validates at delivery time, passes bounded timeout, and prunes invalid legacy subscriptions", async () => {
  const repository = new MemoryRepository();
  const user = await createUserAccount({
    repository,
    username: "bob",
    password: "strong-password-1",
  });
  await repository.updateReminderRule(user.id, {
    enabled: true,
    maxPerDay: 2,
    lunchTime: "12:30",
    dinnerTime: "19:00",
    quietStart: "22:00",
    quietEnd: "08:00",
    skipIfLogged: false,
    timezone: "Asia/Shanghai",
  });

  // Seed legacy/compromised subscriptions directly in DB plus one valid subscription
  await repository.upsertPushSubscription(user.id, {
    endpoint: "http://cli-proxy-api:8317/v1",
    p256dh: "k-http",
    auth: "a-http",
  });
  await repository.upsertPushSubscription(user.id, {
    endpoint: "https://evil.internal.local/push",
    p256dh: "k-host",
    auth: "a-host",
  });
  await repository.upsertPushSubscription(user.id, {
    endpoint: "https://rebind.push.apple.com/sub/repointed",
    p256dh: "k-rebind",
    auth: "a-rebind",
  });
  const goodSub = await repository.upsertPushSubscription(user.id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/good-token",
    p256dh: "k-good",
    auth: "a-good",
  });

  const sentCalls = [];
  const pushSender = createWebPushSender({
    vapidPublicKey: "pub",
    vapidPrivateKey: "priv",
    vapidSubject: "mailto:test@example.com",
    timeoutMs: 10_000,
    setVapidDetailsImpl: () => {},
    lookup: async (hostname) => {
      if (hostname === "rebind.push.apple.com") {
        return [{ address: "127.0.0.1", family: 4 }];
      }
      return [{ address: "142.250.190.10", family: 4 }];
    },
    sendNotificationImpl: async (sub, payload, options) => {
      sentCalls.push({ sub, payload, options });
    },
  });

  const scheduler = new ReminderScheduler({ repository, pushSender, logger: { error() {} } });
  const summary = await scheduler.tick(new Date("2026-12-26T04:35:00Z")); // 12:35 Asia/Shanghai

  assert.equal(summary.sent, 1);
  assert.equal(summary.cleanedSubscriptions, 3);
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].sub.endpoint, goodSub.endpoint);
  assert.equal(sentCalls[0].options.timeout, 10_000);
  assert.equal(sentCalls[0].options.TTL, 3600);

  const remaining = await repository.listPushSubscriptions(user.id);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, goodSub.id);
});

test("MemoryRepository and PostgresRepository enforce per-user cap of 5 push subscriptions", async () => {
  // 1) MemoryRepository
  const memRepo = new MemoryRepository();
  const user1 = await createUserAccount({
    repository: memRepo,
    username: "cap-user-1",
    password: "strong-password-1",
  });
  const user2 = await createUserAccount({
    repository: memRepo,
    username: "cap-user-2",
    password: "strong-password-2",
  });

  for (let i = 1; i <= 6; i += 1) {
    await memRepo.upsertPushSubscription(user1.id, {
      endpoint: `https://fcm.googleapis.com/fcm/send/u1-${i}`,
      p256dh: `k${i}`,
      auth: `a${i}`,
    });
  }
  await memRepo.upsertPushSubscription(user2.id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/u2-1",
    p256dh: "k-u2",
    auth: "a-u2",
  });

  const u1Subs = await memRepo.listPushSubscriptions(user1.id);
  assert.equal(u1Subs.length, MAX_PUSH_SUBSCRIPTIONS_PER_USER);
  assert.equal(
    u1Subs.some((s) => s.endpoint.endsWith("/u1-1")),
    false,
    "Oldest subscription evicted",
  );
  assert.equal(
    u1Subs.some((s) => s.endpoint.endsWith("/u1-6")),
    true,
    "Newest subscription kept",
  );
  // Updating an existing endpoint does not evict another subscription
  await memRepo.upsertPushSubscription(user1.id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/u1-2",
    p256dh: "k2-updated",
    auth: "a2-updated",
  });
  assert.equal((await memRepo.listPushSubscriptions(user1.id)).length, 5);
  // Other user's subscriptions are untouched
  assert.equal((await memRepo.listPushSubscriptions(user2.id)).length, 1);

  // 2) PostgresRepository (verified via deterministic mock Drizzle transaction)
  const pgRepo = Object.create(PostgresRepository.prototype);
  const pgRows = [];
  let deletedCount = 0;
  let tick = 1_700_000_000_000;
  pgRepo.db = {
    async transaction(fn) {
      const tx = {
        insert() {
          return {
            values(val) {
              return {
                onConflictDoUpdate({ set }) {
                  return {
                    async returning() {
                      const existing = pgRows.find(
                        (r) => r.userId === val.userId && r.endpoint === val.endpoint,
                      );
                      if (existing) {
                        Object.assign(existing, set);
                        return [existing];
                      }
                      const created = {
                        ...val,
                        createdAt: new Date((tick += 1000)),
                        lastSentAt: null,
                      };
                      pgRows.push(created);
                      return [created];
                    },
                  };
                },
              };
            },
          };
        },
        select() {
          return {
            from() {
              return {
                where() {
                  return {
                    async orderBy() {
                      return [...pgRows]
                        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                        .map((r) => ({ id: r.id, createdAt: r.createdAt }));
                    },
                  };
                },
              };
            },
          };
        },
        delete() {
          return {
            async where() {
              // Remove oldest excess rows from pgRows (mirrors inArray(id, idsToDelete))
              const sortedDesc = [...pgRows].sort(
                (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
              );
              const removeIds = new Set(
                sortedDesc.slice(MAX_PUSH_SUBSCRIPTIONS_PER_USER).map((r) => r.id),
              );
              deletedCount += removeIds.size;
              for (let i = pgRows.length - 1; i >= 0; i -= 1) {
                if (removeIds.has(pgRows[i].id)) pgRows.splice(i, 1);
              }
            },
          };
        },
      };
      return fn(tx);
    },
  };

  for (let i = 1; i <= 6; i += 1) {
    await pgRepo.upsertPushSubscription("user-pg-1", {
      endpoint: `https://fcm.googleapis.com/fcm/send/pg-${i}`,
      p256dh: `k${i}`,
      auth: `a${i}`,
    });
  }
  assert.equal(pgRows.length, 5);
  assert.equal(deletedCount, 1);
  assert.equal(
    pgRows.some((r) => r.endpoint.endsWith("/pg-1")),
    false,
  );
  assert.equal(
    pgRows.some((r) => r.endpoint.endsWith("/pg-6")),
    true,
  );
});
