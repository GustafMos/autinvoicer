// Renders an invoice to PDF with pdf-lib. Layout mirrors a classic one-page freelancer invoice:
// title + name + logo on top, invoice number/date, client block, service period, line items,
// totals block on the right, tax note, payment QR, thank-you line and a two-column footer.

import { PDFDocument, PDFFont, PDFPage, rgb, RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';
import { epcPayload } from './epc';
import {
  Invoice,
  Profile,
  formatAmount,
  formatDate,
  formatIban,
  formatTotalWithEur,
  lineTotal,
  totals,
} from './model';
import regularUrl from './fonts/NunitoSans-Regular.ttf?inline';
import italicUrl from './fonts/NunitoSans-Italic.ttf?inline';

const SIZES = { A4: [595.28, 841.89], Letter: [612, 792] } as const;

function dataUrlToBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return rgb(0, 0, 0);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

interface Ctx {
  page: PDFPage;
  font: PDFFont;
  italic: PDFFont;
  height: number;
}

/** Draws text where `top` is measured from the top of the page to the top of the text line. */
function text(c: Ctx, s: string, x: number, top: number, size: number, opts: { font?: PDFFont; color?: RGB; align?: 'left' | 'right' } = {}) {
  const font = opts.font ?? c.font;
  const w = font.widthOfTextAtSize(s, size);
  const drawX = opts.align === 'right' ? x - w : x;
  c.page.drawText(s, { x: drawX, y: c.height - top - size * 0.8, size, font, color: opts.color ?? rgb(0, 0, 0) });
}

function wrap(font: PDFFont, s: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of s.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let cur = '';
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !cur) cur = next;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    lines.push(cur);
  }
  return lines;
}

/** Replace characters the font cannot draw, so a missing glyph never breaks the export. */
function safe(font: PDFFont, s: string): string {
  const set = font.getCharacterSet();
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    out += set.includes(cp) || ch === ' ' ? ch : ch === '≈' ? '~' : '?';
  }
  return out;
}

