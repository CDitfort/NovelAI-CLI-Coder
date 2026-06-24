import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chunkTextFile,
  detectChunkLanguage,
  extractFileImports,
  extractFileSymbols,
} from "../src/context-engine/chunker.js";

test("detectChunkLanguage recognizes script, markdown, and config files", () => {
  assert.equal(detectChunkLanguage("src/context-engine/chunker.ts"), "typescript");
  assert.equal(detectChunkLanguage("scripts/build.mjs"), "javascript");
  assert.equal(detectChunkLanguage("README.md"), "markdown");
  assert.equal(detectChunkLanguage("package.json"), "json");
  assert.equal(detectChunkLanguage(".env.local"), "ini");
});

test("chunkTextFile creates import and top-level symbol chunks for TypeScript", () => {
  const content = [
    'import fs from "node:fs";',
    'import type { RuntimeConfig as Config } from "./types";',
    'const side = require("./side");',
    "",
    "/** loads config */",
    "export async function loadConfig(path: string) {",
    '  if (path.includes("{")) {',
    "    return path;",
    "  }",
    "  return path;",
    "}",
    "",
    "export const makeRunner = (name: string) => {",
    "  return () => name;",
    "};",
    "",
    "class LocalCache {",
    "  get() {",
    "    return true;",
    "  }",
    "}",
    "",
    "export default class ContextEngine {",
    "  run() {",
    '    return makeRunner("x")();',
    "  }",
    "}",
  ].join("\n");

  const chunks = chunkTextFile({ path: "src/engine.ts", content }, { maxChunkLines: 50 });
  const importChunk = chunks.find((chunk) => chunk.kind === "imports");
  const symbolChunks = chunks.filter((chunk) => chunk.kind === "symbol");

  assert.ok(importChunk);
  assert.deepEqual(
    importChunk.imports.map((item) => item.source),
    ["node:fs", "./types", "./side"],
  );
  assert.deepEqual(
    symbolChunks.map((chunk) => chunk.symbols[0]?.name),
    ["loadConfig", "makeRunner", "LocalCache", "ContextEngine"],
  );

  const loadConfigChunk = symbolChunks.find((chunk) => chunk.symbols[0]?.name === "loadConfig");
  assert.ok(loadConfigChunk);
  assert.equal(loadConfigChunk.startLine, 5);
  assert.equal(loadConfigChunk.endLine, 11);
  assert.match(loadConfigChunk.content, /\/\*\* loads config \*\//);

  const defaultClass = symbolChunks.find((chunk) => chunk.symbols[0]?.name === "ContextEngine")?.symbols[0];
  assert.equal(defaultClass?.defaultExport, true);
  assert.equal(defaultClass?.kind, "class");
});

test("extractFileSymbols uses top-level brace boundaries and ignores nested declarations", () => {
  const content = [
    "export function outer() {",
    '  const inner = () => "{";',
    "  function hidden() {",
    "    return inner();",
    "  }",
    "  return hidden();",
    "}",
    "",
    "export function next() {",
    "  return true;",
    "}",
  ].join("\n");

  const symbols = extractFileSymbols({ path: "src/sample.ts", content });

  assert.deepEqual(
    symbols.map((symbol) => symbol.name),
    ["outer", "next"],
  );
  assert.equal(symbols[0]?.startLine, 1);
  assert.equal(symbols[0]?.endLine, 7);
  assert.equal(symbols[1]?.startLine, 9);
});

test("extractFileImports returns sources and specifiers", () => {
  const content = [
    'import React, { useMemo as memo } from "react";',
    'export { helper } from "./helper";',
    'const tools = require("./tools");',
    'const loaded = await import("./lazy");',
  ].join("\n");

  const imports = extractFileImports({ path: "src/view.tsx", content });

  assert.deepEqual(
    imports.map((item) => [item.kind, item.source]),
    [
      ["import", "react"],
      ["export", "./helper"],
      ["require", "./tools"],
      ["dynamic", "./lazy"],
    ],
  );
  assert.deepEqual(imports[0]?.specifiers, ["memo", "React"]);
  assert.deepEqual(imports[2]?.specifiers, ["tools"]);
});

test("chunkTextFile splits markdown by headings", () => {
  const content = ["Intro paragraph.", "", "# Install", "npm install", "", "## Usage", "nai-code"].join("\n");
  const chunks = chunkTextFile({ path: "README.md", content });

  assert.deepEqual(
    chunks.map((chunk) => [chunk.kind, chunk.summary, chunk.startLine, chunk.endLine]),
    [
      ["markdown-section", "preamble", 1, 2],
      ["markdown-section", "Install", 3, 5],
      ["markdown-section", "Usage", 6, 7],
    ],
  );
});

test("chunkTextFile uses config section fallback for TOML", () => {
  const content = ["name = \"demo\"", "", "[server]", "host = \"localhost\"", "", "[client]", "timeout = 10"].join("\n");
  const chunks = chunkTextFile({ path: "app.toml", content });

  assert.deepEqual(
    chunks.map((chunk) => [chunk.kind, chunk.summary, chunk.startLine, chunk.endLine]),
    [
      ["config-section", "preamble", 1, 2],
      ["config-section", "server", 3, 5],
      ["config-section", "client", 6, 7],
    ],
  );
});
