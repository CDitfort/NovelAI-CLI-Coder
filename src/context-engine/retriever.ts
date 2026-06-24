import path from "node:path";
import type {
  ContextFileCandidate,
  ContextIndex,
  ContextIndexEntry,
  ContextProfile,
  ContextSnippet,
  EmbeddingReranker,
  RetrievedContext,
} from "./types.js";

const DEFAULT_CHUNK_LINES = 80;
const DEFAULT_CHUNK_OVERLAP = 12;
const DEFAULT_MAX_FILES = 20;
const DEFAULT_MAX_CHUNKS = 40;
const DEFAULT_RERANK_CANDIDATES = 240;

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "and",
  "any",
  "are",
  "can",
  "code",
  "does",
  "for",
  "from",
  "has",
  "have",
  "how",
  "into",
  "like",
  "make",
  "need",
  "our",
  "out",
  "please",
  "project",
  "should",
  "that",
  "the",
  "this",
  "to",
  "use",
  "want",
  "we",
  "what",
  "when",
  "where",
  "with",
  "work",
]);

export interface RetrieverFile {
  path: string;
  bytes?: number;
  content?: string;
  symbols?: readonly string[];
  imports?: readonly string[];
  dependencies?: readonly string[];
  testNeighbors?: readonly string[];
  chunks?: readonly RetrieverChunkInput[];
}

export interface RetrieverChunkInput {
  id?: string;
  startLine?: number;
  endLine?: number;
  content: string;
  symbols?: readonly string[];
  imports?: readonly string[];
}

export interface RetrieverOptions {
  maxFiles?: number;
  maxChunks?: number;
  includeZeroScore?: boolean;
  dependencyDepth?: number;
  includeTests?: boolean;
  chunkLineCount?: number;
  chunkOverlapLines?: number;
  maxTermOccurrences?: number;
  rerankCandidateLimit?: number;
  weights?: Partial<RetrieverWeights>;
  reranker?: RetrieverReranker;
}

export interface RetrieverWeights {
  explicitPath: number;
  pathBasenameTerm: number;
  pathTerm: number;
  symbolExact: number;
  symbolTerm: number;
  contentTerm: number;
  dependencyNeighbor: number;
  testNeighbor: number;
  rerankScore: number;
}

export interface RetrievalQuery {
  raw: string;
  terms: string[];
  symbolHints: string[];
  explicitPaths: string[];
}

export interface RetrievalScoreBreakdown {
  explicitPath: number;
  path: number;
  symbol: number;
  content: number;
  dependencyNeighbor: number;
  testNeighbor: number;
  rerank: number;
  total: number;
}

export interface RetrievedFile {
  id: string;
  path: string;
  bytes?: number;
  score: number;
  breakdown: RetrievalScoreBreakdown;
  reasons: string[];
  matchedTerms: string[];
  symbols: string[];
  imports: string[];
  dependencies: string[];
  chunks: RetrievedChunk[];
}

export interface RetrievedChunk {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
  breakdown: RetrievalScoreBreakdown;
  reasons: string[];
  matchedTerms: string[];
}

export interface RetrievalResult {
  query: RetrievalQuery;
  files: RetrievedFile[];
  chunks: RetrievedChunk[];
}

export interface RetrieverPathLike {
  path: string;
  basename?: string;
}

export interface RerankRequest {
  query: RetrievalQuery;
  candidates: RerankCandidate[];
}

export interface RerankCandidate {
  id: string;
  kind: "file" | "chunk";
  path: string;
  startLine?: number;
  endLine?: number;
  content: string;
  score: number;
  reasons: string[];
  matchedTerms: string[];
  breakdown: RetrievalScoreBreakdown;
}

export interface RerankAdjustment {
  id: string;
  score?: number;
  boost?: number;
  reason?: string;
}

export type RetrieverReranker = (request: RerankRequest) => Promise<readonly RerankAdjustment[]> | readonly RerankAdjustment[];

const DEFAULT_WEIGHTS: RetrieverWeights = {
  explicitPath: 220,
  pathBasenameTerm: 18,
  pathTerm: 10,
  symbolExact: 34,
  symbolTerm: 12,
  contentTerm: 4,
  dependencyNeighbor: 18,
  testNeighbor: 22,
  rerankScore: 28,
};

type MutableBreakdown = Omit<RetrievalScoreBreakdown, "total">;

interface MutableScore {
  breakdown: MutableBreakdown;
  reasons: Set<string>;
  matchedTerms: Set<string>;
}

interface MaterializedFile {
  path: string;
  lowerPath: string;
  basename: string;
  bytes?: number;
  content: string;
  lowerContent: string;
  symbols: string[];
  imports: string[];
  dependencies: string[];
  testNeighbors: string[];
  chunks: MaterializedChunk[];
}

