// Local storage in the browser (IndexedDB) plus an optional data folder on disk
// (File System Access API, Edge/Chrome) where PDFs and a JSON backup are written.

import { Client, Invoice, Profile, defaultProfile } from './model';
import type { Entry } from './ledger';

const DB_NAME = 'autinvoicer';
const DB_VERSION = 2;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['kv', 'clients', 'invoices', 'entries']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, s === 'kv' ? undefined : { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= open());

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => resolve(r ? (r.result as T) : (undefined as T));
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const kvGet = <T>(key: string) => tx<T | undefined>('kv', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const kvSet = (key: string, value: unknown) => tx('kv', 'readwrite', (s) => void s.put(value, key));

export async function loadProfile(): Promise<Profile> {
  const p = await kvGet<Profile>('profile');
  const d = defaultProfile();
  return p ? { ...d, ...p, labels: { ...d.labels, ...p.labels } } : d;
}
export const saveProfile = (p: Profile) => kvSet('profile', p);

export const listClients = () => tx<Client[]>('clients', 'readonly', (s) => s.getAll() as IDBRequest<Client[]>);
export const saveClient = (c: Client) => tx('clients', 'readwrite', (s) => void s.put(c));
export const deleteClient = (id: string) => tx('clients', 'readwrite', (s) => void s.delete(id));

export const listInvoices = () => tx<Invoice[]>('invoices', 'readonly', (s) => s.getAll() as IDBRequest<Invoice[]>);
export const saveInvoice = (i: Invoice) => tx('invoices', 'readwrite', (s) => void s.put(i));
export const deleteInvoice = (id: string) => tx('invoices', 'readwrite', (s) => void s.delete(id));

export const listEntries = () => tx<Entry[]>('entries', 'readonly', (s) => s.getAll() as IDBRequest<Entry[]>);
export const saveEntry = (e: Entry) => tx('entries', 'readwrite', (s) => void s.put(e));
export const deleteEntry = (id: string) => tx('entries', 'readwrite', (s) => void s.delete(id));

// ---------- Backup ----------

export interface Backup {
  app: 'autinvoicer';
  version: 1;
  exportedAt: string;
  profile: Profile;
  clients: Client[];
  invoices: Invoice[];
  entries?: Entry[];
}

export async function exportBackup(): Promise<Backup> {
  return {
    app: 'autinvoicer',
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: await loadProfile(),
    clients: await listClients(),
    invoices: await listInvoices(),
    entries: await listEntries(),
  };
}

/** Merges a backup into local data. Existing records with the same id are replaced. */
export async function importBackup(b: Backup, opts: { replaceProfile: boolean }): Promise<{ clients: number; invoices: number; entries: number }> {
  if (b.app !== 'autinvoicer') throw new Error('This file is not an autinvoicer backup.');
  if (opts.replaceProfile && b.profile) await saveProfile({ ...defaultProfile(), ...b.profile });
  for (const c of b.clients ?? []) await saveClient(c);
  for (const i of b.invoices ?? []) await saveInvoice(i);
  for (const e of b.entries ?? []) await saveEntry(e);
  return { clients: b.clients?.length ?? 0, invoices: b.invoices?.length ?? 0, entries: b.entries?.length ?? 0 };
}

// ---------- Data folder (File System Access API) ----------

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: string }) => Promise<PermissionState>;
};

export const folderSupported = () => typeof (window as any).showDirectoryPicker === 'function';

export async function chooseFolder(): Promise<string> {
  const h: DirHandle = await (window as any).showDirectoryPicker({ id: 'autinvoicer', mode: 'readwrite' });
  await kvSet('folder', h);
  return h.name;
}

export async function folderName(): Promise<string | undefined> {
  const h = await kvGet<DirHandle>('folder');
  return h?.name;
}

export async function forgetFolder() {
  await kvSet('folder', undefined);
}

async function folder(): Promise<DirHandle | undefined> {
  const h = await kvGet<DirHandle>('folder');
  if (!h) return undefined;
  let p = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
  if (p !== 'granted') p = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'denied';
  return p === 'granted' ? h : undefined;
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Blob | string) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await (fh as any).createWritable();
  await w.write(data);
  await w.close();
}

/** Saves the PDF to the data folder if one is connected; returns true if written there. */
export async function savePdfToFolder(fileName: string, bytes: Uint8Array, year: number): Promise<boolean> {
  const dir = await folder();
  if (!dir) return false;
  const sub = await dir.getDirectoryHandle(String(year), { create: true });
  await writeFile(sub, fileName, new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  return true;
}

/** Writes a file into a sub folder of the data folder (e.g. receipts/2026). */
export async function saveFileToFolder(path: string[], fileName: string, data: Blob | string): Promise<boolean> {
  let dir: FileSystemDirectoryHandle | undefined = await folder();
  if (!dir) return false;
  for (const p of path) dir = await dir.getDirectoryHandle(p, { create: true });
  await writeFile(dir, fileName, data);
  return true;
}

export async function saveBackupToFolder(): Promise<boolean> {
  const dir = await folder();
  if (!dir) return false;
  await writeFile(dir, 'autinvoicer-data.json', JSON.stringify(await exportBackup(), null, 2));
  return true;
}

export function download(name: string, data: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
