import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLikeTruncatedTask } from "../src/task-guard.js";

test("looksLikeTruncatedTask catches prompts ending after a bare number", () => {
  assert.equal(looksLikeTruncatedTask("Create a folder called coffee-health and create a 5"), true);
  assert.equal(looksLikeTruncatedTask("build 3"), true);
});

test("looksLikeTruncatedTask allows complete page-count prompts", () => {
  assert.equal(looksLikeTruncatedTask("Create a folder called coffee-health and create a 5 page website"), false);
  assert.equal(looksLikeTruncatedTask("Create 5 files for the website"), false);
});
