export type DesignAesthetic = "modern" | "editorial" | "clinical" | "minimal" | "brutalist" | "playful";

export type SectionBlock = "metrics" | "brief" | "media" | "layout" | "story" | "detail" | "signature";

export interface DesignDials {
  variance: number;
  motion: number;
  density: number;
}

export interface DesignTheme {
  name: string;
  cssVars: Record<string, string>;
  fontStack: string;
  radius: string;
  buttonShape: "compact" | "soft" | "pill";
}

export interface FrontendDesignRequest {
  topic: string;
  pageCount?: number;
  style?: string;
  audience?: string;
  visualMode?: "css" | "image";
  copyMode?: "auto" | "template" | "xialong";
}

export interface ImageSlotPlan {
  name: "hero" | "feature" | "detail";
  width: number;
  height: number;
  purpose: string;
  promptHint: string;
}

export interface PageDesignPlan {
  file: string;
  nav: string;
  storyRole: string;
  archetype: string;
  layoutFamily: string;
  narrativeQuestion: string;
  sectionOrder: SectionBlock[];
  sectionStrategy: string;
  imageSlots: ImageSlotPlan[];
  contentMoves: string[];
  avoid: string[];
}

export interface FrontendDesignPlan {
  version: 1;
  designRead: string;
  aesthetic: DesignAesthetic;
  dials: DesignDials;
  theme: DesignTheme;
  topic: string;
  audience: string;
  style: string;
  pageCount: number;
  contentDirectives: string[];
  imageDirectives: string[];
  auditChecklist: string[];
  pages: PageDesignPlan[];
}

export interface TasteAuditIssue {
  code: string;
  severity: "warning" | "error";
  message: string;
  file?: string;
}

export interface TasteAuditResult {
  score: number;
  maxScore: number;
  passed: boolean;
  issues: TasteAuditIssue[];
}
