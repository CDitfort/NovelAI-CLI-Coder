import { pathToFileURL } from "node:url";
import type { AgentEvent, ToolCall, ToolResult } from "./types.js";

const TOKEN_PATTERN = /\bpst-[A-Za-z0-9._-]+\b/g;

interface TerminalRendererOptions {
  maxChars?: number;
  stream?: NodeJS.WriteStream;
}

export function createTerminalRenderer(options: TerminalRendererOptions = {}) {
  const stream = options.stream ?? process.stdout;
  const maxChars = options.maxChars ?? 7000;
  let taskStartedAt = Date.now();
  let sessionEventsPath: string | undefined;
  let sessionSummaryPath: string | undefined;
  let statusTimer: ReturnType<typeof setInterval> | undefined;

  const details = () => {
    if (!sessionEventsPath) {
      return "";
    }

    if (!stream.isTTY) {
      return ` ${dim("details:")} ${sessionEventsPath}`;
    }

    return ` ${dim("details:")} ${link("events", sessionEventsPath, stream)}`;
  };
  const writeActivity = (line: string) => {
    stopStatusLine();
    stream.write(`- ${line}\n`);
  };
  const startStatusLine = (label: string) => {
    stopStatusLine();
    if (!supportsLiveStatus(stream)) {
      return;
    }

    const renderStatus = () => {
      stream.write(`\rWorking ${formatElapsed(Date.now() - taskStartedAt)} - ${label}\u001b[K`);
    };
    renderStatus();
    statusTimer = setInterval(renderStatus, 1000);
  };
  const stopStatusLine = () => {
    if (!statusTimer) {
      return;
    }

    clearInterval(statusTimer);
    statusTimer = undefined;
    if (supportsLiveStatus(stream)) {
      stream.write("\r\u001b[K");
    }
  };

  return (event: AgentEvent): void => {
    if (event.type !== "model_request") {
      stopStatusLine();
    }

    switch (event.type) {
      case "session_started":
        sessionSummaryPath = event.summaryPath;
        sessionEventsPath = event.eventsPath;
        writeActivity(`${cyan("session")} ${link("summary", event.summaryPath, stream)} ${link("events", event.eventsPath, stream)}`);
        break;
      case "session_finished":
        sessionSummaryPath = event.summaryPath;
        sessionEventsPath = event.eventsPath;
        writeActivity(`${green("session saved")} ${link("summary", event.summaryPath, stream)} ${link("events", event.eventsPath, stream)}`);
        break;
      case "task_start":
        taskStartedAt = Date.now();
        writeActivity(`${cyan("task")} ${redact(event.task)}`);
        break;
      case "task_intent":
        writeActivity(`${cyan("intent")} ${redact(event.intent.summary)}`);
        break;
      case "context_pack":
        writeActivity(
          `${dim("context")} profile=${event.telemetry.profile} files=${event.files.length} tokens=${event.tokenEstimate}/${event.budgetTokens}`,
        );
        break;
      case "model_request":
        writeActivity(`${cyan("thinking")} step ${event.step}${details()}`);
        startStatusLine(`working on step ${event.step}`);
        break;
      case "model_retry":
        writeActivity(
          `${yellow(`retrying model request ${event.attempt}/${event.maxAttempts}`)} step ${event.step} in ${event.delayMs}ms: ${redact(event.error)}`,
        );
        break;
      case "model_response":
        if (event.toolCalls.length > 0) {
          writeActivity(`${cyan("tools")} step ${event.step}: ${event.toolCalls.map((call) => call.name).join(", ")}`);
        }
        break;
      case "model_parse_error":
        writeActivity(`${yellow("malformed tool response; requesting compact retry")} step ${event.step}`);
        break;
      case "deliverable_check":
        if (!event.ok) {
          writeActivity(`${yellow("deliverable check failed")} step ${event.step}: ${event.issues.join("; ")}`);
        } else {
          writeActivity(`${green("deliverable check passed")} step ${event.step}`);
        }
        break;
      case "tool_start":
        writeActivity(`${yellow("tool")} ${event.call.name}${formatToolCallSummary(event.call)}`);
        break;
      case "tool_result":
        stream.write(formatToolResult(event.call, event.result, maxChars));
        break;
      case "stopped":
        writeActivity(`${yellow("stopped")} ${redact(event.content)}`);
        break;
      case "interrupted":
        writeActivity(`${yellow("interrupted")} ${redact(event.content)}`);
        break;
      case "final":
        writeActivity(`${green("final")} step ${event.step}${sessionSummaryPath ? ` ${dim("review:")} ${link("summary", sessionSummaryPath, stream)}` : ""}`);
        break;
    }
  };
}

