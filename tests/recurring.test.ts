import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/ledger';
import { addMonths, dueRecurring, matchSuggestions, suggestions } from '../src/recurring';

const mk = (o: Partial<Entry>): Entry => ({ id: Math.random().toString(36), kind: 'expense', date: '2026-01-10', description: 'Adobe CC', party: 'Adobe', category: 'software', amount: 66.42, vat: 0, businessShare: 100, receipts: [], createdAt: '2026-01-10T00:00:00Z', ...o });

describe('recurring', () => {
  it('adds months and clamps to month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
  });
  it('lists due dates from the latest entry of a series', () => {
    const es = [mk({ date: '2026-08-10' }), mk({ date: '2026-09-10', repeat: 'monthly' })];
    expect(dueRecurring(es, '2026-11-29')[0].dates).toEqual(['2026-10-10', '2026-11-10']);
    expect(dueRecurring(es, '2026-10-09')).toEqual([]);
  });
  it('respects skipped and stopped series', () => {
    expect(dueRecurring([mk({ date: '2026-09-10', repeat: 'monthly', repeatSkippedUntil: '2026-11-10' })], '2026-11-29')).toEqual([]);
    expect(dueRecurring([mk({ date: '2026-09-10', repeat: 'monthly' }), mk({ date: '2026-10-10' })], '2026-11-29')).toEqual([]);
  });
  it('ranks suggestions by use and matches typed text', () => {
    const es = [mk({}), mk({ date: '2026-02-10', amount: 70 }), mk({ description: 'SD cards', party: 'MediaMarkt' })];
    const s = suggestions(es, 'expense');
    expect(s[0].count).toBe(2);
    expect(s[0].latest.amount).toBe(70);
    expect(matchSuggestions(s, 'media').map((x) => x.latest.description)).toEqual(['SD cards']);
  });
});
