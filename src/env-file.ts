import { promises as fs } from "node:fs";
import path from "node:path";

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*=/;

export function envPath(root: string): string {
  return path.join(root, ".env");
}

export function maskSecret(value: string): string {
  if (value.length <= 10) {
    return "*".repeat(value.length);
  }

  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function encodeEnvValue(value: string): string {
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(value)) {
    return value;
  }

  return JSON.stringify(value);
}

export async function upsertEnvValues(filePath: string, values: Record<string, string>): Promise<void> {
  let existing = "";

  try {
    existing = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const pending = new Map(Object.entries(values));
  const lines = existing ? existing.split(/\r?\n/) : [];
  const nextLines = lines.map((line) => {
    if (!KEY_PATTERN.test(line)) {
      return line;
    }

    const key = line.slice(0, line.indexOf("="));
    const value = pending.get(key);
    if (value === undefined) {
      return line;
    }

    pending.delete(key);
    return `${key}=${encodeEnvValue(value)}`;
  });

  for (const [key, value] of pending) {
    nextLines.push(`${key}=${encodeEnvValue(value)}`);
  }

  while (nextLines.length > 0 && nextLines[nextLines.length - 1] === "") {
    nextLines.pop();
  }

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${nextLines.join("\n")}\n`, "utf8");
}
