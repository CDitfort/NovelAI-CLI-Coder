import { buildWorkspaceIndex, estimateTokens } from "../context.js";
import { ensureContextIndex, writeContextIndexFile as writeIndexFile } from "./index-store.js";
import { retrieveContext } from "./retriever.js";
import { countHeuristicTokens, TokenCounter } from "./tokenizer.js";
import type { RetrievedFile, RetrieverFile, RetrievalResult } from "./retriever.js";
import type { ContextEngineOptions, ContextFileCandidate, ContextIndexEntry, ContextPack, ContextProfile, ContextSnippet } from "./types.js";
import { resolveContextProfile } from "./types.js";

const MAX_SELECTED_FILES = 24;

export async function buildContextPack(task: string, options: ContextEngineOptions): Promise<ContextPack> {
  const profile = resolveContextProfile(options.profile ?? process.env.NAICODER_CONTEXT_PROFILE, options.budgetTokens);
  const counter = new TokenCounter({
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
    model: options.model,
  });
  const { index } = await ensureContextIndex({ ...options, persistIndex: false }, profile);
  const retrieval = await retrieveContext(task, toRetrieverFiles(index.files, profile), {
    maxFiles: Math.max(1, Math.min(profile.maxFiles, 240)),
    maxChunks: profile.maxChunks,
  });
  const candidates = addLinkedAssetCandidates(toContextCandidates(retrieval, index.files, profile), index.files, retrieval.query.terms);
  const selected = selectCandidates(candidates, profile);
  const text = await formatContextPack(task, index.files, selected, profile, retrieval.query.terms);
  const count = await counter.countText(text);

  return {
    text,
    tokenEstimate: count.tokens,
    budgetTokens: profile.contextBudgetTokens,
    files: selected,
    telemetry: {
      profile: profile.name,
      queryTerms: retrieval.query.terms,
      candidateFiles: candidates.length,
      selectedFiles: selected.length,
      selectedChunks: selected.reduce((sum, file) => sum + file.snippets.length, 0),
      dependencyExpansions: retrieval.files.filter((file) => file.breakdown.dependencyNeighbor > 0).length,
      testExpansions: retrieval.files.filter((file) => file.breakdown.testNeighbor > 0).length,
      tokenCounter: count.source,
      tokenEstimate: count.tokens,
      budgetTokens: profile.contextBudgetTokens,
    },
    critiquePrompt: profile.requireCritique ? buildCritiquePrompt() : undefined,
  };
}

export async function writeContextIndexFile(options: ContextEngineOptions): Promise<string> {
  const profile = resolveContextProfile(options.profile ?? process.env.NAICODER_CONTEXT_PROFILE, options.budgetTokens);
  return writeIndexFile({ ...options, persistIndex: true }, profile);
}

function selectCandidates(candidates: ContextFileCandidate[], profile: ContextProfile): ContextFileCandidate[] {
  const selected: ContextFileCandidate[] = [];
  let usedTokens = 550;
  let usedChunks = 0;
  const maxSelectedFiles = Math.min(MAX_SELECTED_FILES, profile.maxFiles);

  for (const candidate of candidates) {
    const remainingChunks = profile.maxChunks - usedChunks;
    if (remainingChunks <= 0) {
      break;
    }

    const nextCandidate = {
      ...candidate,
      snippets: candidate.snippets.slice(0, Math.max(1, remainingChunks)),
    };
    const candidateTokens = countHeuristicTokens(formatCandidate(nextCandidate));
    if (usedTokens + candidateTokens > profile.contextBudgetTokens) {
      continue;
    }

    selected.push(nextCandidate);
    usedTokens += candidateTokens;
    usedChunks += nextCandidate.snippets.length;

    if (selected.length >= maxSelectedFiles) {
      break;
    }
  }

  return selected;
}

async function formatContextPack(
  task: string,
  allFiles: Array<{ path: string; bytes: number }>,
  selected: ContextFileCandidate[],
  profile: ContextProfile,
  queryTerms: string[],
): Promise<string> {
  const overviewFiles = allFiles.length > 0 ? allFiles : await buildWorkspaceIndex(process.cwd(), 80);
  const overview = overviewFiles
    .slice(0, 80)
    .map((file) => `${file.path} (${file.bytes} bytes)`)
    .join("\n");
  const selectedText = selected.length > 0 ? selected.map(formatCandidate).join("\n\n") : "(no relevant file context selected)";

  return `Context engine pack
Profile: ${profile.name}
Budget: ${profile.contextBudgetTokens} tokens
Estimated selected tokens: ${estimateTokens(selectedText)}
Task terms: ${queryTerms.join(", ") || "(none)"}

Workspace overview (first ${Math.min(overviewFiles.length, 80)} of ${overviewFiles.length} indexed text files):
${overview || "(workspace has no indexed text files)"}

Ranked context:
${selectedText}

Context policy:
- Use this pack as a starting point, not as complete repository truth.
- If a task depends on exact code not shown here, call context_search or read_file with line ranges.
- For edit/deep/review profiles, dependency and test neighbors may be included even when they do not directly match the query.
- Avoid loading whole large files unless necessary.`;
}

