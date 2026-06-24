import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import os from "node:os";
import { validateTaskDeliverables } from "../src/deliverable-check.js";
import { ToolRegistry } from "../src/tools.js";

test("ToolRegistry definitions only advertise enabled tools", () => {
  const readOnly = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
  });

  const readOnlyNames = readOnly.definitions().map((definition) => definition.name);
  assert.ok(readOnlyNames.includes("read_file"));
  assert.ok(readOnlyNames.includes("context_search"));
  assert.ok(!readOnlyNames.includes("write_file"));
  assert.ok(!readOnlyNames.includes("run_shell"));
  assert.ok(!readOnlyNames.includes("web_search"));
  assert.ok(!readOnlyNames.includes("generate_content"));
  assert.ok(!readOnlyNames.includes("generate_image"));

  const full = new ToolRegistry({
    root: process.cwd(),
    allowWrites: true,
    allowShell: true,
    allowWeb: true,
  });

  const fullNames = full.definitions().map((definition) => definition.name);
  assert.ok(fullNames.includes("write_file"));
  assert.ok(fullNames.includes("scaffold_static_site"));
  assert.ok(fullNames.includes("run_shell"));
  assert.ok(fullNames.includes("web_search"));
});

test("ToolRegistry advertises generation tools only when configured", () => {
  const contentOnly = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
    contentGeneration: { enabled: true },
  });

  const contentOnlyNames = contentOnly.definitions().map((definition) => definition.name);
  assert.ok(contentOnlyNames.includes("generate_content"));
  assert.ok(!contentOnlyNames.includes("generate_image"));

  const imageOnly = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
    imageGeneration: { enabled: true },
  });

  const imageDefinition = imageOnly.definitions().find((definition) => definition.name === "generate_image");
  assert.ok(imageDefinition);
  assert.deepEqual(imageDefinition.parameters.required, ["prompt"]);
  assert.ok(!imageOnly.definitions().some((definition) => definition.name === "generate_content"));
});

test("generate_content calls the configured contentGenerator callback", async () => {
  const registry = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
    contentGenerator: async (request) => `draft:${request.prompt}:${request.format}`,
  });

  const result = await registry.execute({
    name: "generate_content",
    arguments: { prompt: "Write an intro", format: "markdown" },
  });

  assert.equal(result.ok, true);
  assert.equal(result.content, "draft:Write an intro:markdown");
});

test("generate_content returns a clear disabled error until wired", async () => {
  const registry = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
    contentGeneration: { enabled: true },
  });

  const result = await registry.execute({
    name: "generate_content",
    arguments: { prompt: "Write an intro" },
  });

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /no contentGenerator callback is wired/);
});

test("generate_image requires an output generator when enabled", async () => {
  const registry = new ToolRegistry({
    root: process.cwd(),
    allowWrites: false,
    allowShell: false,
    allowWeb: false,
    imageGeneration: { enabled: true },
  });

  const result = await registry.execute({
    name: "generate_image",
    arguments: { prompt: "A clean product mockup" },
  });

  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /no imageGenerator callback is wired/i);
});

