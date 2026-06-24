import type { StaticSiteContent, StaticSiteContentMetric, StaticSiteContentPage, StaticSiteContentSection } from "./static-site-content.js";
import {
  buildFrontendDesignPlan,
  designPlanCssVariables,
  pageDesignPlanForFile,
  type FrontendDesignPlan,
  type PageDesignPlan,
  type SectionBlock,
} from "./frontend-design/index.js";

export interface StaticSiteScaffoldRequest {
  topic: string;
  pageCount?: number;
  style?: string;
  audience?: string;
  includeJs?: boolean;
  includeContactForm?: boolean;
  content?: StaticSiteContent;
  heroImagePath?: string;
  pageImagePaths?: Record<string, string[]>;
  designPlan?: FrontendDesignPlan;
}

export interface StaticSiteFile {
  path: string;
  content: string;
}

type LayoutName = "home" | "benefits" | "research" | "guide" | "contact";

interface SitePage extends StaticSiteContentPage {
  layout: LayoutName;
}

const PAGE_ORDER: Array<{ file: string; layout: LayoutName; nav: string }> = [
  { file: "index.html", layout: "home", nav: "Home" },
  { file: "benefits.html", layout: "benefits", nav: "Benefits" },
  { file: "research.html", layout: "research", nav: "Research" },
  { file: "guide.html", layout: "guide", nav: "Guide" },
  { file: "contact.html", layout: "contact", nav: "Contact" },
];

const HERO_IMAGE_WIDTH = 896;
const HERO_IMAGE_HEIGHT = 1088;
const SUPPORTING_IMAGE_WIDTH = 1024;
const SUPPORTING_IMAGE_HEIGHT = 704;

export function buildStaticSiteFiles(request: StaticSiteScaffoldRequest): StaticSiteFile[] {
  const topic = normalizeTopic(request.topic);
  const pageCount = clampPageCount(request.pageCount ?? 5);
  const includeJs = request.includeJs ?? true;
  const includeContactForm = request.includeContactForm ?? true;
  const style = request.style?.trim() || "premium editorial wellness";
  const designPlan = request.designPlan ?? buildFrontendDesignPlan({
    topic,
    pageCount,
    style,
    audience: request.audience,
    visualMode: request.pageImagePaths || request.heroImagePath ? "image" : "css",
  });
  const brandName = request.content?.brandName || buildBrandName(topic);
  const tagline = request.content?.tagline || defaultTagline(topic);
  const pages = mergePages(topic, pageCount, includeContactForm, request.content);
  const css = buildCss(style, designPlan);

  return [
    ...pages.map((page, index) => ({
      path: page.file,
      content: buildHtml(page, pages, index, {
        topic,
        brandName,
        tagline,
        includeJs,
        heroImagePath: request.heroImagePath,
        pageImagePaths: request.pageImagePaths,
        designPlan,
      }),
    })),
    { path: "styles.css", content: css },
    ...(includeJs ? [{ path: "main.js", content: buildJs() }] : []),
  ];
}

function mergePages(topic: string, pageCount: number, includeContactForm: boolean, content: StaticSiteContent | undefined): SitePage[] {
  const fallback = buildFallbackPages(topic, pageCount, includeContactForm);
  const generated = new Map((content?.pages ?? []).map((page) => [page.file, page]));

  return fallback.map((page) => {
    const generatedPage = generated.get(page.file);
    if (!generatedPage) {
      return page;
    }

    return {
      ...page,
      ...generatedPage,
      nav: generatedPage.nav || page.nav,
      sections: generatedPage.sections.length >= 3 ? generatedPage.sections : page.sections,
      metrics: generatedPage.metrics && generatedPage.metrics.length >= 2 ? generatedPage.metrics : page.metrics,
      callout: generatedPage.callout || page.callout,
      layout: page.layout,
    };
  });
}

function buildFallbackPages(topic: string, pageCount: number, includeContactForm: boolean): SitePage[] {
  if (!isCoffeeTopic(topic)) {
    return buildGenericFallbackPages(topic, pageCount, includeContactForm);
  }

  const pages: SitePage[] = [
    {
      ...pageBase("index.html", "Home", "home"),
      eyebrow: "Evidence-led coffee culture",
      heading: `Coffee health benefits, without the wellness noise`,
      summary:
        "A polished guide for people who want the upside of coffee with practical boundaries around sleep, energy, and long-term health.",
      metrics: [
        { value: "2-3", label: "cups can fit many balanced routines" },
        { value: "0g", label: "sugar in plain brewed coffee" },
        { value: "100+", label: "bioactive compounds are studied in coffee" },
      ],
      sections: [
        {
          kicker: "Focus",
          title: "Useful energy, not just stimulation",
          body:
            "Coffee can support alertness and concentration when it is timed well and paired with the basics: sleep, food, and hydration.",
        },
        {
          kicker: "Ritual",
          title: "A daily habit with design constraints",
          body:
            "The best routine considers preparation, serving size, caffeine timing, and how your body responds across the whole day.",
        },
        {
          kicker: "Balance",
          title: "Health claims need context",
          body:
            "Population studies are encouraging, but individual tolerance, pregnancy, medication, and anxiety can change the right advice.",
        },
        {
          kicker: "Timing",
          title: "The cutoff matters more than the cup count",
          body:
            "A routine that protects sleep usually beats a routine that chases more stimulation late in the day.",
        },
        {
          kicker: "Serving",
          title: "Small defaults keep the habit useful",
          body:
            "Plain coffee, water nearby, and a consistent serving size make the daily ritual easier to understand and adjust.",
        },
      ],
      callout: "Start with timing. A consistent caffeine cutoff often improves the whole routine.",
    },
    {
      ...pageBase("benefits.html", "Benefits", "benefits"),
      eyebrow: "Health signals",
      heading: "Benefits that are worth understanding",
      summary:
        "Coffee's strongest case is not a miracle claim. It is a collection of useful effects that can support a healthy lifestyle.",
      metrics: [
        { value: "Fast", label: "alertness support within a normal morning routine" },
        { value: "Low", label: "calorie habit when served without heavy sugar" },
        { value: "Plant", label: "polyphenols and other compounds in every cup" },
      ],
      sections: [
        {
          kicker: "Brain",
          title: "Sharper mornings",
          body:
            "Moderate caffeine intake may improve alertness, reaction time, and perceived effort, especially when sleep quality is already protected.",
        },
        {
          kicker: "Body",
          title: "Performance support",
          body:
            "Coffee before movement can make exercise feel more approachable and may support endurance for many regular drinkers.",
        },
        {
          kicker: "Metabolic",
          title: "A better default than sugar drinks",
          body:
            "Plain coffee gives flavor and ritual without the sugar load that often turns a beverage habit into a hidden dessert.",
        },
        {
          kicker: "Antioxidants",
          title: "Coffee brings plant compounds to the table",
          body:
            "Polyphenols and other compounds are part of coffee's appeal, especially when the drink stays simple and unsweetened.",
        },
        {
          kicker: "Caveat",
          title: "Benefits depend on the whole pattern",
          body:
            "Sleep, anxiety, reflux, medication, and pregnancy can change the right routine, even when population trends look positive.",
        },
      ],
      callout: "The benefit is strongest when coffee complements healthy habits instead of replacing them.",
    },
    {
      ...pageBase("research.html", "Research", "research"),
      eyebrow: "Evidence, carefully framed",
      heading: "What the research suggests",
      summary:
        "Many studies link moderate coffee intake with favorable outcomes, but the practical message is cautious and personal.",
      metrics: [
        { value: "Mostly", label: "observational evidence for long-term outcomes" },
        { value: "Varied", label: "responses depending on sleep and tolerance" },
        { value: "Better", label: "results when intake is moderate" },
      ],
      sections: [
        {
          kicker: "Pattern",
          title: "Moderation shows up often",
          body:
            "The healthiest patterns usually appear around moderate intake, not constant caffeine or late-day consumption.",
        },
        {
          kicker: "Caution",
          title: "Correlation is not a prescription",
          body:
            "Research can reveal population patterns, but it cannot replace personal medical advice or attention to symptoms.",
        },
        {
          kicker: "Quality",
          title: "The cup matters",
          body:
            "Preparation style, additives, and timing can change the health profile as much as the coffee itself.",
        },
        {
          kicker: "Read",
          title: "Look for patterns, not promises",
          body:
            "Useful research pages separate likely associations from direct recommendations and make uncertainty easy to see.",
        },
        {
          kicker: "Apply",
          title: "Translate evidence into a routine",
          body:
            "The practical takeaway is moderate intake, earlier timing, and attention to how your own body responds.",
        },
      ],
      callout: "Good evidence should make the routine smarter, not louder.",
    },
    {
      ...pageBase("guide.html", "Daily Guide", "guide"),
      eyebrow: "Daily routine",
      heading: "Build a smarter coffee rhythm",
      summary:
        "A practical coffee routine starts with timing and tolerance before it gets into brewing gear or advanced nutrition claims.",
      metrics: [
        { value: "AM", label: "best fit for most caffeine-sensitive routines" },
        { value: "Water", label: "pair with hydration instead of replacing it" },
        { value: "Decaf", label: "useful when the ritual matters more than caffeine" },
      ],
      sections: [
        {
          kicker: "Time",
          title: "Set a caffeine cutoff",
          body:
            "Move the last caffeinated cup earlier until sleep feels stable, then treat that cutoff as part of the design system.",
        },
        {
          kicker: "Pair",
          title: "Add food or water",
          body:
            "Coffee lands better for many people when it is not used as breakfast, hydration, or a substitute for rest.",
        },
        {
          kicker: "Adjust",
          title: "Watch your own signals",
          body:
            "Jitters, reflux, anxious energy, and poor sleep are better feedback than a generic serving recommendation.",
        },
        {
          kicker: "Brew",
          title: "Choose a simple preparation",
          body:
            "A repeatable brew method makes it easier to notice whether timing, serving size, or additives are changing the effect.",
        },
        {
          kicker: "Swap",
          title: "Use decaf when the ritual is enough",
          body:
            "Decaf can keep the flavor and break without pushing caffeine into parts of the day where it works against you.",
        },
      ],
      callout: "The most premium routine is the one that still works at 9 p.m.",
    },
    {
      ...pageBase("contact.html", "Contact", "contact"),
      eyebrow: "Coffee education",
      heading: "Bring better coffee guidance to your audience",
      summary:
        "Use the form to ask about workshops, cafe education, workplace wellness content, or a practical coffee routine guide.",
      metrics: [
        { value: "Work", label: "wellness guidance for focused teams" },
        { value: "Cafe", label: "clear health notes without overclaiming" },
        { value: "Home", label: "simple routines for daily drinkers" },
      ],
      sections: [
        {
          kicker: "Teams",
          title: "Workplace routines",
          body:
            "Help teams understand caffeine timing, focus, and sleep without turning coffee into a productivity crutch.",
        },
        {
          kicker: "Cafes",
          title: "Better menu education",
          body:
            "Translate health-aware coffee language into clear, tasteful copy that fits a real cafe experience.",
        },
        {
          kicker: "Readers",
          title: "Personal coffee decisions",
          body:
            "Support people who want a routine based on taste, comfort, and wellbeing rather than one-size-fits-all advice.",
        },
        {
          kicker: "Workshops",
          title: "Turn claims into useful education",
          body:
            "A good session helps people understand timing, serving size, and tradeoffs without overstating what coffee can do.",
        },
        {
          kicker: "Content",
          title: "Build clear resources for real audiences",
          body:
            "Coffee guidance lands better when it is specific to the setting, from cafe menus to workplace wellness notes.",
        },
      ],
      callout: "Professional coffee guidance should be useful, measured, and easy to act on.",
    },
  ];

  const selected = pages.slice(0, Math.min(pageCount, pages.length));
  if (includeContactForm && selected.length > 1 && !selected.some((page) => page.layout === "contact")) {
    selected[selected.length - 1] = pages[4];
  }

  return selected;
}

