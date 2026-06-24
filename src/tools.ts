import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import fg from "fast-glob";
import { buildContextPack } from "./context-engine.js";
import type { ImagePromptPlan, ImagePromptPlanRequest } from "./image-prompt-planner.js";
import {
  auditStaticSiteFiles,
  buildDesignMemoryFiles,
  buildFrontendDesignPlan,
  designPlanStyleBrief,
  type FrontendDesignPlan,
  type TasteAuditResult,
} from "./frontend-design/index.js";
import { generateStaticSiteContent, type StaticSiteContentDiagnostics } from "./static-site-content.js";
import { buildStaticSiteFiles } from "./static-site-scaffold.js";
import type { ContextProfileName } from "./context-engine.js";
import type { ToolCall, ToolDefinition, ToolResult } from "./types.js";

const execFileAsync = promisify(execFile);
const MAX_TOOL_CHARS = 16000;
const MAX_PREVIEW_CHARS = 6000;

export interface ContentGenerationRequest {
  prompt: string;
  purpose?: string;
  context?: string;
  constraints?: string;
  format?: string;
  maxTokens?: number;
}

export type ContentGenerator = (request: ContentGenerationRequest) => Promise<string>;

export interface ImageGenerationRequest {
  prompt: string;
  negativePrompt?: string;
  model?: string;
  outputDir?: string;
  prefix?: string;
  width?: number;
  height?: number;
  nSamples?: number;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  sampler?: string;
  seed?: number;
  imageFormat?: "png" | "webp";
  qualityToggle?: boolean;
}

export type ImageGenerator = (request: ImageGenerationRequest) => Promise<string>;
export type ImagePromptGenerator = (request: ImagePromptPlanRequest) => Promise<ImagePromptPlan>;

export interface GenerationToolOptions {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  maxTokens?: number;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  outputDir?: string;
  width?: number;
  height?: number;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  sampler?: string;
  imageFormat?: string;
  qualityToggle?: boolean;
  seed?: number;
  negativePrompt?: string;
}

export interface ToolRegistryOptions {
  root: string;
  allowRootWrites?: boolean;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  contextProfile?: ContextProfileName;
  allowWrites: boolean;
  allowShell: boolean;
  allowWeb: boolean;
  contentGeneration?: boolean | GenerationToolOptions;
  contentSettings?: GenerationToolOptions;
  contentGenerator?: ContentGenerator;
  imageGeneration?: boolean | GenerationToolOptions;
  imageSettings?: GenerationToolOptions;
  allowImageGeneration?: boolean;
  imageGenerator?: ImageGenerator;
  imagePromptGenerator?: ImagePromptGenerator;
}

type ToolHandler = (args: Record<string, unknown>) => Promise<string>;

export class ToolRegistry {
  private readonly handlers: Record<string, ToolHandler>;

  constructor(private readonly options: ToolRegistryOptions) {
    this.handlers = {
      list_files: this.listFiles.bind(this),
      search_files: this.searchFiles.bind(this),
      context_search: this.contextSearch.bind(this),
      read_file: this.readFile.bind(this),
      replace_in_file: this.replaceInFile.bind(this),
      write_file: this.writeFile.bind(this),
      scaffold_static_site: this.scaffoldStaticSite.bind(this),
      run_shell: this.runShell.bind(this),
      web_search: this.webSearch.bind(this),
      fetch_url: this.fetchUrl.bind(this),
      generate_content: this.generateContent.bind(this),
      generate_image: this.generateImage.bind(this),
    };
  }

  definitions(): ToolDefinition[] {
    const definitions: ToolDefinition[] = [
      {
        name: "list_files",
        description: "List workspace files matching an optional glob.",
        parameters: {
          type: "object",
          properties: {
            pattern: { type: "string", default: "**/*" },
            limit: { type: "number", default: 100 },
          },
        },
      },
      {
        name: "search_files",
        description: "Search text files with ripgrep and return matching lines.",
        parameters: {
          type: "object",
          required: ["query"],
          properties: {
            query: { type: "string" },
            glob: { type: "string" },
            limit: { type: "number", default: 80 },
          },
        },
      },
      {
        name: "read_file",
        description: "Read a workspace file, optionally bounded by 1-based line numbers.",
        parameters: {
          type: "object",
          required: ["path"],
          properties: {
            path: { type: "string" },
            startLine: { type: "number" },
            endLine: { type: "number" },
          },
        },
      },
      {
        name: "context_search",
        description: "Build a ranked context pack for a query using file names, symbols, imports, and line snippets.",
        parameters: {
          type: "object",
          required: ["query"],
          properties: {
            query: { type: "string" },
            budgetTokens: { type: "number", default: 5000 },
          },
        },
      },
    ];

    if (this.options.allowWrites) {
      definitions.push(
        {
          name: "replace_in_file",
          description: "Replace exact text in a workspace file. Use this for focused edits.",
          parameters: {
            type: "object",
            required: ["path", "search", "replace"],
            properties: {
              path: { type: "string" },
              search: { type: "string" },
              replace: { type: "string" },
              occurrence: { type: "number", description: "1-based occurrence to replace. Omit to replace all." },
            },
          },
        },
        {
          name: "write_file",
          description: "Write a full workspace file. Use for new files or deliberate rewrites.",
          parameters: {
            type: "object",
            required: ["path", "content"],
            properties: {
              path: { type: "string" },
              content: { type: "string" },
            },
          },
        },
        {
          name: "scaffold_static_site",
          description:
            "Create a complete multi-page static website with compact arguments. Prefer this over write_file for new website/front-end projects to avoid huge JSON payloads.",
          parameters: {
            type: "object",
            required: ["topic"],
            properties: {
              topic: { type: "string", description: "Site topic, e.g. coffee health benefits." },
              pageCount: { type: "number", default: 5 },
              style: { type: "string", description: "Design direction such as modern, sleek, editorial, or clinical." },
              audience: { type: "string", description: "Target audience for copy and layout decisions." },
              copyMode: { type: "string", enum: ["auto", "template", "xialong"], default: "auto" },
              visualMode: { type: "string", enum: ["css", "image"], default: "css" },
              imagePrompt: { type: "string", description: "Prompt for a generated hero/feature image when visualMode is image." },
              imagesPerPage: {
                type: "number",
                description:
                  "Optional generated visual assets per page when visualMode is image. Omit to let the design plan choose the slot count.",
              },
              outputDir: { type: "string", description: "Optional subfolder for generated site files." },
              includeJs: { type: "boolean", default: true },
              includeContactForm: { type: "boolean", default: true },
            },
          },
        },
      );
    }

    if (this.options.allowShell) {
      definitions.push({
        name: "run_shell",
        description: "Run a non-interactive shell command in the workspace.",
        parameters: {
          type: "object",
          required: ["command"],
          properties: {
            command: { type: "string" },
            timeoutMs: { type: "number", default: 30000 },
          },
        },
      });
    }

    if (this.options.allowWeb) {
      definitions.push(
        {
          name: "web_search",
          description: "Search the web using DuckDuckGo HTML results.",
          parameters: {
            type: "object",
            required: ["query"],
            properties: {
              query: { type: "string" },
              limit: { type: "number", default: 5 },
            },
          },
        },
        {
          name: "fetch_url",
          description: "Fetch a URL and return readable text.",
          parameters: {
            type: "object",
            required: ["url"],
            properties: {
              url: { type: "string" },
              maxChars: { type: "number", default: 12000 },
            },
          },
        },
      );
    }

    if (this.isContentGenerationAvailable()) {
      definitions.push({
        name: "generate_content",
        description:
          "Draft user-facing prose, UX copy, documentation, creative content, or image prompts with Xialong while GLM remains the controller.",
        parameters: {
          type: "object",
          required: ["prompt"],
          properties: {
            prompt: { type: "string" },
            purpose: { type: "string" },
            context: { type: "string", description: "Optional project context for the draft." },
            format: { type: "string", description: "Requested form such as markdown, outline, prose, or JSON." },
            constraints: { type: "string", description: "Style, length, audience, or content constraints." },
            maxTokens: { type: "number", default: 1800 },
          },
        },
      });
    }

    if (this.isImageGenerationEnabled()) {
      definitions.push({
        name: "generate_image",
        description:
          "Generate a NovelAI image asset only when the user explicitly asks for image generation. Saves files in the configured generated-assets directory.",
        parameters: {
          type: "object",
          required: ["prompt"],
          properties: {
            prompt: { type: "string" },
            negativePrompt: { type: "string" },
            model: { type: "string" },
            width: { type: "number" },
            height: { type: "number" },
            nSamples: { type: "number" },
            steps: { type: "number" },
            scale: { type: "number" },
            cfgRescale: { type: "number" },
            sampler: { type: "string" },
            seed: { type: "number" },
            imageFormat: { type: "string", enum: ["png", "webp"] },
            qualityToggle: { type: "boolean" },
          },
        },
      });
    }

    return definitions;
  }

