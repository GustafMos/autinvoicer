// Packs dist-mcp/autinvoicer-mcp.mjs into a Claude Desktop extension: dist-mcp/autinvoicer.mcpb
import { readFileSync, writeFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const tools = [
  ['get_overview', 'Business, next invoice number and categories'],
  ['list_clients', 'Saved clients'],
  ['add_client', 'Save a new client'],
  ['list_invoices', 'Invoices by year and status'],
  ['create_invoice_draft', 'Create an invoice draft to review in the app'],
  ['mark_invoice_paid', 'Mark an invoice as paid'],
  ['list_entries', 'Expenses and other income of a year'],
  ['add_entry', 'Add an expense or income with receipt files'],
  ['year_summary', 'Einnahmen-Ausgaben summary with E1a Kennzahlen'],
];
const manifest = {
  manifest_version: '0.2',
  name: 'autinvoicer',
  display_name: 'autinvoicer',
  version: pkg.version,
  description: 'Invoices and bookkeeping for Austrian freelancers, in your own save folder.',
  long_description:
    'Lets Claude read your clients, invoices and expenses, create invoice drafts (you issue them in the app) and add expenses with receipt photos, all in the autinvoicer save folder on your computer. Nothing is uploaded anywhere. Not tax advice.',
  author: { name: 'GustafMos', url: 'https://github.com/GustafMos' },
  homepage: 'https://gustafmos.github.io/autinvoicer/',
  repository: { type: 'git', url: 'https://github.com/GustafMos/autinvoicer' },
  license: 'MIT',
  server: {
    type: 'node',
    entry_point: 'server/index.mjs',
    mcp_config: { command: 'node', args: ['${__dirname}/server/index.mjs', '${user_config.folder}'] },
  },
  user_config: {
    folder: {
      type: 'directory',
      title: 'autinvoicer save folder',
      description: 'The folder you chose as save folder in autinvoicer (it contains autinvoicer-data.json).',
      required: true,
    },
  },
  tools: tools.map(([name, description]) => ({ name, description })),
  compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=18.0.0' } },
};
const zip = zipSync({
  'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
  'server/index.mjs': readFileSync('dist-mcp/autinvoicer-mcp.mjs'),
  'LICENSE': readFileSync('LICENSE'),
});
writeFileSync('dist-mcp/autinvoicer.mcpb', zip);
console.log(`dist-mcp/autinvoicer.mcpb ${(zip.length / 1024).toFixed(0)} kB`);
