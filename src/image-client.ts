import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { authHeader } from "./config.js";

export const NOVELAI_IMAGE_GENERATE_ENDPOINT = "https://image.novelai.net/ai/generate-image";
export const NOVELAI_IMAGE_MODEL_V45_FULL = "nai-diffusion-4-5-full";

export const V45_FULL_NEGATIVE_PROMPT_PRESETS = {
  none: "",
  heavy:
    "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page",
  light:
    "lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page",
  furry_focus:
    "{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic",
  human_focus:
    "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy",
} as const;

export type NovelAIImageFormat = "png" | "webp";
export type NovelAINegativePromptPreset = keyof typeof V45_FULL_NEGATIVE_PROMPT_PRESETS;
export type NovelAIImageFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface NovelAIImagePayloadOptions {
  prompt: string;
  negativePrompt?: string;
  negativePromptPreset?: NovelAINegativePromptPreset;
  model?: string;
  action?: "generate" | string;
  format?: NovelAIImageFormat;
  width?: number;
  height?: number;
  nSamples?: number;
  sampler?: "k_euler_ancestral" | "k_dpmpp_2m" | string;
  steps?: number;
  scale?: number;
  cfgRescale?: number;
  qualityToggle?: boolean;
  seed?: number;
  ucPreset?: number;
  extraParameters?: Record<string, unknown>;
}

export interface NovelAIImageGenerationOptions extends NovelAIImagePayloadOptions {
  signal?: AbortSignal;
}

export interface NovelAIImageGeneratePayload {
  input: string;
  model: string;
  action: string;
  parameters: Record<string, unknown>;
}

export interface NovelAIImageClientConfig {
  apiKey?: string;
  endpoint?: string;
  fetch?: NovelAIImageFetch;
}

export interface ExtractedNovelAIImage {
  filename: string;
  mimeType: "image/png" | "image/webp";
  bytes: Uint8Array;
}

export interface ZipImageExtractionOptions {
  maxEntries?: number;
  maxImageBytes?: number;
  maxTotalImageBytes?: number;
}

export interface SaveNovelAIImagesOptions {
  prefix?: string;
}

export class NovelAIImageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = "NovelAIImageError";
  }
}

export class NovelAIImageClient {
  private readonly endpoint: string;
  private readonly fetchImpl: NovelAIImageFetch;

  constructor(private readonly config: NovelAIImageClientConfig) {
    this.endpoint = config.endpoint ?? NOVELAI_IMAGE_GENERATE_ENDPOINT;
    this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
  }

  requestPreview(options: NovelAIImagePayloadOptions): { endpoint: string; payload: NovelAIImageGeneratePayload } {
    return {
      endpoint: this.endpoint,
      payload: buildNovelAIImagePayload(options),
    };
  }

  async generateImages(options: NovelAIImageGenerationOptions): Promise<ExtractedNovelAIImage[]> {
    const { signal, ...payloadOptions } = options;
    const payload = buildNovelAIImagePayload(payloadOptions);

    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok) {
      throw await this.toError(response, "NovelAI image generation failed");
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!isZipLikeResponse(response, bytes)) {
      throw responseBodyError(bytes, response.status, "NovelAI image generation returned a non-zip response");
    }

    const images = extractImagesFromZip(bytes);
    if (images.length === 0) {
      throw new NovelAIImageError("NovelAI image generation response did not contain png or webp images", response.status);
    }

    return images;
  }

  async generateAndSave(
    options: NovelAIImageGenerationOptions,
    outputDir: string,
    saveOptions: SaveNovelAIImagesOptions = {},
  ): Promise<string[]> {
    const images = await this.generateImages(options);
    return saveNovelAIImages(images, outputDir, saveOptions);
  }

  private headers(): Record<string, string> {
    if (!this.config.apiKey) {
      throw new Error("NOVELAI_API_KEY is not set.");
    }

    return {
      Authorization: authHeader(this.config.apiKey),
      Accept: "application/zip, application/octet-stream",
      "Content-Type": "application/json",
    };
  }

  private async toError(response: Response, fallback: string): Promise<NovelAIImageError> {
    const body = await response.text();
    let message = fallback;

    try {
      const parsed = JSON.parse(body) as { message?: string; error?: string; statusCode?: number };
      message = parsed.message ?? parsed.error ?? message;
      if (parsed.statusCode && !message.includes(String(parsed.statusCode))) {
        message = `${parsed.statusCode}: ${message}`;
      }
    } catch {
      if (body.trim()) {
        message = `${message}: ${body.slice(0, 300)}`;
      }
    }

    return new NovelAIImageError(message, response.status, body);
  }
}