  async execute(call: ToolCall): Promise<ToolResult> {
    const handler = this.handlers[call.name];
    if (!handler) {
      return { name: call.name, ok: false, content: "", error: `Unknown tool: ${call.name}` };
    }

    try {
      const content = await handler(call.arguments ?? {});
      return { name: call.name, ok: true, content: limitOutput(content) };
    } catch (error) {
      return { name: call.name, ok: false, content: "", error: (error as Error).message };
    }
  }

  private async listFiles(args: Record<string, unknown>): Promise<string> {
    const pattern = stringArg(args.pattern, "**/*");
    assertSafeGlob(pattern);
    const limit = numberArg(args.limit, 100);
    const entries = await fg(pattern, {
      cwd: this.options.root,
      dot: true,
      onlyFiles: true,
      ignore: [".git/**", "node_modules/**", "dist/**", ".naicoder/**", ".env"],
    });

    return entries.sort().slice(0, limit).join("\n") || "(no files found)";
  }

  private async searchFiles(args: Record<string, unknown>): Promise<string> {
    const query = requiredString(args.query, "query");
    const limit = numberArg(args.limit, 80);
    const rgArgs = ["--line-number", "--no-heading", "--color", "never", "--max-count", String(limit)];
    const glob = optionalString(args.glob);

    if (glob) {
      assertSafeGlob(glob);
      rgArgs.push("--glob", glob);
    }

    rgArgs.push("--", query);

    try {
      const { stdout } = await execFileAsync("rg", rgArgs, {
        cwd: this.options.root,
        maxBuffer: 1024 * 1024,
        timeout: 15000,
      });
      return stdout.trim() || "(no matches)";
    } catch (error) {
      const err = error as { stdout?: string; code?: unknown };
      if (err.code === 1) {
        return "(no matches)";
      }

      if (err.code === "ENOENT") {
        return this.searchFilesFallback(query, glob, limit);
      }

      if (err.stdout) {
        return err.stdout.trim();
      }

      throw error;
    }
  }

  private async readFile(args: Record<string, unknown>): Promise<string> {
    const filePath = this.resolveWorkspacePath(requiredString(args.path, "path"));
    const startLine = optionalNumber(args.startLine);
    const endLine = optionalNumber(args.endLine);
    const content = await fs.readFile(filePath, "utf8");

    if (!startLine && !endLine) {
      return content;
    }

    const lines = content.split(/\r?\n/);
    const start = Math.max((startLine ?? 1) - 1, 0);
    const end = Math.min(endLine ?? lines.length, lines.length);
    return lines
      .slice(start, end)
      .map((line, index) => `${start + index + 1}: ${line}`)
      .join("\n");
  }

  private async contextSearch(args: Record<string, unknown>): Promise<string> {
    const query = requiredString(args.query, "query");
    const budgetTokens = Math.min(numberArg(args.budgetTokens, 5000), 10000);
    const pack = await buildContextPack(query, {
      root: this.options.root,
      budgetTokens,
      profile: this.options.contextProfile,
      apiKey: this.options.apiKey,
      baseUrl: this.options.baseUrl,
      model: this.options.model,
    });

    return pack.text;
  }

  private async replaceInFile(args: Record<string, unknown>): Promise<string> {
    this.assertWritesAllowed();
    const filePath = this.resolveWorkspacePath(requiredString(args.path, "path"));
    this.assertTopLevelWriteAllowed(filePath);
    const search = requiredString(args.search, "search");
    const replace = requiredString(args.replace, "replace");
    const occurrence = optionalNumber(args.occurrence);
    const content = await fs.readFile(filePath, "utf8");

    if (!content.includes(search)) {
      throw new Error("Search text was not found in file.");
    }

    const next = occurrence ? replaceOccurrence(content, search, replace, occurrence) : content.split(search).join(replace);
    await fs.writeFile(filePath, next, "utf8");
    return [
      `Updated ${path.relative(this.options.root, filePath)}.`,
      "",
      "Changed text:",
      "```diff",
      "--- before",
      previewDiffBlock(search),
      "+++ after",
      previewDiffBlock(replace),
      "```",
    ].join("\n");
  }

