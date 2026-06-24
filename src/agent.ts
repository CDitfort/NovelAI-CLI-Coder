import path from "node:path";
import { trimMessagesToBudget } from "./context.js";
import { generateContentDraft } from "./content-generator.js";
import { buildContextPack } from "./context-engine.js";
import { validateTaskDeliverables } from "./deliverable-check.js";
import { NovelAIImageClient } from "./image-client.js";
import { buildImagePromptPlanMessages, parseImagePromptPlan } from "./image-prompt-planner.js";
import { buildSystemPrompt, buildUserPrompt, loadProjectInstructions } from "./prompt.js";
import { analyzeTaskIntent } from "./task-intent.js";
import { extractToolCalls } from "./tool-parser.js";
import { ToolRegistry } from "./tools.js";
import type { AppConfig } from "./config.js";
import type { ImagePromptPlanRequest } from "./image-prompt-planner.js";
import type { ImageGenerationRequest } from "./tools.js";
import type { ChatMessage, RunAgentOptions, ToolResult } from "./types.js";
import { isTransientNovelAIError, NovelAIClient } from "./novelai.js";

type InitialMessageOptions = Pick<RunAgentOptions, "allowWrites" | "allowShell" | "allowWeb" | "allowRootWrites"> & {
  contextCritique?: boolean;
  projectRoot?: string;
};

const CONTEXT_CRITIQUE_TOOL_NAMES = new Set(["list_files", "search_files", "context_search", "read_file"]);

export class Agent {
  private readonly imageClient: NovelAIImageClient;

  constructor(
    private readonly config: AppConfig,
    private readonly client: NovelAIClient,
  ) {
    this.imageClient = new NovelAIImageClient({
      apiKey: this.config.apiKey,
      endpoint: `${this.config.imageBaseUrl}/ai/generate-image`,
    });
  }

