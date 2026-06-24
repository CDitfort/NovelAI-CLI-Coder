import assert from "node:assert/strict";
import { test } from "node:test";
import { generateStaticSiteContent, parseStaticSiteContent } from "../src/static-site-content.js";

test("parseStaticSiteContent accepts fenced JSON and normalizes page copy", () => {
  const content = parseStaticSiteContent(
    `\`\`\`json
{
  "brandName": "Better Coffee",
  "tagline": "Balanced coffee guidance.",
  "pages": [
    {
      "file": "index.html",
      "nav": "Home",
      "eyebrow": "Daily rhythm",
      "heading": "Coffee with better timing",
      "summary": "A practical guide to coffee routines.",
      "imagePrompts": [
        "coffee cup on a clean wellness desk, editorial photography, no text",
        "macro roasted coffee beans beside a sleep timing note, commercial web asset"
      ],
      "sections": [
        {"kicker": "Focus", "title": "Morning clarity", "body": "Use coffee when it supports attention."},
        {"kicker": "Sleep", "title": "Protect sleep", "body": "Move caffeine earlier when sleep suffers."},
        {"kicker": "Balance", "title": "Keep context", "body": "Treat coffee as one part of the routine."}
      ],
      "metrics": [{"value": "AM", "label": "best fit for many routines"}],
      "callout": "A better routine starts with timing."
    }
  ]
}
\`\`\``,
    { topic: "coffee health benefits", pageCount: 1, style: "modern" },
  );

  assert.equal(content.brandName, "Better Coffee");
  assert.equal(content.pages.length, 1);
  assert.equal(content.pages[0].heading, "Coffee with better timing");
  assert.equal(content.pages[0].sections.length, 3);
  assert.equal(content.diagnostics?.jsonParsed, true);
  assert.equal(content.diagnostics?.rawPageCount, 1);
  assert.deepEqual(content.pages[0].imagePrompts, [
    "coffee cup on a clean wellness desk, editorial photography, no text",
    "macro roasted coffee beans beside a sleep timing note, commercial web asset",
  ]);
});

test("parseStaticSiteContent rejects unsafe or unknown page files", () => {
  const content = parseStaticSiteContent(
    JSON.stringify({
      brandName: "Urban Gardening",
      pages: [
        {
          file: "../index.html",
          nav: "Unsafe",
          heading: "Unsafe",
          sections: [
            { title: "One", body: "One" },
            { title: "Two", body: "Two" },
            { title: "Three", body: "Three" },
          ],
        },
        {
          file: "unknown.html",
          nav: "Unknown",
          heading: "Unknown",
          sections: [
            { title: "One", body: "One" },
            { title: "Two", body: "Two" },
            { title: "Three", body: "Three" },
          ],
        },
        {
          file: "index.html",
          nav: "Home",
          heading: "Useful gardening",
          sections: [
            { title: "Plan", body: "Plan the growing space." },
            { title: "Plant", body: "Choose resilient plants." },
            { title: "Care", body: "Water with a simple routine." },
          ],
        },
      ],
    }),
    { topic: "urban gardening", pageCount: 3, style: "clean" },
  );

  assert.deepEqual(
    content.pages.map((page) => page.file),
    ["index.html"],
  );
});

test("parseStaticSiteContent uses topic-neutral fallback copy", () => {
  const content = parseStaticSiteContent("{}", { topic: "space farming", pageCount: 2, style: "editorial" });

  assert.equal(content.brandName, "Space Farming");
  assert.match(content.tagline, /space farming/);
  assert.doesNotMatch(content.tagline, /coffee/i);
  assert.equal(content.pages.length, 0);
  assert.equal(content.diagnostics?.jsonParsed, true);
  assert.equal(content.diagnostics?.rawPageCount, 0);
});

test("parseStaticSiteContent accepts common model schema aliases", () => {
  const content = parseStaticSiteContent(
    JSON.stringify({
      brand: "Garden Lab",
      subtitle: "Food from small spaces.",
      sitePages: [
        {
          filename: "index.html",
          label: "Home",
          title: "Grow more in less space",
          description: "A compact urban gardening guide.",
          blocks: [
            { heading: "Plan the light", text: "Choose plants based on actual sun exposure." },
            { heading: "Use real containers", text: "Match container depth to the crop." },
            { heading: "Water consistently", text: "Keep a simple watering rhythm." },
          ],
          stats: [{ stat: "3h", caption: "minimum direct light for many herbs" }],
        },
      ],
    }),
    { topic: "urban gardening", pageCount: 1, style: "clean" },
  );

  assert.equal(content.brandName, "Garden Lab");
  assert.equal(content.tagline, "Food from small spaces.");
  assert.equal(content.pages.length, 1);
  assert.equal(content.pages[0].file, "index.html");
  assert.equal(content.pages[0].sections[0].title, "Plan the light");
  assert.equal(content.pages[0].metrics?.[0].value, "3h");
});

test("parseStaticSiteContent exposes diagnostics for unparsed model output", () => {
  const content = parseStaticSiteContent("Here is the copy instead of JSON.", {
    topic: "coffee health benefits",
    pageCount: 5,
    style: "premium",
  });

  assert.equal(content.pages.length, 0);
  assert.equal(content.diagnostics?.jsonParsed, false);
  assert.equal(content.diagnostics?.rootKind, "unparsed");
  assert.match(content.diagnostics?.rawPreview ?? "", /Here is the copy/);
});

test("generateStaticSiteContent asks Xialong for a larger five-page output budget", async () => {
  let maxTokens = 0;
  const content = await generateStaticSiteContent(
    async (request) => {
      maxTokens = request.maxTokens ?? 0;
      return "{}";
    },
    { topic: "coffee health benefits", pageCount: 5, style: "premium editorial" },
  );

  assert.equal(content.pages.length, 0);
  assert.ok(maxTokens >= 6000);
});
