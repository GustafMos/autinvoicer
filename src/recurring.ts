// Suggestions for entries you add again and again, and recurring entries that come due.

import type { Entry, EntryKind, Repeat } from './ledger';

export const REPEAT_LABELS: Record<Repeat, string> = { monthly: 'every month', quarterly: 'every 3 months', yearly: 'every year' };
const MONTHS: Record<Repeat, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Same thing again: same kind, category, description and vendor (ignoring case and spacing). */
export const seriesKey = (e: Pick<Entry, 'kind' | 'category' | 'description' | 'party'>) =>
  [e.kind, e.category, e.description, e.party].map((x) => (x ?? '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

/** Adds months, keeping the day but clamping to the month's end (Jan 31 + 1 month = Feb 28). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

export const nextDate = (iso: string, r: Repeat) => addMonths(iso, MONTHS[r]);

export interface Suggestion {
  key: string;
  /** Most recent entry of this kind; its fields are copied when picked. */
  latest: Entry;
  count: number;
}

/** Earlier entries grouped, most used first, then most recent. */
export function suggestions(entries: Entry[], kind: EntryKind): Suggestion[] {
  const map = new Map<string, Suggestion>();
  for (const e of entries) {
    if (e.kind !== kind || !e.description.trim()) continue;
    const k = seriesKey(e);
    const s = map.get(k);
    if (!s) map.set(k, { key: k, latest: e, count: 1 });
    else {
      s.count += 1;
      if (e.date > s.latest.date) s.latest = e;
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.latest.date.localeCompare(a.latest.date));
}

/** Suggestions whose description or vendor contains the typed text. Starts-with matches first. */
export function matchSuggestions(all: Suggestion[], text: string, limit = 6): Suggestion[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const hay = (s: Suggestion) => `${s.latest.description} ${s.latest.party}`.toLowerCase();
  const hits = all.filter((s) => hay(s).includes(q));
  const starts = (s: Suggestion) => s.latest.description.toLowerCase().startsWith(q) || s.latest.party.toLowerCase().startsWith(q);
  return [...hits.filter(starts), ...hits.filter((s) => !starts(s))].slice(0, limit);
}

/** Copies what usually stays the same; date, receipts and ids are fresh. */
export function applySuggestion(target: Entry, src: Entry) {
  target.description = src.description;
  target.party = src.party;
  target.category = src.category;
  target.amount = src.amount;
  target.vat = src.vat;
  target.businessShare = src.businessShare;
  target.usefulLifeYears = src.usefulLifeYears;
  target.repeat = src.repeat;
}

export interface DueItem {
  /** The latest entry of the series, which carries the repeat setting. */
  latest: Entry;
  /** Dates that are due up to today, oldest first. */
  dates: string[];
}

/** Recurring series whose next date has come. Only the latest entry of a series decides. */
export function dueRecurring(entries: Entry[], today: string): DueItem[] {
  const latestByKey = new Map<string, Entry>();
  for (const e of entries) {
    const k = seriesKey(e);
    const cur = latestByKey.get(k);
    if (!cur || e.date > cur.date || (e.date === cur.date && e.createdAt > cur.createdAt)) latestByKey.set(k, e);
  }
  const out: DueItem[] = [];
  for (const e of latestByKey.values()) {
    if (!e.repeat) continue;
    let from = e.repeatSkippedUntil && e.repeatSkippedUntil > e.date ? e.repeatSkippedUntil : e.date;
    const dates: string[] = [];
    for (let d = nextDate(from, e.repeat); d <= today && dates.length < 24; d = nextDate(d, e.repeat)) dates.push(d);
    if (dates.length) out.push({ latest: e, dates });
  }
  return out.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));
}
