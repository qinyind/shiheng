#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readConfig } from "./config.mjs";
import { PostgresRepository } from "./repository.mjs";
import { PASSWORD_POLICY_HINT, hashPassword } from "./security.mjs";

export function parseCreateUserArgs(argv = process.argv.slice(2), env = process.env) {
  const args = {
    username: env.CREATE_USER_USERNAME || "",
    password: env.CREATE_USER_PASSWORD || "",
    displayName: env.CREATE_USER_NAME || "",
    timezone: env.DEFAULT_TIMEZONE || "Asia/Shanghai",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if ((token === "--username" || token === "-u") && argv[i + 1]) {
      args.username = argv[i + 1];
      i += 1;
    } else if ((token === "--password" || token === "-p") && argv[i + 1]) {
      args.password = argv[i + 1];
      i += 1;
    } else if ((token === "--name" || token === "-n") && argv[i + 1]) {
      args.displayName = argv[i + 1];
      i += 1;
    } else if (token === "--timezone" && argv[i + 1]) {
      args.timezone = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

export async function createUserAccount({
  repository,
  username,
  password,
  displayName,
  timezone = "Asia/Shanghai",
}) {
  const cleanUsername = String(username || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9._@-]{2,64}$/.test(cleanUsername)) {
    throw new Error("username 仅支持 2-64 位字母、数字及 . _ @ -");
  }
  const passwordHash = await hashPassword(password);
  return repository.createUser({
    username: cleanUsername,
    displayName: displayName || cleanUsername,
    passwordHash,
    timezone,
  });
}

async function main() {
  const args = parseCreateUserArgs();
  if (!args.username || !args.password) {
    console.error(
      "用法: npm run user:create -- --username <账号> --password <强密码> [--name <昵称>]",
    );
    console.error(`密码要求: ${PASSWORD_POLICY_HINT}`);
    process.exit(1);
  }
  const config = readConfig();
  const repository = new PostgresRepository(config.databaseURL, { poolMax: config.dbPoolMax });
  try {
    await repository.initialize();
    const created = await createUserAccount({
      repository,
      username: args.username,
      password: args.password,
      displayName: args.displayName,
      timezone: args.timezone,
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          id: created.id,
          username: created.username,
          displayName: created.displayName,
        },
        null,
        2,
      ),
    );
  } finally {
    await repository.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error("创建账号失败:", error.message);
    process.exit(1);
  });
}
