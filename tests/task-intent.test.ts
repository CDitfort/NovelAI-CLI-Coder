import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeTaskIntent, formatTaskIntentForPrompt } from "../src/task-intent.js";

test("analyzeTaskIntent extracts frontend project details from natural language", () => {
  const intent = analyzeTaskIntent(
    "Create a folder called coffee-health and build a 5 page modern website with index.html, styles.css and script.js",
  );

  assert.equal(intent.kind, "frontend");
  assert.equal(intent.projectName, "coffee-health");
  assert.equal(intent.pageCount, 5);
  assert.deepEqual(intent.requestedFiles, ["index.html", "styles.css", "script.js"]);
  assert.equal(intent.wantsExternalCss, true);
  assert.equal(intent.wantsJavaScript, true);
  assert.ok(intent.designQualities.includes("modern"));
  assert.match(intent.summary, /frontend/);
  assert.match(intent.summary, /pages=5/);
});

test("formatTaskIntentForPrompt gives the model a structured interpretation", () => {
  const prompt = formatTaskIntentForPrompt(
    analyzeTaskIntent("Create a folder called coffee-health and build a 5 page modern website with JavaScript"),
  );

  assert.match(prompt, /Natural language task interpretation:/);
  assert.match(prompt, /Task type: frontend/);
  assert.match(prompt, /Project\/folder target: coffee-health/);
  assert.match(prompt, /Requested page count: 5/);
});

test("analyzeTaskIntent recognizes generated hero graphics as image intent", () => {
  const intent = analyzeTaskIntent(
    "Build a 5 page modern coffee health website with generated NovelAI hero graphics and polished editorial design.",
  );

  assert.equal(intent.kind, "frontend");
  assert.equal(intent.projectName, "coffee-health");
  assert.equal(intent.wantsImages, true);
  assert.equal(intent.wantsGeneratedImages, true);
  assert.match(intent.summary, /images/);
});
