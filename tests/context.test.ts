import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateTokens, trimMessagesToBudget } from "../src/context.js";

test("estimateTokens uses a conservative character heuristic", () => {
  assert.equal(estimateTokens("12345678"), 2);
});

test("trimMessagesToBudget preserves system and latest message when dropping history", () => {
  const trimmed = trimMessagesToBudget(
    [
      { role: "system", content: "system" },
      { role: "assistant", content: "old ".repeat(1000) },
      { role: "user", content: "new task" },
    ],
    20,
  );

  assert.equal(trimmed[0].role, "system");
  assert.equal(trimmed.at(-1)?.content, "new task");
});
