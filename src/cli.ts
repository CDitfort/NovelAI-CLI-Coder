#!/usr/bin/env node
import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { mkdir } from "node:fs/promises";
import { stdin as input, stdout as output } from "node:process";
import path from "node:path";
import { DEFAULT_BASE_URL, DEFAULT_MODEL, loadConfig } from "./config.js";
import { generateContentDraft } from "./content-generator.js";
import { envPath, maskSecret, upsertEnvValues } from "./env-file.js";
import { NovelAIImageClient } from "./image-client.js";
import { NovelAIClient } from "./novelai.js";
import { Agent } from "./agent.js";
import { buildContextPack, writeContextIndexFile } from "./context-engine.js";
import { SessionRecorder } from "./session-recorder.js";
import { createTerminalRenderer } from "./terminal.js";
import type { AgentEvent, RunAgentOptions } from "./types.js";
import { inferProjectRootFromTask, sanitizeProjectPath } from "./project-intent.js";
import { looksLikeTruncatedTask } from "./task-guard.js";
import { cleanTaskInput } from "./task-input.js";

const program = new Command();

class UserInterruptError extends Error {
  constructor(message = "Interrupted by Ctrl+C.") {
    super(message);
    this.name = "UserInterruptError";
  }
}

program
  .name("nai-code")
  .description("NovelAI GLM-4.6 coding and research CLI")
  .version("0.1.0");

program
  .command("login")
  .description("Save a NovelAI persistent API token to .env and validate it")
  .argument("[apiKey]", "NovelAI persistent API token")
  .option("--skip-check", "write the key without validating it")
  .action(async (apiKey: string | undefined, options: { skipCheck?: boolean }) => {
    await runCommand(async () => {
      const config = loadConfig();
      const key = apiKey?.trim() || config.apiKey || (await promptSecret("NovelAI API key: "));

      if (!key) {
        throw new Error("No API key provided.");
      }

      await upsertEnvValues(envPath(config.root), {
        NOVELAI_API_KEY: key,
        NOVELAI_BASE_URL: config.baseUrl || DEFAULT_BASE_URL,
        NOVELAI_MODEL: config.model || DEFAULT_MODEL,
      });

      process.stdout.write(`Saved NOVELAI_API_KEY=${maskSecret(key)} to .env\n`);

      if (!options.skipCheck) {
        const client = new NovelAIClient({ ...config, apiKey: key });
        const validation = await client.validateKey();

        if (!validation.ok) {
          process.stdout.write(`Key check failed${validation.status ? ` (${validation.status})` : ""}: ${validation.message}\n`);
          process.exitCode = 1;
          return;
        }

        const modelHint = validation.models.includes(config.model) ? ` and ${config.model} is available` : "";
        process.stdout.write(`Key is active. ${validation.models.length} models available${modelHint}.\n`);
      }
    });
  });