export function redact(value: string): string {
  return value.replace(TOKEN_PATTERN, "pst-****");
}

function formatToolCallSummary(call: ToolCall): string {
  const args = call.arguments ?? {};
  const path = typeof args.path === "string" ? ` path=${redact(args.path)}` : "";

  switch (call.name) {
    case "write_file":
      return `${path}${formatLengthArg(args.content, "content")}`;
    case "replace_in_file":
      return `${path}${formatLengthArg(args.search, "search")}${formatLengthArg(args.replace, "replace")}`;
    case "read_file":
      return path;
    case "list_files":
      return typeof args.pattern === "string" ? ` pattern=${redact(args.pattern)}` : "";
    case "search_files":
      return formatInlineArg(args.query, "query");
    case "context_search":
      return formatInlineArg(args.query, "query");
    case "run_shell":
      return formatInlineArg(args.command, "command");
    case "scaffold_static_site":
      return `${formatInlineArg(args.topic, "topic")}${formatInlineArg(args.style, "style")}`;
    case "web_search":
      return formatInlineArg(args.query, "query");
    case "fetch_url":
      return formatInlineArg(args.url, "url");
    case "generate_content":
      return `${formatLengthArg(args.prompt, "prompt")}${formatInlineArg(args.purpose, "purpose")}`;
    case "generate_image":
      return `${formatLengthArg(args.prompt, "prompt")}${formatInlineArg(args.model, "model")}`;
    default:
      return ` ${formatCompactArgs(call)}`;
  }
}

function formatCompactArgs(call: ToolCall): string {
  const compactArgs = Object.fromEntries(
    Object.entries(call.arguments ?? {}).map(([key, value]) => {
      if (typeof value === "string" && value.length > 500) {
        return [key, `<${value.length} chars>`];
      }

      return [key, value];
    }),
  );

  return `${dim("args")} ${redact(JSON.stringify(compactArgs))}`;
}

function formatToolResult(call: ToolCall, result: ToolResult, maxChars: number): string {
  if (!result.ok) {
    return `- ${red("failed")} ${result.name}: ${redact(result.error ?? "unknown error")}\n`;
  }

  const summary = summarizeToolResult(call, result);
  if (summary) {
    return `- ${summary}\n`;
  }

  const content = truncate(redact(result.content), maxChars);
  return `- ${green("ok")} ${result.name}\n${indent(content)}\n`;
}

function summarizeToolResult(call: ToolCall, result: ToolResult): string | undefined {
  switch (result.name) {
    case "write_file":
      return summarizeWriteFileResult(result.content);
    case "replace_in_file":
      return summarizeReplaceResult(result.content);
    case "list_files":
      return summarizeListFilesResult(result.content);
    case "read_file":
      return summarizeReadFileResult(call, result.content);
    case "search_files":
      return summarizeSearchResult(result.content);
    case "run_shell":
      return summarizeShellResult(result.content);
    case "scaffold_static_site":
      return summarizeGeneratedAssetResult(result.content, "scaffolded static site");
    case "generate_content":
      return `${green("generated content")} (${result.content.length} chars)`;
    case "generate_image":
      return summarizeGeneratedAssetResult(result.content, "generated image asset");
    default:
      return undefined;
  }
}

function summarizeWriteFileResult(content: string): string | undefined {
  const match = content.match(/^(Created|Rewrote)\s+(.+?)\s+\((\d+)\s+chars\)\.(?:\s+Previous size:\s+(\d+)\s+chars\.)?/m);
  if (!match) {
    return undefined;
  }

  const [, action, filePath, charCount] = match;
  const preview = extractFirstFence(content);
  const lineCount = preview ? countLines(preview) : undefined;
  const lineSummary =
    action === "Created" && lineCount !== undefined
      ? `(+${lineCount} -0)`
      : lineCount !== undefined
        ? `(${lineCount} lines, ${charCount} chars)`
        : `(${charCount} chars)`;

  return `${green(action)} ${redact(filePath)} ${lineSummary}`;
}

