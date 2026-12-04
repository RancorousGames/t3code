/** A conservative, opt-in speaker hint from structured localization IDs. */
export interface SpeakerSuggestion {
  identifier: string;
  count: number;
  example: string;
}

const partsOf = (id: string) =>
  id
    .trim()
    .split(/[_.:/\-\[\]]+/)
    .filter(Boolean);
const structural =
  /^(?:dialogues?|dialogs?|lines?|messages?|msg|text|strings?|scene\d*|chapter\d*|room\d*|floor\d*|npc|voice)$/i;
const generic =
  /^(?:ui|menu|title|desc|description|key|id|en|jp|ja|startofbattle|endofbattle|greeting|response|quest|story|default|name|system|loc)$/i;

// Only a leading speaker slot is eligible: a later name may be the person addressed.
// Known layout prefixes can precede that slot; numbered NPC identifiers stay together.
export function speakerIdentifier(id: string): string {
  const parts = partsOf(id);
  if (parts.length < 2) return "";
  let index = 0;
  while (index < parts.length - 1 && structural.test(parts[index]!)) {
    if (/^npc$/i.test(parts[index]!) && /^\d+$/.test(parts[index + 1]!)) {
      return index + 2 < parts.length ? `npc_${parts[index + 1]}` : "";
    }
    index++;
  }
  const token = parts[index]!;
  return index < parts.length - 1 &&
    /^[a-z][a-z0-9]+$/i.test(token) &&
    !structural.test(token) &&
    !generic.test(token)
    ? token.toLowerCase()
    : "";
}

export function detectSpeakerIdentifiers(
  lines: { id: string; source: string }[],
): SpeakerSuggestion[] {
  const valid = lines.filter((line) => line.id.trim() && line.source.trim());
  if (valid.length < 5) return [];
  const names = new Set(
    valid
      .filter(
        (line) =>
          /^[a-z][a-z0-9]+$/i.test(line.id.trim()) &&
          line.id.trim().toLowerCase() === line.source.trim().toLowerCase(),
      )
      .map((line) => line.id.trim().toLowerCase()),
  );
  const counts = new Map<string, SpeakerSuggestion & { dialogue: boolean }>();
  const occurrenceCounts = new Map<string, number>();
  for (const { id } of valid) {
    // Count each complete token once per row, including non-speaker slots, so a
    // near-global substring cannot masquerade as a name when it changes position.
    const parts = partsOf(id.toLowerCase());
    const tokens = new Set(parts);
    for (let i = 0; i < parts.length - 1; i++) {
      if (parts[i] === "npc" && /^\d+$/.test(parts[i + 1]!)) tokens.add(`npc_${parts[i + 1]}`);
    }
    for (const token of tokens) occurrenceCounts.set(token, (occurrenceCounts.get(token) ?? 0) + 1);
    const identifier = speakerIdentifier(id);
    if (!identifier) continue;
    const candidate = counts.get(identifier) ?? {
      identifier,
      count: 0,
      example: id,
      dialogue: false,
    };
    candidate.count++;
    candidate.dialogue ||=
      /(?:^|[_.:/-])(?:greeting|convo|dialogue|response|receive_gift)(?:[_.:/-]|$)/i.test(id);
    counts.set(identifier, candidate);
  }
  return [...counts.values()]
    .filter(
      (candidate) =>
        candidate.count >= 2 &&
        (occurrenceCounts.get(candidate.identifier) ?? 0) < valid.length * 0.8 &&
        (candidate.count > valid.length * 0.15 ||
          // Mixed UI/dialogue files dilute character frequencies. A matching name entry
          // plus dialogue-shaped keys is stronger evidence than frequency alone.
          (names.has(candidate.identifier) && candidate.dialogue)),
    )
    .sort((a, b) => b.count - a.count || a.identifier.localeCompare(b.identifier))
    .map(({ identifier, count, example }) => ({ identifier, count, example }));
}

export function inferredSpeaker(id: string, selected: readonly string[] | undefined): string {
  const identifier = speakerIdentifier(id);
  return selected?.includes(identifier) ? identifier : "";
}
