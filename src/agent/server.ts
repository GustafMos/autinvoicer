// autinvoicer MCP server: lets AI agents (Claude Desktop, Claude Code, ...) read your clients,
// invoices and expenses, create invoice drafts and add expenses with receipts, straight in your
// save folder. Usage: node autinvoicer-mcp.mjs "C:\path\to\save folder"  (or AUTINVOICER_FOLDER=...)

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { todayIso } from '../model';
import type { Receipt } from '../ledger';
import { SaveFile, TAX_MODES, addClient, addEntry, createDraft, emptySaveFile, entrySummary, invoiceSummary, markPaid, overview, summary } from './core';

const VERSION = '0.5.0';
const folder = path.resolve(process.argv[2] || process.env.AUTINVOICER_FOLDER || process.cwd());
const DATA = path.join(folder, 'autinvoicer-data.json');
const LOCK = path.join(folder, '.autinvoicer-agent.lock');
const MAX_RECEIPT = 15 * 1024 * 1024;

async function load(): Promise<SaveFile> {
  if (!existsSync(DATA)) return emptySaveFile();
  const d = JSON.parse(await fs.readFile(DATA, 'utf8'));
  if (d.app !== 'autinvoicer') throw new Error(`${DATA} is not an autinvoicer save file.`);
  d.entries ??= [];
  return d;
}

/** Read, change, write back atomically. Keeps one untouched copy per day in backups/agent/. */
async function update<T>(fn: (d: SaveFile) => T | Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      await fs.mkdir(LOCK);
      break;
    } catch {
      const st = await fs.stat(LOCK).catch(() => undefined);
      if (st && Date.now() - st.mtimeMs > 30_000) await fs.rm(LOCK, { recursive: true, force: true });
      if (i > 50) throw new Error('The save folder is busy. Try again.');
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    const d = await load();
    if (existsSync(DATA)) {
      const dir = path.join(folder, 'backups', 'agent');
      await fs.mkdir(dir, { recursive: true });
      const snap = path.join(dir, `before-agent-${todayIso()}.json`);
      if (!existsSync(snap)) await fs.copyFile(DATA, snap);
    }
    const out = await fn(d);
    d.exportedAt = new Date().toISOString();
    const tmp = DATA + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(d, null, 1));
    await fs.rename(tmp, DATA);
    return out;
  } finally {
    await fs.rm(LOCK, { recursive: true, force: true });
  }
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic', '.pdf': 'application/pdf' };

async function readReceipt(p: string, date: string, label: string): Promise<Receipt> {
  const abs = path.resolve(folder, p);
  const ext = path.extname(abs).toLowerCase();
  const type = MIME[ext];
  if (!type) throw new Error(`Receipt ${p}: only JPG, PNG, WEBP, GIF, HEIC or PDF.`);
  const buf = await fs.readFile(abs);
  if (buf.length > MAX_RECEIPT) throw new Error(`Receipt ${p} is over 15 MB.`);
  // Also keep the original file next to the others: receipts/2026/2026-05-03_MediaMarkt.jpg
  const safe = `${date}_${label.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40)}`;
  const dir = path.join(folder, 'receipts', date.slice(0, 4));
  await fs.mkdir(dir, { recursive: true });
  let name = safe + ext;
  for (let n = 2; existsSync(path.join(dir, name)) && path.resolve(dir, name) !== abs; n++) name = `${safe}-${n}${ext}`;
  if (path.resolve(dir, name) !== abs) await fs.copyFile(abs, path.join(dir, name));
  return { name, type, dataUrl: `data:${type};base64,${buf.toString('base64')}` };
}

const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }] });
const safely =
  <A,>(fn: (a: A) => Promise<unknown>) =>
  async (a: A) => {
    try {
      return json(await fn(a));
    } catch (e: any) {
      return { content: [{ type: 'text' as const, text: `Error: ${e?.message ?? e}` }], isError: true };
    }
  };

const server = new McpServer(
  { name: 'autinvoicer', version: VERSION },
  {
    instructions:
      'autinvoicer: invoices and bookkeeping for an Austrian freelancer, stored in a local save folder. Start with get_overview. ' +
      'Invoices can only be created as drafts; the user issues them in the app. Amounts are gross EUR unless a currency is given. ' +
      'Before adding expenses from a folder of bills, list_entries for that year to avoid duplicates. Not tax advice.',
  },
);

const ro = { readOnlyHint: true };

server.registerTool('get_overview', { description: 'Business name, tax mode, next invoice number, counts, and the list of expense/income categories (ids for add_entry).', inputSchema: {}, annotations: ro }, safely(async () => ({ folder, ...overview(await load()) })));

server.registerTool('list_clients', { description: 'All saved clients with id, address, UID, currency, tax mode and payment days.', inputSchema: {}, annotations: ro }, safely(async () => (await load()).clients));

