import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countHeuristicTokens,
  countTokens,
  createTokenizer,
  type TokenCountFetch,
} from "../src/context-engine/tokenizer.js";

test("countHeuristicTokens handles empty, whitespace, prose, code, and CJK text", () => {
  assert.equal(countHeuristicTokens(""), 0);
  assert.equal(countHeuristicTokens("   "), 1);
  assert.ok(countHeuristicTokens("hello world") >= 2);
  assert.ok(countHeuristicTokens("export function run() { return 1; }") >= 10);
  assert.ok(countHeuristicTokens("\u3053\u3093\u306b\u3061\u306f") >= 5);
});

test("countTokens falls back to the heuristic when NovelAI config is incomplete", async () => {
  let called = false;
  const fetchMock: TokenCountFetch = async () => {
    called = true;
    return new Response("{}");
  };

  const result = await countTokens("hello world", { fetch: fetchMock });

  assert.equal(result.source, "heuristic");
  assert.equal(result.tokens, countHeuristicTokens("hello world"));
  assert.equal(called, false);
  assert.match(result.fallbackReason ?? "", /not configured/);
});

test("countTokens uses NovelAI token-count when configured", async () => {
  const requests: Array<{ input: string | URL | Request; init?: RequestInit }> = [];
  const fetchMock: TokenCountFetch = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ token_count: 42 }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  };

  const result = await countTokens("hello world", {
    apiKey: "pst-fake-token",
    baseUrl: "https://text.novelai.net/",
    fetch: fetchMock,
    model: "glm-4-6",
  });

  assert.equal(result.source, "novelai");
  assert.equal(result.tokens, 42);
  assert.equal(result.model, "glm-4-6");
  assert.equal(String(requests[0].input), "https://text.novelai.net/oa/v1/internal/token-count");

  const headers = new Headers(requests[0].init?.headers);
  assert.equal(headers.get("Authorization"), "Bearer pst-fake-token");
  assert.equal(headers.get("Accept"), "application/json");
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.deepEqual(JSON.parse(String(requests[0].init?.body)), {
    model: "glm-4-6",
    prompt: "hello world",
  });
});

test("countTokens safely falls back without exposing secrets on remote failure", async () => {
  const fetchMock: TokenCountFetch = async () =>
    new Response("pst-fake-token should not be surfaced", {
      status: 500,
    });

  const result = await countTokens("hello world", {
    apiKey: "pst-fake-token",
    baseUrl: "https://text.novelai.net",
    fetch: fetchMock,
    model: "glm-4-6",
  });

  assert.equal(result.source, "heuristic");
  assert.equal(result.tokens, countHeuristicTokens("hello world"));
  assert.match(result.fallbackReason ?? "", /HTTP 500/);
  assert.doesNotMatch(result.fallbackReason ?? "", /pst-fake-token/);
});

test("createTokenizer carries defaults while allowing per-call overrides", async () => {
  const fetchMock: TokenCountFetch = async () => new Response(JSON.stringify({ usage: { total_tokens: 9 } }));
  const tokenizer = createTokenizer({
    apiKey: "Bearer pst-fake-token",
    baseUrl: "https://text.novelai.net",
    fetch: fetchMock,
    model: "glm-4-6",
  });

  assert.equal(tokenizer.estimate("12345678"), 2);

  const result = await tokenizer.count("12345678", { model: "glm-4-6-override" });
  assert.equal(result.source, "novelai");
  assert.equal(result.model, "glm-4-6-override");
  assert.equal(result.tokens, 9);
});
