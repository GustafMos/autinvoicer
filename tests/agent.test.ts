import { describe, expect, it } from 'vitest';
import { addClient, addEntry, createDraft, emptySaveFile, markPaid, nextNumber } from '../src/agent/core';

describe('agent core', () => {
  const base = () => {
    const d = emptySaveFile();
    d.profile = { ...d.profile, name: 'Test', addressLines: ['A 1', '1010 Wien, AT'], startAfter: { year: 2026, seq: 14 } };
    addClient(d, { name: 'Example GmbH', address_lines: ['B 2', '1020 Wien'] });
    return d;
  };
  it('creates numbered drafts after the start number and finds clients by partial name', () => {
    const d = base();
    expect(nextNumber(d, 2026).number).toBe('2026-015');
    const r = createDraft(d, { client: 'example', items: [{ description: 'Work', unit_price: 400 }], issue_date: '2026-11-29' });
    expect(r.number).toBe('2026-015');
    expect(r.status).toBe('draft');
    expect(r.dueDate).toBe('2026-12-13');
    expect(nextNumber(d, 2026).number).toBe('2026-016');
    expect(() => createDraft(d, { client: 'nobody', items: [{ description: 'x', unit_price: 1 }] })).toThrow(/No client/);
    expect(() => markPaid(d, '2026-015')).toThrow(/draft/);
  });
  it('validates entries', () => {
    const d = base();
    expect(addEntry(d, { kind: 'expense', date: '2026-11-20', amount: 39.9, description: 'SD', category: 'equipment' }).category).toBe('equipment');
    expect(() => addEntry(d, { kind: 'expense', date: '2026-11-20', amount: 1, description: 'x', category: 'fees' })).toThrow(/Unknown expense category/);
    expect(() => addEntry(d, { kind: 'expense', date: '20.11.2026', amount: 1, description: 'x' })).toThrow(/YYYY-MM-DD/);
  });
});
