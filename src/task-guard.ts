const NUMBER_WORDS = "one|two|three|four|five|six|seven|eight|nine|ten";

export function looksLikeTruncatedTask(task: string): boolean {
  const normalized = task.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return false;
  }

  return new RegExp(
    String.raw`\b(?:and\s+)?(?:create|make|build|add|generate|write)\s+(?:a|an|the)?\s*(?:\d{1,2}|${NUMBER_WORDS})\s*$`,
    "i",
  ).test(normalized);
}
