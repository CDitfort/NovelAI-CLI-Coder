import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { validateTaskDeliverables } from "../src/deliverable-check.js";

test("validateTaskDeliverables rejects undersized multi-page website output", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "naicoder-deliverables-"));
  try {
    await writeFile(path.join(dir, "index.html"), "<h1>Coffee Health</h1>", "utf8");
    await writeFile(path.join(dir, "styles.css"), "body{font-family:Arial}", "utf8");

    const result = await validateTaskDeliverables(
      "Create a 5 page modern website about coffee health benefits with JavaScript.",
      dir,
    );

    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.includes("at least 5 HTML pages")));
    assert.ok(result.issues.some((issue) => issue.includes("JavaScript")));
    assert.ok(result.issues.some((issue) => issue.includes("too small")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateTaskDeliverables accepts linked static website deliverables", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "naicoder-deliverables-"));
  try {
    await writeFile(path.join(dir, "styles.css"), "body{color:#222;}".repeat(120), "utf8");
    await writeFile(path.join(dir, "main.js"), "console.log('ready');", "utf8");
    const html = (title: string, index: number) =>
      `<!doctype html><html><head><title>${title}</title><link rel="stylesheet" href="styles.css"></head><body><main><h1>${title}</h1>${`<p>Distinct page ${index} guidance with specific coffee health details.</p>`.repeat(80)}</main><script src="main.js"></script></body></html>`;

    await Promise.all(
      ["index.html", "benefits.html", "research.html", "guide.html", "contact.html"].map((file, index) =>
        writeFile(path.join(dir, file), html(file, index + 1), "utf8"),
      ),
    );

    const result = await validateTaskDeliverables(
      "Create a 5 page modern website about coffee health benefits with JavaScript.",
      dir,
    );

    assert.equal(result.ok, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateTaskDeliverables rejects missing linked CSS and JS assets", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "naicoder-deliverables-"));
  try {
    await writeFile(path.join(dir, "styles.css"), "body{color:#222;}".repeat(120), "utf8");
    await writeFile(path.join(dir, "main.js"), "console.log('ready');", "utf8");
    const html =
      "<!doctype html><html><head><title>Broken</title><link rel=\"stylesheet\" href=\"missing.css\"></head><body><main><h1>Broken links</h1>" +
      "<p>Detailed content.</p>".repeat(120) +
      "</main><script src=\"missing.js\"></script></body></html>";

    await Promise.all(
      ["index.html", "benefits.html", "research.html", "guide.html", "contact.html"].map((file) =>
        writeFile(path.join(dir, file), html.replace("Broken links", `Broken links ${file}`), "utf8"),
      ),
    );

    const result = await validateTaskDeliverables(
      "Create a 5 page modern website about coffee health benefits with JavaScript.",
      dir,
    );

    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.includes("missing stylesheet")));
    assert.ok(result.issues.some((issue) => issue.includes("missing JavaScript")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateTaskDeliverables rejects duplicated multi-page HTML content", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "naicoder-deliverables-"));
  try {
    await writeFile(path.join(dir, "styles.css"), "body{color:#222;}".repeat(120), "utf8");
    const html =
      "<!doctype html><html><head><title>Same</title><link rel=\"stylesheet\" href=\"styles.css\"></head><body><main><h1>Same page</h1>" +
      "<p>The same content appears on every page, so this is not a real multi-page site.</p>".repeat(90) +
      "</main></body></html>";

    await Promise.all(
      ["index.html", "benefits.html", "research.html"].map((file) => writeFile(path.join(dir, file), html, "utf8")),
    );

    const result = await validateTaskDeliverables("Create a 3 page modern website about coffee health benefits.", dir);

    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.includes("duplicate the same content")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
