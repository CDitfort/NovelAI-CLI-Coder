export type ChunkLanguage =
  | "typescript"
  | "javascript"
  | "markdown"
  | "json"
  | "yaml"
  | "toml"
  | "ini"
  | "text";

export type ChunkKind = "imports" | "symbol" | "markdown-section" | "config-section" | "text-block";

export type SymbolKind = "class" | "enum" | "function" | "interface" | "type" | "variable";

export type ImportKind = "dynamic" | "export" | "import" | "require";

export interface ChunkInput {
  path: string;
  content: string;
}

export interface ChunkOptions {
  maxChunkLines?: number;
  minChunkLines?: number;
  overlapLines?: number;
  includeImportsChunk?: boolean;
}

export interface ExtractedImport {
  source: string;
  specifiers: string[];
  kind: ImportKind;
  startLine: number;
  endLine: number;
  statement: string;
}

export interface ExtractedSymbol {
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  exported: boolean;
  defaultExport: boolean;
  signature: string;
}

export interface TextChunk {
  id: string;
  path: string;
  language: ChunkLanguage;
  kind: ChunkKind;
  startLine: number;
  endLine: number;
  content: string;
  summary: string;
  symbols: ExtractedSymbol[];
  imports: ExtractedImport[];
}

export interface IndexChunk {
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

interface NormalizedChunkOptions {
  maxChunkLines: number;
  minChunkLines: number;
  overlapLines: number;
  includeImportsChunk: boolean;
}

interface SymbolCandidate {
  name: string;
  kind: SymbolKind;
  exported: boolean;
  defaultExport: boolean;
  signature: string;
}

interface RangeChunkInput {
  input: ChunkInput;
  language: ChunkLanguage;
  kind: ChunkKind;
  startLine: number;
  endLine: number;
  summary: string;
  symbols: ExtractedSymbol[];
  imports: ExtractedImport[];
  options: NormalizedChunkOptions;
}

const SCRIPT_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const MARKDOWN_EXTENSIONS = new Set([".markdown", ".md", ".mdx"]);
const JSON_EXTENSIONS = new Set([".json", ".jsonc"]);
const YAML_EXTENSIONS = new Set([".yaml", ".yml"]);
const TOML_EXTENSIONS = new Set([".toml"]);
const INI_EXTENSIONS = new Set([".conf", ".config", ".env", ".ini"]);

const DEFAULT_MAX_CHUNK_LINES = 160;
const DEFAULT_MIN_CHUNK_LINES = 8;
const DEFAULT_OVERLAP_LINES = 4;

export function chunkTextFile(input: ChunkInput, options: ChunkOptions = {}): TextChunk[] {
  const normalizedOptions = normalizeOptions(options);
  const language = detectChunkLanguage(input.path);

  if (input.content.trim().length === 0) {
    return [];
  }

  if (language === "typescript" || language === "javascript") {
    return chunkScriptFile(input, language, normalizedOptions);
  }

  if (language === "markdown") {
    return chunkMarkdownFile(input, language, normalizedOptions);
  }

  if (language === "json" || language === "yaml" || language === "toml" || language === "ini") {
    return chunkConfigFile(input, language, normalizedOptions);
  }

  return chunkPlainTextFile(input, language, normalizedOptions);
}

export function chunkContent(path: string, content: string, options: ChunkOptions = {}): TextChunk[] {
  return chunkTextFile({ path, content }, options);
}

export function chunkFile(filePath: string, content: string, options: ChunkOptions = {}): IndexChunk[] {
  const chunks = chunkTextFile({ path: filePath, content }, options);

  if (chunks.length === 0 && content.trim().length > 0) {
    const lines = splitLines(content);
    return [
      {
        id: makeChunkId(filePath, "text-block", 1, lines.length, "file"),
        path: filePath,
        kind: "file",
        name: getBasename(filePath),
        startLine: 1,
        endLine: lines.length,
        content,
        symbols: extractSymbols(content, filePath),
        imports: extractImports(content, filePath),
        tokenEstimate: estimateTokens(content),
      },
    ];
  }

  return chunks.map((chunk) => ({
    id: chunk.id,
    path: chunk.path,
    kind: toIndexChunkKind(chunk.kind),
    name: chunk.summary,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: chunk.content,
    symbols: chunk.symbols.map((symbol) => symbol.name),
    imports: chunk.imports.map((item) => item.source),
    tokenEstimate: estimateTokens(chunk.content),
  }));
}

export function extractSymbols(content: string, filePath = "unknown.ts"): string[] {
  return extractFileSymbols({ path: filePath, content }).map((symbol) => symbol.name);
}

export function extractImports(content: string, filePath = "unknown.ts"): string[] {
  return extractFileImports({ path: filePath, content }).map((item) => item.source);
}

export function summarizeFile(filePath: string, content: string, symbols = extractSymbols(content, filePath), imports = extractImports(content, filePath)): string {
  const language = detectChunkLanguage(filePath);
  const lines = splitLines(content);
  const parts = [`${language} file with ${lines.length} lines`];

  if (symbols.length > 0) {
    parts.push(`symbols: ${symbols.slice(0, 12).join(", ")}`);
  }

  if (imports.length > 0) {
    parts.push(`imports: ${imports.slice(0, 12).join(", ")}`);
  }

  return parts.join("; ");
}

export function extractFileSymbols(input: ChunkInput): ExtractedSymbol[] {
  const language = detectChunkLanguage(input.path);
  if (language !== "typescript" && language !== "javascript") {
    return [];
  }

  const lines = splitLines(input.content);
  const sanitizedLines = sanitizeCodeLines(lines);
  const braceDepths = computeBraceDepths(sanitizedLines);
  const symbols: ExtractedSymbol[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (braceDepths[lineIndex] !== 0) {
      continue;
    }

    const candidate = matchScriptSymbol(lines[lineIndex]);
    if (!candidate) {
      continue;
    }

    const startLine = expandSymbolStartLine(lines, lineIndex);
    const endLine = findSymbolEndLine(lines, sanitizedLines, braceDepths, lineIndex, candidate);

    symbols.push({
      name: candidate.name,
      kind: candidate.kind,
      startLine,
      endLine,
      exported: candidate.exported,
      defaultExport: candidate.defaultExport,
      signature: candidate.signature,
    });
  }

  return dedupeSymbols(symbols);
}

export function extractFileImports(input: ChunkInput): ExtractedImport[] {
  const language = detectChunkLanguage(input.path);
  if (language !== "typescript" && language !== "javascript") {
    return [];
  }

  const imports: ExtractedImport[] = [];
  const lineStarts = buildLineStarts(input.content);

  collectImportMatches(
    imports,
    input.content,
    lineStarts,
    /\bimport\s+(?:type\s+)?([\s\S]*?)\s+from\s*["']([^"']+)["']\s*;?/g,
    "import",
    2,
  );
  collectImportMatches(imports, input.content, lineStarts, /^\s*import\s*["']([^"']+)["']\s*;?/gm, "import", 1);
  collectImportMatches(
    imports,
    input.content,
    lineStarts,
    /\bexport\s+(?:type\s+)?(?:\*|{[\s\S]*?})\s+from\s*["']([^"']+)["']\s*;?/g,
    "export",
    1,
  );
  collectImportMatches(
    imports,
    input.content,
    lineStarts,
    /(?:\b(?:const|let|var)\s+(?:[A-Za-z_$][\w$]*|\{[\s\S]*?})\s*=\s*)?\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    "require",
    1,
  );
  collectImportMatches(imports, input.content, lineStarts, /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, "dynamic", 1);

  return dedupeImports(imports).sort((a, b) => a.startLine - b.startLine || a.source.localeCompare(b.source));
}

export function detectChunkLanguage(filePath: string): ChunkLanguage {
  const extension = getExtension(filePath);
  const basename = getBasename(filePath).toLowerCase();

  if (TYPESCRIPT_EXTENSIONS.has(extension)) {
    return "typescript";
  }

  if (SCRIPT_EXTENSIONS.has(extension)) {
    return "javascript";
  }

  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return "markdown";
  }

