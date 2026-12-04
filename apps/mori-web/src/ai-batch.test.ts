import assert from "node:assert/strict";
import test from "node:test";
import {
  batchTranslationPrompt,
  mergeChatBatchDrafts,
  nextDraftCandidates,
  parseBatchReply,
  withAIDraft,
} from "./ai-batch.ts";
import { checkAIDraft } from "./insights.ts";
import type { MoriProject } from "./model.ts";

const project = (): MoriProject => ({
  id: "demo",
  name: "Example",
  lastModified: "2026-10-20",
  context: { global: "Keep tokens unchanged.", project: "Fantasy adventure." },
  characters: [
    { id: "a", name: "Merchant", role: "NPC", tone: "friendly", description: "Casual Japanese." },
  ],
  glossary: [{ id: "g", en: "guild", jp: "ギルド", explanation: "canonical" }],
  rows: [
    {
      id: "first",
      source: "Welcome to the guild, {PLAYER}.",
      final: "",
      status: "pending",
      characterId: "a",
    },
    { id: "second", source: "Rest well.", final: "", status: "pending" },
    {
      id: "locked",
      source: "Already approved",
      final: "承認済み",
      status: "translated",
      isLocked: true,
    },
  ],
});
test("batch candidates exclude protected and curated text", () => {
  const rows = nextDraftCandidates(project());
  assert.deepEqual(
    rows.map((row) => row.id),
    ["first", "second"],
  );
  const prompt = batchTranslationPrompt(project(), rows);
  assert.match(prompt, /ギルド/);
  assert.match(prompt, /Merchant/);
  assert.match(prompt, /first/);
  assert.ok(!prompt.includes("Already approved"));
});
test("structured ChatGPT draft response accepts only expected unique IDs", () => {
  const reply =
    '\x60\x60\x60json\n{"translations":[{"id":"first","japanese":"こんにちは、{PLAYER}。"},{"id":"second","japanese":"ゆっくり休んで。"}]}\n\x60\x60\x60';
  const got = parseBatchReply(reply, ["first", "second"]);
  assert.equal(got[0]?.japanese, "こんにちは、{PLAYER}。");
  assert.equal(got.length, 2);
  assert.deepEqual(
    parseBatchReply('{"translations":[{"id":"first","japanese":"draft","confidence":0}]}', [
      "first",
    ]),
    [{ id: "first", japanese: "draft", confidence: 0 }],
  );
  assert.deepEqual(
    parseBatchReply('{"translations":[{"id":"first","japanese":"draft","confidence":101}]}', [
      "first",
    ]),
    [{ id: "first", japanese: "draft" }],
  );
  assert.equal(
    withAIDraft({ ...project().rows[0]!, ai: "old", confidence: 30 }, "new").confidence,
    undefined,
  );
  assert.throws(() => parseBatchReply(reply, ["first"]), /missing/);
  assert.throws(
    () => parseBatchReply('{"translations":[{"id":"foreign","japanese":"huh"}]}', ["first"]),
    /unexpected/,
  );
  assert.throws(
    () => parseBatchReply('{"translations":[{"id":"first","japanese":""}]}', ["first"]),
    /unexpected/,
  );
});

test("interrupted batch replay saves remaining drafts without replacing concurrent changes", () => {
  const before = project();
  const first = before.rows[0]!;
  const second = before.rows[1]!;
  const locked = before.rows[2]!;
  const current: MoriProject = {
    ...before,
    rows: [
      { ...first, final: "human edit", status: "translated" },
      second,
      locked,
      { ...second, id: "other-ai", ai: "newer suggestion", status: "draft" },
      { ...second, id: "later" },
    ],
  };
  const ids = ["first", "second", "locked", "other-ai"];
  const request = {
    projectId: current.id,
    ids,
    sources: Object.fromEntries(current.rows.map((row) => [row.id, row.source])),
  };
  const proposals = ids.map((id) => ({ id, japanese: "proposal " + id, confidence: 45 }));
  const result = mergeChatBatchDrafts(current, request, proposals);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 3);
  assert.strictEqual(result.project.rows[0], current.rows[0]);
  assert.strictEqual(result.project.rows[2], locked);
  assert.strictEqual(result.project.rows[3], current.rows[3]);
  assert.strictEqual(result.project.rows[4], current.rows[4]);
  assert.equal(result.project.rows[1]?.ai, "proposal second");
  assert.equal(result.project.rows[1]?.status, "draft");
  assert.equal(result.project.rows[1]?.confidence, 45);
  assert.deepEqual(mergeChatBatchDrafts(result.project, request, proposals), {
    project: result.project,
    added: 0,
    skipped: 3,
  });
  assert.throws(
    () =>
      mergeChatBatchDrafts(
        current,
        {
          ...request,
          sources: { ...request.sources, second: "stale source" },
        },
        proposals,
      ),
    /source line changed/,
  );
  assert.equal(current.rows[1]?.ai, undefined);
});

test("localization sample keeps reviewed strings and exposes conflicting AI wording", () => {
  const sample = project();
  const line = {
    ...sample.rows[0]!,
    legacy: "組合へようこそ、{PLAYER}。",
  };
  const reviewed = { ...line, id: "reviewed", final: line.legacy, isLocked: true };
  const lockedEmpty = { ...line, id: "empty", isLocked: true };
  sample.rows = [line, reviewed, lockedEmpty];
  const prompt = batchTranslationPrompt(sample, nextDraftCandidates(sample));
  assert.ok(prompt.includes("Casual Japanese."));
  assert.ok(prompt.includes(line.legacy));
  assert.ok(prompt.includes(sample.glossary[0]!.jp));
  assert.ok(prompt.includes("takes precedence over developerJapanese"));
  assert.strictEqual(withAIDraft(reviewed, "replacement"), reviewed);
  assert.strictEqual(withAIDraft(lockedEmpty, "replacement"), lockedEmpty);
  const draft = withAIDraft(line, line.legacy, 99);
  assert.deepEqual(
    checkAIDraft(draft, sample.glossary).map((w) => w.kind),
    ["glossary"],
  );
  assert.deepEqual(
    checkAIDraft(withAIDraft(line, "ギルドへようこそ、{PLAYER}。"), sample.glossary),
    [],
  );
  assert.equal(draft.final, "");
});
