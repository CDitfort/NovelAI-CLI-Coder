import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  buildNovelAIImagePayload,
  extractImagesFromZip,
  NovelAIImageClient,
  NOVELAI_IMAGE_GENERATE_ENDPOINT,
  saveNovelAIImages,
  type NovelAIImageFetch,
} from "../src/image-client.js";

const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

test("buildNovelAIImagePayload uses V4.5 Full image defaults and negative preset text", () => {
  const payload = buildNovelAIImagePayload({
    prompt: "1girl, red umbrella",
    negativePrompt: "extra fingers",
    negativePromptPreset: "light",
    seed: 1234,
  });

  assert.equal(payload.input, "1girl, red umbrella");
  assert.equal(payload.model, "nai-diffusion-4-5-full");
  assert.equal(payload.action, "generate");
  assert.equal(payload.parameters.format, "png");
  assert.equal(payload.parameters.width, 1024);
  assert.equal(payload.parameters.height, 1024);
  assert.equal(payload.parameters.n_samples, 1);
  assert.equal(payload.parameters.sampler, "k_euler_ancestral");
  assert.equal(payload.parameters.steps, 28);
  assert.equal(payload.parameters.scale, 5);
  assert.equal(payload.parameters.cfg_rescale, 0);
  assert.equal(payload.parameters.qualityToggle, true);
  assert.equal(payload.parameters.seed, 1234);
  assert.match(String(payload.parameters.negative_prompt), /lowres/);
  assert.match(String(payload.parameters.negative_prompt), /extra fingers/);
  assert.deepEqual(payload.parameters.v4_prompt, {
    caption: {
      base_caption: "1girl, red umbrella",
      char_captions: [],
    },
    use_coords: false,
    use_order: true,
  });
  assert.deepEqual(payload.parameters.v4_negative_prompt, {
    caption: {
      base_caption: payload.parameters.negative_prompt,
      char_captions: [],
    },
    legacy_uc: false,
  });
});

test("NovelAIImageClient posts JSON with Authorization and extracts png images from a fake zip Response", async () => {
  const zip = makeZip([
    { name: "image_0.png", bytes: pngBytes },
    { name: "metadata.txt", bytes: new TextEncoder().encode("ignored") },
  ]);
  let capturedInput: string | URL | Request | undefined;
  let capturedInit: RequestInit | undefined;
  const fetchMock: NovelAIImageFetch = async (input, init) => {
    capturedInput = input;
    capturedInit = init;
    return new Response(zip, {
      status: 200,
      headers: { "Content-Type": "application/zip" },
    });
  };

  const client = new NovelAIImageClient({ apiKey: "pst-fake-image-token", fetch: fetchMock });
  const images = await client.generateImages({ prompt: "blue sky" });

  assert.equal(capturedInput, NOVELAI_IMAGE_GENERATE_ENDPOINT);
  assert.equal(capturedInit?.method, "POST");
  assert.equal((capturedInit?.headers as Record<string, string>).Authorization, "Bearer pst-fake-image-token");
  assert.equal((capturedInit?.headers as Record<string, string>)["Content-Type"], "application/json");

  const body = JSON.parse(String(capturedInit?.body)) as ReturnType<typeof buildNovelAIImagePayload>;
  assert.equal(body.input, "blue sky");
  assert.equal(body.parameters.width, 1024);
  assert.equal(body.parameters.height, 1024);

  assert.equal(images.length, 1);
  assert.equal(images[0].filename, "image_0.png");
  assert.equal(images[0].mimeType, "image/png");
  assert.deepEqual(images[0].bytes, pngBytes);
});

test("extractImagesFromZip supports deflated webp entries and skips unsafe paths", () => {
  const zip = makeZip([
    { name: "../evil.png", bytes: pngBytes },
    { name: "nested/image.webp", bytes: webpBytes, compression: "deflate" },
  ]);

  const images = extractImagesFromZip(zip);

  assert.equal(images.length, 1);
  assert.equal(images[0].filename, "nested/image.webp");
  assert.equal(images[0].mimeType, "image/webp");
  assert.deepEqual(images[0].bytes, webpBytes);
});

test("saveNovelAIImages writes sanitized filenames inside the output directory", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nai-image-client-"));

  try {
    const saved = await saveNovelAIImages(
      [
        {
          filename: "nested/image.png",
          mimeType: "image/png",
          bytes: pngBytes,
        },
      ],
      dir,
      { prefix: "nai" },
    );

    assert.equal(saved.length, 1);
    assert.equal(path.dirname(saved[0]), dir);
    assert.equal(path.basename(saved[0]), "nai-image.png");
    assert.deepEqual(new Uint8Array(await readFile(saved[0])), pngBytes);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function makeZip(
  entries: Array<{ name: string; bytes: Uint8Array; compression?: "store" | "deflate" }>,
): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const compressionMethod = entry.compression === "deflate" ? 8 : 0;
    const compressedBytes =
      compressionMethod === 8 ? new Uint8Array(deflateRawSync(Buffer.from(entry.bytes))) : entry.bytes;
    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const localView = new DataView(localHeader.buffer);

    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, compressionMethod, true);
    localView.setUint32(18, compressedBytes.byteLength, true);
    localView.setUint32(22, entry.bytes.byteLength, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, compressionMethod, true);
    centralView.setUint32(20, compressedBytes.byteLength, true);
    centralView.setUint32(24, entry.bytes.byteLength, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localChunks.push(localHeader, compressedBytes);
    centralChunks.push(centralHeader);
    offset += localHeader.byteLength + compressedBytes.byteLength;
  }

  const centralDirectoryOffset = offset;
  const centralDirectorySize = totalLength(centralChunks);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralDirectorySize, true);
  eocdView.setUint32(16, centralDirectoryOffset, true);

  return concat([...localChunks, ...centralChunks, eocd]);
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(totalLength(chunks));
  let offset = 0;

  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return output;
}

function totalLength(chunks: Uint8Array[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
}