function buildGenericFallbackPages(topic: string, pageCount: number, includeContactForm: boolean): SitePage[] {
  const title = titleCase(topic);
  const pages: SitePage[] = [
    {
      ...pageBase("index.html", "Home", "home"),
      eyebrow: "Focused overview",
      heading: `${title}, explained with clarity`,
      summary: `A polished guide for people who want practical context, clear structure, and useful next steps around ${topic}.`,
      metrics: [
        { value: "01", label: "clear overview for quick orientation" },
        { value: "05", label: "focused pages with distinct roles" },
        { value: "100%", label: "responsive static frontend" },
      ],
      sections: [
        {
          kicker: "Scope",
          title: "Start with the essentials",
          body: `This overview frames ${topic} around the questions visitors are most likely to ask first.`,
        },
        {
          kicker: "Value",
          title: "Make the details usable",
          body: "Short sections, strong hierarchy, and visible pathways help the site feel designed rather than assembled.",
        },
        {
          kicker: "Action",
          title: "Guide the next click",
          body: "Each page adds a different view of the topic so visitors can move from overview to specifics without friction.",
        },
        {
          kicker: "Proof",
          title: "Make the support visible",
          body: "The strongest sections explain why the message matters and what a visitor can do with it next.",
        },
        {
          kicker: "Flow",
          title: "Design for scanning and return visits",
          body: "Repeated structure, strong headings, and compact summaries make the site feel useful after the first read.",
        },
      ],
      callout: "Good information architecture makes a small static site feel intentional.",
    },
    {
      ...pageBase("benefits.html", "Benefits", "benefits"),
      eyebrow: "Key advantages",
      heading: `Why ${topic} matters`,
      summary: `A concise look at the benefits, outcomes, and practical reasons someone might care about ${topic}.`,
      metrics: [
        { value: "Fast", label: "scan-friendly page sections" },
        { value: "Clear", label: "benefits separated from caveats" },
        { value: "Useful", label: "content written for decision-making" },
      ],
      sections: [
        { kicker: "Clarity", title: "Understand the core value", body: `The strongest benefits of ${topic} are easiest to trust when they are specific and restrained.` },
        { kicker: "Fit", title: "See where it belongs", body: "A good page explains when the topic is relevant and when a different approach may be better." },
        { kicker: "Signal", title: "Avoid empty claims", body: "Specific examples, comparisons, and context make the content feel more credible." },
        { kicker: "Compare", title: "Separate primary and secondary gains", body: "A mature benefit page makes the biggest value clear without pretending every detail matters equally." },
        { kicker: "Caution", title: "Add boundaries around the promise", body: "Visitors trust the page more when limits, tradeoffs, and wrong-fit cases are easy to find." },
      ],
      callout: "Professional content earns trust by being useful before it is persuasive.",
    },
    {
      ...pageBase("research.html", "Research", "research"),
      eyebrow: "Evidence and context",
      heading: `What supports the case for ${topic}`,
      summary: "A research-style page that separates claims, caveats, and useful interpretation.",
      metrics: [
        { value: "Proof", label: "context before conclusions" },
        { value: "Notes", label: "caveats made visible" },
        { value: "Next", label: "clear places to learn more" },
      ],
      sections: [
        { kicker: "Evidence", title: "Show the basis", body: "Visitors need to know whether a claim is based on observation, expert practice, direct evidence, or product positioning." },
        { kicker: "Caveat", title: "Name the limits", body: "A polished page feels more trustworthy when it admits what the content does not prove." },
        { kicker: "Apply", title: "Translate the finding", body: "Research context should end with a practical interpretation, not just a list of claims." },
        { kicker: "Source", title: "Give the page an evidence hierarchy", body: "A useful research page separates strong signals, emerging ideas, and areas that need more context." },
        { kicker: "Decision", title: "Turn research into a next step", body: "Visitors should leave knowing what to consider, what to ignore, and where caution still matters." },
      ],
      callout: "The research page should make the site feel credible, not academic for its own sake.",
    },
    {
      ...pageBase("guide.html", "Guide", "guide"),
      eyebrow: "Practical path",
      heading: `How to approach ${topic}`,
      summary: "A step-by-step guide that turns the topic into a usable routine or decision flow.",
      metrics: [
        { value: "1", label: "start with the visitor's goal" },
        { value: "2", label: "compare practical options" },
        { value: "3", label: "choose the next action" },
      ],
      sections: [
        { kicker: "Start", title: "Define the need", body: "The right path depends on the visitor's goal, constraints, and level of familiarity." },
        { kicker: "Compare", title: "Review the tradeoffs", body: "A useful guide makes choices easier by showing what changes between options." },
        { kicker: "Act", title: "Move with confidence", body: "The final step should be simple enough to do immediately after reading." },
        { kicker: "Check", title: "Add a simple decision point", body: "A good guide includes one moment where the visitor can test whether the advice fits their situation." },
        { kicker: "Maintain", title: "Make the routine repeatable", body: "The final recommendation should be practical enough to revisit without rereading the whole page." },
      ],
      callout: "Guides work best when they reduce effort instead of adding more reading.",
    },
    {
      ...pageBase("contact.html", "Contact", "contact"),
      eyebrow: "Next step",
      heading: `Talk about ${topic}`,
      summary: "A clean contact page for questions, partnerships, workshops, or follow-up resources.",
      metrics: [
        { value: "Ask", label: "send a focused question" },
        { value: "Plan", label: "shape the next resource" },
        { value: "Build", label: "turn interest into action" },
      ],
      sections: [
        { kicker: "Teams", title: "For organizations", body: "Adapt the topic into a clearer resource for staff, customers, or community education." },
        { kicker: "Creators", title: "For content teams", body: "Turn scattered notes into structured pages with a consistent voice and hierarchy." },
        { kicker: "Readers", title: "For individuals", body: "Ask a practical question and get pointed toward the right next step." },
        { kicker: "Scope", title: "Start with a specific request", body: "Focused questions lead to better resources, whether the need is strategy, copy, education, or review." },
        { kicker: "Follow-up", title: "Leave room for collaboration", body: "The contact page should make the next conversation feel concrete before anyone sends the form." },
      ],
      callout: "The best contact page makes starting the conversation feel easy.",
    },
  ];

  const selected = pages.slice(0, Math.min(pageCount, pages.length));
  if (includeContactForm && selected.length > 1 && !selected.some((page) => page.layout === "contact")) {
    selected[selected.length - 1] = pages[4];
  }

  return selected;
}

