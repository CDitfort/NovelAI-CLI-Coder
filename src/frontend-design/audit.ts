import type { FrontendDesignPlan, TasteAuditIssue, TasteAuditResult } from "./types.js";

export interface AuditableFile {
  path: string;
  content: string;
}

const PASSING_SCORE = 82;

export function auditStaticSiteFiles(files: readonly AuditableFile[], plan: FrontendDesignPlan): TasteAuditResult {
  const issues: TasteAuditIssue[] = [];
  const htmlFiles = files.filter((file) => file.path.endsWith(".html"));
  const css = files.find((file) => file.path === "styles.css")?.content ?? "";
  const combinedHtml = htmlFiles.map((file) => file.content).join("\n");

  if (htmlFiles.length < plan.pageCount) {
    issues.push({
      code: "page-count",
      severity: "error",
      message: `Expected ${plan.pageCount} HTML pages, found ${htmlFiles.length}.`,
    });
  }

  for (const page of plan.pages) {
    const file = htmlFiles.find((candidate) => candidate.path === page.file);
    if (!file) {
      issues.push({ code: "missing-page", severity: "error", file: page.file, message: `Missing planned page ${page.file}.` });
      continue;
    }

    if (!file.content.includes(`data-archetype="${page.archetype}"`)) {
      issues.push({
        code: "missing-archetype",
        severity: "warning",
        file: page.file,
        message: `Page does not expose planned archetype ${page.archetype}.`,
      });
    }

    if (!file.content.includes("story-panel")) {
      issues.push({
        code: "missing-story-panel",
        severity: "warning",
        file: page.file,
        message: "Page is missing a narrative story panel.",
      });
    }
  }

  const archetypeCount = new Set(plan.pages.map((page) => page.archetype)).size;
  if (archetypeCount < Math.min(4, plan.pages.length)) {
    issues.push({
      code: "repeated-archetypes",
      severity: "warning",
      message: "Design plan repeats too many page archetypes.",
    });
  }

  if (!/--design-variance:/.test(css) || !/--visual-density:/.test(css)) {
    issues.push({
      code: "missing-design-tokens",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet is missing design-plan tokens.",
    });
  }

  if (!/--site-width:/.test(css) || !/--page-gutter:/.test(css) || !/\.page-flow\s*\{/.test(css)) {
    issues.push({
      code: "missing-layout-shell",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet is missing a shared page wrapper width and flow spacing system.",
    });
  }

  if (/margin-top:\s*-\d/i.test(css)) {
    issues.push({
      code: "negative-section-spacing",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet uses negative section spacing, which can break the page rhythm.",
    });
  }

  if (!/@media\s*\(max-width:/i.test(css)) {
    issues.push({
      code: "missing-responsive-css",
      severity: "error",
      file: "styles.css",
      message: "Stylesheet is missing responsive rules.",
    });
  }

  if (!/:focus-visible/.test(css)) {
    issues.push({
      code: "missing-focus-state",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet is missing visible keyboard focus states.",
    });
  }

  if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)/i.test(css)) {
    issues.push({
      code: "missing-reduced-motion",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet is missing reduced-motion handling.",
    });
  }

  if (/Inter,\s*ui-sans-serif/.test(css)) {
    issues.push({
      code: "default-font-tell",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet still uses Inter as the default font stack.",
    });
  }

  if (/\b(?:ModernSite|Acme|Jane Doe|Lorem ipsum|TODO)\b/i.test(combinedHtml)) {
    issues.push({
      code: "placeholder-copy",
      severity: "warning",
      message: "Visible HTML contains placeholder or generic demo copy.",
    });
  }

  if (/design-intent|What is the clearest promise|narrativeQuestion|storyRole/i.test(combinedHtml)) {
    issues.push({
      code: "visible-design-meta",
      severity: "error",
      message: "Generated site appears to print internal design-plan metadata as user-facing content.",
    });
  }

  if (/Use this static site|polished starting point|adapt details to the real project context|real backend integration|What this means on the page/i.test(combinedHtml)) {
    issues.push({
      code: "visible-scaffold-copy",
      severity: "error",
      message: "Generated site includes scaffolding copy that should not be visible to visitors.",
    });
  }

  const repeatedSectionOrders = repeatedValues(plan.pages.map((page) => page.sectionOrder.join(">")));
  if (repeatedSectionOrders.length > 0) {
    issues.push({
      code: "repeated-section-architecture",
      severity: "warning",
      message: "Two or more pages share the same planned section architecture instead of using distinct page structures.",
    });
  }

  if (/\b(?:purple|violet|#7c3aed|#8b5cf6|#a855f7)\b/i.test(css)) {
    issues.push({
      code: "ai-purple-default",
      severity: "warning",
      file: "styles.css",
      message: "Stylesheet appears to rely on the common purple/violet AI default palette.",
    });
  }

  if (countGenericCardClasses(combinedHtml) >= 3) {
    issues.push({
      code: "three-equal-cards",
      severity: "warning",
      message: "HTML appears to lean on three equal card blocks as a primary layout idea.",
    });
  }

  if (/\sstyle="/i.test(combinedHtml)) {
    issues.push({
      code: "inline-styles",
      severity: "warning",
      message: "HTML contains inline styles instead of keeping presentation in the stylesheet.",
    });
  }

  const duplicateH1s = repeatedValues(
    htmlFiles
      .map((file) => file.content.match(/<h1>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, "").trim())
      .filter((value): value is string => Boolean(value)),
  );
  if (duplicateH1s.length > 0) {
    issues.push({
      code: "duplicate-h1",
      severity: "warning",
      message: `Duplicate page headline detected: ${duplicateH1s[0]}.`,
    });
  }

  const score = Math.max(0, 100 - issues.reduce((sum, issue) => sum + (issue.severity === "error" ? 18 : 7), 0));

  return {
    score,
    maxScore: 100,
    passed: score >= PASSING_SCORE && !issues.some((issue) => issue.severity === "error"),
    issues,
  };
}

function countGenericCardClasses(html: string): number {
  const classAttributes = html.match(/class="([^"]+)"/gi) ?? [];
  let count = 0;

  for (const attribute of classAttributes) {
    const classes = attribute
      .replace(/^class="/i, "")
      .replace(/"$/, "")
      .split(/\s+/);
    count += classes.filter((className) => className === "card" || className === "feature-card").length;
  }

  return count;
}

function repeatedValues(values: string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const value of values) {
    const normalized = value.toLowerCase();
    if (seen.has(normalized)) {
      repeated.add(value);
    }
    seen.add(normalized);
  }

  return [...repeated];
}
