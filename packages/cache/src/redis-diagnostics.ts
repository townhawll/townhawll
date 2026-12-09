export type RedisStage =
  "CONFIGURATION" | "CONNECT" | "COOLDOWN_READ" | "COOLDOWN_EXTEND" | "CLOSE";
export interface RedisConnectionContext {
  transport: "TCP" | "TLS" | "UNKNOWN";
  endpoint: "LOOPBACK" | "OTHER" | "UNKNOWN";
}
const systemCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR",
]);
const errorTypes = new Set([
  "Error",
  "TypeError",
  "AggregateError",
  "SimpleError",
  "ErrorReply",
  "ConnectionTimeoutError",
  "TimeoutError",
  "SocketClosedUnexpectedlyError",
  "SocketTimeoutError",
  "ClientClosedError",
  "ClientOfflineError",
  "SocketAlreadyOpenedError",
]);

export function redisConnectionContext(value: string): RedisConnectionContext {
  try {
    const url = new URL(value);
    return {
      transport:
        url.protocol === "rediss:"
          ? "TLS"
          : url.protocol === "redis:"
            ? "TCP"
            : "UNKNOWN",
      endpoint: ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        ? "LOOPBACK"
        : "OTHER",
    };
  } catch {
    return { transport: "UNKNOWN", endpoint: "UNKNOWN" };
  }
}

/** Inspect private errors, but emit only fixed classifications: never copy messages, causes, URLs or stacks. */
export function redisDiagnostic(
  stage: RedisStage,
  error: unknown,
  context: RedisConnectionContext,
) {
  const errors: Error[] = [];
  function collect(value: unknown, depth: number) {
    if (
      !(value instanceof Error) ||
      depth > 3 ||
      errors.includes(value) ||
      errors.length >= 8
    )
      return;
    errors.push(value);
    collect(value.cause, depth + 1);
    if (value instanceof AggregateError)
      for (const child of value.errors.slice(0, 8)) collect(child, depth + 1);
  }
  collect(error, 0);
  const message = errors.map((e) => e.message.slice(0, 2048)).join(" ");
  const codes = errors.map((e) =>
    "code" in e && typeof e.code === "string" ? e.code : "",
  );
  const systemCode = codes.find((code) => systemCodes.has(code)) ?? "UNKNOWN";
  let category = "UNKNOWN";
  if (
    /\bWRONGPASS\b|\bNOAUTH\b|authentication|invalid username-password|\bAUTH\b.*(?:failed|called|password)/i.test(
      message,
    )
  )
    category = "AUTHENTICATION";
  else if (/\bNOPERM\b|permission denied|access denied/i.test(message))
    category = "ACCESS_DENIED";
  else if (
    /different request|across request|I\/O.*request.*context|client is closed|client is offline/i.test(
      message,
    )
  )
    category = "CONNECTION_LIFECYCLE";
  else if (
    systemCode.includes("CERT") ||
    systemCode.includes("SSL") ||
    systemCode.includes("TLS") ||
    /certificate|TLS handshake|SSL routines/i.test(message) ||
    codes.some((code) => /^ERR_(SSL|TLS)_/.test(code))
  )
    category = "TLS";
  else if (["ENOTFOUND", "EAI_AGAIN"].includes(systemCode)) category = "DNS";
  else if (systemCode === "ECONNREFUSED") category = "CONNECTION_REFUSED";
  else if (systemCode === "ETIMEDOUT" || /timeout|timed out/i.test(message))
    category = "TIMEOUT";
  else if (
    /TCP Loop detected|proxy request failed|connections? .*prohibited|(?:socket|net|tls).*not implemented|not implemented.*(?:socket|net|tls)/i.test(
      message,
    )
  )
    category = "SOCKET_COMPATIBILITY";
  else if (
    /unknown command|unknown subcommand|unsupported command/i.test(message)
  )
    category = "UNSUPPORTED_COMMAND";
  else if (
    /Error running script|user_script:|Lua|script attempted/i.test(message)
  )
    category = "LUA_SCRIPT";
  else if (
    ["ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "EPIPE"].includes(
      systemCode,
    ) ||
    /socket closed/i.test(message)
  )
    category = "CONNECTION";
  const name = errors[0]?.name;
  return {
    stage,
    category,
    errorType: name && errorTypes.has(name) ? name : "UnknownError",
    systemCode,
    ...context,
  };
}

export class RedisRuntimeError extends Error {
  override name = "RedisRuntimeError";
  constructor(readonly diagnostic: ReturnType<typeof redisDiagnostic>) {
    super("Redis runtime operation failed.");
  }
}
export function redisRuntimeError(
  stage: RedisStage,
  error: unknown,
  context: RedisConnectionContext,
) {
  return error instanceof RedisRuntimeError
    ? error
    : new RedisRuntimeError(redisDiagnostic(stage, error, context));
}