  if (JSON_EXTENSIONS.has(extension)) {
    return "json";
  }

  if (YAML_EXTENSIONS.has(extension)) {
    return "yaml";
  }

  if (TOML_EXTENSIONS.has(extension)) {
    return "toml";
  }

  if (INI_EXTENSIONS.has(extension) || basename.startsWith(".env")) {
    return "ini";
  }

  return "text";
}

function chunkScriptFile(
  input: ChunkInput,
  language: "javascript" | "typescript",
  options: NormalizedChunkOptions,
): TextChunk[] {
  const chunks: TextChunk[] = [];
  const imports = extractFileImports(input);
  const symbols = extractFileSymbols(input);

  if (options.includeImportsChunk && imports.length > 0) {
    const startLine = Math.min(...imports.map((item) => item.startLine));
    const endLine = Math.max(...imports.map((item) => item.endLine));

    chunks.push(
      ...buildRangeChunks({
        input,
        language,
        kind: "imports",
        startLine,
        endLine,
        summary: "imports",
        symbols: [],
        imports,
        options,
      }),
    );
  }

  for (const symbol of symbols) {
    chunks.push(
      ...buildRangeChunks({
        input,
        language,
        kind: "symbol",
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        summary: `${symbol.kind} ${symbol.name}`,
        symbols: [symbol],
        imports: [],
        options,
      }),
    );
  }

  if (chunks.length === 0) {
    return chunkPlainTextFile(input, language, options);
  }

  return chunks.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
}