interface MaterializedChunk {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  lowerContent: string;
  symbols: string[];
  imports: string[];
}

interface ScoredFile {
  file: MaterializedFile;
  score: MutableScore;
}

interface ScoredChunk {
  chunk: MaterializedChunk;
  score: MutableScore;
}

export function retrieveContext(
  queryText: string,
  files: readonly RetrieverFile[],
  options?: RetrieverOptions,
): Promise<RetrievalResult>;
export function retrieveContext(
  queryText: string,
  index: ContextIndex,
  profile: ContextProfile,
  reranker?: EmbeddingReranker,
): Promise<RetrievedContext>;
export async function retrieveContext(
  queryText: string,
  input: readonly RetrieverFile[] | ContextIndex,
  optionsOrProfile: RetrieverOptions | ContextProfile = {},
  reranker?: EmbeddingReranker,
): Promise<RetrievalResult | RetrievedContext> {
  if (isContextIndex(input)) {
    return retrieveIndexedContext(queryText, input, optionsOrProfile as ContextProfile, reranker);
  }

  return retrieveFileContext(queryText, input, optionsOrProfile as RetrieverOptions);
}

async function retrieveFileContext(
  queryText: string,
  files: readonly RetrieverFile[],
  options: RetrieverOptions = {},
): Promise<RetrievalResult> {
  const weights: RetrieverWeights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const materialized = materializeFiles(files, options);
  const query = analyzeRetrievalQuery(queryText, materialized);
  const fileScores = new Map<string, ScoredFile>();
  const chunkScores = new Map<string, ScoredChunk>();
  const chunksByPath = new Map<string, ScoredChunk[]>();

  for (const file of materialized) {
    const fileScore = scoreFile(file, query, weights, options);
    fileScores.set(file.path, { file, score: fileScore });

    const scoredChunks: ScoredChunk[] = [];
    for (const chunk of file.chunks) {
      const chunkScore = scoreChunk(file, chunk, query, weights, options);
      const scoredChunk = { chunk, score: chunkScore };
      chunkScores.set(chunk.id, scoredChunk);
      scoredChunks.push(scoredChunk);
    }
    chunksByPath.set(file.path, scoredChunks);
  }

  const seedPaths = new Set(
    [...fileScores.values()].filter(({ score }) => totalScore(score.breakdown) > 0).map(({ file }) => file.path),
  );
  const dependencyDepth = options.dependencyDepth ?? 1;
  if (dependencyDepth > 0 && weights.dependencyNeighbor > 0) {
    applyDependencyNeighborScores(materialized, fileScores, chunksByPath, seedPaths, weights, dependencyDepth);
  }
  if ((options.includeTests ?? true) && weights.testNeighbor > 0) {
    applyTestNeighborScores(materialized, fileScores, chunksByPath, seedPaths, weights);
  }

  if (options.reranker) {
    const candidates = buildRerankCandidates(materialized, fileScores, chunkScores, options.rerankCandidateLimit);
    const adjustments = await options.reranker({ query, candidates });
    applyRerankAdjustments(adjustments, fileScores, chunkScores, weights);
  }

  const allChunks = [...chunkScores.values()].map(toRetrievedChunk);
  const selectedChunks = allChunks
    .filter((chunk) => options.includeZeroScore || chunk.score > 0)
    .sort(compareChunks)
    .slice(0, options.maxChunks ?? DEFAULT_MAX_CHUNKS);
  const selectedChunkIds = new Set(selectedChunks.map((chunk) => chunk.id));

  const selectedFiles = [...fileScores.values()]
    .map((entry) => toRetrievedFile(entry, chunksByPath.get(entry.file.path) ?? [], selectedChunkIds, options.includeZeroScore))
    .filter((file) => options.includeZeroScore || file.score > 0 || file.chunks.length > 0)
    .sort(compareFiles)
    .slice(0, options.maxFiles ?? DEFAULT_MAX_FILES);

  return {
    query,
    files: selectedFiles,
    chunks: selectedChunks,
  };
}

export function analyzeRetrievalQuery(
  queryText: string,
  files: readonly RetrieverPathLike[] = [],
): RetrievalQuery {
  const materializedPaths = files.map((file) => ({
    path: normalizeWorkspacePath(file.path),
    basename: file.basename ?? path.posix.basename(normalizeWorkspacePath(file.path)).toLowerCase(),
  }));

  return {
    raw: queryText,
    terms: extractQueryTerms(queryText),
    symbolHints: extractSymbolHints(queryText),
    explicitPaths: findExplicitPaths(queryText, materializedPaths),
  };
}

