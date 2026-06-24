import {
  DESIGN_PAGE_ORDER,
  buildPageDesignPlan,
  dialsForAesthetic,
  inferDesignAesthetic,
  themeForAesthetic,
} from "./archetypes.js";
import type { FrontendDesignPlan, FrontendDesignRequest, PageDesignPlan } from "./types.js";

export function buildFrontendDesignPlan(request: FrontendDesignRequest): FrontendDesignPlan {
  const topic = normalizeText(request.topic) || "static website";
  const style = normalizeText(request.style) || "modern polished editorial";
  const audience = normalizeText(request.audience) || inferAudience(topic);
  const pageCount = clampPageCount(request.pageCount ?? 5);
  const aesthetic = inferDesignAesthetic(style, topic, audience);
  const dials = dialsForAesthetic(aesthetic);
  const theme = themeForAesthetic(aesthetic);
  const pages = DESIGN_PAGE_ORDER.slice(0, pageCount).map((_, index) =>
    buildPageDesignPlan(index, pageCount, topic, {
      dials,
      style,
      visualMode: request.visualMode,
      copyMode: request.copyMode,
    }),
  );

  return {
    version: 1,
    designRead: `Reading this as: ${pageCount}-page static frontend for ${audience}, with a ${style} language, leaning toward native HTML/CSS and a ${theme.name} visual system.`,
    aesthetic,
    dials,
    theme,
    topic,
    audience,
    style,
    pageCount,
    pages,
    contentDirectives: buildContentDirectives(topic),
    imageDirectives: buildImageDirectives(request.visualMode === "image"),
    auditChecklist: [
      "Every page has a distinct story role and layout family.",
      "Hero copy is short enough to fit the first viewport.",
      "No two adjacent sections use the same visual composition.",
      "The palette uses one locked accent system across the full site.",
      "Images are realistic, topic-specific, correctly sized, and physically plausible.",
      "Buttons, forms, hover states, focus states, and mobile navigation are complete.",
    ],
  };
}

export function designPlanStyleBrief(plan: FrontendDesignPlan): string {
  return [
    plan.style,
    `design read: ${plan.designRead}`,
    `dials variance=${plan.dials.variance} motion=${plan.dials.motion} density=${plan.dials.density}`,
    `theme=${plan.theme.name}`,
    `page story map: ${plan.pages.map((page) => `${page.nav}=${page.archetype}`).join(", ")}`,
    `section architecture: ${plan.pages.map((page) => `${page.nav}=${page.sectionOrder.join(" > ")}`).join("; ")}`,
    `content moves: ${uniqueStrings(plan.pages.flatMap((page) => page.contentMoves)).join("; ")}`,
  ].join("\n");
}

export function designPlanCssVariables(plan: FrontendDesignPlan): string {
  const lines = [
    `  --design-variance: ${plan.dials.variance};`,
    `  --motion-intensity: ${plan.dials.motion};`,
    `  --visual-density: ${plan.dials.density};`,
    `  --radius: ${plan.theme.radius};`,
    `  font-family: ${plan.theme.fontStack};`,
    ...Object.entries(plan.theme.cssVars).map(([key, value]) => `  ${key}: ${value};`),
  ];

  return lines.join("\n");
}

export function pageDesignPlanForFile(plan: FrontendDesignPlan, file: string): PageDesignPlan | undefined {
  return plan.pages.find((page) => page.file === file);
}

function buildContentDirectives(topic: string): string[] {
  const healthCaution = /\bhealth|medical|wellness|diet|nutrition|sleep|coffee\b/i.test(topic)
    ? "Use credible, cautious health language and make limits visible."
    : "Make claims specific, useful, and grounded in the requested topic.";

  return [
    "Create a page-level story map before writing sections.",
    "Each page should present a different idea, not the same sections with renamed headings.",
    "Use layout as storytelling: comparison bands, evidence ledgers, decision paths, pull quotes, annotated media, and practical panels.",
    "Avoid placeholder brands, lorem ipsum, generic marketing promises, and filler statistics.",
    healthCaution,
  ];
}

function buildImageDirectives(wantsImages: boolean): string[] {
  const base = [
    "GLM should generate NovelAI-ready positive and negative prompts for each image slot.",
    "Positive prompts must name real topic objects, surface, viewpoint, composition, lighting, object positions, and contact shadows.",
    "Negative prompts must include text, logos, fake products, packaging, camera gear, impossible physics, warped geometry, and floating objects.",
    "Generated image dimensions must match the displayed website slot.",
  ];

  return wantsImages ? base : ["Use CSS visuals unless the user asks for generated images.", ...base.slice(0, 1)];
}

function inferAudience(topic: string): string {
  if (/\bcoffee|health|sleep|wellness|nutrition|fitness\b/i.test(topic)) {
    return "curious adults who want practical, balanced guidance";
  }

  return `people trying to understand ${topic}`;
}

function clampPageCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 5;
  }

  return Math.min(Math.max(Math.floor(value), 1), DESIGN_PAGE_ORDER.length);
}

function normalizeText(value: string | undefined): string {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}
