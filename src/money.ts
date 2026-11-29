// "Income & expenses" tab: record bills and other income, attach receipts, see stats,
// and export a year-end summary for the tax return.

import { zipSync, strToU8 } from 'fflate';
import { Invoice, Profile, formatAmount, formatDate, todayIso, uid } from './model';
import { CATEGORIES, Entry, EntryKind, GWG_LIMIT, WORKPLACE, workplaceAmount, workplaceThreshold, Receipt, categoryById, entriesCsv, yearReport } from './ledger';
import { cumulativeChart, hbarChart, meter, monthlyChart, SERIES } from './charts';
import { renderYearReport } from './reportPdf';
import { REPEAT_LABELS, applySuggestion, dueRecurring, matchSuggestions, suggestions } from './recurring';
import type { Repeat } from './ledger';
import * as store from './store';
import { field, h, input, select, textarea, toast } from './ui';

export interface MoneyCtx {
  profile: Profile;
  invoices: Invoice[];
  entries: Entry[];
  refresh: () => Promise<void>; // reload data + re-render
}

const KU_LIMIT = 55000;
let year = new Date().getFullYear();
let editing: Entry | null = null;
let filter: 'all' | EntryKind = 'all';

export const isEditingEntry = () => editing !== null;

const eur = (n: number) => formatAmount(Math.round(n * 100) / 100, 'EUR');

function dataUrlToBytes(url: string): Uint8Array {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Shrinks photos to max 1800px JPEG so the data stays small. PDFs are kept as they are. */
async function fileToReceipt(f: File): Promise<Receipt> {
  const raw: string = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });
  if (!f.type.startsWith('image/') || f.type === 'image/gif') return { name: f.name, type: f.type || 'application/octet-stream', dataUrl: raw };
  const img = new Image();
  await new Promise((res, rej) => ((img.onload = res), (img.onerror = rej), (img.src = raw)));
  const s = Math.min(1, 1800 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { name: f.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.82) };
}

function receiptFileName(e: Entry, r: Receipt, i: number): string {
  const ext = r.type === 'application/pdf' ? 'pdf' : r.type === 'image/png' ? 'png' : 'jpg';
  const base = `${e.date}_${(e.party || e.description || 'beleg').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40)}`;
  return `${base}${i ? '_' + (i + 1) : ''}.${ext}`;
}

function blankEntry(kind: EntryKind): Entry {
  return {
    id: uid(),
    kind,
    date: todayIso(),
    description: '',
    party: '',
    category: kind === 'income' ? 'fees' : 'other',
    amount: 0,
    vat: 0,
    businessShare: 100,
    receipts: [],
    createdAt: new Date().toISOString(),
  };
}

/** Everything that came in, business or not. Only the business part goes into the tax summary. */
function allMoneyIn(r: ReturnType<typeof yearReport>, year: number): HTMLElement {
  const rows = [
    { label: 'Business income', sub: 'in the tax summary (E1a)', value: r.incomeTotal },
    { label: 'Employment pay', sub: 'Lohnzettel, not in E1a', value: r.employmentTotal },
    { label: 'Private money in', sub: 'not in any tax report', value: r.privateTotal },
  ];
  const total = rows.reduce((s, x) => s + x.value, 0);
  return h(
    'div',
    { class: 'card' },
    h('div', { class: 'row between' }, h('h2', {}, `Everything that came in ${year}`), h('b', { class: 'big-total' }, eur(total))),
    hbarChart(rows, eur, SERIES.income),
    h('p', { class: 'muted' }, 'Only business income goes into the year-end tax summary and CSV. Employment pay is reported by your employer and still counts for income tax; private money (gifts, refunds) is just for your overview.'),
  );
}