program
  .command("doctor")
  .description("Check local configuration and NovelAI connectivity")
  .action(async () => {
    await runCommand(async () => {
      const config = loadConfig();
      process.stdout.write(`root: ${config.root}\n`);
      process.stdout.write(`baseUrl: ${config.baseUrl}\n`);
      process.stdout.write(`model: ${config.model}\n`);
      process.stdout.write(`codeModel: ${config.codeModel}\n`);
      process.stdout.write(`contentModel: ${config.contentModel}\n`);
      process.stdout.write(`contextTokens: ${config.contextTokens}\n`);
      process.stdout.write(`promptTokens: ${config.promptTokens}\n`);
      process.stdout.write(`contextEngineTokens: ${config.contextEngineTokens}\n`);
      process.stdout.write(`contextProfile: ${config.contextProfile}\n`);
      process.stdout.write(`maxOutputTokens: ${config.maxOutputTokens}\n`);
      process.stdout.write(`temperature: ${config.temperature}\n`);
      process.stdout.write(`topP: ${config.topP}\n`);
      process.stdout.write(`topK: ${config.topK ?? "(unset)"}\n`);
      process.stdout.write(`minP: ${config.minP}\n`);
      process.stdout.write(`contentTemperature: ${config.contentSettings.temperature}\n`);
      process.stdout.write(`contentTopP: ${config.contentSettings.topP}\n`);
      process.stdout.write(`contentMinP: ${config.contentSettings.minP}\n`);
      process.stdout.write(`contentMaxOutputTokens: ${config.contentSettings.maxOutputTokens}\n`);
      process.stdout.write(`requestTimeoutMs: ${config.requestTimeoutMs}\n`);
      process.stdout.write(`requestRetries: ${config.requestRetries}\n`);
      process.stdout.write(`modelStepRetries: ${config.modelStepRetries}\n`);
      process.stdout.write(`modelStepRetryDelayMs: ${config.modelStepRetryDelayMs}\n`);
      process.stdout.write(`imageBaseUrl: ${config.imageBaseUrl}\n`);
      process.stdout.write(`imageModel: ${config.imageModel}\n`);
      process.stdout.write(`imageOutputDir: ${config.imageOutputDir}\n`);
      process.stdout.write(`allowImageGeneration: ${config.allowImageGeneration ? "on" : "off"}\n`);
      process.stdout.write(`imageDefaults: ${config.imageWidth}x${config.imageHeight}, steps=${config.imageSteps}, scale=${config.imageScale}, sampler=${config.imageSampler}, format=${config.imageFormat}\n`);
      process.stdout.write(`frequencyPenalty: ${config.frequencyPenalty ?? "(unset)"}\n`);
      process.stdout.write(`presencePenalty: ${config.presencePenalty ?? "(unset)"}\n`);
      process.stdout.write(`seed: ${config.seed ?? "(unset)"}\n`);
      process.stdout.write(`recordSessions: ${config.recordSessions ? "on" : "off"}\n`);
      process.stdout.write(`sessionDir: ${config.sessionDir}\n`);
      process.stdout.write(`apiKey: ${config.apiKey ? maskSecret(config.apiKey) : "(missing)"}\n`);

      if (config.apiKey) {
        const validation = await new NovelAIClient(config).validateKey();
        process.stdout.write(validation.ok ? "NovelAI: reachable\n" : `NovelAI: ${validation.message}\n`);
      }
    });
  });

program
  .command("models")
  .description("List NovelAI OpenAI-compatible models visible to the configured token")
  .action(async () => {
    await runCommand(async () => {
      const config = loadConfig();
      const models = await new NovelAIClient(config).listModels();
      process.stdout.write(`${models.join("\n")}\n`);
    });
  });

program
  .command("index")
  .description("Write a compact workspace file index to .naicoder/index.json")
  .action(async () => {
    await runCommand(async () => {
      const config = loadConfig();
      const filePath = await writeContextIndexFile({ root: config.root, profile: config.contextProfile });
      process.stdout.write(`Wrote ${filePath}\n`);
    });
  });

program
  .command("context")
  .description("Preview the ranked context pack for a task without calling NovelAI")
  .argument("[prompt...]", "Prompt text")
  .option("--budget <n>", "context pack token budget", parseIntOption)
  .action(async (promptParts: string[], options: { budget?: number }) => {
    await runCommand(async () => {
      const task = promptParts.join(" ").trim() || (await readPipedStdin());
      if (!task) {
        throw new Error("No prompt provided.");
      }

      const config = loadConfig();
      const pack = await buildContextPack(task, {
        root: config.root,
        budgetTokens: options.budget ?? config.contextEngineTokens,
        profile: config.contextProfile,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
      });

      process.stdout.write(`${pack.text}\n`);
    });
  });