function buildHtml(
  page: SitePage,
  pages: SitePage[],
  activeIndex: number,
  site: {
    topic: string;
    brandName: string;
    tagline: string;
    includeJs: boolean;
    heroImagePath?: string;
    pageImagePaths?: Record<string, string[]>;
    designPlan: FrontendDesignPlan;
  },
): string {
  const nav = pages
    .map(
      (item, index) =>
        `<a href="${item.file}" class="nav-link${index === activeIndex ? " is-active" : ""}"${index === activeIndex ? ' aria-current="page"' : ""}>${escapeHtml(item.nav)}</a>`,
    )
    .join("\n          ");
  const pageImages = pageImagesFor(page, site);
  const pageDesign = pageDesignPlanForFile(site.designPlan, page.file);
  const primaryPage = pages[Math.min(1, pages.length - 1)];
  const contactPage = pages[pages.length - 1];
  const bodySections = buildMainSections(page, pages, site, pageImages, pageDesign);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(site.brandName)} | ${escapeHtml(page.nav)}</title>
  <meta name="description" content="${escapeHtml(page.summary)}">
  <link rel="stylesheet" href="styles.css">
</head>
<body data-page="${page.layout}" data-aesthetic="${escapeHtml(site.designPlan.aesthetic)}">
  <header class="site-header">
    <nav class="nav-shell" aria-label="Primary navigation">
      <a class="brand" href="index.html">
        <span class="brand-mark" aria-hidden="true"></span>
        <span>${escapeHtml(site.brandName)}</span>
      </a>
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-menu">
        <span class="sr-only">Toggle navigation</span>
        <span></span><span></span><span></span>
      </button>
      <div class="nav-links" id="site-menu">
        ${nav}
      </div>
    </nav>
  </header>

  <main>
    <section class="hero-section hero-${page.layout}" data-archetype="${escapeHtml(pageDesign?.archetype ?? page.layout)}" data-layout-family="${escapeHtml(pageDesign?.layoutFamily ?? page.layout)}">
      <div class="hero-copy">
        <p class="eyebrow">${escapeHtml(page.eyebrow)}</p>
        <h1>${escapeHtml(page.heading)}</h1>
        <p class="hero-summary">${escapeHtml(page.summary)}</p>
        <div class="hero-actions">
          <a class="button primary" href="${primaryPage.file}">Explore ${escapeHtml(primaryPage.nav)}</a>
          <a class="button secondary" href="${contactPage.file}">Contact</a>
        </div>
      </div>
      ${buildHeroVisual(page, site, pageImages[0])}
    </section>

    <div class="page-flow">
      ${bodySections}
    </div>
  </main>

  <footer class="site-footer">
    <p>${escapeHtml(site.tagline)}</p>
    <a href="index.html">Back to home</a>
  </footer>

  ${site.includeJs ? '<script src="main.js"></script>' : ""}