export function extractQueryTerms(queryText: string): string[] {
  const terms = new Set<string>();
  const rawTerms = queryText
    .replace(/[`"'()[\]{}<>]/g, " ")
    .split(/[^A-Za-z0-9_$./-]+/)
    .map((term) => term.trim())
    .filter(Boolean);

  for (const rawTerm of rawTerms) {
    for (const piece of splitIdentifier(rawTerm)) {
      if (piece.length > 2 && !STOP_WORDS.has(piece)) {
        terms.add(piece);
      }
    }
  }

  return [...terms].slice(0, 100);
}

export function extractSymbolHints(queryText: string): string[] {
  const hints = new Set<string>();
  const identifiers = queryText.match(/[A-Za-z_$][\w$]*/g) ?? [];

  for (const identifier of identifiers) {
    const lower = identifier.toLowerCase();
    if (identifier.length > 2 && !STOP_WORDS.has(lower)) {
      hints.add(identifier);
    }
  }

  return [...hints].slice(0, 100);
}

export function buildLineChunks(
  filePath: string,
  content: string,
  chunkLineCount = DEFAULT_CHUNK_LINES,
  chunkOverlapLines = DEFAULT_CHUNK_OVERLAP,
): RetrieverChunkInput[] {
  const lines = content.split(/\r?\n/);
  const lineCount = Math.max(1, chunkLineCount);
  const overlap = Math.min(Math.max(0, chunkOverlapLines), lineCount - 1);
  const step = Math.max(1, lineCount - overlap);
  const chunks: RetrieverChunkInput[] = [];

  for (let startIndex = 0; startIndex < lines.length; startIndex += step) {
    const endIndex = Math.min(lines.length, startIndex + lineCount);
    const startLine = startIndex + 1;
    const endLine = endIndex;
    chunks.push({
      id: `${filePath}:${startLine}-${endLine}`,
      startLine,
      endLine,
      content: lines.slice(startIndex, endIndex).join("\n"),
    });

    if (endIndex >= lines.length) {
      break;
    }
  }

  return chunks;
}

function materializeFiles(files: readonly RetrieverFile[], options: RetrieverOptions): MaterializedFile[] {
  return files.map((file) => {
    const filePath = normalizeWorkspacePath(file.path);
    const suppliedChunks = file.chunks?.map((chunk) => normalizeChunk(filePath, chunk));
    const content = file.content ?? suppliedChunks?.map((chunk) => chunk.content).join("\n") ?? "";
    const generatedChunks = suppliedChunks ?? buildLineChunks(filePath, content, options.chunkLineCount, options.chunkOverlapLines).map(
      (chunk) => normalizeChunk(filePath, chunk),
    );
    const symbols = uniqueStrings([...(file.symbols ?? []), ...extractSymbols(content)]);
    const imports = uniqueStrings([...(file.imports ?? []), ...extractImports(content)]);

    return {
      path: filePath,
      lowerPath: filePath.toLowerCase(),
      basename: path.posix.basename(filePath).toLowerCase(),
      bytes: file.bytes,
      content,
      lowerContent: content.toLowerCase(),
      symbols,
      imports,
      dependencies: uniqueStrings(file.dependencies ?? []).map(normalizeWorkspacePath),
      testNeighbors: uniqueStrings(file.testNeighbors ?? []).map(normalizeWorkspacePath),
      chunks: generatedChunks,
    };
  });
}

function normalizeChunk(filePath: string, chunk: RetrieverChunkInput): MaterializedChunk {
  const startLine = chunk.startLine ?? 1;
  const endLine = chunk.endLine ?? Math.max(startLine, startLine + chunk.content.split(/\r?\n/).length - 1);
  const id = chunk.id ? `${filePath}#${chunk.id}` : `${filePath}:${startLine}-${endLine}`;
  const symbols = uniqueStrings([...(chunk.symbols ?? []), ...extractSymbols(chunk.content)]);
  const imports = uniqueStrings([...(chunk.imports ?? []), ...extractImports(chunk.content)]);

  return {
    id,
    path: filePath,
    startLine,
    endLine,
    content: chunk.content,
    lowerContent: chunk.content.toLowerCase(),
    symbols,
    imports,
  };
}

function scoreFile(
  file: MaterializedFile,
  query: RetrievalQuery,
  weights: RetrieverWeights,
  options: RetrieverOptions,
): MutableScore {
  const score = createMutableScore();

  scorePath(file, query, weights, score, 1);
  scoreSymbols(file.symbols, query, weights, score, 1);
  scoreContent(file.lowerContent, query, weights, score, options, 1);
  scoreDesignMemory(file, query, score, 1);

  return score;
}

function scoreChunk(
  file: MaterializedFile,
  chunk: MaterializedChunk,
  query: RetrievalQuery,
  weights: RetrieverWeights,
  options: RetrieverOptions,
): MutableScore {
  const score = createMutableScore();
  const symbols = uniqueStrings([...chunk.symbols, ...file.symbols]);

  scorePath(file, query, weights, score, 0.45);
  scoreSymbols(symbols, query, weights, score, 1);
  scoreContent(chunk.lowerContent, query, weights, score, options, 1.25);
  scoreDesignMemory(file, query, score, 0.65);

  return score;
}

function scorePath(
  file: Pick<MaterializedFile, "path" | "lowerPath" | "basename">,
  query: RetrievalQuery,
  weights: RetrieverWeights,
  score: MutableScore,
  scale: number,
): void {
  if (query.explicitPaths.includes(file.path)) {
    score.breakdown.explicitPath += weights.explicitPath * scale;
    score.reasons.add("explicit-path");
  }

  for (const term of query.terms) {
    if (!file.lowerPath.includes(term)) {
      continue;
    }

    const amount = (file.basename.includes(term) ? weights.pathBasenameTerm : weights.pathTerm) * scale;
    score.breakdown.path += amount;
    score.reasons.add(`path:${term}`);
    score.matchedTerms.add(term);
  }
}

function scoreSymbols(
  symbols: readonly string[],
  query: RetrievalQuery,
  weights: RetrieverWeights,
  score: MutableScore,
  scale: number,
): void {
  const normalizedSymbols = symbols.map((symbol) => ({
    raw: symbol,
    normalized: normalizeSymbol(symbol),
    terms: splitIdentifier(symbol),
  }));
  const exactMatches = new Set<string>();

  for (const hint of query.symbolHints) {
    const normalizedHint = normalizeSymbol(hint);
    if (!normalizedHint) {
      continue;
    }

    const matched = normalizedSymbols.find((symbol) => symbol.normalized === normalizedHint);
    if (!matched || exactMatches.has(normalizedHint)) {
      continue;
    }

    exactMatches.add(normalizedHint);
    score.breakdown.symbol += weights.symbolExact * scale;
    score.reasons.add(`symbol:${matched.raw}`);
    score.matchedTerms.add(hint);
  }

  for (const term of query.terms) {
    const matched = normalizedSymbols.find((symbol) => symbol.terms.includes(term) || symbol.normalized.includes(term));
    if (!matched) {
      continue;
    }

    score.breakdown.symbol += weights.symbolTerm * scale;
    score.reasons.add(`symbol-term:${term}`);
    score.matchedTerms.add(term);
  }
}

function scoreContent(
  lowerContent: string,
  query: RetrievalQuery,
  weights: RetrieverWeights,
  score: MutableScore,
  options: RetrieverOptions,
  scale: number,
): void {
  const maxOccurrences = Math.max(1, options.maxTermOccurrences ?? 12);

  for (const term of query.terms) {
    const occurrences = countOccurrences(lowerContent, term);
    if (occurrences === 0) {
      continue;
    }

    score.breakdown.content += Math.min(occurrences, maxOccurrences) * weights.contentTerm * scale;
    score.reasons.add(`content:${term}`);
    score.matchedTerms.add(term);
  }
}

function scoreDesignMemory(
  file: Pick<MaterializedFile, "path" | "basename">,
  query: RetrievalQuery,
  score: MutableScore,
  scale: number,
): void {
  if (!isDesignMemoryPath(file.path) || !isFrontendDesignQuery(query.raw)) {
    return;
  }

  score.breakdown.path += 42 * scale;
  score.reasons.add("design-memory");
}

function applyDependencyNeighborScores(
  files: readonly MaterializedFile[],
  fileScores: Map<string, ScoredFile>,
  chunksByPath: Map<string, ScoredChunk[]>,
  seedPaths: Set<string>,
  weights: RetrieverWeights,
  maxDepth: number,
): void {
  const edges = buildDependencyEdges(files);
  const incoming = new Map<string, Set<string>>();

  for (const [sourcePath, targets] of edges) {
    for (const targetPath of targets) {
      const sources = incoming.get(targetPath) ?? new Set<string>();
      sources.add(sourcePath);
      incoming.set(targetPath, sources);
    }
  }

  const applied = new Set<string>();

  for (const seedPath of seedPaths) {
    const queue: Array<{ path: string; depth: number; reasonPrefix: string }> = [
      ...[...(edges.get(seedPath) ?? [])].map((filePath) => ({
        path: filePath,
        depth: 1,
        reasonPrefix: "dependency-of",
      })),
      ...[...(incoming.get(seedPath) ?? [])].map((filePath) => ({
        path: filePath,
        depth: 1,
        reasonPrefix: "dependent-on",
      })),
    ];
    const visited = new Set<string>([seedPath]);

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || visited.has(current.path) || current.depth > maxDepth) {
        continue;
      }

      visited.add(current.path);
      const amount = weights.dependencyNeighbor / current.depth;

      addNeighborBoost(
        current.path,
        "dependencyNeighbor",
        amount,
        `${current.reasonPrefix}:${seedPath}`,
        fileScores,
        chunksByPath,
        applied,
      );

      if (current.depth >= maxDepth) {
        continue;
      }

      for (const dependencyPath of edges.get(current.path) ?? []) {
        queue.push({ path: dependencyPath, depth: current.depth + 1, reasonPrefix: "dependency-of" });
      }
      for (const dependentPath of incoming.get(current.path) ?? []) {
        queue.push({ path: dependentPath, depth: current.depth + 1, reasonPrefix: "dependent-on" });
      }
    }
  }
}

