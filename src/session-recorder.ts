import { execFile } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { AppConfig } from "./config.js";
import { estimateTokens } from "./context.js";
import { redact } from "./terminal.js";
import type { AgentEvent, ToolCall, ToolResult } from "./types.js";

const execFileAsync = promisify(execFile);
const DEFAULT_EVENT_CHARS = 20000;

export interface SessionRecorderOptions {
  root: string;
  sessionDir: string;
  maxFieldChars?: number;
  command: "ask" | "code" | "interactive";
  task: string;
  config: Pick<
    AppConfig,
    | "model"
    | "baseUrl"
    | "contextTokens"
    | "promptTokens"
    | "contextEngineTokens"
    | "contextProfile"
    | "maxOutputTokens"
    | "temperature"
    | "topP"
    | "topK"
    | "minP"
    | "frequencyPenalty"
    | "presencePenalty"
    | "seed"
    | "requestTimeoutMs"
    | "requestRetries"
    | "modelStepRetries"
    | "modelStepRetryDelayMs"
  >;
  flags: {
    allowWrites: boolean;
    allowShell: boolean;
    allowWeb: boolean;
    maxSteps: number;
    temperature?: number;
    projectRoot?: string;
  };
}

interface SessionStats {
  modelRequests: number;
  modelRetries: number;
  modelParseErrors: number;
  deliverableFailures: number;
  modelResponses: number;
  toolCalls: number;
  toolFailures: number;
  finalStatus: "running" | "final" | "stopped" | "error" | "interrupted";
  finalAnswer?: string;
  contextFiles: string[];
  contextTelemetry?: Extract<AgentEvent, { type: "context_pack" }>["telemetry"];
  tools: Record<string, number>;
}

export class SessionRecorder {
  readonly dir: string;
  private readonly startedAt = new Date();
  private readonly maxFieldChars: number;
  private readonly stats: SessionStats = {
    modelRequests: 0,
    modelRetries: 0,
    modelParseErrors: 0,
    deliverableFailures: 0,
    modelResponses: 0,
    toolCalls: 0,
    toolFailures: 0,
    finalStatus: "running",
    contextFiles: [],
    tools: {},
  };
  private stream?: WriteStream;

  private constructor(private readonly options: SessionRecorderOptions, dir: string) {
    this.dir = dir;
    this.maxFieldChars = options.maxFieldChars ?? DEFAULT_EVENT_CHARS;
  }

  static async start(options: SessionRecorderOptions): Promise<SessionRecorder> {
    const dir = path.join(options.sessionDir, sessionName(options.command));
    await fs.mkdir(dir, { recursive: true });

    const recorder = new SessionRecorder(options, dir);
    recorder.stream = createWriteStream(path.join(dir, "session.jsonl"), { flags: "a", encoding: "utf8" });
    await recorder.writeMetadata();
    recorder.record({
      type: "session_start",
      command: options.command,
      task: options.task,
      flags: options.flags,
      config: options.config,
    });
    return recorder;
  }

  recordAgentEvent(event: AgentEvent): void {
    this.updateStats(event);
    this.record({ type: "agent_event", event });
  }