export function buildNovelAIImagePayload(options: NovelAIImagePayloadOptions): NovelAIImageGeneratePayload {
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new Error("NovelAI image prompt is required.");
  }

  const format = options.format ?? "png";
  const width = positiveInt(options.width ?? 1024, "width");
  const height = positiveInt(options.height ?? 1024, "height");
  const nSamples = positiveInt(options.nSamples ?? 1, "nSamples");
  const sampler = options.sampler ?? "k_euler_ancestral";
  const negativePrompt = resolveNegativePrompt(options.negativePromptPreset ?? "heavy", options.negativePrompt);

  const parameters = pruneUndefined({
    params_version: 3,
    width,
    height,
    scale: finiteNumber(options.scale ?? 5, "scale"),
    sampler,
    steps: positiveInt(options.steps ?? 28, "steps"),
    n_samples: nSamples,
    ucPreset: options.ucPreset ?? 0,
    qualityToggle: options.qualityToggle ?? true,
    format,
    dynamic_thresholding: false,
    controlnet_strength: 1,
    legacy: false,
    add_original_image: true,
    cfg_rescale: finiteNumber(options.cfgRescale ?? 0, "cfgRescale"),
    noise_schedule: "karras",
    legacy_v3_extend: false,
    skip_cfg_above_sigma: null,
    use_coords: false,
    legacy_uc: false,
    normalize_reference_strength_multiple: true,
    inpaintImg2ImgStrength: 1,
    characterPrompts: [],
    v4_prompt: {
      caption: {
        base_caption: prompt,
        char_captions: [],
      },
      use_coords: false,
      use_order: true,
    },
    v4_negative_prompt: {
      caption: {
        base_caption: negativePrompt,
        char_captions: [],
      },
      legacy_uc: false,
    },
    negative_prompt: negativePrompt,
    deliberate_euler_ancestral_bug: sampler === "k_euler_ancestral" ? false : undefined,
    prefer_brownian: sampler === "k_euler_ancestral" ? true : undefined,
    seed: options.seed,
    ...options.extraParameters,
  });

  return {
    input: prompt,
    model: options.model ?? NOVELAI_IMAGE_MODEL_V45_FULL,
    action: options.action ?? "generate",
    parameters,
  };
}

export function resolveNegativePrompt(
  preset: NovelAINegativePromptPreset = "heavy",
  extraNegativePrompt?: string,
): string {
  const presetPrompt = V45_FULL_NEGATIVE_PROMPT_PRESETS[preset];
  const parts = [presetPrompt, extraNegativePrompt]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));

  return parts.join(", ");
}