program
  .command("prompt")
  .description("Preview the exact NovelAI endpoint and request payload without calling the API")
  .argument("[prompt...]", "Prompt text")
  .option("--no-web", "disable web search/fetch tools in the tool list")
  .option("--no-shell", "disable shell command tool in the tool list")
  .option("--read-only", "disable write tools in the tool list")
  .option("--model <model>", "NovelAI model id")
  .option("--max-output <n>", "maximum output tokens", parseIntOption)
  .option("--temperature <n>", "sampling temperature", parseFloatOption)
  .option("--top-p <n>", "nucleus sampling top_p", parseFloatOption)
  .option("--top-k <n>", "top_k sampling", parseIntOption)
  .option("--min-p <n>", "min_p sampling", parseFloatOption)
  .option("--frequency-penalty <n>", "frequency penalty", parseSignedFloatOption)
  .option("--presence-penalty <n>", "presence penalty", parseSignedFloatOption)
  .option("--seed <n>", "deterministic seed", parseIntOption)
  .action(async (promptParts: string[], options) => {
    await runCommand(async () => {
      const task = promptParts.join(" ").trim() || (await readPipedStdin());
      if (!task) {
        throw new Error("No prompt provided.");
      }

      const config = loadConfig();
      const client = new NovelAIClient(config);
      const agent = new Agent(config, client);
      const runOptions: RunAgentOptions = {
        allowWrites: !options.readOnly,
        allowShell: options.shell,
        allowWeb: options.web,
        maxSteps: 1,
        verbose: false,
        ...samplingOptions(options),
      };
      const { messages, contextPack, projectInstructions } = await agent.buildInitialMessages(task, runOptions);
      const preview = client.requestPreview(messages, {
        model: runOptions.model,
        maxTokens: runOptions.maxOutputTokens,
        temperature: runOptions.temperature,
        topP: runOptions.topP,
        topK: runOptions.topK,
        minP: runOptions.minP,
        frequencyPenalty: runOptions.frequencyPenalty,
        presencePenalty: runOptions.presencePenalty,
        seed: runOptions.seed,
      });

      process.stdout.write(
        `${JSON.stringify(
          {
            endpoint: preview.endpoint,
            method: "POST",
            headers: {
              Authorization: "Bearer [redacted]",
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            settings: {
              model: preview.payload.model,
              max_tokens: preview.payload.max_tokens,
              temperature: preview.payload.temperature,
              top_p: preview.payload.top_p,
              top_k: preview.payload.top_k,
              min_p: preview.payload.min_p,
              frequency_penalty: preview.payload.frequency_penalty,
              presence_penalty: preview.payload.presence_penalty,
              seed: preview.payload.seed,
              stream: preview.payload.stream,
              stop: preview.payload.stop,
            },
            projectInstructions: {
              source: projectInstructions ? "AGENTS.md" : "built-in defaults",
              loaded: Boolean(projectInstructions),
            },
            contextPack: {
              tokenEstimate: contextPack.tokenEstimate,
              budgetTokens: contextPack.budgetTokens,
              telemetry: contextPack.telemetry,
              files: contextPack.files.map((file) => ({
                path: file.path,
                score: file.score,
                reasons: file.reasons,
              })),
            },
            payload: preview.payload,
          },
          null,
          2,
        )}\n`,
      );
    });
  });

program
  .command("content")
  .description("Draft prose, UX copy, docs, or image prompts with Xialong")
  .argument("[prompt...]", "Content request")
  .option("--purpose <text>", "purpose of the content")
  .option("--context <text>", "extra context to include")
  .option("--format <text>", "requested format")
  .option("--constraints <text>", "style, length, audience, or content constraints")
  .option("--max-output <n>", "maximum output tokens", parseIntOption)
  .option("--temperature <n>", "sampling temperature", parseFloatOption)
  .option("--top-p <n>", "nucleus sampling top_p", parseFloatOption)
  .option("--min-p <n>", "min_p sampling", parseFloatOption)
  .action(async (promptParts: string[], options) => {
    await runCommand(async () => {
      const prompt = promptParts.join(" ").trim() || (await readPipedStdin());
      if (!prompt) {
        throw new Error("No content prompt provided.");
      }

      const config = loadConfig();
      const client = new NovelAIClient(config);
      const draft = await generateContentDraft(
        client,
        {
          prompt,
          purpose: options.purpose,
          context: options.context,
          format: options.format,
          constraints: options.constraints,
        },
        {
          model: config.contentModel,
          maxTokens: options.maxOutput ?? config.contentSettings.maxOutputTokens,
          temperature: options.temperature ?? config.contentSettings.temperature,
          topP: options.topP ?? config.contentSettings.topP,
          minP: options.minP ?? config.contentSettings.minP,
        },
      );

      process.stdout.write(`${draft}\n`);
    });
  });

