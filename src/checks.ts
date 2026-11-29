// Pre-export checks. These are helpers, not legal advice: they catch common omissions only.

import { Invoice, Profile, isValidIban, totals } from './model';

export interface Check {
  level: 'error' | 'warning';
  message: string;
}

const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'GR', 'ES', 'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];

export function checkInvoice(inv: Invoice, profile: Profile, allInvoices: Invoice[]): Check[] {
  const out: Check[] = [];
  const err = (message: string) => out.push({ level: 'error', message });
  const warn = (message: string) => out.push({ level: 'warning', message });
  const t = totals(inv);

  if (!profile.name.trim()) err('Your name is missing (Settings).');
  if (profile.addressLines.filter((l) => l.trim()).length < 2) err('Your full address is missing (Settings).');
  if (!inv.client.name.trim()) err('Client name is missing.');
  if (inv.client.addressLines.filter((l) => l.trim()).length < 2) warn('Client address looks incomplete.');
  if (!inv.servicePeriod.trim()) err('Service period or date is missing.');
  if (inv.items.length === 0 || inv.items.every((i) => !i.description.trim())) err('Add at least one line with a description.');
  if (inv.items.some((i) => i.description.trim() && !i.unitPrice)) warn('A line has no amount.');
  if (t.total <= 0) warn('The total is zero.');
  if (!inv.issueDate) err('Issue date is missing.');
  if (inv.dueDate && inv.issueDate && inv.dueDate < inv.issueDate) err('Due date is before the issue date.');
  if (inv.issueDate && inv.year !== Number(inv.issueDate.slice(0, 4)))
    warn(`Invoice number year (${inv.year}) does not match the issue date year.`);

  const dup = allInvoices.find((o) => o.id !== inv.id && o.number === inv.number);
  if (dup) err(`Invoice number ${inv.number} is already used.`);

  if (profile.iban && !isValidIban(profile.iban)) err('Your IBAN does not pass the checksum. Check it in Settings.');

  if (inv.taxMode === 'reverse_charge') {
    if (!profile.uid.trim()) err('Reverse charge needs your own UID number (Settings).');
    if (!inv.client.uid.trim()) err("Reverse charge needs the client's UID / VAT number.");
    const cc = inv.client.uid.trim().slice(0, 2).toUpperCase();
    if (cc === 'AT') warn('Client UID is Austrian: reverse charge usually applies to clients in other EU countries.');
    else if (cc && !EU.includes(cc)) warn('Client UID is not from an EU country: check whether the EU reverse charge rule applies.');
    warn('Remember the Zusammenfassende Meldung (ZM) for EU reverse charge services.');
  }
  if (inv.taxMode === 'non_eu') {
    const cc = inv.client.uid.trim().slice(0, 2).toUpperCase();
    if (EU.includes(cc)) warn('Client UID looks like an EU number: use reverse charge instead.');
    warn('Service to a non-EU business: check with your Steuerberater that the place of supply is abroad for this kind of service.');
  }
  if (inv.taxMode === 'small_business' && !profile.labels.smallBusinessNote.trim())
    err('The Kleinunternehmer note is empty (Settings > Labels).');

  // Invoices over 10,000 EUR gross to Austrian businesses need the client's UID.
  const totalEur = inv.currency === 'EUR' ? t.total : inv.eurRate ? t.total / inv.eurRate : NaN;
  if (totalEur > 10000 && !inv.client.uid.trim()) warn('Invoices over 10,000 € gross to businesses need the client UID.');

  if (inv.currency !== 'EUR' && !inv.eurRate) warn('Foreign currency: add an exchange rate so the euro amount is shown.');
  if (inv.qr && inv.currency !== 'EUR') warn('The payment QR code only works for EUR. It will be left out.');
  if (inv.qr && inv.currency === 'EUR' && !profile.iban) warn('Add your IBAN in Settings to print the payment QR code.');

  // Kleinunternehmer threshold (55,000 EUR gross per year since 2025) — rough running total from this app's data.
  if (inv.taxMode === 'small_business') {
    const year = inv.year;
    const sum = allInvoices
      .filter((o) => o.year === year && o.id !== inv.id && o.status !== 'draft' && o.currency === 'EUR')
      .reduce((s, o) => s + totals(o).total, 0) + (inv.currency === 'EUR' ? t.total : 0);
    if (sum > 55000) warn(`Your ${year} EUR revenue in this app is ${Math.round(sum)} €, above the 55,000 € Kleinunternehmer limit.`);
    else if (sum > 45000) warn(`Your ${year} EUR revenue in this app is ${Math.round(sum)} €, getting close to the 55,000 € Kleinunternehmer limit.`);
  }
  return out;
}
