import './styles.css';
import {
  Client,
  Invoice,
  LABELS_DE,
  LABELS_EN,
  Profile,
  TaxMode,
  addDays,
  fileNameFor,
  formatAmount,
  formatDate,
  formatNumber,
  formatTotalWithEur,
  totalEur,
  isValidIban,
  monthPeriod,
  nextSeq,
  sequenceProblems,
  todayIso,
  totals,
  uid,
} from './model';
import { checkInvoice } from './checks';
import type { Entry } from './ledger';
import { isEditingEntry, moneyView } from './money';
import { renderInvoicePdf } from './pdf';
import * as store from './store';
import { DISCLAIMER, openWizard } from './wizard';
import { blobToDataUrl, checkbox, field, h, input, readFileAsDataUrl, select, textarea, toast } from './ui';


const TAX_MODES: [TaxMode, string][] = [
  ['small_business', 'Kleinunternehmer (no VAT)'],
  ['reverse_charge', 'Reverse charge (EU business client)'],
  ['non_eu', 'Not taxable in AT (business client outside the EU)'],
  ['vat', 'With VAT'],
];

let profile: Profile;
let clients: Client[] = [];
let invoices: Invoice[] = [];
let entries: Entry[] = [];
let view: { name: 'invoices' } | { name: 'invoice'; id: string } | { name: 'clients'; id?: string } | { name: 'expenses' } | { name: 'overview' } | { name: 'settings' } = { name: 'invoices' };
let yearFilter = new Date().getFullYear();

const app = document.getElementById('app')!;

async function reload() {
  profile = await store.loadProfile();
  clients = (await store.listClients()).sort((a, b) => a.name.localeCompare(b.name));
  invoices = (await store.listInvoices()).sort((a, b) => b.year - a.year || b.seq - a.seq);
  entries = await store.listEntries();
  // Older data: "imported" invoices become open, or paid if a paid date is known.
  for (const inv of invoices.filter((i) => i.status === 'imported')) {
    inv.status = inv.paidAt ? 'paid' : 'issued';
    await store.saveInvoice(inv);
  }
}

function go(v: typeof view) {
  view = v;
  render();
  window.scrollTo(0, 0);
}

function render() {
  app.innerHTML = '';
  const tab = (name: typeof view.name, label: string, target: typeof view) =>
    h('button', { class: `tab ${view.name === name || (name === 'invoices' && view.name === 'invoice') ? 'active' : ''}`, onClick: () => go(target) }, label);
  app.append(
    h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'brand' }, 'autinvoicer'),
      h('nav', {}, tab('invoices', 'Invoices', { name: 'invoices' }), tab('expenses', 'Expenses', { name: 'expenses' }), tab('overview', 'Overview & taxes', { name: 'overview' }), tab('clients', 'Clients', { name: 'clients' }), tab('settings', 'Settings', { name: 'settings' })),
      themeToggle,
      saveIndicator,
      h('button', { class: 'primary', onClick: newInvoice }, '+ New invoice'),
    ),
  );
  const main = h('main', {});
  app.append(main);
  if (view.name === 'invoices') main.append(invoicesView());
  else if (view.name === 'invoice') main.append(invoiceEditor(view.id));
  else if (view.name === 'clients') main.append(clientsView(view.id));
  else if (view.name === 'expenses' || view.name === 'overview') main.append(moneyView({ profile, invoices, entries, refresh: async () => { await reload(); render(); } }, view.name));
  else main.append(settingsView());
  app.append(h('footer', { class: 'disclaimer' }, DISCLAIMER, ' ', h('a', { href: 'https://github.com/GustafMos/autinvoicer', target: '_blank', rel: 'noopener' }, 'Source code'), ' · ', '🐈 Support my cats: ', h('a', { href: 'https://github.com/sponsors/GustafMos', target: '_blank', rel: 'noopener' }, 'GitHub Sponsors'), ' / ', h('a', { href: 'https://ko-fi.com/ripscorpy', target: '_blank', rel: 'noopener' }, 'Ko-fi')));
}

// ---------------- Invoices list ----------------

function isOverdue(inv: Invoice) {
  return inv.status === 'issued' && !!inv.dueDate && inv.dueDate < todayIso();
}

function statusBadge(inv: Invoice) {
  if (isOverdue(inv)) return h('span', { class: 'badge overdue', title: `Due ${formatDate(inv.dueDate)}` }, '! Overdue');
  const label = { draft: 'Draft', issued: 'Open', paid: 'Paid', imported: 'Open' }[inv.status];
  return h('span', { class: `badge ${inv.status}` }, label);
}

let statusFilter: 'all' | 'open' | 'overdue' | 'paid' = 'all';

/** Paid tick + date, editable right in the list. */
function paidCell(inv: Invoice): HTMLElement {
  const save = async () => {
    await store.saveInvoice(inv);
    await reload();
    await persistBackup();
    render();
  };
  if (inv.status === 'draft') return h('span', { class: 'muted' }, '—');
  const paid = inv.status === 'paid';
  return h(
    'div',
    { class: 'paid-cell' },
    h('input', {
      type: 'checkbox',
      checked: paid,
      title: paid ? 'Mark as unpaid' : 'Mark as paid today',
      onChange: async (e: Event) => {
        if ((e.target as HTMLInputElement).checked) {
          inv.status = 'paid';
          inv.paidAt = inv.paidAt || todayIso();
        } else {
          inv.status = 'issued';
          inv.paidAt = undefined;
        }
        await save();
      },
    }),
    paid
      ? h('input', {
          type: 'date',
          value: inv.paidAt ?? '',
          title: 'Paid on',
          onChange: async (e: Event) => {
            const v = (e.target as HTMLInputElement).value;
            if (!v) return;
            inv.paidAt = v;
            await save();
          },
        })
      : null,
  );
}

