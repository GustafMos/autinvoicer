// Pure operations on the save file (autinvoicer-data.json) for AI agents.
// No file access here, so it is easy to test; server.ts does the reading and writing.

import { Client, Invoice, LABELS_DE, Profile, TaxMode, addDays, defaultProfile, formatNumber, formatTotalWithEur, monthPeriod, nextSeq, todayIso, totalEur, totals, uid } from '../model';
import { CATEGORIES, Entry, Receipt, Repeat, categoryById, yearReport } from '../ledger';
import { checkInvoice } from '../checks';

export interface SaveFile {
  app: 'autinvoicer';
  version: 1;
  exportedAt: string;
  profile: Profile;
  clients: Client[];
  invoices: Invoice[];
  entries?: Entry[];
}

export const TAX_MODES: TaxMode[] = ['small_business', 'reverse_charge', 'non_eu', 'vat'];

export function emptySaveFile(): SaveFile {
  return { app: 'autinvoicer', version: 1, exportedAt: new Date().toISOString(), profile: defaultProfile(), clients: [], invoices: [], entries: [] };
}

export function profileOf(d: SaveFile): Profile {
  const def = defaultProfile();
  return { ...def, ...d.profile, labels: { ...def.labels, ...(d.profile?.labels ?? {}) } };
}

/** Same numbering as the app: after the highest number this year, and after "last number sent before using the app". */
export function nextNumber(d: SaveFile, year: number): { seq: number; number: string } {
  const p = profileOf(d);
  const after = p.startAfter?.year === year ? p.startAfter.seq + 1 : 1;
  const seq = Math.max(nextSeq(d.invoices, year), after);
  return { seq, number: formatNumber(p.numberFormat, year, seq) };
}

export function findClient(d: SaveFile, ref: string): Client {
  const q = ref.trim().toLowerCase();
  const exact = d.clients.find((c) => c.id === ref || c.name.trim().toLowerCase() === q);
  if (exact) return exact;
  const partial = d.clients.filter((c) => c.name.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) throw new Error(`"${ref}" matches several clients: ${partial.map((c) => c.name).join(', ')}. Use the exact name or id.`);
  throw new Error(`No client "${ref}". Use list_clients, or add_client first.`);
}

export function overview(d: SaveFile, today = todayIso()) {
  const p = profileOf(d);
  const year = Number(today.slice(0, 4));
  return {
    business: { name: p.name, taxMode: p.defaultTaxMode, vatRate: p.vatRate, defaultPaymentDays: p.defaultPaymentDays, language: p.labels.title === LABELS_DE.title ? 'de' : 'en' },
    counts: { clients: d.clients.length, invoices: d.invoices.length, drafts: d.invoices.filter((i) => i.status === 'draft').length, entries: d.entries?.length ?? 0 },
    nextInvoiceNumber: nextNumber(d, year).number,
    taxModes: { small_business: 'Kleinunternehmer, no VAT', reverse_charge: 'EU business client, reverse charge', non_eu: 'Business client outside the EU', vat: 'Austrian VAT added' },
    categories: CATEGORIES.map((c) => ({ id: c.id, kind: c.kind, name: c.name, kz: c.kz, hint: c.hint })),
  };
}

export function invoiceSummary(i: Invoice) {
  const t = totals(i);
  return { id: i.id, number: i.number, status: i.status, client: i.client.name, issueDate: i.issueDate, dueDate: i.dueDate, paidAt: i.paidAt, servicePeriod: i.servicePeriod, total: formatTotalWithEur(i), totalAmount: t.total, currency: i.currency, totalEur: totalEur(i), items: i.items };
}

export interface ClientInput {
  name: string;
  address_lines: string[];
  uid?: string;
  currency?: string;
  tax_mode?: TaxMode;
  payment_days?: number;
  default_service?: string;
  email?: string;
  notes?: string;
}

