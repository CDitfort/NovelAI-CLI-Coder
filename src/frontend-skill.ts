export function buildFrontendTaskGuidance(task: string): string {
  if (!isFrontendTask(task)) {
    return "";
  }

  const pageCount = extractRequestedPageCount(task);
  const pageRequirement = pageCount
    ? `- Create at least ${pageCount} distinct, navigable HTML pages unless the user explicitly asks for a single-page app.`
    : "- Create every page, route, section, stylesheet, script, and asset implied by the request.";
  const designRead = inferDesignRead(task);
  const dials = inferDesignDials(task);
  const narrowEdit = isNarrowFrontendEdit(task);
  const taskModeGuidance = narrowEdit
    ? [
        "- This is a narrow frontend edit. Find the exact selector/markup, make the smallest coherent change, and stop after at most two successful edit tool calls.",
        "- Do not keep tuning adjacent headings, cards, sections, or unrelated pages after the requested visual change is complete.",
        "- Prefer one scoped stylesheet rule or one local markup edit over many repeated replace_in_file calls.",
      ].join("\n")
    : [
        "- For full site builds, create a page-level story map before choosing layout: what each page reveals, what question it answers, and what visual motif carries that idea.",
        "- Each page must have a distinct signature composition, not just the same hero, metrics, cards, and detail grid in a different order.",
        "- Use layout as storytelling: contrast, scale shifts, timelines, comparison bands, process paths, pull quotes, evidence ledgers, annotated media, and decision panels should carry the narrative.",
      ].join("\n");

  return `Frontend quality skill:
Design read: ${designRead}
Design dials: variance=${dials.variance}/10, motion=${dials.motion}/10, density=${dials.density}/10.
${pageRequirement}
${taskModeGuidance}
- Read the brief before styling. Choose page kind, audience, visual language, density, motion, and asset strategy from the user's words instead of defaulting to a generic modern template.
- Use a coherent design system: CSS variables, one consistent radius rule, one accent family, restrained multi-color palette, consistent spacing scale, clear typography hierarchy, and responsive containers.
- Build a real interface, not a starter shell. Include a strong first viewport, an editorial page brief, rich content sections, navigation states, comparison or evidence panels where useful, calls to action, footer content, and meaningful microinteractions.
- Never print internal scaffold language in the site. Ban visitor-facing phrases such as "static site", "polished starting point", "adapt details", "real backend integration", "what this means on the page", design intent, story role, or narrative question.
- Vary section composition. Do not repeat the same card grid, left-right split, or centered header pattern across the page. Use at least three layout families across a multi-section page and give every multi-page route a different dominant layout pattern.
- Design elements must explain the topic, not decorate it. Use visual hierarchy, spacing, image crops, annotated numbers, contrast panels, and motion states to make the user's ideas easier to understand.
- Keep the hero disciplined: headline and visual must fit the first viewport, nav stays one line on desktop, CTAs remain visible, and supporting copy is concise.
- Avoid common AI frontend tells: purple-blue mesh by default, three equal feature cards, generic glass panels everywhere, fake dashboard screenshots, emoji-as-icons, decorative status dots, numbered eyebrows, excessive small-caps labels, placeholder logos, and invented product UI.
- Use real/generated visual assets where the brief asks for images. Generate at the displayed aspect ratio and treat images as part of the composition, not afterthoughts.
- For realistic NovelAI assets, require real unbranded objects, exact surface, viewpoint, composition framing, light direction, contact shadows, physically plausible scale, no readable text, no packaging, no fake products, and no floating objects. Do not mention cameras, lenses, tripods, or photography gear in positive prompts.
- Keep all styling in the external stylesheet when requested. Avoid inline styles and placeholder copy.
- Add responsive behavior for mobile, tablet, and desktop with stable dimensions for repeated UI elements.
- Add useful JavaScript only where it improves the experience, such as mobile navigation, active nav state, filters, accordions, form validation, or scroll affordances.
- For a fresh multi-page static site, use scaffold_static_site if available. It runs the built-in frontend design engine, saves DESIGN.md, writes a design-plan JSON, and reports a taste-audit score. For polished, professional, or content-heavy sites, set copyMode to auto or xialong and pass a specific style/audience derived from the user's topic instead of hand-writing a thin starter shell.
- For later visual edits, inspect and preserve DESIGN.md when it exists. Treat it as the page story map, design-system memory, and anti-generic quality contract.
- If images are requested and scaffold_static_site supports visualMode, pass visualMode: "image" and an ultra-specific NovelAI-ready imagePrompt. Omit imagesPerPage unless the user gives an exact amount; the design plan should choose the visual slot count from the page architecture. Include real unbranded objects, surface, viewpoint, light direction, and contact shadows in the positive prompt. Put camera, lens, tripod, photography gear, readable text, packaging, fake products, logos, and watermarks only in negativePrompt fields. The scaffold will create slot-sized assets for hero/media display areas. Otherwise, use generate_image with width/height matching the intended CSS slot and then link the returned asset from the HTML/CSS.
- Preflight before final answer: verify requested page count, linked CSS/JS, mobile layout, contrast, non-overlapping text, non-placeholder copy, and that no image prompt asks for invented products or impossible object physics.

`;
}

