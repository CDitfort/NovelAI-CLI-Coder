import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { upsertEnvValues } from "../src/env-file.js";

test("upsertEnvValues preserves comments and updates values", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-env-"));
  const file = path.join(dir, ".env");

  try {
    await upsertEnvValues(file, {
      NOVELAI_API_KEY: "first",
      NOVELAI_MODEL: "glm-4-6",
    });
    await upsertEnvValues(file, {
      NOVELAI_API_KEY: "second value",
    });

    const content = await readFile(file, "utf8");
    assert.match(content, /NOVELAI_API_KEY="second value"/);
    assert.match(content, /NOVELAI_MODEL=glm-4-6/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