  private async writeFile(args: Record<string, unknown>): Promise<string> {
    this.assertWritesAllowed();
    const filePath = this.resolveWorkspacePath(requiredString(args.path, "path"));
    this.assertTopLevelWriteAllowed(filePath);
    const content = requiredString(args.content, "content");
    const previous = await readOptional(filePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content, "utf8");
    const relativePath = path.relative(this.options.root, filePath);
    const action = previous === undefined ? "Created" : "Rewrote";
    const previousSize = previous === undefined ? "" : ` Previous size: ${previous.length} chars.`;

    return [
      `${action} ${relativePath} (${content.length} chars).${previousSize}`,
      "",
      "File preview:",
      "```",
      previewText(content),
      "```",
    ].join("\n");
  }

  private async scaffoldStaticSite(args: Record<string, unknown>): Promise<string> {
    this.assertWritesAllowed();
    const topic = requiredString(args.topic, "topic");
    const pageCount = optionalNumber(args.pageCount);
    const style = optionalString(args.style);
    const audience = optionalString(args.audience);
    const copyMode = parseCopyMode(args.copyMode);
    const visualMode = parseVisualMode(args.visualMode);
    const imagePrompt = optionalString(args.imagePrompt);
    const outputPrefix = scaffoldOutputPrefix(optionalString(args.outputDir), topic, this.options.allowRootWrites);
    const siteRoot = outputPrefix ? path.join(this.options.root, outputPrefix) : this.options.root;
    const includeJs = optionalBoolean(args.includeJs);
    const includeContactForm = optionalBoolean(args.includeContactForm);
    const designPlan = buildFrontendDesignPlan({
      topic,
      pageCount,
      style,
      audience,
      visualMode,
      copyMode,
    });
    const requestedImagesPerPage = optionalNumber(args.imagesPerPage);
    const imagesPerPage = requestedImagesPerPage === undefined
      ? inferImagesPerPage(designPlan)
      : clampImagesPerPage(requestedImagesPerPage);
    const designStyle = designPlanStyleBrief(designPlan);
    const generatedContent = await maybeGenerateStaticSiteContent(copyMode, this.options.contentGenerator, {
      topic,
      pageCount: designPlan.pageCount,
      style: designStyle,
      audience,
    });
    const generatedVisual = await maybeGenerateScaffoldVisual(visualMode, this.options.imageGenerator, siteRoot, {
      topic,
      style: designStyle,
      audience,
      imagePrompt,
      imagePromptGenerator: this.options.imagePromptGenerator,
      imageSettings: this.options.imageSettings,
      outputDir: path.join(siteRoot, "assets", "generated"),
      content: generatedContent.content,
      pageCount: designPlan.pageCount,
      imagesPerPage,
      designPlan,
    });
    const files = [
      ...buildStaticSiteFiles({
      topic,
      pageCount: designPlan.pageCount,
      style,
      audience,
      includeJs,
      includeContactForm,
      content: generatedContent.content,
      heroImagePath: generatedVisual.assetPaths[0],
      pageImagePaths: generatedVisual.pageImagePaths,
      designPlan,
    }),
      ...buildDesignMemoryFiles(designPlan),
    ];
    const tasteAudit = auditStaticSiteFiles(files, designPlan);
    const written: string[] = [];

    for (const file of files) {
      const outputPath = outputPrefix ? path.join(outputPrefix, file.path) : file.path;
      const filePath = this.resolveWorkspacePath(outputPath);
      this.assertTopLevelWriteAllowed(filePath);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, file.content, "utf8");
      written.push(`${outputPath.replaceAll("\\", "/")} (${file.content.length} chars)`);
    }

