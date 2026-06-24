import assert from "node:assert/strict";
import { test } from "node:test";
import { isTransientNovelAIError, NovelAIClient, NovelAIError } from "../src/novelai.js";

test("NovelAI requestPreview uses coding-oriented sampling defaults", () => {
  const client = new NovelAIClient({
    apiKey: "not-used",
    baseUrl: "https://text.novelai.net",
    model: "glm-4-6",
    maxOutputTokens: 1600,
    temperature: 0.1,
    topP: 0.9,
    topK: undefined,
    minP: 0.02,
    frequencyPenalty: undefined,
    presencePenalty: undefined,
    seed: undefined,
    requestTimeoutMs: 60000,
    requestRetries: 1,
  });

  const preview = client.requestPreview([{ role: "user", content: "Write a test" }]);

  assert.equal(preview.endpoint, "https://text.novelai.net/oa/v1/completions");
  assert.equal(preview.payload.model, "glm-4-6");
  assert.equal(preview.payload.temperature, 0.1);
  assert.equal(preview.payload.top_p, 0.9);
  assert.equal(preview.payload.min_p, 0.02);
  assert.equal(preview.payload.max_tokens, 1600);
  assert.match(String(preview.payload.prompt), /User:\nWrite a test/);
});

test("NovelAIClient uses configured HTTP retry count", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw Object.assign(new Error("socket closed"), { code: "UND_ERR_SOCKET" });
  }) as typeof fetch;

  try {
    const client = new NovelAIClient({
      apiKey: "not-used",
      baseUrl: "https://text.novelai.net",
      model: "glm-4-6",
      maxOutputTokens: 1600,
      temperature: 0.1,
      topP: 0.9,
      topK: undefined,
      minP: 0.02,
      frequencyPenalty: undefined,
      presencePenalty: undefined,
      seed: undefined,
      requestTimeoutMs: 60000,
      requestRetries: 1,
    });

    await assert.rejects(() => client.chat([{ role: "user", content: "Write a test" }]), /attempt 1\/1/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("isTransientNovelAIError recognizes NovelAI socket close errors", () => {
  const error = new NovelAIError("NovelAI completion fallback failed: [UND_ERR_SOCKET] other side closed", undefined, undefined, {
    code: "UND_ERR_SOCKET",
  });

  assert.equal(isTransientNovelAIError(error), true);
});