function applyTestNeighborScores(
  files: readonly MaterializedFile[],
  fileScores: Map<string, ScoredFile>,
  chunksByPath: Map<string, ScoredChunk[]>,
  seedPaths: Set<string>,
  weights: RetrieverWeights,
): void {
  const testEdges = buildTestEdges(files);
  const applied = new Set<string>();

  for (const seedPath of seedPaths) {
    for (const neighborPath of testEdges.get(seedPath) ?? []) {
      if (neighborPath !== seedPath) {
        addNeighborBoost(
          neighborPath,
          "testNeighbor",
          weights.testNeighbor,
          `test-neighbor:${seedPath}`,
          fileScores,
          chunksByPath,
          applied,
        );
      }
    }
  }
}

async function retrieveIndexedContext(
  queryText: string,
  index: ContextIndex,
  profile: ContextProfile,
  reranker?: EmbeddingReranker,
): Promise<RetrievedContext> {
  const files = index.files.map(indexEntryToRetrieverFile);
  const retrieval = await retrieveFileContext(queryText, files, {
    maxFiles: Math.min(profile.maxFiles, 160),
    maxChunks: Math.max(profile.maxChunks * 4, profile.maxChunks),
    dependencyDepth: profile.dependencyDepth,
    includeTests: profile.includeTests,
    weights: {
      dependencyNeighbor: profile.dependencyDepth > 0 ? DEFAULT_WEIGHTS.dependencyNeighbor : 0,
      testNeighbor: profile.includeTests ? DEFAULT_WEIGHTS.testNeighbor : 0,
    },
  });
  const entriesByPath = new Map(index.files.map((entry) => [normalizeWorkspacePath(entry.path), entry]));
  let candidates = retrieval.files.map((file) => retrievedFileToCandidate(file, entriesByPath.get(file.path), profile));

  if (reranker) {
    candidates = await reranker.rerank(queryText, candidates);
  }

  return {
    candidates,
    telemetry: {
      queryTerms: retrieval.query.terms,
      candidateFiles: candidates.length,
      selectedChunks: candidates.reduce((sum, candidate) => sum + candidate.snippets.length, 0),
      dependencyExpansions: candidates.filter((candidate) =>
        candidate.reasons.some((reason) => reason.startsWith("dependency-of:") || reason.startsWith("dependent-on:")),
      ).length,
      testExpansions: candidates.filter((candidate) =>
        candidate.reasons.some((reason) => reason.startsWith("test-neighbor:")),
      ).length,
    },
  };
}