export function moneyView(ctx: MoneyCtx, mode: 'expenses' | 'overview'): HTMLElement {
  const { profile, invoices, entries } = ctx;
  const years = Array.from(new Set([new Date().getFullYear(), ...invoices.map((i) => i.year), ...entries.map((e) => Number(e.date.slice(0, 4)))])).sort((a, b) => b - a);
  const vatDeductible = profile.defaultTaxMode === 'vat';
  const wp = profile.workplace?.[String(year)];
  const r = yearReport(year, invoices, entries, vatDeductible, wp);
  const now = new Date();
  const lastWithData = r.monthly.reduce((last, mo, i) => (mo.income || mo.expense ? i : last), -1);
  const uptoMonth = year < now.getFullYear() ? 11 : year > now.getFullYear() ? lastWithData : Math.max(now.getMonth(), lastWithData);
  const rerender = () => ctx.refresh();

  const yearEntries = entries
    .filter((e) => Number(e.date.slice(0, 4)) === year || (e.category === 'asset' && r.assets.some((a) => a.entry.id === e.id)))
    .filter((e) => filter === 'all' || e.kind === filter)
    .sort((a, b) => b.date.localeCompare(a.date));

  const kpi = (label: string, value: string, sub?: string) => h('div', { class: 'kpi' }, h('small', {}, label), h('b', {}, value), sub ? h('small', { class: 'muted' }, sub) : null);

  const entriesTable = h(
    'div',
    { class: 'card' },
    h('div', { class: 'row between' }, h('h2', {}, `Bills & other income ${year}`), select(filter, [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']], (v) => ((filter = v), rerender()))),
    yearEntries.length === 0
      ? h('p', { class: 'muted' }, 'Nothing recorded yet. Add a bill with "+ Expense / bill" and attach a photo of the receipt. Paid invoices are counted as income automatically.')
      : h(
          'table',
          { class: 'list' },
          h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Date'), h('th', {}, 'What'), h('th', {}, 'Category'), h('th', { class: 'num' }, 'Amount'), h('th', {}, ''))),
          h(
            'tbody',
            {},
            yearEntries.map((e) => {
              const cat = categoryById(e.category);
              const thumb = e.receipts[0];
              return h(
                'tr',
                { class: 'clickable', onClick: () => { editing = JSON.parse(JSON.stringify(e)); rerender(); window.scrollTo(0, 0); } },
                h('td', { class: 'thumb' }, thumb ? (thumb.type.startsWith('image/') ? h('img', { src: thumb.dataUrl, alt: '' }) : h('span', { class: 'pdf-chip' }, 'PDF')) : e.kind === 'expense' ? h('span', { class: 'no-receipt', title: 'No receipt' }, '—') : null),
                h('td', {}, formatDate(e.date)),
                h('td', {}, h('div', {}, e.description || '(no description)', e.repeat ? h('span', { class: 'repeat-tag', title: `Repeats ${REPEAT_LABELS[e.repeat]}` }, ' ↻') : null), h('small', { class: 'muted' }, e.party)),
                h('td', {}, cat.name, h('br', {}), h('small', { class: 'muted' }, `${cat.kz === 'L16' ? 'Lohnzettel, not E1a' : cat.id === 'private' ? 'private, not in tax report' : 'KZ ' + cat.kz}${(e.businessShare ?? 100) < 100 ? ` · ${e.businessShare}% business` : ''}`)),
                h('td', { class: `num ${e.kind}` }, (e.kind === 'expense' ? '−' : '+') + eur(e.amount)),
                h('td', {}, e.receipts.length > 1 ? h('small', { class: 'muted' }, `${e.receipts.length} files`) : null),
              );
            }),
          ),
        ),
  );

  const exports = h(
    'div',
    { class: 'card' },
    h('h2', {}, `Year-end summary ${year}`),
    h('p', { class: 'muted' }, 'Totals grouped by the Kennzahlen of the E1a form (Einnahmen-Ausgaben-Rechnung), with every income and expense listed. Use it to fill in your tax return or hand it to your Steuerberater. Check every number before you file.'),
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'primary', onClick: async () => {
        const bytes = await renderYearReport(r, profile, invoices, entries);
        const name = `Einnahmen-Ausgaben-Rechnung_${year}.pdf`;
        const saved = await store.saveFileToFolder(['reports'], name, new Blob([bytes as BlobPart], { type: 'application/pdf' })).catch(() => false);
        if (!saved) store.download(name, new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        toast(saved ? `Saved ${name} to your data folder` : `Downloaded ${name}`);
      } }, 'Summary PDF'),
      h('button', { onClick: () => store.download(`buchungen_${year}.csv`, new Blob([entriesCsv(year, invoices, entries, wp)], { type: 'text/csv;charset=utf-8' })) }, 'CSV for Excel / Steuerberater'),
      h('button', { onClick: () => {
        const files: Record<string, Uint8Array> = { [`buchungen_${year}.csv`]: strToU8(entriesCsv(year, invoices, entries, wp)) };
        let n = 0;
        for (const e of entries.filter((x) => Number(x.date.slice(0, 4)) === year))
          e.receipts.forEach((rc, i) => ((files[`belege/${receiptFileName(e, rc, i)}`] = dataUrlToBytes(rc.dataUrl)), n++));
        store.download(`belege_${year}.zip`, new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }));
        toast(`Zipped ${n} receipt${n === 1 ? '' : 's'} + CSV`);
      } }, 'All receipts as ZIP'),
    ),
  );

  const yearSelect = select(String(year), years.map((y) => [String(y), String(y)]), (v) => ((year = Number(v)), rerender()));

  if (mode === 'expenses')
    return h(
      'section',
      {},
      h('div', { class: 'row between' }, h('h1', {}, 'Expenses & other income'), h('div', { class: 'row' },
        yearSelect,
        h('button', { onClick: () => { editing = { ...blankEntry('income'), category: 'employment', description: 'Salary' }; rerender(); } }, '+ Employment pay'),
        h('button', { onClick: () => { editing = blankEntry('income'); rerender(); } }, '+ Other income'),
        h('button', { onClick: () => { editing = { ...blankEntry('income'), category: 'private' }; rerender(); } }, '+ Private money in'),
        h('button', { class: 'primary', onClick: () => { editing = blankEntry('expense'); rerender(); } }, '+ Expense / bill'),
      )),
      editing ? null : dueBox(ctx),
      editing ? entryForm(editing, ctx) : null,
      h(
        'div',
        { class: 'kpis three' },
        kpi(`Expenses ${year}`, eur(r.expenseTotal), 'deductible, incl. depreciation'),
        kpi('Other business income', eur(entries.filter((e) => e.kind === 'income' && e.category !== 'employment' && e.category !== 'private' && Number(e.date.slice(0, 4)) === year).reduce((s, e) => s + e.amount, 0)), 'not from invoices'),
        kpi('Employment pay', eur(r.employmentTotal), 'separate from the business (Lohnzettel)'),
      ),
      entriesTable,
    );

  return h(
    'section',
    {},
    h('div', { class: 'row between' }, h('h1', {}, 'Overview & taxes'), h('div', { class: 'row' }, yearSelect)),
    h(
      'div',
      { class: 'kpis' },
      kpi('Income', eur(r.incomeTotal), 'paid invoices + other income'),
      kpi('Expenses', eur(r.expenseTotal), 'deductible, incl. depreciation'),
      kpi(r.profit >= 0 ? 'Profit' : 'Loss', eur(r.profit), r.incomeTotal ? `${Math.round((r.profit / r.incomeTotal) * 100)}% margin` : undefined),
      profile.defaultTaxMode === 'small_business'
        ? h('div', { class: 'kpi' }, meter(r.incomeTotal, KU_LIMIT, eur, 'Kleinunternehmer limit'))
        : kpi('Invoices paid', String(r.byClient.length ? invoices.filter((i) => i.status === 'paid' && i.year === year).length : 0)),
    ),
    allMoneyIn(r, year),
    workplaceCard(ctx, year, r.employmentTotal),
    r.warnings.length ? h('details', { class: 'callout warn' }, h('summary', {}, `${r.warnings.length} thing${r.warnings.length === 1 ? '' : 's'} to check`), h('ul', {}, r.warnings.map((w) => h('li', {}, w)))) : null,
    h(
      'div',
      { class: 'chart-grid' },
      h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Per month'), h('div', { class: 'legend' }, h('span', {}, h('i', { style: { background: SERIES.income } }), 'Income'), h('span', {}, h('i', { style: { background: SERIES.expense } }), 'Expenses'))), monthlyChart(r.monthly, eur)),
      h('div', { class: 'card' }, h('h2', {}, 'Profit so far'), uptoMonth >= 0 ? cumulativeChart(r.monthly, eur, uptoMonth) : h('p', { class: 'muted' }, 'This year has not started yet.')),
      h('div', { class: 'card' }, h('h2', {}, 'Where the money goes'), hbarChart(r.byCategory.map((c) => ({ label: c.category.name, sub: `KZ ${c.category.kz}`, value: c.amount })), eur, SERIES.expense)),
      h('div', { class: 'card' }, h('h2', {}, 'Income by client'), hbarChart(r.byClient.slice(0, 8).map((c) => ({ label: c.name, value: c.amount })), eur, SERIES.income)),
    ),
    exports,
  );
}