export function extractImagesFromZip(
  zipBytes: ArrayBuffer | Uint8Array,
  options: ZipImageExtractionOptions = {},
): ExtractedNovelAIImage[] {
  const bytes = toUint8Array(zipBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const maxEntries = options.maxEntries ?? 100;
  const maxImageBytes = options.maxImageBytes ?? 50 * 1024 * 1024;
  const maxTotalImageBytes = options.maxTotalImageBytes ?? 250 * 1024 * 1024;
  const eocdOffset = findEndOfCentralDirectory(view);

  const diskNumber = readUint16(view, eocdOffset + 4);
  const centralDirectoryDisk = readUint16(view, eocdOffset + 6);
  const entriesOnDisk = readUint16(view, eocdOffset + 8);
  const totalEntries = readUint16(view, eocdOffset + 10);
  const centralDirectorySize = readUint32(view, eocdOffset + 12);
  const centralDirectoryOffset = readUint32(view, eocdOffset + 16);

  if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new NovelAIImageError("Multi-disk zip responses are not supported.");
  }

  if (totalEntries > maxEntries) {
    throw new NovelAIImageError(`Zip response has too many entries: ${totalEntries}`);
  }

  ensureBounds(bytes, centralDirectoryOffset, centralDirectorySize);

  const images: ExtractedNovelAIImage[] = [];
  let totalImageBytes = 0;
  let centralOffset = centralDirectoryOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    ensureBounds(bytes, centralOffset, 46);
    if (readUint32(view, centralOffset) !== 0x02014b50) {
      throw new NovelAIImageError("Malformed zip central directory.");
    }

    const flags = readUint16(view, centralOffset + 8);
    const compressionMethod = readUint16(view, centralOffset + 10);
    const compressedSize = readUint32(view, centralOffset + 20);
    const uncompressedSize = readUint32(view, centralOffset + 24);
    const fileNameLength = readUint16(view, centralOffset + 28);
    const extraLength = readUint16(view, centralOffset + 30);
    const commentLength = readUint16(view, centralOffset + 32);
    const localHeaderOffset = readUint32(view, centralOffset + 42);
    const fileNameStart = centralOffset + 46;
    const nextCentralOffset = fileNameStart + fileNameLength + extraLength + commentLength;

    ensureBounds(bytes, fileNameStart, fileNameLength);
    ensureBounds(bytes, nextCentralOffset, 0);
    const rawName = new TextDecoder().decode(bytes.subarray(fileNameStart, fileNameStart + fileNameLength));
    const safeName = safeZipEntryName(rawName);
    centralOffset = nextCentralOffset;

    if (!safeName || safeName.endsWith("/")) {
      continue;
    }

    const imageType = imageTypeFromName(safeName);
    if (!imageType) {
      continue;
    }

    if ((flags & 0x1) !== 0) {
      throw new NovelAIImageError("Encrypted zip entries are not supported.");
    }

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new NovelAIImageError("Zip64 image entries are not supported.");
    }

    if (uncompressedSize > maxImageBytes) {
      throw new NovelAIImageError(`Zip image entry is too large: ${safeName}`);
    }

    totalImageBytes += uncompressedSize;
    if (totalImageBytes > maxTotalImageBytes) {
      throw new NovelAIImageError("Zip image entries exceed the configured total size limit.");
    }

    const imageBytes = readZipEntryBytes(
      bytes,
      view,
      localHeaderOffset,
      compressedSize,
      uncompressedSize,
      compressionMethod,
      maxImageBytes,
    );

    if (!hasExpectedImageMagic(imageBytes, imageType)) {
      throw new NovelAIImageError(`Zip entry has ${imageType} extension but does not contain ${imageType} bytes: ${safeName}`);
    }

    images.push({
      filename: safeName,
      mimeType: imageType === "png" ? "image/png" : "image/webp",
      bytes: imageBytes,
    });
  }

  return images;
}

export async function saveNovelAIImages(
  images: ExtractedNovelAIImage[],
  outputDir: string,
  options: SaveNovelAIImagesOptions = {},
): Promise<string[]> {
  const resolvedDir = path.resolve(outputDir);
  await mkdir(resolvedDir, { recursive: true });

  const seen = new Set<string>();
  const savedPaths: string[] = [];

  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    const filename = uniqueFilename(outputFilename(image, index, options.prefix), seen);
    const target = path.resolve(resolvedDir, filename);

    if (path.dirname(target) !== resolvedDir) {
      throw new NovelAIImageError(`Refusing to write image outside output directory: ${image.filename}`);
    }

    await writeFile(target, image.bytes);
    savedPaths.push(target);
  }

  return savedPaths;
}

function readZipEntryBytes(
  bytes: Uint8Array,
  view: DataView,
  localHeaderOffset: number,
  compressedSize: number,
  uncompressedSize: number,
  compressionMethod: number,
  maxImageBytes: number,
): Uint8Array {
  ensureBounds(bytes, localHeaderOffset, 30);
  if (readUint32(view, localHeaderOffset) !== 0x04034b50) {
    throw new NovelAIImageError("Malformed zip local file header.");
  }

  const localNameLength = readUint16(view, localHeaderOffset + 26);
  const localExtraLength = readUint16(view, localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
  ensureBounds(bytes, dataStart, compressedSize);

  const compressedData = bytes.subarray(dataStart, dataStart + compressedSize);
  let imageBytes: Uint8Array;

  if (compressionMethod === 0) {
    imageBytes = compressedData.slice();
  } else if (compressionMethod === 8) {
    imageBytes = new Uint8Array(
      inflateRawSync(Buffer.from(compressedData), {
        maxOutputLength: maxImageBytes,
      }),
    );
  } else {
    throw new NovelAIImageError(`Unsupported zip compression method: ${compressionMethod}`);
  }

  if (imageBytes.byteLength !== uncompressedSize) {
    throw new NovelAIImageError("Zip entry size mismatch.");
  }

  return imageBytes;
}

function findEndOfCentralDirectory(view: DataView): number {
  if (view.byteLength < 22) {
    throw new NovelAIImageError("Response is too small to be a zip archive.");
  }

  const earliestOffset = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= earliestOffset; offset -= 1) {
    if (readUint32(view, offset) !== 0x06054b50) {
      continue;
    }

    const commentLength = readUint16(view, offset + 20);
    if (offset + 22 + commentLength <= view.byteLength) {
      return offset;
    }
  }

  throw new NovelAIImageError("Response is not a zip archive.");
}

