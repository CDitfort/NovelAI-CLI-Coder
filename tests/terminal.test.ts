import assert from "node:assert/strict";
import { test } from "node:test";
import { createTerminalRenderer, redact } from "../src/terminal.js";

test("redact hides NovelAI persistent token values", () => {
  const output = redact("token pst-exampleSecretValue123");
  assert.equal(output, "token pst-****");
});

test("terminal renderer emits compact activity rows and session links", () => {
  const chunks: string[] = [];
  const stream = {
    isTTY: false,
    write(value: string) {
      chunks.push(value);
      return true;
    },
  } as unknown as NodeJS.WriteStream;
  const render = createTerminalRenderer({ stream });

  render({
    type: "session_started",
    dir: "C:\\sessions\\one",
    summaryPath: "C:\\sessions\\one\\summary.md",
    eventsPath: "C:\\sessions\\one\\session.jsonl",
  });
  render({ type: "task_start", task: "Create a site with pst-exampleSecretValue123", projectRoot: "C:\\site", startedAt: "2026-06-24T00:00:00Z" });
  render({
    type: "model_request",
    step: 1,
  });

  const output = chunks.join("");
  assert.match(output, /- session summary: C:\\sessions\\one\\summary\.md events: C:\\sessions\\one\\session\.jsonl/);
  assert.match(output, /- task Create a site with pst-\*\*\*\*/);
  assert.match(output, /- thinking step 1 details: C:\\sessions\\one\\session\.jsonl/);
  assert.doesNotMatch(output, /\[00:00\]/);
});

test("terminal renderer summarizes created files instead of dumping previews", () => {
  const chunks: string[] = [];
  const stream = {
    isTTY: false,
    write(value: string) {
      chunks.push(value);
      return true;
    },
  } as unknown as NodeJS.WriteStream;
  const render = createTerminalRenderer({ stream });

  render({
    type: "tool_start",
    step: 1,
    call: { name: "write_file", arguments: { path: "index.html", content: "<h1>Hello</h1>\n<p>World</p>" } },
  });
  render({
    type: "tool_result",
    step: 1,
    call: { name: "write_file", arguments: { path: "index.html", content: "<h1>Hello</h1>\n<p>World</p>" } },
    result: {
      name: "write_file",
      ok: true,
      content: ["Created index.html (27 chars).", "", "File preview:", "```", "<h1>Hello</h1>", "<p>World</p>", "```"].join("\n"),
    },
  });

  const output = chunks.join("");
  assert.match(output, /tool write_file path=index\.html content=<27 chars>/);
  assert.match(output, /Created index\.html \(\+2 -0\)/);
  assert.doesNotMatch(output, /<h1>Hello<\/h1>/);
});

test("terminal renderer summarizes focused edits with approximate line counts", () => {
  const chunks: string[] = [];
  const stream = {
    isTTY: false,
    write(value: string) {
      chunks.push(value);
      return true;
    },
  } as unknown as NodeJS.WriteStream;
  const render = createTerminalRenderer({ stream });

  render({
    type: "tool_result",
    step: 2,
    call: { name: "replace_in_file", arguments: { path: "src/app.ts", search: "old", replace: "new\nline" } },
    result: {
      name: "replace_in_file",
      ok: true,
      content: ["Updated src/app.ts.", "", "Changed text:", "```diff", "--- before", " old", "+++ after", " new", " line", "```"].join("\n"),
    },
  });

  assert.match(chunks.join(""), /Edited src\/app\.ts \(\+2 -1\)/);
});