function chunkMarkdownFile(input: ChunkInput, language: "markdown", options: NormalizedChunkOptions): TextChunk[] {
  const lines = splitLines(input.content);
  const headingStarts: Array<{ line: number; title: string }> = [];

  for (const [index, line] of lines.entries()) {
    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) {
      headingStarts.push({ line: index + 1, title: match[2].trim() });
    }
  }

  if (headingStarts.length === 0) {
    return chunkPlainTextFile(input, language, options);
  }

  const chunks: TextChunk[] = [];
  const ranges: Array<{ startLine: number; endLine: number; summary: string }> = [];

  if (headingStarts[0].line > 1) {
    ranges.push({ startLine: 1, endLine: headingStarts[0].line - 1, summary: "preamble" });
  }

  for (const [index, heading] of headingStarts.entries()) {
    const next = headingStarts[index + 1];
    ranges.push({
      startLine: heading.line,
      endLine: next ? next.line - 1 : lines.length,
      summary: heading.title,
    });
  }

  for (const range of ranges) {
    if (range.startLine > range.endLine || rangeText(lines, range.startLine, range.endLine).trim().length === 0) {
      continue;
    }

    chunks.push(
      ...buildRangeChunks({
        input,
        language,
        kind: "markdown-section",
        startLine: range.startLine,
        endLine: range.endLine,
        summary: range.summary,
        symbols: [],
        imports: [],
        options,
      }),
    );
  }

  return chunks;
}

function chunkConfigFile(
  input: ChunkInput,
  language: "ini" | "json" | "toml" | "yaml",
  options: NormalizedChunkOptions,
): TextChunk[] {
  const lines = splitLines(input.content);
  const boundaryLines = findConfigBoundaryLines(lines, language);

  if (boundaryLines.length === 0) {
    return splitLineRange(input, language, "config-section", 1, lines.length, "config", options);
  }

  const chunks: TextChunk[] = [];

  if (boundaryLines[0].line > 1) {
    chunks.push(
      ...splitLineRange(input, language, "config-section", 1, boundaryLines[0].line - 1, "preamble", options),
    );
  }

  for (const [index, boundary] of boundaryLines.entries()) {
    const next = boundaryLines[index + 1];
    chunks.push(
      ...splitLineRange(
        input,
        language,
        "config-section",
        boundary.line,
        next ? next.line - 1 : lines.length,
        boundary.summary,
        options,
      ),
    );
  }

  return chunks.filter((chunk) => chunk.content.trim().length > 0);
}

function chunkPlainTextFile(input: ChunkInput, language: ChunkLanguage, options: NormalizedChunkOptions): TextChunk[] {
  const lines = splitLines(input.content);
  const chunks: TextChunk[] = [];
  let blockStart = 1;
  let currentLine = 1;

  while (currentLine <= lines.length) {
    const line = lines[currentLine - 1];
    const blockLength = currentLine - blockStart + 1;
    const isBlankBoundary = line.trim().length === 0 && blockLength >= options.minChunkLines;
    const isMaxBoundary = blockLength >= options.maxChunkLines;

    if (isBlankBoundary || isMaxBoundary) {
      chunks.push(...splitLineRange(input, language, "text-block", blockStart, currentLine, "text", options));
      blockStart = currentLine + 1;
    }

    currentLine += 1;
  }

  if (blockStart <= lines.length) {
    chunks.push(...splitLineRange(input, language, "text-block", blockStart, lines.length, "text", options));
  }

  return chunks.filter((chunk) => chunk.content.trim().length > 0);
}

