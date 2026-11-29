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

/** Data writes go through here so every change triggers an auto-save to the save folder. */
const write = <T>(p: Promise<T>) => p.then((r) => (scheduleSave(), r));

export async function loadProfile(): Promise<Profile> {
  const p = await kvGet<Profile>('profile');
  const d = defaultProfile();
  return p ? { ...d, ...p, labels: { ...d.labels, ...p.labels } } : d;
}
export const saveProfile = (p: Profile) => write(kvSet('profile', p));

export const listClients = () => tx<Client[]>('clients', 'readonly', (s) => s.getAll() as IDBRequest<Client[]>);
export const saveClient = (c: Client) => write(tx('clients', 'readwrite', (s) => void s.put(c)));
export const deleteClient = (id: string) => write(tx('clients', 'readwrite', (s) => void s.delete(id)));

export const listInvoices = () => tx<Invoice[]>('invoices', 'readonly', (s) => s.getAll() as IDBRequest<Invoice[]>);
export const saveInvoice = (i: Invoice) => write(tx('invoices', 'readwrite', (s) => void s.put(i)));
export const deleteInvoice = (id: string) => write(tx('invoices', 'readwrite', (s) => void s.delete(id)));

export const listEntries = () => tx<Entry[]>('entries', 'readonly', (s) => s.getAll() as IDBRequest<Entry[]>);
export const saveEntry = (e: Entry) => write(tx('entries', 'readwrite', (s) => void s.put(e)));
export const deleteEntry = (id: string) => write(tx('entries', 'readwrite', (s) => void s.delete(id)));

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

export const DATA_FILE = 'autinvoicer-data.json';

/** Live status of the save folder, shown in the top bar. */
export interface SaveStatus {
  state: 'none' | 'ok' | 'saving' | 'needs-permission' | 'error' | 'unsupported';
  folder?: string;
  lastSaved?: Date;
  error?: string;
}
let status: SaveStatus = { state: folderSupported() ? 'none' : 'unsupported' };
const listeners = new Set<(s: SaveStatus) => void>();
export const onSaveStatus = (fn: (s: SaveStatus) => void) => (listeners.add(fn), fn(status), () => listeners.delete(fn));
const setStatus = (s: Partial<SaveStatus>) => {
  status = { ...status, ...s };
  listeners.forEach((fn) => fn(status));
};
export const saveStatus = () => status;

export async function chooseFolder(): Promise<string> {
  const h: DirHandle = await (window as any).showDirectoryPicker({ id: 'autinvoicer', mode: 'readwrite', startIn: 'desktop' });
  await kvSet('folder', h);
  setStatus({ state: 'ok', folder: h.name, error: undefined });
  return h.name;
}

export async function folderName(): Promise<string | undefined> {
  const h = await kvGet<DirHandle>('folder');
  return h?.name;
}

export async function forgetFolder() {
  await kvSet('folder', undefined);
  setStatus({ state: 'none', folder: undefined });
}

/** Returns the folder if we may write to it. Only asks for permission when `interactive` (needs a click). */
async function folder(interactive = false): Promise<DirHandle | undefined> {
  const h = await kvGet<DirHandle>('folder');
  if (!h) return undefined;
  let p = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
  if (p !== 'granted' && interactive) {
    try {
      p = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'denied';
    } catch {
      p = 'denied';
    }
  }
  if (p !== 'granted') {
    setStatus({ state: 'needs-permission', folder: h.name });
    return undefined;
  }
  return h;
}

/** Checks the save folder on startup without prompting. */
export async function initSaveFolder(): Promise<void> {
  if (!folderSupported()) return;
  const h = await kvGet<DirHandle>('folder');
  if (!h) return setStatus({ state: 'none' });
  const ok = await folder(false);
  if (ok) setStatus({ state: 'ok', folder: h.name });
}

/** Asks again for access to the save folder (call from a click), then saves. */
export async function reconnectFolder(): Promise<boolean> {
  const dir = await folder(true);
  if (!dir) return false;
  setStatus({ state: 'ok', folder: dir.name });
  await saveNow();
  return true;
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

/**
 * Writes everything to autinvoicer-data.json in the save folder, plus one dated copy per day
 * in backups/ (so a mistake can always be undone by importing yesterday's file).
 */
// ---------- Changes made by others (AI agents via the MCP server, another browser) ----------

let merging = false;
/** If the save file changed since this app last wrote it, merge it in. Returns true if anything was merged. */
export async function mergeExternalChanges(): Promise<boolean> {
  if (merging) return false;
  const dir = await folder();
  if (!dir) return false;
  let file: File;
  try {
    file = await (await dir.getFileHandle(DATA_FILE)).getFile();
  } catch {
    return false;
  }
  const known = await kvGet<number>('fileMtime');
  if (known === file.lastModified) return false;
  merging = true;
  try {
    const data = JSON.parse(await file.text());
    if (data?.app !== 'autinvoicer') return false;
    if (known === undefined) {
      // First check after updating the app: nothing to compare against, just remember it.
      await kvSet('fileMtime', file.lastModified);
      return false;
    }
    await importBackup(data, { replaceProfile: false });
    await kvSet('fileMtime', file.lastModified);
    return true;
  } catch {
    return false;
  } finally {
    merging = false;
  }
}

export async function saveNow(): Promise<boolean> {
  const dir = await folder();
  if (!dir) return false;
  setStatus({ state: 'saving' });
  try {
    // Never overwrite what an agent added in the meantime.
    await mergeExternalChanges();
    const json = JSON.stringify(await exportBackup(), null, 1);
    await writeFile(dir, DATA_FILE, json);
    await kvSet('fileMtime', (await (await dir.getFileHandle(DATA_FILE)).getFile()).lastModified);
    const day = new Date().toISOString().slice(0, 10);
    const backups = await dir.getDirectoryHandle('backups', { create: true });
    await writeFile(backups, `autinvoicer-data-${day}.json`, json);
    setStatus({ state: 'ok', folder: dir.name, lastSaved: new Date(), error: undefined });
    return true;
  } catch (e: any) {
    setStatus({ state: 'error', error: e?.message ?? String(e) });
    return false;
  }
}

/** Kept for older call sites. */
export const saveBackupToFolder = saveNow;

let timer: ReturnType<typeof setTimeout> | undefined;
/** Debounced auto-save after every change. */
export function scheduleSave() {
  clearTimeout(timer);
  timer = setTimeout(() => void saveNow(), 600);
}

/** Reads autinvoicer-data.json from the save folder, if present. */
export async function readDataFile(): Promise<Backup | undefined> {
  const dir = await folder();
  if (!dir) return undefined;
  try {
    const fh = await dir.getFileHandle(DATA_FILE);
    return JSON.parse(await (await fh.getFile()).text());
  } catch {
    return undefined;
  }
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