  async run(task: string, options: RunAgentOptions): Promise<string> {
    const projectRoot = options.projectRoot ?? this.config.root;
    options.onEvent?.({ type: "task_start", task, projectRoot, startedAt: new Date().toISOString() });
    options.onEvent?.({ type: "task_intent", intent: analyzeTaskIntent(task) });
    const { messages: initialMessages, contextPack, contextCritique } = await this.buildInitialMessages(task, {
      ...options,
      projectRoot,
    });
    let messages = initialMessages;
    let contextCritiquePending = contextCritique;
    let deliverableRepairAttempts = 0;

    options.onEvent?.({
      type: "context_pack",
      step: 0,
      tokenEstimate: contextPack.tokenEstimate,
      budgetTokens: contextPack.budgetTokens,
      telemetry: contextPack.telemetry,
      files: contextPack.files.map((file) => ({
        path: file.path,
        score: file.score,
        reasons: file.reasons,
        bytes: file.bytes,
      })),
    });

    for (let step = 1; step <= options.maxSteps; step += 1) {
      messages = trimMessagesToBudget(messages, this.config.promptTokens);
      const response = await this.chatWithStepRetries(messages, options, step);
      const toolCalls = extractToolCalls(response);
      options.onEvent?.({ type: "model_response", step, content: response, toolCalls });

      if (toolCalls.length === 0) {
        if (looksLikeMalformedToolResponse(response)) {
          options.onEvent?.({
            type: "model_parse_error",
            step,
            message: "Response looked like a tool call but could not be parsed.",
            contentPreview: response.slice(0, 1200),
          });
          messages.push({ role: "assistant", content: compactMalformedToolResponse(response) });
          messages.push({ role: "user", content: formatMalformedToolRetryPrompt() });
          continue;
        }

        if (contextCritiquePending) {
          contextCritiquePending = false;
          messages.push({ role: "assistant", content: response });
          messages.push({ role: "user", content: formatContextCritiqueAcknowledgement() });
          continue;
        }

        const final = response.trim();
        const deliverableValidation = await validateTaskDeliverables(task, projectRoot);
        options.onEvent?.({
          type: "deliverable_check",
          step,
          ok: deliverableValidation.ok,
          issues: deliverableValidation.issues,
        });

        if (!deliverableValidation.ok && deliverableRepairAttempts < 3) {
          deliverableRepairAttempts += 1;
          messages.push({ role: "assistant", content: final });
          messages.push({ role: "user", content: formatDeliverableRepairPrompt(deliverableValidation.issues) });
          continue;
        }

        options.onEvent?.({ type: "final", step, content: final });
        return final;
      }

      if (options.verbose && !options.onEvent) {
        process.stderr.write(`\nstep ${step}: ${toolCalls.map((call) => call.name).join(", ")}\n`);
      }

      messages.push({ role: "assistant", content: response });

      const results: ToolResult[] = [];
      const critiqueToolViolation = contextCritiquePending
        ? toolCalls.some((call) => !CONTEXT_CRITIQUE_TOOL_NAMES.has(call.name))
        : false;
      const tools = new ToolRegistry({
        root: projectRoot,
        allowRootWrites: options.allowRootWrites,
        apiKey: this.config.apiKey,
        baseUrl: this.config.baseUrl,
        model: this.config.model,
        contextProfile: this.config.contextProfile,
        contentGeneration: true,
        contentGenerator: (request) =>
          generateContentDraft(this.client, request, {
            model: this.config.contentModel,
            maxTokens: request.maxTokens ?? this.config.contentSettings.maxOutputTokens,
            temperature: this.config.contentSettings.temperature,
            topP: this.config.contentSettings.topP,
            minP: this.config.contentSettings.minP,
          }),
        allowImageGeneration: this.config.allowImageGeneration,
        imageGeneration: { enabled: this.config.allowImageGeneration },
        imageSettings: this.imageSettings(),
        imageGenerator: (request) => this.generateImageSummary(request, projectRoot),
        imagePromptGenerator: (request) => this.generateImagePromptPlan(request, options.signal),
        allowWrites: !contextCritiquePending && options.allowWrites,
        allowShell: !contextCritiquePending && options.allowShell,
        allowWeb: !contextCritiquePending && options.allowWeb,
      });
      for (const call of toolCalls) {
        options.onEvent?.({ type: "tool_start", step, call });
        const result = contextCritiquePending && !CONTEXT_CRITIQUE_TOOL_NAMES.has(call.name)
          ? contextCritiqueToolViolation(call.name)
          : await tools.execute(call);
        results.push(result);
        options.onEvent?.({ type: "tool_result", step, call, result });

        if (options.verbose && !options.onEvent) {
          const status = result.ok ? "ok" : "failed";
          process.stderr.write(`tool ${call.name}: ${status}\n`);
        }
      }

      messages.push({
        role: "user",
        content: formatToolResults(
          results,
          contextCritiquePending,
          critiqueToolViolation || results.some((result) => !result.ok),
        ),
      });
      if (contextCritiquePending && !critiqueToolViolation && results.every((result) => result.ok)) {
        contextCritiquePending = false;
      }
    }

    const stopped = `Stopped after ${options.maxSteps} tool steps. Re-run with --max-steps if more work is needed.`;
    options.onEvent?.({ type: "stopped", step: options.maxSteps, content: stopped });
    return stopped;
  }