function indexEntryToRetrieverFile(entry: ContextIndexEntry): RetrieverFile {
  return {
    path: entry.path,
    bytes: entry.bytes,
    symbols: entry.symbols,
    imports: entry.imports,
    dependencies: entry.imports,
    content: entry.chunks.map((chunk) => chunk.content).join("\n"),
    chunks: entry.chunks.map((chunk) => ({
      id: chunk.id,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      content: chunk.content,
      symbols: chunk.symbols,
      imports: chunk.imports,
    })),
  };
}

function retrievedFileToCandidate(
  file: RetrievedFile,
  entry: ContextIndexEntry | undefined,
  profile: ContextProfile,
): ContextFileCandidate {
  const snippetLimit = Math.max(1, profile.maxChunks);
  const source = snippetSourceForFile(file);
  const snippets = file.chunks.slice(0, snippetLimit).map((chunk) => retrievedChunkToSnippet(chunk, source));

  return {
    path: file.path,
    bytes: entry?.bytes ?? file.bytes ?? 0,
    score: file.score,
    reasons: file.reasons,
    snippets,
    symbols: entry?.symbols ?? file.symbols,
    imports: entry?.imports ?? file.imports,
    summary: profile.includeSummaries ? (entry?.summary ?? "") : "",
    truncated: entry?.truncated ?? false,
  };
}

function retrievedChunkToSnippet(chunk: RetrievedChunk, source: ContextSnippet["source"]): ContextSnippet {
  return {
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: numberLines(chunk.content, chunk.startLine),
    score: chunk.score,
    source,
  };
}