program
  .command("image")
  .description("Generate a NovelAI image asset into the configured generated-assets directory")
  .argument("[prompt...]", "Image prompt")
  .option("--dry-run", "print the image request payload without calling NovelAI")
  .option("--negative <text>", "negative prompt")
  .option("--model <model>", "NovelAI diffusion model id")
  .option("--width <n>", "image width", parseIntOption)
  .option("--height <n>", "image height", parseIntOption)
  .option("--steps <n>", "sampling steps", parseIntOption)
  .option("--scale <n>", "prompt guidance scale", parseFloatOption)
  .option("--cfg-rescale <n>", "prompt guidance rescale", parseFloatOption)
  .option("--sampler <name>", "sampling method")
  .option("--seed <n>", "deterministic seed", parseIntOption)
  .option("--format <format>", "png or webp")
  .option("--output-dir <path>", "directory for generated image files")
  .action(async (promptParts: string[], options) => {
    await runCommand(async () => {
      const prompt = promptParts.join(" ").trim() || (await readPipedStdin());
      if (!prompt) {
        throw new Error("No image prompt provided.");
      }

      const config = loadConfig();
      const client = new NovelAIImageClient({
        apiKey: config.apiKey,
        endpoint: `${config.imageBaseUrl}/ai/generate-image`,
      });
      const request = {
        prompt,
        negativePrompt: options.negative,
        model: options.model ?? config.imageModel,
        width: options.width ?? config.imageWidth,
        height: options.height ?? config.imageHeight,
        steps: options.steps ?? config.imageSteps,
        scale: options.scale ?? config.imageScale,
        cfgRescale: options.cfgRescale ?? config.imageCfgRescale,
        sampler: options.sampler ?? config.imageSampler,
        seed: options.seed,
        imageFormat: parseImageFormatOption(options.format) ?? config.imageFormat,
        qualityToggle: config.imageQualityToggle,
      };

      if (options.dryRun) {
        const preview = client.requestPreview(request);
        process.stdout.write(
          `${JSON.stringify(
            {
              endpoint: preview.endpoint,
              method: "POST",
              headers: {
                Authorization: "Bearer [redacted]",
                Accept: "application/zip,application/octet-stream",
                "Content-Type": "application/json",
              },
              outputDir: path.resolve(config.root, options.outputDir ?? config.imageOutputDir),
              payload: preview.payload,
            },
            null,
            2,
          )}\n`,
        );
        return;
      }

      const files = await client.generateAndSave(
        request,
        path.resolve(config.root, options.outputDir ?? config.imageOutputDir),
        { prefix: "nai" },
      );
      process.stdout.write(`Saved ${files.length} file(s)\n`);
      process.stdout.write(`${files.join("\n")}\n`);
    });
  });

program
  .command("ask")
  .description("Ask a research or coding question without write tools enabled")
  .argument("[prompt...]", "Prompt text")
  .option("--no-web", "disable web search/fetch tools")
  .option("--project <path>", "project folder under the workspace root for context and operations")
  .option("--max-steps <n>", "maximum model/tool loop steps", parseIntOption, 8)
  .option("--model <model>", "NovelAI model id")
  .option("--max-output <n>", "maximum output tokens", parseIntOption)
  .option("--temperature <n>", "sampling temperature", parseFloatOption)
  .option("--top-p <n>", "nucleus sampling top_p", parseFloatOption)
  .option("--top-k <n>", "top_k sampling", parseIntOption)
  .option("--min-p <n>", "min_p sampling", parseFloatOption)
  .option("--frequency-penalty <n>", "frequency penalty", parseSignedFloatOption)
  .option("--presence-penalty <n>", "presence penalty", parseSignedFloatOption)
  .option("--seed <n>", "deterministic seed", parseIntOption)
  .option("--verbose", "print tool call progress", false)
  .action(async (promptParts: string[], options) => {
    await runAgentCommand(promptParts, {
      allowWrites: false,
      allowShell: false,
      allowWeb: options.web,
      projectRoot: options.project,
      maxSteps: options.maxSteps,
      verbose: options.verbose,
      ...samplingOptions(options),
    });
  });