</body>
</html>
`;
}

function buildMainSections(
  page: SitePage,
  pages: SitePage[],
  site: { topic: string },
  pageImages: string[],
  pageDesign: PageDesignPlan | undefined,
): string {
  const metrics = buildMetrics(page.metrics);
  const brief = buildPageBrief(page);
  const media = buildMediaStrip(page, pageImages);
  const story = buildStorySection(page);
  const layout = buildLayoutSection(page, pages, site);
  const detail = buildDeepDiveSection(page);
  const signature = buildSignatureSection(page, pageDesign);
  const sections: Record<SectionBlock, string> = { metrics, brief, media, layout, story, detail, signature };

  if (pageDesign) {
    return pageDesign.sectionOrder.map((section) => sections[section]).filter(Boolean).join("\n    ");
  }

  switch (page.layout) {
    case "home":
      return [metrics, signature, story, media, layout, brief, detail].filter(Boolean).join("\n    ");
    case "benefits":
      return [layout, signature, story, media, detail, metrics, brief].filter(Boolean).join("\n    ");
    case "research":
      return [story, layout, detail, signature, media, metrics, brief].filter(Boolean).join("\n    ");
    case "guide":
      return [layout, story, signature, brief, media, detail, metrics].filter(Boolean).join("\n    ");
    case "contact":
      return [layout, story, brief, detail, signature, metrics, media].filter(Boolean).join("\n    ");
  }
}

function pageImagesFor(
  page: SitePage,
  site: { heroImagePath?: string; pageImagePaths?: Record<string, string[]> },
): string[] {
  const pageImages = site.pageImagePaths?.[page.file] ?? [];
  if (pageImages.length > 0) {
    return pageImages;
  }

  return site.heroImagePath ? [site.heroImagePath] : [];
}

function buildHeroVisual(page: SitePage, site: { tagline: string }, heroImagePath: string | undefined): string {
  if (heroImagePath) {
    return `<figure class="hero-media" aria-label="${escapeHtml(page.nav)} feature image">
        <img src="${escapeHtml(heroImagePath)}" alt="${escapeHtml(page.heading)}" width="${HERO_IMAGE_WIDTH}" height="${HERO_IMAGE_HEIGHT}">
        <figcaption>
          <span>${escapeHtml(page.nav)}</span>
          <strong>${escapeHtml(page.metrics?.[0]?.value ?? "01")}</strong>
          <p>${escapeHtml(page.callout ?? site.tagline)}</p>
        </figcaption>
      </figure>`;
  }

  return `<div class="hero-visual" aria-label="${escapeHtml(page.nav)} visual system">
        <div class="visual-card visual-card-main">
          <span class="visual-label">${escapeHtml(page.nav)}</span>
          <strong>${escapeHtml(page.metrics?.[0]?.value ?? "2-3")}</strong>
          <p>${escapeHtml(page.metrics?.[0]?.label ?? site.tagline)}</p>
        </div>
        <div class="visual-card visual-card-small">
          <span class="pulse-dot"></span>
          <p>${escapeHtml(page.callout ?? site.tagline)}</p>
        </div>
        <div class="composition-graphic" aria-hidden="true">
          <span class="orbital orbital-one"></span>
          <span class="orbital orbital-two"></span>
          <span class="composition-core"></span>
        </div>
      </div>`;
}

function buildLayoutSection(page: SitePage, pages: SitePage[], site: { topic: string }): string {
  switch (page.layout) {
    case "home":
      return buildHomeSection(page);
    case "benefits":
      return buildBenefitsSection(page);
    case "research":
      return buildResearchSection(page);
    case "guide":
      return buildGuideSection(page);
    case "contact":
      return buildContactSection(page, site.topic);
  }
}

function buildSignatureSection(page: SitePage, pageDesign: PageDesignPlan | undefined): string {
  const sections = expandedSections(page);
  const motif = pageDesign?.archetype ?? page.layout;
  const primary = sections[0];
  const secondary = sections[1];
  const tertiary = sections[2];

  return `<section class="content-section signature-section signature-${page.layout}" data-signature="${escapeHtml(motif)}">
      <div class="signature-copy">
        <span class="section-label">${escapeHtml(page.nav)}</span>
        <h2>${escapeHtml(page.callout ?? page.heading)}</h2>
        <p>${escapeHtml(page.summary)}</p>
      </div>
      <div class="signature-board">
        <article class="signature-tile signature-primary">
          <span>${escapeHtml(primary.kicker)}</span>
          <h3>${escapeHtml(primary.title)}</h3>
          <p>${escapeHtml(primary.body)}</p>
        </article>
        <article class="signature-tile">
          <span>${escapeHtml(secondary.kicker)}</span>
          <h3>${escapeHtml(secondary.title)}</h3>
          <p>${escapeHtml(secondary.body)}</p>
        </article>
        <article class="signature-tile signature-minor">
          <span>${escapeHtml(tertiary.kicker)}</span>
          <h3>${escapeHtml(tertiary.title)}</h3>
        </article>
      </div>
    </section>`;
}

function buildStorySection(page: SitePage): string {
  const sections = expandedSections(page);

  switch (page.layout) {
    case "home":
      return `<section class="content-section story-panel story-home">
      <div>
        <span class="section-label">Start here</span>
        <h2>${escapeHtml(page.heading)}</h2>
      </div>
      <div class="story-beats">
        ${sections
          .slice(0, 3)
          .map(
            (section, index) => `<article>
          <span>${String(index + 1).padStart(2, "0")}</span>
          <h3>${escapeHtml(section.kicker)}</h3>
          <p>${escapeHtml(section.body)}</p>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
    case "benefits":
      return `<section class="content-section story-panel story-benefits">
      <div class="comparison-copy">
        <span class="section-label">Benefit lens</span>
        <h2>${escapeHtml(page.callout ?? page.heading)}</h2>
      </div>
      <div class="comparison-grid">
        ${sections
          .slice(0, 4)
          .map(
            (section, index) => `<article class="${index % 2 === 0 ? "is-primary" : "is-muted"}">
          <span>${escapeHtml(section.kicker)}</span>
          <h3>${escapeHtml(section.title)}</h3>
          <p>${escapeHtml(section.body)}</p>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
    case "research":
      return `<section class="content-section story-panel story-research">
      <aside>
        <span class="section-label">Evidence map</span>
        <strong>${escapeHtml(page.metrics?.[0]?.value ?? "Proof")}</strong>
        <span>${escapeHtml(page.metrics?.[0]?.label ?? page.summary)}</span>
      </aside>
      <div class="research-ledger">
        ${sections
          .slice(0, 4)
          .map(
            (section) => `<article>
          <span>${escapeHtml(section.kicker)}</span>
          <h3>${escapeHtml(section.title)}</h3>
          <p>${escapeHtml(section.body)}</p>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
    case "guide":
      return `<section class="content-section story-panel story-guide">
      <div class="path-header">
        <span class="section-label">Daily path</span>
        <h2>${escapeHtml(page.callout ?? page.heading)}</h2>
      </div>
      <ol class="path-steps">
        ${sections
          .slice(0, 5)
          .map(
            (section) => `<li>
          <span>${escapeHtml(section.kicker)}</span>
          <strong>${escapeHtml(section.title)}</strong>
          <p>${escapeHtml(section.body)}</p>
        </li>`,
          )
          .join("\n        ")}
      </ol>
    </section>`;
    case "contact":
      return `<section class="content-section story-panel story-contact">
      <div>
        <span class="section-label">Send a useful note</span>
        <h2>${escapeHtml(page.callout ?? page.heading)}</h2>
      </div>
      <div class="contact-prompts">
        ${sections
          .slice(0, 3)
          .map(
            (section) => `<article>
          <span>${escapeHtml(section.kicker)}</span>
          <h3>${escapeHtml(section.title)}</h3>
          <p>${escapeHtml(section.body)}</p>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
  }
}

function buildHomeSection(page: SitePage): string {
  const primarySections = expandedSections(page).slice(0, 3);
  return `<section class="content-section home-editorial">
      <div class="section-heading">
        <span class="section-label">Priority move</span>
        <h2>${escapeHtml(page.callout ?? "A clearer way to approach the topic")}</h2>
      </div>
      <div class="editorial-grid">
        <article class="lead-panel">
          <span>${escapeHtml(primarySections[0].kicker)}</span>
          <h2>${escapeHtml(primarySections[0].title)}</h2>
          <p>${escapeHtml(primarySections[0].body)}</p>
        </article>
        <div class="insight-grid stacked">
          ${primarySections.slice(1).map(buildInsightCard).join("\n          ")}
        </div>
      </div>
    </section>`;
}

function buildBenefitsSection(page: SitePage): string {
  const primarySections = expandedSections(page).slice(0, 3);
  return `<section class="content-section">
      <div class="section-heading">
        <span class="section-label">Benefit map</span>
        <h2>${escapeHtml(page.heading)}</h2>
      </div>
      <div class="benefit-matrix">
        ${primarySections.map(buildInsightCard).join("\n        ")}
      </div>
      <aside class="callout-panel">${escapeHtml(page.callout ?? "Keep benefits in context and listen to your own tolerance.")}</aside>
    </section>`;
}

function buildResearchSection(page: SitePage): string {
  const primarySections = expandedSections(page).slice(0, 3);
  return `<section class="content-section research-section">
      <div class="section-heading">
        <span class="section-label">Evidence map</span>
        <h2>${escapeHtml(page.heading)}</h2>
      </div>
      <div class="evidence-timeline">
        ${primarySections
          .map(
            (section, index) => `<article class="timeline-item">
          <span class="timeline-number">0${index + 1}</span>
          <div>
            <h2>${escapeHtml(section.title)}</h2>
            <p>${escapeHtml(section.body)}</p>
          </div>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
}

function buildGuideSection(page: SitePage): string {
  const primarySections = expandedSections(page).slice(0, 3);
  return `<section class="content-section routine-section">
      <div class="section-heading">
        <span class="section-label">Daily rhythm</span>
        <h2>${escapeHtml(page.heading)}</h2>
      </div>
      <div class="routine-board">
        ${primarySections
          .map(
            (section) => `<article>
          <span>${escapeHtml(section.kicker)}</span>
          <h2>${escapeHtml(section.title)}</h2>
          <p>${escapeHtml(section.body)}</p>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
}

function buildContactSection(page: SitePage, topic: string): string {
  const primarySections = expandedSections(page).slice(0, 3);
  return `<section class="content-section contact-section">
      <div class="section-heading">
        <span class="section-label">Next conversation</span>
        <h2>Make ${escapeHtml(topic)} practical for your audience</h2>
      </div>
      <div class="contact-layout">
        <div class="insight-grid stacked">
          ${primarySections.map(buildInsightCard).join("\n          ")}
        </div>
        ${contactForm()}
      </div>
    </section>`;
}

function buildMediaStrip(page: SitePage, imagePaths: string[]): string {
  const supportingImages = imagePaths.slice(1, 4);
  if (supportingImages.length === 0) {
    return "";
  }

  return `<section class="content-section media-strip" aria-label="${escapeHtml(page.nav)} visual assets">
      <div class="section-heading compact-heading">
        <span class="section-label">Visual notes</span>
        <h2>${escapeHtml(page.nav)} in context</h2>
      </div>
      <div class="media-grid">
        ${supportingImages
          .map(
            (imagePath, index) => `<figure class="media-tile">
          <img src="${escapeHtml(imagePath)}" alt="${escapeHtml(`${page.heading} supporting visual ${index + 1}`)}" width="${SUPPORTING_IMAGE_WIDTH}" height="${SUPPORTING_IMAGE_HEIGHT}" loading="lazy">
          <figcaption>${escapeHtml(page.sections[index + 1]?.title ?? page.callout ?? page.summary)}</figcaption>
        </figure>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
}

function buildPageBrief(page: SitePage): string {
  const sections = expandedSections(page).slice(0, 3);
  return `<section class="content-section brief-band">
      <div class="brief-copy">
        <span class="section-label">Highlights</span>
        <h2>${escapeHtml(page.callout ?? page.heading)}</h2>
        <p>${escapeHtml(page.summary)}</p>
      </div>
      <ol class="brief-list" aria-label="${escapeHtml(page.nav)} page highlights">
        ${sections
          .map(
            (section) => `<li>
          <span>${escapeHtml(section.kicker)}</span>
          <strong>${escapeHtml(section.title)}</strong>
        </li>`,
          )
          .join("\n        ")}
      </ol>
    </section>`;
}

function buildDeepDiveSection(page: SitePage): string {
  const details = expandedSections(page).slice(3, 6);
  if (details.length === 0) {
    return "";
  }

  return `<section class="content-section detail-section">
      <div class="section-heading compact-heading">
        <span class="section-label">Details</span>
        <h2>${escapeHtml(page.nav)} details worth keeping</h2>
      </div>
      <div class="detail-grid">
        ${details
          .map(
            (section, index) => `<article class="detail-card">
          <span class="detail-index">${String(index + 1).padStart(2, "0")}</span>
          <div>
            <span>${escapeHtml(section.kicker)}</span>
            <h2>${escapeHtml(section.title)}</h2>
            <p>${escapeHtml(section.body)}</p>
          </div>
        </article>`,
          )
          .join("\n        ")}
      </div>
    </section>`;
}

function buildInsightCard(section: StaticSiteContentSection): string {
  return `<article class="insight-card">
          <span class="card-kicker">${escapeHtml(section.kicker)}</span>
          <h2>${escapeHtml(section.title)}</h2>
          <p>${escapeHtml(section.body)}</p>
        </article>`;
}

function expandedSections(page: SitePage): StaticSiteContentSection[] {
  const sections = [...page.sections];
  for (const metric of page.metrics ?? []) {
    if (sections.length >= 6) {
      break;
    }

    sections.push({
      kicker: "Signal",
      title: metric.value,
      body: metric.label,
    });
  }

  if (sections.length < 6 && page.callout) {
    sections.push({
      kicker: "Use it",
      title: "Turn the insight into a routine",
      body: page.callout,
    });
  }

  while (sections.length < 6) {
    sections.push({
      kicker: "Context",
      title: `A sharper ${page.nav.toLowerCase()} takeaway`,
      body: page.summary,
    });
  }

  return sections;
}

function buildMetrics(metrics: StaticSiteContentMetric[] | undefined): string {
  const values = metrics && metrics.length >= 2
    ? metrics
    : [
        { value: "01", label: "clear overview for quick orientation" },
        { value: "05", label: "focused pages with distinct roles" },
        { value: "100%", label: "designed to read well on every screen" },
      ];

  return `<section class="metric-band" aria-label="Site highlights">
      ${values
        .slice(0, 3)
        .map((metric) => `<div><strong>${escapeHtml(metric.value)}</strong><span>${escapeHtml(metric.label)}</span></div>`)
        .join("\n      ")}
    </section>`;
}

function contactForm(): string {
  return `<form class="contact-form" id="contact-form" novalidate>
          <label>
            Name
            <input type="text" name="name" autocomplete="name" required>
          </label>
          <label>
            Email
            <input type="email" name="email" autocomplete="email" required>
          </label>
          <label>
            Message
            <textarea name="message" rows="5" required></textarea>
          </label>
          <button class="button primary" type="submit">Send message</button>
          <p class="form-status" role="status" aria-live="polite"></p>
        </form>`;
}

function buildCss(style: string, designPlan?: FrontendDesignPlan): string {
  return `:root {
  --ink: #151820;
  --muted: #626a76;
  --paper: #f4f6f2;
  --surface: #ffffff;
  --surface-strong: #e8edf0;
  --primary: #182b49;
  --accent: #2563eb;
  --accent-2: #0f8b78;
  --accent-3: #d45d3f;
  --cream: #fbfaf6;
  --line: rgba(21, 24, 32, 0.14);
  --shadow: 0 28px 80px rgba(21, 24, 32, 0.16);
  --radius: 8px;
  --site-width: 1180px;
  --page-gutter: clamp(16px, 4vw, 48px);
  --section-gap: clamp(54px, 7vw, 92px);
  --content-gap: clamp(14px, 2.2vw, 28px);
  --text-measure: 64ch;
  font-family: "Aptos Display", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
${designPlan ? designPlanCssVariables(designPlan) : stylePresetVariables(style)}
}

* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  color: var(--ink);
  background:
    linear-gradient(132deg, color-mix(in srgb, var(--accent) 9%, transparent), transparent 38%),
    linear-gradient(24deg, color-mix(in srgb, var(--accent-3) 9%, transparent), transparent 42%),
    var(--paper);
  line-height: 1.6;
}
a { color: inherit; text-decoration: none; }
:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--accent) 74%, white);
  outline-offset: 4px;
}

.site-header {
  position: sticky;
  top: 0;
  z-index: 20;
  padding: 18px 0 8px;
  backdrop-filter: blur(18px);
  background: linear-gradient(180deg, color-mix(in srgb, var(--paper) 94%, white), transparent);
}
.nav-shell {
  width: min(var(--site-width), calc(100% - (var(--page-gutter) * 2)));
  min-height: 64px;
  margin: 0 auto;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  border: 1px solid rgba(255, 255, 255, 0.82);
  border-radius: 999px;
  background: color-mix(in srgb, var(--surface) 82%, transparent);
  box-shadow: 0 18px 52px rgba(17, 24, 39, 0.11);
}
.brand, .nav-links { display: flex; align-items: center; }
.brand { gap: 11px; font-weight: 850; letter-spacing: 0; }
.brand-mark {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background:
    radial-gradient(circle at 36% 35%, color-mix(in srgb, var(--surface) 82%, var(--accent)) 0 24%, transparent 25%),
    conic-gradient(from 120deg, var(--primary), var(--accent), var(--accent-2), var(--primary));
  box-shadow: inset -5px -7px 0 rgba(0, 0, 0, 0.12);
}
.nav-links { gap: 6px; }
.nav-link {
  padding: 10px 12px;
  border-radius: var(--radius);
  color: var(--muted);
  font-weight: 720;
  font-size: 0.94rem;
}
.nav-link:hover, .nav-link.is-active { color: var(--ink); background: rgba(255, 255, 255, 0.68); }
.nav-toggle { display: none; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.hero-section {
  width: min(var(--site-width), calc(100% - (var(--page-gutter) * 2)));
  min-height: calc(100svh - 118px);
  margin: 0 auto;
  padding: clamp(46px, 7vw, 78px) 0 var(--section-gap);
  display: grid;
  grid-template-columns: minmax(0, 0.96fr) minmax(360px, 1.04fr);
  gap: clamp(28px, 5vw, 64px);
  align-items: center;
}
body[data-page="benefits"] .hero-copy,
body[data-page="guide"] .hero-copy { order: 2; }
body[data-page="benefits"] .hero-media,
body[data-page="benefits"] .hero-visual,
body[data-page="guide"] .hero-media,
body[data-page="guide"] .hero-visual { order: 1; }
body[data-page="research"] .hero-section {
  grid-template-columns: 1fr;
  min-height: auto;
}
body[data-page="research"] .hero-copy {
  width: min(920px, 100%);
}
body[data-page="research"] .hero-media {
  aspect-ratio: 16 / 7;
  min-height: 430px;
}
.eyebrow {
  margin: 0 0 13px;
  color: var(--accent);
  font-weight: 850;
  text-transform: uppercase;
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}
.section-label {
  display: inline-block;
  margin: 0 0 12px;
  color: var(--accent);
  font-size: 0.84rem;
  font-weight: 780;
}
h1, h2, h3, p { margin-top: 0; }
p {
  max-width: var(--text-measure);
  text-wrap: pretty;
}
h1 {
  max-width: 820px;
  margin-bottom: 22px;
  font-size: clamp(2.8rem, 6.3vw, 6.2rem);
  line-height: 0.94;
  letter-spacing: 0;
}
.hero-summary {
  max-width: 650px;
  color: var(--muted);
  font-size: clamp(1.05rem, 1.8vw, 1.26rem);
}
.hero-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 32px; }
.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 46px;
  padding: 0 18px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  font-weight: 820;
  cursor: pointer;
  transition:
    transform 420ms cubic-bezier(0.32, 0.72, 0, 1),
    box-shadow 420ms cubic-bezier(0.32, 0.72, 0, 1),
    background 420ms cubic-bezier(0.32, 0.72, 0, 1);
}
.button:hover { transform: translateY(-1px); box-shadow: 0 12px 24px rgba(17, 24, 39, 0.12); }
.button:active, .nav-toggle:active { transform: translateY(1px); }
.button.primary { color: #fff; background: var(--primary); border-color: var(--primary); }
.button.secondary { color: var(--ink); background: rgba(255, 255, 255, 0.68); }

.hero-visual {
  position: relative;
  min-height: 472px;
  border-radius: var(--radius);
  background:
    linear-gradient(155deg, rgba(255, 253, 248, 0.94), rgba(255, 253, 248, 0.44)),
    linear-gradient(90deg, rgba(24, 33, 29, 0.055) 1px, transparent 1px),
    linear-gradient(0deg, rgba(24, 33, 29, 0.045) 1px, transparent 1px);
  background-size: auto, 46px 46px, 46px 46px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: var(--shadow);
  overflow: hidden;
}
.hero-media {
  position: relative;
  aspect-ratio: 14 / 17;
  min-height: 0;
  margin: 0;
  border-radius: var(--radius);
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: var(--shadow);
  background: var(--surface-strong);
}
.hero-media img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: saturate(0.94) contrast(1.04);
}
.hero-media::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    linear-gradient(180deg, transparent 42%, rgba(24, 33, 29, 0.82)),
    linear-gradient(90deg, rgba(24, 33, 29, 0.22), transparent 48%);
}
.hero-media figcaption {
  position: absolute;
  left: 22px;
  right: 22px;
  bottom: 22px;
  z-index: 2;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 8px 16px;
  align-items: end;
  color: #fff;
}
.hero-media figcaption span {
  grid-column: 1 / -1;
  font-size: 0.76rem;
  font-weight: 850;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.72);
}
.hero-media figcaption strong {
  font-size: clamp(2.6rem, 7vw, 5rem);
  line-height: 0.9;
}
.hero-media figcaption p {
  max-width: 340px;
  margin: 0;
  color: rgba(255, 255, 255, 0.82);
}
.visual-card {
  position: absolute;
  border-radius: var(--radius);
  border: 1px solid rgba(255, 255, 255, 0.82);
  background: rgba(255, 253, 248, 0.78);
  box-shadow: 0 18px 45px rgba(17, 24, 39, 0.12);
}
.visual-card-main {
  left: 38px;
  top: 42px;
  width: 210px;
  padding: 22px;
}
.visual-card-main strong { display: block; font-size: 3rem; color: var(--primary); line-height: 1; }
.visual-card-main p, .visual-card-small p { margin: 8px 0 0; color: var(--muted); }
.visual-label { color: var(--accent); font-weight: 850; text-transform: uppercase; font-size: 0.76rem; }
.visual-card-small {
  right: 34px;
  bottom: 34px;
  width: 240px;
  padding: 18px;
}
.pulse-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--accent-2);
  box-shadow: 0 0 0 8px color-mix(in srgb, var(--accent-2) 16%, transparent);
}
.composition-graphic {
  position: absolute;
  left: 50%;
  top: 52%;
  width: 250px;
  height: 250px;
  transform: translate(-50%, -50%);
}
.composition-core {
  position: absolute;
  inset: 74px;
  border-radius: 50%;
  background:
    linear-gradient(135deg, var(--primary), var(--accent)),
    var(--primary);
  box-shadow:
    0 26px 60px color-mix(in srgb, var(--accent) 28%, transparent),
    inset -16px -18px 0 rgba(0, 0, 0, 0.12);
}
.orbital {
  position: absolute;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent) 42%, transparent);
  transform: rotate(-18deg);
}
.orbital-one { inset: 38px 14px; }
.orbital-two {
  inset: 20px 54px;
  transform: rotate(32deg);
  border-color: color-mix(in srgb, var(--accent-2) 42%, transparent);
}

.page-flow {
  display: grid;
  gap: var(--section-gap);
  padding: 0 0 var(--section-gap);
}
.metric-band, .content-section {
  width: min(var(--site-width), calc(100% - (var(--page-gutter) * 2)));
  margin: 0 auto;
}
.metric-band {
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(190px, 0.84fr) minmax(190px, 0.84fr);
  gap: var(--content-gap);
}
.metric-band div, .insight-card, .lead-panel, .callout-panel, .timeline-item, .routine-board article, .contact-form {
  background: rgba(255, 253, 248, 0.74);
  border: 1px solid rgba(255, 255, 255, 0.88);
  border-radius: var(--radius);
  box-shadow: 0 14px 36px rgba(17, 24, 39, 0.08);
}
.metric-band div { padding: 22px; }
.metric-band strong { display: block; font-size: 2rem; color: var(--primary); line-height: 1; }
.metric-band span { color: var(--muted); }
.metric-band div:first-child {
  color: #fff;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--primary) 92%, #000), color-mix(in srgb, var(--accent) 62%, var(--primary)));
  border-color: transparent;
}
.metric-band div:first-child strong,
.metric-band div:first-child span { color: #fff; }
.brief-band {
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(360px, 1.08fr);
  gap: var(--content-gap);
  align-items: stretch;
  padding: 22px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  border-radius: var(--radius);
  background:
    linear-gradient(135deg, rgba(255, 253, 248, 0.88), rgba(255, 253, 248, 0.56)),
    linear-gradient(90deg, color-mix(in srgb, var(--accent-2) 13%, transparent), transparent);
  box-shadow: 0 18px 48px rgba(17, 24, 39, 0.09);
}
.brief-copy {
  display: flex;
  min-height: 250px;
  flex-direction: column;
  justify-content: flex-end;
  padding: 8px 8px 8px 0;
}
.brief-copy h2 {
  max-width: 620px;
  margin-bottom: 14px;
  font-size: clamp(1.9rem, 3.4vw, 3.2rem);
  line-height: 0.98;
}
.brief-copy p:last-child {
  max-width: 560px;
  margin-bottom: 0;
  color: var(--muted);
}
.brief-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
  counter-reset: brief;
}
.brief-list li {
  counter-increment: brief;
  display: grid;
  grid-template-columns: 58px 1fr;
  gap: 14px;
  align-items: center;
  padding: 18px;
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.62);
  border: 1px solid rgba(24, 33, 29, 0.08);
}
.brief-list li::before {
  content: counter(brief, decimal-leading-zero);
  color: var(--accent-3);
  font-size: 1.45rem;
  font-weight: 850;
}
.brief-list span {
  display: block;
  color: var(--accent-2);
  font-size: 0.74rem;
  font-weight: 850;
  text-transform: uppercase;
}
.brief-list strong {
  display: block;
  line-height: 1.15;
}
.signature-section {
  display: grid;
  grid-template-columns: minmax(0, 0.82fr) minmax(420px, 1.18fr);
  gap: clamp(24px, 5vw, 64px);
  align-items: stretch;
  padding: clamp(22px, 4vw, 42px) 0 4px;
}
.signature-copy {
  display: flex;
  min-height: 360px;
  flex-direction: column;
  justify-content: flex-end;
  border-top: 1px solid var(--line);
}
.signature-copy h2 {
  max-width: 720px;
  margin-bottom: 16px;
  font-size: clamp(2.2rem, 5vw, 5rem);
  line-height: 0.94;
}
.signature-copy p {
  max-width: 520px;
  color: var(--muted);
}
.signature-board {
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  grid-template-rows: minmax(220px, 1fr) minmax(150px, 0.72fr);
  gap: var(--content-gap);
}
.signature-tile {
  position: relative;
  display: flex;
  min-height: 180px;
  flex-direction: column;
  justify-content: flex-end;
  padding: clamp(20px, 3vw, 34px);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--surface) 76%, var(--accent) 7%);
  border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
  overflow: hidden;
}
.signature-tile::before {
  content: "";
  position: absolute;
  inset: auto -22% -52% 38%;
  height: 68%;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  transform: rotate(-11deg);
  pointer-events: none;
}
.signature-tile > * { position: relative; z-index: 1; }
.signature-primary {
  grid-row: 1 / 3;
  color: #fff;
  background:
    linear-gradient(145deg, color-mix(in srgb, var(--primary) 92%, #111), color-mix(in srgb, var(--accent) 42%, var(--primary))),
    var(--primary);
}
.signature-primary p,
.signature-primary span { color: rgba(255, 255, 255, 0.76); }
.signature-minor {
  background: color-mix(in srgb, var(--accent-3) 12%, var(--surface));
}
.signature-tile span {
  color: var(--accent-2);
  font-weight: 820;
  font-size: 0.78rem;
}
.signature-tile h3 {
  max-width: 420px;
  margin: 8px 0 10px;
  font-size: clamp(1.3rem, 2vw, 2rem);
  line-height: 1.02;
}
.signature-tile p { color: var(--muted); margin-bottom: 0; }
.story-panel {
  position: relative;
  display: grid;
  gap: var(--content-gap);
  padding: clamp(22px, 4vw, 42px);
  border-radius: var(--radius);
  border: 1px solid rgba(255, 255, 255, 0.9);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--surface) 92%, var(--accent)), rgba(255, 255, 255, 0.58)),
    var(--surface);
  box-shadow: 0 18px 54px rgba(17, 24, 39, 0.09);
  overflow: hidden;
}
.story-panel::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--accent) 14%, transparent), transparent 42%),
    linear-gradient(180deg, transparent, color-mix(in srgb, var(--accent-3) 10%, transparent));
}
.story-panel > * { position: relative; z-index: 1; }
.story-panel h2 {
  max-width: 760px;
  margin-bottom: 0;
  font-size: clamp(1.85rem, 3.7vw, 3.45rem);
  line-height: 0.98;
}
.story-panel h3 {
  margin: 8px 0 10px;
  font-size: clamp(1.05rem, 1.55vw, 1.38rem);
  line-height: 1.08;
}
.story-panel p { color: var(--muted); margin-bottom: 0; }
.story-beats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--content-gap);
}
.story-beats article,
.comparison-grid article,
.research-ledger article,
.contact-prompts article {
  padding: 20px;
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.66);
  border: 1px solid rgba(21, 24, 32, 0.08);
}
.story-beats span,
.comparison-grid span,
.research-ledger span,
.contact-prompts span,
.path-steps span {
  color: var(--accent-2);
  font-size: 0.76rem;
  font-weight: 850;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.story-home {
  grid-template-columns: minmax(0, 0.78fr) minmax(420px, 1.22fr);
  align-items: end;
}
.story-home .story-beats {
  grid-template-columns: 1.12fr 0.88fr;
  grid-template-rows: repeat(2, minmax(160px, 1fr));
}
.story-home .story-beats article:first-child {
  grid-row: 1 / 3;
}
.story-home .story-beats article:first-child {
  color: #fff;
  background: linear-gradient(135deg, var(--primary), color-mix(in srgb, var(--accent) 56%, var(--primary)));
}
.story-home .story-beats article:first-child span,
.story-home .story-beats article:first-child p { color: rgba(255, 255, 255, 0.8); }
.story-benefits {
  grid-template-columns: minmax(270px, 0.72fr) minmax(0, 1.28fr);
  align-items: start;
}
.comparison-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr);
  gap: var(--content-gap);
}
.comparison-grid article:first-child {
  grid-row: span 2;
  min-height: 320px;
}
.comparison-grid .is-primary {
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  border-left: 4px solid var(--accent);
}
.story-research {
  grid-template-columns: minmax(220px, 0.52fr) minmax(0, 1.48fr);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--primary) 94%, #000), color-mix(in srgb, var(--accent) 42%, var(--primary))),
    var(--primary);
}
.story-research h2,
.story-research aside,
.story-research aside span,
.story-research .section-label { color: #fff; }
.story-research aside strong {
  display: block;
  margin: 18px 0 8px;
  color: #fff;
  font-size: clamp(3rem, 8vw, 6.5rem);
  line-height: 0.84;
}
.research-ledger {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--content-gap);
}
.research-ledger article {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.18);
}
.research-ledger h3,
.research-ledger p { color: #fff; }
.research-ledger p { opacity: 0.74; }
.story-guide {
  gap: 24px;
}
.path-header {
  display: grid;
  grid-template-columns: minmax(0, 0.78fr) minmax(320px, 1fr);
  gap: var(--content-gap);
  align-items: end;
}
.path-steps {
  display: grid;
  grid-template-columns: repeat(5, minmax(160px, 1fr));
  gap: var(--content-gap);
  margin: 0;
  padding: 0;
  list-style: none;
}
.path-steps li {
  position: relative;
  min-height: 220px;
  padding: 20px;
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.66);
  border: 1px solid rgba(21, 24, 32, 0.08);
}
.path-steps li::before {
  content: "";
  position: absolute;
  top: 32px;
  left: -10px;
  width: 10px;
  height: 2px;
  background: var(--accent-3);
}
.path-steps li:first-child::before { display: none; }
.path-steps strong {
  display: block;
  margin: 9px 0 12px;
  line-height: 1.1;
}
.story-contact {
  grid-template-columns: minmax(0, 0.9fr) minmax(360px, 1.1fr);
  align-items: start;
}
.contact-prompts {
  display: grid;
  gap: var(--content-gap);
}
.contact-prompts article:nth-child(2) {
  background: color-mix(in srgb, var(--accent-3) 12%, var(--surface));
}
.section-heading {
  display: flex;
  justify-content: space-between;
  align-items: end;
  gap: var(--content-gap);
  margin-bottom: var(--content-gap);
}
.section-heading h2 { max-width: 720px; font-size: clamp(2rem, 4vw, 3.55rem); line-height: 1; }
.compact-heading { align-items: start; }
.section-heading.compact-heading h2 { font-size: clamp(1.7rem, 3vw, 2.65rem); }
.media-grid {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr 0.92fr;
  gap: var(--content-gap);
}
.media-tile:first-child {
  grid-row: span 2;
  aspect-ratio: 4 / 5;
}
.media-tile {
  position: relative;
  aspect-ratio: 16 / 11;
  min-height: 0;
  margin: 0;
  overflow: hidden;
  border-radius: var(--radius);
  background: var(--surface-strong);
  border: 1px solid rgba(255, 255, 255, 0.88);
  box-shadow: 0 16px 42px rgba(17, 24, 39, 0.1);
}
.media-tile img {
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: cover;
  display: block;
}
.media-tile::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 44%, rgba(24, 33, 29, 0.78));
}
.media-tile figcaption {
  position: absolute;
  left: 18px;
  right: 18px;
  bottom: 16px;
  z-index: 1;
  color: #fff;
  font-weight: 760;
  line-height: 1.25;
}
.editorial-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(300px, 0.9fr);
  gap: var(--content-gap);
}
.lead-panel { padding: 34px; min-height: 360px; display: flex; flex-direction: column; justify-content: flex-end; }
.lead-panel {
  color: #fff;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--primary) 90%, #000), color-mix(in srgb, var(--accent) 52%, var(--primary))),
    var(--primary);
  border-color: transparent;
}
.lead-panel span, .routine-board span { color: var(--accent-2); font-weight: 850; text-transform: uppercase; font-size: 0.78rem; }
.lead-panel span { color: color-mix(in srgb, var(--surface) 78%, var(--accent-3)); }
.lead-panel h2 { font-size: clamp(2rem, 4vw, 4.2rem); line-height: 0.98; margin: 12px 0 16px; }
.lead-panel p, .insight-card p, .timeline-item p, .routine-board p { color: var(--muted); }
.lead-panel p { color: rgba(255, 255, 255, 0.78); }
.insight-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.16fr) minmax(0, 0.84fr) minmax(0, 1fr);
  gap: var(--content-gap);
}
.insight-grid.stacked { grid-template-columns: 1fr; }
.insight-card { padding: 24px; }
.insight-grid:not(.stacked) .insight-card:first-child {
  min-height: 300px;
  padding: 34px;
}
.insight-card:nth-child(2n) {
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--accent) 9%, var(--surface)), rgba(255, 255, 255, 0.7));
}
.insight-card:nth-child(3n) {
  border-top: 4px solid var(--accent);
}
.card-kicker { color: var(--accent-2); font-weight: 850; font-size: 0.78rem; text-transform: uppercase; }
.insight-card h2 { margin: 10px 0 12px; font-size: 1.28rem; }
.benefit-matrix {
  display: grid;
  grid-template-columns: 1.25fr 0.76fr 0.99fr;
  align-items: stretch;
  gap: var(--content-gap);
}
body[data-page="benefits"] .benefit-matrix .insight-card:first-child {
  min-height: 360px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  color: #fff;
  background: linear-gradient(145deg, var(--primary), color-mix(in srgb, var(--accent) 50%, var(--primary)));
  border-color: transparent;
}
body[data-page="benefits"] .benefit-matrix .insight-card:first-child p,
body[data-page="benefits"] .benefit-matrix .insight-card:first-child .card-kicker { color: rgba(255, 255, 255, 0.78); }
.callout-panel {
  margin-top: 16px;
  padding: 24px;
  color: var(--primary);
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent-3) 18%, var(--surface)), color-mix(in srgb, var(--accent) 8%, var(--surface)));
  font-weight: 780;
}
.evidence-timeline {
  display: grid;
  gap: var(--content-gap);
}
.timeline-item {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 20px;
  padding: 24px;
}
.timeline-number { color: var(--accent-3); font-size: 2rem; font-weight: 850; }
.routine-board {
  display: grid;
  grid-template-columns: 0.86fr 1.28fr 0.86fr;
  gap: var(--content-gap);
}
.routine-board article { padding: 24px; }
body[data-page="guide"] .routine-board article:nth-child(2) {
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--accent-2) 16%, var(--surface)), rgba(255, 255, 255, 0.68));
}
.contact-layout {
  display: grid;
  grid-template-columns: minmax(0, 0.85fr) minmax(320px, 1fr);
  gap: var(--content-gap);
  align-items: start;
}
.contact-form {
  padding: 26px;
  display: grid;
  gap: 16px;
}
.contact-form label { display: grid; gap: 7px; font-weight: 760; }
.contact-form input, .contact-form textarea {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 12px 14px;
  font: inherit;
  background: rgba(255, 255, 255, 0.86);
}
.detail-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--content-gap);
}
.detail-card {
  display: grid;
  grid-template-columns: 54px 1fr;
  gap: 18px;
  min-height: 230px;
  padding: 24px;
  border-radius: var(--radius);
  background:
    linear-gradient(135deg, rgba(255, 253, 248, 0.82), rgba(255, 253, 248, 0.58)),
    var(--surface);
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 14px 36px rgba(17, 24, 39, 0.08);
}
.detail-index {
  color: var(--accent-3);
  font-size: 1.7rem;
  font-weight: 850;
  line-height: 1;
}
.detail-card span:not(.detail-index) {
  color: var(--accent-2);
  font-size: 0.78rem;
  font-weight: 850;
  text-transform: uppercase;
}
.detail-card h2 { margin: 8px 0 12px; font-size: 1.22rem; line-height: 1.08; }
.detail-card p { color: var(--muted); }
body[data-page="research"] .detail-grid {
  grid-template-columns: 1fr;
}
body[data-page="research"] .detail-card {
  min-height: auto;
}
.form-status { color: var(--accent); font-weight: 780; }
.site-footer {
  width: min(var(--site-width), calc(100% - (var(--page-gutter) * 2)));
  margin: 0 auto;
  padding: 34px 0 46px;
  display: flex;
  justify-content: space-between;
  gap: 18px;
  color: var(--muted);
  border-top: 1px solid var(--line);
}