function snippetSourceForFile(file: RetrievedFile): ContextSnippet["source"] {
  if (file.breakdown.testNeighbor > 0 && file.breakdown.content === 0 && file.breakdown.symbol === 0) {
    return "test";
  }

  if (file.breakdown.dependencyNeighbor > 0 && file.breakdown.content === 0 && file.breakdown.symbol === 0) {
    return "dependency";
  }

  if (file.breakdown.explicitPath > 0 && file.breakdown.content === 0 && file.breakdown.symbol === 0) {
    return "metadata";
  }

  return "chunk";
}

function isContextIndex(value: readonly RetrieverFile[] | ContextIndex): value is ContextIndex {
  if (Array.isArray(value) || typeof value !== "object" || value === null) {
    return false;
  }

  return Array.isArray((value as { files?: unknown }).files);
}

function numberLines(content: string, startLine: number): string {
  return content
    .split(/\r?\n/)
    .map((line, index) => `${startLine + index}: ${line}`)
    .join("\n");
}

function addNeighborBoost(
  targetPath: string,
  kind: "dependencyNeighbor" | "testNeighbor",
  amount: number,
  reason: string,
  fileScores: Map<string, ScoredFile>,
  chunksByPath: Map<string, ScoredChunk[]>,
  applied: Set<string>,
): void {
  const key = `${kind}:${targetPath}:${reason}`;
  if (applied.has(key)) {
    return;
  }
  applied.add(key);

  const fileScore = fileScores.get(targetPath)?.score;
  if (!fileScore) {
    return;
  }

  fileScore.breakdown[kind] += amount;
  fileScore.reasons.add(reason);

  const chunk = bestChunkForNeighbor(chunksByPath.get(targetPath) ?? []);
  if (chunk) {
    chunk.score.breakdown[kind] += amount * 0.7;
    chunk.score.reasons.add(reason);
  }
}

function buildDependencyEdges(files: readonly MaterializedFile[]): Map<string, Set<string>> {
  const knownPaths = new Map(files.map((file) => [file.path.toLowerCase(), file.path]));
  const edges = new Map<string, Set<string>>();

  for (const file of files) {
    const targets = new Set<string>();
    const specs = [...file.imports, ...file.dependencies];

    for (const spec of specs) {
      const resolved = resolveDependencyPath(file.path, spec, knownPaths);
      if (resolved) {
        targets.add(resolved);
      }
    }

    edges.set(file.path, targets);
  }

  return edges;
}

function resolveDependencyPath(sourcePath: string, specifier: string, knownPaths: Map<string, string>): string | undefined {
  const cleaned = specifier.replace(/[?#].*$/, "").replaceAll("\\", "/").trim();
  if (!cleaned) {
    return undefined;
  }

  const candidates: string[] = [];

  if (cleaned.startsWith(".")) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), cleaned));
    candidates.push(base);
    candidates.push(...dependencyPathVariants(base));
  } else {
    const normalized = normalizeWorkspacePath(cleaned);
    candidates.push(normalized);
    candidates.push(...dependencyPathVariants(normalized));
  }

  for (const candidate of candidates) {
    const resolved = knownPaths.get(candidate.toLowerCase());
    if (resolved) {
      return resolved;
    }
  }

  return undefined;
}

function dependencyPathVariants(base: string): string[] {
  const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".py", ".go", ".rs"];
  const variants: string[] = [];

  if (path.posix.extname(base)) {
    return variants;
  }

  for (const ext of extensions) {
    variants.push(`${base}${ext}`);
    variants.push(`${base}/index${ext}`);
  }

  return variants;
}

function buildTestEdges(files: readonly MaterializedFile[]): Map<string, Set<string>> {
  const edges = new Map<string, Set<string>>();
  const knownPaths = new Map(files.map((file) => [file.path.toLowerCase(), file.path]));
  const bySubject = new Map<string, MaterializedFile[]>();

  for (const file of files) {
    edges.set(file.path, new Set<string>());

    for (const neighbor of file.testNeighbors) {
      const resolved = knownPaths.get(neighbor.toLowerCase());
      if (resolved) {
        edges.get(file.path)?.add(resolved);
        const reverse = edges.get(resolved) ?? new Set<string>();
        reverse.add(file.path);
        edges.set(resolved, reverse);
      }
    }

    const subject = testSubject(file.path);
    if (!subject) {
      continue;
    }

    const group = bySubject.get(subject) ?? [];
    group.push(file);
    bySubject.set(subject, group);
  }

  for (const group of bySubject.values()) {
    const tests = group.filter((file) => isTestPath(file.path));
    const sources = group.filter((file) => !isTestPath(file.path));

    for (const testFile of tests) {
      for (const sourceFile of sources) {
        edges.get(testFile.path)?.add(sourceFile.path);
        edges.get(sourceFile.path)?.add(testFile.path);
      }
    }
  }

  return edges;
}