    return [
      "Scaffolded static site files:",
      outputPrefix ? `Output folder: ${outputPrefix.replaceAll("\\", "/")}` : undefined,
      `Design source: built-in taste engine`,
      `Design read: ${designPlan.designRead}`,
      `Taste audit: ${formatTasteAudit(tasteAudit)}`,
      `Content source: ${generatedContent.source}`,
      `Visual source: ${generatedVisual.source}`,
      ...formatTasteAuditIssues(tasteAudit),
      generatedContent.warning ? `Content warning: ${generatedContent.warning}` : undefined,
      generatedVisual.warning ? `Visual warning: ${generatedVisual.warning}` : undefined,
      ...generatedVisual.promptSummaries.map((prompt) => `- image prompt ${prompt}`),
      ...generatedVisual.assetPaths.map((assetPath) => `- visual asset ${assetPath}`),
      ...written.map((file) => `- ${file}`),
    ]
      .filter((line): line is string => Boolean(line))
      .join("\n");
  }

  private assertTopLevelWriteAllowed(filePath: string): void {
    if (this.options.allowRootWrites) {
      return;
    }

    const relativePath = path.relative(this.options.root, filePath);
    const normalized = relativePath.replaceAll("\\", "/");
    if (
      normalized &&
      !normalized.startsWith("..") &&
      !normalized.startsWith("/") &&
      !normalized.includes("/") &&
      normalized !== "."
    ) {
      throw new Error(
        "Root-level writes are disabled in the active workspace. Use --project <path>, /project <path>, or provide an explicit project context.",
      );
    }
  }

  private async runShell(args: Record<string, unknown>): Promise<string> {
    if (!this.options.allowShell) {
      throw new Error("Shell tool is disabled for this run.");
    }

    const rawCommand = requiredString(args.command, "command");
    const duplicateProjectMkdir = this.describeDuplicateProjectMkdir(rawCommand);
    if (duplicateProjectMkdir) {
      return duplicateProjectMkdir;
    }

    const command = normalizeShellCommand(rawCommand);
    rejectRiskyCommand(command);

    const timeout = Math.min(numberArg(args.timeoutMs, 30000), 120000);
    const shell = process.platform === "win32" ? "powershell.exe" : "/bin/sh";
    const shellArgs =
      process.platform === "win32"
        ? ["-NoProfile", "-NonInteractive", "-Command", command]
        : ["-lc", command];

    try {
      const { stdout, stderr } = await execFileAsync(shell, shellArgs, {
        cwd: this.options.root,
        timeout,
        maxBuffer: 1024 * 1024,
      });

      return [stdout.trim(), stderr.trim() ? `stderr:\n${stderr.trim()}` : ""].filter(Boolean).join("\n");
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
      const output = [err.stdout?.trim(), err.stderr?.trim()].filter(Boolean).join("\n");
      throw new Error(output || err.message);
    }
  }

  private async webSearch(args: Record<string, unknown>): Promise<string> {
    if (!this.options.allowWeb) {
      throw new Error("Web tools are disabled for this run.");
    }

    const query = requiredString(args.query, "query");
    const limit = Math.min(numberArg(args.limit, 5), 10);
    const url = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const html = await fetchText(url);
    const results = parseDuckDuckGoResults(html).slice(0, limit);

    if (results.length === 0) {
      return "(no web results parsed)";
    }

    return results.map((result, index) => `${index + 1}. ${result.title}\n${result.url}\n${result.snippet}`).join("\n\n");
  }

  private async fetchUrl(args: Record<string, unknown>): Promise<string> {
    if (!this.options.allowWeb) {
      throw new Error("Web tools are disabled for this run.");
    }

    const url = requiredString(args.url, "url");
    assertHttpUrl(url);
    const maxChars = Math.min(numberArg(args.maxChars, 12000), 24000);
    const text = await fetchText(url);
    const readable = stripHtml(text);
    return readable.slice(0, maxChars);
  }

  private async generateContent(args: Record<string, unknown>): Promise<string> {
    if (!this.isContentGenerationAvailable()) {
      throw new Error("Content generation is disabled for this run.");
    }

    const prompt = requiredString(args.prompt, "prompt");
    const generator = this.options.contentGenerator;
    if (!generator) {
      throw new Error("Content generation is enabled but no contentGenerator callback is wired.");
    }

    return generator({
      prompt,
      purpose: optionalString(args.purpose),
      context: optionalString(args.context),
      constraints: optionalString(args.constraints),
      format: optionalString(args.format),
      maxTokens: optionalNumber(args.maxTokens),
    });
  }

  private async generateImage(args: Record<string, unknown>): Promise<string> {
    if (!this.isImageGenerationEnabled()) {
      throw new Error("Image generation is disabled for this run.");
    }

    const prompt = requiredString(args.prompt, "prompt");
    const generator = this.options.imageGenerator;
    if (!generator) {
      throw new Error("Image generation is enabled but no imageGenerator callback is wired. No image was created.");
    }

    return generator({
      prompt,
      negativePrompt: optionalString(args.negativePrompt) ?? this.options.imageSettings?.negativePrompt,
      model: optionalString(args.model) ?? this.options.imageSettings?.model,
      width: optionalNumber(args.width) ?? this.options.imageSettings?.width,
      height: optionalNumber(args.height) ?? this.options.imageSettings?.height,
      nSamples: optionalNumber(args.nSamples),
      steps: optionalNumber(args.steps) ?? this.options.imageSettings?.steps,
      scale: optionalNumber(args.scale) ?? this.options.imageSettings?.scale,
      cfgRescale: optionalNumber(args.cfgRescale) ?? this.options.imageSettings?.cfgRescale,
      sampler: optionalString(args.sampler) ?? this.options.imageSettings?.sampler,
      seed: optionalNumber(args.seed) ?? this.options.imageSettings?.seed,
      imageFormat: parseImageFormatArg(args.imageFormat) ?? parseImageFormatArg(this.options.imageSettings?.imageFormat),
      qualityToggle: optionalBoolean(args.qualityToggle) ?? this.options.imageSettings?.qualityToggle,
    });
  }

  private async searchFilesFallback(query: string, glob: string | undefined, limit: number): Promise<string> {
    if (glob) {
      assertSafeGlob(glob);
    }

    const files = await fg(glob ?? "**/*", {
      cwd: this.options.root,
      dot: true,
      onlyFiles: true,
      ignore: [".git/**", "node_modules/**", "dist/**", ".naicoder/**", ".env"],
    });

    const matches: string[] = [];

    for (const file of files) {
      let content: string;
      try {
        content = await fs.readFile(path.join(this.options.root, file), "utf8");
      } catch {
        continue;
      }

      const lines = content.split(/\r?\n/);
      for (const [index, line] of lines.entries()) {
        if (line.includes(query)) {
          matches.push(`${file}:${index + 1}:${line}`);
          if (matches.length >= limit) {
            return matches.join("\n");
          }
        }
      }
    }

    return matches.join("\n") || "(no matches)";
  }

  private resolveWorkspacePath(inputPath: string): string {
    const normalizedInputPath = this.normalizeDuplicateProjectPrefix(inputPath);
    const resolved = path.resolve(this.options.root, normalizedInputPath);
    const rootWithSep = this.options.root.endsWith(path.sep) ? this.options.root : `${this.options.root}${path.sep}`;

    if (resolved !== this.options.root && !resolved.startsWith(rootWithSep)) {
      throw new Error(`Path escapes workspace: ${inputPath}`);
    }

    return resolved;
  }

  private normalizeDuplicateProjectPrefix(inputPath: string): string {
    if (!this.options.allowRootWrites || path.isAbsolute(inputPath)) {
      return inputPath;
    }

    const projectName = path.basename(this.options.root);
    if (!projectName || projectName === "." || projectName === path.basename(path.dirname(this.options.root))) {
      return inputPath;
    }

    const normalized = inputPath.replaceAll("\\", "/").replace(/^\.\/+/, "");
    const prefix = `${projectName}/`;
    if (normalized === projectName) {
      return ".";
    }

    if (!normalized.toLowerCase().startsWith(prefix.toLowerCase())) {
      return inputPath;
    }

    return normalized.slice(prefix.length) || ".";
  }

  private describeDuplicateProjectMkdir(command: string): string | undefined {
    if (!this.options.allowRootWrites) {
      return undefined;
    }

    const projectName = path.basename(this.options.root);
    if (!projectName) {
      return undefined;
    }

    const normalized = command.trim();
    const quotedProjectName = escapeRegExp(projectName);
    const mkdirPatterns = [
      new RegExp(`^(?:mkdir|md)\\s+["']?${quotedProjectName}["']?\\s*$`, "i"),
      new RegExp(`^New-Item\\s+-ItemType\\s+Directory\\s+-Path\\s+["']?${quotedProjectName}["']?\\s*$`, "i"),
    ];

    if (!mkdirPatterns.some((pattern) => pattern.test(normalized))) {
      return undefined;
    }

    return `Already operating inside project folder ${projectName}; skipped duplicate directory creation. Use paths relative to this project root.`;
  }

  private assertWritesAllowed(): void {
    if (!this.options.allowWrites) {
      throw new Error("Write tools are disabled for this run.");
    }
  }

  private isContentGenerationAvailable(): boolean {
    if (isExplicitlyDisabled(this.options.contentGeneration) || isExplicitlyDisabled(this.options.contentSettings)) {
      return false;
    }

    return Boolean(
      this.options.contentGenerator ||
        isEnabled(this.options.contentGeneration) ||
        hasGenerationOptions(this.options.contentGeneration) ||
        hasGenerationOptions(this.options.contentSettings),
    );
  }

  private isImageGenerationEnabled(): boolean {
    if (
      this.options.allowImageGeneration === false ||
      isExplicitlyDisabled(this.options.imageGeneration) ||
      isExplicitlyDisabled(this.options.imageSettings)
    ) {
      return false;
    }

    return Boolean(
      this.options.imageGenerator ||
        this.options.allowImageGeneration ||
        isEnabled(this.options.imageGeneration) ||
        isEnabled(this.options.imageSettings),
    );
  }
}