  async buildInitialMessages(task: string, options: InitialMessageOptions): Promise<{
    messages: ChatMessage[];
    contextPack: Awaited<ReturnType<typeof buildContextPack>>;
    projectInstructions?: string;
    contextCritique: boolean;
  }> {
    const projectRoot = options.projectRoot ?? this.config.root;
    const tools = new ToolRegistry({
      root: projectRoot,
      allowRootWrites: options.allowRootWrites,
      apiKey: this.config.apiKey,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      contextProfile: this.config.contextProfile,
      contentGeneration: true,
      contentGenerator: (request) =>
        generateContentDraft(this.client, request, {
          model: this.config.contentModel,
          maxTokens: request.maxTokens ?? this.config.contentSettings.maxOutputTokens,
          temperature: this.config.contentSettings.temperature,
          topP: this.config.contentSettings.topP,
          minP: this.config.contentSettings.minP,
        }),
      allowImageGeneration: this.config.allowImageGeneration,
      imageGeneration: { enabled: this.config.allowImageGeneration },
      imageSettings: this.imageSettings(),
      imageGenerator: (request) => this.generateImageSummary(request, projectRoot),
      imagePromptGenerator: (request) => this.generateImagePromptPlan(request, undefined),
      allowWrites: options.allowWrites,
      allowShell: options.allowShell,
      allowWeb: options.allowWeb,
    });

    const contextPack = await buildContextPack(task, {
      root: projectRoot,
      budgetTokens: this.config.contextEngineTokens,
      profile: this.config.contextProfile,
      apiKey: this.config.apiKey,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
    });
    const projectInstructions = await loadProjectInstructions(projectRoot);
    const contextCritique = options.contextCritique ?? Boolean(contextPack.critiquePrompt);
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: buildSystemPrompt(tools.definitions(), projectInstructions, {
          projectRoot,
          contextCritique,
        }),
      },
      { role: "user", content: buildUserPrompt(task, contextPack.text, { contextCritique, projectRoot }) },
    ];

    return { messages, contextPack, projectInstructions, contextCritique };
  }

  private imageSettings() {
    return {
      model: this.config.imageModel,
      width: this.config.imageWidth,
      height: this.config.imageHeight,
      steps: this.config.imageSteps,
      scale: this.config.imageScale,
      cfgRescale: this.config.imageCfgRescale,
      sampler: this.config.imageSampler,
      imageFormat: this.config.imageFormat,
      qualityToggle: this.config.imageQualityToggle,
    };
  }

  private async generateImageSummary(
    request: ImageGenerationRequest,
    projectRoot: string,
  ): Promise<string> {
    const { outputDir: requestedOutputDir, prefix, ...imageRequest } = request;
    const outputDir = requestedOutputDir ?? path.join(projectRoot, "assets", "generated");
    const files = await this.imageClient.generateAndSave(imageRequest, outputDir, { prefix: prefix ?? "nai" });
    if (files.length === 0) {
      return "Generated an image asset, but no files were reported.";
    }

    return [
      "Generated NovelAI image asset(s):",
      ...files.map((file) => `- ${file}`),
    ].join("\n");
  }

  private async generateImagePromptPlan(
    request: ImagePromptPlanRequest,
    signal: AbortSignal | undefined,
  ) {
    const raw = await this.client.chat(buildImagePromptPlanMessages(request), {
      model: this.config.codeModel,
      maxTokens: 2048,
      temperature: 0.15,
      topP: this.config.topP,
      topK: this.config.topK,
      minP: this.config.minP,
      frequencyPenalty: this.config.frequencyPenalty,
      presencePenalty: this.config.presencePenalty,
      seed: this.config.seed,
      signal,
    });

    return parseImagePromptPlan(raw, request);
  }

  private async chatWithStepRetries(messages: ChatMessage[], options: RunAgentOptions, step: number): Promise<string> {
    const maxAttempts = Math.max(1, this.config.modelStepRetries + 1);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        throwIfAborted(options.signal);
        const retryMessages = attempt === 1 ? messages : withTransportRecoveryInstruction(messages, step, attempt);
        const maxTokens = maxTokensForAttempt(options.maxOutputTokens ?? this.config.maxOutputTokens, attempt);
        options.onEvent?.({ type: "model_request", step });
        return await this.client.chat(retryMessages, {
          model: options.model,
          maxTokens,
          temperature: options.temperature,
          topP: options.topP,
          topK: options.topK,
          minP: options.minP,
          frequencyPenalty: options.frequencyPenalty,
          presencePenalty: options.presencePenalty,
          seed: options.seed,
          signal: options.signal,
        });
      } catch (error) {
        throwIfAborted(options.signal);
        if (!isTransientNovelAIError(error) || attempt >= maxAttempts) {
          throw error;
        }

        const delayMs = retryDelayMs(this.config.modelStepRetryDelayMs, attempt);
        options.onEvent?.({
          type: "model_retry",
          step,
          attempt: attempt + 1,
          maxAttempts,
          delayMs,
          error: error instanceof Error ? error.message : String(error),
        });
        await sleep(delayMs, options.signal);
      }
    }

    throw new Error("Model step retry loop exited unexpectedly.");
  }
}

