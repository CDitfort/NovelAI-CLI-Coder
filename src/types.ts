import type { ContextTelemetry } from "./context-engine.js";
import type { TaskIntent } from "./task-intent.js";

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
  name?: string;
}

export interface ChatOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
  signal?: AbortSignal;
}

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  name: string;
  ok: boolean;
  content: string;
  error?: string;
}

export type AgentEvent =
  | { type: "task_start"; task: string; projectRoot: string; startedAt: string }
  | { type: "task_intent"; intent: TaskIntent }
  | { type: "session_started"; dir: string; summaryPath: string; eventsPath: string }
  | { type: "session_finished"; dir: string; summaryPath: string; eventsPath: string }
  | {
      type: "context_pack";
      step: 0;
      tokenEstimate: number;
      budgetTokens: number;
      telemetry: ContextTelemetry;
      files: Array<{ path: string; score: number; reasons: string[]; bytes: number }>;
    }
  | { type: "model_request"; step: number }
  | { type: "model_retry"; step: number; attempt: number; maxAttempts: number; delayMs: number; error: string }
  | { type: "model_response"; step: number; content: string; toolCalls: ToolCall[] }
  | { type: "model_parse_error"; step: number; message: string; contentPreview: string }
  | { type: "deliverable_check"; step: number; ok: boolean; issues: string[] }
  | { type: "tool_start"; step: number; call: ToolCall }
  | { type: "tool_result"; step: number; call: ToolCall; result: ToolResult }
  | { type: "final"; step: number; content: string }
  | { type: "stopped"; step: number; content: string }
  | { type: "interrupted"; content: string };

export interface RunAgentOptions {
  allowWrites: boolean;
  allowShell: boolean;
  allowWeb: boolean;
  allowRootWrites?: boolean;
  projectRoot?: string;
  maxSteps: number;
  verbose: boolean;
  contextCritique?: boolean;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
}
