import type { DesignAesthetic, DesignDials, DesignTheme, ImageSlotPlan, PageDesignPlan, SectionBlock } from "./types.js";

export const DESIGN_PAGE_ORDER: Array<{ file: string; nav: string }> = [
  { file: "index.html", nav: "Home" },
  { file: "benefits.html", nav: "Benefits" },
  { file: "research.html", nav: "Research" },
  { file: "guide.html", nav: "Guide" },
  { file: "contact.html", nav: "Contact" },
];

interface ArchetypeTemplate {
  storyRole: string;
  archetype: string;
  layoutFamily: string;
  narrativeQuestion: string;
  sectionOrder: SectionBlock[];
  contentMoves: string[];
}

interface PageDesignOptions {
  dials?: DesignDials;
  style?: string;
  visualMode?: "css" | "image";
  copyMode?: "auto" | "template" | "xialong";
}

const ARCHETYPES: ArchetypeTemplate[] = [
  {
    storyRole: "Orient visitors with a strong point of view and one tangible reason to continue.",
    archetype: "asymmetric-proof-hero",
    layoutFamily: "asymmetric editorial opening",
    narrativeQuestion: "What is the clearest promise this site can make in the first viewport?",
    sectionOrder: ["metrics", "signature", "story", "media", "layout", "brief", "detail"],
    contentMoves: ["lead with the main tension", "show proof before detail", "make the next click obvious"],
  },
  {
    storyRole: "Make benefits concrete by comparing useful outcomes, limits, and wrong-fit cases.",
    archetype: "tradeoff-matrix",
    layoutFamily: "comparison and contrast grid",
    narrativeQuestion: "Which benefits matter, and where do they stop being useful?",
    sectionOrder: ["layout", "signature", "story", "media", "detail", "metrics", "brief"],
    contentMoves: ["separate primary and secondary benefits", "make caveats visible", "avoid miracle claims"],
  },
  {
    storyRole: "Turn evidence into a readable ledger instead of a wall of claims.",
    archetype: "evidence-ledger",
    layoutFamily: "dark evidence panel with stacked notes",
    narrativeQuestion: "What should the visitor trust, question, and apply?",
    sectionOrder: ["story", "layout", "detail", "signature", "media", "metrics", "brief"],
    contentMoves: ["rank signals by confidence", "translate findings into action", "show uncertainty without hedging everything"],
  },
  {
    storyRole: "Convert the topic into a practical decision path that feels usable immediately.",
    archetype: "decision-path",
    layoutFamily: "horizontal process path",
    narrativeQuestion: "What sequence helps a visitor act without rereading the whole site?",
    sectionOrder: ["layout", "story", "signature", "brief", "media", "detail", "metrics"],
    contentMoves: ["start with a constraint", "show the next step", "make the routine repeatable"],
  },
  {
    storyRole: "Make the next conversation specific and low friction.",
    archetype: "consultation-studio",
    layoutFamily: "split contact studio",
    narrativeQuestion: "What kind of request should the visitor feel ready to send?",
    sectionOrder: ["layout", "story", "brief", "detail", "signature", "metrics", "media"],
    contentMoves: ["name likely inquiry types", "show response context", "keep the form simple"],
  },
];

const IMAGE_SLOTS: ImageSlotPlan[] = [
  {
    name: "hero",
    width: 896,
    height: 1088,
    purpose: "First-viewport editorial asset that anchors the page concept.",
    promptHint: "portrait 14:17 crop, full object geometry, no readable text, clean negative space for web composition",
  },
  {
    name: "feature",
    width: 1024,
    height: 704,
    purpose: "Supporting section image that adds real-world texture.",
    promptHint: "wide 16:11 crop, realistic surface, stable object placement, no labels or product packaging",
  },
  {
    name: "detail",
    width: 1024,
    height: 704,
    purpose: "Close detail image for depth and rhythm on longer pages.",
    promptHint: "close detail crop, natural imperfections, visible contact shadows, grounded object edges",
  },
];

export function inferDesignAesthetic(style: string, topic: string, audience: string): DesignAesthetic {
  const styleSignal = style.toLowerCase();
  if (/\bbrutalist|industrial|raw|terminal|military|blueprint\b/.test(styleSignal)) {
    return "brutalist";
  }
  if (/\bplayful|bold|wild|experimental|awwwards|kinetic|dribbble\b/.test(styleSignal)) {
    return "playful";
  }
  if (/\bclinical|medical|health|wellness|evidence|research\b/.test(styleSignal)) {
    return "clinical";
  }
  if (/\beditorial|magazine|premium|luxury|studio|brand\b/.test(styleSignal)) {
    return "editorial";
  }
  if (/\bminimal|quiet|simple|linear|clean\b/.test(styleSignal)) {
    return "minimal";
  }
  if (/\bmodern|sleek|contemporary\b/.test(styleSignal)) {
    return "modern";
  }

  const signal = `${topic} ${audience}`.toLowerCase();
  if (/\bhealth|medical|wellness|evidence|research\b/.test(signal)) {
    return "clinical";
  }

  return "modern";
}

