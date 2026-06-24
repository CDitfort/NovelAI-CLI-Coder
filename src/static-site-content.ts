export interface StaticSiteContentSection {
  kicker: string;
  title: string;
  body: string;
}

export interface StaticSiteContentMetric {
  value: string;
  label: string;
}

export interface StaticSiteContentPage {
  file: string;
  nav: string;
  eyebrow: string;
  heading: string;
  summary: string;
  sections: StaticSiteContentSection[];
  metrics?: StaticSiteContentMetric[];
  callout?: string;
  imagePrompts?: string[];
}

export interface StaticSiteContent {
  brandName: string;
  tagline: string;
  pages: StaticSiteContentPage[];
  diagnostics?: StaticSiteContentDiagnostics;
}

export interface StaticSiteContentDiagnostics {
  rawChars: number;
  jsonParsed: boolean;
  rootKind: string;
  rawPageCount: number;
  acceptedPages: number;
  rejectedPages: string[];
  rawPreview: string;
}

export interface StaticSiteContentRequest {
  topic: string;
  pageCount: number;
  style: string;
  audience?: string;
}

export type StaticSiteContentGenerator = (request: {
  prompt: string;
  purpose?: string;
  context?: string;
  constraints?: string;
  format?: string;
  maxTokens?: number;
}) => Promise<string>;

const PAGE_FILES = ["index.html", "benefits.html", "research.html", "guide.html", "contact.html"];

export async function generateStaticSiteContent(
  generator: StaticSiteContentGenerator,
  request: StaticSiteContentRequest,
): Promise<StaticSiteContent> {
  const raw = await generator({
    prompt: buildContentPrompt(request),
    purpose: "Premium static website UX copy, page structure, and grounded image prompts",
    format: "Strict JSON object with no markdown fences",
    constraints:
      "Return polished, page-specific website copy and ultra-specific NovelAI image prompts. Avoid medical certainty. Avoid placeholders. Keep body fields under 58 words.",
    maxTokens: Math.min(6500, 1800 + Math.min(Math.max(request.pageCount, 1), PAGE_FILES.length) * 850),
  });

  return parseStaticSiteContent(raw, request);
}

export function parseStaticSiteContent(raw: string, request: StaticSiteContentRequest): StaticSiteContent {
  const parsedResult = parseJsonObject(raw);
  const parsed = parsedResult.value;
  const record = isRecord(parsed) ? parsed : {};
  const brandName =
    cleanString(record.brandName) || cleanString(record.brand) || cleanString(record.siteName) || titleCase(request.topic);
  const tagline =
    cleanString(record.tagline) ||
    cleanString(record.subtitle) ||
    cleanString(record.description) ||
    `Evidence-minded guidance for ${request.topic}.`;
  const rawPages = extractPageArray(parsed);
  const normalized = rawPages.map((page, index) => normalizePage(page, index));
  const pages = uniquePagesByFile(normalized.map((result) => result.page).filter((page): page is StaticSiteContentPage => Boolean(page)))
    .slice(0, request.pageCount);
  const rejectedPages = normalized
    .filter((result) => !result.page)
    .map((result) => result.reason)
    .filter(Boolean)
    .slice(0, 5);

  return {
    brandName,
    tagline,
    pages,
    diagnostics: {
      rawChars: raw.length,
      jsonParsed: parsedResult.parsed,
      rootKind: describeRoot(parsed),
      rawPageCount: rawPages.length,
      acceptedPages: pages.length,
      rejectedPages,
      rawPreview: previewRaw(raw),
    },
  };
}

function uniquePagesByFile(pages: StaticSiteContentPage[]): StaticSiteContentPage[] {
  const seen = new Set<string>();
  const unique: StaticSiteContentPage[] = [];

  for (const page of pages) {
    if (seen.has(page.file)) {
      continue;
    }

    seen.add(page.file);
    unique.push(page);
  }

  return unique;
}