function formatToolResults(results: ToolResult[], contextCritiquePending = false, critiqueNeedsRetry = false): string {
  const body = results
    .map((result) => {
      if (result.ok) {
        return `Tool ${result.name} succeeded:\n${result.content}`;
      }

      return `Tool ${result.name} failed:\n${result.error}`;
    })
    .join("\n\n---\n\n");
  const nextStep = contextCritiquePending
    ? critiqueNeedsRetry
      ? "Context critique phase is still active. Use only list_files, search_files, context_search, or read_file, or reply with CONTEXT_READY if the pack is sufficient."
      : "Context critique phase is complete. Continue with the normal task. If edits are needed, inspect exact code before changing it."
    : "Continue. If the task is complete, provide the final answer.";

  return `Tool results:\n${body}\n\n${nextStep}`;
}

function formatContextCritiqueAcknowledgement(): string {
  return "Context critique acknowledged. Continue with the normal task. If edits are needed, inspect exact code before changing it.";
}

function contextCritiqueToolViolation(toolName: string): ToolResult {
  return {
    name: toolName,
    ok: false,
    content: "",
    error: `Context critique phase only allows these tools before editing: ${[...CONTEXT_CRITIQUE_TOOL_NAMES].join(", ")}.`,
  };
}

function retryDelayMs(baseDelayMs: number, failedAttempt: number): number {
  return Math.min(Math.max(0, baseDelayMs) * 2 ** Math.max(0, failedAttempt - 1), 30000);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(abortError(signal));
    };
    timeout = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    if (signal?.aborted) {
      abort();
      return;
    }

    signal?.addEventListener("abort", abort, { once: true });
  });
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) {
    return;
  }

  throw abortError(signal);
}

function abortError(signal: AbortSignal | undefined): Error {
  return signal?.reason instanceof Error ? signal.reason : new Error("Interrupted.");
}

function maxTokensForAttempt(baseMaxTokens: number, attempt: number): number {
  if (attempt <= 1) {
    return baseMaxTokens;
  }

  const scale = Math.max(0.65, 1 - (attempt - 1) * 0.125);
  return Math.max(900, Math.floor(baseMaxTokens * scale));
}

function withTransportRecoveryInstruction(messages: ChatMessage[], step: number, attempt: number): ChatMessage[] {
  return [
    ...messages,
    {
      role: "user",
      content: [
        `Transport recovery for step ${step}, attempt ${attempt}.`,
        "The previous NovelAI request was interrupted before a response was received.",
        "Continue from the current state with the smallest useful next action.",
        "Prefer exactly one tool call. For multi-file creation, write only the next single file now and continue with the remaining files in later steps.",
        "Do not reduce scope or quality. The single file you write should still be polished, complete, and production-quality for its role.",
        "Keep the tool envelope compact, not the implementation quality.",
      ].join("\n"),
    },
  ];
}

function looksLikeMalformedToolResponse(response: string): boolean {
  const trimmed = response.trim();
  if (!trimmed) {
    return false;
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith("<tool_call>")) {
    return /\b(tool_calls|write_file|replace_in_file|read_file|list_files|run_shell|generate_content|generate_image)\b/.test(trimmed);
  }

  return /"tool_calls"\s*:|name"\s*:\s*"(?:write_file|replace_in_file|read_file|list_files|run_shell|generate_content|generate_image)"/.test(
    trimmed,
  );
}

function compactMalformedToolResponse(response: string): string {
  const preview = response.trim().slice(0, 1200);
  return `Malformed tool response omitted from execution. Preview:\n${preview}${response.length > preview.length ? "\n...[truncated]" : ""}`;
}

function formatMalformedToolRetryPrompt(): string {
  return [
    "Your previous response looked like a tool call but was not valid parseable JSON.",
    "Retry with exactly one valid JSON tool call and no surrounding prose.",
    "For write_file, create only the next single file. Keep the JSON envelope compact while keeping the file itself complete and polished.",
    'Use this exact shape: {"tool_calls":[{"name":"write_file","arguments":{"path":"index.html","content":"..."}}]}',
  ].join("\n");
}

function formatDeliverableRepairPrompt(issues: string[]): string {
  return [
    "Deliverable verification failed. Continue working; do not provide a final answer yet.",
    "Fix these issues:",
    ...issues.map((issue) => `- ${issue}`),
    "Use tool calls to create or expand the missing files. For multi-page websites, create distinct HTML pages and shared external CSS/JS.",
    "After fixing, verify with list_files or run_shell before summarizing.",
  ].join("\n");
}
