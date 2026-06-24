import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import fg from "fast-glob";
import type { Ignore } from "ignore";
import type { AppConfig } from "./config.js";
import type { ChatMessage } from "./types.js";

const require = createRequire(import.meta.url);
const createIgnore = require("ignore") as () => Ignore;

const DEFAULT_IGNORE = [
  ".git/**",
  ".naicoder/**",
  "node_modules/**",
  "dist/**",
  "build/**",
  "coverage/**",
  ".env",
  "*.log",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
];

const TEXT_EXTENSIONS = new Set([
  ".c",
  ".cc",
  ".cfg",
  ".conf",
  ".cpp",
  ".cs",
  ".css",
  ".env",
  ".go",
  ".h",
  ".hpp",
  ".html",
  ".java",
  ".js",
  ".json",
  ".jsx",
  ".md",
  ".mjs",
  ".py",
  ".rb",
  ".rs",
  ".sh",
  ".sql",
  ".svelte",
  ".toml",
  ".ts",
  ".tsx",
  ".txt",
  ".vue",
  ".xml",
  ".yaml",
  ".yml",
]);

export interface WorkspaceFile {
  path: string;
  bytes: number;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export async function buildWorkspaceIndex(root: string, limit = 500): Promise<WorkspaceFile[]> {
  const matcher = await loadIgnoreMatcher(root);
  const entries = await fg(["**/*"], {
    cwd: root,
    dot: true,
    onlyFiles: true,
    unique: true,
    ignore: DEFAULT_IGNORE,
  });

  const files: WorkspaceFile[] = [];

  for (const filePath of entries.sort()) {
    if (matcher.ignores(filePath) || !looksTextual(filePath)) {
      continue;
    }

    const absolute = path.join(root, filePath);
    const stat = await fs.stat(absolute);
    files.push({ path: filePath.replaceAll("\\", "/"), bytes: stat.size });

    if (files.length >= limit) {
      break;
    }
  }

  return files;
}

export function formatWorkspaceMap(files: WorkspaceFile[], maxChars = 12000): string {
  if (files.length === 0) {
    return "(workspace has no indexed text files)";
  }

  const lines = files.map((file) => `${file.path} (${file.bytes} bytes)`);
  let output = lines.join("\n");

  if (output.length <= maxChars) {
    return output;
  }

  output = output.slice(0, maxChars);
  return `${output}\n...workspace map truncated; use list_files/search_files for more.`;
}

export function trimMessagesToBudget(messages: ChatMessage[], maxPromptTokens: number): ChatMessage[] {
  const next = messages.map((message) => ({
    ...message,
    content: trimSingleMessage(message.content),
  }));

  while (totalTokens(next) > maxPromptTokens && next.length > 2) {
    next.splice(1, 1);
  }

  if (totalTokens(next) > maxPromptTokens && next.length > 0) {
    const last = next[next.length - 1];
    const allowedChars = Math.max(4000, maxPromptTokens * 4 - totalTokens(next.slice(0, -1)) * 4);
    next[next.length - 1] = { ...last, content: last.content.slice(-allowedChars) };
  }

  return next;
}

export async function writeIndexFile(config: AppConfig): Promise<string> {
  const files = await buildWorkspaceIndex(config.root, 2000);
  const dir = path.join(config.root, ".naicoder");
  const filePath = path.join(dir, "index.json");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify({ generatedAt: new Date().toISOString(), files }, null, 2), "utf8");
  return filePath;
}

function totalTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateTokens(message.content) + 5, 0);
}

function trimSingleMessage(content: string): string {
  const maxChars = 24000;
  if (content.length <= maxChars) {
    return content;
  }

  return `${content.slice(0, 12000)}\n...[middle truncated for context budget]...\n${content.slice(-9000)}`;
}

async function loadIgnoreMatcher(root: string) {
  const matcher = createIgnore().add(DEFAULT_IGNORE);
  const gitignorePath = path.join(root, ".gitignore");

  try {
    matcher.add(await fs.readFile(gitignorePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  return matcher;
}

function looksTextual(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (!ext) {
    return true;
  }

  return TEXT_EXTENSIONS.has(ext);
}
