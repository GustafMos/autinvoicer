import { describe, expect, it } from 'vitest';
import { addDays, fileNameFor, formatAmount, formatNumber, isValidIban, nextSeq, sequenceProblems, totals } from '../src/model';
import { epcPayload } from '../src/epc';

describe('numbering', () => {
  it('formats numbers', () => {
    expect(formatNumber('{YYYY}-{NNN}', 2026, 22)).toBe('2026-022');
    expect(formatNumber('RE{YY}/{NNNN}', 2026, 7)).toBe('RE26/0007');
  });
  it('continues the sequence per year', () => {
    const inv = [
      { id: 'a', year: 2026, seq: 20 },
      { id: 'b', year: 2026, seq: 21 },
      { id: 'c', year: 2025, seq: 40 },
    ];
    expect(nextSeq(inv, 2026)).toBe(22);
    expect(nextSeq(inv, 2027)).toBe(1);
    expect(nextSeq(inv, 2026, 'b')).toBe(21);
  });
  it('finds gaps and duplicates', () => {
    const p = sequenceProblems(
      [1, 2, 2, 5].map((seq) => ({ year: 2026, seq, number: String(seq) })),
      2026,
    );
    expect(p).toEqual(['Number 2 is used twice in 2026.', 'Gap in 2026: 3–4 missing.']);
    expect(sequenceProblems([{ year: 2026, seq: 1, number: '1' }], 2026)).toEqual([]);
  });
  it('builds file names', () => {
    expect(fileNameFor('invoice_{YYYY}_{NNN}', { year: 2026, seq: 22, number: '2026-022' })).toBe('invoice_2026_022.pdf');
  });
});

describe('money and dates', () => {
  it('formats Austrian amounts', () => {
    expect(formatAmount(350, 'EUR')).toBe('350 €');
    expect(formatAmount(1234.5, 'EUR')).toBe('1.234,50 €');
    expect(formatAmount(150000, 'HUF')).toBe('150.000 HUF');
  });
  it('computes totals with VAT', () => {
    const t = totals({ items: [{ description: 'x', quantity: 2, unitPrice: 99.99 }], taxMode: 'vat', vatRate: 20 });
    expect(t).toEqual({ subtotal: 199.98, vat: 40, total: 239.98 });
    expect(totals({ items: [{ description: 'x', quantity: 1, unitPrice: 350 }], taxMode: 'small_business', vatRate: 20 }).total).toBe(350);
  });
  it('adds days across months', () => {
    expect(addDays('2026-10-22', 11)).toBe('2026-11-02');
    expect(addDays('2026-12-28', 10)).toBe('2027-01-07');
  });
});

describe('IBAN and EPC QR', () => {
  it('validates IBAN checksums', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE89 3704 0044 0532 0130 01')).toBe(false);
  });
  it('builds an EPC payload', () => {
    expect(epcPayload({ name: 'Max Muster', iban: 'DE89 3704 0044 0532 0130 00', amount: 350, text: 'Invoice 2026-022' })).toBe(
      ['BCD', '002', '1', 'SCT', '', 'Max Muster', 'DE89370400440532013000', 'EUR350.00', '', '', 'Invoice 2026-022'].join('\n'),
    );
  });
  it('rejects zero amounts', () => {
    expect(() => epcPayload({ name: 'A', iban: 'DE89370400440532013000', amount: 0 })).toThrow();
  });
});

describe('foreign currency totals', () => {
  it('prints the EUR amount next to the total', async () => {
    const { formatTotalWithEur, totalEur } = await import('../src/model');
    const inv = { items: [{ description: 'r', quantity: 1, unitPrice: 150000 }], taxMode: 'reverse_charge' as const, vatRate: 20, currency: 'HUF', eurRate: 388.6 };
    expect(totalEur(inv)).toBe(386);
    expect(formatTotalWithEur(inv)).toBe('150.000 HUF (386 EUR)');
    expect(formatTotalWithEur({ ...inv, eurRate: 400 })).toBe('150.000 HUF (375 EUR)');
    expect(formatTotalWithEur({ ...inv, currency: 'EUR' })).toBe('150.000 €');
  });
});

import { sepaSafe } from '../src/epc';
describe('EPC QR text', () => {
  it('turns accented names into bank-safe ASCII', () => {
    expect(sepaSafe('Kovács Ádám Zoltán')).toBe('Kovacs Adam Zoltan');
    expect(sepaSafe('Őrült Ű Müller & Söhne – Straße #1')).toBe('Oruelt U Mueller + Soehne - Strasse 1');
    expect(epcPayload({ name: 'Kovács Ádám', iban: 'AT611904300234573201', amount: 10, text: 'Rechnung 2026-022' }).split('\n')[5]).toBe('Kovacs Adam');
  });
});