function formatCandidate(candidate: ContextFileCandidate): string {
  const parts = [
    `### ${candidate.path}`,
    `score=${candidate.score}; bytes=${candidate.bytes}${candidate.truncated ? "; indexed prefix only" : ""}`,
    `reasons=${candidate.reasons.join(", ") || "n/a"}`,
  ];

  if (candidate.summary) {
    parts.push(`summary:\n${candidate.summary}`);
  }

  if (candidate.imports.length > 0) {
    parts.push(`imports:\n${candidate.imports.map((item) => `- ${item}`).join("\n")}`);
  }

  if (candidate.symbols.length > 0) {
    parts.push(`symbols:\n${candidate.symbols.map((item) => `- ${item}`).join("\n")}`);
  }

  for (const snippet of candidate.snippets) {
    parts.push(`lines ${snippet.startLine}-${snippet.endLine} (${snippet.source}):\n\`\`\`\n${snippet.content}\n\`\`\``);
  }

  return parts.join("\n");
}

function buildCritiquePrompt(): string {
  return `Before editing, briefly validate whether the preloaded context is sufficient. If important files are missing, call context_search or read_file first. If context is sufficient, proceed without a separate explanation.`;
}

function toRetrieverFiles(entries: ContextIndexEntry[], profile: ContextProfile): RetrieverFile[] {
  return entries.map((entry) => ({
    path: entry.path,
    bytes: entry.bytes,
    symbols: entry.symbols,
    imports: entry.imports,
    dependencies: profile.dependencyDepth > 0 ? entry.imports : [],
    testNeighbors: profile.includeTests ? testNeighbors(entry, entries) : [],
    chunks: entry.chunks.map((chunk) => ({
      id: chunk.id,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      content: chunk.content,
      symbols: chunk.symbols,
      imports: chunk.imports,
    })),
  }));
}

function toContextCandidates(
  retrieval: RetrievalResult,
  entries: ContextIndexEntry[],
  profile: ContextProfile,
): ContextFileCandidate[] {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));

  return retrieval.files.map((file) => {
    const entry = byPath.get(file.path);
    const snippets = toContextSnippets(file);
    if (snippets.length === 0 && profile.includeSummaries && entry?.summary) {
      snippets.push({
        startLine: 1,
        endLine: 1,
        content: entry.summary,
        score: 1,
        source: "summary",
      });
    }

    return {
      path: file.path,
      bytes: file.bytes ?? entry?.bytes ?? 0,
      score: file.score,
      reasons: file.reasons,
      snippets,
      symbols: file.symbols.slice(0, 24),
      imports: file.imports.slice(0, 16),
      summary: profile.includeSummaries ? (entry?.summary ?? "") : "",
      truncated: entry?.truncated ?? false,
    };
  });
}

function addLinkedAssetCandidates(
  candidates: ContextFileCandidate[],
  entries: ContextIndexEntry[],
  queryTerms: string[],
): ContextFileCandidate[] {
  const byPath = new Map(entries.map((entry) => [normalizeAssetPath(entry.path), entry]));
  const emitted = new Set<string>();
  const enriched: ContextFileCandidate[] = [];

  for (const candidate of candidates) {
    const candidatePath = normalizeAssetPath(candidate.path);
    if (emitted.has(candidatePath)) {
      continue;
    }

    enriched.push(candidate);
    emitted.add(candidatePath);

    if (!candidatePath.endsWith(".html") && !candidatePath.endsWith(".htm")) {
      continue;
    }

    const entry = byPath.get(candidatePath);
    if (!entry) {
      continue;
    }

    for (const assetPath of extractLinkedAssetPaths(entry, byPath)) {
      if (emitted.has(assetPath)) {
        continue;
      }

      const asset = byPath.get(assetPath);
      if (!asset) {
        continue;
      }

      enriched.push({
        path: asset.path,
        bytes: asset.bytes,
        score: Math.max(72, Math.round(candidate.score * 0.86)),
        reasons: [`linked-asset:${candidate.path}`, assetPath.endsWith(".css") ? "stylesheet-neighbor" : "script-neighbor"],
        snippets: selectLinkedAssetSnippets(asset, queryTerms),
        symbols: asset.symbols.slice(0, 24),
        imports: asset.imports.slice(0, 16),
        summary: asset.summary,
        truncated: asset.truncated,
      });
      emitted.add(assetPath);
    }
  }

  return enriched;
}

