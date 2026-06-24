import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTaskInput } from "../src/task-input.js";

test("cleanTaskInput removes copied project status text from prompts", () => {
  const input =
    "Build a 5 page modern website about coffee health benefits.project set from request: C:\\workspace\\coffee-health-retrytest2";

  assert.equal(cleanTaskInput(input), "Build a 5 page modern website about coffee health benefits.");
});

test("cleanTaskInput leaves normal prompts unchanged", () => {
  const input = "Create a folder called coffee-site and build index.html";
  assert.equal(cleanTaskInput(input), input);
});
