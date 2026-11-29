# autinvoicer

A local, private invoice generator for freelancers in Austria: save your clients, fill in an invoice, and export a clean PDF with correct sequential numbering.

> **Disclaimer.** This software helps you create invoices. It is **not tax or legal advice**. Tax rules change and every situation is different: check every invoice yourself, or with a Steuerberater, before you send it. The software is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)).

## Status

Early development. See the milestones below.

## Planned features (v1)

- **Business profile**: name, address, IBAN, UID, contact lines, logo, fonts, tax mode
- **Clients**: add, edit, save and search; each client remembers country, UID, currency and a default service line
- **Invoices**: pick a client, service period and line items; number and due date are filled in for you
- **Sequential numbering** per year (`YYYY-NNN`), no gaps or duplicates, locked once exported
- **PDF export** from an editable [Typst](https://typst.app) template, with optional SEPA (EPC) payment QR code
- **Tax modes**: Kleinunternehmerregelung, regular VAT, EU reverse charge, foreign currency with euro equivalent
- **Pre-export checks** against the usual Austrian invoice requirements (§11 UStG)
- **Backup**: export and import everything as one file

## Your data stays on your computer

There is no server and no account. Clients, invoices, logos and fonts live in a data folder you choose on your own machine. The `data/` folder in this repo is ignored by git, so personal data is never committed.

## Milestones

1. Repo, README, disclaimer, license
2. Business profile and client list
3. Invoice form and PDF export
4. Numbering, invoice list, paid / open, duplicate
5. Tax modes and pre-export checks
6. SEPA QR code and template settings (logo, colours, fonts, labels)
7. Privacy audit, then public release

## Tech

TypeScript + Vite, Typst compiled to WebAssembly for PDFs, JSON files for data.

## License

[MIT](LICENSE)