function splitLineRange(
  input: ChunkInput,
  language: ChunkLanguage,
  kind: ChunkKind,
  startLine: number,
  endLine: number,
  summary: string,
  options: NormalizedChunkOptions,
): TextChunk[] {
  return buildRangeChunks({
    input,
    language,
    kind,
    startLine,
    endLine,
    summary,
    symbols: [],
    imports: [],
    options,
  });
}

function buildRangeChunks(rangeInput: RangeChunkInput): TextChunk[] {
  const chunks: TextChunk[] = [];
  const lines = splitLines(rangeInput.input.content);
  const startLine = Math.max(1, rangeInput.startLine);
  const endLine = Math.min(lines.length, rangeInput.endLine);

  if (startLine > endLine) {
    return [];
  }

  let partStart = startLine;
  let partIndex = 1;

  while (partStart <= endLine) {
    const partEnd = Math.min(endLine, partStart + rangeInput.options.maxChunkLines - 1);
    const summary = partIndex === 1 ? rangeInput.summary : `${rangeInput.summary} part ${partIndex}`;

    chunks.push({
      id: makeChunkId(rangeInput.input.path, rangeInput.kind, partStart, partEnd, summary),
      path: rangeInput.input.path,
      language: rangeInput.language,
      kind: rangeInput.kind,
      startLine: partStart,
      endLine: partEnd,
      content: rangeText(lines, partStart, partEnd),
      summary,
      symbols: rangeInput.symbols.filter((symbol) => rangesOverlap(partStart, partEnd, symbol.startLine, symbol.endLine)),
      imports: rangeInput.imports.filter((item) => rangesOverlap(partStart, partEnd, item.startLine, item.endLine)),
    });

    if (partEnd >= endLine) {
      break;
    }

    partStart = Math.max(partEnd + 1 - rangeInput.options.overlapLines, partStart + 1);
    partIndex += 1;
  }

  return chunks;
}

function collectImportMatches(
  imports: ExtractedImport[],
  content: string,
  lineStarts: number[],
  pattern: RegExp,
  kind: ImportKind,
  sourceGroup: number,
): void {
  for (const match of content.matchAll(pattern)) {
    const source = match[sourceGroup];
    if (!source || match.index === undefined) {
      continue;
    }

    const statement = match[0].trim();
    const startLine = lineNumberForIndex(lineStarts, match.index);
    const endLine = lineNumberForIndex(lineStarts, match.index + Math.max(match[0].length - 1, 0));

    imports.push({
      source,
      specifiers: extractImportSpecifiers(statement, kind),
      kind,
      startLine,
      endLine,
      statement,
    });
  }
}

function extractImportSpecifiers(statement: string, kind: ImportKind): string[] {
  if (kind === "dynamic") {
    return [];
  }

  const specifiers = new Set<string>();

  const namespaceMatch = statement.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
  if (namespaceMatch) {
    specifiers.add(namespaceMatch[1]);
  }

  const namedMatch = statement.match(/{([\s\S]*?)}/);
  if (namedMatch) {
    for (const rawSpecifier of namedMatch[1].split(",")) {
      const specifier = rawSpecifier.trim();
      if (!specifier) {
        continue;
      }

      const aliasParts = specifier.split(/\s+as\s+/i);
      const colonParts = aliasParts.at(-1)?.split(/\s*:\s*/);
      const name = colonParts?.at(-1)?.trim();
      if (name) {
        specifiers.add(name);
      }
    }
  }

  const defaultImportMatch = statement.match(/^import\s+(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:,|\s+from\b)/);
  if (defaultImportMatch) {
    specifiers.add(defaultImportMatch[1]);
  }

  const requireTargetMatch = statement.match(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*|\{[\s\S]*?})\s*=\s*require\s*\(/,
  );
  if (requireTargetMatch) {
    const target = requireTargetMatch[1].trim();
    if (target.startsWith("{")) {
      for (const rawSpecifier of target.replace(/[{}]/g, "").split(",")) {
        const name = rawSpecifier.trim().split(/\s*:\s*/).at(-1)?.trim();
        if (name) {
          specifiers.add(name);
        }
      }
    } else {
      specifiers.add(target);
    }
  }

  return [...specifiers];
}