export function dialsForAesthetic(aesthetic: DesignAesthetic): DesignDials {
  switch (aesthetic) {
    case "editorial":
      return { variance: 8, motion: 5, density: 3 };
    case "clinical":
      return { variance: 5, motion: 3, density: 4 };
    case "minimal":
      return { variance: 5, motion: 3, density: 3 };
    case "brutalist":
      return { variance: 9, motion: 5, density: 5 };
    case "playful":
      return { variance: 9, motion: 8, density: 4 };
    case "modern":
    default:
      return { variance: 7, motion: 6, density: 4 };
  }
}

export function themeForAesthetic(aesthetic: DesignAesthetic): DesignTheme {
  switch (aesthetic) {
    case "editorial":
      return {
        name: "chrome editorial",
        fontStack: '"Aptos Display", "Segoe UI", system-ui, sans-serif',
        radius: "10px",
        buttonShape: "soft",
        cssVars: {
          "--paper": "#eef1f5",
          "--surface": "#ffffff",
          "--surface-strong": "#dfe6ee",
          "--primary": "#10141d",
          "--accent": "#1f5eff",
          "--accent-2": "#50685c",
          "--accent-3": "#d24735",
          "--shadow": "0 34px 92px rgba(16, 20, 29, 0.18)",
        },
      };
    case "clinical":
      return {
        name: "evidence clinical",
        fontStack: '"Aptos", "Segoe UI", system-ui, sans-serif',
        radius: "8px",
        buttonShape: "compact",
        cssVars: {
          "--paper": "#eef5f1",
          "--surface": "#fbfffd",
          "--surface-strong": "#d9ebe4",
          "--primary": "#16352f",
          "--accent": "#1f7182",
          "--accent-2": "#52786a",
          "--accent-3": "#3f8fb0",
          "--shadow": "0 28px 80px rgba(22, 55, 49, 0.13)",
        },
      };
    case "minimal":
      return {
        name: "quiet monochrome",
        fontStack: '"Aptos", "Segoe UI", system-ui, sans-serif',
        radius: "6px",
        buttonShape: "compact",
        cssVars: {
          "--paper": "#f5f5f2",
          "--surface": "#ffffff",
          "--surface-strong": "#e8ebe5",
          "--primary": "#252b28",
          "--accent": "#526b72",
          "--accent-2": "#6c776d",
          "--accent-3": "#777064",
          "--shadow": "0 22px 60px rgba(37, 43, 40, 0.1)",
        },
      };
    case "brutalist":
      return {
        name: "industrial print",
        fontStack: '"Aptos Mono", "Cascadia Mono", ui-monospace, monospace',
        radius: "0px",
        buttonShape: "compact",
        cssVars: {
          "--paper": "#f2f2ee",
          "--surface": "#ffffff",
          "--surface-strong": "#d8d9d2",
          "--primary": "#111111",
          "--accent": "#f05a28",
          "--accent-2": "#273b4a",
          "--accent-3": "#6d6a5e",
          "--shadow": "8px 8px 0 rgba(17, 17, 17, 0.16)",
        },
      };
    case "playful":
      return {
        name: "expressive studio",
        fontStack: '"Aptos Display", "Arial Rounded MT Bold", "Segoe UI", system-ui, sans-serif',
        radius: "14px",
        buttonShape: "pill",
        cssVars: {
          "--paper": "#f1f7fb",
          "--surface": "#ffffff",
          "--surface-strong": "#dcecf5",
          "--primary": "#142033",
          "--accent": "#ff4f7b",
          "--accent-2": "#007a86",
          "--accent-3": "#f59f00",
          "--shadow": "0 34px 92px rgba(20, 32, 51, 0.16)",
        },
      };
    case "modern":
    default:
      return {
        name: "cobalt studio",
        fontStack: '"Aptos Display", "Segoe UI", system-ui, sans-serif',
        radius: "8px",
        buttonShape: "soft",
        cssVars: {
          "--paper": "#f3f6f8",
          "--surface": "#ffffff",
          "--surface-strong": "#e1e8ef",
          "--primary": "#111827",
          "--accent": "#2563eb",
          "--accent-2": "#0f8b78",
          "--accent-3": "#e0533d",
          "--shadow": "0 32px 90px rgba(17, 24, 39, 0.16)",
        },
      };
  }
}

