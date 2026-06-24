import assert from "node:assert/strict";
import { test } from "node:test";
import { auditStaticSiteFiles, buildFrontendDesignPlan } from "../src/frontend-design/index.js";
import { buildStaticSiteFiles } from "../src/static-site-scaffold.js";

test("buildFrontendDesignPlan creates a deterministic multi-page design map", () => {
  const plan = buildFrontendDesignPlan({
    topic: "coffee health benefits",
    pageCount: 5,
    style: "sleek modern evidence-led",
    audience: "busy cafe customers",
    visualMode: "image",
    copyMode: "xialong",
  });

  assert.equal(plan.pageCount, 5);
  assert.match(plan.designRead, /5-page static frontend/);
  assert.equal(plan.pages[0].file, "index.html");
  assert.deepEqual(
    plan.pages.map((page) => page.file),
    ["index.html", "benefits.html", "research.html", "guide.html", "contact.html"],
  );
  assert.ok(new Set(plan.pages.map((page) => page.layoutFamily)).size >= 4);
  assert.equal(plan.theme.cssVars["--accent"], "#1f7182");
  assert.match(plan.imageDirectives.join("\n"), /Generated image dimensions must match/);
  assert.match(plan.contentDirectives.join("\n"), /page-level story map/);
});

test("buildFrontendDesignPlan stays topic-neutral for non-coffee topics", () => {
  const serialized = JSON.stringify(
    buildFrontendDesignPlan({
      topic: "urban gardening",
      pageCount: 5,
      style: "modern clean",
      visualMode: "image",
    }),
  ).toLowerCase();

  assert.doesNotMatch(serialized, /coffee/);
  assert.doesNotMatch(serialized, /cafe/);
});

test("auditStaticSiteFiles flags common AI frontend tells", () => {
  const plan = buildFrontendDesignPlan({ topic: "urban gardening", pageCount: 1, style: "modern" });
  const audit = auditStaticSiteFiles(
    [
      {
        path: "index.html",
        content:
          '<!doctype html><html><body><main><h1>ModernSite</h1><section><div class="feature-card" style="color:red"></div><div class="feature-card"></div><div class="feature-card"></div></section></main></body></html>',
      },
      {
        path: "styles.css",
        content: ":root { font-family: Inter, ui-sans-serif; --accent: #7c3aed; } .mesh { color: purple; }",
      },
    ],
    plan,
  );
  const codes = audit.issues.map((issue) => issue.code);

  assert.equal(audit.passed, false);
  assert.ok(codes.includes("placeholder-copy"));
  assert.ok(codes.includes("ai-purple-default"));
  assert.ok(codes.includes("three-equal-cards"));
  assert.ok(codes.includes("inline-styles"));
  assert.ok(codes.includes("missing-responsive-css"));
});

test("auditStaticSiteFiles passes plan-aligned scaffold output", () => {
  const plan = buildFrontendDesignPlan({
    topic: "coffee health benefits",
    pageCount: 5,
    style: "modern sleek",
    visualMode: "css",
  });
  const files = buildStaticSiteFiles({
    topic: "coffee health benefits",
    pageCount: 5,
    style: "modern sleek",
    includeJs: true,
    designPlan: plan,
  });
  const audit = auditStaticSiteFiles(files, plan);

  assert.equal(audit.passed, true, audit.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; "));
  assert.equal(audit.issues.length, 0);
});