function matchScriptSymbol(line: string): SymbolCandidate | undefined {
  const trimmed = line.trim();

  if (
    trimmed.length === 0 ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("import ")
  ) {
    return undefined;
  }

  const exported = /\bexport\b/.test(trimmed);
  const defaultExport = /\bexport\s+default\b/.test(trimmed);
  const prefix = "(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?";
  const classPrefix = `${prefix}(?:abstract\\s+)?`;

  const functionMatch = trimmed.match(new RegExp(`^${prefix}(?:async\\s+)?function\\s*\\*?\\s*([A-Za-z_$][\\w$]*)?\\b`));
  if (functionMatch) {
    return {
      name: functionMatch[1] ?? "default",
      kind: "function",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  const classMatch = trimmed.match(new RegExp(`^${classPrefix}class\\s+([A-Za-z_$][\\w$]*)?\\b`));
  if (classMatch) {
    return {
      name: classMatch[1] ?? "default",
      kind: "class",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  const interfaceMatch = trimmed.match(new RegExp(`^${prefix}interface\\s+([A-Za-z_$][\\w$]*)\\b`));
  if (interfaceMatch) {
    return {
      name: interfaceMatch[1],
      kind: "interface",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  const typeMatch = trimmed.match(new RegExp(`^${prefix}type\\s+([A-Za-z_$][\\w$]*)\\b`));
  if (typeMatch) {
    return {
      name: typeMatch[1],
      kind: "type",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  const enumMatch = trimmed.match(new RegExp(`^${prefix}(?:const\\s+)?enum\\s+([A-Za-z_$][\\w$]*)\\b`));
  if (enumMatch) {
    return {
      name: enumMatch[1],
      kind: "enum",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  const variableMatch = trimmed.match(new RegExp(`^(?:export\\s+)?(?:declare\\s+)?(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\b`));
  if (variableMatch) {
    if (/\brequire\s*\(/.test(trimmed)) {
      return undefined;
    }

    return {
      name: variableMatch[1],
      kind: "variable",
      exported,
      defaultExport,
      signature: trimmed,
    };
  }

  return undefined;
}

function expandSymbolStartLine(lines: string[], lineIndex: number): number {
  let startIndex = lineIndex;

  while (startIndex > 0) {
    const previous = lines[startIndex - 1].trim();

    if (previous.startsWith("@") || previous.startsWith("//") || previous.startsWith("/**") || previous.startsWith("/*")) {
      startIndex -= 1;
      continue;
    }

    if (previous === "*/") {
      startIndex -= 1;
      while (startIndex > 0 && !lines[startIndex].trim().startsWith("/**")) {
        startIndex -= 1;
      }
      break;
    }

    break;
  }

  return startIndex + 1;
}

function findSymbolEndLine(
  lines: string[],
  sanitizedLines: string[],
  braceDepths: number[],
  lineIndex: number,
  candidate: SymbolCandidate,
): number {
  const startDepth = braceDepths[lineIndex];
  let depth = startDepth;
  let sawBrace = false;

  for (let index = lineIndex; index < sanitizedLines.length; index += 1) {
    const sanitizedLine = sanitizedLines[index];

    for (const character of sanitizedLine) {
      if (character === "{") {
        depth += 1;
        sawBrace = true;
      } else if (character === "}") {
        depth -= 1;
      }
    }

    const trimmed = sanitizedLine.trim();

    if (sawBrace && depth <= startDepth) {
      return index + 1;
    }

    if (!sawBrace && /;\s*$/.test(trimmed)) {
      return index + 1;
    }

    if (!sawBrace && index > lineIndex && braceDepths[index] <= startDepth && matchScriptSymbol(lines[index])) {
      return index;
    }
  }

  if (candidate.kind === "variable" || candidate.kind === "type") {
    return lineIndex + 1;
  }

  return lines.length;
}

function findConfigBoundaryLines(
  lines: string[],
  language: "ini" | "json" | "toml" | "yaml",
): Array<{ line: number; summary: string }> {
  if (language === "json") {
    return [];
  }

  const boundaries: Array<{ line: number; summary: string }> = [];

  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();

    if (language === "ini" || language === "toml") {
      const sectionMatch = trimmed.match(/^\[+([^\]]+)\]+$/);
      if (sectionMatch) {
        boundaries.push({ line: index + 1, summary: sectionMatch[1].trim() });
        continue;
      }
    }

    if (language === "yaml") {
      const keyMatch = line.match(/^([A-Za-z0-9_.-]+):(?:\s|$)/);
      if (keyMatch) {
        boundaries.push({ line: index + 1, summary: keyMatch[1] });
      }
      continue;
    }

    if (language === "ini") {
      const envMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/);
      if (envMatch) {
        boundaries.push({ line: index + 1, summary: envMatch[1] });
      }
    }
  }

  return boundaries;
}

function sanitizeCodeLines(lines: string[]): string[] {
  const sanitizedLines: string[] = [];
  let inBlockComment = false;
  let quote: "'" | '"' | "`" | undefined;
  let escaped = false;

  for (const line of lines) {
    let sanitized = "";

    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      const next = line[index + 1];

      if (inBlockComment) {
        if (character === "*" && next === "/") {
          inBlockComment = false;
          sanitized += "  ";
          index += 1;
        } else {
          sanitized += " ";
        }
        continue;
      }

      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === quote) {
          quote = undefined;
        }

        sanitized += " ";
        continue;
      }

      if (character === "/" && next === "*") {
        inBlockComment = true;
        sanitized += "  ";
        index += 1;
        continue;
      }

      if (character === "/" && next === "/") {
        sanitized += " ".repeat(line.length - index);
        break;
      }

      if (character === "'" || character === '"' || character === "`") {
        quote = character;
        sanitized += " ";
        continue;
      }

      sanitized += character;
    }

    sanitizedLines.push(sanitized);
  }

  return sanitizedLines;
}

function computeBraceDepths(sanitizedLines: string[]): number[] {
  const depths: number[] = [];
  let depth = 0;

  for (const line of sanitizedLines) {
    depths.push(depth);

    for (const character of line) {
      if (character === "{") {
        depth += 1;
      } else if (character === "}") {
        depth = Math.max(0, depth - 1);
      }
    }
  }

  return depths;
}

function dedupeSymbols(symbols: ExtractedSymbol[]): ExtractedSymbol[] {
  const seen = new Set<string>();
  const deduped: ExtractedSymbol[] = [];

  for (const symbol of symbols.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name))) {
    const key = `${symbol.name}:${symbol.kind}:${symbol.startLine}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(symbol);
  }

  return deduped;
}

function dedupeImports(imports: ExtractedImport[]): ExtractedImport[] {
  const seen = new Set<string>();
  const deduped: ExtractedImport[] = [];

  for (const item of imports) {
    const key = `${item.kind}:${item.source}:${item.startLine}:${item.statement}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(item);
  }

  return deduped;
}

function normalizeOptions(options: ChunkOptions): NormalizedChunkOptions {
  const maxChunkLines = clampInteger(options.maxChunkLines ?? DEFAULT_MAX_CHUNK_LINES, 16, 2000);
  const minChunkLines = clampInteger(options.minChunkLines ?? DEFAULT_MIN_CHUNK_LINES, 1, maxChunkLines);
  const maxOverlap = Math.max(0, Math.floor(maxChunkLines / 3));

  return {
    maxChunkLines,
    minChunkLines,
    overlapLines: clampInteger(options.overlapLines ?? DEFAULT_OVERLAP_LINES, 0, maxOverlap),
    includeImportsChunk: options.includeImportsChunk ?? true,
  };
}

function toIndexChunkKind(kind: ChunkKind): IndexChunk["kind"] {
  if (kind === "symbol") {
    return "symbol";
  }

  if (kind === "markdown-section" || kind === "config-section") {
    return "section";
  }

  return "snippet";
}

function estimateTokens(content: string): number {
  return Math.ceil(content.length / 4);
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, Math.floor(value)));
}

function buildLineStarts(content: string): number[] {
  const starts = [0];

  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "\n") {
      starts.push(index + 1);
    }
  }

  return starts;
}

function lineNumberForIndex(lineStarts: number[], index: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  let answer = 0;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lineStarts[middle] <= index) {
      answer = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return answer + 1;
}

function splitLines(content: string): string[] {
  return content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
}

function rangeText(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, endLine).join("\n");
}

function rangesOverlap(leftStart: number, leftEnd: number, rightStart: number, rightEnd: number): boolean {
  return leftStart <= rightEnd && rightStart <= leftEnd;
}

function getExtension(filePath: string): string {
  const basename = getBasename(filePath);
  const dotIndex = basename.lastIndexOf(".");
  return dotIndex <= 0 ? "" : basename.slice(dotIndex).toLowerCase();
}

function getBasename(filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

function makeChunkId(filePath: string, kind: ChunkKind, startLine: number, endLine: number, label: string): string {
  const normalizedPath = filePath.replaceAll("\\", "/");
  const normalizedLabel = label
    .toLowerCase()
    .replace(/[^a-z0-9_$.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return `${normalizedPath}:${kind}:${normalizedLabel || "chunk"}:${startLine}-${endLine}`;
}