function buildContentPrompt(request: StaticSiteContentRequest): string {
  const pageCount = Math.min(Math.max(request.pageCount, 1), PAGE_FILES.length);
  const files = PAGE_FILES.slice(0, pageCount).join(", ");

  return [
    `Create website copy for a ${pageCount}-page static site about ${request.topic}.`,
    `Design style: ${request.style}.`,
    request.audience ? `Audience: ${request.audience}.` : "Audience: curious adults who want practical, balanced health guidance.",
    `Use these page files in order: ${files}.`,
    "Return exactly one JSON object with this shape:",
    '{"brandName":"...","tagline":"...","pages":[{"file":"index.html","nav":"Home","eyebrow":"...","heading":"...","summary":"...","sections":[{"kicker":"...","title":"...","body":"..."}],"metrics":[{"value":"...","label":"..."}],"callout":"...","imagePrompts":["NovelAI-ready image prompt 1","NovelAI-ready image prompt 2"]}]}',
    "Make every page distinct. Use exactly 5 sections per page. Make the sections concrete: visitor problem, benefit, caveat, practical routine, and next action where appropriate.",
    "Write imagePrompts as ultra-specific photorealistic/editorial still-life prompts. Use real unbranded objects only. Specify surface, viewpoint, composition framing, lighting, object positions, contact shadows, and no readable text. Do not describe camera gear, tripods, labels, logos, fake products, packaging, anime, cartoon styling, or impossible/floating objects. Only include domain objects when they are visibly useful for the requested topic.",
    "Use credible, cautious health language. Do not include markdown.",
  ].join("\n");
}

function normalizePage(value: unknown, index: number): { page?: StaticSiteContentPage; reason: string } {
  if (!isRecord(value)) {
    return { reason: `page ${index + 1}: not an object` };
  }

  const file = normalizePageFile(value, index);
  if (!file) {
    return { reason: `page ${index + 1}: missing or unsafe file` };
  }

  const fallbackNav = navFromFile(file);
  const sectionValues = arrayField(value, ["sections", "contentSections", "blocks", "cards", "items"]);
  const sections = sectionValues
    .map(normalizeSection)
    .filter((section): section is StaticSiteContentSection => Boolean(section))
    .slice(0, 6);
  const metricValues = arrayField(value, ["metrics", "stats", "statistics", "facts"]);
  const metrics = metricValues.length > 0
    ? metricValues.map(normalizeMetric).filter((metric): metric is StaticSiteContentMetric => Boolean(metric)).slice(0, 3)
    : undefined;
  const imagePromptValues = arrayField(value, ["imagePrompts", "image_prompts", "visualPrompts", "assetPrompts"]);
  const imagePrompts = imagePromptValues.length > 0
    ? imagePromptValues.map(cleanLongString).filter(Boolean).slice(0, 3)
    : undefined;

  if (sections.length < 3) {
    return { reason: `${file}: only ${sections.length} usable sections` };
  }

  return {
    page: {
      file,
      nav: cleanString(value.nav) || cleanString(value.label) || fallbackNav,
      eyebrow: cleanString(value.eyebrow) || cleanString(value.kicker) || fallbackNav,
      heading: cleanString(value.heading) || cleanString(value.title) || fallbackHeading(file, index),
      summary:
        cleanString(value.summary) ||
        cleanString(value.description) ||
        cleanString(value.intro) ||
        "A practical page with concise guidance and clear next steps.",
      sections,
      metrics,
      callout: cleanString(value.callout) || cleanString(value.cta) || cleanString(value.takeaway),
      imagePrompts,
    },
    reason: "",
  };
}

function normalizeSection(value: unknown): StaticSiteContentSection | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const title = cleanString(value.title) || cleanString(value.heading) || cleanString(value.name);
  const body = cleanString(value.body) || cleanString(value.text) || cleanString(value.copy) || cleanString(value.description);
  if (!title || !body) {
    return undefined;
  }

  return {
    kicker: cleanString(value.kicker) || cleanString(value.eyebrow) || cleanString(value.label) || title.split(/\s+/)[0] || "Note",
    title,
    body,
  };
}

