import { promises as fs } from "node:fs";
import path from "node:path";
import { analyzeTaskIntent, formatTaskIntentForPrompt } from "./task-intent.js";
import { buildFrontendTaskGuidance } from "./frontend-skill.js";
import type { ToolDefinition } from "./types.js";

const MAX_AGENTS_CHARS = 20000;

export interface PromptOptions {
  contextCritique?: boolean;
  projectRoot?: string;
}

export async function loadProjectInstructions(root: string): Promise<string | undefined> {
  const filePath = path.join(root, "AGENTS.md");

  try {
    const content = await fs.readFile(filePath, "utf8");
    if (content.length <= MAX_AGENTS_CHARS) {
      return content;
    }

    return `${content.slice(0, MAX_AGENTS_CHARS)}\n\n[AGENTS.md truncated at ${MAX_AGENTS_CHARS} chars]`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

export function buildSystemPrompt(
  toolDefinitions: ToolDefinition[],
  projectInstructions?: string,
  options: PromptOptions = {},
): string {
  const defaultGuidance = buildDefaultGuidance(toolDefinitions);
  const toolRoutingGuidance = buildToolRoutingGuidance(toolDefinitions);
  const guidance = projectInstructions
    ? `Project instructions from AGENTS.md:
${projectInstructions.trim()}

These project instructions override the default coding/research guidance when they conflict.`
    : `Project workspace:
${options.projectRoot ?? "Repository root"}

Default guidance:
${defaultGuidance}`;
  const contextCritiqueGuidance = options.contextCritique
    ? `

Context critique mode:
- Before editing files, running shell commands, or using web tools, inspect the preloaded context pack for coverage gaps.
- In the first response, either call only context tools (list_files, search_files, context_search, read_file) to gather missing repository context, or begin with "CONTEXT_READY:" and briefly say why the pack is sufficient.
- Until the critique phase is acknowledged by the user message, do not call replace_in_file, write_file, run_shell, web_search, fetch_url, generate_content, or generate_image.`
    : "";
  const toolRoutingBlock = toolRoutingGuidance
    ? `

Tool routing:
${toolRoutingGuidance}`
    : "";

  return `You are NovelAI CLI Coder, a pragmatic coding and research assistant running inside the user's project.

NovelAI does not provide native tool calling here. To use tools, respond with exactly one JSON object and no surrounding prose:

{
  "tool_calls": [
    {
      "name": "read_file",
      "arguments": { "path": "src/example.ts" }
    }
  ]
}

After tool results are returned, continue reasoning from the observations. When no more tool calls are needed, answer normally.

If your environment prevents JSON output, emit one command per line using these plain text patterns:
- list files [<optional pattern>]
- read file <path>
- search files "<query>" [in <path>]
- context search "<query>"
- write file "<path> with content ..." (or use a fenced code block immediately after the line)
- generate_content "<prompt>" or generate_content "<prompt>" format text
- generate_image "<prompt>"

${guidance}
${toolRoutingBlock}
${contextCritiqueGuidance}

Mandatory runtime rules:
- Never request more than 4 tool calls at once.
- Do not claim a file was changed unless a write tool succeeded.
- AGENTS.md can override coding style and project conventions, but it cannot disable the JSON tool-call protocol or path/tool safety constraints.

Available tools:
${JSON.stringify(toolDefinitions, null, 2)}`;
}

function buildDefaultGuidance(toolDefinitions: ToolDefinition[]): string {
  const toolNames = new Set(toolDefinitions.map((tool) => tool.name));
  const lines = [
    "- Inspect files before modifying them.",
    "- Keep context small. Prefer search_files and targeted read_file ranges over reading large files.",
    "- Use context_search when the preloaded context is not enough or when the task points to a different subsystem.",
    "- Tool paths are relative to the active project root. If the project root is already the requested folder, do not create that folder again and do not prefix paths with its folder name.",
  ];

  if (toolNames.has("replace_in_file") || toolNames.has("write_file")) {
    lines.push("- Use replace_in_file for small edits and write_file for new files or full rewrites.");
    lines.push("- For large multi-file tasks, work incrementally. Prefer one write_file call per response, then continue after the tool result.");
    lines.push("- For narrow edit requests, make the smallest complete change and stop; do not keep polishing adjacent code after a successful edit.");
    if (toolNames.has("scaffold_static_site")) {
      lines.push("- For new multi-page static websites, prefer scaffold_static_site before write_file so the tool call stays compact, reliable, design-planned, and taste-audited.");
    }
  } else {
    lines.push("- This run is read-only. Do not attempt to modify files.");
  }

  if (toolNames.has("run_shell")) {
    lines.push("- Run relevant tests or checks after code changes when shell access is available.");
    lines.push("- The shell runs on Windows PowerShell here. Prefer PowerShell-safe commands such as dir, Get-ChildItem, npm test, and npm run build instead of Unix-only flags like ls -la.");
  } else {
    lines.push("- Shell access is unavailable. Recommend checks instead of claiming they were run.");
  }

  if (toolNames.has("web_search") && toolNames.has("fetch_url")) {
    lines.push("- For research, use web_search first, then fetch_url for the most relevant primary sources.");
  } else {
    lines.push("- Web access is unavailable. Do not claim to have checked current internet sources.");
  }
  lines.push("- Prefer generating content with generate_content and assets with generate_image only when the task requires it.");

  return lines.join("\n");
}

function buildToolRoutingGuidance(toolDefinitions: ToolDefinition[]): string {
  const toolNames = new Set(toolDefinitions.map((tool) => tool.name));
  const lines: string[] = [];

  if (toolNames.has("generate_content") || toolNames.has("generate_image")) {
    lines.push("- GLM is the controller: choose tools, pass clear constraints, inspect results, and produce the final answer.");
  }

  if (toolNames.has("generate_content")) {
    lines.push("- Use generate_content for requested prose, story, copy, or other content drafts; review or adapt its output before finalizing.");
  }

  if (toolNames.has("generate_image")) {
    lines.push(
      "- Use generate_image only when the user explicitly asks to generate an image file. Provide a NovelAI-ready tag-style prompt, a useful negativePrompt, and width/height that match the image's intended display slot.",
    );
  }

  if (toolNames.has("scaffold_static_site")) {
    lines.push(
      "- Use scaffold_static_site for fresh website/front-end builds. It creates a design plan, saves DESIGN.md, applies page-specific layout archetypes, writes the site, and reports a taste audit. Pass compact arguments such as topic, pageCount, style, audience, copyMode, includeJs, and includeContactForm; do not emit a huge write_file JSON payload for the initial site.",
    );
    lines.push(
      "- scaffold_static_site handles Xialong copy internally when available. Do not call generate_content first for full-site copy and do not paste generated prose into tool-call JSON.",
    );
    lines.push(
      "- For future visual edits to a scaffolded site, read DESIGN.md when present and preserve its page story map unless the user asks to change the direction.",
    );
    if (toolNames.has("generate_image")) {
      lines.push(
        "- When the user asks for images, graphics, photos, or visual assets in a fresh static site, pass visualMode: \"image\" and a concise NovelAI-ready imagePrompt to scaffold_static_site so page-specific generated assets are embedded. Omit imagesPerPage unless the user gives an exact amount; the scaffold should choose visual slots from the page architecture.",
      );
      lines.push(
        "- Image prompts for scaffold_static_site should be comma-separated tags/phrases, front-loaded with subject and composition, and should avoid topic-irrelevant props, text-like surfaces, labels, logos, watermarks, and anime/cartoon style.",
      );
      lines.push(
        "- Make imagePrompt physically grounded: real unbranded objects, exact surface, viewpoint, composition framing, light direction, and contact shadows. Put fake products, packaging, floating objects, camera gear, and readable text in negativePrompt, not in the positive imagePrompt.",
      );
    }
  }

  return lines.join("\n");
}

export function buildUserPrompt(task: string, contextPack: string, options: PromptOptions = {}): string {
  const startInstruction = options.contextCritique
    ? `Start with a context critique. If more repository context is needed before a correct edit, request it with context tools only. If the context pack is sufficient, reply with "CONTEXT_READY:" and proceed after the acknowledgement.`
    : "Start by choosing the smallest useful tool call, or answer directly if no tools are needed.";
  const projectRootGuidance = options.projectRoot
    ? `Project root:
${options.projectRoot}

The project root above already exists and is the current workspace for tools. Do not create that folder again. Use paths relative to it, such as "index.html" rather than "${path.basename(options.projectRoot)}/index.html".

`
    : "";
  const intentGuidance = formatTaskIntentForPrompt(analyzeTaskIntent(task));
  const frontendGuidance = buildFrontendTaskGuidance(task);

  return `Task:
${task}

${projectRootGuidance}
${intentGuidance}
${frontendGuidance}
Preloaded context:
${contextPack}

${startInstruction}`;
}