function summarizeReplaceResult(content: string): string | undefined {
  const match = content.match(/^Updated\s+(.+)\.$/m);
  if (!match) {
    return undefined;
  }

  const counts = countBeforeAfterLines(content);
  const countText = counts ? `(+${counts.after} -${counts.before})` : "";
  return `${green("Edited")} ${redact(match[1])}${countText ? ` ${countText}` : ""}`;
}

function summarizeListFilesResult(content: string): string {
  if (content.trim() === "(no files found)") {
    return `${green("listed files")} (none)`;
  }

  const lines = content.split(/\r?\n/).filter(Boolean);
  const preview = lines.slice(0, 12).join("\n");
  const suffix = lines.length > 12 ? `\n  ... ${lines.length - 12} more` : "";
  return `${green("listed files")} (${lines.length})\n${indent(preview)}${suffix}`;
}

function summarizeReadFileResult(call: ToolCall, content: string): string {
  const filePath = typeof call.arguments?.path === "string" ? call.arguments.path : "file";
  return `${green("read")} ${redact(filePath)} (${countLines(content)} lines)`;
}

function summarizeSearchResult(content: string): string {
  if (content.trim() === "(no matches)") {
    return `${green("searched files")} (no matches)`;
  }

  const lines = content.split(/\r?\n/).filter(Boolean);
  const preview = lines.slice(0, 8).join("\n");
  const suffix = lines.length > 8 ? `\n  ... ${lines.length - 8} more` : "";
  return `${green("searched files")} (${lines.length} matches)\n${indent(redact(preview))}${suffix}`;
}

function summarizeShellResult(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) {
    return `${green("shell")} completed`;
  }

  return `${green("shell")} output\n${indent(truncate(redact(trimmed), 1400))}`;
}

function summarizeGeneratedAssetResult(content: string, label: string): string {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().startsWith("- "));
  if (lines.length === 0) {
    return `${green(label)} (${content.length} chars)`;
  }

  return `${green(label)} (${lines.length})\n${indent(lines.map((line) => redact(line.replace(/^-\s*/, ""))).join("\n"))}`;
}

function extractFirstFence(content: string): string | undefined {
  const match = content.match(/```(?:[a-z]+)?\r?\n([\s\S]*?)\r?\n```/i);
  return match?.[1];
}

function countBeforeAfterLines(content: string): { before: number; after: number } | undefined {
  const fence = extractFirstFence(content);
  if (!fence) {
    return undefined;
  }

  const beforeMatch = fence.match(/--- before\r?\n([\s\S]*?)\r?\n\+\+\+ after/);
  const afterMatch = fence.match(/\+\+\+ after\r?\n([\s\S]*)$/);
  if (!beforeMatch || !afterMatch) {
    return undefined;
  }

  return {
    before: countLines(beforeMatch[1].replace(/^ /gm, "")),
    after: countLines(afterMatch[1].replace(/^ /gm, "")),
  };
}

function formatLengthArg(value: unknown, label: string): string {
  return typeof value === "string" ? ` ${label}=<${value.length} chars>` : "";
}

function formatInlineArg(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    return "";
  }

  return ` ${label}=${JSON.stringify(truncateInline(redact(value), 96))}`;
}

function truncateInline(value: string, maxChars: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 3)}...`;
}

function countLines(value: string): number {
  if (value.length === 0) {
    return 0;
  }

  return value.split(/\r?\n/).length;
}

function indent(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => `  ${line}`)
    .join("\n");
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }

  return `${value.slice(0, maxChars)}\n...[output truncated]`;
}

function color(code: number, value: string): string {
  if (!process.stdout.isTTY || process.env.NO_COLOR) {
    return value;
  }

  return `\u001b[${code}m${value}\u001b[0m`;
}

function dim(value: string): string {
  return color(2, value);
}

function red(value: string): string {
  return color(31, value);
}

function green(value: string): string {
  return color(32, value);
}

function yellow(value: string): string {
  return color(33, value);
}

function cyan(value: string): string {
  return color(36, value);
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function supportsLiveStatus(stream: NodeJS.WriteStream): boolean {
  return Boolean(stream.isTTY) && !process.env.NO_COLOR;
}

function link(label: string, filePath: string, stream: NodeJS.WriteStream): string {
  if (process.env.NO_COLOR || !stream.isTTY) {
    return `${label}: ${filePath}`;
  }

  const href = pathToFileURL(filePath).href;
  return `\u001b]8;;${href}\u0007${label}\u001b]8;;\u0007`;
}
