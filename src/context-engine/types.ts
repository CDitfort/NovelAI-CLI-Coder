export type ContextProfileName = "fast" | "edit" | "deep" | "review";

export interface ContextProfile {
  name: ContextProfileName;
  contextBudgetTokens: number;
  maxFiles: number;
  maxFileBytes: number;
  maxChunks: number;
  dependencyDepth: number;
  includeTests: boolean;
  includeSummaries: boolean;
  requireCritique: boolean;
}

export const CONTEXT_PROFILES: Record<ContextProfileName, ContextProfile> = {
  fast: {
    name: "fast",
    contextBudgetTokens: 4000,
    maxFiles: 800,
    maxFileBytes: 100_000,
    maxChunks: 8,
    dependencyDepth: 0,
    includeTests: false,
    includeSummaries: true,
    requireCritique: false,
  },
  edit: {
    name: "edit",
    contextBudgetTokens: 8000,
    maxFiles: 1200,
    maxFileBytes: 180_000,
    maxChunks: 16,
    dependencyDepth: 1,
    includeTests: true,
    includeSummaries: true,
    requireCritique: false,
  },
  deep: {
    name: "deep",
    contextBudgetTokens: 14000,
    maxFiles: 2500,
    maxFileBytes: 260_000,
    maxChunks: 28,
    dependencyDepth: 2,
    includeTests: true,
    includeSummaries: true,
    requireCritique: true,
  },
  review: {
    name: "review",
    contextBudgetTokens: 10000,
    maxFiles: 1800,
    maxFileBytes: 220_000,
    maxChunks: 24,
    dependencyDepth: 1,
    includeTests: true,
    includeSummaries: true,
    requireCritique: true,
  },
};

export interface ContextEngineOptions {
  root: string;
  budgetTokens?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  profile?: ContextProfileName;
  persistIndex?: boolean;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface ContextSnippet {
  startLine: number;
  endLine: number;
  content: string;
  score: number;
  source: "chunk" | "summary" | "dependency" | "test" | "metadata";
}

export interface ContextFileCandidate {
  path: string;
  bytes: number;
  score: number;
  reasons: string[];
  snippets: ContextSnippet[];
  symbols: string[];
  imports: string[];
  summary: string;
  truncated: boolean;
}

export interface ContextTelemetry {
  profile: ContextProfileName;
  queryTerms: string[];
  candidateFiles: number;
  selectedFiles: number;
  selectedChunks: number;
  dependencyExpansions: number;
  testExpansions: number;
  tokenCounter: "novelai" | "heuristic";
  tokenEstimate: number;
  budgetTokens: number;
}

export interface ContextPack {
  text: string;
  tokenEstimate: number;
  budgetTokens: number;
  files: ContextFileCandidate[];
  telemetry: ContextTelemetry;
  critiquePrompt?: string;
}

export interface ContextChunk {
  id: string;
  path: string;
  kind: "symbol" | "section" | "file" | "snippet";
  name?: string;
  startLine: number;
  endLine: number;
  content: string;
  symbols: string[];
  imports: string[];
  tokenEstimate: number;
}

export interface ContextIndexEntry {
  path: string;
  bytes: number;
  mtimeMs: number;
  sha256: string;
  truncated: boolean;
  symbols: string[];
  imports: string[];
  summary: string;
  chunks: ContextChunk[];
}

export interface ContextIndex {
  version: 2;
  generatedAt: string;
  root: string;
  files: ContextIndexEntry[];
}

export interface RetrievedContext {
  candidates: ContextFileCandidate[];
  telemetry: Pick<
    ContextTelemetry,
    "queryTerms" | "candidateFiles" | "dependencyExpansions" | "testExpansions" | "selectedChunks"
  >;
}

export interface EmbeddingReranker {
  rerank(query: string, candidates: ContextFileCandidate[]): Promise<ContextFileCandidate[]>;
}

export function resolveContextProfile(name: string | undefined, budgetTokens?: number): ContextProfile {
  const profileName = isContextProfileName(name) ? name : "edit";
  const base = CONTEXT_PROFILES[profileName];

  return {
    ...base,
    contextBudgetTokens: budgetTokens ?? base.contextBudgetTokens,
  };
}

function isContextProfileName(value: string | undefined): value is ContextProfileName {
  return value === "fast" || value === "edit" || value === "deep" || value === "review";
}
