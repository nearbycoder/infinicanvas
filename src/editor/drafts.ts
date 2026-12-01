import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

export type Draft =
  | { kind: "element"; data: OrderedExcalidrawElement }
  | { kind: "file"; data: BinaryFileData };
export type Revision = Pick<OrderedExcalidrawElement, "version" | "versionNonce">;
export function compareRevision(left: Revision, right: Revision) {
  return left.version - right.version || right.versionNonce - left.versionNonce;
}
export function draftKey(item: Draft) {
  return `${item.kind}/${item.data.id}`;
}
export function compareDraft(left: Draft, right: Draft) {
  return left.kind === "element" && right.kind === "element"
    ? compareRevision(left.data, right.data)
    : 0;
}

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("infinicanvas-drafts", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("changes", { keyPath: ["scope", "key"] });
      store.createIndex("scope", "scope");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
  });
  return database;
}

export async function readDrafts(scope: string): Promise<Draft[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("changes").objectStore("changes").index("scope").getAll(scope);
    request.onsuccess = () => resolve(request.result.map((row: { item: Draft }) => row.item));
    request.onerror = () => reject(request.error);
  });
}

// The revision check runs in the same transaction as the write. Two tabs can
// replay their outboxes without a late acknowledgment erasing a newer edit.
export async function writeDrafts(scope: string, items: Draft[], acknowledge = false) {
  if (!items.length) return;
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("changes", "readwrite");
    const store = transaction.objectStore("changes");
    for (const item of items) {
      const key = draftKey(item);
      const request = store.get([scope, key]);
      request.onsuccess = () => {
        const previous: Draft | undefined = request.result?.item;
        if (previous && compareDraft(item, previous) < 0) return;
        if (acknowledge) store.delete([scope, key]);
        else store.put({ scope, key, item });
      };
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}
