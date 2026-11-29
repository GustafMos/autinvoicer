// Income & expenses for the Einnahmen-Ausgaben-Rechnung (cash basis: counted when paid).
// Kennzahlen follow the Austrian E1a form as we understand it. They are hints only:
// always check them against the current year's form or with a Steuerberater.

import { Invoice, WorkplaceLumpSum, round2, totals } from './model';

export type EntryKind = 'expense' | 'income';

export interface Receipt {
  name: string;
  type: string; // image/jpeg, application/pdf
  dataUrl: string;
}

export interface Entry {
  id: string;
  kind: EntryKind;
  date: string; // ISO, the day it was paid / received
  description: string;
  party: string; // vendor or payer
  category: string; // Category.id
  amount: number; // gross EUR as paid
  vat: number; // VAT contained in amount (only relevant if you may deduct input VAT)
  businessShare: number; // percent, 100 = fully business
  usefulLifeYears?: number; // assets over the GWG limit are depreciated
  receipts: Receipt[];
  note?: string;
  /** Recurring bill or income: the app suggests the next one when it is due. */
  repeat?: Repeat;
  /** Latest occurrence the user chose to skip (ISO date), so it is not suggested again. */
  repeatSkippedUntil?: string;
  createdAt: string;
}

export type Repeat = 'monthly' | 'quarterly' | 'yearly';

export interface Category {
  id: string;
  kind: EntryKind;
  name: string;
  kz: string; // E1a Kennzahl
  kzName: string;
  hint?: string;
}

/** Arbeitsplatzpauschale (§ 4 Abs 4 Z 8 EStG): full-year amounts, one twelfth per started month. */
export const WORKPLACE = {
  large: { amount: 1200, kz: '9217', kzName: 'Großes Arbeitsplatzpauschale' },
  small: { amount: 300, kz: '9215', kzName: 'Kleines Arbeitsplatzpauschale' },
};
/** Other active income up to this amount allows the large lump sum (usp.gv.at). */
export const WORKPLACE_THRESHOLD: Record<number, number> = { 2022: 11000, 2023: 11693, 2024: 12816, 2025: 13308, 2026: 13539 };
export const workplaceThreshold = (year: number) => WORKPLACE_THRESHOLD[year] ?? WORKPLACE_THRESHOLD[Math.max(...Object.keys(WORKPLACE_THRESHOLD).map(Number).filter((y) => y <= year), 2022)];
export const workplaceAmount = (w: WorkplaceLumpSum) => round2((WORKPLACE[w.kind].amount / 12) * Math.max(1, Math.min(12, w.months || 12)));

export const GWG_LIMIT = 1000; // geringwertige Wirtschaftsgüter: net cost up to 1,000 € can be expensed at once (since 2023)