async function tryGenerateStaticSiteContent(
  generator: ContentGenerator,
  request: { topic: string; pageCount: number; style: string; audience?: string },
): Promise<{ source: "xialong" | "xialong+fallback" | "template"; content?: Awaited<ReturnType<typeof generateStaticSiteContent>>; warning?: string }> {
  try {
    const content = await generateStaticSiteContent(generator, request);
    if (content.pages.length >= request.pageCount) {
      return { source: "xialong", content };
    }

    return {
      source: "xialong+fallback",
      content,
      warning: [
        `Xialong returned ${content.pages.length}/${request.pageCount} usable pages; filled gaps with scaffold defaults.`,
        formatContentDiagnostics(content.diagnostics),
      ]
        .filter(Boolean)
        .join(" "),
    };
  } catch (error) {
    return {
      source: "template",
      warning: `Xialong content generation failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function formatContentDiagnostics(diagnostics: StaticSiteContentDiagnostics | undefined): string | undefined {
  if (!diagnostics) {
    return undefined;
  }

  const rejected = diagnostics.rejectedPages.length > 0
    ? ` first rejection: ${diagnostics.rejectedPages[0]}.`
    : "";
  const preview = diagnostics.acceptedPages === 0 && diagnostics.rawPreview
    ? ` raw preview: ${diagnostics.rawPreview}`
    : "";

  return `Diagnostics: jsonParsed=${diagnostics.jsonParsed}, root=${diagnostics.rootKind}, rawPages=${diagnostics.rawPageCount}, accepted=${diagnostics.acceptedPages}, rawChars=${diagnostics.rawChars}.${rejected}${preview}`;
}

function formatTasteAudit(audit: TasteAuditResult): string {
  const status = audit.passed ? "pass" : "review";
  return `${audit.score}/${audit.maxScore} ${status}`;
}

function formatTasteAuditIssues(audit: TasteAuditResult): string[] {
  return audit.issues
    .slice(0, 6)
    .map((issue) => `Taste audit ${issue.severity}: ${issue.code}${issue.file ? ` ${issue.file}` : ""}: ${issue.message}`);
}

function inferImagesPerPage(plan: FrontendDesignPlan): number {
  const slotCounts = plan.pages.map((page) => page.imageSlots.length).filter((count) => count > 0);
  if (slotCounts.length === 0) {
    return 1;
  }

  return clampImagesPerPage(Math.round(slotCounts.reduce((sum, count) => sum + count, 0) / slotCounts.length));
}

async function maybeGenerateStaticSiteContent(
  copyMode: "auto" | "template" | "xialong",
  generator: ContentGenerator | undefined,
  request: { topic: string; pageCount: number; style: string; audience?: string },
): Promise<{ source: "xialong" | "xialong+fallback" | "template"; content?: Awaited<ReturnType<typeof generateStaticSiteContent>>; warning?: string }> {
  if (copyMode === "template") {
    return { source: "template" };
  }

  if (!generator) {
    return {
      source: "template",
      warning: copyMode === "xialong" ? "Xialong copy requested, but no content generator is configured." : undefined,
    };
  }

  return tryGenerateStaticSiteContent(generator, request);
}

async function maybeGenerateScaffoldVisual(
  visualMode: "css" | "image",
  generator: ImageGenerator | undefined,
  root: string,
  request: {
    topic: string;
    style: string;
    audience?: string;
    imagePrompt?: string;
    imagePromptGenerator?: ImagePromptGenerator;
    outputDir?: string;
    imageSettings?: GenerationToolOptions;
    content?: Awaited<ReturnType<typeof generateStaticSiteContent>>;
    pageCount: number;
    imagesPerPage: number;
    designPlan?: FrontendDesignPlan;
  },
): Promise<{
  source: "css" | "novelai-image";
  assetPaths: string[];
  pageImagePaths: Record<string, string[]>;
  promptSummaries: string[];
  warning?: string;
}> {
  if (visualMode === "css") {
    return { source: "css", assetPaths: [], pageImagePaths: {}, promptSummaries: [] };
  }

  if (!generator) {
    return {
      source: "css",
      assetPaths: [],
      pageImagePaths: {},
      promptSummaries: [],
      warning: "Image visual requested, but image generation is not enabled.",
    };
  }

  const promptPages = buildScaffoldImagePages(request.topic, request.pageCount, request.content);
  const promptPlanResult = await maybeGenerateImagePromptPlan(request.imagePromptGenerator, {
    topic: request.topic,
    style: request.style,
    audience: request.audience,
    globalPrompt: request.imagePrompt,
    pages: promptPages.map((page) => ({
      file: page.file,
      nav: page.nav,
      heading: page.heading,
      summary: page.summary,
      callout: page.callout,
    })),
    slots: STATIC_SITE_IMAGE_SLOTS.slice(0, clampImagesPerPage(request.imagesPerPage)),
  });
  const imageRequests = buildScaffoldImageRequests({ ...request, pages: promptPages, promptPlan: promptPlanResult.plan });
  const assetPaths: string[] = [];
  const pageImagePaths: Record<string, string[]> = {};
  const warnings: string[] = [...promptPlanResult.warnings];

  for (const imageRequest of imageRequests) {
    try {
      const summary = await generator({
        prompt: imageRequest.prompt,
        outputDir: request.outputDir,
        prefix: imageRequest.prefix,
        model: request.imageSettings?.model,
        width: imageRequest.width,
        height: imageRequest.height,
        nSamples: imageRequest.nSamples,
        steps: request.imageSettings?.steps,
        scale: request.imageSettings?.scale,
        cfgRescale: request.imageSettings?.cfgRescale,
        sampler: request.imageSettings?.sampler,
        seed: request.imageSettings?.seed,
        imageFormat: parseImageFormatArg(request.imageSettings?.imageFormat),
        qualityToggle: request.imageSettings?.qualityToggle,
        negativePrompt: novelAiWebsiteNegativePrompt(request.imageSettings?.negativePrompt, imageRequest.negativePrompt),
      });
      const pageAssets = parseGeneratedAssetPaths(summary, root);
      assetPaths.push(...pageAssets);
      pageImagePaths[imageRequest.file] = [...(pageImagePaths[imageRequest.file] ?? []), ...pageAssets];
    } catch (error) {
      warnings.push(`${imageRequest.file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (assetPaths.length > 0) {
    return {
      source: "novelai-image",
      assetPaths,
      pageImagePaths,
      promptSummaries: imageRequests.map((request) => `${request.file} ${request.slotName} ${request.width}x${request.height}: ${request.prompt.slice(0, 180)}`),
      warning: warnings.length > 0 ? `Some NovelAI image generations failed: ${warnings.join("; ")}` : undefined,
    };
  }

  return {
    source: "css",
    assetPaths: [],
    pageImagePaths: {},
    promptSummaries: imageRequests.map((request) => `${request.file} ${request.slotName} ${request.width}x${request.height}: ${request.prompt.slice(0, 180)}`),
    warning: warnings.length > 0 ? `NovelAI image generation failed: ${warnings.join("; ")}` : "No NovelAI image assets were returned.",
  };
}

interface ScaffoldImageRequest {
  file: string;
  prefix: string;
  prompt: string;
  negativePrompt?: string;
  nSamples: number;
  width: number;
  height: number;
  slotName: string;
}

interface ScaffoldImagePage {
  file: string;
  nav: string;
  heading: string;
  summary: string;
  callout?: string;
  imagePrompts?: string[];
}

interface ScaffoldImageSlot {
  name: string;
  width: number;
  height: number;
  promptHint: string;
}

const STATIC_SITE_IMAGE_SLOTS: ScaffoldImageSlot[] = [
  {
    name: "hero",
    width: 896,
    height: 1088,
    promptHint:
      "vertical 14:17 website hero crop, natural eye-level viewpoint, clear focal point in the upper-middle, room for dark caption overlay near the bottom, visible contact shadows",
  },
  {
    name: "feature",
    width: 1024,
    height: 704,
    promptHint:
      "wide 16:11 editorial feature tile, three-quarter overhead angle, clean subject separation, suitable for a responsive content grid, all objects resting on a flat surface",
  },
  {
    name: "detail",
    width: 1024,
    height: 704,
    promptHint:
      "wide 16:11 detail image for a supporting website card, close editorial composition, realistic shadows, no interface text",
  },
];

function buildScaffoldImageRequests(request: {
  topic: string;
  style: string;
  audience?: string;
  imagePrompt?: string;
  content?: Awaited<ReturnType<typeof generateStaticSiteContent>>;
  pageCount: number;
  imagesPerPage: number;
  pages?: ScaffoldImagePage[];
  promptPlan?: ImagePromptPlan;
}): ScaffoldImageRequest[] {
  const pages = request.pages ?? buildScaffoldImagePages(request.topic, request.pageCount, request.content);
  const slots = STATIC_SITE_IMAGE_SLOTS.slice(0, clampImagesPerPage(request.imagesPerPage));

  return pages.flatMap((page, pageIndex) => {
    const prompts = uniqueImagePrompts([...(page.imagePrompts ?? []), request.imagePrompt]);

    return slots.map((slot, slotIndex) => {
      const planned = findPlannedImagePrompt(request.promptPlan, page.file, slot.name);
      return {
        file: page.file,
        prefix: `${String(pageIndex + 1).padStart(2, "0")}-${slugFromTopic(page.nav || page.file.replace(/\..+$/, ""))}-${slot.name}`,
        prompt: normalizeNovelAiImagePrompt(planned?.positivePrompt ?? prompts[slotIndex] ?? prompts[0], {
          topic: request.topic,
          style: request.style,
          audience: request.audience,
          pageNav: page.nav,
          heading: page.heading,
          summary: page.summary,
          callout: page.callout,
          globalPrompt: request.imagePrompt,
          slot,
        }),
        negativePrompt: planned?.negativePrompt,
        nSamples: 1,
        width: slot.width,
        height: slot.height,
        slotName: slot.name,
      };
    });
  });
}

async function maybeGenerateImagePromptPlan(
  generator: ImagePromptGenerator | undefined,
  request: ImagePromptPlanRequest,
): Promise<{ plan?: ImagePromptPlan; warnings: string[] }> {
  if (!generator) {
    return { warnings: [] };
  }

  try {
    const plan = await generator(request);
    return { plan, warnings: plan.prompts.length === 0 ? ["GLM image prompt plan returned no usable prompts."] : [] };
  } catch (error) {
    return {
      warnings: [`GLM image prompt planning failed: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

function findPlannedImagePrompt(
  plan: ImagePromptPlan | undefined,
  file: string,
  slot: string,
): { positivePrompt: string; negativePrompt: string } | undefined {
  return plan?.prompts.find((prompt) => prompt.file === file && prompt.slot === slot);
}

function buildScaffoldImagePages(
  topic: string,
  pageCount: number,
  content?: Awaited<ReturnType<typeof generateStaticSiteContent>>,
): ScaffoldImagePage[] {
  const generatedByFile = new Map((content?.pages ?? []).map((page) => [page.file, page]));
  return defaultScaffoldImagePages(topic, pageCount).map((fallback) => ({
    ...fallback,
    ...generatedByFile.get(fallback.file),
  }));
}

function uniqueImagePrompts(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const prompts: string[] = [];

  for (const value of values) {
    const normalized = value?.trim();
    if (!normalized || seen.has(normalized.toLowerCase())) {
      continue;
    }

    seen.add(normalized.toLowerCase());
    prompts.push(normalized);
  }

  return prompts;
}

function defaultScaffoldImagePages(topic: string, pageCount: number): Array<{
  file: string;
  nav: string;
  heading: string;
  summary: string;
  callout?: string;
  imagePrompts?: string[];
}> {
  const defaults: Array<[string, string, string, string, string[]]> = [
    [
      "index.html",
      "Home",
      `${topic} editorial hero`,
      `A grounded editorial image introducing ${topic} with realistic, topic-appropriate objects and setting.`,
      [
        `photorealistic editorial hero image for ${topic}, real unbranded objects directly relevant to the topic, stable surface, natural light, blank supporting surfaces`,
        `photorealistic supporting detail image for ${topic}, real materials and objects from the domain, close composition, realistic contact shadows`,
      ],
    ],
    [
      "benefits.html",
      "Benefits",
      `${topic} benefit cards`,
      `A tangible image showing practical benefits of ${topic} without invented products or labels.`,
      [
        `photorealistic benefits image for ${topic}, real unbranded objects, exact surface, natural light, practical everyday context`,
        `photorealistic detail image for ${topic} benefits, real object textures, loose unbranded materials, blank supporting surfaces`,
      ],
    ],
    [
      "research.html",
      "Research",
      `${topic} research desk`,
      `A credible evidence-oriented image for ${topic}, using real materials and non-readable abstract notes only.`,
      [
        `photorealistic research desk image for ${topic}, blank notebook, abstract non-textual marks, real tools relevant to the topic, soft daylight`,
        `photorealistic evidence detail image for ${topic}, paper texture, abstract lines, realistic perspective`,
      ],
    ],
    [
      "guide.html",
      "Guide",
      `${topic} daily routine`,
      `A practical how-to image for ${topic}, grounded in real steps and real-world objects.`,
      [
        `photorealistic guide image for ${topic}, real tools or objects used in the process, stable counter or work surface, natural light`,
        `photorealistic process detail image for ${topic}, close view of real material texture, realistic shadows, loose unbranded materials`,
      ],
    ],
    [
      "contact.html",
      "Contact",
      `${topic} consultation`,
      `A welcoming consultation image for ${topic}, realistic and unbranded.`,
      [
        `photorealistic consultation scene image for ${topic}, real unbranded objects, blank cards, pen, stable table, warm realistic light`,
        `photorealistic close detail image for ${topic} contact page, blank note cards, real surface texture, unbranded tabletop`,
      ],
    ],
  ];

  return defaults.slice(0, Math.max(1, Math.min(pageCount, defaults.length))).map(([file, nav, heading, summary, imagePrompts]) => ({
    file,
    nav,
    heading,
    summary,
    imagePrompts,
  }));
}

function normalizeNovelAiImagePrompt(
  candidate: string | undefined,
  context: {
    topic: string;
    style: string;
    audience?: string;
    pageNav?: string;
    heading?: string;
    summary?: string;
    callout?: string;
    globalPrompt?: string;
    slot: ScaffoldImageSlot;
  },
): string {
  const base = candidate?.trim() || buildScaffoldImagePrompt(context.topic, context.style, context.audience);
  const cleaned = sanitizePositiveImagePrompt(base);
  const globalBrief = sanitizePositiveImagePrompt(context.globalPrompt ?? "");
  const scene = groundedSceneForPage(context.topic, context.pageNav);
  const realism = realismDirectivesForSlot(context.slot.name);

  return [
    "{{website hero asset}}, {{photorealistic editorial still life image}}, {{premium commercial web asset}}",
    globalBrief ? `global creative brief: ${globalBrief}` : undefined,
    `subject: ${cleaned}`,
    context.pageNav ? `page: ${context.pageNav}` : undefined,
    context.heading ? `concept: ${context.heading}` : undefined,
    context.summary ? `mood: ${context.summary}` : undefined,
    `website display slot: ${context.slot.name}, generated size ${context.slot.width}x${context.slot.height}, ${context.slot.promptHint}`,
    scene,
    realism,
    `real common objects appropriate to ${context.topic}, unbranded objects, stable physical placement, visible contact shadows, realistic perspective, physically plausible object scale`,
    "natural light, refined composition, shallow depth of field, real material texture, clean unmarked surfaces",
    "modern editorial website asset, sophisticated layout crop, location, very aesthetic, masterpiece",
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");
}

function sanitizePositiveImagePrompt(value: string): string {
  return value
    .replace(/\b(?:camera|cameras|lens|lenses|tripod|tripods|photography gear|studio equipment)\b/gi, "")
    .replace(/\b(?:photography|photographic)\b/gi, "photorealistic image")
    .replace(/\b(?:anime|manga|cartoon|illustration|chibi)\b/gi, "")
    .replace(/\bno\s+(?:readable\s+)?(?:text|letters|words|logos?|labels?|watermarks?|packaging|fake products?|cameras?|lenses?|tripods?)\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,+/g, ",")
    .trim();
}

function groundedSceneForPage(topic: string, pageNav: string | undefined): string {
  const key = pageNav?.toLowerCase() ?? "";
  if (key.includes("benefit")) {
    return `grounded scene for ${topic} benefits: real topic-appropriate objects, one stable surface, blank supporting paper, unbranded everyday context`;
  }

  if (key.includes("research")) {
    return `grounded scene for ${topic} research: real tools or materials from the domain, blank notebook, abstract non-textual lines, all on a clean surface`;
  }

  if (key.includes("guide") || key.includes("daily")) {
    return `grounded scene for ${topic} guide: real process tools or materials, all resting on a stable work surface, loose unbranded objects`;
  }

  if (key.includes("contact")) {
    return `grounded scene for ${topic} contact: real unbranded consultation objects, blank cards, pen, stable table, clean unmarked background`;
  }

  return `grounded scene for ${topic}: real unbranded objects directly related to the topic, stable surface, natural environment`;
}

function realismDirectivesForSlot(slotName: string): string {
  if (slotName === "hero") {
    return "photorealistic commercial editorial image, natural medium-depth perspective, realistic background softness, accurate object geometry, no duplicated object parts, consistent shadow direction, no CGI";
  }

  if (slotName === "feature") {
    return "photorealistic overhead editorial image, natural wide-perspective framing, realistic surface texture, objects fully supported by the table, consistent scale, no render look";
  }

  return "photorealistic close detail image, natural shallow-depth perspective, crisp material texture, natural imperfections, grounded object edges, physically correct reflections";
}

function novelAiWebsiteNegativePrompt(
  extraNegativePrompt: string | undefined,
  plannedNegativePrompt: string | undefined,
): string {
  const websiteNegative =
    "anime, manga, cartoon, illustration, chibi, text, letters, words, logo, watermark, signature, label, menu, QR code, product packaging unless explicitly requested, fake packaging, invented product, fake product, branded object, camera, camera body, camera lens, lens, tripod, photography gear, studio equipment, floating object, levitating object, impossible physics, impossible perspective, warped geometry, distorted objects, fused objects, inconsistent shadows, missing contact shadow, plastic texture, waxy texture, CGI, 3d render, render look, isometric, lowres, blurry, jpeg artifacts, artistic error, worst quality, bad quality, very displeasing, multiple views, blank page, negative space";

  return [websiteNegative, plannedNegativePrompt?.trim(), extraNegativePrompt?.trim()].filter(Boolean).join(", ");
}

function buildScaffoldImagePrompt(topic: string, style: string, audience: string | undefined): string {
  return [
    `general-purpose website asset for ${topic}`,
    `style ${style}`,
    audience ? `audience ${audience}` : undefined,
    "premium photorealistic editorial still life image, real unbranded objects appropriate to the topic, exact physical surface, natural daylight, realistic contact shadows, sophisticated commercial website crop, clean unmarked surfaces",
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");
}

function scaffoldOutputPrefix(
  requestedOutputDir: string | undefined,
  topic: string,
  allowRootWrites: boolean | undefined,
): string | undefined {
  if (requestedOutputDir) {
    return sanitizeRelativeOutputDir(requestedOutputDir);
  }

  return allowRootWrites ? undefined : slugFromTopic(topic);
}

function sanitizeRelativeOutputDir(value: string): string | undefined {
  const normalized = value.replaceAll("\\", "/").replace(/^\.\/+/, "");
  if (path.isAbsolute(normalized) || normalized.split("/").includes("..")) {
    return undefined;
  }

  const safe = normalized
    .split("/")
    .map((part) => slugFromTopic(part))
    .filter(Boolean)
    .join("/");

  return safe || undefined;
}

function slugFromTopic(topic: string): string {
  const slug = topic
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  return slug || "static-site";
}

function parseGeneratedAssetPaths(summary: string, root: string): string[] {
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return summary
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^-\s*/, ""))
    .filter(Boolean)
    .map((line) => line.match(/[A-Za-z]:\\[^\r\n]+|\/[^\r\n]+/)?.[0] ?? line)
    .map((assetPath) => {
      const resolved = path.isAbsolute(assetPath) ? path.resolve(assetPath) : path.resolve(root, assetPath);
      if (resolved === root || resolved.startsWith(rootWithSep)) {
        return path.relative(root, resolved).replaceAll("\\", "/");
      }

      return assetPath.replaceAll("\\", "/");
    })
    .filter((assetPath) => /\.(?:png|webp|jpg|jpeg)$/i.test(assetPath));
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required string argument: ${name}`);
  }

  return value;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function stringArg(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function parseCopyMode(value: unknown): "auto" | "template" | "xialong" {
  return value === "template" || value === "xialong" ? value : "auto";
}

function parseVisualMode(value: unknown): "css" | "image" {
  return value === "image" ? "image" : "css";
}

function clampImagesPerPage(value: number): number {
  if (!Number.isFinite(value)) {
    return 2;
  }

  return Math.min(Math.max(Math.floor(value), 1), 3);
}

function parseImageFormatArg(value: unknown): "png" | "webp" | undefined {
  if (value === "png" || value === "webp") {
    return value;
  }

  return undefined;
}

function normalizeShellCommand(command: string): string {
  if (process.platform !== "win32") {
    return command;
  }

  const trimmed = command.trim();
  if (/^(?:ls|dir)\s+-(?:la|al|l|a)\s*$/i.test(trimmed)) {
    return "Get-ChildItem -Force";
  }

  if (/^(?:ls|dir)\s+-(?:la|al|l|a)\s+(.+)$/i.test(trimmed)) {
    return trimmed.replace(/^(?:ls|dir)\s+-(?:la|al|l|a)\s+/i, "Get-ChildItem -Force ");
  }

  return command;
}

function numberArg(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function isEnabled(value: boolean | GenerationToolOptions | undefined): boolean {
  return value === true || (typeof value === "object" && value !== null && value.enabled === true);
}

function isExplicitlyDisabled(value: boolean | GenerationToolOptions | undefined): boolean {
  return value === false || (typeof value === "object" && value !== null && value.enabled === false);
}

function hasGenerationOptions(value: boolean | GenerationToolOptions | undefined): boolean {
  return typeof value === "object" && value !== null;
}

function limitOutput(content: string): string {
  if (content.length <= MAX_TOOL_CHARS) {
    return content;
  }

  return `${content.slice(0, MAX_TOOL_CHARS)}\n...[tool output truncated]`;
}

async function readOptional(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

function previewText(content: string): string {
  if (content.length <= MAX_PREVIEW_CHARS) {
    return content;
  }

  return `${content.slice(0, MAX_PREVIEW_CHARS)}\n...[preview truncated]`;
}

function previewDiffBlock(content: string): string {
  return previewText(content)
    .split(/\r?\n/)
    .map((line) => ` ${line}`)
    .join("\n");
}

function replaceOccurrence(content: string, search: string, replace: string, occurrence: number): string {
  let fromIndex = 0;

  for (let count = 1; count <= occurrence; count += 1) {
    const found = content.indexOf(search, fromIndex);
    if (found === -1) {
      throw new Error(`Occurrence ${occurrence} was not found.`);
    }

    if (count === occurrence) {
      return `${content.slice(0, found)}${replace}${content.slice(found + search.length)}`;
    }

    fromIndex = found + search.length;
  }

  return content;
}

function rejectRiskyCommand(command: string): void {
  if (process.env.NAICODER_ALLOW_RISKY_SHELL === "1") {
    return;
  }

  const risky = [
    /\brm\s+-rf\b/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bgit\s+clean\b/i,
    /\bformat\b/i,
    /\bRemove-Item\b.*\b-Recurse\b/i,
    /\brmdir\b.*\/s/i,
    /\bdel\b.*\/s/i,
  ];

  if (risky.some((pattern) => pattern.test(command))) {
    throw new Error("Command rejected by safety guard. Set NAICODER_ALLOW_RISKY_SHELL=1 to override.");
  }
}

function assertSafeGlob(pattern: string): void {
  if (path.isAbsolute(pattern) || pattern.split(/[\\/]+/).includes("..")) {
    throw new Error(`Glob pattern escapes workspace: ${pattern}`);
  }
}

function assertHttpUrl(inputUrl: string): void {
  const parsed = new URL(inputUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http and https URLs are supported: ${inputUrl}`);
  }
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "NovelAI-CLI-Coder/0.1",
        Accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.8",
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }

    return await response.text();
  } catch (error) {
    const message = summarizeFetchError(error instanceof Error ? error : new Error(String(error)));
    throw new Error(`fetch failed for ${url}: ${message}`);
  } finally {
    clearTimeout(timeout);
  }
}

function summarizeFetchError(error: Error): string {
  const cause = (error as NodeJS.ErrnoException).cause as NodeJS.ErrnoException | undefined;
  const code = (typeof (error as NodeJS.ErrnoException).code === "string" ? (error as NodeJS.ErrnoException).code : undefined) ?? cause?.code;
  const message = error.message;
  return code ? `[${code}] ${message}` : message;
}

function parseDuckDuckGoResults(html: string): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const blockPattern = /<div class="result[\s\S]*?<\/div>\s*<\/div>/gi;
  const blocks = html.match(blockPattern) ?? [];

  for (const block of blocks) {
    const linkMatch = block.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) {
      continue;
    }

    const snippetMatch = block.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
    results.push({
      title: decodeHtml(stripHtml(linkMatch[2])),
      url: decodeDuckDuckGoUrl(decodeHtml(linkMatch[1])),
      snippet: decodeHtml(stripHtml(snippetMatch?.[1] ?? "")),
    });
  }

  return results;
}

function decodeDuckDuckGoUrl(url: string): string {
  try {
    const parsed = new URL(url, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : parsed.href;
  } catch {
    return url;
  }
}

function stripHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