test("write_file blocks root-level writes when allowRootWrites is false", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
    });

    const result = await registry.execute({
      name: "write_file",
      arguments: { path: "README.md", content: "overwrite" },
    });

    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /Root-level writes are disabled/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site creates a complete linked multi-page frontend", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 5,
        style: "modern and sleek",
        includeJs: true,
        includeContactForm: true,
      },
    });

    assert.equal(result.ok, true);
    assert.match(result.content, /Scaffolded static site files/);
    assert.match(result.content, /Design source: built-in taste engine/);
    assert.match(result.content, /Taste audit: \d+\/100 pass/);
    assert.match(result.content, /index\.html/);
    assert.match(result.content, /styles\.css/);
    assert.match(result.content, /main\.js/);
    assert.match(result.content, /DESIGN\.md/);

    const index = await readFile(join(tmpDir, "index.html"), "utf8");
    assert.match(index, /<link rel="stylesheet" href="styles\.css">/);
    assert.match(index, /<script src="main\.js"><\/script>/);
    assert.match(index, /data-archetype="asymmetric-proof-hero"/);
    const designMemory = await readFile(join(tmpDir, "DESIGN.md"), "utf8");
    assert.match(designMemory, /Page Story Map/);
    assert.match(designMemory, /asymmetric-proof-hero/);
    const designJson = await readFile(join(tmpDir, ".naicoder", "design-plan.json"), "utf8");
    assert.match(designJson, /"designRead"/);

    const validation = await validateTaskDeliverables(
      "Build a 5 page modern front end website about coffee health benefits with JavaScript.",
      tmpDir,
    );
    assert.equal(validation.ok, true, validation.issues.join("; "));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site uses Xialong content internally when requested", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  let calls = 0;
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      contentGenerator: async (request) => {
        calls += 1;
        assert.match(request.prompt, /coffee health benefits/);
        assert.equal(request.format, "Strict JSON object with no markdown fences");
        return generatedStaticSiteJson();
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 5,
        style: "premium editorial",
        audience: "busy cafe customers",
        copyMode: "xialong",
      },
    });

    assert.equal(result.ok, true);
    assert.equal(calls, 1);
    assert.match(result.content, /Content source: xialong/);
    assert.doesNotMatch(result.content, /Generated home body alpha/);

    const index = await readFile(join(tmpDir, "index.html"), "utf8");
    assert.match(index, /Generated coffee home heading/);
    assert.match(index, /Generated home body alpha/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site template mode skips Xialong content generation", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  let calls = 0;
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      contentGenerator: async () => {
        calls += 1;
        return generatedStaticSiteJson();
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 5,
        copyMode: "template",
      },
    });

    assert.equal(result.ok, true);
    assert.equal(calls, 0);
    assert.match(result.content, /Content source: template/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site reports Xialong parse diagnostics when content falls back", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      contentGenerator: async () => "Here is prose instead of the requested JSON.",
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 5,
        copyMode: "xialong",
      },
    });

    assert.equal(result.ok, true);
    assert.match(result.content, /Content source: xialong\+fallback/);
    assert.match(result.content, /Diagnostics: jsonParsed=false/);
    assert.match(result.content, /rawPages=0/);
    assert.match(result.content, /raw preview: Here is prose/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site can generate and embed a NovelAI hero image", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  const requests: Array<{ prompt: string; negativePrompt?: string; width?: number; height?: number; nSamples?: number; prefix?: string }> = [];
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      imageGenerator: async (request) => {
        requests.push(request);
        assert.match(request.prompt, /premium coffee hero/);
        return `Generated NovelAI image asset(s):\n- ${join(tmpDir, "assets", "generated", `${request.prefix ?? "nai"}-image_0.png`)}`;
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 1,
        visualMode: "image",
        imagePrompt: "premium coffee hero photography with camera lens and natural morning light",
      },
    });

    assert.equal(result.ok, true);
    assert.equal(requests.length, 3);
    assert.deepEqual(
      requests.map((request) => [request.width, request.height, request.nSamples]),
      [
        [896, 1088, 1],
        [1024, 704, 1],
        [1024, 704, 1],
      ],
    );
    assert.match(requests[0].prompt, /generated size 896x1088/);
    assert.match(requests[0].prompt, /real common objects appropriate to coffee health benefits/);
    assert.match(requests[0].prompt, /visible contact shadows/);
    assert.doesNotMatch(requests[0].prompt, /no product packaging/);
    assert.match(requests[0].prompt, /natural medium-depth perspective/);
    assert.match(requests[0].prompt, /accurate object geometry/);
    assert.doesNotMatch(requests[0].prompt, /camera|lens|tripod|photography|photographic/i);
    assert.match(requests[1].prompt, /wide 16:11/);
    assert.match(requests[0].negativePrompt ?? "", /anime/);
    assert.match(requests[0].negativePrompt ?? "", /invented product/);
    assert.match(requests[0].negativePrompt ?? "", /product packaging/);
    assert.match(requests[0].negativePrompt ?? "", /impossible physics/);
    assert.match(requests[0].negativePrompt ?? "", /3d render/);
    assert.match(requests[0].negativePrompt ?? "", /camera lens/);
    assert.match(result.content, /Visual source: novelai-image/);
    assert.match(result.content, /visual asset assets\/generated\/01-home-hero-image_0\.png/);

    const index = await readFile(join(tmpDir, "index.html"), "utf8");
    assert.match(index, /<figure class="hero-media"/);
    assert.match(index, /<img src="assets\/generated\/01-home-hero-image_0\.png"[^>]+width="896"[^>]+height="1088"/);
    assert.match(index, /media-strip/);
    assert.match(index, /<img src="assets\/generated\/01-home-feature-image_0\.png"[^>]+width="1024"[^>]+height="704"/);
    assert.match(index, /<img src="assets\/generated\/01-home-detail-image_0\.png"[^>]+width="1024"[^>]+height="704"/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site uses GLM image prompt plans for non-coffee topics", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  const requests: Array<{ prompt: string; negativePrompt?: string; prefix?: string }> = [];
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      imagePromptGenerator: async (request) => ({
        prompts: request.pages.flatMap((page) =>
          request.slots.map((slot) => ({
            file: page.file,
            slot: slot.name,
            positivePrompt:
              slot.name === "hero"
                ? `photorealistic urban gardening ${page.nav} scene, terracotta planters, soil scoop, seedlings, balcony rail, morning light`
                : `photorealistic urban gardening ${page.nav} detail, seed packets turned away, gardening gloves, soil texture, contact shadows`,
            negativePrompt:
              "coffee cup, roasted coffee beans, cafe table, fake product packaging, readable labels, floating tools, impossible shadows",
          })),
        ),
      }),
      imageGenerator: async (request) => {
        requests.push(request);
        return `Generated NovelAI image asset(s):\n- ${join(tmpDir, "assets", "generated", `${request.prefix ?? "nai"}.png`)}`;
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "urban gardening",
        pageCount: 1,
        visualMode: "image",
        imagesPerPage: 2,
      },
    });

    assert.equal(result.ok, true);
    assert.equal(requests.length, 2);
    assert.match(requests[0].prompt, /urban gardening Home scene/);
    assert.match(requests[0].prompt, /terracotta planters/);
    assert.doesNotMatch(requests[0].prompt, /roasted coffee beans/);
    assert.match(requests[0].negativePrompt ?? "", /coffee cup/);
    assert.match(requests[0].negativePrompt ?? "", /fake product packaging/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site uses page-specific image prompts and image count", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  const prompts: string[] = [];
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
      contentGenerator: async () => generatedStaticSiteJson(),
      imageGenerator: async (request) => {
        prompts.push(request.prompt);
        return `Generated NovelAI image asset(s):\n- ${join(tmpDir, "assets", "generated", `${request.prefix ?? "nai"}.png`)}`;
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 2,
        copyMode: "xialong",
        visualMode: "image",
        imagesPerPage: 2,
        includeContactForm: false,
      },
    });

    assert.equal(result.ok, true);
    assert.equal(prompts.length, 4);
    assert.match(prompts[0], /home wellness desk/);
    assert.match(prompts[1], /home coffee beans detail/);
    assert.match(prompts[2], /benefits energy flat lay/);
    assert.match(prompts[3], /benefits antioxidant detail/);
    assert.equal(prompts.some((prompt) => /photography|photographic|camera|lens|tripod/i.test(prompt)), false);

    const index = await readFile(join(tmpDir, "index.html"), "utf8");
    const benefits = await readFile(join(tmpDir, "benefits.html"), "utf8");
    assert.match(index, /assets\/generated\/01-home-hero\.png/);
    assert.match(index, /assets\/generated\/01-home-feature\.png/);
    assert.match(benefits, /assets\/generated\/02-benefits-hero\.png/);
    assert.match(benefits, /assets\/generated\/02-benefits-feature\.png/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site falls back to CSS visuals when image generation is unavailable", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health benefits",
        pageCount: 1,
        visualMode: "image",
      },
    });

    assert.equal(result.ok, true);
    assert.match(result.content, /Visual source: css/);
    assert.match(result.content, /image generation is not enabled/i);

    const index = await readFile(join(tmpDir, "index.html"), "utf8");
    assert.match(index, /<div class="hero-visual"/);
    assert.doesNotMatch(index, /<figure class="hero-media"/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scaffold_static_site writes into a topic subfolder when root writes are blocked", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  let imageOutputDir: string | undefined;
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: false,
      imageGenerator: async (request) => {
        imageOutputDir = request.outputDir;
        return `Generated NovelAI image asset(s):\n- ${join(request.outputDir ?? tmpDir, "nai-1.png")}`;
      },
    });

    const result = await registry.execute({
      name: "scaffold_static_site",
      arguments: {
        topic: "coffee health",
        pageCount: 1,
        visualMode: "image",
        imagePrompt: "premium coffee hero image",
      },
    });

    assert.equal(result.ok, true);
    assert.match(result.content, /Output folder: coffee-health/);
    assert.match(result.content, /coffee-health\/index\.html/);
    assert.match(imageOutputDir ?? "", /coffee-health[\\/]assets[\\/]generated$/);

    const index = await readFile(join(tmpDir, "coffee-health", "index.html"), "utf8");
    assert.match(index, /<img src="assets\/generated\/nai-1\.png"/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("write_file permits root-level writes when allowRootWrites is true", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "write_file",
      arguments: { path: "README.md", content: "# Welcome" },
    });

    assert.equal(result.ok, true);
    const saved = await readFile(join(tmpDir, "README.md"), "utf8");
    assert.equal(saved, "# Welcome");
    assert.match(result.content, /Created README.md/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

function generatedStaticSiteJson(): string {
  const pages = [
    ["index.html", "Home", "Generated coffee home heading"],
    ["benefits.html", "Benefits", "Generated coffee benefits heading"],
    ["research.html", "Research", "Generated coffee research heading"],
    ["guide.html", "Guide", "Generated coffee guide heading"],
    ["contact.html", "Contact", "Generated coffee contact heading"],
  ].map(([file, nav, heading], index) => ({
    file,
    nav,
    eyebrow: `Generated eyebrow ${index + 1}`,
    heading,
    summary: `Generated summary ${index + 1} for a stronger coffee site.`,
    metrics: [
      { value: `${index + 1}A`, label: `generated metric ${index + 1} alpha` },
      { value: `${index + 1}B`, label: `generated metric ${index + 1} beta` },
      { value: `${index + 1}C`, label: `generated metric ${index + 1} gamma` },
    ],
    sections: [
      {
        kicker: "Alpha",
        title: `Generated section ${index + 1} alpha`,
        body: index === 0 ? "Generated home body alpha" : `Generated body ${index + 1} alpha`,
      },
      { kicker: "Beta", title: `Generated section ${index + 1} beta`, body: `Generated body ${index + 1} beta` },
      { kicker: "Gamma", title: `Generated section ${index + 1} gamma`, body: `Generated body ${index + 1} gamma` },
    ],
    callout: `Generated callout ${index + 1}`,
    imagePrompts:
      index === 0
        ? ["home wellness desk, premium coffee cup, editorial photography", "home coffee beans detail, clean daylight, commercial website asset"]
        : [
            `${nav.toLowerCase()} energy flat lay, coffee and wellness notes, premium editorial photography`,
            `${nav.toLowerCase()} antioxidant detail, roasted coffee beans and clean chart, commercial website asset`,
          ],
  }));

  return JSON.stringify({
    brandName: "Generated Coffee Health",
    tagline: "Generated balanced coffee guidance.",
    pages,
  });
}

test("write_file normalizes duplicate active project path prefixes", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  const projectRoot = join(tmpDir, "coffee-website-test");
  try {
    await mkdir(projectRoot);
    const registry = new ToolRegistry({
      root: projectRoot,
      allowWrites: true,
      allowShell: false,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "write_file",
      arguments: { path: "coffee-website-test/index.html", content: "<h1>Coffee</h1>" },
    });

    assert.equal(result.ok, true);
    assert.equal(await readFile(join(projectRoot, "index.html"), "utf8"), "<h1>Coffee</h1>");
    await assert.rejects(stat(join(projectRoot, "coffee-website-test", "index.html")));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("run_shell skips duplicate active project mkdir", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  const projectRoot = join(tmpDir, "coffee-website-test");
  try {
    await mkdir(projectRoot);
    const registry = new ToolRegistry({
      root: projectRoot,
      allowWrites: true,
      allowShell: true,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "run_shell",
      arguments: { command: "mkdir coffee-website-test" },
    });

    assert.equal(result.ok, true);
    assert.match(result.content, /skipped duplicate directory creation/);
    await assert.rejects(stat(join(projectRoot, "coffee-website-test")));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("run_shell accepts common bash-style listing commands on Windows shells", async () => {
  const tmpDir = await mkdtemp(join(os.tmpdir(), "naicoder-tools-"));
  try {
    const registry = new ToolRegistry({
      root: tmpDir,
      allowWrites: true,
      allowShell: true,
      allowWeb: false,
      allowRootWrites: true,
    });

    const result = await registry.execute({
      name: "run_shell",
      arguments: { command: "ls -la" },
    });

    assert.equal(result.ok, true, result.error);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
