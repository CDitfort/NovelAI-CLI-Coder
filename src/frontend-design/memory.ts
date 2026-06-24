import type { FrontendDesignPlan } from "./types.js";

export interface DesignMemoryFile {
  path: string;
  content: string;
}

export function buildDesignMemoryFiles(plan: FrontendDesignPlan): DesignMemoryFile[] {
  return [
    {
      path: "DESIGN.md",
      content: formatDesignPlanMarkdown(plan),
    },
    {
      path: ".naicoder/design-plan.json",
      content: `${JSON.stringify(plan, null, 2)}\n`,
    },
  ];
}

export function formatDesignPlanMarkdown(plan: FrontendDesignPlan): string {
  return [
    `# Design Plan`,
    "",
    plan.designRead,
    "",
    `Dials: variance ${plan.dials.variance}, motion ${plan.dials.motion}, density ${plan.dials.density}.`,
    `Theme: ${plan.theme.name}. Aesthetic: ${plan.aesthetic}.`,
    "",
    "## Page Story Map",
    ...plan.pages.map(
      (page) =>
        `- ${page.file}: ${page.archetype} (${page.layoutFamily}). Sections: ${page.sectionOrder.join(" -> ")}. ${page.storyRole} Question: ${page.narrativeQuestion}`,
    ),
    "",
    "## Content Directives",
    ...plan.contentDirectives.map((directive) => `- ${directive}`),
    "",
    "## Image Directives",
    ...plan.imageDirectives.map((directive) => `- ${directive}`),
    "",
    "## Audit Checklist",
    ...plan.auditChecklist.map((item) => `- ${item}`),
    "",
  ].join("\n");
}