export function addClient(d: SaveFile, c: ClientInput): Client {
  if (!c.name.trim()) throw new Error('Client name is required.');
  if (d.clients.some((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase())) throw new Error(`A client named "${c.name}" already exists.`);
  const p = profileOf(d);
  const client: Client = {
    id: uid(),
    name: c.name.trim(),
    addressLines: c.address_lines.map((l) => l.trim()).filter(Boolean),
    uid: c.uid?.trim() ?? '',
    currency: (c.currency ?? 'EUR').toUpperCase(),
    taxMode: c.tax_mode ?? p.defaultTaxMode,
    paymentDays: c.payment_days ?? p.defaultPaymentDays,
    defaultService: c.default_service ?? '',
    email: c.email,
    notes: c.notes,
  };
  d.clients.push(client);
  return client;
}

export interface DraftInput {
  client: string;
  items: { description: string; quantity?: number; unit_price: number }[];
  issue_date?: string;
  service_period?: string;
  due_days?: number;
  currency?: string;
  eur_rate?: number;
  note?: string;
}

/** Creates a draft. Only the app issues invoices (final number, PDF), after you check it. */
export function createDraft(d: SaveFile, input: DraftInput) {
  const p = profileOf(d);
  const c = findClient(d, input.client);
  if (!input.items.length) throw new Error('Add at least one line item.');
  const issueDate = input.issue_date ?? todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error('issue_date must be YYYY-MM-DD.');
  const year = Number(issueDate.slice(0, 4));
  const { seq, number } = nextNumber(d, year);
  const currency = (input.currency ?? c.currency ?? 'EUR').toUpperCase();
  const { id: _id, ...snap } = c;
  const inv: Invoice = {
    id: uid(),
    number,
    year,
    seq,
    issueDate,
    dueDate: addDays(issueDate, input.due_days ?? c.paymentDays ?? p.defaultPaymentDays),
    servicePeriod: input.service_period ?? monthPeriod(issueDate, p.labels.title === LABELS_DE.title ? 'de' : 'en'),
    clientId: c.id,
    client: JSON.parse(JSON.stringify(snap)),
    items: input.items.map((it) => ({ description: it.description, quantity: it.quantity ?? 1, unitPrice: it.unit_price })),
    currency,
    taxMode: c.taxMode,
    vatRate: p.vatRate,
    eurRate: currency === 'EUR' ? undefined : input.eur_rate,
    qr: p.qrEnabled && currency === 'EUR',
    status: 'draft',
    createdAt: new Date().toISOString(),
    note: input.note,
  };
  d.invoices.push(inv);
  const checks = checkInvoice(inv, p, d.invoices).map((x) => `${x.level}: ${x.message}`);
  return { ...invoiceSummary(inv), checks, nextStep: 'Draft saved. Open autinvoicer, check it and press "Issue & save PDF" to give it its final number and PDF.' };
}

export function markPaid(d: SaveFile, ref: string, paidOn = todayIso()) {
  const inv = d.invoices.find((i) => i.number === ref || i.id === ref);
  if (!inv) throw new Error(`No invoice ${ref}.`);
  if (inv.status === 'draft') throw new Error(`${inv.number} is still a draft. Issue it in the app first.`);
  inv.status = 'paid';
  inv.paidAt = paidOn;
  return invoiceSummary(inv);
}

export interface EntryInput {
  kind: 'expense' | 'income';
  date: string;
  amount: number;
  description: string;
  party?: string;
  category?: string;
  business_share?: number;
  vat?: number;
  useful_life_years?: number;
  repeat?: Repeat;
  note?: string;
}

export function addEntry(d: SaveFile, e: EntryInput, receipts: Receipt[] = []): Entry {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) throw new Error('date must be YYYY-MM-DD.');
  if (!(e.amount > 0)) throw new Error('amount must be more than 0 (gross EUR as paid).');
  const category = e.category ?? (e.kind === 'income' ? 'fees' : 'other');
  const cat = CATEGORIES.find((c) => c.id === category);
  if (!cat || cat.kind !== e.kind) throw new Error(`Unknown ${e.kind} category "${category}". Valid: ${CATEGORIES.filter((c) => c.kind === e.kind).map((c) => c.id).join(', ')}`);
  const entry: Entry = {
    id: uid(),
    kind: e.kind,
    date: e.date,
    description: e.description.trim(),
    party: e.party?.trim() ?? '',
    category,
    amount: Math.round(e.amount * 100) / 100,
    vat: e.vat ?? 0,
    businessShare: Math.max(0, Math.min(100, e.business_share ?? 100)),
    usefulLifeYears: category === 'asset' ? e.useful_life_years ?? 3 : undefined,
    receipts,
    note: e.note,
    repeat: e.repeat,
    createdAt: new Date().toISOString(),
  };
  (d.entries ??= []).push(entry);
  return entry;
}

export const entrySummary = (e: Entry) => ({
  id: e.id,
  kind: e.kind,
  date: e.date,
  amount: e.amount,
  description: e.description,
  party: e.party,
  category: e.category,
  categoryName: categoryById(e.category).name,
  businessShare: e.businessShare,
  repeat: e.repeat,
  receipts: e.receipts.map((r) => r.name),
});

export function summary(d: SaveFile, year: number) {
  const p = profileOf(d);
  const r = yearReport(year, d.invoices, d.entries ?? [], p.defaultTaxMode === 'vat', p.workplace?.[String(year)]);
  return {
    year,
    income: r.income,
    expenses: r.expenses,
    incomeTotal: r.incomeTotal,
    expenseTotal: r.expenseTotal,
    profit: r.profit,
    employmentTotal: r.employmentTotal,
    privateTotal: r.privateTotal,
    warnings: r.warnings,
    note: 'Cash basis: only paid invoices count. Not tax advice; check with a Steuerberater.',
  };
}