function inferDesignRead(task: string): string {
  const lower = task.toLowerCase();
  const pageKind = /\b(?:landing|hero)\b/.test(lower)
    ? "landing page"
    : /\b(?:website|web site|static site|pages?)\b/.test(lower)
      ? "multi-page static website"
      : "frontend experience";
  const audience = /\b(?:health|medical|wellness|benefit|benefits)\b/.test(lower)
    ? "cautious, health-aware readers"
    : /\b(?:b2b|enterprise|saas|developer|devtool)\b/.test(lower)
      ? "technical buyers"
      : "design-conscious visitors";
  const language = /\b(?:editorial|magazine)\b/.test(lower)
    ? "editorial"
    : /\b(?:premium|luxury|sleek)\b/.test(lower)
      ? "premium commercial"
      : /\b(?:minimal|clean|simple)\b/.test(lower)
        ? "clean restrained"
        : "polished modern";

  return `${pageKind} for ${audience}, with a ${language} visual language`;
}

function inferDesignDials(task: string): { variance: number; motion: number; density: number } {
  const lower = task.toLowerCase();

  if (/\b(?:minimal|clean|simple|clinical|accessible|public)\b/.test(lower)) {
    return { variance: 5, motion: 3, density: 3 };
  }

  if (/\b(?:editorial|magazine|premium|luxury|sleek)\b/.test(lower)) {
    return { variance: 7, motion: 4, density: 4 };
  }

  if (/\b(?:experimental|awwwards|agency|creative|bold)\b/.test(lower)) {
    return { variance: 9, motion: 6, density: 3 };
  }

  return { variance: 6, motion: 4, density: 4 };
}

function isNarrowFrontendEdit(task: string): boolean {
  const lower = task.toLowerCase();
  const buildLike = /\b(?:build|create|make a new|scaffold|site|website|pages?)\b/.test(lower) && /\b(?:from scratch|new|five|5|multi)\b/.test(lower);
  const editLike = /\b(?:change|update|tweak|adjust|fix|make)\b/.test(lower);
  const visualTarget = /\b(?:font|text|line height|line-height|size|smaller|larger|spacing|margin|padding|color|left|right|hero|homepage|index\.html|css|selector)\b/.test(lower);

  return editLike && visualTarget && !buildLike;
}

function isFrontendTask(task: string): boolean {
  return /\b(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page|html|css|javascript|vanilla\s+js|page|pages)\b/i.test(
    task,
  );
}

function extractRequestedPageCount(task: string): number | undefined {
  const digitMatch = task.match(/\b(\d{1,2})\s*(?:page|pages)\b/i);
  if (digitMatch) {
    return clampPageCount(Number.parseInt(digitMatch[1], 10));
  }

  const wordNumbers: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  const wordMatch = task.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:page|pages)\b/i);
  if (!wordMatch) {
    return undefined;
  }

  return clampPageCount(wordNumbers[wordMatch[1].toLowerCase()]);
}

function clampPageCount(value: number): number | undefined {
  return Number.isFinite(value) && value > 0 && value <= 20 ? value : undefined;
}