program
  .command("code")
  .description("Run the coding agent with file write, shell, and web tools enabled")
  .argument("[prompt...]", "Prompt text")
  .option("--no-web", "disable web search/fetch tools")
  .option("--no-shell", "disable shell command tool")
  .option("--project <path>", "project folder under the workspace root for all file operations")
  .option("--read-only", "disable write tools")
  .option("--max-steps <n>", "maximum model/tool loop steps", parseIntOption, 14)
  .option("--model <model>", "NovelAI model id")
  .option("--max-output <n>", "maximum output tokens", parseIntOption)
  .option("--temperature <n>", "sampling temperature", parseFloatOption)
  .option("--top-p <n>", "nucleus sampling top_p", parseFloatOption)
  .option("--top-k <n>", "top_k sampling", parseIntOption)
  .option("--min-p <n>", "min_p sampling", parseFloatOption)
  .option("--frequency-penalty <n>", "frequency penalty", parseSignedFloatOption)
  .option("--presence-penalty <n>", "presence penalty", parseSignedFloatOption)
  .option("--seed <n>", "deterministic seed", parseIntOption)
  .option("--verbose", "print tool call progress", false)
  .action(async (promptParts: string[], options) => {
    await runAgentCommand(promptParts, {
      allowWrites: !options.readOnly,
      allowShell: options.shell,
      allowWeb: options.web,
      projectRoot: options.project,
      maxSteps: options.maxSteps,
      verbose: options.verbose,
      ...samplingOptions(options),
    });
  });

program
  .command("interactive")
  .alias("chat")
  .description("Start an interactive coding and research session")
  .option("--no-web", "disable web search/fetch tools")
  .option("--no-shell", "disable shell command tool")
  .option("--project <path>", "starting project folder under workspace root")
  .option("--read-only", "disable write tools")
  .option("--max-steps <n>", "maximum model/tool loop steps per prompt", parseIntOption, 14)
  .option("--model <model>", "NovelAI model id")
  .option("--max-output <n>", "maximum output tokens", parseIntOption)
  .option("--temperature <n>", "sampling temperature", parseFloatOption)
  .option("--top-p <n>", "nucleus sampling top_p", parseFloatOption)
  .option("--top-k <n>", "top_k sampling", parseIntOption)
  .option("--min-p <n>", "min_p sampling", parseFloatOption)
  .option("--frequency-penalty <n>", "frequency penalty", parseSignedFloatOption)
  .option("--presence-penalty <n>", "presence penalty", parseSignedFloatOption)
  .option("--seed <n>", "deterministic seed", parseIntOption)
  .action(async (options) => {
    await runInteractiveCommand({
      allowWrites: !options.readOnly,
      allowShell: options.shell,
      allowWeb: options.web,
      projectRoot: options.project,
      maxSteps: options.maxSteps,
      verbose: true,
      ...samplingOptions(options),
      onEvent: createTerminalRenderer(),
    });
  });

await program.parseAsync(process.argv);