function normalizeMetric(value: unknown): StaticSiteContentMetric | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const metricValue = cleanString(value.value) || cleanString(value.stat) || cleanString(value.number);
  const label = cleanString(value.label) || cleanString(value.caption) || cleanString(value.description);
  if (!metricValue || !label) {
    return undefined;
  }

  return { value: metricValue, label };
}

function parseJsonObject(raw: string): { value: unknown; parsed: boolean } {
  const candidates = uniqueStrings([
    raw.trim(),
    raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim(),
    extractJsonBlock(raw, "{", "}"),
    extractJsonBlock(raw, "[", "]"),
  ].filter((value): value is string => Boolean(value)));

  for (const candidate of candidates) {
    try {
      return { value: JSON.parse(candidate), parsed: true };
    } catch {
      continue;
    }
  }

  return { value: undefined, parsed: false };
}

function extractPageArray(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) {
    return parsed;
  }

  if (!isRecord(parsed)) {
    return [];
  }

  for (const key of ["pages", "sitePages", "site_pages", "files", "routes"]) {
    const value = parsed[key];
    if (Array.isArray(value)) {
      return value;
    }
  }

  return [];
}

function normalizePageFile(value: Record<string, unknown>, index: number): string | undefined {
  const explicitFile = cleanString(value.file) || cleanString(value.filename) || cleanString(value.path);
  if (explicitFile) {
    return pageFileFromString(explicitFile, false);
  }

  const nav = cleanString(value.nav) || cleanString(value.label) || cleanString(value.title) || cleanString(value.heading);
  return pageFileFromString(nav, true) ?? PAGE_FILES[index];
}

function pageFileFromString(value: string, allowSemanticMatch: boolean): string | undefined {
  const raw = value.trim();
  if (!raw || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw) || pathLooksAbsolute(raw)) {
    return undefined;
  }

  const normalized = raw.replaceAll("\\", "/").replace(/^\.\/+/, "").toLowerCase();
  if (normalized.includes("/")) {
    return undefined;
  }

  if ((PAGE_FILES as readonly string[]).includes(normalized)) {
    return normalized;
  }

  if (!allowSemanticMatch) {
    return undefined;
  }

  const slug = normalized.replace(/\.html?$/, "");
  if (/\b(?:home|index)\b/.test(slug)) {
    return "index.html";
  }
  if (/\bbenefits?\b/.test(slug)) {
    return "benefits.html";
  }
  if (/\bresearch|evidence|science\b/.test(slug)) {
    return "research.html";
  }
  if (/\bguide|routine|daily|how-to\b/.test(slug)) {
    return "guide.html";
  }
  if (/\bcontact|consult|inquiry\b/.test(slug)) {
    return "contact.html";
  }

  return undefined;
}

function arrayField(value: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const candidate = value[key];
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  return [];
}

function extractJsonBlock(raw: string, startChar: "{" | "[", endChar: "}" | "]"): string | undefined {
  const start = raw.indexOf(startChar);
  const end = raw.lastIndexOf(endChar);
  return start >= 0 && end > start ? raw.slice(start, end + 1).trim() : undefined;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

function describeRoot(value: unknown): string {
  if (value === undefined) {
    return "unparsed";
  }

  if (Array.isArray(value)) {
    return "array";
  }

  return typeof value;
}

function previewRaw(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 320);
}

function pathLooksAbsolute(value: string): boolean {
  return /^[a-z]:[\\/]/i.test(value) || value.startsWith("/") || value.startsWith("\\");
}

function cleanString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim().slice(0, 280);
}

function cleanLongString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim().slice(0, 620);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function navFromFile(file: string): string {
  switch (file) {
    case "index.html":
      return "Home";
    case "benefits.html":
      return "Benefits";
    case "research.html":
      return "Research";
    case "guide.html":
      return "Guide";
    case "contact.html":
      return "Contact";
    default:
      return "Page";
  }
}

function fallbackHeading(file: string, index: number): string {
  return `${navFromFile(file)} ${index + 1}`;
}

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(" ");
}
