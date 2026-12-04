import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Icon } from "./Icons.tsx";
import { formatUi } from "./ui-localization.ts";
import { DocMark, GoogleMark, SheetMark } from "./Icons.tsx";
import {
  ACCEPTED_EXTENSIONS,
  fetchPublicSheet,
  kindOf,
  readFile,
  tableFromRows,
  type SourceKind,
  type StagedTable,
} from "./importers.ts";
import {
  appendPlan,
  initialMapping,
  planImport,
  processedPreview,
  signatureOf,
  type ColumnRole,
  type Mapping,
} from "./importPlan.ts";
import type { MoriProject } from "./model.ts";
import { detectSpeakerIdentifiers } from "./character-detection.ts";
import { GoogleConnect } from "./GoogleConnect.tsx";
import { planSheetLinks, type GoogleStagedTable, type GoogleSyncMetadata } from "./google-sync.ts";
import {
  readTemplates,
  useTemplates,
  type CharacterTemplate,
  type ContextTemplate,
  type GlossaryTemplate,
} from "./templates.ts";
import { droppedSources, type DroppedSource } from "./drop-import.ts";

// Three steps, as in the original import: stage sources, map their columns, then name and create
// (or add them to the open project). Sources are grouped by their header row. Each group has its own
// mapping, guessed from its headers and content, so one mapping can't silently apply to layouts it
// doesn't fit. Only the source text column is required; lines without an ID get "file:row" IDs.

interface StagedSource extends GoogleStagedTable {
  id: number;
  signature: string;
}

interface Group {
  signature: string;
  letter: string;
  headers: string[];
  files: StagedSource[];
}

const KIND_LABEL: Record<SourceKind, string> = {
  json: "JSON",
  csv: "CSV",
  txt: "TXT",
  po: "PO",
  js: "JS",
  xlsx: "XLSX",
  docx: "DOCX",
  sheet: "SHEETS",
};
const SHOWN_EXTENSIONS = ["json", "xlsx", "csv", "po", "js", "txt", "docx"];

const skippedTypes = () =>
  formatUi("Only {0} files can be imported.", [
    ACCEPTED_EXTENSIONS.map((ext) => ext.toUpperCase()).join(", "),
  ]);

const emptyPlan = {
  rows: [],
  characters: [],
  issues: [],
  warnings: [],
  sourceFiles: [],
  sources: [],
  originals: {},
  relocated: {},
  stats: { lines: 0, existing: 0, duplicateLines: 0, speakers: 0, sheets: 0, alreadyPresent: 0 },
};