export const CATEGORIES: Category[] = [
  { id: 'fees', kind: 'income', name: 'Other business income', kz: '9040', kzName: 'Erlöse / Betriebseinnahmen', hint: 'Income not covered by an invoice in this app' },
  { id: 'other_income', kind: 'income', name: 'Other income (e.g. insurance payout, sold equipment)', kz: '9090', kzName: 'Übrige Erträge / Betriebseinnahmen' },
  {
    id: 'employment',
    kind: 'income',
    name: 'Employment pay (e.g. marginal job)',
    kz: 'L16',
    kzName: 'Nichtselbständige Einkünfte (Lohnzettel, nicht in der E1a)',
    hint: 'Your employer reports this on the Lohnzettel (L16). Shown separately, not part of your business profit or the Kleinunternehmer limit.',
  },
  {
    id: 'private',
    kind: 'income',
    name: 'Private money in (gifts, refunds, other)',
    kz: '—',
    kzName: 'Privat, nicht steuerrelevant',
    hint: 'Only for your own overview. Never part of the tax summary or CSV.',
  },
  { id: 'materials', kind: 'expense', name: 'Materials & goods for jobs', kz: '9100', kzName: 'Waren, Roh- und Hilfsstoffe' },
  { id: 'freelancers', kind: 'expense', name: 'Freelancers & subcontractors', kz: '9110', kzName: 'Fremdpersonal und Fremdleistungen' },
  { id: 'equipment', kind: 'expense', name: 'Equipment up to 1,000 € (GWG)', kz: '9130', kzName: 'Abschreibungen (inkl. GWG)', hint: 'Camera parts, lenses, computer, etc. up to 1,000 € net' },
  { id: 'asset', kind: 'expense', name: 'Equipment over 1,000 € (depreciated)', kz: '9130', kzName: 'Abschreibungen auf das Anlagevermögen', hint: 'Spread over its useful life (AfA)' },
  { id: 'repairs', kind: 'expense', name: 'Repairs & maintenance (equipment)', kz: '9230', kzName: 'Übrige Aufwendungen', hint: 'KZ 9150 is only for repairs to buildings, so equipment repairs go here' },
  { id: 'travel', kind: 'expense', name: 'Travel, transport & per diems', kz: '9160', kzName: 'Reise- und Fahrtspesen inkl. Kilometergeld' },
  { id: 'car', kind: 'expense', name: 'Car costs (actual)', kz: '9170', kzName: 'Tatsächliche Kfz-Kosten' },
  { id: 'rent', kind: 'expense', name: 'Rent, studio, equipment rental', kz: '9180', kzName: 'Miet- und Pachtaufwand, Leasing' },
  { id: 'licences', kind: 'expense', name: 'Licences (music, stock footage, fonts)', kz: '9190', kzName: 'Provisionen, Lizenzgebühren' },
  { id: 'marketing', kind: 'expense', name: 'Advertising & marketing', kz: '9200', kzName: 'Werbe- und Repräsentationsaufwand' },
  { id: 'interest', kind: 'expense', name: 'Interest', kz: '9220', kzName: 'Zinsen und ähnliche Aufwendungen' },
  { id: 'svs', kind: 'expense', name: 'Social insurance (SVS)', kz: '9225', kzName: 'Eigene Pflichtversicherungsbeiträge (SVS)' },
  { id: 'software', kind: 'expense', name: 'Software & subscriptions', kz: '9230', kzName: 'Übrige Aufwendungen' },
  { id: 'phone', kind: 'expense', name: 'Phone & internet', kz: '9230', kzName: 'Übrige Aufwendungen' },
  { id: 'office', kind: 'expense', name: 'Office supplies', kz: '9230', kzName: 'Übrige Aufwendungen' },
  { id: 'training', kind: 'expense', name: 'Training, books, courses', kz: '9230', kzName: 'Übrige Aufwendungen' },
  { id: 'bank', kind: 'expense', name: 'Bank & payment fees', kz: '9230', kzName: 'Übrige Aufwendungen' },
  { id: 'ergo_furniture', kind: 'expense', name: 'Ergonomic desk, chair, lamp (home office)', kz: '9216', kzName: 'Ergonomisch geeignetes Mobiliar (max. 300 € / Jahr)', hint: 'Only together with the small Arbeitsplatzpauschale, up to 300 € a year. With the large one it is already covered.' },
  { id: 'advice', kind: 'expense', name: 'Tax advisor, legal & consulting (Steuerberater)', kz: '9230', kzName: 'Übrige Aufwendungen (Rechts- und Beratungsaufwand)', hint: 'Steuerberater, accountant, lawyer, business consulting. The E1a has no own line for these.' },
  { id: 'insurance', kind: 'expense', name: 'Business insurance', kz: '9230', kzName: 'Übrige Aufwendungen', hint: 'Equipment or liability insurance. SVS contributions have their own category.' },
  { id: 'memberships', kind: 'expense', name: 'Memberships, chamber & official fees', kz: '9230', kzName: 'Übrige Aufwendungen', hint: 'WKO, professional associations, Gebühren' },
  { id: 'other', kind: 'expense', name: 'Other expenses', kz: '9230', kzName: 'Übrige Aufwendungen' },
];

export const INVOICE_KZ = { kz: '9040', kzName: 'Erlöse / Betriebseinnahmen' };

export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

/** Deductible part of an entry for a given year (assets: depreciation; else business share of net-of-deductible-VAT). */
export function deductible(e: Entry, year: number, vatDeductible: boolean): number {
  const share = (e.businessShare ?? 100) / 100;
  const base = (e.amount - (vatDeductible ? e.vat || 0 : 0)) * share;
  if (e.category === 'asset') return round2(afaForYear(base, e.date, e.usefulLifeYears || 3, year));
  return Number(e.date.slice(0, 4)) === year ? round2(base) : 0;
}

/**
 * Straight-line depreciation with the Austrian half-year rule:
 * bought in the second half of a year -> half a year's AfA in the first and last year.
 */
export function afaForYear(cost: number, isoDate: string, years: number, year: number): number {
  const startYear = Number(isoDate.slice(0, 4));
  const secondHalf = Number(isoDate.slice(5, 7)) > 6;
  const yearly = cost / years;
  const schedule: number[] = [];
  if (secondHalf) {
    schedule.push(yearly / 2);
    for (let i = 1; i < years; i++) schedule.push(yearly);
    schedule.push(yearly / 2);
  } else {
    for (let i = 0; i < years; i++) schedule.push(yearly);
  }
  const idx = year - startYear;
  return idx >= 0 && idx < schedule.length ? schedule[idx] : 0;
}

