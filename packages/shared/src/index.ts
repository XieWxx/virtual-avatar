import { randomUUID } from "node:crypto";
export const API_VERSION = "1";
export const EVENT_VERSION = 1;
export const SAVE_VERSION = 1;
export const RULE_VERSION = 1;
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export type ErrorCode =
  | "VALIDATION"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONFIRM_REQUIRED"
  | "UNSUPPORTED_VERSION"
  | "RULE_REJECTED"
  | "INTERNAL";
export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public status = 400,
    public recoveryHint = "请检查输入后重试",
    public details?: unknown,
  ) {
    super(message);
  }
}
export function errorBody(e: AppError, requestId: string) {
  return {
    code: e.code,
    message: e.message,
    details: e.details ?? null,
    recoveryHint: e.recoveryHint,
    requestId,
  };
}
export function mcpError(e: AppError, requestId: string) {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(errorBody(e, requestId)) }],
  };
}
export function log(
  level: string,
  message: string,
  fields: Record<string, unknown> = {},
) {
  if (process.env.LOG_LEVEL === "silent") return;
  process.stdout.write(
    JSON.stringify({ level, message, time: now(), ...fields }) + "\n",
  );
}
export function requireString(value: unknown, name: string, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new AppError(
      "VALIDATION",
      `${name} 必须是非空字符串`,
      400,
      `请填写有效的 ${name}`,
    );
  return value.trim();
}
