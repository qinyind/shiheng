/**
 * Shared Fastify Zod validation helpers backed by @diet/domain/contracts.
 */

export function formatZodError(zodError, fallbackMessage = "请求参数格式无效") {
  const issues = Array.isArray(zodError?.issues)
    ? zodError.issues.map((issue) => ({
        path: Array.isArray(issue.path) ? issue.path.join(".") : "",
        message: String(issue.message || "Invalid value"),
      }))
    : [];
  const first = issues[0];
  const detail = first ? (first.path ? `${first.path}: ${first.message}` : first.message) : "";
  const error = fallbackMessage
    ? detail
      ? `${fallbackMessage}（${detail}）`
      : fallbackMessage
    : detail || "请求参数格式无效";
  return {
    error,
    code: "VALIDATION_ERROR",
    issues,
  };
}

export function parseWithSchema(
  schema,
  input,
  { reply = null, fallbackMessage = "请求参数格式无效" } = {},
) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const payload = formatZodError(result.error, fallbackMessage);
    if (reply) {
      reply.code(400).send(payload);
    }
    return { ok: false, data: null, errorPayload: payload };
  }
  return { ok: true, data: result.data, errorPayload: null };
}
