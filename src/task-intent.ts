import { inferProjectRootFromTask } from "./project-intent.js";

export type TaskKind = "frontend" | "code" | "research" | "content" | "image" | "unknown";

export interface TaskIntent {
  kind: TaskKind;
  projectName?: string;
  pageCount?: number;
  requestedFiles: string[];
  wantsExternalCss: boolean;
  wantsJavaScript: boolean;
  wantsImages: boolean;
  wantsGeneratedImages: boolean;
  wantsContentGeneration: boolean;
  designQualities: string[];
  summary: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function analyzeTaskIntent(task: string): TaskIntent {
  const projectName = inferProjectRootFromTask(task);
  const pageCount = extractRequestedPageCount(task);
  const requestedFiles = extractRequestedFiles(task);
  const designQualities = extractDesignQualities(task);
  const wantsExternalCss = /\b(?:external\s+stylesheet|stylesheet|css|style|styling)\b/i.test(task);
  const wantsJavaScript = /\b(?:javascript|java\s*script|vanilla\s+js|\bjs\b|interactive|menu|form|filter|accordion|carousel)\b/i.test(task);
  const wantsImages = /\b(?:image|images|photo|photos|picture|pictures|visual|visuals|graphic|graphics|hero|asset|assets)\b/i.test(task);
  const wantsGeneratedImages =
    /\b(?:generate|generated|create|make)\b[\s\S]{0,100}\b(?:image|images|photo|photos|picture|pictures|visual|visuals|graphic|graphics|hero|asset|assets)\b/i.test(
      task,
    );
  const wantsContentGeneration = /\b(?:copy|prose|content|article|blog|story|about\s+page|ux\s+copy|marketing)\b/i.test(task);
  const kind = inferTaskKind(task, {
    pageCount,
    requestedFiles,
    wantsImages,
    wantsGeneratedImages,
    wantsContentGeneration,
  });

  return {
    kind,
    projectName,
    pageCount,
    requestedFiles,
    wantsExternalCss,
    wantsJavaScript,
    wantsImages,
    wantsGeneratedImages,
    wantsContentGeneration,
    designQualities,
    summary: buildSummary({
      kind,
      projectName,
      pageCount,
      requestedFiles,
      wantsExternalCss,
      wantsJavaScript,
      wantsImages,
      wantsGeneratedImages,
      wantsContentGeneration,
      designQualities,
    }),
  };
}

export function formatTaskIntentForPrompt(intent: TaskIntent): string {
  const lines = [
    "Natural language task interpretation:",
    `- Task type: ${intent.kind}`,
    intent.projectName ? `- Project/folder target: ${intent.projectName}` : undefined,
    intent.pageCount ? `- Requested page count: ${intent.pageCount}` : undefined,
    intent.requestedFiles.length > 0 ? `- Explicit files: ${intent.requestedFiles.join(", ")}` : undefined,
    intent.wantsExternalCss ? "- External stylesheet expected." : undefined,
    intent.wantsJavaScript ? "- JavaScript behavior expected." : undefined,
    intent.wantsImages ? "- Visual/image assets expected." : undefined,
    intent.wantsGeneratedImages ? "- User likely expects generated image assets if image generation is enabled." : undefined,
    intent.wantsContentGeneration ? "- User-facing content/copy quality matters." : undefined,
    intent.designQualities.length > 0 ? `- Design qualities: ${intent.designQualities.join(", ")}` : undefined,
    "- If this interpretation conflicts with the literal user request, obey the user request and use tools to clarify through implementation evidence.",
  ].filter((line): line is string => Boolean(line));

  return `${lines.join("\n")}\n\n`;
}

function inferTaskKind(
  task: string,
  signals: Pick<TaskIntent, "pageCount" | "requestedFiles" | "wantsImages" | "wantsGeneratedImages" | "wantsContentGeneration">,
): TaskKind {
  if (
    /\b(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page|html|css|javascript|vanilla\s+js|page|pages)\b/i.test(
      task,
    ) ||
    signals.pageCount ||
    signals.requestedFiles.some((file) => /\.(?:html|css|js)$/i.test(file))
  ) {
    return "frontend";
  }

  if (
    signals.wantsGeneratedImages ||
    /\b(?:generate|generated|create|make)\b[\s\S]{0,100}\b(?:image|photo|picture|visual|graphic|hero)\b/i.test(task)
  ) {
    return "image";
  }

  if (/\b(?:research|search|look\s+up|find\s+sources|browse|internet|latest)\b/i.test(task)) {
    return "research";
  }

  if (signals.wantsContentGeneration && !/\b(?:code|fix|bug|implement|refactor|test)\b/i.test(task)) {
    return "content";
  }

  if (/\b(?:code|fix|bug|implement|refactor|test|build|create|write|update)\b/i.test(task)) {
    return "code";
  }

  return "unknown";
}

function extractRequestedPageCount(task: string): number | undefined {
  const digitMatch = task.match(/\b(\d{1,2})\s*(?:page|pages)\b/i);
  if (digitMatch) {
    return clampCount(Number.parseInt(digitMatch[1], 10));
  }

  const wordMatch = task.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:page|pages)\b/i);
  if (!wordMatch) {
    return undefined;
  }

  return clampCount(NUMBER_WORDS[wordMatch[1].toLowerCase()]);
}

function extractRequestedFiles(task: string): string[] {
  const matches = task.match(/\b[a-z0-9][a-z0-9_-]*\.(?:html|css|js|ts|tsx|jsx|json|md|txt|svg|png|jpg|jpeg|webp)\b/gi) ?? [];
  return [...new Set(matches.map((file) => file.trim()))];
}

function extractDesignQualities(task: string): string[] {
  const qualities = [
    "modern",
    "sleek",
    "clean",
    "polished",
    "professional",
    "responsive",
    "minimal",
    "premium",
    "visual",
    "visually appealing",
    "complex",
    "rich",
  ];

  return qualities.filter((quality) => new RegExp(`\\b${quality.replace(/\s+/g, "\\s+")}\\b`, "i").test(task));
}

function clampCount(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 && value <= 50 ? value : undefined;
}

function buildSummary(intent: Omit<TaskIntent, "summary">): string {
  const parts: string[] = [intent.kind];
  if (intent.projectName) {
    parts.push(`project=${intent.projectName}`);
  }

  if (intent.pageCount) {
    parts.push(`pages=${intent.pageCount}`);
  }

  if (intent.requestedFiles.length > 0) {
    parts.push(`files=${intent.requestedFiles.length}`);
  }

  if (intent.designQualities.length > 0) {
    parts.push(`design=${intent.designQualities.join("/")}`);
  }

  if (intent.wantsExternalCss) {
    parts.push("css");
  }

  if (intent.wantsJavaScript) {
    parts.push("js");
  }

  if (intent.wantsImages) {
    parts.push("images");
  }

  return parts.join(" ");
}