async function runAgentCommand(promptParts: string[], options: RunAgentOptions): Promise<void> {
  await runCommand(async () => {
    const task = cleanTaskInput(promptParts.join(" ").trim() || (await readPipedStdin()));
    if (!task) {
      throw new Error("No prompt provided.");
    }
    assertCompleteTask(task);

    const config = loadConfig();
    const inferredProjectRoot = options.projectRoot ?? inferProjectRootFromTask(task);
    const resolvedProjectRoot = await resolveProjectRoot(config.root, inferredProjectRoot);
    const optionsWithProject: RunAgentOptions = {
      ...options,
      projectRoot: resolvedProjectRoot,
      allowRootWrites: Boolean(inferredProjectRoot),
    };
    const client = new NovelAIClient(config);
    const agent = new Agent(config, client);
    const command = options.allowWrites ? "code" : "ask";
    const terminalRenderer = options.verbose ? createTerminalRenderer({ stream: process.stderr }) : undefined;
    const answer = await runAgentWithOptionalRecording({
      agent,
      config,
      task,
      command,
      options: optionsWithProject,
      terminalRenderer,
    });
    process.stdout.write(`${answer}\n`);
  });
}

async function runInteractiveCommand(options: RunAgentOptions): Promise<void> {
  await runCommand(async () => {
    const config = loadConfig();
    const resolvedProjectRoot = await resolveProjectRoot(config.root, options.projectRoot);
    let activeProjectRoot = resolvedProjectRoot;
    let allowRootWrites = Boolean(options.projectRoot);
    const client = new NovelAIClient(config);
    const agent = new Agent(config, client);
    const rl = createInterface({ input, output });

    process.stdout.write("NovelAI CLI Coder interactive session\n");
    process.stdout.write(`model: ${options.model ?? config.model}\n`);
    process.stdout.write(`tools: writes=${options.allowWrites ? "on" : "off"} shell=${options.allowShell ? "on" : "off"} web=${options.allowWeb ? "on" : "off"}\n`);
    process.stdout.write(`project: ${activeProjectRoot}\n`);
    process.stdout.write("commands: /help, /project, /clear, /exit\n\n");

    try {
      while (true) {
        const rawTask = (await rl.question(`nai-code [${path.basename(activeProjectRoot)}]> `)).trim();

        if (!rawTask) {
          continue;
        }

        if (rawTask === "/exit" || rawTask === "/quit") {
          break;
        }

        if (rawTask === "/project" || rawTask === "/project?") {
          process.stdout.write(`Active project: ${activeProjectRoot}\n`);
          process.stdout.write("Set a project with: /project <folder>\n");
          continue;
        }

        if (rawTask.startsWith("/project ")) {
          const request = rawTask.replace(/^\/project\s*/, "").trim();
          const nextProjectRoot = await resolveProjectRoot(config.root, request);
          activeProjectRoot = nextProjectRoot;
          allowRootWrites = true;
          process.stdout.write(`project set: ${activeProjectRoot}\n`);
          continue;
        }

        if (rawTask === "/clear") {
          process.stdout.write("\u001b[2J\u001b[H");
          continue;
        }

        if (rawTask === "/help") {
          process.stdout.write("Enter a coding or research task. Tool calls, arguments, outputs, and file previews will stream in this terminal.\n");
          process.stdout.write("/project <folder> sets/creates the active project folder.\n");
          process.stdout.write("/exit leaves the session. /clear clears the screen.\n");
          continue;
        }

        const task = cleanTaskInput(rawTask);
        if (!task) {
          continue;
        }

        if (looksLikeTruncatedTask(task)) {
          process.stdout.write(
            "That prompt looks incomplete; it ends after a bare number. Please resend the full request, for example `create a 5 page website ...`.\n",
          );
          continue;
        }

        const inferredProjectRoot = inferProjectRootFromTask(task);
        if (inferredProjectRoot) {
          const nextProjectRoot = await resolveProjectRoot(config.root, inferredProjectRoot);
          allowRootWrites = true;
          if (nextProjectRoot !== activeProjectRoot) {
            activeProjectRoot = nextProjectRoot;
            process.stdout.write(`project set from request: ${activeProjectRoot}\n`);
          }
        }

        try {
          const answer = await runAgentWithOptionalRecording({
            agent,
            config,
            task,
            command: "interactive",
            options: { ...options, projectRoot: activeProjectRoot, allowRootWrites },
            terminalRenderer: options.onEvent,
          });
          process.stdout.write(`\nanswer\n${answer}\n\n`);
        } catch (error) {
          if (error instanceof UserInterruptError) {
            process.stdout.write(`\n${error.message}\n\n`);
            break;
          }

          throw error;
        }
      }
    } finally {
      rl.close();
    }
  });
}