function entryForm(e: Entry, ctx: MoneyCtx): HTMLElement {
  const isNew = !ctx.entries.some((x) => x.id === e.id);
  const cats = CATEGORIES.filter((c) => c.kind === e.kind);
  const receiptsBox = h('div', { class: 'receipts' });
  const assetBox = h('div', {});
  const hintBox = h('small', { class: 'hint' });

  const renderAsset = () => {
    hintBox.textContent = categoryById(e.category).hint ?? '';
    const node =
      e.category === 'asset'
        ? field('Useful life (years)', input(e.usefulLifeYears ?? 3, (v) => (e.usefulLifeYears = Number(v) || 3), { type: 'number', min: 1 }), 'Typical: computers 3, cameras and lenses 5–7, furniture 10. Bought after June 30 → half a year in the first year.')
        : e.category === 'equipment' && e.amount > GWG_LIMIT
          ? h('div', { class: 'callout warn' }, `Over ${GWG_LIMIT} €: this usually has to be depreciated. Switch the category to "Equipment over 1,000 €".`)
          : null;
    assetBox.replaceChildren(...(node ? [node] : []));
  };

  const renderReceipts = () =>
    receiptsBox.replaceChildren(
      ...e.receipts.map((r, i) =>
        h(
          'div',
          { class: 'receipt' },
          r.type.startsWith('image/') ? h('a', { href: r.dataUrl, target: '_blank', rel: 'noopener' }, h('img', { src: r.dataUrl, alt: r.name })) : h('a', { class: 'pdf-chip big', href: r.dataUrl, download: r.name }, 'PDF'),
          h('small', {}, r.name),
          h('button', { class: 'icon', title: 'Remove', onClick: () => { e.receipts.splice(i, 1); renderReceipts(); } }, '×'),
        ),
      ),
      h(
        'label',
        { class: 'dropzone' },
        h('input', {
          type: 'file',
          accept: 'image/*,application/pdf',
          multiple: true,
          onChange: async (ev: Event) => {
            const files = [...((ev.target as HTMLInputElement).files ?? [])];
            for (const f of files) e.receipts.push(await fileToReceipt(f));
            renderReceipts();
          },
        }),
        h('span', {}, '+ Add photo or PDF of the receipt'),
      ),
    );

  // Earlier entries of the same kind: quick picks and suggestions while typing.
  const known = suggestions(ctx.entries.filter((x) => x.id !== e.id), e.kind);
  const pick = async (src: Entry) => {
    applySuggestion(e, src);
    editing = e;
    await ctx.refresh();
  };
  const sugLabel = (x: { latest: Entry; count: number }) =>
    h('span', {}, h('b', {}, x.latest.description), x.latest.party ? ` · ${x.latest.party}` : '', h('span', { class: 'muted' }, ` · ${eur(x.latest.amount)}${x.count > 1 ? ` · ${x.count}×` : ''}`));
  const suggestBox = h('div', { class: 'suggest' });
  const renderSuggest = () => {
    const hits = matchSuggestions(known, e.description).filter((x) => x.latest.description !== e.description || x.latest.party !== e.party);
    suggestBox.replaceChildren(...hits.map((x) => h('button', { type: 'button', onMousedown: (ev: Event) => (ev.preventDefault(), pick(x.latest)) }, sugLabel(x))));
    suggestBox.style.display = hits.length ? '' : 'none';
  };
  const descInput = input(e.description, (v) => ((e.description = v), renderSuggest()), { placeholder: e.kind === 'expense' ? 'e.g. SD cards 2×128 GB' : 'e.g. Workshop fee', autocomplete: 'off' });
  descInput.addEventListener('blur', () => (suggestBox.style.display = 'none'));
  descInput.addEventListener('focus', renderSuggest);
  renderSuggest();
  const quick = isNew && !e.description ? known.filter((x) => x.latest.category === e.category || e.kind === 'expense' || !['employment', 'private'].includes(x.latest.category)).slice(0, 6) : [];

  const box = h(
    'div',
    { class: 'card form entry-form' },
    h('h2', {}, isNew ? (e.kind === 'expense' ? 'New expense' : 'New income') : e.kind === 'expense' ? 'Edit expense' : 'Edit income'),
    quick.length
      ? h('div', { class: 'quick-picks' }, h('small', { class: 'muted' }, 'Same as before?'), ...quick.map((x) => h('button', { class: 'chip', onClick: () => pick(x.latest) }, `${x.latest.description} · ${eur(x.latest.amount)}`)))
      : null,
    h(
      'div',
      { class: 'entry-grid' },
      h(
        'div',
        {},
        h(
          'div',
          { class: 'grid2' },
          field(e.kind === 'expense' ? 'Paid on' : 'Received on', input(e.date, (v) => (e.date = v), { type: 'date' })),
          field('Amount paid (EUR, gross)', input(e.amount || '', (v) => { e.amount = Number(v.replace(',', '.')) || 0; renderAsset(); }, { type: 'number', step: 'any', inputmode: 'decimal' })),
        ),
        field('What was it?', h('div', { class: 'suggest-wrap' }, descInput, suggestBox)),
        field(e.kind === 'expense' ? 'Shop / vendor' : 'From', input(e.party, (v) => (e.party = v), { placeholder: e.kind === 'expense' ? 'e.g. MediaMarkt' : '' })),
        field('Category', h('div', {}, select(e.category, cats.map((c) => [c.id, `${c.name} · KZ ${c.kz}`] as [string, string]), (v) => { e.category = v; renderAsset(); }), hintBox)),
        assetBox,
        e.kind === 'expense'
          ? h(
              'div',
              { class: 'grid2' },
              field('Business use %', input(e.businessShare ?? 100, (v) => (e.businessShare = Math.max(0, Math.min(100, Number(v) || 0))), { type: 'number', min: 0, max: 100 }), 'e.g. 50 for a phone you also use privately'),
              field('VAT included (optional)', input(e.vat || '', (v) => (e.vat = Number(v.replace(',', '.')) || 0), { type: 'number', step: 'any' }), 'Only matters if you can deduct input VAT (not as Kleinunternehmer)'),
            )
          : null,
        field(
          'Repeats',
          select((e.repeat ?? '') as Repeat | '', [['', 'No, one-off'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year']], (v) => (e.repeat = (v || undefined) as Repeat | undefined)),
          'For subscriptions, rent, SVS and the like: the next one is suggested on this tab when it is due.',
        ),
        field('Note (optional)', textarea(e.note ?? '', (v) => (e.note = v), { rows: 2 })),
      ),
      h('div', {}, h('span', { class: 'field-label' }, 'Receipt'), receiptsBox),
    ),
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'primary', onClick: async () => {
        if (!e.amount) return toast('Enter the amount first', 'error');
        if (!e.description.trim()) return toast('Describe what it was', 'error');
        await store.saveEntry(e);
        // Mirror receipts into the data folder: receipts/2026/2026-05-03_MediaMarkt.jpg
        try {
          for (const [i, r] of e.receipts.entries())
            await store.saveFileToFolder(['receipts', e.date.slice(0, 4)], receiptFileName(e, r, i), new Blob([dataUrlToBytes(r.dataUrl) as BlobPart], { type: r.type }));
          await store.saveBackupToFolder();
        } catch { /* no folder */ }
        editing = null;
        year = Number(e.date.slice(0, 4));
        toast('Saved');
        await ctx.refresh();
      } }, 'Save'),
      h('button', { onClick: async () => { editing = null; await ctx.refresh(); } }, 'Cancel'),
      h('span', { class: 'grow' }),
      !isNew ? h('button', { class: 'danger', onClick: async () => { if (confirm('Delete this entry and its receipts from the app?')) { await store.deleteEntry(e.id); editing = null; await ctx.refresh(); } } }, 'Delete') : null,
    ),
  );
  renderReceipts();
  renderAsset();
  return box;
}

