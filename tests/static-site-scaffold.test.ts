import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrontendDesignPlan } from "../src/frontend-design/index.js";
import { buildStaticSiteFiles } from "../src/static-site-scaffold.js";

test("buildStaticSiteFiles overlays generated content and escapes generated strings", () => {
  const files = buildStaticSiteFiles({
    topic: "sleep routines",
    pageCount: 1,
    includeJs: false,
    content: {
      brandName: "Sleep Lab <script>",
      tagline: "Better sleep <script>alert(1)</script>",
      pages: [
        {
          file: "index.html",
          nav: "Home",
          eyebrow: "Rest design",
          heading: "Sleep systems that respect real life",
          summary: "A calm, practical plan for better evenings.",
          metrics: [
            { value: "30m", label: "wind-down window" },
            { value: "0", label: "screens in bed" },
          ],
          sections: [
            { kicker: "Light", title: "Dim the room", body: "Lower lighting before bed to cue rest." },
            { kicker: "Time", title: "Keep a rhythm", body: "Use a consistent wake time." },
            { kicker: "Noise", title: "Reduce friction", body: "Prepare the room before you are tired." },
          ],
          callout: "Build the evening before it starts.",
        },
      ],
    },
  });
  const index = files.find((file) => file.path === "index.html")?.content ?? "";

  assert.match(index, /Sleep Lab &lt;script&gt;/);
  assert.match(index, /Sleep systems that respect real life/);
  assert.match(index, /<div class="page-flow">/);
  assert.match(index, /signature-section/);
  assert.match(index, /story-panel/);
  assert.doesNotMatch(index, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(index, /Better sleep <script>/);
});

test("buildStaticSiteFiles keeps non-coffee topics free of coffee-specific copy", () => {
  const combined = buildStaticSiteFiles({
    topic: "urban gardening",
    pageCount: 5,
    includeJs: false,
  })
    .map((file) => file.content)
    .join("\n");

  assert.doesNotMatch(combined, /Coffee Health/);
  assert.doesNotMatch(combined, /coffee health benefits/i);
  assert.doesNotMatch(combined, /cups can fit/i);
  assert.doesNotMatch(combined, /plain brewed coffee/i);
  assert.doesNotMatch(combined, /Health information is educational/i);
  assert.doesNotMatch(combined, /adapt details to the real project context/);
  assert.doesNotMatch(combined, /Use this static site/i);
  assert.doesNotMatch(combined, /real backend integration/i);
});

test("buildStaticSiteFiles applies different CSS variables for style presets", () => {
  const modernCss = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 1,
    style: "modern sleek",
  }).find((file) => file.path === "styles.css")?.content;
  const clinicalCss = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 1,
    style: "clinical clean wellness",
  }).find((file) => file.path === "styles.css")?.content;
  const minimalCss = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 1,
    style: "minimal quiet simple",
  }).find((file) => file.path === "styles.css")?.content;

  assert.ok(modernCss);
  assert.ok(clinicalCss);
  assert.ok(minimalCss);
  assert.notEqual(clinicalCss, minimalCss);
  assert.match(modernCss, /--paper: #f3f6f8/);
  assert.match(modernCss, /--accent: #2563eb/);
  assert.match(clinicalCss, /--paper: #eef5f1/);
  assert.match(minimalCss, /--paper: #f5f5f2/);
});

test("buildStaticSiteFiles renders a supplied hero image asset", () => {
  const index = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 1,
    includeJs: false,
    heroImagePath: "assets/generated/nai-1.png",
  }).find((file) => file.path === "index.html")?.content ?? "";

  assert.match(index, /<figure class="hero-media"/);
  assert.match(index, /<img src="assets\/generated\/nai-1\.png"[^>]+width="896"[^>]+height="1088"/);
  assert.doesNotMatch(index, /cup-graphic/);
});

test("buildStaticSiteFiles maps page image assets into sized hero and media slots", () => {
  const files = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 2,
    includeJs: false,
    includeContactForm: false,
    pageImagePaths: {
      "index.html": ["assets/generated/home-hero.png", "assets/generated/home-feature.png"],
      "benefits.html": ["assets/generated/benefits-hero.png", "assets/generated/benefits-feature.png"],
    },
  });
  const index = files.find((file) => file.path === "index.html")?.content ?? "";
  const benefits = files.find((file) => file.path === "benefits.html")?.content ?? "";

  assert.match(index, /<img src="assets\/generated\/home-hero\.png"[^>]+width="896"[^>]+height="1088"/);
  assert.match(index, /<img src="assets\/generated\/home-feature\.png"[^>]+width="1024"[^>]+height="704"/);
  assert.match(benefits, /<img src="assets\/generated\/benefits-hero\.png"[^>]+width="896"[^>]+height="1088"/);
  assert.match(benefits, /<img src="assets\/generated\/benefits-feature\.png"[^>]+width="1024"[^>]+height="704"/);
});

test("buildStaticSiteFiles gives each page a distinct narrative layout", () => {
  const files = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 5,
    includeJs: false,
  });
  const pageContent = Object.fromEntries(files.filter((file) => file.path.endsWith(".html")).map((file) => [file.path, file.content]));

  assert.match(pageContent["index.html"], /story-home/);
  assert.match(pageContent["benefits.html"], /story-benefits/);
  assert.match(pageContent["research.html"], /story-research/);
  assert.match(pageContent["guide.html"], /story-guide/);
  assert.match(pageContent["contact.html"], /story-contact/);
  assert.ok((pageContent["research.html"].indexOf("story-research") ?? 0) < (pageContent["research.html"].indexOf("evidence-timeline") ?? 0));
  assert.ok((pageContent["guide.html"].indexOf("routine-section") ?? 0) < (pageContent["guide.html"].indexOf("story-guide") ?? 0));

  const css = files.find((file) => file.path === "styles.css")?.content ?? "";
  assert.match(css, /story-panel/);
  assert.match(css, /comparison-grid/);
  assert.match(css, /path-steps/);
});

test("buildStaticSiteFiles applies design plan tokens and page archetype markers", () => {
  const plan = buildFrontendDesignPlan({
    topic: "urban gardening",
    pageCount: 5,
    style: "modern clean",
    audience: "apartment growers",
  });
  const files = buildStaticSiteFiles({
    topic: "urban gardening",
    pageCount: 5,
    style: "modern clean",
    audience: "apartment growers",
    includeJs: false,
    designPlan: plan,
  });
  const index = files.find((file) => file.path === "index.html")?.content ?? "";
  const css = files.find((file) => file.path === "styles.css")?.content ?? "";

  assert.match(index, /data-archetype="asymmetric-proof-hero"/);
  assert.match(index, /signature-section/);
  assert.doesNotMatch(index, /design-intent/);
  assert.doesNotMatch(index, /What is the clearest promise/);
  assert.doesNotMatch(index, /What this means on the page/);
  assert.match(css, /--design-variance:/);
  assert.match(css, /--visual-density:/);
  assert.match(css, /--site-width:/);
  assert.match(css, /--section-gap:/);
  assert.match(css, /\.page-flow/);
  assert.match(css, /width: min\(var\(--site-width\), calc\(100% - \(var\(--page-gutter\) \* 2\)\)\)/);
  assert.doesNotMatch(css, /margin-top:\s*-\d/);
  assert.match(css, /cubic-bezier\(0\.32, 0\.72, 0, 1\)/);
  assert.match(css, /@keyframes riseIn/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /Inter, ui-sans-serif/);
});
