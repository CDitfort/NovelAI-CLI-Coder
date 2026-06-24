import { promises as fs } from "node:fs";
import path from "node:path";
import fg from "fast-glob";

export interface DeliverableValidation {
  ok: boolean;
  issues: string[];
}

interface FrontendConstraints {
  frontend: boolean;
  pageCount?: number;
  wantsExternalCss: boolean;
  wantsJavaScript: boolean;
  wantsPolishedDesign: boolean;
}

const IGNORE_GLOBS = [".git/**", "node_modules/**", "dist/**", ".naicoder/**"];

export async function validateTaskDeliverables(task: string, root: string): Promise<DeliverableValidation> {
  const constraints = analyzeFrontendConstraints(task);
  if (!constraints.frontend) {
    return { ok: true, issues: [] };
  }

  const [htmlFiles, cssFiles, jsFiles] = await Promise.all([
    listFiles(root, "**/*.html"),
    listFiles(root, "**/*.css"),
    listFiles(root, "**/*.js"),
  ]);
  const issues: string[] = [];

  if (constraints.pageCount && htmlFiles.length < constraints.pageCount) {
    issues.push(`Requested at least ${constraints.pageCount} HTML pages, but only found ${htmlFiles.length}.`);
  }

  if (htmlFiles.length === 0) {
    issues.push("No HTML pages were created.");
  }

  if (constraints.wantsExternalCss && cssFiles.length === 0) {
    issues.push("Requested an external stylesheet, but no CSS file was created.");
  }

  if (constraints.wantsJavaScript && jsFiles.length === 0) {
    issues.push("Requested JavaScript, but no JS file was created.");
  }

  if (htmlFiles.length > 0 && cssFiles.length > 0) {
    const unlinkedCssPages = await pagesMissingPattern(root, htmlFiles, /<link\b[^>]*rel=["']stylesheet["'][^>]*>/i);
    if (unlinkedCssPages.length > 0) {
      issues.push(`These HTML pages do not link an external stylesheet: ${unlinkedCssPages.join(", ")}.`);
    }

    const brokenCssLinks = await pagesWithMissingLinkedFiles(root, htmlFiles, "css");
    if (brokenCssLinks.length > 0) {
      issues.push(`These HTML pages link missing stylesheet files: ${brokenCssLinks.join(", ")}.`);
    }
  }

  if (constraints.wantsJavaScript && htmlFiles.length > 0 && jsFiles.length > 0) {
    const unlinkedJsPages = await pagesMissingPattern(root, htmlFiles, /<script\b[^>]*src=["'][^"']+["'][^>]*>/i);
    if (unlinkedJsPages.length > 0) {
      issues.push(`These HTML pages do not link an external JavaScript file: ${unlinkedJsPages.join(", ")}.`);
    }

    const brokenJsLinks = await pagesWithMissingLinkedFiles(root, htmlFiles, "js");
    if (brokenJsLinks.length > 0) {
      issues.push(`These HTML pages link missing JavaScript files: ${brokenJsLinks.join(", ")}.`);
    }
  }

  if ((constraints.pageCount ?? 0) > 1 && htmlFiles.length > 1) {
    const duplicateGroups = await duplicatePageGroups(root, htmlFiles);
    if (duplicateGroups.length > 0) {
      issues.push(`These HTML pages appear to duplicate the same content: ${duplicateGroups.join("; ")}.`);
    }
  }

  if (constraints.wantsPolishedDesign) {
    const cssBytes = await totalBytes(root, cssFiles);
    const htmlBytes = await totalBytes(root, htmlFiles);
    const expectedHtmlBytes = Math.max(1400, (constraints.pageCount ?? 1) * 900);

    if (cssBytes < 1200) {
      issues.push(`Styling is too small for a polished modern design (${cssBytes} CSS bytes found).`);
    }

    if (htmlBytes < expectedHtmlBytes) {
      issues.push(`HTML content is too small for the requested site (${htmlBytes} HTML bytes found; expected roughly ${expectedHtmlBytes}+).`);
    }
  }

  return { ok: issues.length === 0, issues };
}

function analyzeFrontendConstraints(task: string): FrontendConstraints {
  const frontend = /\b(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page|html|css|javascript|vanilla\s+js|page|pages)\b/i.test(
    task,
  );

  return {
    frontend,
    pageCount: extractRequestedPageCount(task),
    wantsExternalCss: frontend || /\b(?:external\s+stylesheet|stylesheet|css|style|styling)\b/i.test(task),
    wantsJavaScript: /\b(?:javascript|java\s*script|vanilla\s+js|\bjs\b|interactive|menu|form)\b/i.test(task),
    wantsPolishedDesign: /\b(?:modern|sleek|polished|visual|visually|appealing|complex|rich|professional|beautiful)\b/i.test(task),
  };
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

async function listFiles(root: string, pattern: string): Promise<string[]> {
  return fg(pattern, {
    cwd: root,
    dot: true,
    onlyFiles: true,
    ignore: IGNORE_GLOBS,
  });
}

async function pagesMissingPattern(root: string, htmlFiles: string[], pattern: RegExp): Promise<string[]> {
  const missing: string[] = [];

  for (const file of htmlFiles) {
    const content = await fs.readFile(path.join(root, file), "utf8");
    if (!pattern.test(content)) {
      missing.push(file);
    }
  }

  return missing;
}

async function pagesWithMissingLinkedFiles(root: string, htmlFiles: string[], kind: "css" | "js"): Promise<string[]> {
  const missing: string[] = [];

  for (const file of htmlFiles) {
    const content = await fs.readFile(path.join(root, file), "utf8");
    const links = kind === "css" ? extractStylesheetLinks(content) : extractScriptLinks(content);
    const missingLinks: string[] = [];

    for (const link of links) {
      if (isExternalAsset(link)) {
        continue;
      }

      const cleanLink = link.split("#")[0]?.split("?")[0] ?? "";
      if (!cleanLink) {
        continue;
      }

      try {
        await fs.stat(path.resolve(root, path.dirname(file), cleanLink));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          missingLinks.push(link);
          continue;
        }

        throw error;
      }
    }

    if (missingLinks.length > 0) {
      missing.push(`${file} -> ${missingLinks.join(", ")}`);
    }
  }

  return missing;
}

function extractStylesheetLinks(content: string): string[] {
  const links: string[] = [];
  const linkPattern = /<link\b[^>]*>/gi;
  const tags = content.match(linkPattern) ?? [];

  for (const tag of tags) {
    const rel = attributeValue(tag, "rel");
    const href = attributeValue(tag, "href");
    if (href && rel && /\bstylesheet\b/i.test(rel)) {
      links.push(href);
    }
  }

  return links;
}

function extractScriptLinks(content: string): string[] {
  const links: string[] = [];
  const scriptPattern = /<script\b[^>]*>/gi;
  const tags = content.match(scriptPattern) ?? [];

  for (const tag of tags) {
    const src = attributeValue(tag, "src");
    if (src) {
      links.push(src);
    }
  }

  return links;
}

function attributeValue(tag: string, name: string): string | undefined {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i");
  return tag.match(pattern)?.[1];
}

function isExternalAsset(link: string): boolean {
  return /^(?:https?:)?\/\//i.test(link) || /^(?:data|mailto|tel):/i.test(link);
}

async function duplicatePageGroups(root: string, htmlFiles: string[]): Promise<string[]> {
  const groups = new Map<string, string[]>();

  for (const file of htmlFiles) {
    const content = await fs.readFile(path.join(root, file), "utf8");
    const fingerprint = pageFingerprint(content);
    if (!fingerprint) {
      continue;
    }

    const entries = groups.get(fingerprint) ?? [];
    entries.push(file);
    groups.set(fingerprint, entries);
  }

  return Array.from(groups.values())
    .filter((files) => files.length > 1)
    .map((files) => files.join(", "));
}

function pageFingerprint(content: string): string {
  return content
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<title>[\s\S]*?<\/title>/gi, " ")
    .replace(/<a\b[^>]*class=["'][^"']*\bis-active\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\b(?:index|home|benefits|research|guide|contact)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 3000);
}

async function totalBytes(root: string, files: string[]): Promise<number> {
  let total = 0;

  for (const file of files) {
    const stat = await fs.stat(path.join(root, file));
    total += stat.size;
  }

  return total;
}
