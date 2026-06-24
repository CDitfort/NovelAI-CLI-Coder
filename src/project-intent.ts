import path from "node:path";

export function inferProjectRootFromTask(task: string): string | undefined {
  const candidate = firstTaskProjectCandidate(task) ?? implicitWebsiteProjectCandidate(task);
  if (!candidate) {
    return undefined;
  }

  const cleaned = sanitizeProjectPath(candidate);
  return cleaned || undefined;
}

function firstTaskProjectCandidate(task: string): string | undefined {
  const quotedPatterns = [
    /\b(?:create|make|start|initialize|spin up|build)\b[\s\S]{0,120}?\b(?:project|site|app|folder|directory)\b[\s\S]{0,120}?\b(?:called|named)\b\s*["']([^"']+)["']/i,
    /\b(?:in|inside)\b[\s\S]{0,120}?\b(?:new|fresh)?\s*(?:project|site|app|folder|directory)\b\s*[,:-]?\s*["']([^"']+)["']/i,
    /\b(?:project|site|app|folder|directory)\s+(?:called|named)\s+["']([^"']+)["']/i,
  ];

  for (const pattern of quotedPatterns) {
    const match = task.match(pattern);
    const value = match?.[1];
    if (value && isProjectNameCandidate(value)) {
      return value;
    }
  }

  const cleanCandidateFromMatch = (value: string) => sanitizeProjectNameIntent(value);

  const unquotedPatterns: Array<RegExp> = [
    /\b(?:create|make|start|initialize|spin up)\b(?:\s+(?:a|an|the))?\s+((?:[a-z0-9][a-z0-9_-]*)(?:\s+[a-z0-9][a-z0-9_-]*){0,3})\s+(?:project|site|app|folder|directory)\b/i,
    /\b(?:in|inside)\b(?:\s+(?:the|a|an))?(?:\s+(?:new|fresh))?\s+\b(?:project|site|app|folder|directory)\s+(?:called|named)\s+([a-z0-9][a-z0-9 _-]{1,48})/i,
    /\b(?:project|site|app|folder|directory)\s+(?:called|named)\s+([a-z0-9][a-z0-9 _-]{1,48})/i,
  ];

  for (const pattern of unquotedPatterns) {
    const match = task.match(pattern);
    const value = match?.[1];
    const cleaned = value ? cleanCandidateFromMatch(value) : value;
    if (cleaned && isProjectNameCandidate(cleaned)) {
      return cleaned;
    }
  }

  return undefined;
}

function implicitWebsiteProjectCandidate(task: string): string | undefined {
  if (
    !/\b(?:build|create|make|start|generate|scaffold)\b/i.test(task) ||
    !/\b(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page)\b/i.test(task)
  ) {
    return undefined;
  }

  const topicMatch = task.match(/\b(?:about|for|on)\s+(?:a|an|the)?\s*([a-z0-9][a-z0-9 _-]{1,96})/i);
  const topic = sanitizeImplicitWebsiteTopic(topicMatch?.[1] ?? "");
  if (topic && !isGenericTopicCandidate(topic)) {
    return topic;
  }

  const beforeWebsiteMatch = task.match(
    /\b(?:build|create|make|start|generate|scaffold)\b\s+(?:a|an|the)?\s*([a-z0-9][a-z0-9 _-]{1,96}?)\s+(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page)\b/i,
  );
  const beforeWebsiteTopic = sanitizeImplicitWebsiteTopic(beforeWebsiteMatch?.[1] ?? "");
  if (!beforeWebsiteTopic || isGenericTopicCandidate(beforeWebsiteTopic)) {
    return undefined;
  }

  return beforeWebsiteTopic;
}

export function sanitizeProjectPath(raw: string | undefined): string {
  if (!raw) {
    return "";
  }

  const trimmed = sanitizeProjectNameIntent(stripQuotes(raw).trim());
  if (!trimmed) {
    return "";
  }

  const normalized = trimmed
    .split(path.sep)
    .flatMap((part) => part.split("/"))
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .map((segment) => segment.replace(/[<>:"|?*]/g, "-").replace(/\s+/g, "-"));

  const safeSegments = normalized.filter((segment) => segment.length > 0 && segment.length <= 64 && isProjectNameCandidate(segment));
  return safeSegments.join(path.sep);
}

function isProjectNameCandidate(value: string): boolean {
  const compact = value.trim().replace(/\s+/g, " ").toLowerCase();
  if (!compact || compact.length < 2 || compact.length > 64) {
    return false;
  }

  if (compact.includes("/") || compact.includes("\\") || compact.includes(".") || compact.includes(",")) {
    return false;
  }

  if (/^(?:a|an|the|create|make|new|fresh|project|site|app|folder|directory|in|inside|and)$/.test(compact)) {
    return false;
  }

  return /^[a-z0-9][a-z0-9 _-]*$/.test(compact);
}

function stripQuotes(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

function sanitizeProjectNameIntent(raw: string): string {
  const compact = raw.trim().replace(/\s+/g, " ");
  if (!compact) {
    return "";
  }

  const withoutStopSuffix = compact
    .split(/[.;,!?]/, 1)[0]
    .replace(/\s+/g, " ")
    .trim();

  const words = withoutStopSuffix.split(" ");
  const cutoffIndex = words.findIndex((word, index) => index > 0 && isConnectorWord(word));
  const trimmedWords = cutoffIndex === -1 ? words : words.slice(0, cutoffIndex);

  const cleaned = trimmedWords.join(" ").trim().replace(/^\W+|\W+$/g, "");

  return cleaned;
}

function sanitizeImplicitWebsiteTopic(raw: string): string {
  let cleaned = sanitizeProjectNameIntent(raw);
  if (!cleaned) {
    return "";
  }

  cleaned = cleaned
    .replace(/^(?:a|an|the)\s+/i, "")
    .replace(/^(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:page|pages)\s+/i, "")
    .replace(
      /^(?:(?:modern|sleek|clean|polished|professional|responsive|minimal|premium|visual|rich|complex|editorial|static|front\s*end|frontend|multi\s*page|generated|novelai|novel)\s+)+/i,
      "",
    )
    .replace(/\s+(?:website|web\s*site|static\s+site|front\s*end|frontend|landing\s+page)$/i, "")
    .trim();

  return sanitizeProjectNameIntent(cleaned);
}

function isConnectorWord(word: string): boolean {
  return /^(?:and|then|with|while|about|for|to|inside|in|after|before|plus|alongside|and-or|or|if|when|where)$/.test(
    word.toLowerCase(),
  );
}

function isGenericTopicCandidate(value: string): boolean {
  return /^(?:it|this|that|website|site|page|pages|frontend|front end|project|app|modern|sleek|clean|polished|professional|responsive|minimal|premium|editorial|static|front end website)$/i.test(
    value.trim(),
  );
}
