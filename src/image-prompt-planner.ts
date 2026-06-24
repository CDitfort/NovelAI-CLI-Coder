import type { ChatMessage } from "./types.js";

export interface ImagePromptPlanPage {
  file: string;
  nav: string;
  heading: string;
  summary: string;
  callout?: string;
}

export interface ImagePromptPlanSlot {
  name: string;
  width: number;
  height: number;
  promptHint: string;
}

export interface ImagePromptPlanRequest {
  topic: string;
  style: string;
  audience?: string;
  globalPrompt?: string;
  pages: ImagePromptPlanPage[];
  slots: ImagePromptPlanSlot[];
}

export interface ImagePromptPlanEntry {
  file: string;
  slot: string;
  positivePrompt: string;
  negativePrompt: string;
}

export interface ImagePromptPlan {
  prompts: ImagePromptPlanEntry[];
}

export function buildImagePromptPlanMessages(request: ImagePromptPlanRequest): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are GLM acting as a NovelAI image prompt planner for a coding agent.",
        "Return strict JSON only. Do not emit markdown, comments, or tool calls.",
        "Write one positivePrompt and one negativePrompt for every page/slot pair.",
        "Prompts must be general-purpose across website topics, then specific to the current website topic and page purpose. Never reuse coffee, wellness, cafe, medical, or product-packaging imagery unless the topic specifically requires it.",
        "Use NovelAI-friendly comma-separated tags and phrases. Make the positive prompt realistic: real objects, exact setting, viewpoint, composition framing, lighting, contact shadows, physically plausible scale, and no readable text.",
        "Do not mention cameras, lenses, tripods, or photography gear in positive prompts; image models may render those objects literally.",
        "Make the negative prompt dynamic for that image: exclude off-topic objects, fake products, packaging, labels, logos, watermarks, unreadable text artifacts, cameras, lenses, tripods, impossible physics, floating objects, warped geometry, CGI/render look, and style drift.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Topic: ${request.topic}`,
        `Style: ${request.style}`,
        request.audience ? `Audience: ${request.audience}` : undefined,
        request.globalPrompt ? `Global image brief: ${request.globalPrompt}` : undefined,
        `Pages:\n${JSON.stringify(request.pages, null, 2)}`,
        `Slots:\n${JSON.stringify(request.slots, null, 2)}`,
        "Return JSON with this exact shape:",
        '{"prompts":[{"file":"index.html","slot":"hero","positivePrompt":"...","negativePrompt":"..."}]}',
      ]
        .filter((part): part is string => Boolean(part))
        .join("\n\n"),
    },
  ];
}

export function parseImagePromptPlan(raw: string, request: ImagePromptPlanRequest): ImagePromptPlan {
  const parsed = parseJsonObject(raw);
  const record = isRecord(parsed) ? parsed : {};
  const rawPrompts = Array.isArray(record.prompts) ? record.prompts : [];
  const validFiles = new Set(request.pages.map((page) => page.file));
  const validSlots = new Set(request.slots.map((slot) => slot.name));
  const seen = new Set<string>();
  const prompts: ImagePromptPlanEntry[] = [];

  for (const value of rawPrompts) {
    if (!isRecord(value)) {
      continue;
    }

    const file = cleanString(value.file, 120);
    const slot = cleanString(value.slot, 80);
    const positivePrompt = cleanString(value.positivePrompt, 900);
    const negativePrompt = cleanString(value.negativePrompt, 900);
    const key = `${file}\0${slot}`;

    if (!validFiles.has(file) || !validSlots.has(slot) || !positivePrompt || !negativePrompt || seen.has(key)) {
      continue;
    }

    seen.add(key);
    prompts.push({ file, slot, positivePrompt, negativePrompt });
  }

  return { prompts };
}

function parseJsonObject(raw: string): unknown {
  const candidates = [
    raw.trim(),
    raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim(),
    raw.match(/\{[\s\S]*\}/)?.[0]?.trim(),
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }

  return undefined;
}

function cleanString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
