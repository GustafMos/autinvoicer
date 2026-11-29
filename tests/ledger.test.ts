import { describe, expect, it } from 'vitest';
import { afaForYear, deductible, Entry, entriesCsv, yearReport } from '../src/ledger';
import type { Invoice } from '../src/model';

const entry = (p: Partial<Entry>): Entry => ({
  id: Math.random().toString(), kind: 'expense', date: '2026-03-10', description: 'x', party: '', category: 'other',
  amount: 100, vat: 0, businessShare: 100, receipts: [], createdAt: '', ...p,
});
const invoice = (p: Partial<Invoice>): Invoice => ({
  id: Math.random().toString(), number: '2026-001', year: 2026, seq: 1, issueDate: '2026-03-01', dueDate: '2026-03-15', servicePeriod: '',
  clientId: 'c', client: { name: 'Client A', addressLines: [], uid: '', currency: 'EUR', taxMode: 'small_business', paymentDays: 14, defaultService: '' },
  items: [{ description: 'a', quantity: 1, unitPrice: 1000 }], currency: 'EUR', taxMode: 'small_business', vatRate: 20, qr: false,
  status: 'paid', paidAt: '2026-03-20', createdAt: '', ...p,
});

describe('depreciation (AfA)', () => {
  it('uses the half-year rule for purchases after June', () => {
    expect(afaForYear(3000, '2026-08-01', 3, 2026)).toBe(500);
    expect(afaForYear(3000, '2026-08-01', 3, 2027)).toBe(1000);
    expect(afaForYear(3000, '2026-08-01', 3, 2029)).toBe(500);
    expect(afaForYear(3000, '2026-08-01', 3, 2030)).toBe(0);
  });
  it('gives a full year for purchases in the first half', () => {
    expect(afaForYear(3000, '2026-02-01', 3, 2026)).toBe(1000);
    expect(afaForYear(3000, '2026-02-01', 3, 2029)).toBe(0);
  });
  it('applies the business share', () => {
    expect(deductible(entry({ amount: 600, businessShare: 50 }), 2026, false)).toBe(300);
    expect(deductible(entry({ amount: 120, vat: 20 }), 2026, true)).toBe(100);
    expect(deductible(entry({ amount: 120 }), 2025, false)).toBe(0);
  });
});

describe('year report', () => {
  it('counts paid invoices on the paid date, converts currencies and skips open ones', () => {
    const invs = [
      invoice({}),
      invoice({ paidAt: '2027-01-05' }),
      invoice({ status: 'issued', paidAt: undefined }),
      invoice({ currency: 'HUF', eurRate: 400, items: [{ description: 'h', quantity: 1, unitPrice: 200000 }], paidAt: '2026-05-01' }),
    ];
    const r = yearReport(2026, invs, [entry({ amount: 250, category: 'software' }), entry({ amount: 2400, category: 'asset', date: '2026-09-01', usefulLifeYears: 4 })]);
    expect(r.incomeTotal).toBe(1500);
    expect(r.expenseTotal).toBe(250 + 300);
    expect(r.profit).toBe(950);
    expect(r.monthly[2].income).toBe(1000);
    expect(r.monthly[11].expense).toBe(300);
    expect(r.expenses.map((l) => l.kz)).toEqual(['9130', '9230']);
    expect(r.warnings.some((w) => w.includes('not marked paid'))).toBe(true);
  });
  it('exports a semicolon CSV with German decimals', () => {
    const csv = entriesCsv(2026, [invoice({})], [entry({ amount: 12.5, description: 'Kabel "HDMI"' })]);
    expect(csv).toContain('2026-03-20;Einnahme;9040;Rechnung;"Rechnung 2026-001";"Client A";1000,00');
    expect(csv).toContain('"Kabel ""HDMI"""');
    expect(csv).toContain(';12,50;');
  });
});

describe('money outside the business', () => {
  it('keeps employment and private money out of the E1a totals and the CSV', () => {
    const es = [entry({ kind: 'income', category: 'employment', amount: 551.1 }), entry({ kind: 'income', category: 'private', amount: 200, description: 'Gift' }), entry({ kind: 'income', category: 'fees', amount: 100 })];
    const r = yearReport(2026, [], es);
    expect(r.incomeTotal).toBe(100);
    expect(r.employmentTotal).toBe(551.1);
    expect(r.privateTotal).toBe(200);
    const csv = entriesCsv(2026, [], es);
    expect(csv).not.toContain('Gift');
    expect(csv).toContain('Lohn (nicht E1a)');
  });
});

import { yearReport as yr2, entriesCsv as csv2 } from '../src/ledger';
describe('Arbeitsplatzpauschale', () => {
  it('adds the lump sum per started month and lowers profit', () => {
    const big = yr2(2026, [], [], false, { kind: 'large', months: 12 });
    expect(big.expenses).toEqual([{ kz: '9217', kzName: 'Großes Arbeitsplatzpauschale', amount: 1200 }]);
    expect(big.profit).toBe(-1200);
    expect(yr2(2026, [], [], false, { kind: 'small', months: 6 }).expenseTotal).toBe(150);
    expect(csv2(2026, [], [], { kind: 'large', months: 3 })).toContain('9217');
  });
});
