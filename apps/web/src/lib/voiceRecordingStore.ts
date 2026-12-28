import { createLocalFileStore } from "./localFileStore";
import { readStoredComposerDrafts, useComposerDraftStore } from "../composerDraftStore";
import { usePromptStashStore } from "../promptStashStore";

// The server deletes pending uploads after a day, and an in-app recording has no original file
// to attach again, so its bytes stay here (too large for the localStorage drafts) until
// no draft or stashed prompt names it.
const DATABASE_NAME = "t3code:voice-recordings";
const STORE_NAME = "recordings";
// Another tab may have saved a recording its draft has not persisted yet.
const PRUNE_MIN_AGE_MS = 60 * 60 * 1000;

interface StoredRecording {
  readonly file: File;
  readonly savedAt: number;
}

const withStore = createLocalFileStore(DATABASE_NAME, STORE_NAME);

function referencedRecordingNames(): Set<string> {
  const names = new Set<string>();
  for (const draft of Object.values(useComposerDraftStore.getState().draftsByThreadKey)) {
    for (const file of draft.files) names.add(file.name);
  }
  // Other tabs' drafts reach this tab only through storage.
  for (const draft of readStoredComposerDrafts()) {
    for (const file of draft.files ?? []) names.add(file.name);
  }
  for (const entry of usePromptStashStore.getState().entries) {
    for (const file of entry.files ?? []) names.add(file.name);
  }
  return names;
}

async function pruneRecordings(now: number): Promise<void> {
  const keep = referencedRecordingNames();
  await withStore("readwrite", (store) => {
    const request = store.openCursor();
    request.addEventListener("success", () => {
      const cursor = request.result;
      if (!cursor) return;
      const entry = cursor.value as StoredRecording;
      if (!keep.has(String(cursor.key)) && now - entry.savedAt > PRUNE_MIN_AGE_MS) {
        cursor.delete();
      }
      cursor.continue();
    });
  });
}

/** Recording names are unique (`recording-<ms>.wav`), so the name keys the bytes. */
export function saveVoiceRecording(file: File): void {
  if (typeof indexedDB === "undefined") return;
  const now = Date.now();
  const entry: StoredRecording = { file, savedAt: now };
  void withStore("readwrite", (store) => store.put(entry, file.name))
    .then(() => pruneRecordings(now))
    .catch(() => undefined);
}

export async function readVoiceRecording(file: {
  readonly name: string;
  readonly sizeBytes: number;
}): Promise<File | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const entry = (await withStore("readonly", (store) => store.get(file.name))) as
      | StoredRecording
      | undefined;
    return entry?.file instanceof File && entry.file.size === file.sizeBytes ? entry.file : null;
  } catch {
    return null;
  }
}

export function forgetVoiceRecording(name: string): void {
  if (typeof indexedDB === "undefined") return;
  void withStore("readwrite", (store) => store.delete(name)).catch(() => undefined);
}
