import type { NovelAIClient } from "./novelai.js";
import type { ChatMessage, ChatOptions } from "./types.js";

export interface ContentDraftRequest {
  prompt: string;
  purpose?: string;
  context?: string;
  format?: string;
  constraints?: string;
}

export interface ContentDraftOptions {
  model: string;
  maxTokens: number;
  temperature: number;
  topP: number;
  minP: number;
}

export function buildContentDraftMessages(request: ContentDraftRequest): ChatMessage[] {
  const purpose = request.purpose?.trim() || "project content";
  const sections = [
    `Purpose: ${purpose}`,
    request.format ? `Format: ${request.format.trim()}` : undefined,
    request.constraints ? `Constraints:\n${request.constraints.trim()}` : undefined,
    request.context ? `Project context:\n${request.context.trim()}` : undefined,
    `Draft request:\n${request.prompt.trim()}`,
  ].filter(Boolean);

  return [
    {
      role: "system",
      content: [
        "You are Xialong, used here only as a content drafting model.",
        "Write polished prose, UX copy, documentation, creative text, and image prompts.",
        "Do not claim files were changed. Do not emit tool-call JSON. The GLM controller will review and apply your draft.",
      ].join("\n"),
    },
    {
      role: "user",
      content: sections.join("\n\n"),
    },
  ];
}

export async function generateContentDraft(
  client: NovelAIClient,
  request: ContentDraftRequest,
  options: ContentDraftOptions,
): Promise<string> {
  const chatOptions: ChatOptions = {
    model: options.model,
    maxTokens: options.maxTokens,
    temperature: options.temperature,
    topP: options.topP,
    minP: options.minP,
  };

  return client.chat(buildContentDraftMessages(request), chatOptions);
}
