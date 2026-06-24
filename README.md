# NovelAI CLI Coder

Interactive coding and research CLI for NovelAI text models. GLM acts as the coding/controller model, Xialong can draft content, and NovelAI image generation can create website assets when enabled.

## Setup

```powershell
npm i
npm run build
npm run dev -- doctor
```

Save or refresh your NovelAI persistent token:

```powershell
npm run dev -- login YOUR_PERSISTENT_TOKEN
```

Use `npm run dev -- <command>`. Do not use `npm run install`; dependency install is `npm i`.

## Common Commands

```powershell
npm run dev -- interactive
npm run dev -- ask "What should I refactor first?"
npm run dev -- code "Fix the failing tests"
npm run dev -- context "Where is image generation wired?"
npm run dev -- image "premium coffee editorial website hero, no text"
```

Inside interactive mode, describe the task in natural language. For a fresh site, the agent should infer or create the project folder and prefer the compact `scaffold_static_site` tool instead of dumping huge `write_file` payloads.

Example:

```text
Create a folder called coffee-health and build a 5 page modern static website about coffee health benefits. Use Xialong for polished copy and NovelAI images for the page visuals.
```

## Frontend Skill Behavior

Frontend requests now get an internal design-read and quality skill prompt. It asks GLM to infer the page kind, audience, visual language, layout variance, motion level, density, and asset strategy before choosing tools.

The skill pushes against common AI frontend defaults: generic centered heroes, purple/blue mesh backgrounds, repeated three-card grids, fake dashboard screenshots, emoji icons, decorative status dots, excessive small labels, placeholder logos, and invented product UI. It also requires a preflight check for page count, linked CSS/JS, mobile layout, contrast, non-overlapping text, realistic images, and non-placeholder copy.

## Static Site Image Behavior

When image generation is enabled and a static-site request asks for images, the scaffold tool generates page-specific assets:

- `imagesPerPage` defaults to `2` and is capped at `3`.
- The first image on each page is generated for the hero slot at `896x1088`.
- Supporting media images are generated for grid tiles at `1024x704`.
- The generated HTML includes matching `width` and `height` attributes and CSS aspect ratios.
- Prompts are normalized toward NovelAI tag-style website assets and include negative prompt protection against text, logos, watermarks, anime/cartoon style, fake products, packaging, impossible physics, floating objects, warped geometry, CGI/render look, and other common off-topic failures.
- Each image slot adds realism instructions such as viewpoint/framing, surface material, light direction, contact shadows, physically plausible scale, accurate object geometry, and no readable text. Camera/lens/tripod terms are kept out of positive prompts and pushed into negative prompts.

Enable NovelAI image generation in `.env`:

```env
NAICODER_ALLOW_IMAGE_GENERATION=true
NOVELAI_IMAGE_MODEL=nai-diffusion-4-5-full
NAICODER_IMAGE_OUTPUT_DIR=assets/generated
```

Direct `image` command defaults still come from `.env` (`NAICODER_IMAGE_WIDTH`, `NAICODER_IMAGE_HEIGHT`, etc.). Static-site scaffold image slots override those dimensions so generated assets match their displayed website slots.

## Sessions

Set this to keep reviewable session dumps:

```env
NAICODER_RECORD_SESSIONS=true
NAICODER_SESSION_DIR=.naicoder/sessions
```

Each recorded session includes a summary and event log so failed tool calls, retries, generated files, and model behavior can be reviewed later.

## Checks

```powershell
npm test
npm run build
```
