# autinvoicer

A local, private invoice generator for freelancers in Austria: save your clients, fill in an invoice, and export a clean PDF with correct sequential numbering.

> **Disclaimer.** This software helps you create invoices. It is **not tax or legal advice**. Tax rules change and every situation is different: check every invoice yourself, or with a Steuerberater, before you send it. The software is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)).

## Using it

1. Get `autinvoicer.html` (build it with `npm run build`, the file is `dist/index.html`).
2. Open it in **Edge or Chrome**. It runs entirely offline from your disk.
3. Go to **Settings**: enter your details, logo and font, or import a backup / starter file.
4. **Choose a save folder** (button in the top bar or Settings), ideally the folder next to the HTML file. Every change is saved automatically to `autinvoicer-data.json` there, with a daily copy in `backups/`, PDFs by year, receipts and reports.
5. **Clients** → add your clients once. **+ New invoice** → pick a client, add lines, check the preview, **Issue & save PDF**.

The browser keeps a working copy; the save folder is the durable one. Opening the app in a new browser and choosing the same folder loads the save file.

## Status

v0.2: invoices, clients, settings, PDF export, payment QR code, checks, backup and import, income & expenses with year-end export.

## Planned features (v1)

- **Business profile**: name, address, IBAN, UID, contact lines, logo, fonts, tax mode
- **Clients**: add, edit, save and search; each client remembers country, UID, currency and a default service line
- **Invoices**: pick a client, service period and line items; number and due date are filled in for you
- **Sequential numbering** per year (`YYYY-NNN`), no gaps or duplicates, locked once exported
- **PDF export** from an editable [Typst](https://typst.app) template, with optional SEPA (EPC) payment QR code
- **Tax modes**: Kleinunternehmerregelung, regular VAT, EU reverse charge, non-EU business clients, foreign currency with euro equivalent
- **Pre-export checks** against the usual Austrian invoice requirements (§11 UStG)
- **Backup**: export and import everything as one file

## Your data stays on your computer

There is no server and no account. Clients, invoices, logos and fonts live in a data folder you choose on your own machine. The `data/` folder in this repo is ignored by git, so personal data is never committed.

## Milestones

1. ✓ Repo, README, disclaimer, license
2. ✓ Business profile and client list
3. ✓ Invoice form and PDF export
4. ✓ Numbering, invoice list, paid / open, duplicate
5. ✓ Tax modes and pre-export checks
6. ✓ SEPA QR code and template settings (logo, colours, fonts, labels)
7. Privacy audit, then public release

## Development

```
npm install
npm run dev      # local dev server
npm test         # unit tests + sample PDF render
npm run build    # single self-contained file in dist/index.html
```

TypeScript + Vite, PDFs with [pdf-lib](https://pdf-lib.js.org), QR codes with [qrcode](https://github.com/soldair/node-qrcode), no framework. Default font: Nunito Sans (SIL Open Font License, see `src/fonts`).

## Income & expenses

- Record bills and other income with photos or PDFs of the receipts (photos are shrunk to keep data small)
- Categories mapped to the Kennzahlen of the E1a form, business-use percentage, depreciation (AfA, half-year rule) for equipment over 1,000 €
- Employment pay (e.g. a marginal job) recorded separately: shown for your overview, not part of the E1a profit or the Kleinunternehmer limit
- Paid invoices count as income automatically on the day they were paid (cash basis)
- Stats: income vs expenses per month, profit so far, spending by category, income by client, Kleinunternehmer limit
- Year-end export: summary PDF (Einnahmen-Ausgaben-Rechnung), semicolon CSV for Excel or your Steuerberater, all receipts as ZIP

The Kennzahlen mapping is a starting point, not tax advice: check it against the current year's E1a form.

## License

[MIT](LICENSE)