/** Income from paid invoices in EUR, counted on the paid date (cash basis). */
export interface InvoiceIncome {
  invoice: Invoice;
  date: string;
  eur: number;
  missingRate: boolean;
  assumedDate: boolean;
}

export function invoiceIncome(invoices: Invoice[], year: number): InvoiceIncome[] {
  const out: InvoiceIncome[] = [];
  for (const inv of invoices) {
    if (inv.status !== 'paid') continue;
    const date = inv.paidAt || inv.issueDate;
    if (Number(date.slice(0, 4)) !== year) continue;
    const t = totals(inv).total;
    const eur = inv.currency === 'EUR' ? t : inv.eurRate ? t / inv.eurRate : 0;
    out.push({ invoice: inv, date, eur: round2(eur), missingRate: inv.currency !== 'EUR' && !inv.eurRate, assumedDate: !inv.paidAt });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface KzLine {
  kz: string;
  kzName: string;
  amount: number;
}

export interface YearReport {
  year: number;
  income: KzLine[];
  expenses: KzLine[];
  incomeTotal: number;
  employmentTotal: number; // separate: not business income
  employment: Entry[];
  privateTotal: number; // not taxable / not reported
  privateIn: Entry[];
  expenseTotal: number;
  profit: number;
  monthly: { income: number; expense: number }[]; // 12 months
  byCategory: { category: Category; amount: number }[];
  byClient: { name: string; amount: number }[];
  assets: { entry: Entry; afa: number }[];
  warnings: string[];
}

export function yearReport(year: number, invoices: Invoice[], entries: Entry[], vatDeductible = false, workplace?: WorkplaceLumpSum): YearReport {
  const monthly = Array.from({ length: 12 }, () => ({ income: 0, expense: 0 }));
  const kz = new Map<string, KzLine>();
  const add = (map: Map<string, KzLine>, k: string, name: string, v: number) => {
    const line = map.get(k) ?? { kz: k, kzName: name, amount: 0 };
    line.amount = round2(line.amount + v);
    map.set(k, line);
  };
  const incomeKz = new Map<string, KzLine>();
  const clients = new Map<string, number>();
  const warnings: string[] = [];

  const inc = invoiceIncome(invoices, year);
  for (const i of inc) {
    add(incomeKz, INVOICE_KZ.kz, INVOICE_KZ.kzName, i.eur);
    monthly[Number(i.date.slice(5, 7)) - 1].income += i.eur;
    clients.set(i.invoice.client.name, (clients.get(i.invoice.client.name) ?? 0) + i.eur);
  }
  const missing = inc.filter((i) => i.missingRate).length;
  if (missing) warnings.push(`${missing} foreign-currency invoice(s) have no exchange rate and count as 0 €.`);
  const assumed = inc.filter((i) => i.assumedDate).length;
  if (assumed) warnings.push(`${assumed} paid invoice(s) have no paid date and are counted on their issue date.`);
  const open = invoices.filter((i) => i.status === 'issued' && i.year === year);
  if (open.length)
    warnings.push(`${open.length} invoice(s) from ${year} are not marked paid yet (${open.map((i) => i.number).join(', ')}) and are not counted as income. Tick "Paid" in the invoice list when the money arrives.`);

  const byCat = new Map<string, number>();
  const employment: Entry[] = [];
  const privateIn: Entry[] = [];
  const assets: { entry: Entry; afa: number }[] = [];
  for (const e of entries) {
    const cat = categoryById(e.category);
    if (e.kind === 'income') {
      if (Number(e.date.slice(0, 4)) !== year) continue;
      if (e.category === 'employment') {
        employment.push(e);
        continue;
      }
      if (e.category === 'private') {
        privateIn.push(e);
        continue;
      }
      const v = round2(e.amount);
      add(incomeKz, cat.kz, cat.kzName, v);
      monthly[Number(e.date.slice(5, 7)) - 1].income += v;
      continue;
    }
    const d = deductible(e, year, vatDeductible);
    if (e.category === 'asset' && d > 0) assets.push({ entry: e, afa: d });
    if (!d) continue;
    add(kz, cat.kz, cat.kzName, d);
    byCat.set(cat.id, (byCat.get(cat.id) ?? 0) + d);
    // Depreciation is booked at year end; everything else in the month it was paid.
    const m = e.category === 'asset' ? 11 : Number(e.date.slice(5, 7)) - 1;
    monthly[m].expense += d;
    if (e.category === 'equipment' && (e.amount - (vatDeductible ? e.vat || 0 : 0)) * ((e.businessShare ?? 100) / 100) > GWG_LIMIT)
      warnings.push(`"${e.description}" costs more than 1,000 €: should it be depreciated (category "Equipment over 1,000 €")?`);
    if (!e.receipts?.length && Number(e.date.slice(0, 4)) === year) warnings.push(`No receipt attached: ${e.description || 'unnamed'} (${e.date}).`);
  }

  if (workplace) {
    const w = WORKPLACE[workplace.kind];
    const amt = workplaceAmount(workplace);
    add(kz, w.kz, w.kzName, amt);
    byCat.set('workplace', amt);
    monthly[11].expense += amt;
    const furniture = byCat.get('ergo_furniture') ?? 0;
    if (workplace.kind === 'large' && furniture) warnings.push('Ergonomic furniture is already covered by the large Arbeitsplatzpauschale and cannot be deducted on top.');
  }
  if ((byCat.get('ergo_furniture') ?? 0) > 300) warnings.push('Ergonomic furniture is capped at 300 € a year (KZ 9216).');

  const sortKz = (m: Map<string, KzLine>) => [...m.values()].sort((a, b) => a.kz.localeCompare(b.kz));
  const income = sortKz(incomeKz);
  const expenses = sortKz(kz);
  const incomeTotal = round2(income.reduce((s, l) => s + l.amount, 0));
  const expenseTotal = round2(expenses.reduce((s, l) => s + l.amount, 0));
  return {
    year,
    income,
    expenses,
    incomeTotal,
    employmentTotal: round2(employment.reduce((s, e) => s + e.amount, 0)),
    employment,
    privateTotal: round2(privateIn.reduce((s, e) => s + e.amount, 0)),
    privateIn,
    expenseTotal,
    profit: round2(incomeTotal - expenseTotal),
    monthly: monthly.map((m) => ({ income: round2(m.income), expense: round2(m.expense) })),
    byCategory: [...byCat.entries()].map(([id, amount]) => ({ category: id === 'workplace' && workplace ? { id, kind: 'expense' as const, name: 'Home office lump sum', kz: WORKPLACE[workplace.kind].kz, kzName: WORKPLACE[workplace.kind].kzName } : categoryById(id), amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
    byClient: [...clients.entries()].map(([name, amount]) => ({ name, amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
    assets,
    warnings,
  };
}

/** Semicolon CSV with German decimals, the format Austrian accountants usually import. */
export function entriesCsv(year: number, invoices: Invoice[], entries: Entry[], workplace?: WorkplaceLumpSum): string {
  const num = (n: number) => n.toFixed(2).replace('.', ',');
  const esc = (s: string) => `"${(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Art', 'Kennzahl', 'Kategorie', 'Beschreibung', 'Partner', 'Betrag brutto EUR', 'davon USt', 'Betrieblich %', 'Absetzbar EUR', 'Beleg'].join(';')];
  for (const i of invoiceIncome(invoices, year)) {
    rows.push([i.date, 'Einnahme', INVOICE_KZ.kz, 'Rechnung', esc(`Rechnung ${i.invoice.number}`), esc(i.invoice.client.name), num(i.eur), '0,00', '100', num(i.eur), esc(i.invoice.number)].join(';'));
  }
  for (const e of entries.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    const cat = categoryById(e.category);
    if (e.category === 'private') continue; // private money is never part of the tax export
    const d = e.kind === 'income' ? (Number(e.date.slice(0, 4)) === year ? e.amount : 0) : deductible(e, year, false);
    const art = e.category === 'employment' ? 'Lohn (nicht E1a)' : e.kind === 'income' ? 'Einnahme' : 'Ausgabe';
    if (!d) continue;
    rows.push([e.date, art, cat.kz, esc(cat.name), esc(e.description), esc(e.party), num(e.amount), num(e.vat || 0), String(e.businessShare ?? 100), num(d), esc(e.receipts.map((r) => r.name).join(', '))].join(';'));
  }
  if (workplace) {
    const w = WORKPLACE[workplace.kind];
    const a = num(workplaceAmount(workplace));
    rows.push([`${year}-12-31`, 'Ausgabe (Pauschale)', w.kz, esc(w.kzName), esc(`${w.kzName}, ${workplace.months} Monat(e)`), '', a, '0,00', '100', a, ''].join(';'));
  }
  return '﻿' + rows.join('\r\n');
}