function assertCompleteTask(task: string): void {
  if (looksLikeTruncatedTask(task)) {
    throw new Error("Prompt appears incomplete because it ends after a bare number. Resend the full request, such as `create a 5 page website ...`.");
  }
}

async function runAgentWithOptionalRecording(args: {
  agent: Agent;
  config: ReturnType<typeof loadConfig>;
  task: string;
  command: "ask" | "code" | "interactive";
  options: RunAgentOptions;
  terminalRenderer?: (event: AgentEvent) => void;
}): Promise<string> {
  const recorder = args.config.recordSessions
    ? await SessionRecorder.start({
        root: args.config.root,
        sessionDir: args.config.sessionDir,
        maxFieldChars: args.config.sessionMaxFieldChars,
        command: args.command,
        task: args.task,
        config: {
          model: args.options.model ?? args.config.model,
          baseUrl: args.config.baseUrl,
          contextTokens: args.config.contextTokens,
          promptTokens: args.config.promptTokens,
          contextEngineTokens: args.config.contextEngineTokens,
          contextProfile: args.config.contextProfile,
          maxOutputTokens: args.options.maxOutputTokens ?? args.config.maxOutputTokens,
          temperature: args.options.temperature ?? args.config.temperature,
          topP: args.options.topP ?? args.config.topP,
          topK: args.options.topK ?? args.config.topK,
          minP: args.options.minP ?? args.config.minP,
          frequencyPenalty: args.options.frequencyPenalty ?? args.config.frequencyPenalty,
          presencePenalty: args.options.presencePenalty ?? args.config.presencePenalty,
          seed: args.options.seed ?? args.config.seed,
          requestTimeoutMs: args.config.requestTimeoutMs,
          requestRetries: args.config.requestRetries,
          modelStepRetries: args.config.modelStepRetries,
          modelStepRetryDelayMs: args.config.modelStepRetryDelayMs,
        },
        flags: {
          allowWrites: args.options.allowWrites,
          allowShell: args.options.allowShell,
          allowWeb: args.options.allowWeb,
          maxSteps: args.options.maxSteps,
          temperature: args.options.temperature,
          projectRoot: args.options.projectRoot,
        },
      })
    : undefined;

  const sessionSummaryPath = recorder ? path.join(recorder.dir, "summary.md") : undefined;
  const sessionEventsPath = recorder ? path.join(recorder.dir, "session.jsonl") : undefined;
  const abortController = new AbortController();

  if (recorder && sessionSummaryPath && sessionEventsPath) {
    args.terminalRenderer?.({
      type: "session_started",
      dir: recorder.dir,
      summaryPath: sessionSummaryPath,
      eventsPath: sessionEventsPath,
    });
  }

  const onEvent = (event: AgentEvent) => {
    args.terminalRenderer?.(event);
    recorder?.recordAgentEvent(event);
  };
  let interrupted = false;
  const interruptMessage = "Interrupted by Ctrl+C.";
  const handleSigint = () => {
    if (interrupted) {
      process.stderr.write("\nForced exit.\n");
      process.exit(130);
    }

    interrupted = true;
    process.stderr.write("\nInterrupt received; aborting active request and saving session...\n");
    onEvent({ type: "interrupted", content: interruptMessage });
    abortController.abort(new UserInterruptError(interruptMessage));
  };

  process.once("SIGINT", handleSigint);

  try {
    const answer = await args.agent.run(args.task, {
      ...args.options,
      signal: abortController.signal,
      onEvent,
    });
    return answer;
  } catch (error) {
    if (interrupted || error instanceof UserInterruptError) {
      throw error instanceof UserInterruptError ? error : new UserInterruptError(interruptMessage);
    }

    recorder?.recordError(error);
    throw error;
  } finally {
    process.off("SIGINT", handleSigint);
    if (recorder) {
      await recorder.finish();
      if (sessionSummaryPath && sessionEventsPath) {
        args.terminalRenderer?.({
          type: "session_finished",
          dir: recorder.dir,
          summaryPath: sessionSummaryPath,
          eventsPath: sessionEventsPath,
        });
      }
      process.stderr.write(`session saved: ${recorder.dir}\n`);
    }
  }
}