/** Recurring entries whose next date has come: add them in one click, review, skip or stop. */
function dueBox(ctx: MoneyCtx): HTMLElement | null {
  const due = dueRecurring(ctx.entries, todayIso());
  if (!due.length) return null;
  const copy = (src: Entry, date: string): Entry => ({ ...blankEntry(src.kind), date });
  const addAll = async (items: typeof due) => {
    for (const d of items)
      for (const date of d.dates) {
        const n = copy(d.latest, date);
        applySuggestion(n, d.latest);
        await store.saveEntry(n);
      }
    toast(`Added ${items.reduce((s, d) => s + d.dates.length, 0)}. Attach receipts when you have them.`);
    await ctx.refresh();
  };
  const total = due.reduce((s, d) => s + d.dates.length, 0);
  return h(
    'div',
    { class: 'card due' },
    h('div', { class: 'row between' }, h('h2', {}, `Recurring, due now (${total})`), total > 1 ? h('button', { class: 'primary', onClick: () => addAll(due) }, 'Add all') : null),
    ...due.map((d) =>
      h(
        'div',
        { class: 'due-row' },
        h(
          'div',
          { class: 'grow' },
          h('div', {}, h('b', {}, d.latest.description), d.latest.party ? ` · ${d.latest.party}` : '', ` · ${eur(d.latest.amount)}`),
          h('small', { class: 'muted' }, `${d.latest.kind === 'income' ? 'Income' : 'Expense'}, ${d.latest.repeat ? REPEAT_LABELS[d.latest.repeat] : ''} · due ${d.dates.map(formatDate).join(', ')}`),
        ),
        h('button', { class: 'primary', onClick: () => addAll([d]) }, d.dates.length > 1 ? `Add ${d.dates.length}` : 'Add'),
        h('button', { title: 'Open the form to change the amount or attach a receipt', onClick: async () => { const n = copy(d.latest, d.dates[0]); applySuggestion(n, d.latest); editing = n; await ctx.refresh(); } }, 'Review'),
        h('button', { onClick: async () => { await store.saveEntry({ ...d.latest, repeatSkippedUntil: d.dates[d.dates.length - 1] }); await ctx.refresh(); } }, 'Skip'),
        h('button', { onClick: async () => { await store.saveEntry({ ...d.latest, repeat: undefined }); toast('Stopped repeating'); await ctx.refresh(); } }, 'Stop'),
      ),
    ),
  );
}

