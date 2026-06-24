import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { buildWorkspaceIndex, estimateTokens } from "../context.js";
import { chunkTextFile, extractFileImports, extractFileSymbols, type ChunkKind } from "./chunker.js";
import type { ContextChunk, ContextEngineOptions, ContextIndex, ContextIndexEntry, ContextProfile } from "./types.js";

const INDEX_VERSION = 2;
const DEFAULT_INDEX_FILE = ".naicoder/context-index.json";

export async function ensureContextIndex(
  options: ContextEngineOptions,
  profile: ContextProfile,
): Promise<{ index: ContextIndex; indexPath: string }> {
  const indexPath = path.join(options.root, DEFAULT_INDEX_FILE);
  const shouldPersist = options.persistIndex === true;
  const previous = shouldPersist ? await readExistingIndex(indexPath, options.root) : undefined;
  const previousByPath = new Map(previous?.files.map((entry) => [entry.path, entry]) ?? []);
  const files = await buildWorkspaceIndex(options.root, options.maxFiles ?? profile.maxFiles);
  const entries: ContextIndexEntry[] = [];

  for (const file of files) {
    const absolute = path.join(options.root, file.path);
    const stat = await fs.stat(absolute);
    const old = previousByPath.get(file.path);

    if (old && old.mtimeMs === stat.mtimeMs && old.bytes === stat.size) {
      entries.push(old);
      continue;
    }

    const content = await readTextPrefix(absolute, options.maxFileBytes ?? profile.maxFileBytes);
    if (content === undefined) {
      continue;
    }

    const symbols = extractFileSymbols({ path: file.path, content }).map((symbol) => symbol.name);
    const imports = extractFileImports({ path: file.path, content }).map((item) => item.source);
    const chunks = chunkTextFile({ path: file.path, content }).map((chunk): ContextChunk => ({
      id: chunk.id,
      path: chunk.path,
      kind: toContextChunkKind(chunk.kind),
      name: chunk.symbols[0]?.name ?? chunk.summary,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      content: chunk.content,
      symbols: chunk.symbols.map((symbol) => symbol.name),
      imports: chunk.imports.map((item) => item.source),
      tokenEstimate: estimateTokens(chunk.content),
    }));
    entries.push({
      path: file.path,
      bytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sha256: sha256(content),
      truncated: stat.size > Buffer.byteLength(content, "utf8"),
      symbols,
      imports,
      summary: summarizeFile(file.path, content, symbols, imports),
      chunks,
    });
  }

  const index: ContextIndex = {
    version: INDEX_VERSION,
    generatedAt: new Date().toISOString(),
    root: options.root,
    files: entries,
  };

  if (shouldPersist) {
    await fs.mkdir(path.dirname(indexPath), { recursive: true });
    await fs.writeFile(indexPath, JSON.stringify(index, null, 2), "utf8");
  }

  return { index, indexPath };
}

export async function writeContextIndexFile(options: ContextEngineOptions, profile: ContextProfile): Promise<string> {
  const { indexPath } = await ensureContextIndex(options, profile);
  return indexPath;
}

async function readExistingIndex(indexPath: string, root: string): Promise<ContextIndex | undefined> {
  try {
    const parsed = JSON.parse(await fs.readFile(indexPath, "utf8")) as ContextIndex;
    if (parsed.version !== INDEX_VERSION || parsed.root !== root) {
      return undefined;
    }

    return parsed;
  } catch {
    return undefined;
  }
}

async function readTextPrefix(filePath: string, maxBytes: number): Promise<string | undefined> {
  try {
    const handle = await fs.open(filePath, "r");
    try {
      const buffer = Buffer.alloc(maxBytes);
      const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
      const content = buffer.subarray(0, bytesRead).toString("utf8");
      return content.includes("\u0000") ? undefined : content;
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function toContextChunkKind(kind: ChunkKind): ContextChunk["kind"] {
  if (kind === "symbol") {
    return "symbol";
  }

  if (kind === "text-block") {
    return "file";
  }

  return "section";
}

function summarizeFile(filePath: string, content: string, symbols: string[], imports: string[]): string {
  const firstContentLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const parts = [
    path.posix.basename(filePath),
    symbols.length > 0 ? `symbols: ${symbols.slice(0, 8).join(", ")}` : "",
    imports.length > 0 ? `imports: ${imports.slice(0, 8).join(", ")}` : "",
    firstContentLine ? `starts: ${firstContentLine.slice(0, 160)}` : "",
  ].filter(Boolean);

  return parts.join("; ");
}