async function runCommand(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof UserInterruptError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 130;
      return;
    }

    const throwable = error as Error & { cause?: unknown };
    process.stderr.write(`error: ${throwable.message}\n`);
    if (throwable.cause) {
      process.stderr.write(`cause: ${safeStringifyErrorCause(throwable.cause)}\n`);
    }
    process.exitCode = 1;
  }
}

function safeStringifyErrorCause(cause: unknown): string {
  if (cause instanceof Error) {
    return `${cause.name}: ${cause.message}`;
  }

  if (typeof cause === "object" && cause !== null) {
    const record = cause as { code?: unknown; errno?: unknown; syscall?: unknown };
    if (record.code || record.errno || record.syscall) {
      const parts = [record.code, record.errno, record.syscall].filter(Boolean).join(" ");
      if (parts) {
        return parts;
      }
    }

    try {
      return JSON.stringify(cause);
    } catch {
      return String(cause);
    }
  }

  return String(cause);
}

async function promptSecret(prompt: string): Promise<string> {
  if (input.isTTY && output.isTTY && typeof input.setRawMode === "function") {
    output.write(prompt);
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();

    return new Promise((resolve, reject) => {
      let value = "";

      const cleanup = () => {
        input.off("data", onData);
        input.setRawMode(wasRaw);
        output.write("\n");
      };

      const onData = (chunk: Buffer | string) => {
        const text = chunk.toString();

        for (const char of text) {
          if (char === "\u0003") {
            cleanup();
            reject(new Error("Input cancelled."));
            return;
          }

          if (char === "\r" || char === "\n") {
            cleanup();
            resolve(value.trim());
            return;
          }

          if (char === "\u0008" || char === "\u007f") {
            value = value.slice(0, -1);
            continue;
          }

          value += char;
        }
      };

      input.on("data", onData);
    });
  }

  const rl = createInterface({ input, output });

  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

async function readPipedStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    return "";
  }

  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf8").trim();
}

async function resolveProjectRoot(workspaceRoot: string, request: string | undefined): Promise<string> {
  const requestedPath = sanitizeProjectPath(request);
  const projectRoot = requestedPath ? path.resolve(workspaceRoot, requestedPath) : workspaceRoot;
  await mkdir(projectRoot, { recursive: true });
  return projectRoot;
}

function parseIntOption(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive integer, got ${value}`);
  }

  return parsed;
}

function parseFloatOption(value: string): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Expected a positive number, got ${value}`);
  }

  return parsed;
}

function parseSignedFloatOption(value: string): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number, got ${value}`);
  }

  return parsed;
}

function parseImageFormatOption(value: string | undefined): "png" | "webp" | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "png" || normalized === "webp") {
    return normalized;
  }

  throw new Error(`Expected image format png or webp, got ${value}`);
}

function samplingOptions(options: {
  model?: string;
  maxOutput?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
}): Pick<
  RunAgentOptions,
  "model" | "maxOutputTokens" | "temperature" | "topP" | "topK" | "minP" | "frequencyPenalty" | "presencePenalty" | "seed"
> {
  return {
    model: options.model,
    maxOutputTokens: options.maxOutput,
    temperature: options.temperature,
    topP: options.topP,
    topK: options.topK,
    minP: options.minP,
    frequencyPenalty: options.frequencyPenalty,
    presencePenalty: options.presencePenalty,
    seed: options.seed,
  };
}
