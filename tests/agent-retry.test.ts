import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import os from "node:os";
import { test } from "node:test";
import { Agent } from "../src/agent.js";
import type { AppConfig } from "../src/config.js";
import { NovelAIClient, NovelAIError } from "../src/novelai.js";
import type { AgentEvent, ChatMessage, ChatOptions } from "../src/types.js";

test("Agent retries transient NovelAI model-step failures without losing state", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-agent-"));
  try {
    const config = testConfig(tmpDir);
    const client = new NovelAIClient(config);
    let calls = 0;
    const attempts: Array<{ messages: ChatMessage[]; options: ChatOptions }> = [];
    client.chat = async (messages, options = {}) => {
      attempts.push({ messages, options });
      calls += 1;
      if (calls === 1) {
        throw new NovelAIError("NovelAI completion fallback failed: [UND_ERR_SOCKET] other side closed", undefined, undefined, {
          code: "UND_ERR_SOCKET",
        });
      }

      return "Done after retry";
    };
    const agent = new Agent(config, client);
    const events: AgentEvent[] = [];

    const answer = await agent.run("Answer directly.", {
      allowWrites: false,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: false,
      projectRoot: tmpDir,
      maxSteps: 2,
      verbose: false,
      contextCritique: false,
      onEvent: (event) => events.push(event),
    });

    assert.equal(answer, "Done after retry");
    assert.equal(calls, 2);
    assert.equal(attempts[0].options.maxTokens, 1600);
    assert.equal(attempts[1].options.maxTokens, 1400);
    assert.match(attempts[1].messages.at(-1)?.content ?? "", /Transport recovery/);
    assert.match(attempts[1].messages.at(-1)?.content ?? "", /one tool call/);
    assert.ok(events.some((event) => event.type === "model_retry" && event.step === 1 && event.attempt === 2));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("Agent asks for compact retry after malformed tool JSON", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-agent-"));
  try {
    const config = testConfig(tmpDir);
    const client = new NovelAIClient(config);
    let calls = 0;
    const attempts: ChatMessage[][] = [];
    client.chat = async (messages) => {
      attempts.push(messages);
      calls += 1;
      if (calls === 1) {
        return '{"tool_calls":[{"name":"write_file","arguments":{"path":"index.html","content":"<html>';
      }

      return "Recovered";
    };
    const agent = new Agent(config, client);
    const events: AgentEvent[] = [];

    const answer = await agent.run("Create a file.", {
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      projectRoot: tmpDir,
      maxSteps: 3,
      verbose: false,
      contextCritique: false,
      onEvent: (event) => events.push(event),
    });

    assert.equal(answer, "Recovered");
    assert.equal(calls, 2);
    assert.ok(events.some((event) => event.type === "model_parse_error"));
    assert.match(attempts[1].at(-1)?.content ?? "", /exactly one valid JSON tool call/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("Agent continues when frontend deliverable validation fails before final answer", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-agent-"));
  try {
    const config = testConfig(tmpDir);
    const client = new NovelAIClient(config);
    let calls = 0;
    const attempts: ChatMessage[][] = [];
    client.chat = async (messages) => {
      attempts.push(messages);
      calls += 1;
      if (calls === 1) {
        return "Done.";
      }

      if (calls === 2) {
        return JSON.stringify({
          tool_calls: [
            {
              name: "write_file",
              arguments: {
                path: "index.html",
                content:
                  '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><main><h1>Coffee Health</h1><p>Useful content.</p></main></body></html>',
              },
            },
            {
              name: "write_file",
              arguments: {
                path: "styles.css",
                content: "body{font-family:Arial,sans-serif;color:#222;}",
              },
            },
          ],
        });
      }

      return "Now complete.";
    };
    const agent = new Agent(config, client);
    const events: AgentEvent[] = [];

    const answer = await agent.run("Create a 1 page website about coffee health benefits.", {
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      projectRoot: tmpDir,
      maxSteps: 4,
      verbose: false,
      contextCritique: false,
      onEvent: (event) => events.push(event),
    });

    assert.equal(answer, "Now complete.");
    assert.ok(events.some((event) => event.type === "deliverable_check" && !event.ok));
    assert.ok(attempts.some((messages) => /Deliverable verification failed/.test(messages.at(-1)?.content ?? "")));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("Agent does not retry user-aborted model requests", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-agent-"));
  try {
    const config = testConfig(tmpDir);
    const client = new NovelAIClient(config);
    const controller = new AbortController();
    let calls = 0;
    client.chat = async () => {
      calls += 1;
      controller.abort(new Error("Interrupted by Ctrl+C."));
      throw new NovelAIError("NovelAI completion fallback failed: operation aborted");
    };
    const agent = new Agent(config, client);
    const events: AgentEvent[] = [];

    await assert.rejects(
      () =>
        agent.run("Answer directly.", {
          allowWrites: false,
          allowShell: false,
          allowWeb: false,
          allowRootWrites: false,
          projectRoot: tmpDir,
          maxSteps: 2,
          verbose: false,
          contextCritique: false,
          signal: controller.signal,
          onEvent: (event) => events.push(event),
        }),
      /Interrupted by Ctrl\+C/,
    );

    assert.equal(calls, 1);
    assert.equal(events.some((event) => event.type === "model_retry"), false);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

function testConfig(root: string): AppConfig {
  return {
    root,
    apiKey: "not-used",
    baseUrl: "https://text.novelai.net",
    model: "glm-4-6",
    codeModel: "glm-4-6",
    contentModel: "xialong-v1",
    contextTokens: 28672,
    promptTokens: 22000,
    maxOutputTokens: 1600,
    contentMaxOutputTokens: 1800,
    contextEngineTokens: 8000,
    contextProfile: "edit",
    recordSessions: false,
    sessionDir: join(root, ".naicoder", "sessions"),
    sessionMaxFieldChars: 20000,
    temperature: 0.1,
    topP: 0.9,
    topK: undefined,
    minP: 0.02,
    contentTemperature: 0.7,
    contentTopP: 0.95,
    contentMinP: 0.02,
    contentSettings: {
      maxOutputTokens: 1800,
      temperature: 0.7,
      topP: 0.95,
      minP: 0.02,
    },
    frequencyPenalty: undefined,
    presencePenalty: undefined,
    seed: undefined,
    imageBaseUrl: "https://image.novelai.net",
    imageModel: "nai-diffusion-4-5-full",
    imageOutputDir: join(root, "assets", "generated"),
    allowImageGeneration: false,
    imageWidth: 1024,
    imageHeight: 1024,
    imageSteps: 28,
    imageScale: 5.5,
    imageCfgRescale: 0.1,
    imageSampler: "k_euler_ancestral",
    imageFormat: "png",
    imageQualityToggle: true,
    requestTimeoutMs: 60000,
    requestRetries: 1,
    modelStepRetries: 1,
    modelStepRetryDelayMs: 0,
  };
}
