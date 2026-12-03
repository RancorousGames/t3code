import test from "node:test";
import assert from "node:assert/strict";
import { buildInterchangeExport } from "./exporters.ts";
import { parseMoriProject, type MoriProject } from "./model.ts";
import { readFile } from "./importers.ts";
import { initialMapping, planImport } from "./importPlan.ts";
import { buildOriginalExport } from "./roundtrip.ts";
import { zipFiles } from "./zip.ts";

const project = (): MoriProject => ({
  id: "testing",
  name: "小さな Game",
  lastModified: "2026-10-20",
  rows: [
    {
      id: "dialogue.1",
      source: 'Hello, "{PLAYER}"!\nReady?',
      final: 'こんにちは、"{PLAYER}"！\n準備は？',
      status: "translated",
      characterId: "h",
    },
    { id: "npc.2", source: "Line two", ai: "AI text", final: "", status: "draft" },
  ],
  characters: [{ id: "h", name: "Hero", role: "NPC", tone: "casual", description: "" }],
  glossary: [],
  context: { global: "", project: "" },
});

test("CSV interchange preserves Japanese, quotes, newlines and does not silently use AI", () => {
  const data = buildInterchangeExport(project(), "csv");
  assert.ok(data.data.startsWith("\ufeff"));
  assert.match(data.data, /"こんにちは、""\{PLAYER\}""！\n準備は？"/);
  assert.equal(data.filled, 1);
  assert.equal(data.empty, 1);
  assert.ok(!data.data.includes("AI text"));
});

test("AI fallback is opt-in and never mutates curated text", () => {
  const p = project();
  const report = buildInterchangeExport(p, "json", "curated-or-draft");
  const values = JSON.parse(report.data).strings;
  assert.equal(values[0].translation, p.rows[0]?.final);
  assert.equal(values[1].translation, "AI text");
  assert.equal(p.rows[1]?.final, "");
});

test("PO is correctly quoted and always carries the ID", () => {
  const data = buildInterchangeExport(project(), "po");
  assert.ok(data.data.includes('msgctxt "dialogue.1"'));
  assert.ok(data.data.includes('msgid "Hello, \\"{PLAYER}\\"!\\nReady?"'));
  assert.ok(data.data.includes('msgstr "こんにちは、\\"{PLAYER}\\"！\\n準備は？"'));
});

// Original-file exports exercise the same staged import and project model as the wizard.

const bytes = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, littleEndian: boolean) => {
  const data = new Uint8Array(text.length * 2);
  const view = new DataView(data.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), littleEndian);
  return data;
};

async function importProject(name: string, input: Uint8Array) {
  const staged = await readFile(new File([input.slice()], name), `dialogue/${name}`);
  const plan = planImport({
    sources: staged,
    mappingFor: (headers) => initialMapping(staged.find((s) => s.headers === headers)!),
    characterTemplates: [],
  });
  assert.deepEqual(plan.issues, []);
  return parseMoriProject(
    JSON.parse(
      JSON.stringify({
        ...project(),
        rows: plan.rows,
        characters: plan.characters,
        sources: plan.sources,
        originals: plan.originals,
      }),
    ),
  );
}

const csv =
  '\ufeff"key","en","ja","note"\r\n"0001","Hello, {PLAYER}!","ようこそ、{PLAYER}！","menu"\r\n\r\n"0002","Line 1\nLine 2 %s","","line break"\r\n';
const json =
  '\ufeff{\r\n\t"menu": { "save": "Save {PLAYER}", "id": 9007199254740993 },\r\n\t"empty": null\r\n}\r\n';
const po =
  '\ufeffmsgid ""\r\nmsgstr ""\r\n"Content-Type: text/plain; charset=UTF-8\\n"\r\n\r\n#. Game strings\r\n#, c-format\r\nmsgctxt "inventory.items"\r\nmsgid "%d item"\r\nmsgid_plural "%d items"\r\nmsgstr[0] ""\r\n"%d 個"\r\nmsgstr[1] "%d 個"\r\n';
const docx = zipFiles([
  {
    path: "word/document.xml",
    data: bytes(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Hello </w:t></w:r><w:r><w:t>{PLAYER} &amp; friends</w:t></w:r></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p></w:body></w:document>',
    ),
  },
  { path: "word/styles.xml", data: bytes("<styles/>") },
  { path: "[Content_Types].xml", data: bytes("<Types/>") },
]);

test("no-edit original exports preserve bytes, IDs and placeholders in both translation modes", async () => {
  for (const [name, input, id, source] of [
    ["menu…dialogue.csv", bytes(csv), "0001", "Hello, {PLAYER}!"],
    [
      "menu.tsv",
      utf16("\ufeffid\ten\tja\r\n001\tSave {PLAYER}\t保存 {PLAYER}\r\n", true),
      "001",
      "Save {PLAYER}",
    ],
    ["menu-be.csv", utf16("\ufeffid,en\r\n001,Save {PLAYER}\r\n", false), "001", "Save {PLAYER}"],
    ["menu.json", bytes(json), "menu.save", "Save {PLAYER}"],
    [
      "list.json",
      bytes(
        '[ { "id": "0001", "en": "Hi {PLAYER}", "ja": "こんにちは {PLAYER}", "metadata": {"n": 9007199254740993} } ]\r\n',
      ),
      "0001",
      "Hi {PLAYER}",
    ],
    [
      "number.json",
      bytes('[ { "id": "0001", "en": "Level {PLAYER}", "ja": 123 } ]\r\n'),
      "0001",
      "Level {PLAYER}",
    ],
    ["inventory.po", bytes(po), "inventory.items", "%d item"],
    ["story.docx", docx, "1", "Hello {PLAYER} & friends"],
  ] as const) {
    const p = await importProject(name, input);
    assert.ok(
      p.rows.some((row) => row.id === id && row.source === source),
      name,
    );
    for (const mode of ["curated", "curated-or-draft"] as const) {
      const result = await buildOriginalExport(p, mode);
      assert.equal(result.files.length, 1, name);
      assert.equal(result.files[0]?.path, `dialogue/${name}`);
      assert.deepEqual(result.files[0]?.data, input, `${name}: ${mode}`);
    }
  }
});

test("original export still applies actual edits without converting UTF-16 to UTF-8", async () => {
  const input = utf16("\ufeffid,en,ja\r\n001,Save {PLAYER},\r\n", true);
  const p = await importProject("menu.csv", input);
  p.rows[0]!.final = "保存 {PLAYER}";
  const result = await buildOriginalExport(p);
  assert.deepEqual(
    result.files[0]?.data,
    utf16("\ufeffid,en,ja\r\n001,Save {PLAYER},保存 {PLAYER}\r\n", true),
  );
});

test("invalid UTF-8 is rejected rather than silently replacing source bytes", async () => {
  await assert.rejects(
    readFile(
      new File([new Uint8Array([105, 100, 44, 101, 110, 10, 49, 44, 0x82, 0xa0])], "legacy.csv"),
      "legacy.csv",
    ),
    /encoding/i,
  );
});
