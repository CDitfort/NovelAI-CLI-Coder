import assert from "node:assert/strict";
import { test } from "node:test";
import { buildImagePromptPlanMessages, parseImagePromptPlan } from "../src/image-prompt-planner.js";

const request = {
  topic: "urban gardening",
  style: "premium editorial",
  pages: [
    {
      file: "index.html",
      nav: "Home",
      heading: "Grow herbs on a balcony",
      summary: "A practical home page.",
    },
  ],
  slots: [
    {
      name: "hero",
      width: 896,
      height: 1088,
      promptHint: "vertical hero crop",
    },
  ],
};

test("buildImagePromptPlanMessages asks for general-purpose dynamic prompts", () => {
  const messages = buildImagePromptPlanMessages(request);
  const combined = messages.map((message) => message.content).join("\n");

  assert.match(combined, /general-purpose across website topics/);
  assert.match(combined, /Never reuse coffee/);
  assert.match(combined, /one positivePrompt and one negativePrompt/);
  assert.match(combined, /urban gardening/);
});

test("parseImagePromptPlan keeps only requested page and slot prompts", () => {
  const plan = parseImagePromptPlan(
    JSON.stringify({
      prompts: [
        {
          file: "index.html",
          slot: "hero",
          positivePrompt: "photorealistic balcony herb garden, terracotta pots, morning light",
          negativePrompt: "coffee cup, readable labels, fake packaging",
        },
        {
          file: "missing.html",
          slot: "hero",
          positivePrompt: "bad",
          negativePrompt: "bad",
        },
        {
          file: "index.html",
          slot: "thumbnail",
          positivePrompt: "bad",
          negativePrompt: "bad",
        },
      ],
    }),
    request,
  );

  assert.deepEqual(plan.prompts, [
    {
      file: "index.html",
      slot: "hero",
      positivePrompt: "photorealistic balcony herb garden, terracotta pots, morning light",
      negativePrompt: "coffee cup, readable labels, fake packaging",
    },
  ]);
});
