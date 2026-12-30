/**
 * Frontend API request timeout (65s):
 * Strictly ordered above the backend upstream AI timeout (55s) and below the reverse proxy timeout (70s).
 */
export const API_REQUEST_TIMEOUT_MS = 65_000;
