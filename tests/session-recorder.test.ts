import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SessionRecorder, sanitizeForRecording } from "../src/session-recorder.js";

test("sanitizeForRecording redacts secrets and truncates large fields", () => {
  const sanitized = sanitizeForRecording(
    {
      apiKey: "pst-fake-token-123",
      nested: {
        Authorization: "Bearer pst-fake-token-456",
        contextTokens: 28672,
        content: "x".repeat(20),
      },
    },
    8,
  ) as Record<string, unknown>;

  assert.equal(sanitized.apiKey, "[redacted]");
  assert.deepEqual((sanitized.nested as Record<string, unknown>).Authorization, "[redacted]");
  assert.equal((sanitized.nested as Record<string, unknown>).contextTokens, 28672);
  assert.match((sanitized.nested as Record<string, string>).content, /\[truncated/);
});

test("SessionRecorder writes useful review artifacts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-session-"));

  try {
    const recorder = await SessionRecorder.start({
      root: dir,
      sessionDir: path.join(dir, "sessions"),
      maxFieldChars: 2000,
      command: "code",
      task: "Change login handling with pst-fake-token-123",
      config: {
        model: "glm-4-6",
        baseUrl: "https://text.novelai.net",
        contextTokens: 28672,
        promptTokens: 22000,
        contextEngineTokens: 8000,
        contextProfile: "edit",
        maxOutputTokens: 1600,
        temperature: 0.1,
        topP: 0.9,
        topK: undefined,
        minP: 0.02,
        frequencyPenalty: undefined,
        presencePenalty: undefined,
        seed: undefined,
        requestTimeoutMs: 45000,
        requestRetries: 1,
        modelStepRetries: 3,
        modelStepRetryDelayMs: 1000,
      },
      flags: {
        allowWrites: true,
        allowShell: true,
        allowWeb: false,
        maxSteps: 2,
      },
    });

    recorder.recordAgentEvent({
      type: "context_pack",
      step: 0,
      tokenEstimate: 900,
      budgetTokens: 8000,
      telemetry: {
        profile: "edit",
        queryTerms: ["login", "auth"],
        candidateFiles: 3,
        selectedFiles: 1,
        selectedChunks: 2,
        dependencyExpansions: 0,
        testExpansions: 0,
        tokenCounter: "heuristic",
        tokenEstimate: 900,
        budgetTokens: 8000,
      },
      files: [{ path: "src/auth.ts", score: 42, reasons: ["path:auth"], bytes: 1200 }],
    });
    recorder.recordAgentEvent({ type: "model_request", step: 1 });
    recorder.recordAgentEvent({
      type: "tool_start",
      step: 1,
      call: { name: "read_file", arguments: { path: "src/auth.ts" } },
    });
    recorder.recordAgentEvent({
      type: "tool_result",
      step: 1,
      call: { name: "read_file", arguments: { path: "src/auth.ts" } },
      result: { name: "read_file", ok: true, content: "export const token = 'pst-fake-token-789';" },
    });
    recorder.recordAgentEvent({ type: "final", step: 1, content: "Done pst-fake-token-999" });
    await recorder.finish();

    const sessions = await readdir(path.join(dir, "sessions"));
    assert.equal(sessions.length, 1);

    const sessionDir = path.join(dir, "sessions", sessions[0]);
    const files = await readdir(sessionDir);
    assert.deepEqual(files.sort(), ["final.diff", "metadata.json", "session.jsonl", "summary.md"]);

    const sessionLog = await readFile(path.join(sessionDir, "session.jsonl"), "utf8");
    const summary = await readFile(path.join(sessionDir, "summary.md"), "utf8");

    assert.match(sessionLog, /context_pack/);
    assert.match(sessionLog, /"telemetry"/);
    assert.match(sessionLog, /"profile":"edit"/);
    assert.match(sessionLog, /read_file/);
    assert.doesNotMatch(sessionLog, /pst-fake-token/);
    assert.match(summary, /Review Checklist/);
    assert.match(summary, /Context profile: edit/);
    assert.match(summary, /Profile: edit/);
    assert.match(summary, /Request retries: 1/);
    assert.match(summary, /Candidates: 3; selected files: 1; selected chunks: 2/);
    assert.match(summary, /src\/auth\.ts/);
    assert.doesNotMatch(summary, /pst-fake-token/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SessionRecorder writes interrupted status", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-session-"));

  try {
    const recorder = await SessionRecorder.start({
      root: dir,
      sessionDir: path.join(dir, "sessions"),
      maxFieldChars: 2000,
      command: "interactive",
      task: "Build a site",
      config: {
        model: "glm-4-6",
        baseUrl: "https://text.novelai.net",
        contextTokens: 28672,
        promptTokens: 22000,
        contextEngineTokens: 8000,
        contextProfile: "edit",
        maxOutputTokens: 1600,
        temperature: 0.1,
        topP: 0.9,
        topK: undefined,
        minP: 0.02,
        frequencyPenalty: undefined,
        presencePenalty: undefined,
        seed: undefined,
        requestTimeoutMs: 45000,
        requestRetries: 1,
        modelStepRetries: 3,
        modelStepRetryDelayMs: 1000,
      },
      flags: {
        allowWrites: true,
        allowShell: true,
        allowWeb: true,
        maxSteps: 14,
      },
    });

    recorder.recordAgentEvent({ type: "interrupted", content: "Interrupted by Ctrl+C." });
    await recorder.finish();

    const sessions = await readdir(path.join(dir, "sessions"));
    const summary = await readFile(path.join(dir, "sessions", sessions[0], "summary.md"), "utf8");

    assert.match(summary, /Status: interrupted/);
    assert.match(summary, /Interrupted by Ctrl\+C\./);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
