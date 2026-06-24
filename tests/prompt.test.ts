import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildSystemPrompt, buildUserPrompt, loadProjectInstructions } from "../src/prompt.js";

test("buildSystemPrompt uses AGENTS.md instructions instead of default guidance", () => {
  const prompt = buildSystemPrompt(
    [{ name: "read_file", description: "Read file", parameters: { type: "object" } }],
    "Prefer minimal diffs and run npm test.",
  );

  assert.match(prompt, /Project instructions from AGENTS\.md/);
  assert.match(prompt, /Prefer minimal diffs/);
  assert.doesNotMatch(prompt, /Default guidance:/);
  assert.match(prompt, /Mandatory runtime rules:/);
  assert.match(prompt, /JSON tool-call protocol/);
});

test("context critique mode asks for a first-pass context sufficiency check", () => {
  const prompt = buildSystemPrompt(
    [
      { name: "read_file", description: "Read file", parameters: { type: "object" } },
      { name: "replace_in_file", description: "Replace text", parameters: { type: "object" } },
    ],
    undefined,
    { contextCritique: true },
  );
  const userPrompt = buildUserPrompt("Fix login", "Context engine pack", { contextCritique: true });

  assert.match(prompt, /Context critique mode:/);
  assert.match(prompt, /CONTEXT_READY/);
  assert.match(prompt, /do not call replace_in_file/);
  assert.match(userPrompt, /Start with a context critique/);
});

test("buildSystemPrompt includes generation tool routing while keeping GLM as controller", () => {
  const prompt = buildSystemPrompt(
    [
      { name: "generate_content", description: "Draft content", parameters: { type: "object" } },
      {
        name: "generate_image",
        description: "Generate image",
        parameters: { type: "object", required: ["prompt"] },
      },
    ],
    "Prefer minimal diffs.",
  );

  assert.match(prompt, /Project instructions from AGENTS\.md/);
  assert.doesNotMatch(prompt, /Default guidance:/);
  assert.match(prompt, /Tool routing:/);
  assert.match(prompt, /GLM is the controller/);
  assert.match(prompt, /Use generate_content for requested prose/);
  assert.match(prompt, /Use generate_image only when the user explicitly asks/);
  assert.match(prompt, /NovelAI-ready tag-style prompt/);
  assert.match(prompt, /width\/height that match/);
});

test("buildUserPrompt adds frontend quality guidance for website tasks", () => {
  const prompt = buildUserPrompt(
    "Create a five page modern website about coffee health benefits with HTML, CSS, and JavaScript.",
    "Context pack",
  );

  assert.match(prompt, /Frontend quality skill:/);
  assert.match(prompt, /Design read: multi-page static website for cautious, health-aware readers/);
  assert.match(prompt, /Design dials:/);
  assert.match(prompt, /at least 5 distinct, navigable HTML pages/);
  assert.match(prompt, /coherent design system/);
  assert.match(prompt, /page-level story map/);
  assert.match(prompt, /distinct signature composition/);
  assert.match(prompt, /Use layout as storytelling/);
  assert.match(prompt, /Avoid common AI frontend tells/);
  assert.match(prompt, /physically plausible scale/);
  assert.match(prompt, /visualMode: "image"/);
  assert.match(prompt, /Omit imagesPerPage unless the user gives an exact amount/);
  assert.match(prompt, /Preflight before final answer/);
});

test("buildUserPrompt tells narrow frontend edits to stop after scoped changes", () => {
  const prompt = buildUserPrompt(
    "Make the homepage text on the index.html page on the left smaller and less line height",
    "Context pack",
  );

  assert.match(prompt, /narrow frontend edit/);
  assert.match(prompt, /at most two successful edit tool calls/);
  assert.match(prompt, /Do not keep tuning adjacent headings/);
});

test("buildSystemPrompt routes fresh websites through scaffold_static_site", () => {
  const prompt = buildSystemPrompt([
    { name: "write_file", description: "write", parameters: { type: "object" } },
    { name: "scaffold_static_site", description: "scaffold", parameters: { type: "object" } },
    { name: "generate_image", description: "image", parameters: { type: "object" } },
    { name: "run_shell", description: "shell", parameters: { type: "object" } },
  ]);

  assert.match(prompt, /prefer scaffold_static_site/i);
  assert.match(prompt, /design-planned, and taste-audited/i);
  assert.match(prompt, /do not emit a huge write_file JSON payload/i);
  assert.match(prompt, /saves DESIGN\.md/i);
  assert.match(prompt, /reports a taste audit/i);
  assert.match(prompt, /For narrow edit requests, make the smallest complete change and stop/i);
  assert.match(prompt, /handles Xialong copy internally/i);
  assert.match(prompt, /Do not call generate_content first/i);
  assert.match(prompt, /read DESIGN\.md when present/i);
  assert.match(prompt, /visualMode: "image"/i);
  assert.match(prompt, /NovelAI-ready imagePrompt/i);
  assert.match(prompt, /negativePrompt, not in the positive imagePrompt/i);
  assert.doesNotMatch(prompt, /food bowls/i);
  assert.match(prompt, /PowerShell-safe commands/i);
});

test("buildUserPrompt does not add frontend guidance for non-frontend tasks", () => {
  const prompt = buildUserPrompt("Fix the config parser.", "Context pack");

  assert.doesNotMatch(prompt, /Frontend quality skill:/);
});

test("loadProjectInstructions reads root AGENTS.md when present", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-agents-"));

  try {
    await writeFile(path.join(dir, "AGENTS.md"), "# Instructions\nUse focused tests.\n", "utf8");
    const instructions = await loadProjectInstructions(dir);
    assert.match(instructions ?? "", /Use focused tests/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
