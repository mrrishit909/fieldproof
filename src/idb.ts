// The device store: an IndexedDB database with the mutation queue and the last job data the server sent.
// Photos are kept as ArrayBuffers, which every engine stores reliably (WebKit can refuse Blobs in some modes).
let conn: Promise<IDBDatabase> | null = null;
const NAME = "fieldproof";

const open = () => conn ??= new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("queue", { keyPath: "id" }); r.result.createObjectStore("kv"); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

async function run<T>(store: "queue" | "kv", mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((res, rej) => {
    const tx = db.transaction(store, mode), req = f(tx.objectStore(store));
    // Resolve on transaction complete, not request success: only then is the write durable.
    tx.oncomplete = () => res(req.result);
    tx.onerror = tx.onabort = () => rej(tx.error ?? req.error);
  });
}

export const queueAll = <T,>() => run<T[]>("queue", "readonly", (s) => s.getAll());
export const queuePut = (item: object) => run("queue", "readwrite", (s) => s.put(item));
export const kvGet = <T,>(key: string) => run<T | undefined>("kv", "readonly", (s) => s.get(key));
export const kvPut = (key: string, value: unknown) => run("kv", "readwrite", (s) => s.put(value, key));

export async function wipeDevice(): Promise<void> {
  if (conn) (await conn.catch(() => null))?.close();
  conn = null;
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase(NAME); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}