function bestChunkForNeighbor(chunks: readonly ScoredChunk[]): ScoredChunk | undefined {
  return [...chunks].sort((a, b) => totalScore(b.score.breakdown) - totalScore(a.score.breakdown) || a.chunk.startLine - b.chunk.startLine)[0];
}

function buildRerankCandidates(
  files: readonly MaterializedFile[],
  fileScores: Map<string, ScoredFile>,
  chunkScores: Map<string, ScoredChunk>,
  limit = DEFAULT_RERANK_CANDIDATES,
): RerankCandidate[] {
  const fileCandidates = files.map((file) => {
    const score = fileScores.get(file.path)?.score ?? createMutableScore();
    return {
      id: fileId(file.path),
      kind: "file" as const,
      path: file.path,
      content: previewContent(file.content),
      score: totalScore(score.breakdown),
      reasons: [...score.reasons],
      matchedTerms: [...score.matchedTerms],
      breakdown: finalizeBreakdown(score.breakdown),
    };
  });
  const chunkCandidates = [...chunkScores.values()].map(({ chunk, score }) => ({
    id: chunk.id,
    kind: "chunk" as const,
    path: chunk.path,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: previewContent(chunk.content),
    score: totalScore(score.breakdown),
    reasons: [...score.reasons],
    matchedTerms: [...score.matchedTerms],
    breakdown: finalizeBreakdown(score.breakdown),
  }));

  return [...fileCandidates, ...chunkCandidates]
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit);
}

function applyRerankAdjustments(
  adjustments: readonly RerankAdjustment[],
  fileScores: Map<string, ScoredFile>,
  chunkScores: Map<string, ScoredChunk>,
  weights: RetrieverWeights,
): void {
  for (const adjustment of adjustments) {
    const score = scoreForAdjustment(adjustment.id, fileScores, chunkScores);
    if (!score) {
      continue;
    }

    const boost =
      typeof adjustment.boost === "number"
        ? adjustment.boost
        : typeof adjustment.score === "number"
          ? adjustment.score * weights.rerankScore
          : 0;

    if (!Number.isFinite(boost) || boost === 0) {
      continue;
    }

    score.breakdown.rerank += boost;
    score.reasons.add(adjustment.reason ? `rerank:${adjustment.reason}` : "rerank");
  }
}

function scoreForAdjustment(
  id: string,
  fileScores: Map<string, ScoredFile>,
  chunkScores: Map<string, ScoredChunk>,
): MutableScore | undefined {
  if (id.startsWith("file:")) {
    return fileScores.get(id.slice("file:".length))?.score;
  }

  return chunkScores.get(id)?.score;
}

function toRetrievedFile(
  entry: ScoredFile,
  chunks: readonly ScoredChunk[],
  selectedChunkIds: Set<string>,
  includeZeroScore = false,
): RetrievedFile {
  const fileChunks = chunks
    .map(toRetrievedChunk)
    .filter((chunk) => selectedChunkIds.has(chunk.id) && (includeZeroScore || chunk.score > 0))
    .sort(compareChunks);

  return {
    id: fileId(entry.file.path),
    path: entry.file.path,
    bytes: entry.file.bytes,
    score: totalScore(entry.score.breakdown),
    breakdown: finalizeBreakdown(entry.score.breakdown),
    reasons: [...entry.score.reasons].sort(),
    matchedTerms: [...entry.score.matchedTerms].sort(),
    symbols: entry.file.symbols,
    imports: entry.file.imports,
    dependencies: entry.file.dependencies,
    chunks: fileChunks,
  };
}

function toRetrievedChunk(entry: ScoredChunk): RetrievedChunk {
  return {
    id: entry.chunk.id,
    path: entry.chunk.path,
    startLine: entry.chunk.startLine,
    endLine: entry.chunk.endLine,
    content: entry.chunk.content,
    score: totalScore(entry.score.breakdown),
    breakdown: finalizeBreakdown(entry.score.breakdown),
    reasons: [...entry.score.reasons].sort(),
    matchedTerms: [...entry.score.matchedTerms].sort(),
  };
}

function createMutableScore(): MutableScore {
  return {
    breakdown: {
      explicitPath: 0,
      path: 0,
      symbol: 0,
      content: 0,
      dependencyNeighbor: 0,
      testNeighbor: 0,
      rerank: 0,
    },
    reasons: new Set<string>(),
    matchedTerms: new Set<string>(),
  };
}

function finalizeBreakdown(breakdown: MutableBreakdown): RetrievalScoreBreakdown {
  return {
    ...breakdown,
    total: totalScore(breakdown),
  };
}

