# autinvoicer

A local, private invoice generator for freelancers in Austria: save your clients, fill in an invoice, and export a clean PDF with correct sequential numbering.

> **Disclaimer.** This software helps you create invoices. It is **not tax or legal advice**. Tax rules change and every situation is different: check every invoice yourself, or with a Steuerberater, before you send it. The software is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)).

## Using it

**Online:** open <https://gustafmos.github.io/autinvoicer/> in **Edge or Chrome**.
**Offline:** download `index.html` from the latest build (or run `npm run build` and take `dist/index.html`) and open it from your disk.

1. The first time, a short setup asks for your name, address, IBAN, tax mode, contact details and logo. Everything else has defaults you can change in **Settings**.
2. **Choose a save folder** (button in the top bar or Settings). Every change is saved automatically to `autinvoicer-data.json` there, with a daily copy in `backups/`, PDFs by year, receipts and reports.
3. **Clients** → add your clients once. **+ New invoice** → pick a client, add lines, check the preview, **Issue & save PDF**.

The browser keeps a working copy; the save folder is the durable one. Opening the app in a new browser and choosing the same folder loads the save file.

## Your data stays on your computer

There is no server, no account and no tracking, also on the GitHub Pages version: that is just the same static file served over https. Your clients, invoices, receipts, logo and fonts live only in your browser (IndexedDB) and in the save folder you pick. Nothing is ever uploaded. If you clear your browser data, the save folder still has everything.

Each browser and each address (the website vs. a file on disk) keeps its own working copy. To move between them, choose the same save folder, or use **Settings → Download backup** and import it on the other side.

## What it does

- **Business profile**: name, address, IBAN/BIC, UID, contact lines, logo, fonts, labels in English or German
- **Clients**: country, UID, currency, tax mode and a default service line per client
- **Invoices**: sequential numbering per year (`YYYY-NNN`), due date shortcuts, paid / open / overdue, duplicate
- **PDF export** with optional SEPA (EPC) payment QR code
- **Tax modes**: Kleinunternehmerregelung, regular VAT, EU reverse charge, non-EU business clients, foreign currency with the euro amount used for all totals
- **Checks** against the usual Austrian invoice requirements (§11 UStG) before you issue
- **Income & expenses** with receipt photos, E1a categories and a year-end summary (see below)
- **Dark mode**, backup and import

## Use it with AI agents (MCP)

autinvoicer comes with an [MCP](https://modelcontextprotocol.io) server, so an agent like Claude can work with your save folder: read clients, invoices and expenses, **create invoice drafts**, add expenses with receipt photos or PDFs, mark invoices paid and summarise a year. Point it at a folder of bills and say "add these as expenses".

- Agents only create **drafts**. You check them in the app and press **Issue & save PDF**, which gives the final number and PDF.
- It works on the same `autinvoicer-data.json` in your save folder. The open app picks up the changes within a few seconds. Before the first change each day, a copy is kept in `backups/agent/`.
- Everything stays on your computer.

**Claude Desktop:** download [autinvoicer.mcpb](https://gustafmos.github.io/autinvoicer/autinvoicer.mcpb), double-click it (or Settings → Extensions → Install extension) and choose your save folder.

**Other agents (Claude Code, Cursor, …):** download [autinvoicer-mcp.mjs](https://gustafmos.github.io/autinvoicer/autinvoicer-mcp.mjs) (needs Node 18+) and add it as a stdio server:

```json
{ "mcpServers": { "autinvoicer": { "command": "node", "args": ["/path/to/autinvoicer-mcp.mjs", "/path/to/your/save folder"] } } }
```

Tools: `get_overview`, `list_clients`, `add_client`, `list_invoices`, `create_invoice_draft`, `mark_invoice_paid`, `list_entries`, `add_entry`, `year_summary`.

## Development

```
npm install
npm run dev      # local dev server
npm test         # unit tests + sample PDF render
npm run build    # single self-contained file in dist/index.html
npm run build:mcp  # MCP server (dist-mcp/autinvoicer-mcp.mjs) and Claude Desktop extension (.mcpb)
```

TypeScript + Vite, PDFs with [pdf-lib](https://pdf-lib.js.org), QR codes with [qrcode](https://github.com/soldair/node-qrcode), no framework. Default font: Nunito Sans (SIL Open Font License, see `src/fonts`).

## Income & expenses

- Record bills and other income with photos or PDFs of the receipts (photos are shrunk to keep data small)
- Categories mapped to the Kennzahlen of the E1a form, business-use percentage, depreciation (AfA, half-year rule) for equipment over 1,000 €
- Employment pay (e.g. a marginal job) recorded separately: shown for your overview, not part of the E1a profit or the Kleinunternehmer limit
- Suggestions as you type and "same as before?" quick picks from earlier entries; recurring entries (monthly, every 3 months, yearly) are suggested when due
- Paid invoices count as income automatically on the day they were paid (cash basis)
- Stats: income vs expenses per month, profit so far, spending by category, income by client, Kleinunternehmer limit
- Year-end export: summary PDF (Einnahmen-Ausgaben-Rechnung), semicolon CSV for Excel or your Steuerberater, all receipts as ZIP

The Kennzahlen mapping is a starting point, not tax advice: check it against the current year's E1a form.

## Support my cats

If you want to support me and my projects, help me fund tasty anti-allergenic food for my two cats, **Carla-Mittersteig von Starhemberg** and **Rosa-Luxemburg von Starhemberg**. <3 Thank you!

**Ko-fi:** <https://ko-fi.com/ripscorpy> · **GitHub Sponsors:** <https://github.com/sponsors/GustafMos> · [FUNDING.md](FUNDING.md)

## License

[MIT](LICENSE)
