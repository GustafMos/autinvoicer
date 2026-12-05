// Core data types and pure helpers (no DOM, no storage) so they can be unit tested.

export type TaxMode = 'small_business' | 'reverse_charge' | 'non_eu' | 'vat';
export type PageSize = 'A4' | 'Letter';
export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'imported';

export interface ContactLine {
  label: string; // e.g. "Tel", "Email", "Web"
  value: string;
}

export interface Labels {
  title: string; // INVOICE
  invoice: string; // Invoice
  client: string; // Client:
  servicePeriod: string; // Service Period:
  subtotal: string;
  vat: string;
  total: string;
  dueDate: string;
  vatFree: string; // VAT free*
  reverseCharge: string; // Reverse Charged
  notTaxable: string; // shown in the VAT row for non-EU business clients
  payWithQr: string;
  thankYou: string;
  smallBusinessNote: string;
  reverseChargeNote: string;
  nonEuNote: string;
}

export interface WorkplaceLumpSum {
  kind: 'large' | 'small';
  /** Months the business ran that year (each started month counts), 1-12. */
  months: number;
}

export interface Profile {
  name: string;
  addressLines: string[]; // street, "1010 Wien, AT"
  iban: string;
  /** Name for the payment QR code, as on the bank account (e.g. given names first). Empty: the business name. */
  accountHolder?: string;
  bic: string;
  uid: string;
  showUidInFooter: boolean;
  contacts: ContactLine[];
  defaultTaxMode: TaxMode;
  vatRate: number; // percent, used when taxMode = vat
  defaultPaymentDays: number;
  numberFormat: string; // tokens: {YYYY} {NNN}
  fileNameFormat: string; // tokens: {YYYY} {NNN} {number}
  pageSize: PageSize;
  labels: Labels;
  accentColor: string; // hex, used for the "Pay with QR code" label
  qrEnabled: boolean;
  logoDataUrl?: string;
  fontRegular?: string; // data URL of a custom TTF/OTF
  fontItalic?: string;
  fontName?: string;
  /** Numbering continues after this when switching to the app mid-year (e.g. last paper invoice 2026-014). */
  startAfter?: { year: number; seq: number };
  /** Arbeitsplatzpauschale per year ("2026": { kind, months }). */
  workplace?: Record<string, WorkplaceLumpSum>;
}

export interface Client {
  id: string;
  name: string;
  addressLines: string[];
  uid: string;
  currency: string; // EUR, HUF, ...
  taxMode: TaxMode;
  paymentDays: number;
  defaultService: string;
  email?: string;
  notes?: string;
}

export interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface Invoice {
  id: string;
  number: string; // 2026-022
  year: number;
  seq: number;
  issueDate: string; // ISO yyyy-mm-dd
  dueDate: string;
  servicePeriod: string;
  clientId: string;
  client: Omit<Client, 'id'>; // snapshot at time of issue
  items: LineItem[];
  currency: string;
  taxMode: TaxMode;
  vatRate: number;
  eurRate?: number; // for non-EUR invoices: 1 EUR = eurRate units of currency
  qr: boolean;
  status: InvoiceStatus;
  createdAt: string;
  issuedAt?: string;
  paidAt?: string;
  note?: string;
}

export const LABELS_EN: Labels = {
  title: 'INVOICE',
  invoice: 'Invoice',
  client: 'Client:',
  servicePeriod: 'Service Period:',
  subtotal: 'Subtotal:',
  vat: 'VAT',
  total: 'Total:',
  dueDate: 'Due date:',
  vatFree: 'VAT free*',
  reverseCharge: 'Reverse Charged*',
  notTaxable: 'Not taxable in AT*',
  payWithQr: 'Pay with QR code:',
  thankYou: 'Thank you for your business!',
  smallBusinessNote: '* Umsatzsteuerfrei aufgrund der Kleinunternehmerregelung',
  reverseChargeNote:
    '* Reverse Charge: VAT liability passes to the recipient (Übergang der Steuerschuld auf den Leistungsempfänger).',
  nonEuNote: '* Not taxable in Austria: service to a business outside the EU, place of supply is the recipient’s country (nicht steuerbar in Österreich).',
};

export const LABELS_DE: Labels = {
  title: 'RECHNUNG',
  invoice: 'Rechnung',
  client: 'Kunde:',
  servicePeriod: 'Leistungszeitraum:',
  subtotal: 'Zwischensumme:',
  vat: 'USt',
  total: 'Gesamt:',
  dueDate: 'Fällig am:',
  vatFree: 'USt-frei*',
  reverseCharge: 'Reverse Charge*',
  notTaxable: 'Nicht steuerbar*',
  payWithQr: 'Mit QR-Code bezahlen:',
  thankYou: 'Vielen Dank für Ihren Auftrag!',
  smallBusinessNote: '* Umsatzsteuerfrei aufgrund der Kleinunternehmerregelung',
  reverseChargeNote: '* Übergang der Steuerschuld auf den Leistungsempfänger (Reverse Charge).',
  nonEuNote: '* In Österreich nicht steuerbar: Leistungsort beim Leistungsempfänger im Drittland.',
};

