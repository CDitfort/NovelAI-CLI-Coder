import { z } from "zod";
import type { ToolCall } from "./types.js";

const ToolCallSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.unknown()).default({}),
});

const ToolEnvelopeSchema = z.union([
  z.object({
    tool_calls: z.array(ToolCallSchema).min(1).max(4),
  }),
  ToolCallSchema.transform((call) => ({ tool_calls: [call] })),
  z.array(ToolCallSchema).min(1).max(4).transform((calls) => ({ tool_calls: calls })),
]);

export function extractToolCalls(text: string): ToolCall[] {
  const candidates = [
    ...extractTaggedJson(text),
    ...extractFencedJson(text),
    text.trim(),
  ];

  for (const candidate of candidates) {
    const parsed = parseCandidate(candidate);
    if (parsed.length > 0) {
      return parsed;
    }
  }

  const naturalLanguageCalls = parseNaturalLanguageToolCalls(text);
  if (naturalLanguageCalls.length > 0) {
    return naturalLanguageCalls;
  }

  return [];
}

function parseCandidate(candidate: string): ToolCall[] {
  try {
    const json = JSON.parse(candidate);
    const parsed = ToolEnvelopeSchema.safeParse(json);
    return parsed.success ? parsed.data.tool_calls : [];
  } catch {
    return [];
  }
}

function extractFencedJson(text: string): string[] {
  const matches = text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
  return [...matches].map((match) => match[1].trim());
}

function extractTaggedJson(text: string): string[] {
  const matches = text.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi);
  return [...matches].map((match) => match[1].trim());
}

function parseNaturalLanguageToolCalls(text: string): ToolCall[] {
  const calls: ToolCall[] = [];
  const codeBlock = extractFirstCodeBlock(text);

  parseListFilesLine(text, calls);
  parseSearchFilesLine(text, calls);
  parseContextSearchLine(text, calls);
  parseReadFileLine(text, calls);
  parseGenerateImageLine(text, calls);
  parseGenerateContentLine(text, calls);
  parseWriteFile(text, calls, codeBlock);

  return calls;
}

function parseListFilesLine(text: string, calls: ToolCall[]): void {
  const match = text.match(/^(?:-|\*|\d+[\).\]])?\s*(?:list|show)\s+files\b([^\n]*)$/im);
  if (!match) {
    return;
  }

  const rest = match[1].trim();
  const pattern = rest.match(/\b(?:in|under)\s+([^\n,.;]+)\b/i)?.[1]?.trim();

  calls.push({
    name: "list_files",
    arguments: {
      pattern: pattern || "**/*",
    },
  });
}

function parseSearchFilesLine(text: string, calls: ToolCall[]): void {
  const match = text.match(
    /^(?:-|\*|\d+[\).\]])?\s*(?:search|find)\s+files?\s+(?:for\s+)?["']([^"']+)["'](?:\s+(?:in)\s+([^\n,.;]+))?/im,
  );

  if (!match) {
    return;
  }

  calls.push({
    name: "search_files",
    arguments: {
      query: match[1].trim(),
      glob: match[2]?.trim(),
    },
  });
}

function parseContextSearchLine(text: string, calls: ToolCall[]): void {
  const match = text.match(/^(?:-|\*|\d+[\).\]])?\s*context\s+search\s+(?:for\s+)?["']([^"']+)["']/im);
  if (!match) {
    return;
  }

  calls.push({
    name: "context_search",
    arguments: {
      query: match[1].trim(),
    },
  });
}

function parseReadFileLine(text: string, calls: ToolCall[]): void {
  const match = text.match(/^(?:-|\*|\d+[\).\]])?\s*(?:read|open)\s+file\s+([^\n`]+?)(?:\s|$)/im);
  if (!match) {
    return;
  }

  const path = match[1].trim().replace(/`/g, "");
  if (!path) {
    return;
  }

  calls.push({
    name: "read_file",
    arguments: { path },
  });
}

function parseGenerateImageLine(text: string, calls: ToolCall[]): void {
  const match = text.match(
    /^(?:-|\*|\d+[\).\]])?\s*(?:generate(?:_?image)?|create|make)\s+(?:an?\s+)?(?:image|picture|photo|visual)\b\s*(?:for|of|from)?\s*["']([^"']+)["']/im,
  );

  if (!match) {
    return;
  }

  calls.push({
    name: "generate_image",
    arguments: {
      prompt: match[1].trim(),
    },
  });
}

function parseGenerateContentLine(text: string, calls: ToolCall[]): void {
  const match = text.match(
    /^(?:-|\*|\d+[\).\]])?\s*(?:generate(?:_?content)?|draft|write)\s+(?:content|copy|text|prose)?\b[^"\n]*?(?::\s*|\s+for\s+|["'])?([^.\n"']+)$/im,
  );
  if (!match) {
    return;
  }

  calls.push({
    name: "generate_content",
    arguments: {
      prompt: match[1].trim(),
      format: "text",
    },
  });
}

function parseWriteFile(text: string, calls: ToolCall[], codeBlock: string | undefined): void {
  const inlineMatch = text.match(
    /^(?:-|\*|\d+[\).\]])?\s*(?:write|create|make)\s+(?:a\s+)?file\s+["']([^"']+)["'][^\n]*?(?:with|containing|content[:：])\s+[\n:]*\s*([^\n`].*)$/im,
  );
  if (inlineMatch) {
    calls.push({
      name: "write_file",
      arguments: {
        path: inlineMatch[1].trim(),
        content: inlineMatch[2].trim(),
      },
    });
    return;
  }

  const blockMatch = text.match(
    /^(?:-|\*|\d+[\).\]])?\s*(?:write|create|make)\s+(?:a\s+)?file\s+["']([^"']+)["'][^\n]*?(?:with|containing|content)?[^\n`]*\n```[\w-]*\n[\s\S]*?\n```/im,
  );
  if (!blockMatch || !codeBlock) {
    return;
  }

  calls.push({
    name: "write_file",
    arguments: {
      path: blockMatch[1].trim(),
      content: codeBlock,
    },
  });
}

function extractFirstCodeBlock(text: string): string | undefined {
  const match = text.match(/```[\w-]*\n([\s\S]*?)\n```/);
  return match?.[1]?.trim();
}