export function ImportWizard({
  initialStep,
  initialTables,
  initialFiles,
  current,
  onClose,
  onCreate,
  onAppend,
}: {
  initialStep: 1 | 2 | 3;
  initialTables?: GoogleStagedTable[] | undefined;
  initialFiles?: DroppedSource[] | undefined;
  /** The open project, which staged files can be added to instead of starting a new one. */
  current?: MoriProject | null | undefined;
  onClose: () => void;
  onCreate: (project: MoriProject) => Promise<void>;
  onAppend: (project: MoriProject) => Promise<void>;
}) {
  const templates = useTemplates();
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const [skippedMapping, setSkippedMapping] = useState(false);
  const [sources, setSources] = useState<StagedSource[]>(() =>
    (initialTables ?? []).map((table, index) => ({
      ...table,
      id: index + 1,
      signature: signatureOf(table.headers),
    })),
  );
  const [mappings, setMappings] = useState<Record<string, Mapping>>({});
  const [modes, setModes] = useState<Record<string, "processed" | "raw">>({});
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sheetUrl, setSheetUrl] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [name, setName] = useState("");
  const [contextId, setContextId] = useState("");
  const [glossaryId, setGlossaryId] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [target, setTarget] = useState<"new" | "current">(current ? "current" : "new");
  const appending = target === "current" && !!current;
  const nextId = useRef((initialTables?.length ?? 0) + 1);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Folder picking is a non-standard attribute, so it's set on the element rather than in JSX.
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  const groups = useMemo<Group[]>(() => {
    const bySignature = new Map<string, StagedSource[]>();
    for (const source of sources)
      bySignature.set(source.signature, [...(bySignature.get(source.signature) ?? []), source]);
    return [...bySignature].map(([signature, files], index) => ({
      signature,
      letter: String.fromCharCode(65 + index),
      headers: files[0]?.headers ?? [],
      files,
    }));
  }, [sources]);

  // A layout's mapping is the user's choice, or else guessed from its first source.
  const guessed = useMemo(
    () => new Map(groups.map((group) => [group.signature, initialMapping(group.files[0]!)])),
    [groups],
  );
  const mappingFor = (headers: string[]): Mapping => {
    const signature = signatureOf(headers);
    return mappings[signature] ?? guessed.get(signature) ?? initialMapping({ headers, rows: [] });
  };
  const setMapping = (group: Group, patch: Partial<Mapping>) =>
    setMappings((chosen) => ({
      ...chosen,
      [group.signature]: { ...mappingFor(group.headers), ...patch },
    }));
  const mapsValid = groups.every((group) => !!mappingFor(group.headers).src);
  const speakerHints = useMemo(
    () =>
      new Map(
        groups.map((group) => {
          const mapping = mappings[group.signature] ?? guessed.get(group.signature)!;
          const id = group.headers.indexOf(mapping.id);
          const src = group.headers.indexOf(mapping.src);
          const spk = group.headers.indexOf(mapping.spk);
          const lines = group.files.flatMap((file) =>
            file.rows.map((row) => ({
              id: row[id] ?? "",
              source: row[src] ?? "",
              speaker: row[spk] ?? "",
            })),
          );
          return [
            group.signature,
            lines.some((line) => line.source.trim() && !line.speaker.trim())
              ? detectSpeakerIdentifiers(lines)
              : [],
          ] as const;
        }),
      ),
    [groups, mappings, guessed],
  );
  const needsMapping = !mapsValid || [...speakerHints.values()].some((hints) => hints.length > 0);

  /** Moves a tabular source's header row (title rows above the header are common in spreadsheets). */
  const setHeaderRow = (id: number, headerRow: number) =>
    setSources((staged) =>
      staged.map((source) => {
        if (source.id !== id || !source.grid) return source;
        const table = tableFromRows(source.grid, headerRow);
        return { ...source, ...table, signature: signatureOf(table.headers) };
      }),
    );

  const contextTemplates = templates.filter((t): t is ContextTemplate => t.kind === "context");
  const glossaryTemplates = templates.filter((t): t is GlossaryTemplate => t.kind === "glossary");

  const plan = useMemo(() => {
    if (!sources.length) return emptyPlan;
    return planImport({
      sources,
      mappingFor,
      characterTemplates: templates.filter((t): t is CharacterTemplate => t.kind === "character"),
      ...(appending && current ? { existing: current } : {}),
    });
    // mappingFor only reads mappings and guessed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, mappings, guessed, templates, appending, current]);

  // Suggest a name the first time the Create step opens. A name the user typed is never replaced.
  useEffect(() => {
    if (step === 3 && !name.trim()) {
      const first = sources[0]?.name.replace(/\.[^.]+$/, "") ?? "";
      setName(first ? `${first} project` : "New project");
    }
  }, [step, name, sources]);

  const stage = async (items: { file: File; path: string }[]) => {
    setBusy(true);
    const existing = new Set(sources.map((source) => source.path));
    const next: StagedSource[] = [];
    const messages: string[] = [];
    let skipped = 0;
    for (const { file, path } of items) {
      if (!kindOf(file.name)) {
        skipped++;
        continue;
      }
      if (existing.has(path)) continue;
      try {
        for (const table of await readFile(file, path)) {
          next.push({ ...table, id: nextId.current++, signature: signatureOf(table.headers) });
        }
      } catch (cause) {
        messages.push(cause instanceof Error ? cause.message : `${file.name} couldn’t be read.`);
      }
    }
    if (skipped)
      messages.push(
        `${skipped} file${skipped === 1 ? " was" : "s were"} skipped. ${skippedTypes()}`,
      );
    if (next.length) setSources((current) => [...current, ...next]);
    if (messages.length) setProblems((current) => [...current, ...messages]);
    setBusy(false);
  };

  // The application-wide drop target passes its staged files here.
  const initialFilesStaged = useRef(false);
  useEffect(() => {
    if (initialFiles?.length && !initialFilesStaged.current) {
      initialFilesStaged.current = true;
      void stage(initialFiles);
    }
    // The drop is owned by the lifetime of this wizard, not every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dropping elsewhere in the open wizard also adds sources instead of losing them.
  useEffect(() => {
    const receive = (event: Event) => {
      const files = (event as CustomEvent<DroppedSource[]>).detail;
      if (files?.length) {
        setStep(1);
        void stage(files);
      }
    };
    window.addEventListener("mori:import-files", receive);
    return () => window.removeEventListener("mori:import-files", receive);
  }, [stage]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    void droppedSources(event.dataTransfer)
      .then((files) => stage(files))
      .catch((error) => setProblems((current) => [...current, String(error)]));
  };

  const addSheet = async () => {
    const url = sheetUrl.trim();
    if (!url) return;
    setBusy(true);
    try {
      const table = await fetchPublicSheet(url);
      setSources((current) => [
        ...current,
        { ...table, id: nextId.current++, signature: signatureOf(table.headers) },
      ]);
      setSheetUrl("");
    } catch (cause) {
      setProblems((current) => [
        ...current,
        cause instanceof Error ? cause.message : "That sheet couldn’t be read.",
      ]);
    } finally {
      setBusy(false);
    }
  };

  const stageGoogleTables = (tables: GoogleStagedTable[]) => {
    setSources((current) => [
      ...current,
      ...tables.map((table) => ({
        ...table,
        id: nextId.current++,
        signature: signatureOf(table.headers),
      })),
    ]);
    setSheetUrl("");
  };
  const remove = (id: number) => {
    setSources((current) => current.filter((source) => source.id !== id));
    if (previewId === id) setPreviewId(null);
  };

  const create = async () => {
    if (appending && current) {
      setCreating(true);
      setCreateError(null);
      try {
        const updated = appendPlan(current, plan);
        const newSheets = planSheetLinks(sources, mappingFor).sheets;
        if (newSheets.length) {
          const existing = current.googleSync as GoogleSyncMetadata | undefined;
          updated.googleSync = {
            version: 1,
            sheets: [...(existing?.version === 1 ? existing.sheets : []), ...newSheets],
          };
        }
        await onAppend(updated);
      } catch (cause) {
        setCreateError(cause instanceof Error ? cause.message : "The project couldn’t be saved.");
        setCreating(false);
      }
      return;
    }
    const context = contextTemplates.find((t) => t.id === contextId);
    const glossary = glossaryTemplates.find((t) => t.id === glossaryId);
    const project: MoriProject = {
      id: crypto.randomUUID(),
      name: name.trim(),
      sourceFiles: plan.sourceFiles,
      characters: plan.characters,
      glossary: glossary
        ? glossary.terms.map((term) => ({
            id: crypto.randomUUID(),
            en: term.en,
            jp: term.jp,
            explanation: term.explanation,
          }))
        : [],
      context: { global: context?.global ?? "", project: context?.project ?? "" },
      rows: plan.rows,
      sources: plan.sources,
      originals: plan.originals,
      lastModified: new Date().toISOString(),
      ...(sources.some((source) => source.google)
        ? { googleSync: planSheetLinks(sources, mappingFor) }
        : {}),
    };
    setCreating(true);
    setCreateError(null);
    try {
      await onCreate(project);
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : "The project couldn’t be saved.");
      setCreating(false);
    }
  };

  const canStart =
    !creating &&
    (sources.length === 0 ? !appending : !plan.issues.length) &&
    (appending || !!name.trim());

  const stepButton = (target: 1 | 2 | 3, label: string, index: number) => {
    const reachable =
      target === 1 ||
      (target === 2 && sources.length > 0) ||
      (target === 3 && sources.length > 0 && mapsValid);
    return (
      <Fragment key={target}>
        {index > 0 && <span className="step-sep" />}
        <button
          type="button"
          className={`step ${step === target ? "on" : step > target ? "done" : ""}`}
          disabled={!reachable}
          onClick={() => setStep(target)}
        >
          <span className="num">{step > target ? <Icon name="check" size="xs" /> : target}</span>
          {label}
        </button>
      </Fragment>
    );
  };

  return (
    <>
      <div className="m-head">
        <Icon name="plus" />
        <h2>{appending ? "Add files" : "New project"}</h2>
        <div className="steps">
          {stepButton(1, "Sources", 0)}
          {stepButton(2, "Map fields", 1)}
          {stepButton(3, appending ? "Add" : "Create", 2)}
        </div>
        <span className="grow" />
        <button type="button" className="ib" aria-label="Close" onClick={onClose}>
          <Icon name="x" size="sm" />
        </button>
      </div>

      <div className="m-body">
        {problems.length > 0 && (
          <div className="imp-err" role="alert">
            <Icon name="alert" size="sm" />
            <span>{problems.join(" ")}</span>
            <button
              type="button"
              className="ib"
              aria-label="Dismiss"
              onClick={() => setProblems([])}
            >
              <Icon name="x" size="xs" />
            </button>
          </div>
        )}

        {step === 1 && (
          <>
            <div className="imp-top">
              <div
                className={`drop${dragOver ? " over" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setDragOver(true);
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget === event.target) setDragOver(false);
                }}
                onDrop={onDrop}
              >
                <div className="drop-ic">
                  <Icon name="upload" />
                </div>
                <div className="drop-t">Drop files or folders here</div>
                <div className="drop-s">
                  Folders are scanned recursively. Your original files are never changed; export
                  writes translated copies.
                </div>
                <div className="drop-btns">
                  <button
                    type="button"
                    className="btn outline"
                    disabled={busy}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Icon name="file" size="sm" />
                    Choose files…
                  </button>
                  <button
                    type="button"
                    className="btn outline"
                    disabled={busy}
                    onClick={() => folderInput.current?.click()}
                  >
                    <Icon name="folder" size="sm" />
                    Choose folder…
                  </button>
                </div>
                <div className="fmts">
                  {SHOWN_EXTENSIONS.map((ext) => (
                    <span key={ext}>{ext.toUpperCase()}</span>
                  ))}
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  accept={ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
                  onChange={(event) => {
                    const picked = [...(event.target.files ?? [])];
                    event.target.value = "";
                    void stage(picked.map((file) => ({ file, path: file.name })));
                  }}
                />
                <input
                  ref={folderInput}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => {
                    const picked = [...(event.target.files ?? [])];
                    event.target.value = "";
                    void stage(
                      picked.map((file) => ({ file, path: file.webkitRelativePath || file.name })),
                    );
                  }}
                />
              </div>

              <div className="gcard">
                <div className="gc-head">
                  <span className="glogo">
                    <GoogleMark />
                  </span>
                  <div className="gc-t">
                    <b>Google Workspace</b>
                    <span>Docs and Sheets</span>
                  </div>
                </div>
                <GoogleConnect onImport={stageGoogleTables} />
                <div className="or">or a public link</div>
                <div className="field sm">
                  <Icon name="link" size="sm" />
                  <input
                    placeholder="Paste a public Google Sheets URL"
                    aria-label="Public Google Sheets URL"
                    value={sheetUrl}
                    onChange={(event) => setSheetUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void addSheet();
                    }}
                  />
                  <button
                    type="button"
                    className="btn xs"
                    disabled={busy || !sheetUrl.trim()}
                    onClick={() => void addSheet()}
                  >
                    Add
                  </button>
                </div>
                <p className="fine">
                  Public links are imported read-only. Signed-in Drive imports create a separate
                  Monku copy and keep sheet-to-row mappings for optional manual sync.
                </p>
              </div>
            </div>

            <div className="staged">
              <div className="staged-h">
                <b>Staged</b>
                <span>
                  {sources.length
                    ? `${sources.length} source${sources.length === 1 ? "" : "s"} · ${plan.stats.lines || sources.reduce((n, s) => n + s.rows.length, 0)} lines · ${groups.length} layout${groups.length === 1 ? "" : "s"}`
                    : "Nothing staged yet"}
                </span>
              </div>
              {groups.map((group) => (
                <div key={group.signature} className="schema">
                  <div className="sch-h">
                    <b>Layout {group.letter}</b>
                    <span>
                      {group.files.length} source{group.files.length === 1 ? "" : "s"} ·{" "}
                      {group.files.reduce((n, s) => n + s.rows.length, 0)} lines
                    </span>
                    <span className="grow" />
                    <span className="fchips">
                      {group.headers.map((header) => (
                        <span key={header} className="fchip">
                          {header}
                        </span>
                      ))}
                    </span>
                  </div>
                  {group.files.map((source) => (
                    <Fragment key={source.id}>
                      <div className="src">
                        {source.kind === "sheet" ? (
                          <SheetMark />
                        ) : source.kind === "docx" ? (
                          <DocMark />
                        ) : (
                          <Icon name="file" size="sm" />
                        )}
                        <span
                          style={{
                            minWidth: 0,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <span className="p">
                            {source.path.includes("/")
                              ? `${source.path.slice(0, source.path.lastIndexOf("/") + 1)}`
                              : ""}
                          </span>
                          {source.name}
                        </span>
                        {source.grid && (
                          <select
                            className="sel hdr-sel"
                            title="Which row holds the column names"
                            aria-label={`Header row of ${source.name}`}
                            value={source.headerRow ?? 0}
                            onChange={(event) =>
                              setHeaderRow(source.id, Number(event.target.value))
                            }
                          >
                            {source.grid.slice(0, 10).map(
                              (row, index) =>
                                row.some((cell) => cell.trim()) && (
                                  <option key={index} value={index}>
                                    Header: row {index + 1}
                                  </option>
                                ),
                            )}
                          </select>
                        )}
                        <span className="r tabnum">{source.rows.length} rows</span>
                        <span className="kind">{KIND_LABEL[source.kind]}</span>
                        <span className="acts">
                          <button
                            type="button"
                            className="ib"
                            aria-label="Preview"
                            title="Preview raw content"
                            onClick={() => setPreviewId(previewId === source.id ? null : source.id)}
                          >
                            <Icon name="eye" size="sm" />
                          </button>
                          <button
                            type="button"
                            className="ib"
                            aria-label="Remove"
                            title="Remove from this import"
                            onClick={() => remove(source.id)}
                          >
                            <Icon name="x" size="sm" />
                          </button>
                        </span>
                      </div>
                      {previewId === source.id && (
                        <div className="pv">
                          <RawTable headers={source.headers} rows={source.rows} />
                        </div>
                      )}
                    </Fragment>
                  ))}
                </div>
              ))}
              {!sources.length && (
                <p
                  className="muted"
                  style={{
                    padding: 20,
                    textAlign: "center",
                    border: "1px dashed var(--line-2)",
                    borderRadius: 10,
                  }}
                >
                  Nothing staged yet. Add files above, or start an empty project.
                </p>
              )}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {groups.map((group) => {
              const mapping = mappingFor(group.headers);
              const mode = modes[group.signature] ?? "processed";
              const field = (key: ColumnRole, label: string, required: boolean) => {
                const value = mapping[key];
                return (
                  <label className="mf">
                    <span>
                      {label}
                      {required && <i> *</i>}
                    </span>
                    <select
                      className={`sel${required && !value ? " err" : ""}`}
                      value={value}
                      onChange={(event) =>
                        setMapping(group, {
                          [key]: event.target.value,
                          ...(key === "id" || key === "src" ? { speakerIdentifiers: [] } : {}),
                        })
                      }
                    >
                      <option value="">{required ? "Choose a column…" : "— none"}</option>
                      {group.headers.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              };
              const missing = [!mapping.src && "Source text"].filter(Boolean);
              return (
                <div key={group.signature} className="map-card">
                  <div className="map-h">
                    <b>Layout {group.letter}</b>
                    <span>{group.files.map((s) => s.name).join(", ")}</span>
                    <div className="seg">
                      {(["processed", "raw"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          className={mode === option ? "on" : ""}
                          onClick={() =>
                            setModes((current) => ({ ...current, [group.signature]: option }))
                          }
                        >
                          {option === "processed" ? "As Mori sees it" : "Raw"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="map-fields">
                    {field("id", "Text ID", false)}
                    {field("src", "Source text (EN)", true)}
                    {field("tr", "Existing translation", false)}
                    {field("spk", "Speaker", false)}
                    {field("note", "Notes", false)}
                  </div>
                  {(speakerHints.get(group.signature) ?? []).length > 0 && (
                    <div className="map-hint" style={{ flexWrap: "wrap" }}>
                      <span style={{ flexBasis: "100%" }}>
                        Possible character identifiers from text IDs. Select only speakers you
                        recognize; explicit speakers take priority.
                      </span>
                      {(speakerHints.get(group.signature) ?? []).map((hint) => (
                        <label
                          key={hint.identifier}
                          title={hint.example}
                          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                        >
                          <input
                            type="checkbox"
                            checked={mapping.speakerIdentifiers?.includes(hint.identifier) ?? false}
                            onChange={(event) =>
                              setMapping(group, {
                                speakerIdentifiers: event.target.checked
                                  ? [...(mapping.speakerIdentifiers ?? []), hint.identifier]
                                  : (mapping.speakerIdentifiers ?? []).filter(
                                      (id) => id !== hint.identifier,
                                    ),
                              })
                            }
                          />
                          {hint.identifier} ({hint.count})
                        </label>
                      ))}
                    </div>
                  )}
                  {missing.length > 0 ? (
                    <p className="map-hint warn">
                      <Icon name="alert" size="xs" />
                      Choose {missing.join(" and ")} to continue.
                    </p>
                  ) : !mapping.id ? (
                    <p className="map-hint">
                      <Icon name="file" size="xs" />
                      No ID column, so lines get IDs from their file and row, like “chapter1:12”.
                    </p>
                  ) : !mapping.spk && !mapping.speakerIdentifiers?.length ? (
                    <p className="map-hint">
                      <Icon name="users" size="xs" />
                      No speaker column, so lines go to Narrator. You can reassign them later.
                    </p>
                  ) : null}
                  {group.files[0] &&
                    (mode === "raw" ? (
                      <RawTable headers={group.headers} rows={group.files[0].rows} />
                    ) : (
                      <ProcessedTable source={group.files[0]} mapping={mapping} />
                    ))}
                </div>
              );
            })}
            <div className="ai-row">
              <Icon name="sparkle" size="sm" />
              <span>
                AI can suggest these mappings once an AI provider is connected in Settings.
              </span>
              <span className="grow" />
              <button type="button" className="btn outline sm" disabled>
                <Icon name="sparkle" size="sm" />
                Suggest mapping
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="create">
            <div>
              {current && (
                <div className="seg target-seg" role="radiogroup" aria-label="Where the lines go">
                  <button
                    type="button"
                    className={appending ? "on" : ""}
                    onClick={() => setTarget("current")}
                  >
                    <Icon name="plus" size="sm" />
                    Add to “{current.name}”
                  </button>
                  <button
                    type="button"
                    className={appending ? "" : "on"}
                    onClick={() => setTarget("new")}
                  >
                    <Icon name="layers" size="sm" />
                    New project
                  </button>
                </div>
              )}
              {appending ? (
                <p className="append-note">
                  New lines join the project with their own file group. Speakers it already knows
                  keep their voice notes; new speakers become characters. Lines the project already
                  has from the same file are skipped, so adding an updated file only brings in what
                  changed.
                </p>
              ) : (
                <>
                  <label className="mf">
                    <span>Project name</span>
                    <input
                      className="inp lg"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <div className="langs">
                    <label className="mf">
                      <span>From</span>
                      <input className="inp" value="English" readOnly />
                    </label>
                    <Icon name="arrow" size="sm" />
                    <label className="mf">
                      <span>To</span>
                      <input className="inp" value="Japanese" readOnly />
                    </label>
                  </div>
                  <div className="tplb">
                    <div className="tplb-h">
                      <Icon name="layers" size="sm" />
                      Start from templates{" "}
                      <span>optional. You can edit everything afterwards.</span>
                    </div>
                    <div className="tpr">
                      <label>
                        <Icon name="scroll" size="sm" />
                        Context
                      </label>
                      <select
                        className="sel"
                        value={contextId}
                        onChange={(event) => setContextId(event.target.value)}
                      >
                        <option value="">— Empty</option>
                        {contextTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="tpr">
                      <label>
                        <Icon name="users" size="sm" />
                        Characters
                      </label>
                      <span className="muted" style={{ fontSize: 12 }}>
                        Speakers become characters. A name that matches a saved character template
                        fills in its voice notes.
                      </span>
                    </div>
                    <div className="tpr">
                      <label>
                        <Icon name="book" size="sm" />
                        Glossary
                      </label>
                      <select
                        className="sel"
                        value={glossaryId}
                        onChange={(event) => setGlossaryId(event.target.value)}
                      >
                        <option value="">— Empty</option>
                        {glossaryTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.terms.length})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {!readTemplates().length && (
                    <p className="fine" style={{ marginTop: 12 }}>
                      Save templates from the Templates menu, the Glossary screen or a speaker card.
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="summary">
              <h3>{appending ? "What gets added" : "What gets created"}</h3>
              {sources.length === 0 ? (
                <p style={{ fontSize: 12.5, color: "var(--text-2)" }}>
                  An empty project. Add sources later from Files.
                </p>
              ) : (
                <>
                  <p className="muted" style={{ fontSize: 12 }}>
                    Detected columns:{" "}
                    {groups
                      .map(
                        (group) =>
                          `Layout ${group.letter}: ${mappingFor(group.headers).src || "source missing"}`,
                      )
                      .join(" · ")}{" "}
                    <button
                      type="button"
                      className="btn xs outline"
                      onClick={() => {
                        setSkippedMapping(false);
                        setStep(2);
                      }}
                    >
                      Edit mappings
                    </button>
                  </p>
                  {plan.rows.slice(0, 3).map((row) => (
                    <p
                      key={row.id}
                      className="muted"
                      style={{
                        fontSize: 11.5,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {row.id}: {row.source}
                    </p>
                  ))}
                  <div className="sr">
                    <b>{plan.stats.lines}</b>
                    <p>
                      lines from {sources.length} source{sources.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="sr">
                    <b>{plan.stats.existing}</b>
                    <p>
                      existing translations
                      <small>Kept as dev drafts, never as your final text.</small>
                    </p>
                  </div>
                  <div className="sr">
                    <b>{plan.stats.speakers}</b>
                    <p>
                      {appending ? "new speakers → characters" : "speakers → characters"}
                      <small>
                        {appending
                          ? "Speakers the project already has are reused."
                          : "Lines without a speaker go to Narrator."}
                      </small>
                    </p>
                  </div>
                  {plan.stats.alreadyPresent > 0 && (
                    <div className="sr">
                      <b>{plan.stats.alreadyPresent}</b>
                      <p>
                        lines already in the project
                        <small>
                          Not added again; their translations stay. The project keeps this newer
                          copy of the file for export.
                        </small>
                      </p>
                    </div>
                  )}
                  <div className="sr">
                    <b>{plan.stats.duplicateLines}</b>
                    <p>
                      lines with duplicate English
                      <small>Shown side by side so you can reuse a translation.</small>
                    </p>
                  </div>
                  {plan.stats.sheets > 0 && (
                    <div className="sr">
                      <b>{plan.stats.sheets}</b>
                      <p>
                        Google worksheet{plan.stats.sheets === 1 ? "" : "s"}
                        <small>
                          Public links are read-only; signed-in Drive imports can sync curated text
                          to their Monku-created copies.
                        </small>
                      </p>
                    </div>
                  )}
                </>
              )}
              {plan.warnings.length > 0 && (
                <p className="fine" style={{ marginTop: 10 }}>
                  {plan.warnings.length} note{plan.warnings.length === 1 ? "" : "s"}:{" "}
                  {plan.warnings.slice(0, 2).join(" ")}
                </p>
              )}
              {sources.length > 0 && plan.issues.length > 0 && (
                <div className="imp-err" role="alert">
                  <Icon name="alert" size="sm" />
                  <span>
                    Fix these before starting: {plan.issues.slice(0, 4).join(" ")}
                    {plan.issues.length > 4 && ` (and ${plan.issues.length - 4} more)`}
                  </span>
                </div>
              )}
              {createError && (
                <div className="imp-err" role="alert">
                  <Icon name="alert" size="sm" />
                  <span>{createError}</span>
                </div>
              )}
              <p className="fine" style={{ marginTop: 10 }}>
                Saved in the Monku project library (native on Windows, browser storage in the web
                preview).
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="m-foot">
        <span className="muted" style={{ fontSize: 12 }}>
          Step {step} of 3
        </span>
        {step === 1 && (
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setTarget("new");
              setStep(3);
            }}
          >
            Start empty project
          </button>
        )}
        <span className="grow" />
        {step > 1 ? (
          <button
            type="button"
            className="btn"
            onClick={() => setStep(step === 3 && skippedMapping ? 1 : step === 3 ? 2 : 1)}
          >
            Back
          </button>
        ) : (
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        )}
        {step === 1 && (
          <button
            type="button"
            className="btn primary"
            disabled={!sources.length || busy}
            onClick={() => {
              setSkippedMapping(!needsMapping);
              setStep(needsMapping ? 2 : 3);
            }}
          >
            {needsMapping ? "Map fields" : "Review import"} <Icon name="arrow" size="sm" />
          </button>
        )}
        {step === 2 && (
          <button
            type="button"
            className="btn primary"
            disabled={!mapsValid}
            onClick={() => setStep(3)}
          >
            Continue <Icon name="arrow" size="sm" />
          </button>
        )}
        {step === 3 && (
          <button
            type="button"
            className="btn primary"
            disabled={!canStart}
            onClick={() => void create()}
          >
            <Icon name="check" size="sm" />
            {creating ? "Saving…" : appending ? "Add to project" : "Start project"}
          </button>
        )}
      </div>
    </>
  );
}

function RawTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <table className="tbl">
      <thead>
        <tr>
          {headers.map((header) => (
            <th key={header}>{header}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 6).map((cells, rowIndex) => (
          <tr key={rowIndex}>
            {headers.map((_, index) => (
              <td key={index}>{cells[index] ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ProcessedTable({ source, mapping }: { source: StagedTable; mapping: Mapping }) {
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>Text ID</th>
          <th>Speaker</th>
          <th>Source (EN)</th>
          <th>Existing translation</th>
        </tr>
      </thead>
      <tbody>
        {processedPreview(source, mapping).map((line, index) => (
          <tr key={index}>
            <td className="mono">{line.id || <span className="empty">—</span>}</td>
            <td>{line.speaker || <span className="muted">Narrator</span>}</td>
            <td>{line.source}</td>
            <td className="ja">{line.existing || <span className="empty">—</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