function extractLinkedAssetPaths(entry: ContextIndexEntry, byPath: Map<string, ContextIndexEntry>): string[] {
  const content = entry.chunks.map((chunk) => chunk.content).join("\n");
  const matches = [...content.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+\.(?:css|js))(?:[?#][^"']*)?["']/gi)];
  const linked: string[] = [];

  for (const match of matches) {
    const resolved = resolveLinkedAssetPath(entry.path, match[1]);
    if (resolved && byPath.has(resolved) && !linked.includes(resolved)) {
      linked.push(resolved);
    }
  }

  return linked;
}

function selectLinkedAssetSnippets(entry: ContextIndexEntry, queryTerms: string[]): ContextSnippet[] {
  const normalizedTerms = queryTerms.map((term) => term.toLowerCase());
  const isStylesheet = entry.path.toLowerCase().endsWith(".css");
  const scored = entry.chunks.map((chunk) => {
    const lower = chunk.content.toLowerCase();
    const termScore = normalizedTerms.reduce((sum, term) => sum + (lower.includes(term) ? 4 : 0), 0);
    const styleScore = isStylesheet && /(?:\.hero|body\[data-page="home"\]|h1|font-size|line-height|text|copy)/i.test(chunk.content)
      ? 12
      : 0;
    const linkScore = /(?:stylesheet|script|module|nav|toggle|form)/i.test(chunk.content) ? 4 : 0;
    return { chunk, score: termScore + styleScore + linkScore };
  });

  const selected = scored
    .sort((a, b) => b.score - a.score || a.chunk.startLine - b.chunk.startLine)
    .slice(0, isStylesheet ? 3 : 2);

  return selected.map(({ chunk, score }) => ({
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: chunk.content,
    score,
    source: "metadata",
  }));
}

function resolveLinkedAssetPath(fromPath: string, rawHref: string): string | undefined {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:|mailto:)/i.test(rawHref)) {
    return undefined;
  }

  const normalizedHref = rawHref.replaceAll("\\", "/").replace(/^\.\/+/, "");
  if (!normalizedHref || normalizedHref.startsWith("/") || normalizedHref.includes("../")) {
    return undefined;
  }

  const baseParts = normalizeAssetPath(fromPath).split("/");
  baseParts.pop();
  return normalizeAssetPath([...baseParts, normalizedHref].filter(Boolean).join("/"));
}

function normalizeAssetPath(value: string): string {
  return value.replaceAll("\\", "/").replace(/^\.\/+/, "");
}

function toContextSnippets(file: RetrievedFile): ContextSnippet[] {
  return file.chunks.map((chunk) => ({
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: chunk.content,
    score: chunk.score,
    source:
      chunk.breakdown.testNeighbor > 0 && chunk.breakdown.testNeighbor >= chunk.breakdown.content
        ? "test"
        : chunk.breakdown.dependencyNeighbor > 0 && chunk.breakdown.dependencyNeighbor >= chunk.breakdown.content
          ? "dependency"
          : "chunk",
  }));
}

function testNeighbors(entry: ContextIndexEntry, entries: ContextIndexEntry[]): string[] {
  const subject = pathStem(entry.path);
  const basename = subject.slice(subject.lastIndexOf("/") + 1).toLowerCase();

  return entries
    .filter((candidate) => candidate.path !== entry.path && isTestPath(candidate.path))
    .filter((candidate) => {
      const lowerPath = candidate.path.toLowerCase();
      return lowerPath.includes(basename) || candidate.imports.some((item) => item.includes(subject) || item.includes(basename));
    })
    .map((candidate) => candidate.path);
}

function isTestPath(filePath: string): boolean {
  return /(^|\/)(tests?|__tests__)\//i.test(filePath) || /\.(test|spec)\.[^.]+$/i.test(filePath);
}

function pathStem(filePath: string): string {
  return filePath.replaceAll("\\", "/").replace(/\.[^.]+$/, "").toLowerCase();
}