export function buildPageDesignPlan(index: number, pageCount: number, topic: string, options: PageDesignOptions = {}): PageDesignPlan {
  const page = DESIGN_PAGE_ORDER[index] ?? DESIGN_PAGE_ORDER[DESIGN_PAGE_ORDER.length - 1];
  const template = ARCHETYPES[index] ?? ARCHETYPES[ARCHETYPES.length - 1];
  const sectionOrder = designSectionOrder(template, index, pageCount, topic, options);
  const imageSlots = imageSlotsForSectionOrder(sectionOrder, options.visualMode === "image");

  return {
    file: page.file,
    nav: page.nav,
    storyRole: template.storyRole,
    archetype: template.archetype,
    layoutFamily: template.layoutFamily,
    narrativeQuestion: template.narrativeQuestion.replace("this site", topic),
    sectionOrder,
    sectionStrategy: sectionStrategy(sectionOrder, options),
    imageSlots,
    contentMoves: template.contentMoves,
    avoid: [
      "generic three equal cards as the main page idea",
      "decorative visuals that do not explain the topic",
      "fake products, labels, logos, or impossible image physics",
    ],
  };
}

function designSectionOrder(
  template: ArchetypeTemplate,
  index: number,
  pageCount: number,
  topic: string,
  options: PageDesignOptions,
): SectionBlock[] {
  const dials = options.dials ?? dialsForAesthetic(inferDesignAesthetic(options.style ?? "", topic, ""));
  const context = {
    dials,
    index,
    pageCount,
    topic,
    style: options.style ?? "",
    visualMode: options.visualMode ?? "css",
    copyMode: options.copyMode ?? "auto",
    archetype: template.archetype,
  };

  const selected = template.sectionOrder.filter((section) => shouldUseSection(section, context));
  return ensureCoreSections(selected, template.sectionOrder);
}

function shouldUseSection(
  section: SectionBlock,
  context: {
    dials: DesignDials;
    index: number;
    pageCount: number;
    topic: string;
    style: string;
    visualMode: "css" | "image";
    copyMode: "auto" | "template" | "xialong";
    archetype: string;
  },
): boolean {
  if (section === "story" || section === "layout") {
    return true;
  }

  const evidenceTopic = /\bhealth|medical|wellness|nutrition|research|science|evidence|finance|legal\b/i.test(context.topic);
  const imageLed = context.visualMode === "image";
  const richCopy = context.copyMode === "xialong";
  const expressiveStyle = /\bpremium|editorial|story|rich|complex|immersive|visual|sleek|agency|awwwards\b/i.test(context.style);
  const focusedStyle = /\bminimal|simple|plain|lean|small|quick\b/i.test(context.style);

  switch (section) {
    case "signature":
      return context.index === 0 || context.dials.variance >= 6 || expressiveStyle || imageLed;
    case "media":
      return imageLed;
    case "detail":
      return richCopy || evidenceTopic || context.dials.density >= 4;
    case "metrics":
      return context.index === 0 || evidenceTopic || context.archetype.includes("tradeoff") || context.archetype.includes("evidence");
    case "brief":
      return !focusedStyle && (context.index !== 0 || context.dials.density <= 3 || context.archetype.includes("consultation"));
    default:
      return true;
  }
}

function ensureCoreSections(selected: SectionBlock[], priority: SectionBlock[]): SectionBlock[] {
  const sections = new Set(selected);
  sections.add("story");
  sections.add("layout");
  return priority.filter((section) => sections.has(section));
}

function imageSlotsForSectionOrder(sectionOrder: SectionBlock[], wantsImages: boolean): ImageSlotPlan[] {
  if (!wantsImages) {
    return [];
  }

  const needed = new Set<ImageSlotPlan["name"]>(["hero"]);
  if (sectionOrder.includes("media") || sectionOrder.includes("signature")) {
    needed.add("feature");
  }
  if (sectionOrder.includes("detail")) {
    needed.add("detail");
  }

  return IMAGE_SLOTS.filter((slot) => needed.has(slot.name));
}

function sectionStrategy(sectionOrder: SectionBlock[], options: PageDesignOptions): string {
  const visual = sectionOrder.includes("media") ? "image-led" : "copy-led";
  const depth = sectionOrder.includes("detail") ? "deep supporting detail" : "focused supporting detail";
  const signature = sectionOrder.includes("signature") ? "with a signature composition" : "with a restrained composition";
  const copy = options.copyMode === "xialong" ? "Xialong copy depth" : "available copy depth";
  return `${visual}, ${signature}, ${depth}, adapted to ${copy}`;
}
