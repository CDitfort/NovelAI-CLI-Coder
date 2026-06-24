import path from "node:path";
import dotenv from "dotenv";
import { envPath } from "./env-file.js";
import type { ContextProfileName } from "./context-engine/types.js";

export const DEFAULT_BASE_URL = "https://text.novelai.net";
export const DEFAULT_CODE_MODEL = "glm-4-6";
export const DEFAULT_CONTENT_MODEL = "xialong-v1";
export const DEFAULT_MODEL = DEFAULT_CODE_MODEL;
export const DEFAULT_CONTEXT_TOKENS = 28672;
export const DEFAULT_PROMPT_TOKENS = 22000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 1600;
export const DEFAULT_CONTENT_MAX_OUTPUT_TOKENS = 1800;
export const DEFAULT_CONTEXT_ENGINE_TOKENS = 8000;
export const DEFAULT_CONTEXT_PROFILE: ContextProfileName = "edit";
export const DEFAULT_SESSION_DIR = ".naicoder/sessions";
export const DEFAULT_SESSION_MAX_FIELD_CHARS = 20000;
export const DEFAULT_TEMPERATURE = 0.1;
export const DEFAULT_TOP_P = 0.9;
export const DEFAULT_MIN_P = 0.02;
export const DEFAULT_CONTENT_TEMPERATURE = 0.7;
export const DEFAULT_CONTENT_TOP_P = 0.95;
export const DEFAULT_CONTENT_MIN_P = 0.02;
export const DEFAULT_CONTENT_MAX_OUTPUT = DEFAULT_CONTENT_MAX_OUTPUT_TOKENS;
export const DEFAULT_MODEL_STEP_RETRIES = 3;
export const DEFAULT_MODEL_STEP_RETRY_DELAY_MS = 1000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 45000;
export const DEFAULT_REQUEST_RETRIES = 1;
export const DEFAULT_IMAGE_BASE_URL = "https://image.novelai.net";
export const DEFAULT_IMAGE_MODEL = "nai-diffusion-4-5-full";
export const DEFAULT_IMAGE_OUTPUT_DIR = "assets/generated";
export const DEFAULT_IMAGE_WIDTH = 1024;
export const DEFAULT_IMAGE_HEIGHT = 1024;
export const DEFAULT_IMAGE_STEPS = 28;
export const DEFAULT_IMAGE_SCALE = 5.5;
export const DEFAULT_IMAGE_CFG_RESCALE = 0.1;
export const DEFAULT_IMAGE_SAMPLER = "k_euler_ancestral";
export const DEFAULT_IMAGE_FORMAT = "png";

export interface ContentSettings {
  maxOutputTokens: number;
  temperature: number;
  topP: number;
  minP: number;
}

export interface AppConfig {
  root: string;
  apiKey?: string;
  baseUrl: string;
  model: string;
  codeModel: string;
  contentModel: string;
  contextTokens: number;
  promptTokens: number;
  maxOutputTokens: number;
  contentMaxOutputTokens: number;
  contextEngineTokens: number;
  contextProfile: ContextProfileName;
  recordSessions: boolean;
  sessionDir: string;
  sessionMaxFieldChars: number;
  temperature: number;
  topP: number;
  topK?: number;
  minP: number;
  contentTemperature: number;
  contentTopP: number;
  contentMinP: number;
  contentSettings: ContentSettings;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
  imageBaseUrl: string;
  imageModel: string;
  imageOutputDir: string;
  allowImageGeneration: boolean;
  imageWidth: number;
  imageHeight: number;
  imageSteps: number;
  imageScale: number;
  imageCfgRescale: number;
  imageSampler: string;
  imageFormat: "png" | "webp";
  imageQualityToggle: boolean;
  requestTimeoutMs: number;
  requestRetries: number;
  modelStepRetries: number;
  modelStepRetryDelayMs: number;
}

