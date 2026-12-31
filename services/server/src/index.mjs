import { readConfig } from "./config.mjs";
import { PostgresRepository } from "./repository.mjs";
import { buildApp } from "./app.mjs";
import { ReminderScheduler, createWebPushSender } from "./reminderScheduler.mjs";

const config = readConfig();
const repository = new PostgresRepository(config.databaseURL, {
  poolMax: config.dbPoolMax,
  tokenTtlMs: config.tokenTtlDays * 86_400_000,
  tokenIdleTtlMs: config.tokenIdleTtlDays * 86_400_000,
  maxActiveDevicesPerUser: config.maxActiveDevicesPerUser,
  amapCacheMaxEntries: config.amapCacheMaxEntries,
});
await repository.initialize();

const pushSender = createWebPushSender({
  vapidPublicKey: config.vapidPublicKey,
  vapidPrivateKey: config.vapidPrivateKey,
  vapidSubject: config.vapidSubject,
  allowedHosts: config.pushAllowedHosts,
  timeoutMs: config.pushTimeoutMs,
});
const scheduler = new ReminderScheduler({ repository, pushSender });
if (pushSender) {
  scheduler.start(config.reminderPollIntervalMs);
}

const app = await buildApp({ config, repository });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    scheduler.stop();
    await app.close();
    await repository.close();
    process.exit(0);
  });
}

await app.listen({ host: "0.0.0.0", port: config.port });
