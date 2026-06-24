import assert from "node:assert/strict";
import { test } from "node:test";
import { extractToolCalls } from "../src/tool-parser.js";

test("extractToolCalls reads fenced tool envelopes", () => {
  const calls = extractToolCalls(`
\`\`\`json
{"tool_calls":[{"name":"read_file","arguments":{"path":"package.json"}}]}
\`\`\`
`);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "read_file");
  assert.equal(calls[0].arguments.path, "package.json");
});

test("extractToolCalls ignores normal final answers", () => {
  assert.deepEqual(extractToolCalls("Done."), []);
});
