import assert from "node:assert/strict";
import { test } from "node:test";
import { retrieveContext, type RetrieverFile } from "../src/context-engine/retriever.js";

test("retrieveContext ranks explicit paths, symbols, and content chunks", async () => {
  const files: RetrieverFile[] = [
    {
      path: "src/auth.ts",
      content: [
        "export function loginUser(token: string) {",
        "  return token.startsWith('pst-');",
        "}",
        "",
        "export function logoutUser() {",
        "  return true;",
        "}",
      ].join("\n"),
    },
    {
      path: "src/billing.ts",
      content: "export function chargeCustomer() { return true; }\n",
    },
  ];

  const result = await retrieveContext("Fix loginUser token validation in src/auth.ts", files, {
    chunkLineCount: 4,
    maxFiles: 5,
    maxChunks: 5,
  });

  assert.equal(result.files[0].path, "src/auth.ts");
  assert.equal(result.chunks[0].path, "src/auth.ts");
  assert.ok(result.files[0].breakdown.explicitPath > 0);
  assert.ok(result.files[0].breakdown.symbol > 0);
  assert.ok(result.files[0].breakdown.content > 0);
  assert.ok(result.files[0].reasons.includes("explicit-path"));
});

test("retrieveContext boosts dependency and test neighbors around matched files", async () => {
  const files: RetrieverFile[] = [
    {
      path: "src/auth.ts",
      content: [
        "import { parseToken } from './token';",
        "",
        "export function loginUser(rawToken: string) {",
        "  return parseToken(rawToken).valid;",
        "}",
      ].join("\n"),
    },
    {
      path: "src/token.ts",
      content: "export function parseToken(rawToken: string) { return { valid: rawToken.length > 0 }; }\n",
    },
    {
      path: "tests/auth.test.ts",
      content: "import { loginUser } from '../src/auth';\ntest('loginUser accepts valid tokens', () => {});\n",
    },
    {
      path: "src/unrelated.ts",
      content: "export function renderReport() { return true; }\n",
    },
  ];

  const result = await retrieveContext("Fix login flow", files, {
    chunkLineCount: 6,
    maxFiles: 10,
    maxChunks: 10,
  });
  const byPath = new Map(result.files.map((file) => [file.path, file]));

  assert.equal(result.files[0].path, "src/auth.ts");
  assert.ok((byPath.get("src/token.ts")?.breakdown.dependencyNeighbor ?? 0) > 0);
  assert.ok((byPath.get("tests/auth.test.ts")?.breakdown.testNeighbor ?? 0) > 0);
  assert.equal(byPath.has("src/unrelated.ts"), false);
});

test("retrieveContext accepts an embedding-like rerank hook without embedding implementation", async () => {
  const files: RetrieverFile[] = [
    {
      path: "src/auth.ts",
      content: "export function loginUser() { return true; }\n",
    },
    {
      path: "src/billing.ts",
      content: "export function chargeCustomer() { return true; }\n",
    },
  ];

  const result = await retrieveContext("customer charge", files, {
    reranker: ({ candidates }) =>
      candidates
        .filter((candidate) => candidate.kind === "file" && candidate.path === "src/auth.ts")
        .map((candidate) => ({ id: candidate.id, boost: 200, reason: "semantic-match" })),
  });

  assert.equal(result.files[0].path, "src/auth.ts");
  assert.ok(result.files[0].breakdown.rerank > 0);
  assert.ok(result.files[0].reasons.includes("rerank:semantic-match"));
});
