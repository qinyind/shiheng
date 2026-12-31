#!/usr/bin/env bash
set -euo pipefail

# Host deployment script for 食衡 (Meal Meter v2)
# - Pulls pinned GHCR API image tag (never builds on host)
# - Verifies PWA archive against SHA256SUMS and extracts into a versioned release dir
# - Restarts API via `docker compose up -d --no-build api` and polls `/health`
# - Atomically switches WEB_DIST_DIR `current` symlink and refreshes gateway only after API health passes
# - Automatically rolls back API container (and web symlink/gateway only if cutover already ran) on failure
# - Syncs API_IMAGE and IMAGE_TAG into services/server/.env and persists host release state
# - Prunes superseded web release directories and local API Docker images beyond KEEP_RELEASES

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_DEPLOY_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

API_IMAGE="${API_IMAGE:-ghcr.io/qinyind/shiheng-api}"
IMAGE_TAG="${IMAGE_TAG:-}"
GIT_SHA="${GIT_SHA:-}"
DEPLOY_ROOT="${DEPLOY_ROOT:-${DEFAULT_DEPLOY_ROOT}}"
COMPOSE_DIR="${COMPOSE_DIR:-}"
PROXY_COMPOSE_DIR="${PROXY_COMPOSE_DIR:-}"
WEB_RELEASES_DIR="${WEB_RELEASES_DIR:-}"
WEB_CURRENT_LINK="${WEB_CURRENT_LINK:-}"
STATE_FILE="${STATE_FILE:-}"
ARCHIVE_PATH="${ARCHIVE_PATH:-}"
CHECKSUMS_PATH="${CHECKSUMS_PATH:-}"
GITHUB_REPO="${GITHUB_REPO:-qinyind/shiheng}"
API_HOST_PORT="${API_HOST_PORT:-}"
HEALTH_URL="${HEALTH_URL:-}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-60}"
HEALTH_INTERVAL_SECONDS="${HEALTH_INTERVAL_SECONDS:-2}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
RECREATE_GATEWAY="${RECREATE_GATEWAY:-auto}"
DOCKER_BIN="${DOCKER_BIN:-docker}"
CURL_BIN="${CURL_BIN:-curl}"
GHCR_USERNAME="${GHCR_USERNAME:-}"
GHCR_READ_TOKEN="${GHCR_READ_TOKEN:-}"
READ_GHCR_TOKEN_STDIN="false"
ROLLBACK_MODE="false"

usage() {
  cat <<'EOF'
Usage:
  deploy-release.sh <release-tag> [options]
  deploy-release.sh --tag <release-tag> [options]
  deploy-release.sh --rollback [options]

Options:
  --tag <tag>                 Release/image tag to deploy (e.g. v2.1.0 or sha-abcdef1)
  --rollback                  Roll back to PREVIOUS_TAG recorded in the host state file
  --sha <sha>                 Git commit SHA for audit metadata (defaults to tag)
  --image <image>             Container image repository (default: ghcr.io/qinyind/shiheng-api)
  --archive <path>            Local path to shiheng-web-<tag>.tar.gz
  --checksums <path>          Local path to SHA256SUMS matching the archive
  --deploy-root <dir>         Host deployment root directory
  --compose-dir <dir>         Directory containing services/server/compose.yaml
  --web-releases-dir <dir>    Directory storing versioned PWA release folders
  --web-current-link <path>   Symlink path mounted by Caddy as WEB_DIST_DIR
  --state-file <path>         State file recording active and previous release metadata
  --ghcr-token-stdin          Read GHCR_READ_TOKEN from stdin (avoids passing token in argv)
  -h, --help                  Show this help message
EOF
}

log() {
  printf '[deploy %s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

err() {
  printf '[deploy %s] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag)
      IMAGE_TAG="${2:-}"
      shift 2
      ;;
    --rollback)
      ROLLBACK_MODE="true"
      shift
      ;;
    --sha)
      GIT_SHA="${2:-}"
      shift 2
      ;;
    --image)
      API_IMAGE="${2:-}"
      shift 2
      ;;
    --archive)
      ARCHIVE_PATH="${2:-}"
      shift 2
      ;;
    --checksums)
      CHECKSUMS_PATH="${2:-}"
      shift 2
      ;;
    --deploy-root)
      DEPLOY_ROOT="${2:-}"
      shift 2
      ;;
    --compose-dir)
      COMPOSE_DIR="${2:-}"
      shift 2
      ;;
    --web-releases-dir)
      WEB_RELEASES_DIR="${2:-}"
      shift 2
      ;;
    --web-current-link)
      WEB_CURRENT_LINK="${2:-}"
      shift 2
      ;;
    --state-file)
      STATE_FILE="${2:-}"
      shift 2
      ;;
    --ghcr-token-stdin)
      READ_GHCR_TOKEN_STDIN="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      err "Unknown option: $1"
      usage >&2
      exit 2
      ;;
    *)
      if [[ -z "${IMAGE_TAG}" ]]; then
        IMAGE_TAG="$1"
        shift
      else
        err "Unexpected positional argument: $1"
        usage >&2
        exit 2
      fi
      ;;
  esac
