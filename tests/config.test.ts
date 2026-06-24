import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  DEFAULT_CONTENT_MAX_OUTPUT_TOKENS,
  DEFAULT_CONTENT_MIN_P,
  DEFAULT_CONTENT_TEMPERATURE,
  DEFAULT_CONTENT_TOP_P,
  loadConfig,
} from "../src/config.js";

const CONFIG_ENV_KEYS = [
  "NOVELAI_MODEL",
  "NOVELAI_CODE_MODEL",
  "NOVELAI_CONTENT_MODEL",
  "NOVELAI_CONTENT_TEMPERATURE",
  "NOVELAI_CONTENT_TOP_P",
  "NOVELAI_CONTENT_MIN_P",
  "NOVELAI_CONTENT_MAX_OUTPUT",
  "NOVELAI_CONTENT_MAX_OUTPUT_TOKENS",
  "NAICODER_CONTENT_MAX_OUTPUT_TOKENS",
  "NAICODER_REQUEST_TIMEOUT_MS",
  "NAICODER_REQUEST_RETRIES",
  "NAICODER_MODEL_STEP_RETRIES",
  "NAICODER_MODEL_STEP_RETRY_DELAY_MS",
];

test("loadConfig exposes routed model defaults and content settings", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-config-"));

  try {
    await withConfigEnv({}, async () => {
      const config = loadConfig(dir);

      assert.equal(config.model, "glm-4-6");
      assert.equal(config.codeModel, "glm-4-6");
      assert.equal(config.contentModel, "xialong-v1");
      assert.deepEqual(config.contentSettings, {
        maxOutputTokens: DEFAULT_CONTENT_MAX_OUTPUT_TOKENS,
        temperature: DEFAULT_CONTENT_TEMPERATURE,
        topP: DEFAULT_CONTENT_TOP_P,
        minP: DEFAULT_CONTENT_MIN_P,
      });
      assert.equal(config.contentMaxOutputTokens, config.contentSettings.maxOutputTokens);
      assert.equal(config.contentTemperature, config.contentSettings.temperature);
      assert.equal(config.contentTopP, config.contentSettings.topP);
      assert.equal(config.contentMinP, config.contentSettings.minP);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadConfig preserves NOVELAI_MODEL as the code model fallback", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-config-"));

  try {
    await withConfigEnv({ NOVELAI_MODEL: "legacy-code-model" }, async () => {
      const config = loadConfig(dir);

      assert.equal(config.model, "legacy-code-model");
      assert.equal(config.codeModel, "legacy-code-model");
      assert.equal(config.contentModel, "xialong-v1");
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadConfig reads content model and sampling env overrides", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-config-"));

  try {
    await withConfigEnv(
      {
        NOVELAI_MODEL: "legacy-code-model",
        NOVELAI_CODE_MODEL: "routed-code-model",
        NOVELAI_CONTENT_MODEL: "routed-content-model",
        NOVELAI_CONTENT_TEMPERATURE: "0.8",
        NOVELAI_CONTENT_TOP_P: "0.92",
        NOVELAI_CONTENT_MIN_P: "0.04",
        NOVELAI_CONTENT_MAX_OUTPUT: "1900",
      },
      async () => {
        const config = loadConfig(dir);

        assert.equal(config.model, "routed-code-model");
        assert.equal(config.codeModel, "routed-code-model");
        assert.equal(config.contentModel, "routed-content-model");
        assert.deepEqual(config.contentSettings, {
          maxOutputTokens: 1900,
          temperature: 0.8,
          topP: 0.92,
          minP: 0.04,
        });
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadConfig reads model-step retry env overrides", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-code-config-"));

  try {
    await withConfigEnv(
      {
        NAICODER_MODEL_STEP_RETRIES: "5",
        NAICODER_MODEL_STEP_RETRY_DELAY_MS: "250",
        NAICODER_REQUEST_TIMEOUT_MS: "45000",
        NAICODER_REQUEST_RETRIES: "2",
      },
      async () => {
        const config = loadConfig(dir);

        assert.equal(config.modelStepRetries, 5);
        assert.equal(config.modelStepRetryDelayMs, 250);
        assert.equal(config.requestTimeoutMs, 45000);
        assert.equal(config.requestRetries, 2);
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function withConfigEnv(env: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const previous = new Map(CONFIG_ENV_KEYS.map((key) => [key, process.env[key]]));

  for (const key of CONFIG_ENV_KEYS) {
    delete process.env[key];
  }

  Object.assign(process.env, env);

  try {
    await fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}