function totalScore(breakdown: MutableBreakdown): number {
  return (
    breakdown.explicitPath +
    breakdown.path +
    breakdown.symbol +
    breakdown.content +
    breakdown.dependencyNeighbor +
    breakdown.testNeighbor +
    breakdown.rerank
  );
}

function compareFiles(a: RetrievedFile, b: RetrievedFile): number {
  return b.score - a.score || a.path.localeCompare(b.path);
}

function compareChunks(a: RetrievedChunk, b: RetrievedChunk): number {
  return b.score - a.score || a.path.localeCompare(b.path) || a.startLine - b.startLine;
}

function findExplicitPaths(queryText: string, files: readonly Pick<MaterializedFile, "path" | "basename">[]): string[] {
  const normalizedQuery = queryText.replaceAll("\\", "/").toLowerCase();
  const pathHints = new Set(
    [
      ...(queryText.match(/[A-Za-z0-9_.-]+(?:[\\/][A-Za-z0-9_.-]+)+/g) ?? []),
      ...(queryText.match(/\b[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}\b/g) ?? []),
    ].map((hint) => normalizeWorkspacePath(hint).toLowerCase()),
  );
  const explicit = new Set<string>();

  for (const file of files) {
    const lowerPath = file.path.toLowerCase();
    if (normalizedQuery.includes(lowerPath) || pathHints.has(lowerPath) || pathHints.has(file.basename)) {
      explicit.add(file.path);
    }
  }

  return [...explicit].sort();
}

function extractSymbols(content: string): string[] {
  const symbols = new Set<string>();
  const patterns = [
    /^\s*export\s+(?:async\s+)?(?:function|class|interface|type|const|let|var|enum)\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
    /^\s*(?:public|private|protected)?\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*[:{]/gm,
    /^\s*(?:def|class)\s+([A-Za-z_][\w]*)/gm,
  ];

  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      if (match[1]) {
        symbols.add(match[1]);
      }
    }
  }

  return [...symbols];
}

function extractImports(content: string): string[] {
  const imports = new Set<string>();
  const patterns = [
    /^\s*import\s+.*?\s+from\s+["']([^"']+)["']/gm,
    /^\s*import\s+["']([^"']+)["']/gm,
    /^\s*const\s+.*?=\s+require\(["']([^"']+)["']\)/gm,
    /^\s*from\s+([\w.]+)\s+import\s+/gm,
    /^\s*import\s+([\w.]+)/gm,
  ];

  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      if (match[1]) {
        imports.add(match[1]);
      }
    }
  }

  return [...imports];
}

function splitIdentifier(value: string): string[] {
  const normalized = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[./_$-]+/g, " ")
    .toLowerCase();

  return normalized.split(/\s+/).filter(Boolean);
}

function normalizeSymbol(value: string): string {
  return value.replace(/[^\w$]+/g, "").toLowerCase();
}

function normalizeWorkspacePath(filePath: string): string {
  return path.posix.normalize(filePath.replaceAll("\\", "/")).replace(/^\.\//, "");
}

function isDesignMemoryPath(filePath: string): boolean {
  const normalized = normalizeWorkspacePath(filePath).toLowerCase();
  return normalized === "design.md" || normalized.endsWith("/design.md") || normalized.endsWith("/.naicoder/design-plan.json");
}

function isFrontendDesignQuery(queryText: string): boolean {
  return /\b(?:homepage|home\s*page|hero|layout|design|style|css|visual|modern|premium|polished|section|typography|font|line-height|spacing|responsive|website|frontend|front\s*end|html)\b/i.test(
    queryText,
  );
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) {
    return 0;
  }

  let count = 0;
  let index = haystack.indexOf(needle);

  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }

  return count;
}

function isTestPath(filePath: string): boolean {
  const lowerPath = filePath.toLowerCase();
  return /(^|\/)(__tests__|tests?|spec)\//.test(lowerPath) || /\.(test|spec)\.[^/.]+$/.test(lowerPath);
}

function testSubject(filePath: string): string | undefined {
  const normalized = normalizeWorkspacePath(filePath).toLowerCase();
  const withoutExtension = normalized.replace(/\.[^/.]+$/, "");
  const basename = path.posix.basename(withoutExtension).replace(/\.(test|spec)$/, "");
  const subject = basename === "index" ? path.posix.basename(path.posix.dirname(withoutExtension)) : basename;
  const compact = subject.replace(/[^a-z0-9]/g, "");

  return compact.length > 0 ? compact : undefined;
}

function fileId(filePath: string): string {
  return `file:${filePath}`;
}

function previewContent(content: string): string {
  return content.length <= 4000 ? content : `${content.slice(0, 4000)}\n...[retriever preview truncated]`;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }

    unique.push(value);
    seen.add(value);
  }

  return unique;
}