export function defaultProfile(): Profile {
  return {
    name: '',
    addressLines: ['', ''],
    iban: '',
    bic: '',
    uid: '',
    showUidInFooter: true,
    contacts: [
      { label: 'Tel', value: '' },
      { label: 'Email', value: '' },
      { label: 'Web', value: '' },
    ],
    defaultTaxMode: 'small_business',
    vatRate: 20,
    defaultPaymentDays: 14,
    numberFormat: '{YYYY}-{NNN}',
    fileNameFormat: 'invoice_{YYYY}_{NNN}',
    pageSize: 'A4',
    labels: { ...LABELS_EN },
    accentColor: '#0e2841',
    qrEnabled: true,
  };
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// ---------- Numbering ----------

export function formatNumber(format: string, year: number, seq: number): string {
  return format
    .replace(/\{YYYY\}/g, String(year))
    .replace(/\{YY\}/g, String(year).slice(-2))
    .replace(/\{NNNN\}/g, String(seq).padStart(4, '0'))
    .replace(/\{NNN\}/g, String(seq).padStart(3, '0'))
    .replace(/\{N\}/g, String(seq));
}

/** Next sequence number for a year: one past the highest non-draft (or any) invoice in that year. */
export function nextSeq(invoices: Pick<Invoice, 'year' | 'seq' | 'id'>[], year: number, excludeId?: string): number {
  let max = 0;
  for (const inv of invoices) {
    if (inv.year === year && inv.id !== excludeId && inv.seq > max) max = inv.seq;
  }
  return max + 1;
}

/** Returns human-readable problems with the sequence for a year (gaps, duplicates). */
export function sequenceProblems(invoices: Pick<Invoice, 'year' | 'seq' | 'number'>[], year: number, startAt = 1): string[] {
  const seqs = invoices.filter((i) => i.year === year).map((i) => i.seq).sort((a, b) => a - b);
  const problems: string[] = [];
  for (let i = 0; i < seqs.length; i++) {
    if (i > 0 && seqs[i] === seqs[i - 1]) problems.push(`Number ${seqs[i]} is used twice in ${year}.`);
    const expected = i === 0 ? startAt : seqs[i - 1] + 1;
    if (seqs[i] > expected && !(i > 0 && seqs[i] === seqs[i - 1])) {
      problems.push(`Gap in ${year}: ${expected}${seqs[i] - 1 > expected ? `–${seqs[i] - 1}` : ''} missing.`);
    }
  }
  return problems;
}

// ---------- Dates ----------

export function todayIso(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** 2026-11-05 -> 05.11.2026 */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_DE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function monthPeriod(iso: string, lang: 'en' | 'de' = 'en'): string {
  const [y, m] = iso.split('-').map(Number);
  return `${(lang === 'de' ? MONTHS_DE : MONTHS_EN)[m - 1]} ${y}`;
}

// ---------- Money ----------

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function lineTotal(item: LineItem): number {
  return round2((item.quantity || 0) * (item.unitPrice || 0));
}

export interface Totals {
  subtotal: number;
  vat: number;
  total: number;
}

export function totals(inv: Pick<Invoice, 'items' | 'taxMode' | 'vatRate'>): Totals {
  const subtotal = round2(inv.items.reduce((s, it) => s + lineTotal(it), 0));
  const vat = inv.taxMode === 'vat' ? round2((subtotal * inv.vatRate) / 100) : 0;
  return { subtotal, vat, total: round2(subtotal + vat) };
}

/** Austrian style: 1.234,50 — decimals only when the amount has cents. */
export function formatAmount(n: number, currency: string): string {
  const hasCents = Math.abs(round2(n) - Math.trunc(round2(n))) > 0.001;
  const s = n.toLocaleString('de-AT', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
    useGrouping: true,
  });
  // de-AT uses a non-breaking space for grouping in some engines; normalise to a dot.
  const grouped = s.replace(/[   ]/g, '.');
  const sym = currency === 'EUR' ? '€' : currency;
  return `${grouped} ${sym}`;
}

/** Invoice total in EUR (foreign currency converted with the invoice's rate); undefined if no rate. */
export function totalEur(inv: Pick<Invoice, 'items' | 'taxMode' | 'vatRate' | 'currency' | 'eurRate'>): number | undefined {
  const t = totals(inv).total;
  if (inv.currency === 'EUR') return t;
  return inv.eurRate ? round2(t / inv.eurRate) : undefined;
}

/** "150.000 HUF (386,10 EUR)" for foreign currency, "350 €" for EUR. */
export function formatTotalWithEur(inv: Pick<Invoice, 'items' | 'taxMode' | 'vatRate' | 'currency' | 'eurRate'>): string {
  const t = totals(inv).total;
  const main = formatAmount(t, inv.currency);
  if (inv.currency === 'EUR') return main;
  const e = totalEur(inv);
  return e === undefined ? main : `${main} (${formatAmount(e, 'EUR').replace(' €', ' EUR')})`;
}

// ---------- IBAN ----------

export function normalizeIban(iban: string): string {
  return iban.replace(/\s+/g, '').toUpperCase();
}

export function formatIban(iban: string): string {
  return normalizeIban(iban).replace(/(.{4})/g, '$1 ').trim();
}

export function isValidIban(iban: string): boolean {
  const s = normalizeIban(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

export function fileNameFor(format: string, inv: Pick<Invoice, 'year' | 'seq' | 'number'>): string {
  return (
    formatNumber(format, inv.year, inv.seq).replace(/\{number\}/g, inv.number).replace(/[\\/:*?"<>|]/g, '_') + '.pdf'
  );
}
