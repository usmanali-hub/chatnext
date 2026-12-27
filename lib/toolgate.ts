/**
 * toolgate — validate agent tool calls before they run.
 *
 * Interface shape follows the Vercel AI SDK tool pattern
 * (`tool({ description, inputSchema, execute })`) so a gate can sit in
 * front of AI SDK / MCP tools without changing their definitions.
 * This package does not depend on the AI SDK; schemas here are plain
 * TypeScript objects checked at runtime, because model output is
 * untrusted even when the types look right.
 */

export type FieldType = "string" | "number" | "boolean" | "object" | "array";

export interface FieldSchema {
  type: FieldType;
  required?: boolean;
  /** Allowed values, checked after the type check. */
  enum?: readonly unknown[];
  /** String must match. */
  pattern?: RegExp;
  /** Number bounds, inclusive. */
  min?: number;
  max?: number;
}

export interface ToolSchema {
  description: string;
  inputSchema: Record<string, FieldSchema>;
  /** Risky tools need a human yes before execute runs. */
  requiresApproval?: boolean;
}

export interface ToolCall {
  toolName: string;
  args: Record<string, unknown>;
}

export type Verdict =
  | { ok: true; needsApproval: boolean }
  | { ok: false; reason: string };

function typeOf(value: unknown): string {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

export function validateCall(
  registry: Record<string, ToolSchema>,
  call: ToolCall,
): Verdict {
  const tool = registry[call.toolName];
  if (!tool) return { ok: false, reason: `unknown tool: ${call.toolName}` };

  for (const key of Object.keys(call.args)) {
    if (!(key in tool.inputSchema)) {
      return { ok: false, reason: `${call.toolName}: unexpected arg "${key}"` };
    }
  }

  for (const [key, field] of Object.entries(tool.inputSchema)) {
    const value = call.args[key];
    if (value === undefined) {
      if (field.required) {
        return { ok: false, reason: `${call.toolName}: missing required arg "${key}"` };
      }
      continue;
    }
    if (typeOf(value) !== field.type) {
      return {
        ok: false,
        reason: `${call.toolName}: arg "${key}" must be ${field.type}, got ${typeOf(value)}`,
      };
    }
    if (field.enum && !field.enum.includes(value)) {
      return {
        ok: false,
        reason: `${call.toolName}: arg "${key}" must be one of ${field.enum.join(", ")}`,
      };
    }
    if (field.pattern && typeof value === "string" && !field.pattern.test(value)) {
      return { ok: false, reason: `${call.toolName}: arg "${key}" fails pattern ${field.pattern}` };
    }
    if (typeof value === "number") {
      if (field.min !== undefined && value < field.min) {
        return { ok: false, reason: `${call.toolName}: arg "${key}" below min ${field.min}` };
      }
      if (field.max !== undefined && value > field.max) {
        return { ok: false, reason: `${call.toolName}: arg "${key}" above max ${field.max}` };
      }
    }
  }

  return { ok: true, needsApproval: tool.requiresApproval === true };
}

/** Score a batch of recorded calls: how many pass the gate, and why not. */
export function scoreCalls(
  registry: Record<string, ToolSchema>,
  calls: ToolCall[],
): { total: number; passed: number; approval: number; failures: string[] } {
  let passed = 0;
  let approval = 0;
  const failures: string[] = [];
  for (const call of calls) {
    const verdict = validateCall(registry, call);
    if (verdict.ok) {
      passed += 1;
      if (verdict.needsApproval) approval += 1;
    } else {
      failures.push(verdict.reason);
    }
  }
  return { total: calls.length, passed, approval, failures };
}