server.registerTool(
  'add_client',
  {
    description: 'Save a new client.',
    inputSchema: {
      name: z.string(),
      address_lines: z.array(z.string()).describe('e.g. ["Street 1/2", "1010 Wien, AT"]'),
      uid: z.string().optional().describe('VAT id, needed for EU business clients'),
      currency: z.string().optional().describe('ISO code, default EUR'),
      tax_mode: z.enum(TAX_MODES as [string, ...string[]]).optional(),
      payment_days: z.number().int().optional(),
      default_service: z.string().optional(),
      email: z.string().optional(),
      notes: z.string().optional(),
    },
  },
  safely(async (a: any) => update((d) => addClient(d, a))),
);

server.registerTool(
  'list_invoices',
  { description: 'Invoices, newest first. Filter by year and/or status (draft, issued, paid).', inputSchema: { year: z.number().int().optional(), status: z.enum(['draft', 'issued', 'paid']).optional() }, annotations: ro },
  safely(async ({ year, status }: { year?: number; status?: string }) =>
    (await load()).invoices
      .filter((i) => (!year || i.year === year) && (!status || (status === 'issued' ? i.status === 'issued' || i.status === 'imported' : i.status === status)))
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.seq - a.seq)
      .map(invoiceSummary),
  ),
);

server.registerTool(
  'create_invoice_draft',
  {
    description: 'Create an invoice DRAFT for a saved client. The user reviews and issues it in the app (final number, PDF). Returns the draft and any problems found.',
    inputSchema: {
      client: z.string().describe('Client name or id'),
      items: z.array(z.object({ description: z.string(), quantity: z.number().optional(), unit_price: z.number().describe('Net price per unit in the invoice currency') })).min(1),
      issue_date: z.string().optional().describe('YYYY-MM-DD, default today'),
      service_period: z.string().optional().describe('e.g. "October 2026", default the issue month'),
      due_days: z.number().int().optional().describe("Default: the client's payment days"),
      currency: z.string().optional().describe("Default: the client's currency"),
      eur_rate: z.number().optional().describe('For non-EUR invoices: units of currency per 1 EUR'),
      note: z.string().optional(),
    },
  },
  safely(async (a: any) => update((d) => createDraft(d, a))),
);

server.registerTool(
  'mark_invoice_paid',
  { description: 'Mark an issued invoice as paid (counts as income on that date).', inputSchema: { number: z.string().describe('Invoice number, e.g. 2026-021'), paid_on: z.string().optional().describe('YYYY-MM-DD, default today') } },
  safely(async ({ number, paid_on }: { number: string; paid_on?: string }) => update((d) => markPaid(d, number, paid_on))),
);

server.registerTool(
  'list_entries',
  { description: 'Expenses and other income for a year (without receipt contents).', inputSchema: { year: z.number().int(), kind: z.enum(['expense', 'income']).optional() }, annotations: ro },
  safely(async ({ year, kind }: { year: number; kind?: string }) =>
    ((await load()).entries ?? []).filter((e) => e.date.startsWith(String(year)) && (!kind || e.kind === kind)).sort((a, b) => a.date.localeCompare(b.date)).map(entrySummary),
  ),
);

server.registerTool(
  'add_entry',
  {
    description: 'Add an expense (bill) or other income, optionally with receipt files (photo or PDF). Use get_overview for category ids.',
    inputSchema: {
      kind: z.enum(['expense', 'income']),
      date: z.string().describe('YYYY-MM-DD the money was paid / received'),
      amount: z.number().describe('Gross amount in EUR as paid'),
      description: z.string().describe('What it was'),
      party: z.string().optional().describe('Shop / vendor, or who paid'),
      category: z.string().optional().describe('Category id from get_overview'),
      business_share: z.number().optional().describe('Percent used for the business, default 100'),
      vat: z.number().optional().describe('VAT contained in the amount, if shown on the bill'),
      useful_life_years: z.number().optional().describe('Only for category "asset" (over 1,000 €)'),
      repeat: z.enum(['monthly', 'quarterly', 'yearly']).optional(),
      note: z.string().optional(),
      receipt_paths: z.array(z.string()).optional().describe('Receipt files, absolute or relative to the save folder'),
    },
  },
  safely(async (a: any) => {
    const receipts: Receipt[] = [];
    for (const p of a.receipt_paths ?? []) receipts.push(await readReceipt(p, a.date, a.party || a.description));
    return update((d) => entrySummary(addEntry(d, a, receipts)));
  }),
);

server.registerTool('year_summary', { description: 'Einnahmen-Ausgaben summary for a year with E1a Kennzahlen, profit and things to check.', inputSchema: { year: z.number().int() }, annotations: ro }, safely(async ({ year }: { year: number }) => summary(await load(), year)));

await server.connect(new StdioServerTransport());
console.error(`autinvoicer MCP ${VERSION}: save folder ${folder}${existsSync(DATA) ? '' : ' (no autinvoicer-data.json yet)'}`);
