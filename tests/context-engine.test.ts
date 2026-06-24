import assert from "node:assert/strict";
import { access, constants, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildContextPack, CONTEXT_PROFILES, extractQueryTerms, resolveContextProfile, writeContextIndexFile } from "../src/context-engine.js";

test("extractQueryTerms removes common filler and splits identifiers", () => {
  const terms = extractQueryTerms("Please update ContextEngineTokens for read_file behavior");

  assert.ok(terms.includes("context"));
  assert.ok(terms.includes("engine"));
  assert.ok(terms.includes("tokens"));
  assert.ok(terms.includes("read"));
  assert.ok(!terms.includes("please"));
});

test("resolveContextProfile supports named profiles and budget overrides", () => {
  assert.deepEqual(Object.keys(CONTEXT_PROFILES).sort(), ["deep", "edit", "fast", "review"]);

  const fast = resolveContextProfile("fast");
  assert.equal(fast.name, "fast");
  assert.equal(fast.includeTests, false);
  assert.equal(fast.requireCritique, false);

  const deep = resolveContextProfile("deep", 1234);
  assert.equal(deep.name, "deep");
  assert.equal(deep.contextBudgetTokens, 1234);
  assert.equal(deep.requireCritique, true);

  assert.equal(resolveContextProfile("unknown-profile").name, "edit");
});

test("buildContextPack selects relevant files and line snippets", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-context-"));

  try {
    await mkdir(path.join(dir, "src"));
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }), "utf8");
    await writeFile(
      path.join(dir, "src", "auth.ts"),
      [
        "export function loginUser(token: string) {",
        "  return token.startsWith('pst-');",
        "}",
        "",
        "export function logoutUser() {",
        "  return true;",
        "}",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(dir, "src", "billing.ts"),
      "export function chargeCustomer() { return true; }\n",
      "utf8",
    );

    const pack = await buildContextPack("Fix loginUser token validation in auth.ts", {
      root: dir,
      budgetTokens: 2000,
    });

    assert.match(pack.text, /src\/auth\.ts/);
    assert.match(pack.text, /loginUser/);
    assert.equal(pack.files[0].path, "src/auth.ts");
    assert.equal(pack.telemetry.profile, "edit");
    assert.equal(pack.telemetry.budgetTokens, 2000);
    assert.equal(pack.telemetry.selectedFiles, pack.files.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildContextPack includes linked stylesheets for targeted HTML style edits", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-context-"));

  try {
    await writeFile(
      path.join(dir, "index.html"),
      [
        "<!doctype html>",
        "<html>",
        "<head><link rel=\"stylesheet\" href=\"styles.css\"></head>",
        "<body data-page=\"home\">",
        "  <main><section class=\"hero-section\"><div class=\"hero-copy\"><h1>Big homepage text</h1></div></section></main>",
        "  <script src=\"main.js\"></script>",
        "</body>",
        "</html>",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(dir, "styles.css"),
      [
        "body { line-height: 1.6; }",
        ".hero-copy h1 {",
        "  font-size: clamp(3rem, 8vw, 7rem);",
        "  line-height: 0.94;",
        "}",
      ].join("\n"),
      "utf8",
    );
    await writeFile(path.join(dir, "main.js"), "console.log('ready');\n", "utf8");
    await writeFile(path.join(dir, "research.html"), "<p>Homepage text and line height notes.</p>".repeat(40), "utf8");

    const pack = await buildContextPack("Make the homepage text on index.html on the left smaller and less line height", {
      root: dir,
      budgetTokens: 2500,
    });

    assert.deepEqual(
      pack.files.slice(0, 2).map((file) => file.path),
      ["index.html", "styles.css"],
    );
    assert.match(pack.text, /linked-asset:index\.html/);
    assert.match(pack.text, /font-size: clamp/);
    assert.match(pack.text, /line-height: 0\.94/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildContextPack includes DESIGN.md for frontend design edits", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-context-"));

  try {
    await writeFile(
      path.join(dir, "DESIGN.md"),
      [
        "# Design Plan",
        "Reading this as a premium static site.",
        "- index.html: asymmetric-proof-hero",
        "- benefits.html: tradeoff-matrix",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(dir, "index.html"),
      [
        "<!doctype html>",
        "<html>",
        "<head><link rel=\"stylesheet\" href=\"styles.css\"></head>",
        "<body><main><section class=\"hero-section\"><h1>Urban Gardening</h1></section></main></body>",
        "</html>",
      ].join("\n"),
      "utf8",
    );
    await writeFile(path.join(dir, "styles.css"), ".hero-section { display: grid; }\n", "utf8");
    await writeFile(path.join(dir, "notes.txt"), "homepage design layout styling notes ".repeat(100), "utf8");

    const pack = await buildContextPack("Make the homepage hero layout more premium", {
      root: dir,
      budgetTokens: 2500,
    });

    assert.ok(pack.files.slice(0, 3).some((file) => file.path === "DESIGN.md"));
    assert.match(pack.text, /asymmetric-proof-hero/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildContextPack does not persist the context index by default", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-context-"));
  const indexPath = path.join(dir, ".naicoder", "context-index.json");

  try {
    await writeFile(path.join(dir, "notes.txt"), "hello", "utf8");

    const pack = await buildContextPack("Summarize notes", { root: dir });
    assert.equal(typeof pack.text, "string");
    await assert.rejects(() => access(indexPath, constants.F_OK));

    const wrote = await writeContextIndexFile({ root: dir });
    assert.equal(wrote, indexPath);
    await access(indexPath, constants.F_OK);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
