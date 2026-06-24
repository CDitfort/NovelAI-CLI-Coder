const CLI_ECHO_PATTERNS = [
  /\s*project set from request:\s+[\s\S]*$/i,
  /\s*project set:\s+[\s\S]*$/i,
  /\s*session saved:\s+[\s\S]*$/i,
];

export function cleanTaskInput(input: string): string {
  let cleaned = input.trim();

  for (const pattern of CLI_ECHO_PATTERNS) {
    cleaned = cleaned.replace(pattern, "").trim();
  }

  return cleaned;
}
