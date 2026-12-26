import pg from "pg";
import { hashToken } from "./security.mjs";

const schemaSQL = `
CREATE TABLE IF NOT EXISTS app_users (
  id uuid PRIMARY KEY,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_users (id, display_name)
VALUES ('00000000-0000-4000-8000-000000000001', '个人用户')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS device_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_created ON device_tokens(user_id, created_at);

CREATE TABLE IF NOT EXISTS user_states (
  user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 0,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO user_states (user_id)
VALUES ('00000000-0000-4000-8000-000000000001')
ON CONFLICT (user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS food_analyses (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  input_hash text NOT NULL,
  estimate jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, input_hash)
);

CREATE TABLE IF NOT EXISTS ai_daily_usage (
  device_id uuid NOT NULL REFERENCES device_tokens(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, usage_date)
);

CREATE TABLE IF NOT EXISTS ai_user_daily_usage (
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, usage_date)
);
`;

export const personalUserID = "00000000-0000-4000-8000-000000000001";

export class PostgresRepository {
  constructor(databaseURL) {
    this.pool = new pg.Pool({ connectionString: databaseURL, max: 10 });
    this.pool.on("error", (error) => {
      console.error("Postgres pool error:", error);
    });
  }

  async initialize() {
    await this.pool.query(schemaSQL);
  }

  async close() {
    await this.pool.end();
  }

  async createDevice({ id, userID, deviceName, token }) {
    await this.pool.query(
      "INSERT INTO device_tokens (id, user_id, device_name, token_hash) VALUES ($1, $2, $3, $4)",
      [id, userID, deviceName, hashToken(token)],
    );
  }

  async authenticate(token) {
    const result = await this.pool.query(
      `WITH auth AS (
         SELECT id, user_id, device_name, last_used_at
         FROM device_tokens
         WHERE token_hash = $1 AND revoked_at IS NULL
       ),
       touch AS (
         UPDATE device_tokens
         SET last_used_at = now()
         WHERE id IN (
           SELECT id FROM auth
           WHERE last_used_at IS NULL OR last_used_at < now() - interval '5 minutes'
         )
       )
       SELECT user_id AS "userID", id AS "deviceID", device_name AS "deviceName"
       FROM auth`,
      [hashToken(token)],
    );
    return result.rows[0] || null;
  }

  async getState(userID) {
    const result = await this.pool.query(
      `SELECT version::text, state, updated_at AS "updatedAt" FROM user_states WHERE user_id = $1`,
      [userID],
    );
    const row = result.rows[0];
    if (!row) return { version: 0, state: {}, updatedAt: null };
    return { version: Number(row.version), state: row.state, updatedAt: row.updatedAt };
  }

  async putState(userID, baseVersion, state) {
    const result = await this.pool.query(
      `UPDATE user_states SET state = $3::jsonb, version = version + 1, updated_at = now()
       WHERE user_id = $1 AND version = $2
       RETURNING version::text, state, updated_at AS "updatedAt"`,
      [userID, baseVersion, JSON.stringify(state)],
    );
    if (result.rows[0]) {
      const row = result.rows[0];
      return { ok: true, value: { version: Number(row.version), state: row.state, updatedAt: row.updatedAt } };
    }
    return { ok: false, value: await this.getState(userID) };
  }

  async getAnalysis(userID, inputHash) {
    const result = await this.pool.query(
      "SELECT estimate FROM food_analyses WHERE user_id = $1 AND input_hash = $2",
      [userID, inputHash],
    );
    return result.rows[0]?.estimate || null;
  }

  async saveAnalysis(userID, inputHash, estimate) {
    await this.pool.query(
      `INSERT INTO food_analyses (user_id, input_hash, estimate) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (user_id, input_hash) DO UPDATE SET estimate = EXCLUDED.estimate`,
      [userID, inputHash, JSON.stringify(estimate)],
    );
  }

  async listDevices(userID) {
    const result = await this.pool.query(
      `SELECT id AS "deviceID", device_name AS "deviceName", created_at AS "createdAt", last_used_at AS "lastUsedAt"
       FROM device_tokens WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at ASC`,
      [userID],
    );
    return result.rows;
  }

  async revokeDevice(userID, deviceID) {
    const result = await this.pool.query(
      `UPDATE device_tokens SET revoked_at = now()
       WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL`,
      [userID, deviceID],
    );
    return result.rowCount > 0;
  }

  async wipeUserData(userID) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // 重置 user_states 而非 DELETE：getState 假设「该用户恒有一条行」（initialize 里 ON CONFLICT DO NOTHING 保证），
      // 删除会让 wipe 后重配对时 GET /v1/sync 读到空结果而崩溃。重置成空态语义等同全删，且保留那唯一一行。
      const states = await client.query(
        `INSERT INTO user_states (user_id, version, state, updated_at)
         VALUES ($1, 0, '{}'::jsonb, now())
         ON CONFLICT (user_id) DO UPDATE SET version = 0, state = '{}'::jsonb, updated_at = now()
         RETURNING version`,
        [userID],
      );
      const analyses = await client.query("DELETE FROM food_analyses WHERE user_id = $1", [userID]);
      // F4-04：不删 ai_user_daily_usage，避免 wipe 后再配对灌满当日额度。
      // 旧按设备表不再写入，顺手清掉遗留行；计数不代表账号额度被重置。
      const usage = await client.query(
        `DELETE FROM ai_daily_usage
         WHERE device_id IN (SELECT id FROM device_tokens WHERE user_id = $1)`,
        [userID],
      );
      const devices = await client.query("UPDATE device_tokens SET revoked_at = now() WHERE user_id = $1", [userID]);
      await client.query("COMMIT");
      return {
        states: states.rowCount,
        analyses: analyses.rowCount,
        usage: usage.rowCount,
        devicesRevoked: devices.rowCount,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async clearAiCache(userID) {
    const result = await this.pool.query("DELETE FROM food_analyses WHERE user_id = $1", [userID]);
    return result.rowCount;
  }

  async consumeAIQuota(userID, dailyLimit) {
    const result = await this.pool.query(
      `INSERT INTO ai_user_daily_usage (user_id, usage_date, request_count)
       VALUES ($1, (now() AT TIME ZONE 'Asia/Shanghai')::date, 1)
       ON CONFLICT (user_id, usage_date) DO UPDATE
       SET request_count = ai_user_daily_usage.request_count + 1, updated_at = now()
       WHERE ai_user_daily_usage.request_count < $2
       RETURNING request_count`,
      [userID, dailyLimit],
    );
    const count = result.rows[0]?.request_count;
    return count ? { allowed: true, remaining: dailyLimit - Number(count) } : { allowed: false, remaining: 0 };
  }

  async peekAIQuota(userID, dailyLimit) {
    const result = await this.pool.query(
      `SELECT request_count FROM ai_user_daily_usage
       WHERE user_id = $1 AND usage_date = (now() AT TIME ZONE 'Asia/Shanghai')::date`,
      [userID],
    );
    const count = Number(result.rows[0]?.request_count || 0);
    return { remaining: Math.max(0, dailyLimit - count) };
  }
}
