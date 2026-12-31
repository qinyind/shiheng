import { sendNotification, setVapidDetails } from "web-push";
import { formatDateInTimeZone } from "./nutritionDomain.mjs";
import {
  DEFAULT_PUSH_DNS_TIMEOUT_MS,
  DEFAULT_PUSH_TIMEOUT_MS,
  validatePushEndpoint,
} from "./pushSecurity.mjs";

const MAX_DAILY_REMINDERS_HARD_CAP = 2;
const REMINDER_WINDOW_MINUTES = 20;

function parseHhMmToMinutes(hhmm) {
  const match = String(hhmm || "").match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function getLocalClock(now, timeZone = "Asia/Shanghai") {
  const dateStr = formatDateInTimeZone(now, timeZone);
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value || 0);
    const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
    return { dateStr, minutes: (hour % 24) * 60 + minute };
  } catch {
    return { dateStr, minutes: now.getUTCHours() * 60 + now.getUTCMinutes() };
  }
}

export function isWithinQuietHours(minutesNow, quietStart, quietEnd) {
  const start = parseHhMmToMinutes(quietStart);
  const end = parseHhMmToMinutes(quietEnd);
  if (start == null || end == null || start === end) return false;
  if (start < end) {
    return minutesNow >= start && minutesNow < end;
  }
  // Overnight quiet window (e.g. 22:00 - 08:00)
  return minutesNow >= start || minutesNow < end;
}

export function createWebPushSender({
  vapidPublicKey,
  vapidPrivateKey,
  vapidSubject,
  allowedHosts = [],
  lookup = undefined,
  dnsTimeoutMs = DEFAULT_PUSH_DNS_TIMEOUT_MS,
  timeoutMs = DEFAULT_PUSH_TIMEOUT_MS,
  sendNotificationImpl = sendNotification,
  setVapidDetailsImpl = setVapidDetails,
}) {
  if (!vapidPublicKey || !vapidPrivateKey) {
    return null;
  }
  setVapidDetailsImpl(vapidSubject || "mailto:admin@example.com", vapidPublicKey, vapidPrivateKey);
  const boundedTimeoutMs =
    Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_PUSH_TIMEOUT_MS;
  return async (subscription, payload) => {
    await validatePushEndpoint(subscription?.endpoint, {
      allowedHosts,
      lookup,
      dnsTimeoutMs,
    });
    await sendNotificationImpl(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
      },
      JSON.stringify(payload),
      { TTL: 3600, timeout: boundedTimeoutMs },
    );
  };
}

/**
 * Low-noise smart meal reminder scheduler:
 * - Hard limit: <= 2 pushes/day per user
 * - Checks DB before sending: automatically skips if that meal slot is already logged
 * - Respects quiet hours
 * - Automatically prunes stale subscriptions returning 410 Gone or 404 Not Found
 */
export class ReminderScheduler {
  constructor({ repository, pushSender = null, logger = console }) {
    this.repository = repository;
    this.pushSender = pushSender;
    this.logger = logger;
    this.timer = null;
  }

  start(intervalMs = 60_000) {
    if (this.timer) return;
    this.timer = setInterval(
      () => {
        this.tick().catch((error) => {
          this.logger?.error?.("ReminderScheduler tick failed:", error);
        });
      },
      Math.max(5_000, Number(intervalMs) || 60_000),
    );
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = new Date()) {
    const summary = {
      checked: 0,
      sent: 0,
      skippedLogged: 0,
      skippedLimit: 0,
      skippedQuiet: 0,
      cleanedSubscriptions: 0,
    };
    if (!this.pushSender) return summary;

    const rules = await this.repository.listEnabledReminderRules();
    for (const rule of rules) {
      summary.checked += 1;
      const clock = getLocalClock(now, rule.timezone || "Asia/Shanghai");

      if (isWithinQuietHours(clock.minutes, rule.quietStart, rule.quietEnd)) {
        summary.skippedQuiet += 1;
        continue;
      }

      const maxPerDay = Math.min(
        MAX_DAILY_REMINDERS_HARD_CAP,
        Math.max(0, Number(rule.maxPerDay) || 0),
      );
      const sameDay = rule.lastSentDate === clock.dateStr;
      let sentToday = sameDay ? Number(rule.sentCountToday || 0) : 0;
      const sentSlots =
        sameDay && Array.isArray(rule.sentSlotsToday) ? new Set(rule.sentSlotsToday) : new Set();

      if (sentToday >= maxPerDay) {
        summary.skippedLimit += 1;
        continue;
      }

      const candidates = [
        {
          slot: "lunch",
          hhmm: rule.lunchTime,
          title: "午餐记一笔",
          body: "拍张照或说一句，3 秒看清今日剩余热量与蛋白。",
        },
        {
          slot: "dinner",
          hhmm: rule.dinnerTime,
          title: "晚餐轻提醒",
          body: "还没记晚餐？点开「此刻吃什么」按剩余预算轻松收尾。",
        },
      ];

      for (const candidate of candidates) {
        if (sentToday >= maxPerDay) {
          summary.skippedLimit += 1;
          break;
        }
        if (sentSlots.has(candidate.slot)) continue;
        const targetMin = parseHhMmToMinutes(candidate.hhmm);
        if (targetMin == null) continue;
        if (clock.minutes < targetMin || clock.minutes >= targetMin + REMINDER_WINDOW_MINUTES)
          continue;

        if (rule.skipIfLogged) {
          const alreadyLogged = await this.repository.hasMealLoggedForSlot(
            rule.userId,
            clock.dateStr,
            candidate.slot,
          );
          if (alreadyLogged) {
            summary.skippedLogged += 1;
            continue;
          }
        }

        const subs = await this.repository.listPushSubscriptions(rule.userId);
        if (subs.length === 0) continue;

        let deliveredToAny = false;
        for (const sub of subs) {
          try {
            await this.pushSender(sub, {
              title: candidate.title,
              body: candidate.body,
              tag: `meal-meter-${candidate.slot}-${clock.dateStr}`,
              data: { url: "/?quickLog=1", slot: candidate.slot, date: clock.dateStr },
            });
            await this.repository.touchPushSubscriptionSent(rule.userId, sub.id);
            deliveredToAny = true;
          } catch (error) {
            const status = Number(error?.statusCode ?? error?.status ?? 0);
            if (status === 410 || status === 404 || error?.shouldPrune === true) {
              await this.repository.deletePushSubscriptionById(rule.userId, sub.id);
              summary.cleanedSubscriptions += 1;
            } else {
              this.logger?.error?.("Web Push delivery failed:", error);
            }
          }
        }

        if (deliveredToAny) {
          await this.repository.recordReminderSent(rule.userId, {
            date: clock.dateStr,
            slot: candidate.slot,
          });
          sentToday += 1;
          sentSlots.add(candidate.slot);
          summary.sent += 1;
        }
      }
    }

    return summary;
  }
}