function isZipLikeResponse(response: Response, bytes: Uint8Array): boolean {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return (
    contentType.includes("application/zip") ||
    contentType.includes("application/x-zip-compressed") ||
    contentType.includes("binary/octet-stream") ||
    readMagic(bytes) === 0x04034b50
  );
}

function responseBodyError(bytes: Uint8Array, status: number, fallback: string): NovelAIImageError {
  const body = new TextDecoder().decode(bytes);
  let message = fallback;

  try {
    const parsed = JSON.parse(body) as { message?: string; error?: string; statusCode?: number };
    message = parsed.message ?? parsed.error ?? fallback;
    if (parsed.statusCode && !message.includes(String(parsed.statusCode))) {
      message = `${parsed.statusCode}: ${message}`;
    }
  } catch {
    if (body.trim()) {
      message = `${fallback}: ${body.slice(0, 300)}`;
    }
  }

  return new NovelAIImageError(message, status, body);
}

function resolveExtension(image: ExtractedNovelAIImage): NovelAIImageFormat {
  return image.mimeType === "image/png" ? "png" : "webp";
}

function outputFilename(image: ExtractedNovelAIImage, index: number, prefix?: string): string {
  const extension = resolveExtension(image);
  const normalizedName = image.filename.replace(/\\/g, "/");
  let filename = path.posix.basename(normalizedName).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^\.+/, "").trim();

  if (!filename || filename === "." || filename === "..") {
    filename = `image-${index + 1}.${extension}`;
  }

  if (!filename.toLowerCase().endsWith(`.${extension}`)) {
    filename = `${filename}.${extension}`;
  }

  if (prefix) {
    const safePrefix = prefix.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^\.+/, "").trim();
    if (safePrefix) {
      filename = `${safePrefix}-${filename}`;
    }
  }

  return filename;
}

function uniqueFilename(filename: string, seen: Set<string>): string {
  let candidate = filename;
  let suffix = 2;

  while (seen.has(candidate.toLowerCase())) {
    const extension = path.extname(filename);
    const base = extension ? filename.slice(0, -extension.length) : filename;
    candidate = `${base}-${suffix}${extension}`;
    suffix += 1;
  }

  seen.add(candidate.toLowerCase());
  return candidate;
}

function imageTypeFromName(filename: string): NovelAIImageFormat | undefined {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) {
    return "png";
  }

  if (lower.endsWith(".webp")) {
    return "webp";
  }

  return undefined;
}

function hasExpectedImageMagic(bytes: Uint8Array, type: NovelAIImageFormat): boolean {
  if (type === "png") {
    return (
      bytes.byteLength >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }

  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function safeZipEntryName(rawName: string): string | undefined {
  if (!rawName || rawName.includes("\0")) {
    return undefined;
  }

  const normalized = rawName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.startsWith("//")) {
    return undefined;
  }

  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return undefined;
  }

  if (/^[a-zA-Z]:$/.test(segments[0])) {
    return undefined;
  }

  return segments.join("/");
}

function positiveInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return value;
}

function finiteNumber(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number.`);
  }

  return value;
}

function toUint8Array(bytes: ArrayBuffer | Uint8Array): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function readMagic(bytes: Uint8Array): number | undefined {
  if (bytes.byteLength < 4) {
    return undefined;
  }

  return bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24);
}

function readUint16(view: DataView, offset: number): number {
  if (offset < 0 || offset + 2 > view.byteLength) {
    throw new NovelAIImageError("Malformed zip response.");
  }

  return view.getUint16(offset, true);
}

function readUint32(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) {
    throw new NovelAIImageError("Malformed zip response.");
  }

  return view.getUint32(offset, true);
}

function ensureBounds(bytes: Uint8Array, offset: number, length: number): void {
  if (offset < 0 || length < 0 || offset > bytes.byteLength - length) {
    throw new NovelAIImageError("Malformed zip response.");
  }
}

function pruneUndefined<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) {
      delete value[key];
    }
  }

  return value;
}
