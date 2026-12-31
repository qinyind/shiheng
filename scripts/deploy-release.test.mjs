import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEPLOY_SCRIPT = path.resolve(__dirname, "deploy-release.sh");
const DEFAULT_IMAGE = "ghcr.io/qinyind/shiheng-api";

function writeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function createWebArchive(stageDir, tag, htmlContent = `<html><body>${tag}</body></html>\n`) {
  const srcDir = path.join(stageDir, `src-${tag}`);
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "index.html"), htmlContent, "utf8");

  const archiveName = `shiheng-web-${tag}.tar.gz`;
  const archivePath = path.join(stageDir, archiveName);
  execFileSync("tar", ["-czf", archivePath, "-C", srcDir, "."]);

  const hash = crypto.createHash("sha256").update(fs.readFileSync(archivePath)).digest("hex");
  const checksumsPath = path.join(stageDir, "SHA256SUMS");
  fs.writeFileSync(checksumsPath, `${hash}  ${archiveName}\n`, "utf8");

  return { archivePath, checksumsPath };
}

function createFixture({
  previousTag = "sha-prev111",
  envContent = null,
  envMode = 0o600,
  dockerImagesOutput = "",
  dockerPsOutput = "",
  failGatewayRecreate = false,
  healthBehavior = "always-ok",
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shiheng-deploy-test-"));
  const deployRoot = path.join(root, "deploy");
  const composeDir = path.join(deployRoot, "services", "server");
  const proxyComposeDir = path.join(composeDir, "reverse-proxy");
  const webReleasesDir = path.join(deployRoot, "releases", "web");
  const webCurrentLink = path.join(deployRoot, "web", "current");
  const stateDir = path.join(deployRoot, "state");
  const stateFile = path.join(stateDir, "active-release.env");
  const stageDir = path.join(root, "stage");
  const binDir = path.join(root, "bin");
  const eventsLog = path.join(root, "events.log");
  const activeApiTagFile = path.join(root, "active-api-tag");
  const curlCountFile = path.join(root, "curl-count");
  const dockerImagesFile = path.join(root, "docker-images.txt");
  const dockerPsFile = path.join(root, "docker-ps.txt");

  fs.mkdirSync(proxyComposeDir, { recursive: true });
  fs.mkdirSync(webReleasesDir, { recursive: true });
  fs.mkdirSync(path.dirname(webCurrentLink), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  fs.writeFileSync(dockerImagesFile, dockerImagesOutput ? `${dockerImagesOutput}\n` : "", "utf8");
  fs.writeFileSync(dockerPsFile, dockerPsOutput ? `${dockerPsOutput}\n` : "", "utf8");

  fs.writeFileSync(path.join(composeDir, "compose.yaml"), "services:\n  api:\n    image: test\n");
  fs.writeFileSync(
    path.join(proxyComposeDir, "compose.yaml"),
    "services:\n  gateway:\n    image: caddy:2-alpine\n",
  );

  if (envContent !== null) {
    const envPath = path.join(composeDir, ".env");
    fs.writeFileSync(envPath, envContent, { mode: envMode });
  }

  let prevWebDir = "";
  if (previousTag) {
    prevWebDir = path.join(webReleasesDir, previousTag);
    fs.mkdirSync(prevWebDir, { recursive: true });
    fs.writeFileSync(path.join(prevWebDir, "index.html"), `<html>${previousTag}</html>\n`);
    fs.symlinkSync(prevWebDir, webCurrentLink);
    fs.writeFileSync(
      stateFile,
      [
        `ACTIVE_IMAGE=${DEFAULT_IMAGE}`,
        `ACTIVE_TAG=${previousTag}`,
        `ACTIVE_SHA=${previousTag}`,
        `ACTIVE_WEB_DIR=${prevWebDir}`,
        "PREVIOUS_IMAGE=",
        "PREVIOUS_TAG=",
        "PREVIOUS_SHA=",
        "PREVIOUS_WEB_DIR=",
        "DEPLOYED_AT=2026-01-01T00:00:00Z",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(activeApiTagFile, `${previousTag}\n`);
  }

  const dockerBin = path.join(binDir, "docker");
  writeExecutable(
    dockerBin,
    `#!/usr/bin/env bash
set -euo pipefail

events_log=${JSON.stringify(eventsLog)}
active_tag_file=${JSON.stringify(activeApiTagFile)}
web_link=${JSON.stringify(webCurrentLink)}
images_file=${JSON.stringify(dockerImagesFile)}
ps_file=${JSON.stringify(dockerPsFile)}
fail_gateway=${JSON.stringify(failGatewayRecreate ? "true" : "false")}

current_web="$(readlink -f "$web_link" 2>/dev/null || echo none)"
printf 'docker image=%s tag=%s web=%s args=%s\\n' "\${API_IMAGE:-}" "\${IMAGE_TAG:-}" "$current_web" "$*" >> "$events_log"

if [[ "\${1:-}" == "compose" ]]; then
  compose_file="\${3:-}"
  subcmd="\${4:-}"
  if [[ "$compose_file" == *"/reverse-proxy/compose.yaml" ]]; then
    if [[ "$subcmd" == "ps" ]]; then
      printf 'gateway-container-id\\n'
      exit 0
    fi
    if [[ "$subcmd" == "up" && "$fail_gateway" == "true" ]]; then
      printf 'simulated gateway recreate failure\\n' >&2
      exit 1
    fi
    exit 0
  fi

  if [[ "$subcmd" == "up" ]]; then
    printf '%s\\n' "\${IMAGE_TAG:-}" > "$active_tag_file"
  fi
  exit 0
fi

if [[ "\${1:-}" == "ps" ]]; then
  cat "$ps_file"
  exit 0
fi

if [[ "\${1:-}" == "images" ]]; then
  cat "$images_file"
  exit 0
fi

if [[ "\${1:-}" == "rmi" ]]; then
  exit 0
fi

exit 0
`,
  );

  const curlBin = path.join(binDir, "curl");
  writeExecutable(
    curlBin,
    `#!/usr/bin/env bash
set -euo pipefail

events_log=${JSON.stringify(eventsLog)}
active_tag_file=${JSON.stringify(activeApiTagFile)}
curl_count_file=${JSON.stringify(curlCountFile)}
web_link=${JSON.stringify(webCurrentLink)}
behavior=${JSON.stringify(healthBehavior)}

count=0
if [[ -f "$curl_count_file" ]]; then
  count="$(cat "$curl_count_file")"
fi
count=$((count + 1))
printf '%s' "$count" > "$curl_count_file"

active_tag=""
if [[ -f "$active_tag_file" ]]; then
  active_tag="$(cat "$active_tag_file")"
fi
current_web="$(readlink -f "$web_link" 2>/dev/null || echo none)"
printf 'curl attempt=%s active_tag=%s web=%s args=%s\\n' "$count" "$active_tag" "$current_web" "$*" >> "$events_log"

case "$behavior" in
  always-ok)
    printf '{"ok":true}\\n200'
    ;;
  second-poll-ok)
    if (( count < 2 )); then
      printf '{"ok":false}\\n503'
    else
      printf '{"ok":true}\\n200'
    fi
    ;;
  fail-new-pass-prev)
    if [[ "$active_tag" == ${JSON.stringify(previousTag)} ]]; then
      printf '{"ok":true}\\n200'
    else
      printf '{"ok":false}\\n503'
    fi
    ;;
  *)
    printf '{"ok":false}\\n500'
    ;;
esac
`,
  );

  return {
    root,
    deployRoot,
    composeDir,
    proxyComposeDir,
    webReleasesDir,
    webCurrentLink,
    stateFile,
    stageDir,
    eventsLog,
    prevWebDir,
    dockerBin,
    curlBin,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function runDeploy(fixture, { tag, archivePath, checksumsPath, extraEnv = {} }) {
  return spawnSync(
    "bash",
    [
      DEPLOY_SCRIPT,
      "--tag",
      tag,
      "--sha",
      `full-${tag}`,
      "--image",
      DEFAULT_IMAGE,
      "--deploy-root",
      fixture.deployRoot,
      "--archive",
      archivePath,
      "--checksums",
      checksumsPath,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        DOCKER_BIN: fixture.dockerBin,
        CURL_BIN: fixture.curlBin,
        HEALTH_TIMEOUT_SECONDS: "3",
        HEALTH_INTERVAL_SECONDS: "1",
        ...extraEnv,
      },
    },
  );
}

test("API-first cutover order: starts API and passes /health before switching web symlink or recreating gateway, and syncs .env", () => {
  const initialEnv = [
    "# Production secrets",
    "POSTGRES_PASSWORD=super=secret$123&xyz\\keep",
    "AI_API_KEY=sk-test-key-001",
    "API_HOST_PORT=18080",
    "IMAGE_TAG=sha-prev111",
    "",
  ].join("\n");

  const fixture = createFixture({
    previousTag: "sha-prev111",
    envContent: initialEnv,
    envMode: 0o600,
    healthBehavior: "second-poll-ok",
  });

  try {
    const { archivePath, checksumsPath } = createWebArchive(fixture.stageDir, "sha-new222");
    const result = runDeploy(fixture, { tag: "sha-new222", archivePath, checksumsPath });
    assert.equal(result.status, 0, `expected exit 0, stderr:\n${result.stderr}\n${result.stdout}`);

    const events = fs.readFileSync(fixture.eventsLog, "utf8").trim().split("\n");
    const pullIdx = events.findIndex(
      (line) => line.includes("args=compose") && line.includes("pull api"),
    );
    const apiUpIdx = events.findIndex(
      (line) => line.includes("tag=sha-new222") && line.includes("up -d --no-build api"),
    );
    const curlIndices = events
      .map((line, idx) => (line.startsWith("curl ") ? idx : -1))
      .filter((idx) => idx >= 0);
    const gatewayUpIdx = events.findIndex(
      (line) =>
        line.includes("/reverse-proxy/compose.yaml") &&
        line.includes("up -d --force-recreate --no-deps gateway"),
    );

    assert.ok(pullIdx >= 0, "expected docker compose pull api");
    assert.ok(apiUpIdx > pullIdx, "expected API container start after pull");
    assert.equal(curlIndices.length, 2, "expected 2 /health polls before passing");
    assert.ok(curlIndices[0] > apiUpIdx, "expected /health polling after API container start");
    assert.ok(
      gatewayUpIdx > curlIndices[curlIndices.length - 1],
      "expected gateway recreate only after /health succeeds",
    );

    // During every /health poll, WEB_CURRENT_LINK must still point to the previous release
    for (const idx of curlIndices) {
      assert.ok(
        events[idx].includes(`web=${fixture.prevWebDir}`),
        `expected web symlink to remain on previous release during /health poll: ${events[idx]}`,
      );
    }

    // By the time gateway is recreated, WEB_CURRENT_LINK must point to the new release
    const newWebDir = path.join(fixture.webReleasesDir, "sha-new222");
    assert.ok(
      events[gatewayUpIdx].includes(`web=${newWebDir}`),
      `expected web symlink to point to new release before gateway recreate: ${events[gatewayUpIdx]}`,
    );
    assert.equal(fs.realpathSync(fixture.webCurrentLink), newWebDir);

    // Verify services/server/.env preserved unrelated secrets, comments, permissions, and upserted API_IMAGE + IMAGE_TAG
    const envPath = path.join(fixture.composeDir, ".env");
    const envAfter = fs.readFileSync(envPath, "utf8");
    assert.match(envAfter, /^# Production secrets$/m);
    assert.ok(
      envAfter.includes("POSTGRES_PASSWORD=super=secret$123&xyz\\keep\n"),
      "must preserve POSTGRES_PASSWORD verbatim",
    );
    assert.ok(envAfter.includes("AI_API_KEY=sk-test-key-001\n"), "must preserve AI_API_KEY");
    assert.ok(envAfter.includes("API_HOST_PORT=18080\n"), "must preserve API_HOST_PORT");
    assert.ok(envAfter.includes(`API_IMAGE=${DEFAULT_IMAGE}\n`), "must upsert API_IMAGE");
    assert.ok(envAfter.includes("IMAGE_TAG=sha-new222\n"), "must update IMAGE_TAG");
    assert.equal(fs.statSync(envPath).mode & 0o777, 0o600, "must preserve .env permissions");

    // Verify state file updated
    const stateAfter = fs.readFileSync(fixture.stateFile, "utf8");
    assert.ok(stateAfter.includes("ACTIVE_TAG=sha-new222\n"));
    assert.ok(stateAfter.includes("PREVIOUS_TAG=sha-prev111\n"));
  } finally {
    fixture.cleanup();
  }
});

test("Failed /health check rolls back only the API container with zero web symlink/gateway changes and syncs .env", () => {
  const initialEnv = [
    "POSTGRES_PASSWORD=keep-me-safe",
    "AI_API_KEY=keep-ai-key",
    "IMAGE_TAG=latest",
    "",
  ].join("\n");

  const fixture = createFixture({
    previousTag: "sha-prev111",
    envContent: initialEnv,
    healthBehavior: "fail-new-pass-prev",
  });

  try {
    const { archivePath, checksumsPath } = createWebArchive(fixture.stageDir, "sha-bad333");
    const linkLstatBefore = fs.lstatSync(fixture.webCurrentLink);

    const result = runDeploy(fixture, {
      tag: "sha-bad333",
      archivePath,
      checksumsPath,
      extraEnv: {
        HEALTH_TIMEOUT_SECONDS: "2",
        HEALTH_INTERVAL_SECONDS: "1",
      },
    });

    assert.equal(result.status, 1, "failed health check must exit with code 1");

    // Web symlink must remain untouched (same target and same inode)
    const linkLstatAfter = fs.lstatSync(fixture.webCurrentLink);
    assert.equal(fs.realpathSync(fixture.webCurrentLink), fixture.prevWebDir);
    assert.equal(
      linkLstatAfter.ino,
      linkLstatBefore.ino,
      "WEB_CURRENT_LINK must never be replaced",
    );

    const events = fs.readFileSync(fixture.eventsLog, "utf8").trim().split("\n");
    // Zero calls to reverse-proxy compose (no gateway ps or recreate)
    const gatewayEvents = events.filter((line) => line.includes("/reverse-proxy/compose.yaml"));
    assert.equal(
      gatewayEvents.length,
      0,
      `expected zero gateway calls, got:\n${gatewayEvents.join("\n")}`,
    );

    // API was started with bad tag, then rolled back to previous tag
    const badUpIdx = events.findIndex(
      (line) => line.includes("tag=sha-bad333") && line.includes("up -d --no-build api"),
    );
    const logsIdx = events.findIndex(
      (line) => line.includes("tag=sha-bad333") && line.includes("logs --tail=50 api"),
    );
    const rollbackUpIdx = events.findIndex(
      (line) => line.includes("tag=sha-prev111") && line.includes("up -d --no-build api"),
    );
    assert.ok(badUpIdx >= 0, "expected failed release API start");
    assert.ok(logsIdx > badUpIdx, "expected API logs dump on failure");
    assert.ok(rollbackUpIdx > logsIdx, "expected rollback API start with previous tag");

    // .env must be synced to the restored previous tag while preserving secrets
    const envAfter = fs.readFileSync(path.join(fixture.composeDir, ".env"), "utf8");
    assert.ok(envAfter.includes("POSTGRES_PASSWORD=keep-me-safe\n"));
    assert.ok(envAfter.includes("AI_API_KEY=keep-ai-key\n"));
    assert.ok(envAfter.includes(`API_IMAGE=${DEFAULT_IMAGE}\n`));
    assert.ok(envAfter.includes("IMAGE_TAG=sha-prev111\n"));

    // State file must still record previous release as active
    const stateAfter = fs.readFileSync(fixture.stateFile, "utf8");
    assert.ok(stateAfter.includes("ACTIVE_TAG=sha-prev111\n"));
  } finally {
    fixture.cleanup();
  }
});

test("Later cutover failure (gateway recreate fails after symlink switch) rolls back web symlink and API container", () => {
  const fixture = createFixture({
    previousTag: "sha-prev111",
    envContent: "POSTGRES_PASSWORD=secret\n",
    failGatewayRecreate: true,
    healthBehavior: "always-ok",
  });

  try {
    const { archivePath, checksumsPath } = createWebArchive(fixture.stageDir, "sha-new222");
    const result = runDeploy(fixture, { tag: "sha-new222", archivePath, checksumsPath });

    assert.equal(result.status, 1, "gateway recreate failure must exit 1");
    assert.equal(
      fs.realpathSync(fixture.webCurrentLink),
      fixture.prevWebDir,
      "web symlink must be restored to previous release after later cutover failure",
    );

    const events = fs.readFileSync(fixture.eventsLog, "utf8").trim().split("\n");
    const rollbackUpIdx = events.findIndex(
      (line) => line.includes("tag=sha-prev111") && line.includes("up -d --no-build api"),
    );
    assert.ok(rollbackUpIdx >= 0, "expected API container rollback after gateway failure");

    const envAfter = fs.readFileSync(path.join(fixture.composeDir, ".env"), "utf8");
    assert.ok(envAfter.includes("POSTGRES_PASSWORD=secret\n"));
    assert.ok(envAfter.includes(`API_IMAGE=${DEFAULT_IMAGE}\n`));
    assert.ok(envAfter.includes("IMAGE_TAG=sha-prev111\n"));
  } finally {
    fixture.cleanup();
  }
});

test("Creates services/server/.env atomically when absent", () => {
  const fixture = createFixture({
    previousTag: "",
    envContent: null,
    healthBehavior: "always-ok",
  });

  try {
    const { archivePath, checksumsPath } = createWebArchive(fixture.stageDir, "sha-first001");
    const result = runDeploy(fixture, { tag: "sha-first001", archivePath, checksumsPath });
    assert.equal(result.status, 0, `expected exit 0, stderr:\n${result.stderr}`);

    const envPath = path.join(fixture.composeDir, ".env");
    assert.ok(fs.existsSync(envPath), "expected .env to be created");
    const envAfter = fs.readFileSync(envPath, "utf8");
    assert.equal(envAfter, `API_IMAGE=${DEFAULT_IMAGE}\nIMAGE_TAG=sha-first001\n`);
  } finally {
    fixture.cleanup();
  }
});

test("prune_old_releases prunes superseded API_IMAGE tags beyond KEEP_RELEASES while protecting active, previous, running, and other-repo images", () => {
  const dockerImagesOutput = [
    `${DEFAULT_IMAGE}|sha-new222|111111111111`,
    `${DEFAULT_IMAGE}|sha-recent2|222222222222`,
    `${DEFAULT_IMAGE}|sha-prev111|333333333333`,
    `${DEFAULT_IMAGE}|sha-running-tag|444444444444`,
    `${DEFAULT_IMAGE}|sha-running-id|555555555555`,
    `${DEFAULT_IMAGE}|sha-old1|666666666666`,
    `${DEFAULT_IMAGE}|sha-old2|777777777777`,
    `${DEFAULT_IMAGE}|<none>|888888888888`,
    `postgres|17-alpine|999999999999`,
    `caddy|2-alpine|aaaaaaaaaaaa`,
    `ghcr.io/other/repo|sha-old3|bbbbbbbbbbbb`,
  ].join("\n");

  const dockerPsOutput = [
    `${DEFAULT_IMAGE}:sha-running-tag`,
    "sha256:555555555555abcdef",
    "postgres:17-alpine",
  ].join("\n");

  const fixture = createFixture({
    previousTag: "sha-prev111",
    envContent: "POSTGRES_PASSWORD=secret\n",
    dockerImagesOutput,
    dockerPsOutput,
    healthBehavior: "always-ok",
  });

  try {
    const { archivePath, checksumsPath } = createWebArchive(fixture.stageDir, "sha-new222");
    const result = runDeploy(fixture, {
      tag: "sha-new222",
      archivePath,
      checksumsPath,
      extraEnv: {
        KEEP_RELEASES: "2",
      },
    });
    assert.equal(result.status, 0, `expected exit 0, stderr:\n${result.stderr}`);

    const events = fs.readFileSync(fixture.eventsLog, "utf8").trim().split("\n");
    const rmiTargets = events
      .filter((line) => line.includes("args=rmi "))
      .map((line) => line.split("args=rmi ")[1]);

    assert.deepEqual(rmiTargets, [`${DEFAULT_IMAGE}:sha-old1`, `${DEFAULT_IMAGE}:sha-old2`]);
  } finally {
    fixture.cleanup();
  }
});