export async function renderInvoicePdf(inv: Invoice, profile: Profile): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${profile.labels.invoice} ${inv.number}`);
  doc.setAuthor(profile.name);
  doc.setCreator('autinvoicer');
  doc.setProducer('autinvoicer (pdf-lib)');
  doc.setCreationDate(new Date());

  const regBytes = dataUrlToBytes(profile.fontRegular || regularUrl);
  const itaBytes = dataUrlToBytes(profile.fontItalic || profile.fontRegular || italicUrl);
  const font = await doc.embedFont(regBytes, { subset: true });
  const italic = await doc.embedFont(itaBytes, { subset: true });

  const [W, H] = SIZES[profile.pageSize] ?? SIZES.A4;
  const L = 72; // left margin
  const R = W - 72; // right margin
  const labelX = R - 162; // totals labels
  const amountX = R - 67.5; // amounts column
  const accent = hexToRgb(profile.accentColor || '#0e2841');
  const lab = profile.labels;
  const t = totals(inv);
  const cur = inv.currency || 'EUR';
  const T = (s: string) => safe(font, s);

  let c: Ctx = { page: doc.addPage([W, H]), font, italic, height: H };

  const drawFooter = (ctx: Ctx) => {
    const left = [profile.name, ...profile.addressLines.filter((l) => l.trim())];
    if (profile.iban) left.push(`IBAN: ${formatIban(profile.iban)}`);
    if (profile.bic) left.push(`BIC/SWIFT: ${profile.bic}`);
    if (profile.uid && profile.showUidInFooter) left.push(`UID: ${profile.uid}`);
    const right = profile.contacts.filter((x) => x.value.trim()).map((x) => (x.label ? `${x.label}: ${x.value}` : x.value));
    const lastTop = H - 47; // top of the last footer line
    const step = 13.4;
    left.forEach((s, i) => text(ctx, T(s), L, lastTop - (left.length - 1 - i) * step, 11));
    const rows = Math.max(left.length, right.length);
    const firstTop = lastTop - (rows - 1) * step;
    // Right column: contacts from the top row down, the last one (usually the website) on the bottom row.
    right.forEach((s, i) => {
      const row = i === right.length - 1 ? rows - 1 : i;
      text(ctx, T(s), R, firstTop + row * step, 11, { align: 'right' });
    });
    return firstTop;
  };
  let footerTop = drawFooter(c);

  // Header
  text(c, T(lab.title), L + 4, 40, 20);
  text(c, T(profile.name), Math.max(252, L + 4 + font.widthOfTextAtSize(lab.title, 20) + 24), 40, 20);
  if (profile.logoDataUrl) {
    try {
      const bytes = dataUrlToBytes(profile.logoDataUrl);
      const img = profile.logoDataUrl.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const box = 67;
      const s = Math.min(box / img.width, box / img.height);
      const w = img.width * s;
      const h = img.height * s;
      c.page.drawImage(img, { x: W - 67 - w, y: H - 11 - (box + h) / 2, width: w, height: h });
    } catch {
      /* unsupported image: skip */
    }
  }

  // Number + date
  let y = 119;
  text(c, T(`${lab.invoice} ${inv.number}`), L, y, 11);
  text(c, formatDate(inv.issueDate), amountX, y, 11);

  // Client
  y += 45;
  text(c, T(lab.client), L, y, 11);
  y += 22.2;
  const clientLines = [inv.client.name, ...inv.client.addressLines.filter((l) => l.trim())];
  if (inv.client.uid) clientLines.push(inv.client.uid);
  clientLines.forEach((s, i) => text(c, T(s), L, y + i * 14.5, 11));
  y += (clientLines.length - 1) * 14.5;

  // Service period
  y += 45;
  text(c, T(`${lab.servicePeriod} ${inv.servicePeriod}`), L, y, 11);

  // Items
  y += 44.7;
  const descWidth = amountX - L - 14;
  inv.items.forEach((it, idx) => {
    if (!it.description.trim() && !it.unitPrice) return;
    const desc = it.quantity !== 1 ? `${it.description} (${it.quantity} × ${formatAmount(it.unitPrice, cur)})` : it.description;
    const lines = wrap(font, T(desc), 11, descWidth);
    if (y + lines.length * 14.5 > footerTop - 30) {
      c = { page: doc.addPage([W, H]), font, italic, height: H };
      footerTop = drawFooter(c);
      y = 60;
    }
    if (idx > 0) y += 22.4 - 14.5;
    lines.forEach((s, i) => text(c, s, L, y + i * 14.5, 11));
    text(c, T(formatAmount(lineTotal(it), cur)), amountX, y, 11);
    y += (lines.length - 1) * 14.5 + 14.5;
  });
  y -= 14.5;

  // Totals block needs ~ 200pt (incl. QR); start a new page if it does not fit.
  const showQr = inv.qr && profile.qrEnabled && cur === 'EUR' && !!profile.iban && t.total > 0;
  const blockHeight = 44.8 + 22.4 * 2 + 21.8 + (showQr ? 40 + 150 : 90);
  if (y + blockHeight > footerTop - 10) {
    c = { page: doc.addPage([W, H]), font, italic, height: H };
    footerTop = drawFooter(c);
    y = 60;
  }

  y += 44.8;
  text(c, T(lab.subtotal), labelX, y, 11);
  text(c, T(formatAmount(t.subtotal, cur)), amountX, y, 11);
  y += 22.4;
  text(c, T(inv.taxMode === 'vat' ? `${lab.vat} ${inv.vatRate}%` : lab.vat), labelX, y, 11);
  const vatText =
    inv.taxMode === 'vat' ? formatAmount(t.vat, cur) : inv.taxMode === 'reverse_charge' ? lab.reverseCharge : inv.taxMode === 'non_eu' ? lab.notTaxable : lab.vatFree;
  const vatRight = font.widthOfTextAtSize(T(vatText), 11) > R - amountX;
  text(c, T(vatText), vatRight ? R : amountX, y, 11, { align: vatRight ? 'right' : 'left' });
  y += 22.4;
  text(c, T(lab.total), labelX, y, 11);
  // Foreign currency: "150.000 HUF (386,10 EUR)". Right-align when it is wider than the amount column,
  // and shrink slightly if it would run into the label.
  const totalText = T(formatTotalWithEur(inv));
  const maxW = R - (labelX + font.widthOfTextAtSize(T(lab.total), 11) + 10);
  let totalSize = 11;
  while (totalSize > 8 && font.widthOfTextAtSize(totalText, totalSize) > maxW) totalSize -= 0.5;
  const totalRight = font.widthOfTextAtSize(totalText, totalSize) > R - amountX;
  text(c, totalText, totalRight ? R : amountX, y + (11 - totalSize) * 0.8, totalSize, { align: totalRight ? 'right' : 'left' });
  y += 21.8;
  text(c, T(lab.dueDate), labelX, y, 9);
  text(c, formatDate(inv.dueDate), amountX, y, 9);
  const dueTop = y;

  if (showQr) {
    const qrTop = dueTop + 32;
    text(c, safe(italic, lab.payWithQr), labelX, qrTop, 9, { font: italic, color: accent });
    const payload = epcPayload({
      name: profile.accountHolder?.trim() || profile.name,
      iban: profile.iban,
      bic: profile.bic,
      amount: t.total,
      text: `${lab.invoice} ${inv.number}`,
    });
    const qrUrl = await QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 0, width: 600 });
    const png = await doc.embedPng(dataUrlToBytes(qrUrl));
    const size = 135;
    c.page.drawImage(png, { x: labelX, y: H - (qrTop + 24) - size, width: size, height: size });
  }

  const note = inv.taxMode === 'small_business' ? lab.smallBusinessNote : inv.taxMode === 'reverse_charge' ? lab.reverseChargeNote : inv.taxMode === 'non_eu' ? lab.nonEuNote : '';
  const noteWidth = (showQr ? labelX - 40 : R) - L;
  let noteBottom = dueTop;
  if (note.trim()) {
    const lines = wrap(font, T(note), 9, noteWidth);
    lines.forEach((s, i) => text(c, s, L, dueTop + 39.7 + i * 11, 9));
    noteBottom = dueTop + 39.7 + (lines.length - 1) * 11;
  }
  if (inv.note?.trim()) {
    const lines = wrap(font, T(inv.note), 9, noteWidth);
    lines.forEach((s, i) => text(c, s, L, noteBottom + 14 + i * 11, 9));
    noteBottom += 14 + (lines.length - 1) * 11;
  }
  text(c, T(lab.thankYou), L, Math.max(dueTop + 82.3, noteBottom + 30), 11);

  return doc.save();
}