  recordError(error: unknown): void {
    this.stats.finalStatus = "error";
    this.record({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }

  async finish(): Promise<void> {
    this.record({ type: "session_end", stats: this.stats, elapsedMs: Date.now() - this.startedAt.getTime() });
    await this.writeSummary();
    await this.writeDiff();
    await closeStream(this.stream);
  }

  private record(value: Record<string, unknown>): void {
    const event = sanitizeForRecording(
      {
        timestamp: new Date().toISOString(),
        ...value,
      },
      this.maxFieldChars,
    );
    this.stream?.write(`${JSON.stringify(event)}\n`);
  }

  private updateStats(event: AgentEvent): void {
    switch (event.type) {
      case "context_pack":
        this.stats.contextFiles = event.files.map((file) => file.path);
        this.stats.contextTelemetry = event.telemetry;
        break;
      case "model_request":
        this.stats.modelRequests += 1;
        break;
      case "model_retry":
        this.stats.modelRetries += 1;
        break;
      case "model_response":
        this.stats.modelResponses += 1;
        break;
      case "model_parse_error":
        this.stats.modelParseErrors += 1;
        break;
      case "deliverable_check":
        if (!event.ok) {
          this.stats.deliverableFailures += 1;
        }
        break;
      case "tool_start":
        this.stats.toolCalls += 1;
        this.stats.tools[event.call.name] = (this.stats.tools[event.call.name] ?? 0) + 1;
        break;
      case "tool_result":
        if (!event.result.ok) {
          this.stats.toolFailures += 1;
        }
        break;
      case "final":
        this.stats.finalStatus = "final";
        this.stats.finalAnswer = event.content;
        break;
      case "stopped":
        this.stats.finalStatus = "stopped";
        this.stats.finalAnswer = event.content;
        break;
      case "interrupted":
        this.stats.finalStatus = "interrupted";
        this.stats.finalAnswer = event.content;
        break;
    }
  }

  private async writeMetadata(): Promise<void> {
    const metadata = sanitizeForRecording(
      {
        startedAt: this.startedAt.toISOString(),
        command: this.options.command,
        task: this.options.task,
        config: this.options.config,
        flags: this.options.flags,
      },
      this.maxFieldChars,
    );

    await fs.writeFile(path.join(this.dir, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  }

  private async writeSummary(): Promise<void> {
    const lines = [
      "# Session Summary",
      "",
      `Started: ${this.startedAt.toISOString()}`,
      `Command: ${this.options.command}`,
      `Task: ${redact(this.options.task)}`,
      `Status: ${this.stats.finalStatus}`,
      `Elapsed: ${Date.now() - this.startedAt.getTime()} ms`,
      "",
      "## Budgets",
      "",
      `Model: ${this.options.config.model}`,
      `Prompt tokens: ${this.options.config.promptTokens}`,
      `Context engine tokens: ${this.options.config.contextEngineTokens}`,
      `Context profile: ${this.options.config.contextProfile}`,
      `Max output tokens: ${this.options.config.maxOutputTokens}`,
      `Temperature: ${this.options.config.temperature}`,
      `Top P: ${this.options.config.topP}`,
      `Top K: ${this.options.config.topK ?? "(unset)"}`,
      `Min P: ${this.options.config.minP}`,
      `Seed: ${this.options.config.seed ?? "(unset)"}`,
      `Request timeout: ${this.options.config.requestTimeoutMs} ms`,
      `Request retries: ${this.options.config.requestRetries}`,
      `Model step retries: ${this.options.config.modelStepRetries}`,
      `Model step retry delay: ${this.options.config.modelStepRetryDelayMs} ms`,
      "",
      "## Activity",
      "",
      `Model requests: ${this.stats.modelRequests}`,
      `Model retries: ${this.stats.modelRetries}`,
      `Model parse errors: ${this.stats.modelParseErrors}`,
      `Deliverable check failures: ${this.stats.deliverableFailures}`,
      `Model responses: ${this.stats.modelResponses}`,
      `Tool calls: ${this.stats.toolCalls}`,
      `Tool failures: ${this.stats.toolFailures}`,
      `Tools used: ${formatTools(this.stats.tools)}`,
      "",
      "## Retrieved Context",
      "",
      `Profile: ${this.stats.contextTelemetry?.profile ?? "(none)"}`,
      this.stats.contextTelemetry
        ? `Tokens: ${this.stats.contextTelemetry.tokenEstimate}/${this.stats.contextTelemetry.budgetTokens}`
        : "Tokens: (none)",
      this.stats.contextTelemetry
        ? `Candidates: ${this.stats.contextTelemetry.candidateFiles}; selected files: ${this.stats.contextTelemetry.selectedFiles}; selected chunks: ${this.stats.contextTelemetry.selectedChunks}`
        : "Candidates: (none)",
      `Project root: ${this.options.flags.projectRoot ?? "(not set)"}`,
      "",
      this.stats.contextFiles.length > 0
        ? this.stats.contextFiles.map((file) => `- ${file}`).join("\n")
        : "(no context files recorded)",
      "",
      "## Final Answer",
      "",
      this.stats.finalAnswer ? truncate(redact(this.stats.finalAnswer), this.maxFieldChars) : "(none)",
      "",
      "## Review Checklist",
      "",
      "- Did context retrieval select the right files?",
      "- Did the model inspect exact code before editing?",
      "- Did tool JSON parse cleanly?",
      "- Were writes narrowly scoped?",
      "- Were tests or checks run when appropriate?",
      "- Did the final answer match verified tool output?",
      "",
      "Files:",
      "",
      "- `session.jsonl`: structured redacted event stream",
      "- `metadata.json`: command, task, config, and flags",
      "- `final.diff`: git diff if the workspace is a git repo",
    ];

    await fs.writeFile(path.join(this.dir, "summary.md"), `${lines.join("\n")}\n`, "utf8");
  }

  private async writeDiff(): Promise<void> {
    try {
      const { stdout } = await execFileAsync("git", ["diff", "--", "."], {
        cwd: this.options.root,
        timeout: 15000,
        maxBuffer: 5 * 1024 * 1024,
      });
      await fs.writeFile(path.join(this.dir, "final.diff"), redact(stdout), "utf8");
    } catch {
      await fs.writeFile(path.join(this.dir, "final.diff"), "No git diff available.\n", "utf8");
    }
  }
}

export function sanitizeForRecording(value: unknown, maxFieldChars = DEFAULT_EVENT_CHARS): unknown {
  if (typeof value === "string") {
    return truncate(redact(value), maxFieldChars);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForRecording(item, maxFieldChars));
  }

  const output: Record<string, unknown> = {};

  for (const [key, rawValue] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      output[key] = "[redacted]";
      continue;
    }

    if (key === "call") {
      output[key] = sanitizeToolCall(rawValue as ToolCall, maxFieldChars);
      continue;
    }

    if (key === "result") {
      output[key] = sanitizeToolResult(rawValue as ToolResult, maxFieldChars);
      continue;
    }

    output[key] = sanitizeForRecording(rawValue, maxFieldChars);
  }

  return output;
}

function sanitizeToolCall(call: ToolCall, maxFieldChars: number): ToolCall {
  return {
    name: call.name,
    arguments: sanitizeForRecording(call.arguments, maxFieldChars) as Record<string, unknown>,
  };
}

function sanitizeToolResult(result: ToolResult, maxFieldChars: number): ToolResult {
  return {
    name: result.name,
    ok: result.ok,
    content: truncate(redact(result.content), maxFieldChars),
    error: result.error ? truncate(redact(result.error), maxFieldChars) : undefined,
  };
}

function sessionName(command: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${timestamp}-${command}`;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalized.endsWith("tokens") || normalized === "tokens") {
    return false;
  }

  return (
    normalized.includes("apikey") ||
    normalized.includes("authorization") ||
    normalized === "token" ||
    normalized.endsWith("token") ||
    normalized.includes("secret") ||
    normalized.includes("password") ||
    normalized === "env"
  );
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }

  return `${value.slice(0, maxChars)}\n...[truncated ${value.length - maxChars} chars, approx ${estimateTokens(value.slice(maxChars))} tokens]`;
}

function formatTools(tools: Record<string, number>): string {
  const entries = Object.entries(tools);
  if (entries.length === 0) {
    return "(none)";
  }

  return entries.map(([name, count]) => `${name} x${count}`).join(", ");
}

function closeStream(stream: WriteStream | undefined): Promise<void> {
  if (!stream) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    stream.end((error?: Error | null) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}