@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
    transition-duration: 0.01ms !important;
  }
}

@media (max-width: 880px) {
  :root {
    --page-gutter: 16px;
    --section-gap: 42px;
    --content-gap: 14px;
  }
  .nav-toggle {
    display: inline-grid;
    gap: 4px;
    width: 42px;
    height: 42px;
    place-content: center;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: rgba(255, 255, 255, 0.82);
  }
  .nav-toggle span:not(.sr-only) { width: 18px; height: 2px; background: var(--ink); }
  .nav-links {
    position: absolute;
    left: 16px;
    right: 16px;
    top: 88px;
    display: none;
    padding: 12px;
    flex-direction: column;
    align-items: stretch;
    background: rgba(255, 253, 248, 0.98);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .nav-links.is-open { display: flex; }
  .hero-section, .editorial-grid, .contact-layout { grid-template-columns: 1fr; }
  .hero-section { padding-top: 48px; }
  body[data-page="benefits"] .hero-copy,
  body[data-page="guide"] .hero-copy,
  body[data-page="benefits"] .hero-media,
  body[data-page="benefits"] .hero-visual,
  body[data-page="guide"] .hero-media,
  body[data-page="guide"] .hero-visual { order: initial; }
  .hero-visual, .hero-media { min-height: 340px; }
  .hero-media { aspect-ratio: 14 / 17; }
  .metric-band, .insight-grid, .benefit-matrix, .routine-board, .media-grid, .detail-grid, .brief-band, .signature-section,
  .story-home, .story-benefits, .story-research, .story-contact, .story-beats, .comparison-grid,
  .research-ledger, .path-header, .path-steps { grid-template-columns: 1fr; }
  .signature-copy { min-height: auto; }
  .signature-board { grid-template-columns: 1fr; grid-template-rows: auto; }
  .signature-primary,
  .story-home .story-beats article:first-child,
  .comparison-grid article:first-child,
  .media-tile:first-child { grid-row: auto; }
  .path-steps li { min-height: auto; }
  .path-steps li::before { display: none; }
  .brief-copy { min-height: auto; padding: 0; }
  .section-heading, .site-footer { display: block; }
}

@media (prefers-reduced-motion: no-preference) {
  .hero-copy,
  .hero-visual,
  .hero-media,
  .metric-band,
  .content-section {
    animation: riseIn 760ms cubic-bezier(0.32, 0.72, 0, 1) both;
  }

  .content-section:nth-of-type(2n) { animation-delay: 90ms; }
  .content-section:nth-of-type(3n) { animation-delay: 160ms; }
}

@keyframes riseIn {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Requested style: ${style.replace(/\*\//g, "")} */
`;
}

function buildJs(): string {
  return `const navToggle = document.querySelector('.nav-toggle');
const navLinks = document.querySelector('.nav-links');
const form = document.querySelector('#contact-form');

if (navToggle && navLinks) {
  navToggle.addEventListener('click', () => {
    const isOpen = navLinks.classList.toggle('is-open');
    navToggle.setAttribute('aria-expanded', String(isOpen));
  });
}

document.querySelectorAll('.nav-link').forEach((link) => {
  if (link instanceof HTMLAnchorElement && link.href === window.location.href) {
    link.classList.add('is-active');
  }
});

if (form instanceof HTMLFormElement) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const status = form.querySelector('.form-status');
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const email = String(data.get('email') || '').trim();
    const message = String(data.get('message') || '').trim();

    if (!name || !email || !message) {
      if (status) status.textContent = 'Please complete every field before sending.';
      return;
    }

    form.reset();
    if (status) status.textContent = 'Thanks. Your message has been captured for follow-up.';
  });
}
`;
}

function pageBase(file: string, nav: string, layout: LayoutName): Pick<SitePage, "file" | "nav" | "layout"> {
  return { file, nav, layout };
}

function stylePresetVariables(style: string): string {
  const normalized = style.toLowerCase();
  if (/\bmodern|sleek|studio|contemporary\b/.test(normalized)) {
    return `  --paper: #f3f6f8;
  --surface: #ffffff;
  --surface-strong: #e1e8ef;
  --primary: #111827;
  --accent: #2563eb;
  --accent-2: #0f8b78;
  --accent-3: #e0533d;
  --shadow: 0 32px 90px rgba(17, 24, 39, 0.16);`;
  }

  if (/\bclinical|medical|clean|wellness\b/.test(normalized)) {
    return `  --paper: #eef5f1;
  --surface: #fbfffd;
  --surface-strong: #d9ebe2;
  --primary: #17352f;
  --accent: #1f7182;
  --accent-2: #52786a;
  --accent-3: #4f91a3;
  --shadow: 0 28px 80px rgba(22, 55, 49, 0.13);`;
  }

  if (/\beditorial|magazine|premium\b/.test(normalized)) {
    return `  --paper: #f1f3f6;
  --surface: #ffffff;
  --surface-strong: #dce2ea;
  --primary: #111318;
  --accent: #1f5eff;
  --accent-2: #4d6b54;
  --accent-3: #c9472f;
  --shadow: 0 32px 90px rgba(17, 19, 24, 0.18);`;
  }

  if (/\bminimal|quiet|simple\b/.test(normalized)) {
    return `  --paper: #f5f5f2;
  --surface: #ffffff;
  --surface-strong: #e8e8e1;
  --primary: #2f342f;
  --accent: #526b72;
  --accent-2: #6d776d;
  --accent-3: #777064;
  --shadow: 0 22px 60px rgba(47, 52, 47, 0.1);`;
  }

  return "";
}

function normalizeTopic(topic: string): string {
  const cleaned = topic.trim().replace(/\s+/g, " ");
  return cleaned || "coffee health benefits";
}

function clampPageCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 5;
  }

  return Math.min(Math.max(Math.floor(value), 1), PAGE_ORDER.length);
}

function buildBrandName(topic: string): string {
  if (isCoffeeTopic(topic)) {
    return "Coffee Health";
  }

  return titleCase(topic);
}

function defaultTagline(topic: string): string {
  return isCoffeeTopic(topic)
    ? "Coffee guidance with evidence, taste, and daily rhythm in balance."
    : `Practical guidance and polished resources for ${topic}.`;
}

function isCoffeeTopic(topic: string): boolean {
  return /\bcoffee\b/i.test(topic);
}

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(" ");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
