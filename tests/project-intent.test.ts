import assert from "node:assert/strict";
import { test } from "node:test";
import { inferProjectRootFromTask } from "../src/project-intent.js";

test("infers explicit project name from create-folder phrasing", () => {
  const prompt = "Create a coffee-website folder and in the folder create a index.html, screen.css and main.js file.";
  const result = inferProjectRootFromTask(prompt);

  assert.equal(result, "coffee-website");
});

test("does not infer from file-like phrases", () => {
  const prompt = "Create about-us.html, contact-us.html and index.html with coffee health content.";
  const result = inferProjectRootFromTask(prompt);

  assert.equal(result, undefined);
});

test("does not infer from 'create a index' phrasing unless a project token is explicit", () => {
  const prompt = "Create a index.html and contact-us.html with coffee health content.";
  assert.equal(inferProjectRootFromTask(prompt), undefined);
});

test("keeps project target stable when project token and file task are in one sentence", () => {
  const prompt =
    "Create a coffee-website folder and in the folder create a index.html, screen.css and main.js file. Also create about-us.html, and contact-us.html.";
  assert.equal(inferProjectRootFromTask(prompt), "coffee-website");
});

test("infers quoted project names", () => {
  const prompt = 'Build a site folder called "coffee-site-01" for the landing page.';
  assert.equal(inferProjectRootFromTask(prompt), "coffee-site-01");
});

test("does not include post-name command fragments", () => {
  const prompt = "Create a folder called coffee-website and add index.html, screen.css and main.js";
  assert.equal(inferProjectRootFromTask(prompt), "coffee-website");
});

test("does not include quoted fragments with trailing instructions", () => {
  const prompt = 'Create a folder called "coffee-website" and add index.html';
  assert.equal(inferProjectRootFromTask(prompt), "coffee-website");
});

test("infers a project folder from frontend website topic when no folder is named", () => {
  const prompt = "Build a 5 page modern front end website about coffee health benefits. Make it sleek and modern.";
  assert.equal(inferProjectRootFromTask(prompt), "coffee-health-benefits");
});

test("infers a topic before website when no about phrase is present", () => {
  const prompt = "Build a 5 page modern coffee health website with generated NovelAI hero graphics and polished editorial design.";
  assert.equal(inferProjectRootFromTask(prompt), "coffee-health");
});
