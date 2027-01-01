import type {DraftData} from "./pins";
import type {StoredDocumentRecord, StoredImageRecord} from "./types";

let dbName = "pinpoint-db";
const DB_VERSION = 2;
const STORE_IMAGES = "images";
const STORE_DOCUMENTS = "documents";
const STORE_META = "meta";

export interface StoredMeta {
  key: "settings";
  baseFolder: string;
  activeImageId: string | null;
  nextImageSeq: number;
}

export interface PendingEditorSnapshot {
  draftPin: DraftData | null;
  editingImageId: string | null;
  editingCommentId: string | null;
  editorText: string;
}

let pendingEditorKey = "pinpoint-pending-editor";

/** Gives a session its own storage, so its images never mix with other work. */
export function useSessionStorage(sessionId: string): void {
  dbName = `pinpoint-session-${sessionId}`;
  pendingEditorKey = `pinpoint-pending-editor-${sessionId}`;
}

export function savePendingEditorSync(snapshot: PendingEditorSnapshot): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(pendingEditorKey, JSON.stringify(snapshot));
    }
  } catch {
    // Ignore storage access errors
  }
}

export function takePendingEditorSync(): PendingEditorSnapshot | null {
  try {
    if (typeof localStorage === "undefined") {
      return null;
    }
    const raw = localStorage.getItem(pendingEditorKey);
    if (!raw) {
      return null;
    }
    localStorage.removeItem(pendingEditorKey);
    return JSON.parse(raw) as PendingEditorSnapshot;
  } catch {
    return null;
  }
}

export function clearPendingEditorSync(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(pendingEditorKey);
    }
  } catch {
    // Ignore storage access errors
  }
}

const DEFAULT_META: StoredMeta = {
  key: "settings",
  baseFolder: "",
  activeImageId: null,
  nextImageSeq: 1
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_IMAGES)) {
        db.createObjectStore(STORE_IMAGES, {keyPath: "id"});
      }
      if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
        db.createObjectStore(STORE_DOCUMENTS, {keyPath: "id"});
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, {keyPath: "key"});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open IndexedDB"));
  });
}

function runTx<T>(
  mode: IDBTransactionMode,
  stores: string[],
  work: (tx: IDBTransaction) => Promise<T> | IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        let resultValue: T | undefined;
        let hasResult = false;

        tx.oncomplete = () => {
          db.close();
          if (hasResult) {
            resolve(resultValue as T);
          } else {
            resolve(undefined as T);
          }
        };
        tx.onerror = () => {
          const err = tx.error ?? new Error("IndexedDB transaction failed");
          db.close();
          reject(err);
        };
        tx.onabort = () => {
          const err = tx.error ?? new Error("IndexedDB transaction aborted");
          db.close();
          reject(err);
        };

        try {
          const out = work(tx);
          if (out instanceof IDBRequest) {
            out.onsuccess = () => {
              resultValue = out.result;
              hasResult = true;
            };
          } else {
            out
              .then((val) => {
                resultValue = val;
                hasResult = true;
              })
              .catch((err) => {
                reject(err);
                tx.abort();
              });
          }
        } catch (err) {
          reject(err);
          tx.abort();
        }
      })
  );
}

export async function loadAllStored(): Promise<{
  images: StoredImageRecord[];
  documents: StoredDocumentRecord[];
  meta: StoredMeta;
}> {
  if (typeof indexedDB === "undefined") {
    return {images: [], documents: [], meta: {...DEFAULT_META}};
  }
  return runTx("readonly", [STORE_IMAGES, STORE_DOCUMENTS, STORE_META], async (tx) => {
    const imagesReq = tx.objectStore(STORE_IMAGES).getAll() as IDBRequest<StoredImageRecord[]>;
    const documentsReq = tx.objectStore(STORE_DOCUMENTS).getAll() as IDBRequest<
      StoredDocumentRecord[]
    >;
    const metaReq = tx.objectStore(STORE_META).get("settings") as IDBRequest<
      StoredMeta | undefined
    >;

    const [images, documents, meta] = await Promise.all([
      new Promise<StoredImageRecord[]>((resolve, reject) => {
        imagesReq.onsuccess = () => resolve(imagesReq.result ?? []);
        imagesReq.onerror = () => reject(imagesReq.error);
      }),
      new Promise<StoredDocumentRecord[]>((resolve, reject) => {
        documentsReq.onsuccess = () => resolve(documentsReq.result ?? []);
        documentsReq.onerror = () => reject(documentsReq.error);
      }),
      new Promise<StoredMeta | undefined>((resolve, reject) => {
        metaReq.onsuccess = () => resolve(metaReq.result);
        metaReq.onerror = () => reject(metaReq.error);
      })
    ]);

    images.sort((a, b) => a.order - b.order);
    documents.sort((a, b) => a.order - b.order);
    return {
      images,
      documents,
      meta: meta ?? {...DEFAULT_META}
    };
  });
}

export async function saveStoredImage(record: StoredImageRecord): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_IMAGES], (tx) =>
    tx.objectStore(STORE_IMAGES).put(record)
  );
}

export async function deleteStoredImage(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_IMAGES], (tx) =>
    tx.objectStore(STORE_IMAGES).delete(id)
  );
}

export async function saveStoredDocument(record: StoredDocumentRecord): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_DOCUMENTS], (tx) =>
    tx.objectStore(STORE_DOCUMENTS).put(record)
  );
}

export async function deleteStoredDocument(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_DOCUMENTS], (tx) =>
    tx.objectStore(STORE_DOCUMENTS).delete(id)
  );
}

export async function saveStoredMeta(meta: StoredMeta): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_META], (tx) =>
    tx.objectStore(STORE_META).put(meta)
  );
}

export async function clearAllStored(): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  await runTx("readwrite", [STORE_IMAGES, STORE_DOCUMENTS, STORE_META], async (tx) => {
    tx.objectStore(STORE_IMAGES).clear();
    tx.objectStore(STORE_DOCUMENTS).clear();
    tx.objectStore(STORE_META).clear();
  });
}