/** Arbeitsplatzpauschale: a yearly lump sum you tick, not a bill. */
function workplaceCard(ctx: MoneyCtx, year: number, employment: number): HTMLElement {
  const p = ctx.profile;
  const cur = p.workplace?.[String(year)];
  const limit = workplaceThreshold(year);
  const save = async (v: typeof cur) => {
    const all = { ...(p.workplace ?? {}) };
    if (v) all[String(year)] = v;
    else delete all[String(year)];
    p.workplace = all;
    await store.saveProfile(p);
    await ctx.refresh();
  };
  const opt = (kind: 'large' | 'small' | null, label: string, sub: string) =>
    h('button', { class: `choice ${(cur?.kind ?? null) === kind ? 'active' : ''}`, onClick: () => save(kind ? { kind, months: cur?.months ?? 12 } : undefined) }, h('b', {}, label), h('small', {}, sub));
  const suggest = employment > limit ? 'small' : 'large';
  return h(
    'div',
    { class: 'card workplace' },
    h('div', { class: 'row between' }, h('h2', {}, `Home office lump sum ${year}`), cur ? h('b', {}, `− ${eur(workplaceAmount(cur))} (KZ ${WORKPLACE[cur.kind].kz})`) : null),
    h('p', { class: 'muted' }, 'Arbeitsplatzpauschale: if you have no other workspace outside your home for this work, you can deduct a fixed amount instead of real home office costs. It lowers your profit in the tax summary, PDF and CSV.'),
    h(
      'div',
      { class: 'choices three' },
      opt(null, 'Not claimed', ''),
      opt('large', 'Large: 1,200 € a year', `Your other active income (e.g. a job) is ${eur(limit)} or less in ${year}`),
      opt('small', 'Small: 300 € a year', `Your other active income is above ${eur(limit)}. Ergonomic furniture up to 300 € can be added on top.`),
    ),
    h(
      'div',
      { class: 'row' },
      cur
        ? h('label', { class: 'row' }, 'Months with the business in ' + year + ':', h('input', { type: 'number', min: 1, max: 12, class: 'short', value: String(cur.months), onChange: (e: Event) => { const m = Math.max(1, Math.min(12, Number((e.target as HTMLInputElement).value) || 12)); if (m !== cur.months) void save({ ...cur, months: m }); } }))
        : null,
      h('small', { class: 'muted' }, `Employment pay recorded for ${year}: ${eur(employment)}, so the ${suggest} one likely fits. Each started month counts as one twelfth. Not sure? Ask your Steuerberater.`),
    ),
  );
}