function invoicesView(): HTMLElement {
  const years = Array.from(new Set([new Date().getFullYear(), ...invoices.map((i) => i.year)])).sort((a, b) => b - a);
  const yearList = invoices.filter((i) => i.year === yearFilter);
  const list = yearList.filter((i) =>
    statusFilter === 'all' ? true : statusFilter === 'paid' ? i.status === 'paid' : statusFilter === 'overdue' ? isOverdue(i) : i.status === 'issued',
  );
  const overdue = yearList.filter(isOverdue);
  const problems = sequenceProblems(yearList.filter((i) => i.status !== 'draft'), yearFilter, profile.startAfter?.year === yearFilter ? profile.startAfter.seq + 1 : 1);
  const sumBy = (pred: (i: Invoice) => boolean) =>
    yearList.filter((i) => pred(i)).reduce((s, i) => s + (totalEur(i) ?? 0), 0);

  const setupNeeded = !profile.name || !profile.iban;
  const st = store.saveStatus().state;
  const saveBanner =
    st === 'none' && (invoices.length || clients.length)
      ? h('div', { class: 'callout warn row between' }, h('span', {}, h('b', {}, 'Your data is only inside this browser. '), 'Choose a save folder (for example the folder next to autinvoicer.html) and everything is saved there automatically.'), h('button', { class: 'primary', onClick: () => connectSaveFolder() }, 'Choose save folder'))
      : st === 'needs-permission'
        ? h('div', { class: 'callout warn row between' }, h('span', {}, 'The browser needs your OK to keep saving to your folder.'), h('button', { class: 'primary', onClick: async () => { if (await store.reconnectFolder()) { toast('Saving to your folder again'); render(); } } }, 'Allow saving'))
        : null;
  return h(
    'section',
    {},
    saveBanner,
    setupNeeded
      ? h(
          'div',
          { class: 'callout' },
          h('strong', {}, 'Start here: '),
          'fill in your details in ',
          h('a', { href: '#', onClick: (e: Event) => (e.preventDefault(), go({ name: 'settings' })) }, 'Settings'),
          ', or import a backup / starter file there.',
        )
      : null,
    h(
      'div',
      { class: 'row between' },
      h('h1', {}, 'Invoices'),
      select(String(yearFilter), years.map((y) => [String(y), String(y)]), (v) => ((yearFilter = Number(v)), render())),
    ),
    h(
      'div',
      { class: 'stats' },
      h('div', {}, h('small', {}, `Invoiced ${yearFilter} (in EUR, excl. drafts)`), h('b', {}, formatAmount(sumBy((i) => i.status !== 'draft'), 'EUR'))),
      h('div', {}, h('small', {}, 'Paid'), h('b', {}, formatAmount(sumBy((i) => i.status === 'paid'), 'EUR'))),
      h('div', { class: overdue.length ? 'stat-warn' : '' }, h('small', {}, overdue.length ? `Open · ${overdue.length} overdue` : 'Open'), h('b', {}, formatAmount(sumBy((i) => i.status === 'issued'), 'EUR'))),
      h('div', {}, h('small', {}, 'Next number'), h('b', {}, formatNumber(profile.numberFormat, yearFilter, nextNumber(yearFilter)))),
    ),
    problems.length ? h('div', { class: 'callout warn' }, problems.join(' ')) : null,
    h(
      'div',
      { class: 'row chips' },
      ...(
        [
          ['all', `All ${yearList.length}`],
          ['open', `Open ${yearList.filter((i) => i.status === 'issued').length}`],
          ['overdue', `Overdue ${overdue.length}`],
          ['paid', `Paid ${yearList.filter((i) => i.status === 'paid').length}`],
        ] as [typeof statusFilter, string][]
      ).map(([k, label]) => h('button', { class: `chip ${statusFilter === k ? 'active' : ''}`, onClick: () => ((statusFilter = k), render()) }, label)),
      h('small', { class: 'muted' }, 'Tick "Paid" when the money arrives. Only paid invoices count as income.'),
    ),
    list.length === 0
      ? h('p', { class: 'muted' }, 'No invoices for this year yet.')
      : h(
          'table',
          { class: 'list' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Number'), h('th', {}, 'Date'), h('th', {}, 'Client'), h('th', { class: 'num' }, 'Total'), h('th', {}, 'Due'), h('th', {}, 'Status'), h('th', {}, 'Paid'), h('th', {}))),
          h(
            'tbody',
            {},
            list.map((inv) =>
              h(
                'tr',
                { onClick: () => go({ name: 'invoice', id: inv.id }), class: 'clickable' },
                h('td', {}, inv.number),
                h('td', {}, formatDate(inv.issueDate)),
                h('td', {}, inv.client.name),
                h('td', { class: 'num' }, formatTotalWithEur(inv)),
                h('td', {}, formatDate(inv.dueDate)),
                h('td', {}, statusBadge(inv)),
                h('td', { onClick: (e: Event) => e.stopPropagation() }, paidCell(inv)),
                h(
                  'td',
                  { class: 'actions', onClick: (e: Event) => e.stopPropagation() },
                  h('button', { onClick: () => exportPdf(inv, false) }, 'PDF'),
                  h('button', { onClick: () => duplicate(inv) }, 'Duplicate'),
                ),
              ),
            ),
          ),
        ),
  );
}

// ---------------- Invoice editor ----------------

function blankInvoice(client?: Client): Invoice {
  const issueDate = todayIso();
  const year = Number(issueDate.slice(0, 4));
  const seq = nextNumber(year);
  const taxMode = client?.taxMode ?? profile.defaultTaxMode;
  const currency = client?.currency ?? 'EUR';
  return {
    id: uid(),
    number: formatNumber(profile.numberFormat, year, seq),
    year,
    seq,
    issueDate,
    dueDate: addDays(issueDate, client?.paymentDays ?? profile.defaultPaymentDays),
    servicePeriod: monthPeriod(issueDate, profile.labels.title === LABELS_DE.title ? 'de' : 'en'),
    clientId: client?.id ?? '',
    client: client ? snapshot(client) : { name: '', addressLines: ['', ''], uid: '', currency: 'EUR', taxMode, paymentDays: profile.defaultPaymentDays, defaultService: '' },
    items: [{ description: client?.defaultService ?? '', quantity: 1, unitPrice: 0 }],
    currency,
    taxMode,
    vatRate: profile.vatRate,
    qr: profile.qrEnabled && currency === 'EUR',
    status: 'draft',
    createdAt: new Date().toISOString(),
  };
}

function snapshot(c: Client): Omit<Client, 'id'> {
  const { id: _id, ...rest } = c;
  return JSON.parse(JSON.stringify(rest));
}

let drafts = new Map<string, Invoice>();

/** Next sequence number, respecting invoices written before using the app. */
function nextNumber(year: number, excludeId?: string): number {
  const after = profile.startAfter?.year === year ? profile.startAfter.seq + 1 : 1;
  return Math.max(nextSeq(invoices, year, excludeId), after);
}

function newInvoice() {
  const inv = blankInvoice();
  drafts.set(inv.id, inv);
  go({ name: 'invoice', id: inv.id });
}

function duplicate(src: Invoice) {
  const client = clients.find((c) => c.id === src.clientId);
  const inv = blankInvoice(client);
  inv.client = client ? snapshot(client) : JSON.parse(JSON.stringify(src.client));
  inv.clientId = src.clientId;
  inv.items = JSON.parse(JSON.stringify(src.items));
  inv.currency = src.currency;
  inv.taxMode = src.taxMode;
  inv.vatRate = src.vatRate;
  inv.eurRate = src.eurRate;
  inv.qr = src.qr;
  inv.note = src.note;
  drafts.set(inv.id, inv);
  go({ name: 'invoice', id: inv.id });
}

function invoiceEditor(id: string): HTMLElement {
  const stored = invoices.find((i) => i.id === id);
  const inv: Invoice = drafts.get(id) ?? (stored ? JSON.parse(JSON.stringify(stored)) : blankInvoice());
  drafts.set(inv.id, inv);
  let locked = inv.status !== 'draft';

  const preview = h('iframe', { class: 'preview', title: 'PDF preview' });
  const checksBox = h('div', { class: 'checks' });
  const totalsBox = h('div', { class: 'totals' });
  let timer: number | undefined;
  let lastUrl = '';
  const refresh = () => {
    clearTimeout(timer);
    const t = totals(inv);
    totalsBox.replaceChildren(
      h('div', {}, 'Subtotal ', h('b', {}, formatAmount(t.subtotal, inv.currency))),
      ...(inv.taxMode === 'vat' ? [h('div', {}, `VAT ${inv.vatRate}% `, h('b', {}, formatAmount(t.vat, inv.currency)))] : []),
      h('div', {}, 'Total ', h('b', {}, formatTotalWithEur(inv))),
    );
    if (inv.currency !== 'EUR' && document.activeElement !== eurInput) {
      const e = totalEur(inv);
      eurInput.value = e === undefined ? '' : String(e);
    }
    const checks = checkInvoice(inv, profile, invoices);
    checksBox.replaceChildren(
      checks.length === 0
        ? h('div', { class: 'ok' }, 'No problems found. Still check the invoice yourself before sending.')
        : h('ul', {}, checks.map((c) => h('li', { class: c.level }, c.message))),
    );
    timer = window.setTimeout(async () => {
      try {
        const bytes = await renderInvoicePdf(inv, profile);
        if (lastUrl) URL.revokeObjectURL(lastUrl);
        lastUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        preview.src = lastUrl + '#toolbar=0&view=FitH';
      } catch (e: any) {
        checksBox.prepend(h('div', { class: 'error' }, 'Preview failed: ' + e.message));
      }
    }, 350);
  };

  const set = <K extends keyof Invoice>(k: K, v: Invoice[K]) => {
    inv[k] = v;
    refresh();
  };

  const renumber = () => {
    inv.year = Number(inv.issueDate.slice(0, 4));
    inv.seq = nextNumber(inv.year, inv.id);
    inv.number = formatNumber(profile.numberFormat, inv.year, inv.seq);
    numberInput.value = inv.number;
  };

  const numberInput = input(inv.number, (v) => {
    inv.number = v;
    const m = /(\d+)\D*$/.exec(v);
    if (m) inv.seq = Number(m[1]);
    refresh();
  });
  const dueInput = input(inv.dueDate, (v) => set('dueDate', v), { type: 'date' });
  const periodInput = input(inv.servicePeriod, (v) => set('servicePeriod', v));

  const applyClient = (c: Client | undefined) => {
    inv.clientId = c?.id ?? '';
    if (c) {
      inv.client = snapshot(c);
      inv.currency = c.currency;
      inv.taxMode = c.taxMode;
      inv.dueDate = addDays(inv.issueDate, c.paymentDays);
      inv.qr = profile.qrEnabled && c.currency === 'EUR';
      if (inv.items.length === 1 && !inv.items[0].description) inv.items[0].description = c.defaultService;
    }
    rerender();
  };

  // Foreign currency: enter either the EUR total or the rate; the other is computed.
  const rateInput = input(inv.eurRate ?? '', (v) => {
    inv.eurRate = Number(v.replace(',', '.')) || undefined;
    const e = totalEur(inv);
    eurInput.value = e === undefined ? '' : String(e);
    refresh();
  }, { type: 'number', step: 'any' });
  const eurInput = input(totalEur(inv) ?? '', (v) => {
    const e = Number(v.replace(',', '.'));
    const t = totals(inv).total;
    inv.eurRate = e > 0 && t > 0 ? Math.round((t / e) * 1e6) / 1e6 : undefined;
    rateInput.value = inv.eurRate ? String(inv.eurRate) : '';
    refresh();
  }, { type: 'number', step: 'any' });
  const eurBox = h(
    'div',
    { class: 'grid2' },
    field('Total in EUR', eurInput, 'Printed as "X ' + inv.currency + ' (X EUR)" and used for your income figures'),
    field(`or rate: 1 EUR = ? ${inv.currency}`, rateInput),
  );

  const itemsBox = h('div', { class: 'items' });
  const renderItems = () => {
    itemsBox.replaceChildren(
      h('div', { class: 'item head' }, h('span', {}, 'Description'), h('span', {}, 'Qty'), h('span', {}, `Price (${inv.currency})`), h('span', {})),
      ...inv.items.map((it, idx) =>
        h(
          'div',
          { class: 'item' },
          input(it.description, (v) => ((it.description = v), refresh()), { placeholder: 'e.g. Color grading incl. equipment – Project' }),
          input(it.quantity, (v) => ((it.quantity = Number(v.replace(',', '.')) || 0), refresh()), { type: 'number', step: 'any', min: '0' }),
          input(it.unitPrice || '', (v) => ((it.unitPrice = Number(v.replace(',', '.')) || 0), refresh()), { type: 'number', step: 'any', inputmode: 'decimal' }),
          h('button', { class: 'icon', title: 'Remove line', onClick: () => { inv.items.splice(idx, 1); renderItems(); refresh(); } }, '×'),
        ),
      ),
      h('button', { onClick: () => { inv.items.push({ description: '', quantity: 1, unitPrice: 0 }); renderItems(); refresh(); } }, '+ Add line'),
    );
  };

  const rerender = () => {
    drafts.set(inv.id, inv);
    render();
  };

  const form = h(
    'div',
    { class: 'form' },
    h(
      'div',
      { class: 'grid3' },
      field('Invoice number', numberInput, 'Filled in automatically'),
      field(
        'Issue date',
        input(inv.issueDate, (v) => {
          const yearChanged = v.slice(0, 4) !== String(inv.year);
          inv.issueDate = v;
          if (yearChanged && inv.status === 'draft') renumber();
          const days = clients.find((c) => c.id === inv.clientId)?.paymentDays ?? profile.defaultPaymentDays;
          inv.dueDate = addDays(v, days);
          dueInput.value = inv.dueDate;
          refresh();
        }, { type: 'date' }),
      ),
      field(
        'Due date',
        h(
          'div',
          { class: 'stack' },
          dueInput,
          h(
            'div',
            { class: 'row quick' },
            ...[8, 16].map((d) =>
              h('button', { type: 'button', onClick: () => { inv.dueDate = addDays(inv.issueDate, d); dueInput.value = inv.dueDate; refresh(); } }, `+${d} days`),
            ),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'grid2' },
      field(
        'Client',
        h(
          'div',
          { class: 'row' },
          select(inv.clientId, [['', '— choose —'], ...clients.map((c) => [c.id, c.name] as [string, string])], (v) => applyClient(clients.find((c) => c.id === v))),
          h('button', { onClick: () => go({ name: 'clients', id: 'new' }) }, 'New client'),
        ),
      ),
      field('Service period', periodInput, 'e.g. November 2026 or 03.–05.11.2026'),
    ),
    inv.clientId
      ? null
      : h('p', { class: 'muted' }, 'Pick a saved client, or add one under Clients so you never retype the address.'),
    h('h3', {}, 'Lines'),
    itemsBox,
    h(
      'div',
      { class: 'grid3' },
      field('Tax', select(inv.taxMode, TAX_MODES, (v) => ((inv.taxMode = v), rerender()))),
      field('Currency', input(inv.currency, (v) => ((inv.currency = v.toUpperCase().trim()), refresh()), { maxlength: 3, onChange: () => { if (inv.currency !== 'EUR') inv.qr = false; rerender(); } })),
      inv.taxMode === 'vat'
        ? field('VAT rate %', input(inv.vatRate, (v) => set('vatRate', Number(v) || 0), { type: 'number' }))
        : h('div', {}),
    ),
    inv.currency !== 'EUR' ? eurBox : null,
    checkbox(inv.qr, (v) => set('qr', v), 'Print payment QR code (EUR only)'),
    field('Extra note on the invoice (optional)', textarea(inv.note ?? '', (v) => set('note', v), { rows: 2 })),
    totalsBox,
    h('h3', {}, 'Checks'),
    checksBox,
  );

  const lockNotice = h(
    'div',
    { class: 'callout warn' },
    `This invoice was ${inv.status === 'draft' ? 'saved' : 'issued'} as ${inv.number}. Issued invoices should not be changed; send a correction or cancellation invoice instead. `,
    h('button', { onClick: () => { locked = false; lockNotice.remove(); form.classList.remove('locked'); form.querySelectorAll('input,select,textarea,button').forEach((e) => ((e as HTMLInputElement).disabled = false)); } }, 'Edit anyway'),
  );

  const save = async (status?: Invoice['status']) => {
    if (status) inv.status = status;
    if (status === 'issued' && !inv.issuedAt) inv.issuedAt = new Date().toISOString();
    await store.saveInvoice(inv);
    drafts.delete(inv.id);
    await reload();
    await persistBackup();
  };

  const actions = h(
    'div',
    { class: 'row actions-bar' },
    h('button', { onClick: () => go({ name: 'invoices' }) }, '← Back'),
    h('span', { class: 'grow' }),
    inv.status === 'draft' || !stored
      ? h('button', { onClick: async () => { await save('draft'); toast('Draft saved'); go({ name: 'invoices' }); } }, 'Save draft')
      : h('button', { onClick: async () => { await save(); toast('Saved'); go({ name: 'invoices' }); } }, 'Save changes'),
    stored && inv.status === 'draft'
      ? h('button', { class: 'danger', onClick: async () => { if (confirm(`Delete draft ${inv.number}?`)) { await store.deleteInvoice(inv.id); drafts.delete(inv.id); await reload(); go({ name: 'invoices' }); } } }, 'Delete draft')
      : null,
    h(
      'button',
      {
        class: 'primary',
        onClick: async () => {
          const errors = checkInvoice(inv, profile, invoices).filter((c) => c.level === 'error');
          if (errors.length && !confirm(`There ${errors.length === 1 ? 'is 1 problem' : `are ${errors.length} problems`}:\n\n${errors.map((e) => '• ' + e.message).join('\n')}\n\nExport anyway?`)) return;
          if (inv.status === 'draft') await save('issued');
          else await save();
          await exportPdf(inv, true);
          go({ name: 'invoices' });
        },
      },
      inv.status === 'draft' ? 'Issue & save PDF' : 'Save PDF',
    ),
  );

  renderItems();
  refresh();
  if (locked) {
    form.classList.add('locked');
    form.querySelectorAll('input,select,textarea,button').forEach((e) => ((e as HTMLInputElement).disabled = true));
  }
  return h(
    'section',
    {},
    h('h1', {}, inv.status === 'draft' && !stored ? 'New invoice' : `Invoice ${inv.number}`, ' ', statusBadge(inv)),
    locked ? lockNotice : null,
    inv.status !== 'draft'
      ? h('div', { class: 'row paid-row' }, h('span', { class: 'field-label' }, 'Paid on'), input(inv.paidAt ?? '', async (v) => {
          inv.paidAt = v || undefined;
          if (v && inv.status === 'issued') inv.status = 'paid';
          if (!v && inv.status === 'paid') inv.status = 'issued';
          if (stored) { await store.saveInvoice(inv); await reload(); await persistBackup(); }
        }, { type: 'date', class: 'short' }), h('small', { class: 'muted' }, 'Counts as income on this date in Income & expenses'))
      : null,
    h('div', { class: 'editor' }, h('div', {}, form, actions), h('div', { class: 'preview-wrap' }, preview)),
  );
}

async function exportPdf(inv: Invoice, announce: boolean) {
  try {
    const bytes = await renderInvoicePdf(inv, profile);
    const name = fileNameFor(profile.fileNameFormat, inv);
    let saved = false;
    try {
      saved = await store.savePdfToFolder(name, bytes, inv.year);
    } catch (e: any) {
      toast('Could not write to the data folder: ' + e.message, 'error');
    }
    if (!saved) store.download(name, new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    if (announce || saved) toast(saved ? `Saved ${name} to your data folder (${inv.year})` : `Downloaded ${name}`);
  } catch (e: any) {
    toast('PDF export failed: ' + e.message, 'error');
  }
}

async function persistBackup() {
  store.scheduleSave(); // every store write already schedules this; kept for clarity
}

// ---------------- Save file ----------------

/**
 * Connects a save folder. If the folder already holds autinvoicer-data.json:
 * - this browser has no data yet -> load the file;
 * - both have data -> keep this browser's data (the working copy) and park the old file in backups/.
 */
async function connectSaveFolder() {
  try {
    await store.chooseFolder();
  } catch {
    return; // cancelled
  }
  const existing = await store.readDataFile();
  const localEmpty = invoices.length === 0 && clients.length === 0 && entries.length === 0;
  if (existing && localEmpty) {
    const r = await store.importBackup(existing, { replaceProfile: true });
    await reload();
    toast(`Loaded ${r.invoices} invoices, ${r.clients} clients and ${r.entries} entries from the save file`);
  } else if (existing) {
    await store.saveFileToFolder(['backups'], `autinvoicer-data-replaced-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON.stringify(existing));
  }
  await store.saveNow();
  render();
}

// ---------------- Theme ----------------

type Theme = 'auto' | 'light' | 'dark';
const readTheme = (): Theme => {
  try {
    return (localStorage.getItem('autinvoicer-theme') as Theme) || 'auto';
  } catch {
    return 'auto';
  }
};
const applyTheme = (t: Theme) => {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  themeToggle.textContent = { auto: 'Theme: Auto', light: 'Theme: Light', dark: 'Theme: Dark' }[t];
  themeToggle.title = 'Theme: click to switch between automatic, light and dark';
};
const themeToggle = h('button', {
  class: 'theme-toggle',
  onClick: () => {
    const next: Theme = { auto: 'light', light: 'dark', dark: 'auto' }[readTheme()] as Theme;
    try {
      localStorage.setItem('autinvoicer-theme', next);
    } catch {
      /* private mode: theme just won't be remembered */
    }
    applyTheme(next);
  },
});
applyTheme(readTheme());

const saveIndicator = h('button', { class: 'save-ind' });
store.onSaveStatus((s) => {
  const t = s.lastSaved ? s.lastSaved.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) : '';
  const map: Record<string, [string, string, string]> = {
    ok: ['ok', `✓ Saved${t ? ' ' + t : ''}`, `Saved to ${s.folder}\\${store.DATA_FILE} (plus a daily copy in ${s.folder}\\backups). Click to save now.`],
    saving: ['ok', 'Saving…', ''],
    none: ['warn', '! Not saved to a file', 'Your data is only inside this browser. Click to choose a save folder.'],
    'needs-permission': ['warn', '! Click to keep saving', `Allow access to ${s.folder} again so changes keep saving there.`],
    error: ['err', '! Save failed', s.error ?? ''],
    unsupported: ['warn', 'Browser only', 'This browser cannot save to a folder: use Edge or Chrome, or download backups in Settings.'],
  };
  const [cls, label, title] = map[s.state];
  saveIndicator.className = `save-ind ${cls}`;
  saveIndicator.textContent = label;
  saveIndicator.title = title;
});
saveIndicator.addEventListener('click', async () => {
  const s = store.saveStatus();
  if (s.state === 'needs-permission') {
    if (await store.reconnectFolder()) toast('Saving to your folder again');
  } else if (s.state === 'none' || s.state === 'error') await connectSaveFolder();
  else if (s.state === 'ok') {
    if (await store.saveNow()) toast(`Saved to ${s.folder}\\${store.DATA_FILE}`);
  } else go({ name: 'settings' });
});

// ---------------- Clients ----------------

function blankClient(): Client {
  return { id: uid(), name: '', addressLines: ['', ''], uid: '', currency: 'EUR', taxMode: profile.defaultTaxMode, paymentDays: profile.defaultPaymentDays, defaultService: '' };
}

function clientsView(selected?: string): HTMLElement {
  const editing = selected === 'new' ? blankClient() : clients.find((c) => c.id === selected);
  const count = (c: Client) => invoices.filter((i) => i.clientId === c.id).length;
  return h(
    'section',
    {},
    h('div', { class: 'row between' }, h('h1', {}, 'Clients'), h('button', { onClick: () => go({ name: 'clients', id: 'new' }) }, '+ Add client')),
    h(
      'div',
      { class: 'split' },
      h(
        'ul',
        { class: 'client-list' },
        clients.length === 0 ? h('li', { class: 'muted' }, 'No clients yet.') : null,
        clients.map((c) =>
          h(
            'li',
            { class: c.id === selected ? 'active' : '', onClick: () => go({ name: 'clients', id: c.id }) },
            h('b', {}, c.name),
            h('small', {}, `${c.addressLines.filter(Boolean).join(', ')} · ${count(c)} invoice${count(c) === 1 ? '' : 's'}`),
          ),
        ),
      ),
      editing ? clientForm(editing, selected === 'new') : h('p', { class: 'muted' }, 'Pick a client to edit, or add a new one.'),
    ),
  );
}

function clientForm(c: Client, isNew: boolean): HTMLElement {
  const lines = () =>
    c.addressLines.map((l, i) => input(l, (v) => (c.addressLines[i] = v), { placeholder: i === 0 ? 'Street and number' : i === 1 ? 'Postcode City, Country' : 'More' }));
  const addr = h('div', { class: 'stack' }, lines());
  return h(
    'div',
    { class: 'form card' },
    h('h2', {}, isNew ? 'New client' : c.name),
    field('Name / company', input(c.name, (v) => (c.name = v))),
    field('Address', h('div', {}, addr, h('button', { onClick: () => { c.addressLines.push(''); addr.replaceChildren(...lines()); } }, '+ Line'))),
    h(
      'div',
      { class: 'grid2' },
      field('UID / VAT number', input(c.uid, (v) => (c.uid = v.trim())), 'Needed for reverse charge and invoices over 10,000 €'),
      field('Email (optional)', input(c.email ?? '', (v) => (c.email = v))),
    ),
    h(
      'div',
      { class: 'grid3' },
      field('Tax', select(c.taxMode, TAX_MODES, (v) => (c.taxMode = v))),
      field('Currency', input(c.currency, (v) => (c.currency = v.toUpperCase().trim()), { maxlength: 3 })),
      field('Payment term (days)', input(c.paymentDays, (v) => (c.paymentDays = Number(v) || 0), { type: 'number' })),
    ),
    field('Default service line', input(c.defaultService, (v) => (c.defaultService = v)), 'Pre-filled on new invoices for this client'),
    field('Notes (not printed)', textarea(c.notes ?? '', (v) => (c.notes = v), { rows: 2 })),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          class: 'primary',
          onClick: async () => {
            if (!c.name.trim()) return toast('Add a name first', 'error');
            c.addressLines = c.addressLines.filter((l, i) => l.trim() || i < 2);
            await store.saveClient(c);
            await reload();
            await persistBackup();
            toast('Client saved');
            go({ name: 'clients', id: c.id });
          },
        },
        'Save client',
      ),
      !isNew
        ? h('button', { onClick: () => { const inv = blankInvoice(c); drafts.set(inv.id, inv); go({ name: 'invoice', id: inv.id }); } }, 'New invoice for this client')
        : null,
      !isNew
        ? h('button', { class: 'danger', onClick: async () => { if (confirm(`Delete ${c.name}? Existing invoices keep their copy of the address.`)) { await store.deleteClient(c.id); await reload(); go({ name: 'clients' }); } } }, 'Delete')
        : null,
    ),
  );
}

// ---------------- Settings ----------------

function settingsView(): HTMLElement {
  const p: Profile = JSON.parse(JSON.stringify(profile));
  const L = p.labels;
  const folderInfo = h('span', { class: 'muted' }, 'Checking…');
  store.folderName().then((n) => (folderInfo.textContent = n ? `Save folder: ${n}` : 'No save folder yet: data is only in this browser.'));

  const addrBox = h('div', { class: 'stack' });
  const renderAddr = () => addrBox.replaceChildren(...p.addressLines.map((l, i) => input(l, (v) => (p.addressLines[i] = v), { placeholder: i === 0 ? 'Street and number' : 'Postcode City, Country' })));
  renderAddr();
  const contactsBox = h('div', { class: 'stack' });
  const renderContacts = () =>
    contactsBox.replaceChildren(
      ...p.contacts.map((c, i) =>
        h('div', { class: 'row' }, input(c.label, (v) => (c.label = v), { placeholder: 'Label', class: 'short' }), input(c.value, (v) => (c.value = v), { placeholder: 'Value' }), h('button', { class: 'icon', onClick: () => { p.contacts.splice(i, 1); renderContacts(); } }, '×')),
      ),
      h('button', { onClick: () => { p.contacts.push({ label: '', value: '' }); renderContacts(); } }, '+ Contact line'),
    );
  renderContacts();

  const logoPreview = h('div', { class: 'logo-preview' });
  const renderLogo = () => logoPreview.replaceChildren(p.logoDataUrl ? h('img', { src: p.logoDataUrl, alt: 'Logo' }) : h('span', { class: 'muted' }, 'No logo'));
  renderLogo();
  const fontInfo = h('span', { class: 'muted' });
  const renderFont = () => (fontInfo.textContent = p.fontRegular ? `Using: ${p.fontName ?? 'custom font'}` : 'Using the built-in font (Nunito Sans).');
  renderFont();

  const labelsBox = h('div', { class: 'grid2' });
  const renderLabels = () =>
    labelsBox.replaceChildren(
      ...(Object.keys(LABELS_EN) as (keyof typeof LABELS_EN)[]).map((k) => field(k, input(L[k], (v) => (L[k] = v)))),
    );
  renderLabels();

  const ibanHint = h('small', { class: 'hint' });
  const checkIban = () => (ibanHint.textContent = !p.iban ? '' : isValidIban(p.iban) ? 'IBAN checksum OK' : 'IBAN checksum does not match: check for typos');
  checkIban();

  const fontPicker = async (italic: boolean) => {
    const inp = h('input', { type: 'file', accept: '.ttf,.otf' });
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const url = await readFileAsDataUrl(f);
      if (italic) p.fontItalic = url;
      else {
        p.fontRegular = url;
        p.fontName = f.name;
      }
      renderFont();
    };
    inp.click();
  };

  const useInstalledFont = async () => {
    const q = (window as any).queryLocalFonts;
    if (!q) return toast('Your browser cannot list installed fonts. Use Edge or Chrome, or upload a .ttf/.otf file.', 'error');
    const name = prompt('Installed font family name (for example "Avenir Next LT Pro" or "Aptos"):', p.fontName ?? '');
    if (!name) return;
    const fonts: any[] = await q();
    const fam = fonts.filter((f) => f.family.toLowerCase() === name.toLowerCase());
    if (!fam.length) return toast(`Font "${name}" was not found on this computer.`, 'error');
    const reg = fam.find((f) => /^(regular|normal|roman|book)$/i.test(f.style)) ?? fam.find((f) => !/italic|bold|light|thin|black|heavy|medium|demi/i.test(f.style)) ?? fam[0];
    const ita = fam.find((f) => /^italic$/i.test(f.style)) ?? fam.find((f) => /italic/i.test(f.style) && !/bold|light|thin|black|heavy|medium|demi/i.test(f.style));
    p.fontRegular = await blobToDataUrl(await reg.blob());
    p.fontItalic = ita ? await blobToDataUrl(await ita.blob()) : undefined;
    p.fontName = `${reg.family} ${reg.style}`;
    renderFont();
    toast(`Font loaded: ${p.fontName}${ita ? ' + italic' : ''}`);
  };

  return h(
    'section',
    { class: 'settings' },
    h('div', { class: 'row' }, h('h1', {}, 'Settings'), h('span', { class: 'grow' }), h('button', { onClick: () => openWizard({ profile, rerun: true, onDone: async () => { await reload(); render(); } }) }, 'Run setup again')),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Your business'),
      field('Name', input(p.name, (v) => (p.name = v))),
      field('Address', h('div', {}, addrBox, h('button', { onClick: () => { p.addressLines.push(''); renderAddr(); } }, '+ Line'))),
      h(
        'div',
        { class: 'grid3' },
        field('IBAN', h('div', {}, input(p.iban, (v) => ((p.iban = v), checkIban())), ibanHint)),
        field('Account holder name for the QR code (optional)', input(p.accountHolder ?? '', (v) => (p.accountHolder = v), { placeholder: p.name }), 'The name your bank has on the account, in the payment QR code. Use the order your bank uses, e.g. given names first. Accents are removed automatically. Empty: your name from above.'),
        field('BIC (optional)', input(p.bic, (v) => (p.bic = v.trim()))),
        field('UID (ATU…)', input(p.uid, (v) => (p.uid = v.trim()))),
      ),
      checkbox(p.showUidInFooter, (v) => (p.showUidInFooter = v), 'Show UID in the footer'),
      field('Contact lines (right side of the footer)', contactsBox),
    ),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Invoices'),
      h(
        'div',
        { class: 'grid3' },
        field('Default tax mode', select(p.defaultTaxMode, TAX_MODES, (v) => (p.defaultTaxMode = v))),
        field('VAT rate %', input(p.vatRate, (v) => (p.vatRate = Number(v) || 0), { type: 'number' })),
        field('Default payment term (days)', input(p.defaultPaymentDays, (v) => (p.defaultPaymentDays = Number(v) || 0), { type: 'number' })),
      ),
      h(
        'div',
        { class: 'grid3' },
        field('Number format', input(p.numberFormat, (v) => (p.numberFormat = v)), '{YYYY} = year, {NNN} = 001, {NNNN} = 0001'),
        field('PDF file name', input(p.fileNameFormat, (v) => (p.fileNameFormat = v)), 'Same tokens, .pdf is added'),
        field('Page size', select(p.pageSize, [['A4', 'A4'], ['Letter', 'US Letter']], (v) => (p.pageSize = v))),
      ),
      checkbox(p.qrEnabled, (v) => (p.qrEnabled = v), 'Payment QR code on new EUR invoices'),
    ),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Look'),
      h(
        'div',
        { class: 'row' },
        logoPreview,
        h(
          'div',
          { class: 'stack' },
          h('button', { onClick: () => { const i = h('input', { type: 'file', accept: 'image/png,image/jpeg' }); i.onchange = async () => { const f = i.files?.[0]; if (f) { p.logoDataUrl = await readFileAsDataUrl(f); renderLogo(); } }; i.click(); } }, 'Upload logo (PNG/JPG)'),
          h('button', { onClick: () => { p.logoDataUrl = undefined; renderLogo(); } }, 'Remove logo'),
        ),
      ),
      field('Font', h('div', { class: 'stack' }, fontInfo, h('div', { class: 'row' }, h('button', { onClick: useInstalledFont }, 'Use an installed font'), h('button', { onClick: () => fontPicker(false) }, 'Upload regular .ttf/.otf'), h('button', { onClick: () => fontPicker(true) }, 'Upload italic'), h('button', { onClick: () => { p.fontRegular = p.fontItalic = p.fontName = undefined; renderFont(); } }, 'Built-in font'))), 'Fonts stay on your computer. Only use fonts you are licensed to embed in PDFs.'),
      field('Accent colour (QR label)', input(p.accentColor, (v) => (p.accentColor = v), { type: 'color' })),
      h('div', { class: 'row' }, h('b', {}, 'Labels'), h('button', { onClick: () => { Object.assign(L, LABELS_EN); renderLabels(); } }, 'English'), h('button', { onClick: () => { Object.assign(L, LABELS_DE); renderLabels(); } }, 'Deutsch')),
      labelsBox,
    ),
    h(
      'div',
      { class: 'row sticky-save' },
      h('button', { class: 'primary', onClick: async () => { await store.saveProfile(p); await reload(); await persistBackup(); toast('Settings saved'); render(); } }, 'Save settings'),
    ),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Support my cats 🐈🐈'),
      h('p', {}, 'autinvoicer is free. If you want to support me and my projects, help me fund tasty anti-allergenic food for my two cats, ', h('b', {}, 'Carla-Mittersteig von Starhemberg'), ' and ', h('b', {}, 'Rosa-Luxemburg von Starhemberg'), '. <3 Thank you!'),
      h(
        'div',
        { class: 'row' },
        h('a', { class: 'button primary', href: 'https://ko-fi.com/ripscorpy', target: '_blank', rel: 'noopener' }, 'Ko-fi'),
        h('a', { class: 'button', href: 'https://github.com/sponsors/GustafMos', target: '_blank', rel: 'noopener' }, 'GitHub Sponsors'),
      ),
    ),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Use with AI agents'),
      h('p', {}, 'Let Claude or another agent create invoice drafts, add expenses from a folder of bills (with the receipts) and answer questions about your numbers. It works on your save folder, on your computer. Drafts still need your OK: you issue them here.'),
      h(
        'div',
        { class: 'row' },
        h('a', { class: 'button primary', href: 'https://gustafmos.github.io/autinvoicer/autinvoicer.mcpb', download: '' }, 'Download for Claude Desktop (.mcpb)'),
        h('a', { class: 'button', href: 'https://github.com/GustafMos/autinvoicer#use-it-with-ai-agents-mcp', target: '_blank', rel: 'noopener' }, 'Other agents: setup'),
      ),
      h('small', { class: 'hint' }, 'Open the downloaded file, then choose the same save folder as above. Changes made by an agent show up here within a few seconds.'),
    ),
    h(
      'div',
      { class: 'card form' },
      h('h2', {}, 'Save file'),
      h('p', {}, 'Pick a save folder, ideally the folder next to autinvoicer.html. Every change is then saved automatically to these files in it:'),
      h(
        'ul',
        { class: 'files' },
        h('li', {}, h('code', {}, store.DATA_FILE), ' – everything: settings, clients, invoices, expenses and receipt photos'),
        h('li', {}, h('code', {}, 'backups\\autinvoicer-data-YYYY-MM-DD.json'), ' – one copy per day, to go back if something goes wrong'),
        h('li', {}, h('code', {}, '2026\\…pdf'), ' – your exported invoice PDFs, by year'),
        h('li', {}, h('code', {}, 'receipts\\2026\\…'), ' and ', h('code', {}, 'reports\\'), ' – receipt files and year-end summaries'),
      ),
      h('p', { class: 'muted' }, 'To move to another computer or browser: copy the folder, open autinvoicer.html there and choose the same folder. The app loads the save file if it has no data yet. After restarting the browser you may need to click the save button in the top bar once to allow access again.'),
      h(
        'div',
        { class: 'row' },
        folderInfo,
        store.folderSupported()
          ? h('button', { class: 'primary', onClick: () => connectSaveFolder() }, 'Choose save folder')
          : h('span', { class: 'muted' }, '(This browser cannot save to a folder: use Edge or Chrome.)'),
        h('button', { onClick: async () => { if (await store.saveNow()) toast('Saved'); else toast('No save folder connected yet', 'error'); } }, 'Save now'),
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { onClick: async () => store.download(`autinvoicer-backup-${todayIso()}.json`, new Blob([JSON.stringify(await store.exportBackup(), null, 2)], { type: 'application/json' })) }, 'Download backup'),
        h(
          'button',
          {
            onClick: () => {
              const i = h('input', { type: 'file', accept: '.json,application/json' });
              i.onchange = async () => {
                const f = i.files?.[0];
                if (!f) return;
                try {
                  const data = JSON.parse(await f.text());
                  const replace = !profile.name || confirm('Also replace your business details and look with the ones in this file?');
                  const r = await store.importBackup(data, { replaceProfile: replace });
                  await reload();
                  await persistBackup();
                  toast(`Imported ${r.clients} clients, ${r.invoices} invoices${r.entries ? `, ${r.entries} bills/income` : ''}`);
                  go({ name: 'invoices' });
                } catch (e: any) {
                  toast('Import failed: ' + e.message, 'error');
                }
              };
              i.click();
            },
          },
          'Import backup or starter file',
        ),
      ),
    ),
  );
}

// ---------------- Boot ----------------

async function boot() {
  await reload();
  await store.initSaveFolder();
  // New browser, existing save folder: load the save file.
  if (store.saveStatus().state === 'ok' && invoices.length === 0 && clients.length === 0) {
    const data = await store.readDataFile();
    if (data) {
      await store.importBackup(data, { replaceProfile: true });
      await reload();
    }
  }
  const accepted = await store.kvGet<boolean>('disclaimerAccepted');
  const fresh = !profile.name.trim() && invoices.length === 0 && clients.length === 0;
  if (fresh) {
    openWizard({ profile, onDone: async () => { await reload(); render(); } });
  } else if (!accepted) {
    const dlg = h(
      'div',
      { class: 'modal' },
      h(
        'div',
        { class: 'modal-box' },
        h('h2', {}, 'Before you start'),
        h('p', {}, DISCLAIMER),
        h('p', {}, 'Your data stays in this browser and, if you choose, in a folder on your computer. Nothing is uploaded, also when you use the website version: there is no server behind it.'),
        h('button', { class: 'primary', onClick: async () => { await store.kvSet('disclaimerAccepted', true); dlg.remove(); } }, 'I understand'),
      ),
    );
    document.body.appendChild(dlg);
  }
  render();
  // Pick up invoices drafts and expenses an AI agent added to the save folder.
  const checkExternal = async () => {
    if (document.visibilityState !== 'visible') return;
    if (await store.mergeExternalChanges()) {
      await reload();
      const busy = view.name === 'invoice' || view.name === 'settings' || (view.name === 'clients' && view.id) || isEditingEntry();
      if (!busy) render();
      toast('Loaded new changes from the save folder');
    }
  };
  window.addEventListener('focus', () => void checkExternal());
  setInterval(() => void checkExternal(), 5000);
  void checkExternal();
}

boot().catch((e) => {
  app.textContent = 'Could not start: ' + e.message;
});