done

COMPOSE_DIR="${COMPOSE_DIR:-${DEPLOY_ROOT}/services/server}"
PROXY_COMPOSE_DIR="${PROXY_COMPOSE_DIR:-${COMPOSE_DIR}/reverse-proxy}"
WEB_RELEASES_DIR="${WEB_RELEASES_DIR:-${DEPLOY_ROOT}/releases/web}"
WEB_CURRENT_LINK="${WEB_CURRENT_LINK:-${DEPLOY_ROOT}/web/current}"
STATE_FILE="${STATE_FILE:-${DEPLOY_ROOT}/state/active-release.env}"

if [[ "${READ_GHCR_TOKEN_STDIN}" == "true" ]]; then
  IFS= read -r GHCR_READ_TOKEN || true
fi

read_kv_file() {
  local file="$1"
  local key="$2"
  if [[ ! -f "$file" ]]; then
    return 0
  fi
  awk -F'=' -v k="$key" '
    $0 ~ /^[[:space:]]*#/ { next }
    $1 == k {
      val = substr($0, index($0, "=") + 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
      if ((val ~ /^".*"$/) || (val ~ /^\x27.*\x27$/)) {
        val = substr(val, 2, length(val) - 2)
      }
      print val
      exit
    }
  ' "$file"
}

validate_tag() {
  local tag="$1"
  if [[ -z "$tag" ]]; then
    err "Release tag is required."
    exit 2
  fi
  if [[ ! "$tag" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]]; then
    err "Invalid release tag '${tag}'. Allowed pattern: ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
    exit 2
  fi
}

# Load existing state metadata for rollback and audit trail
CUR_ACTIVE_IMAGE="$(read_kv_file "${STATE_FILE}" "ACTIVE_IMAGE")"
CUR_ACTIVE_TAG="$(read_kv_file "${STATE_FILE}" "ACTIVE_TAG")"
CUR_ACTIVE_SHA="$(read_kv_file "${STATE_FILE}" "ACTIVE_SHA")"
CUR_ACTIVE_WEB_DIR="$(read_kv_file "${STATE_FILE}" "ACTIVE_WEB_DIR")"
CUR_PREV_IMAGE="$(read_kv_file "${STATE_FILE}" "PREVIOUS_IMAGE")"
CUR_PREV_TAG="$(read_kv_file "${STATE_FILE}" "PREVIOUS_TAG")"
CUR_PREV_SHA="$(read_kv_file "${STATE_FILE}" "PREVIOUS_SHA")"
CUR_PREV_WEB_DIR="$(read_kv_file "${STATE_FILE}" "PREVIOUS_WEB_DIR")"

if [[ "${ROLLBACK_MODE}" == "true" ]]; then
  if [[ -z "${CUR_PREV_TAG}" ]]; then
    err "Cannot roll back: PREVIOUS_TAG is not recorded in ${STATE_FILE}."
    exit 1
  fi
  IMAGE_TAG="${CUR_PREV_TAG}"
  if [[ -n "${CUR_PREV_IMAGE}" ]]; then
    API_IMAGE="${CUR_PREV_IMAGE}"
  fi
  if [[ -z "${GIT_SHA}" && -n "${CUR_PREV_SHA}" ]]; then
    GIT_SHA="${CUR_PREV_SHA}"
  fi
  log "Rollback mode selected: targeting previous release ${API_IMAGE}:${IMAGE_TAG} (sha=${GIT_SHA:-unknown})."
fi

validate_tag "${IMAGE_TAG}"
GIT_SHA="${GIT_SHA:-${IMAGE_TAG}}"

if [[ ! -f "${COMPOSE_DIR}/compose.yaml" ]]; then
  err "Docker Compose file not found at ${COMPOSE_DIR}/compose.yaml"
  exit 1
fi

if [[ -z "${API_HOST_PORT}" ]]; then
  API_HOST_PORT="$(read_kv_file "${COMPOSE_DIR}/.env" "API_HOST_PORT")"
fi
API_HOST_PORT="${API_HOST_PORT:-18080}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${API_HOST_PORT}/health}"

PREV_WEB_TARGET=""
if [[ -L "${WEB_CURRENT_LINK}" ]]; then
  PREV_WEB_TARGET="$(readlink -f "${WEB_CURRENT_LINK}" 2>/dev/null || true)"
elif [[ -n "${CUR_ACTIVE_WEB_DIR}" && -d "${CUR_ACTIVE_WEB_DIR}" ]]; then
  PREV_WEB_TARGET="${CUR_ACTIVE_WEB_DIR}"
fi

PREV_IMAGE="${CUR_ACTIVE_IMAGE:-${API_IMAGE}}"
PREV_TAG="${CUR_ACTIVE_TAG:-}"
PREV_SHA="${CUR_ACTIVE_SHA:-}"

# If this is a re-deploy of the currently active tag, keep prior rollback target intact
if [[ "${PREV_TAG}" == "${IMAGE_TAG}" ]]; then
  NEXT_PREV_IMAGE="${CUR_PREV_IMAGE}"
  NEXT_PREV_TAG="${CUR_PREV_TAG}"
  NEXT_PREV_SHA="${CUR_PREV_SHA}"
  NEXT_PREV_WEB_DIR="${CUR_PREV_WEB_DIR}"
else
  NEXT_PREV_IMAGE="${PREV_IMAGE}"
  NEXT_PREV_TAG="${PREV_TAG}"
  NEXT_PREV_SHA="${PREV_SHA}"
  NEXT_PREV_WEB_DIR="${PREV_WEB_TARGET}"
fi

mkdir -p "${WEB_RELEASES_DIR}" "$(dirname "${WEB_CURRENT_LINK}")" "$(dirname "${STATE_FILE}")"

TMP_WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/shiheng-deploy.XXXXXX")"
cleanup() {
  rm -rf "${TMP_WORK_DIR}"
}
trap cleanup EXIT

atomic_switch_symlink() {
  local target_dir="$1"
  local link_path="$2"
  local tmp_link="${link_path}.tmp.$$"
  ln -sfn "${target_dir}" "${tmp_link}" || return 1
  mv -Tf "${tmp_link}" "${link_path}" || {
    rm -f "${tmp_link}"
    return 1
  }
}

compose_api() {
  API_IMAGE="$1" IMAGE_TAG="$2" "${DOCKER_BIN}" compose -f "${COMPOSE_DIR}/compose.yaml" "${@:3}"
}

WEB_SYMLINK_SWITCHED="false"
GATEWAY_RECREATED="false"
maybe_recreate_gateway() {
  if [[ "${RECREATE_GATEWAY}" == "false" ]]; then
    return 0
  fi
  if [[ ! -f "${PROXY_COMPOSE_DIR}/compose.yaml" ]]; then
    return 0
  fi
  if [[ "${RECREATE_GATEWAY}" == "auto" ]]; then
    local running_id=""
    running_id="$("${DOCKER_BIN}" compose -f "${PROXY_COMPOSE_DIR}/compose.yaml" ps -q gateway 2>/dev/null || true)"
    if [[ -z "${running_id}" ]]; then
      return 0
    fi
  fi
  log "Refreshing Caddy gateway bind mount in ${PROXY_COMPOSE_DIR}..."
  "${DOCKER_BIN}" compose -f "${PROXY_COMPOSE_DIR}/compose.yaml" up -d --force-recreate --no-deps gateway || return 1
  GATEWAY_RECREATED="true"
}

verify_checksums() {
  local archive="$1"
  local checksums="$2"
  if [[ ! -f "${archive}" ]]; then
    err "Archive not found: ${archive}"
    exit 1
  fi
  if [[ ! -f "${checksums}" ]]; then
    err "SHA256SUMS file not found: ${checksums}"
    exit 1
  fi
  local archive_name
  archive_name="$(basename "${archive}")"
  local archive_dir
  archive_dir="$(cd "$(dirname "${archive}")" && pwd)"
  local expected_line
  expected_line="$(grep -E "[[:space:]](\./)?${archive_name}$" "${checksums}" | head -n 1 || true)"
  if [[ -z "${expected_line}" ]]; then
    err "Checksum entry for '${archive_name}' not found in ${checksums}"
    exit 1
  fi
  local expected_hash
  expected_hash="$(printf '%s\n' "${expected_line}" | awk '{print $1}')"
  if [[ ! "${expected_hash}" =~ ^[0-9a-fA-F]{64}$ ]]; then
    err "Malformed SHA-256 hash in ${checksums}"
    exit 1
  fi
  log "Verifying SHA-256 checksum for ${archive_name}..."
  (cd "${archive_dir}" && printf '%s  %s\n' "${expected_hash}" "${archive_name}" | sha256sum -c --status -)
}

extract_web_archive() {
  local archive="$1"
  local target_dir="$2"
  local stage_dir="${WEB_RELEASES_DIR}/.${IMAGE_TAG}.stage.$$"
  rm -rf "${stage_dir}"
  mkdir -p "${stage_dir}"
  tar -xzf "${archive}" -C "${stage_dir}"
  if [[ ! -f "${stage_dir}/index.html" ]]; then
    rm -rf "${stage_dir}"
    err "Extracted PWA archive does not contain index.html at its root."
    exit 1
  fi
  rm -rf "${target_dir}"
  mv "${stage_dir}" "${target_dir}"
}

check_health_once() {
  local body status payload
  body="$("${CURL_BIN}" -sS --max-time 5 -w '\n%{http_code}' "${HEALTH_URL}" 2>/dev/null || true)"
  status="$(printf '%s\n' "${body}" | tail -n 1)"
  payload="$(printf '%s\n' "${body}" | sed '$d')"
  if [[ "${status}" != "200" ]]; then
    return 1
  fi
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "${payload}" | jq -e '.ok == true' >/dev/null 2>&1
  else
    printf '%s' "${payload}" | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true'
  fi
}

wait_for_health() {
  local timeout_sec="$1"
  local interval_sec="$2"
  local elapsed=0
  log "Polling ${HEALTH_URL} (timeout=${timeout_sec}s, interval=${interval_sec}s)..."
  while (( elapsed < timeout_sec )); do
    if check_health_once; then
      log "Health check passed at ${HEALTH_URL} (${elapsed}s)."
      return 0
    fi
    sleep "${interval_sec}"
    elapsed=$((elapsed + interval_sec))
  done
  return 1
}

sync_server_env_file() {
  local image="$1"
  local tag="$2"
  local env_file="${COMPOSE_DIR}/.env"
  local tmp_env="${env_file}.tmp.$$"

  if [[ -f "${env_file}" ]]; then
    if ! SYNC_API_IMAGE="${image}" SYNC_IMAGE_TAG="${tag}" awk '
      BEGIN {
        seen_image = 0
        seen_tag = 0
      }
      /^[[:space:]]*API_IMAGE=/ {
        if (!seen_image) {
          print "API_IMAGE=" ENVIRON["SYNC_API_IMAGE"]
          seen_image = 1
        }
        next
      }
      /^[[:space:]]*IMAGE_TAG=/ {
        if (!seen_tag) {
          print "IMAGE_TAG=" ENVIRON["SYNC_IMAGE_TAG"]
          seen_tag = 1
        }
        next
      }
      { print }
      END {
        if (!seen_image) {
          print "API_IMAGE=" ENVIRON["SYNC_API_IMAGE"]
        }
        if (!seen_tag) {
          print "IMAGE_TAG=" ENVIRON["SYNC_IMAGE_TAG"]
        }
      }
    ' "${env_file}" > "${tmp_env}"; then
      rm -f "${tmp_env}"
      return 1
    fi
    chmod --reference="${env_file}" "${tmp_env}" 2>/dev/null || true
  else
    {
      printf 'API_IMAGE=%s\n' "${image}"
      printf 'IMAGE_TAG=%s\n' "${tag}"
    } > "${tmp_env}"
  fi

  mv -f "${tmp_env}" "${env_file}"
  log "Synced ${env_file} with API_IMAGE=${image} IMAGE_TAG=${tag}"
}

rollback_release() {
  local reason="${1:-Health check failed for ${API_IMAGE}:${IMAGE_TAG}}"
  err "${reason}. Starting automatic rollback..."
  compose_api "${API_IMAGE}" "${IMAGE_TAG}" logs --tail=50 api 2>&1 || true

  if [[ "${WEB_SYMLINK_SWITCHED}" == "true" ]]; then
    if [[ -n "${PREV_WEB_TARGET}" && -d "${PREV_WEB_TARGET}" ]]; then
      log "Restoring web symlink ${WEB_CURRENT_LINK} -> ${PREV_WEB_TARGET}"
      atomic_switch_symlink "${PREV_WEB_TARGET}" "${WEB_CURRENT_LINK}" || true
      if [[ "${GATEWAY_RECREATED}" == "true" ]]; then
        maybe_recreate_gateway || true
      fi
    else
      err "No previous web release directory recorded; skipping web symlink rollback."
    fi
  fi

  if [[ -n "${PREV_TAG}" ]]; then
    log "Restoring previous API container ${PREV_IMAGE}:${PREV_TAG}..."
    compose_api "${PREV_IMAGE}" "${PREV_TAG}" up -d --no-build api
    if wait_for_health "${HEALTH_TIMEOUT_SECONDS}" "${HEALTH_INTERVAL_SECONDS}"; then
      log "Rollback health check passed for ${PREV_IMAGE}:${PREV_TAG}."
      sync_server_env_file "${PREV_IMAGE}" "${PREV_TAG}"
    else
      err "Rollback health check ALSO failed for ${PREV_IMAGE}:${PREV_TAG}! Manual intervention required."
    fi
  else
    err "No previous API release tag recorded; skipping API container rollback."
  fi
}

write_state_file() {
  local tmp_state="${STATE_FILE}.tmp.$$"
  cat > "${tmp_state}" <<EOF
ACTIVE_IMAGE=${API_IMAGE}
ACTIVE_TAG=${IMAGE_TAG}
ACTIVE_SHA=${GIT_SHA}
ACTIVE_WEB_DIR=${NEW_WEB_DIR}
PREVIOUS_IMAGE=${NEXT_PREV_IMAGE}
PREVIOUS_TAG=${NEXT_PREV_TAG}
PREVIOUS_SHA=${NEXT_PREV_SHA}
PREVIOUS_WEB_DIR=${NEXT_PREV_WEB_DIR}
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  mv -f "${tmp_state}" "${STATE_FILE}"
}

is_image_in_use() {
  local ref="$1"
  local img_id="$2"
  shift 2
  local running_ref normalized_running
  local normalized_id="${img_id#sha256:}"
  for running_ref in "$@"; do
    [[ -z "${running_ref}" ]] && continue
    if [[ "${running_ref}" == "${ref}" ]]; then
      return 0
    fi
    normalized_running="${running_ref#sha256:}"
    if [[ -n "${normalized_id}" && "${normalized_running}" =~ ^[0-9a-fA-F]{12,}$ ]]; then
      if [[ "${normalized_running}" == "${normalized_id}"* || "${normalized_id}" == "${normalized_running}"* ]]; then
        return 0
      fi
    fi
  done
  return 1
}

prune_old_images() {
  local keep="$1"
  local -a running_images=()
  local -a api_images=()
  mapfile -t running_images < <("${DOCKER_BIN}" ps --format '{{.Image}}' 2>/dev/null || true)
  mapfile -t api_images < <("${DOCKER_BIN}" images --format '{{.Repository}}|{{.Tag}}|{{.ID}}' "${API_IMAGE}" 2>/dev/null || true)

  local img_count=0
  local entry repo tag image_id
  for entry in "${api_images[@]}"; do
    [[ -z "${entry}" ]] && continue
    IFS='|' read -r repo tag image_id <<< "${entry}"
    if [[ "${repo}" != "${API_IMAGE}" ]]; then
      continue
    fi
    if [[ -z "${tag}" || "${tag}" == "<none>" ]]; then
      continue
    fi
    img_count=$((img_count + 1))
    if (( img_count <= keep )); then
      continue
    fi
    if [[ "${tag}" == "${IMAGE_TAG}" || ( -n "${NEXT_PREV_TAG}" && "${tag}" == "${NEXT_PREV_TAG}" ) ]]; then
      continue
    fi
    if (( ${#running_images[@]} > 0 )) && is_image_in_use "${repo}:${tag}" "${image_id}" "${running_images[@]}"; then
      continue
    fi
    log "Pruning old Docker image: ${repo}:${tag}"
    "${DOCKER_BIN}" rmi "${repo}:${tag}" >/dev/null 2>&1 || true
  done
}

prune_old_releases() {
  local keep="${KEEP_RELEASES}"
  if [[ ! "${keep}" =~ ^[0-9]+$ ]] || (( keep < 1 )); then
    return 0
  fi
  mapfile -t release_dirs < <(find "${WEB_RELEASES_DIR}" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' 2>/dev/null | sort -rn | awk '{$1=""; sub(/^ /, ""); print}')
  local count=0
  local dir
  for dir in "${release_dirs[@]}"; do
    count=$((count + 1))
    if (( count <= keep )); then
      continue
    fi
    if [[ "${dir}" == "${NEW_WEB_DIR}" || "${dir}" == "${NEXT_PREV_WEB_DIR}" ]]; then
      continue
    fi
    log "Pruning old web release directory: ${dir}"
    rm -rf "${dir}"
  done

  prune_old_images "${keep}"
}

# 1. Authenticate to GHCR if token is provided
if [[ -n "${GHCR_READ_TOKEN}" ]]; then
  log "Authenticating to ghcr.io..."
  printf '%s' "${GHCR_READ_TOKEN}" | "${DOCKER_BIN}" login ghcr.io -u "${GHCR_USERNAME:-token}" --password-stdin >/dev/null
fi

# 2. Pull pinned GHCR API image
log "Pulling API image ${API_IMAGE}:${IMAGE_TAG}..."
compose_api "${API_IMAGE}" "${IMAGE_TAG}" pull api

# 3. Prepare verified PWA static bundle
NEW_WEB_DIR="${WEB_RELEASES_DIR}/${IMAGE_TAG}"
if [[ -n "${ARCHIVE_PATH}" ]]; then
  if [[ -z "${CHECKSUMS_PATH}" ]]; then
    CHECKSUMS_PATH="$(dirname "${ARCHIVE_PATH}")/SHA256SUMS"
  fi
  verify_checksums "${ARCHIVE_PATH}" "${CHECKSUMS_PATH}"
  log "Extracting verified PWA archive to ${NEW_WEB_DIR}..."
  extract_web_archive "${ARCHIVE_PATH}" "${NEW_WEB_DIR}"
elif [[ -f "${NEW_WEB_DIR}/index.html" ]]; then
  log "Reusing existing verified PWA release directory: ${NEW_WEB_DIR}"
else
  local_archive="${TMP_WORK_DIR}/shiheng-web-${IMAGE_TAG}.tar.gz"
  local_checksums="${TMP_WORK_DIR}/SHA256SUMS"
  base_url="https://github.com/${GITHUB_REPO}/releases/download/${IMAGE_TAG}"
  log "Downloading PWA release bundle from ${base_url}..."
  "${CURL_BIN}" -fsSL -o "${local_archive}" "${base_url}/shiheng-web-${IMAGE_TAG}.tar.gz"
  "${CURL_BIN}" -fsSL -o "${local_checksums}" "${base_url}/SHA256SUMS"
  verify_checksums "${local_archive}" "${local_checksums}"
  log "Extracting verified PWA archive to ${NEW_WEB_DIR}..."
  extract_web_archive "${local_archive}" "${NEW_WEB_DIR}"
fi

# 4. Restart API container without local build
log "Starting API container ${API_IMAGE}:${IMAGE_TAG}..."
compose_api "${API_IMAGE}" "${IMAGE_TAG}" up -d --no-build api

# 5. Verify /health before cutting over live web assets or gateway
if ! wait_for_health "${HEALTH_TIMEOUT_SECONDS}" "${HEALTH_INTERVAL_SECONDS}"; then
  rollback_release "Health check failed for ${API_IMAGE}:${IMAGE_TAG}"
  exit 1
fi

# 6. Atomically switch WEB_DIST_DIR symlink and refresh gateway
log "Atomically switching ${WEB_CURRENT_LINK} -> ${NEW_WEB_DIR}"
if ! atomic_switch_symlink "${NEW_WEB_DIR}" "${WEB_CURRENT_LINK}"; then
  rollback_release "Failed to switch web symlink ${WEB_CURRENT_LINK} -> ${NEW_WEB_DIR}"
  exit 1
fi
WEB_SYMLINK_SWITCHED="true"

if ! maybe_recreate_gateway; then
  rollback_release "Failed to recreate Caddy gateway in ${PROXY_COMPOSE_DIR}"
  exit 1
fi

# 7. Persist release state, sync server .env, and prune old releases/images
write_state_file
sync_server_env_file "${API_IMAGE}" "${IMAGE_TAG}"
prune_old_releases

log "Deployment succeeded: image=${API_IMAGE}:${IMAGE_TAG} sha=${GIT_SHA} web=${NEW_WEB_DIR} state=${STATE_FILE}"
