// Year-end summary PDF (Einnahmen-Ausgaben-Rechnung) for your own records or your Steuerberater.

import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { Invoice, Profile, formatDate } from './model';
import { Entry, YearReport, categoryById, deductible, invoiceIncome } from './ledger';
import regularUrl from './fonts/NunitoSans-Regular.ttf?inline';

const eur = (n: number) =>
  n.toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[   ]/g, '.') + ' €';

function bytes(url: string): Uint8Array {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function renderYearReport(r: YearReport, profile: Profile, invoices: Invoice[], entries: Entry[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(bytes(profile.fontRegular || regularUrl), { subset: true });
  doc.setTitle(`Einnahmen-Ausgaben-Rechnung ${r.year}`);
  const W = 595.28, H = 841.89, L = 56, R = W - 56;
  let page: PDFPage = doc.addPage([W, H]);
  let y = 60; // distance from top
  const grey = rgb(0.42, 0.42, 0.42);
  const safe = (s: string) => {
    const set = font.getCharacterSet();
    return [...s].map((ch) => (set.includes(ch.codePointAt(0)!) || ch === ' ' ? ch : '?')).join('');
  };
  const t = (s: string, x: number, size = 10, opts: { right?: boolean; color?: any; f?: PDFFont } = {}) => {
    const str = safe(s);
    const w = font.widthOfTextAtSize(str, size);
    page.drawText(str, { x: opts.right ? x - w : x, y: H - y - size * 0.8, size, font, color: opts.color ?? rgb(0, 0, 0) });
  };
  const clip = (s: string, size: number, max: number) => {
    let out = safe(s);
    while (out.length > 1 && font.widthOfTextAtSize(out, size) > max) out = out.slice(0, -2) + '…';
    return out;
  };
  const need = (h: number) => {
    if (y + h > H - 50) {
      page = doc.addPage([W, H]);
      y = 50;
    }
  };
  const rule = () => page.drawLine({ start: { x: L, y: H - y }, end: { x: R, y: H - y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });

  t(`Einnahmen-Ausgaben-Rechnung ${r.year}`, L, 18);
  y += 26;
  t([profile.name, profile.uid ? `UID ${profile.uid}` : '', profile.addressLines.filter(Boolean).join(', ')].filter(Boolean).join(' · '), L, 9, { color: grey });
  y += 13;
  t(`Erstellt am ${formatDate(new Date().toISOString().slice(0, 10))} mit autinvoicer · Beträge in EUR, Zufluss-Abfluss-Prinzip`, L, 9, { color: grey });
  y += 22;
  const note = [
    'Hinweis: Hilfsmittel, keine Steuer- oder Rechtsberatung. Kennzahlen (E1a) und Beträge vor der Abgabe prüfen,',
    'am besten mit einer Steuerberaterin / einem Steuerberater.',
    'Nicht berechnet: Gewinnfreibetrag, Pauschalierungen, SVS-Nachzahlungen, Privatanteile außer den erfassten Prozenten.',
  ];
  page.drawRectangle({ x: L, y: H - y - (note.length * 11 + 12), width: R - L, height: note.length * 11 + 12, color: rgb(1, 0.965, 0.9) });
  y += 6;
  for (const line of note) {
    t(clip(line, 8.5, R - L - 16), L + 8, 8.5);
    y += 11;
  }
  y += 22;

  const section = (title: string) => {
    need(40);
    t(title, L, 12);
    y += 18;
  };
  const kzTable = (lines: { kz: string; kzName: string; amount: number }[], total: number, totalLabel: string) => {
    for (const l of lines) {
      need(16);
      t(`KZ ${l.kz}`, L, 10, { color: grey });
      t(l.kzName, L + 60, 10);
      t(eur(l.amount), R, 10, { right: true });
      y += 15;
    }
    rule();
    y += 5;
    t(totalLabel, L + 60, 10);
    t(eur(total), R, 10, { right: true });
    y += 24;
  };

  section('Betriebseinnahmen');
  kzTable(r.income, r.incomeTotal, 'Summe Einnahmen');
  section('Betriebsausgaben');
  kzTable(r.expenses, r.expenseTotal, 'Summe Ausgaben');
  need(30);
  t(r.profit >= 0 ? 'Gewinn' : 'Verlust', L, 13);
  t(eur(r.profit), R, 13, { right: true });
  y += 30;

  if (r.employment.length) {
    section('Nichtselbständige Einkünfte (nur zur Info)');
    t('Lohn aus Dienstverhältnissen meldet der Arbeitgeber am Lohnzettel (L16). Nicht Teil der E1a und des Gewinns oben.', L, 9, { color: grey });
    y += 14;
    for (const e of r.employment) {
      need(14);
      t(formatDate(e.date), L, 9);
      t(clip(`${e.party} – ${e.description}`, 9, R - L - 160), L + 62, 9);
      t(eur(e.amount), R, 9, { right: true });
      y += 13;
    }
    rule();
    y += 5;
    t('Summe erfasst', L + 62, 9);
    t(eur(r.employmentTotal), R, 9, { right: true });
    y += 24;
  }

  if (r.warnings.length) {
    section('Zu prüfen');
    for (const w of r.warnings) {
      need(14);
      t('• ' + clip(w, 9, R - L - 10), L, 9, { color: grey });
      y += 13;
    }
    y += 10;
  }

  const listHeader = (cols: [string, number, boolean?][]) => {
    need(30);
    for (const [label, x, right] of cols) t(label, x, 8.5, { color: grey, right });
    y += 13;
    rule();
    y += 4;
  };

  section('Einnahmen im Detail');
  listHeader([['Datum', L], ['Beleg', L + 62], ['Kunde / Zahler', L + 140], ['Betrag', R, true]]);
  for (const i of invoiceIncome(invoices, r.year)) {
    need(14);
    t(formatDate(i.date), L, 9);
    t(i.invoice.number, L + 62, 9);
    t(clip(i.invoice.client.name, 9, R - L - 230), L + 140, 9);
    t(eur(i.eur), R, 9, { right: true });
    y += 13;
  }
  for (const e of entries.filter((e) => e.kind === 'income' && e.category !== 'employment' && e.category !== 'private' && Number(e.date.slice(0, 4)) === r.year)) {
    need(14);
    t(formatDate(e.date), L, 9);
    t(`KZ ${categoryById(e.category).kz}`, L + 62, 9);
    t(clip(`${e.party} – ${e.description}`, 9, R - L - 230), L + 140, 9);
    t(eur(e.amount), R, 9, { right: true });
    y += 13;
  }
  y += 14;

  section('Ausgaben im Detail');
  listHeader([['Datum', L], ['KZ', L + 62], ['Beschreibung', L + 95], ['Bezahlt', R - 80, true], ['Absetzbar', R, true]]);
  for (const e of entries.filter((e) => e.kind === 'expense').sort((a, b) => a.date.localeCompare(b.date))) {
    const d = deductible(e, r.year, false);
    if (!d) continue;
    need(14);
    t(formatDate(e.date), L, 9);
    t(categoryById(e.category).kz, L + 62, 9);
    const extra = e.category === 'asset' ? ` (AfA ${e.usefulLifeYears ?? 3} J.)` : (e.businessShare ?? 100) < 100 ? ` (${e.businessShare}% betrieblich)` : '';
    t(clip(`${e.description}${e.party ? ' – ' + e.party : ''}${extra}${e.receipts.length ? '' : ' [kein Beleg]'}`, 9, R - L - 95 - 140), L + 95, 9);
    t(eur(e.amount), R - 80, 9, { right: true });
    t(eur(d), R, 9, { right: true });
    y += 13;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(`${i + 1} / ${pages.length}`, { x: R - 30, y: 28, size: 8, font, color: grey });
  });
  return doc.save();
}
