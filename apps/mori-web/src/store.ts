import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MoriCharacter, MoriGlossaryEntry, MoriProject, MoriRow } from "./model.ts";
import { withSpeaker } from "./insights.ts";
import { saveProject } from "./library.ts";
import { clearPendingEdits, recordPendingEdit } from "./recovery-journal.ts";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "error"; message: string };

export interface MoriActions {
  updateProject: (update: (current: MoriProject) => MoriProject, requireJournal?: boolean) => void;
  updateRow: (id: string, update: (row: MoriRow) => MoriRow) => void;
  renameProject: (name: string) => void;
  setContext: (field: "global" | "project", text: string) => void;
  addCharacter: (fields?: Partial<MoriCharacter>) => string;
  updateCharacter: (id: string, patch: Partial<MoriCharacter>) => void;
  /** Removes the definition and unassigns its lines. */
  removeCharacter: (id: string) => void;
  addGlossary: (fields?: Partial<MoriGlossaryEntry>) => string;
  updateGlossary: (id: string, patch: Partial<MoriGlossaryEntry>) => void;
  removeGlossary: (id: string) => void;
}

const slugId = (name: string) =>
  name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "") || "CHAR";

const AUTOSAVE_DELAY_MS = 400;
const RETRY_DELAY_MS = 5000;

/**
 * The open project plus autosave. Edits are queued per project and written after a short pause,
 * so switching projects can't drop the last edits. A failed write goes back in the queue.
 */
export function useProjectStore() {
  const [project, setProject] = useState<MoriProject | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const currentRef = useRef<MoriProject | null>(null);
  const queue = useRef(new Map<string, MoriProject>());
  const timer = useRef<number | undefined>(undefined);
  const flushing = useRef(false);
  const editGeneration = useRef(0);
  const activeProjectId = useRef<string | null>(null);
  const saveFailures = useRef(new Map<string, string>());

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (flushing.current || !queue.current.size) return;
    flushing.current = true;
    const batch = [...queue.current.values()];
    const generationAtFlush = editGeneration.current;
    queue.current.clear();
    let failed = false;
    if (batch.some((next) => next.id === activeProjectId.current)) setSave({ kind: "saving" });
    try {
      for (const next of batch) {
        try {
          await saveProject(next);
          clearPendingEdits(next.id, next.lastModified);
          saveFailures.current.delete(next.id);
        } catch (cause) {
          failed = true;
          // Never put an older snapshot over edits queued during the write.
          if (!queue.current.has(next.id)) queue.current.set(next.id, next);
          const message = cause instanceof Error ? cause.message : "Unknown storage error.";
          saveFailures.current.set(next.id, message);
          if (next.id === activeProjectId.current) setSave({ kind: "error", message });
        }
      }
      if (
        batch.some((next) => next.id === activeProjectId.current) &&
        !saveFailures.current.has(activeProjectId.current!)
      ) {
        if (queue.current.size === 0 && generationAtFlush === editGeneration.current) {
          setSave({ kind: "saved", at: Date.now() });
        } else {
          setSave({ kind: "saving" });
        }
      }
    } finally {
      flushing.current = false;
      window.clearTimeout(timer.current);
      if (queue.current.size)
        timer.current = window.setTimeout(
          () => void flush(),
          failed ? RETRY_DELAY_MS : AUTOSAVE_DELAY_MS,
        );
    }
  }, []);

  const enqueue = useCallback(
    (next: MoriProject) => {
      queue.current.set(next.id, next);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
    },
    [flush],
  );

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (queue.current.size || flushing.current || save.kind === "saving") event.preventDefault();
    };
    const hide = () => void flush();
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", hide);
    };
  }, [flush, save.kind]);

  /** Shows a project that is already saved, without writing it again. */
  const load = useCallback((next: MoriProject) => {
    currentRef.current = next;
    activeProjectId.current = next.id;
    setProject(next);
    const failure = saveFailures.current.get(next.id);
    setSave(failure ? { kind: "error", message: failure } : { kind: "idle" });
  }, []);

  /** A crash journal is newer than disk: queue it for autosave immediately. */
  const restoreUnsaved = useCallback(
    (next: MoriProject) => {
      currentRef.current = next;
      activeProjectId.current = next.id;
      setProject(next);
      enqueue(next);
      setSave({ kind: "saving" });
    },
    [enqueue],
  );

  /** Closes the open project, for example after it was deleted. */
  const unload = useCallback(() => {
    currentRef.current = null;
    activeProjectId.current = null;
    setProject(null);
    setSave({ kind: "idle" });
  }, []);

  /** Drops any queued write for a project that is being deleted, so autosave can't bring it back. */
  const forget = useCallback((id: string) => {
    queue.current.delete(id);
    clearPendingEdits(id);
  }, []);

  const actions = useMemo<MoriActions>(() => {
    const change = (
      update: (current: MoriProject) => MoriProject,
      rowId?: string,
      requireJournal = false,
    ) => {
      const current = currentRef.current;
      if (!current) {
        if (requireJournal) throw Error("No open project.");
        return;
      }
      const updated = update(current);
      if (updated === current) return;
      const timestamp = Math.max(Date.now(), (Date.parse(current.lastModified) || 0) + 1);
      const next = { ...updated, lastModified: new Date(timestamp).toISOString() };
      // Batch delivery must not be acknowledged before its recovery data exists.
      // React's deferred state updater is not a persistence boundary.
      recordPendingEdit(current, next, rowId, requireJournal);
      currentRef.current = next;
      editGeneration.current += 1;
      enqueue(next);
      setSave({ kind: "saving" });
      setProject(next);
    };
    return {
      updateProject: (update, requireJournal) => change(update, undefined, requireJournal),
      updateRow: (id, update) =>
        change(
          (p) => ({ ...p, rows: p.rows.map((row) => (row.id === id ? update(row) : row)) }),
          id,
        ),
      renameProject: (name) => change((p) => ({ ...p, name })),
      setContext: (field, text) =>
        change((p) => ({ ...p, context: { ...p.context, [field]: text } })),
      addCharacter: (fields) => {
        const base = slugId(fields?.name ?? "");
        const id = `${base}_${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
        change((p) => ({
          ...p,
          characters: [
            ...p.characters,
            {
              id,
              name: "New character",
              role: "",
              tone: "",
              description: "",
              ...fields,
            },
          ],
        }));
        return id;
      },
      updateCharacter: (id, patch) =>
        change((p) => ({
          ...p,
          characters: p.characters.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),
      removeCharacter: (id) =>
        change((p) => ({
          ...p,
          characters: p.characters.filter((c) => c.id !== id),
          rows: p.rows.map((row) => (row.characterId === id ? withSpeaker(row, undefined) : row)),
        })),
      addGlossary: (fields) => {
        const id = crypto.randomUUID();
        change((p) => ({
          ...p,
          glossary: [{ id, en: "", jp: "", explanation: "", ...fields }, ...p.glossary],
        }));
        return id;
      },
      updateGlossary: (id, patch) =>
        change((p) => ({
          ...p,
          glossary: p.glossary.map((term) => (term.id === id ? { ...term, ...patch } : term)),
        })),
      removeGlossary: (id) =>
        change((p) => ({ ...p, glossary: p.glossary.filter((term) => term.id !== id) })),
    };
  }, [enqueue]);

  return { project, save, actions, load, restoreUnsaved, unload, forget };
}
