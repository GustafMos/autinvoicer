import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Vite's ?inline import is not a data URL under vitest, so provide one.
const { dataUrl } = vi.hoisted(() => ({ dataUrl: (f: string) => 'data:font/ttf;base64,' + require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'src/fonts', f)).toString('base64') }));
vi.mock('../src/fonts/NunitoSans-Regular.ttf?inline', () => ({ default: dataUrl('NunitoSans-Regular.ttf') }));
vi.mock('../src/fonts/NunitoSans-Italic.ttf?inline', () => ({ default: dataUrl('NunitoSans-Italic.ttf') }));
import { writeFileSync } from 'node:fs';
import { renderInvoicePdf } from '../src/pdf';
import { Invoice, defaultProfile } from '../src/model';

// atob is global in Node 18+. Renders a sample invoice; set PDF_OUT to write it to disk for a visual check.
describe('pdf', () => {
  it('renders a sample invoice', async () => {
    const profile = {
      ...defaultProfile(),
      name: 'Max Mustermann',
      addressLines: ['Musterstraße 1/2', '1010 Wien, AT'],
      iban: 'AT61 1904 3002 3457 3201',
      uid: '',
      contacts: [
        { label: 'Tel', value: '+43 660 0000000' },
        { label: 'Email', value: 'hello@example.com' },
        { label: 'Web', value: 'example.com' },
      ],
      pageSize: (process.env.PAGE as any) || 'A4',
      ...(process.env.PROFILE_JSON ? JSON.parse(readFileSync(process.env.PROFILE_JSON, 'utf8')) : {}),
    };
    const inv: Invoice = {
      id: 'x', number: '2026-022', year: 2026, seq: 22, issueDate: '2026-10-22', dueDate: '2026-11-02',
      servicePeriod: 'October 2026', clientId: 'c',
      client: { name: 'Example Trading GmbH', addressLines: ['Beispielgasse 3/4', '1010 Wien – Österreich'], uid: '', currency: 'EUR', taxMode: 'small_business', paymentDays: 11, defaultService: '' },
      items: [{ description: 'Animation Work Incl. Equipment – Example Animation Special: Tesla', quantity: 1, unitPrice: 350 }],
      currency: 'EUR', taxMode: 'small_business', vatRate: 20, qr: true, status: 'issued', createdAt: '',
    };
    const bytes = await renderInvoicePdf(inv, profile);
    expect(bytes.length).toBeGreaterThan(5000);
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, bytes);
    const huf = await renderInvoicePdf({ ...inv, currency: 'HUF', taxMode: 'reverse_charge', eurRate: 388.5, qr: true, client: { ...inv.client, name: 'Kft. Rőf utca', uid: 'HU12345678' }, items: [{ description: 'Research', quantity: 1, unitPrice: 150000 }] }, { ...profile, uid: 'ATU12345678' });
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT.replace('.pdf', '-huf.pdf'), huf);
  });
});