export function loadConfig(root = process.cwd()): AppConfig {
  const resolvedRoot = path.resolve(root);
  dotenv.config({ path: envPath(resolvedRoot), override: false });

  const contextTokens = parsePositiveInt(process.env.NAICODER_CONTEXT_TOKENS, DEFAULT_CONTEXT_TOKENS);
  const maxOutputTokens = Math.min(
    2048,
    parsePositiveInt(process.env.NAICODER_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS),
  );
  const contentMaxOutputTokens = Math.min(
    2048,
    parsePositiveInt(
      firstNonEmpty(
        process.env.NOVELAI_CONTENT_MAX_OUTPUT,
        process.env.NOVELAI_CONTENT_MAX_OUTPUT_TOKENS,
        process.env.NAICODER_CONTENT_MAX_OUTPUT_TOKENS,
      ),
      DEFAULT_CONTENT_MAX_OUTPUT_TOKENS,
    ),
  );
  const promptTokens = Math.min(
    contextTokens - maxOutputTokens - 200,
    parsePositiveInt(process.env.NAICODER_PROMPT_TOKENS, DEFAULT_PROMPT_TOKENS),
  );
  const contextEngineTokens = Math.min(
    Math.max(1000, promptTokens - 6000),
    parsePositiveInt(process.env.NAICODER_CONTEXT_ENGINE_TOKENS, DEFAULT_CONTEXT_ENGINE_TOKENS),
  );
  const sessionDir = path.resolve(
    resolvedRoot,
    process.env.NAICODER_SESSION_DIR?.trim() || DEFAULT_SESSION_DIR,
  );
  const imageOutputDir = path.resolve(
    resolvedRoot,
    process.env.NAICODER_IMAGE_OUTPUT_DIR?.trim() || DEFAULT_IMAGE_OUTPUT_DIR,
  );
  const legacyModel = process.env.NOVELAI_MODEL?.trim();
  const codeModel = process.env.NOVELAI_CODE_MODEL?.trim() || legacyModel || DEFAULT_CODE_MODEL;
  const contentTemperature = parseNumber(process.env.NOVELAI_CONTENT_TEMPERATURE, DEFAULT_CONTENT_TEMPERATURE);
  const contentTopP = parseNumber(process.env.NOVELAI_CONTENT_TOP_P, DEFAULT_CONTENT_TOP_P);
  const contentMinP = parseNumber(process.env.NOVELAI_CONTENT_MIN_P, DEFAULT_CONTENT_MIN_P);
  const contentSettings: ContentSettings = {
    maxOutputTokens: contentMaxOutputTokens,
    temperature: contentTemperature,
    topP: contentTopP,
    minP: contentMinP,
  };

  return {
    root: resolvedRoot,
    apiKey: process.env.NOVELAI_API_KEY?.trim() || undefined,
    baseUrl: trimTrailingSlash(process.env.NOVELAI_BASE_URL?.trim() || DEFAULT_BASE_URL),
    model: codeModel,
    codeModel,
    contentModel: process.env.NOVELAI_CONTENT_MODEL?.trim() || DEFAULT_CONTENT_MODEL,
    contextTokens,
    promptTokens,
    maxOutputTokens,
    contentMaxOutputTokens,
    contextEngineTokens,
    contextProfile: parseContextProfileName(process.env.NAICODER_CONTEXT_PROFILE),
    recordSessions: parseBoolean(process.env.NAICODER_RECORD_SESSIONS, false),
    sessionDir,
    sessionMaxFieldChars: parsePositiveInt(
      process.env.NAICODER_SESSION_MAX_FIELD_CHARS,
      DEFAULT_SESSION_MAX_FIELD_CHARS,
    ),
    temperature: parseNumber(process.env.NOVELAI_TEMPERATURE, DEFAULT_TEMPERATURE),
    topP: parseNumber(process.env.NOVELAI_TOP_P, DEFAULT_TOP_P),
    topK: parseOptionalPositiveInt(process.env.NOVELAI_TOP_K),
    minP: parseNumber(process.env.NOVELAI_MIN_P, DEFAULT_MIN_P),
    contentTemperature,
    contentTopP,
    contentMinP,
    contentSettings,
    frequencyPenalty: parseOptionalNumber(process.env.NOVELAI_FREQUENCY_PENALTY),
    presencePenalty: parseOptionalNumber(process.env.NOVELAI_PRESENCE_PENALTY),
    seed: parseOptionalPositiveInt(process.env.NOVELAI_SEED),
    imageBaseUrl: trimTrailingSlash(process.env.NOVELAI_IMAGE_BASE_URL?.trim() || DEFAULT_IMAGE_BASE_URL),
    imageModel: process.env.NOVELAI_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL,
    imageOutputDir,
    allowImageGeneration: parseBoolean(process.env.NAICODER_ALLOW_IMAGE_GENERATION, false),
    imageWidth: parsePositiveInt(process.env.NAICODER_IMAGE_WIDTH, DEFAULT_IMAGE_WIDTH),
    imageHeight: parsePositiveInt(process.env.NAICODER_IMAGE_HEIGHT, DEFAULT_IMAGE_HEIGHT),
    imageSteps: parsePositiveInt(process.env.NAICODER_IMAGE_STEPS, DEFAULT_IMAGE_STEPS),
    imageScale: parseNumber(process.env.NAICODER_IMAGE_SCALE, DEFAULT_IMAGE_SCALE),
    imageCfgRescale: parseNumber(process.env.NAICODER_IMAGE_CFG_RESCALE, DEFAULT_IMAGE_CFG_RESCALE),
    imageSampler: process.env.NAICODER_IMAGE_SAMPLER?.trim() || DEFAULT_IMAGE_SAMPLER,
    imageFormat: parseImageFormat(process.env.NAICODER_IMAGE_FORMAT),
    imageQualityToggle: parseBoolean(process.env.NAICODER_IMAGE_QUALITY_TAGS, true),
    requestTimeoutMs: Math.min(
      parsePositiveInt(process.env.NAICODER_REQUEST_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS),
      300000,
    ),
    requestRetries: Math.min(parsePositiveInt(process.env.NAICODER_REQUEST_RETRIES, DEFAULT_REQUEST_RETRIES), 5),
    modelStepRetries: Math.min(parseNonNegativeInt(process.env.NAICODER_MODEL_STEP_RETRIES, DEFAULT_MODEL_STEP_RETRIES), 8),
    modelStepRetryDelayMs: Math.min(
      parsePositiveInt(process.env.NAICODER_MODEL_STEP_RETRY_DELAY_MS, DEFAULT_MODEL_STEP_RETRY_DELAY_MS),
      30000,
    ),
  };
}

export function requireApiKey(config: AppConfig): string {
  if (!config.apiKey) {
    throw new Error("NOVELAI_API_KEY is not set. Run `nai-code login` first.");
  }

  return config.apiKey;
}

export function authHeader(apiKey: string): string {
  return apiKey.toLowerCase().startsWith("bearer ") ? apiKey : `Bearer ${apiKey}`;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => value?.trim());
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseOptionalPositiveInt(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseOptionalNumber(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseContextProfileName(value: string | undefined): ContextProfileName {
  const normalized = value?.trim().toLowerCase();

  return normalized === "fast" || normalized === "deep" || normalized === "review" || normalized === "edit"
    ? normalized
    : DEFAULT_CONTEXT_PROFILE;
}

function parseImageFormat(value: string | undefined): "png" | "webp" {
  const normalized = value?.trim().toLowerCase();
  return normalized === "webp" ? "webp" : "png";
}
