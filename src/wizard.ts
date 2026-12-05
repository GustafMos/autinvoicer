// First-run setup: asks only for what is personal (who you are, how you get paid, logo).
// Everything else (labels, notes, layout) keeps sensible defaults and stays editable in Settings.

import { LABELS_DE, LABELS_EN, Profile, TaxMode, formatNumber, isValidIban } from './model';
import * as store from './store';
import { field, h, input, readFileAsDataUrl, toast } from './ui';

export const DISCLAIMER =
  'autinvoicer helps you create invoices. It is not tax or legal advice. Rules change and every situation is different: check every invoice yourself, or with a Steuerberater, before you send it. Provided as is, without warranty.';

interface WizardOpts {
  profile: Profile;
  /** Called after the profile is saved (or data was imported); the app reloads and re-renders. */
  onDone: () => Promise<void>;
  /** Re-run from Settings: skip the welcome step. */
  rerun?: boolean;
}

export function openWizard({ profile, onDone, rerun }: WizardOpts) {
  const p: Profile = JSON.parse(JSON.stringify(profile));
  // Split the stored address back into wizard fields.
  let street = p.addressLines[0] ?? '';
  let cityLine = p.addressLines[1] ?? '';
  const contact = (label: string) => p.contacts.find((c) => c.label.toLowerCase() === label.toLowerCase())?.value ?? '';
  const c = { tel: contact('Tel'), email: contact('Email'), web: contact('Web'), instagram: contact('Instagram') };
  const year = new Date().getFullYear();
  let lastNumber = p.startAfter?.year === year ? String(p.startAfter.seq) : '';
  let lang: 'en' | 'de' = p.labels.title === LABELS_DE.title ? 'de' : 'en';

  const steps = rerun ? ['you', 'pay', 'contact', 'look'] : ['welcome', 'you', 'pay', 'contact', 'look'];
  let step = 0;

  const overlay = h('div', { class: 'modal' });
  const box = h('div', { class: 'modal-box wizard' });
  overlay.append(box);
  document.body.append(overlay);

  const close = () => overlay.remove();

  const finish = async () => {
    p.addressLines = [street.trim(), cityLine.trim()].filter(Boolean);
    const contacts: { label: string; value: string }[] = [];
    if (c.tel.trim()) contacts.push({ label: 'Tel', value: c.tel.trim() });
    if (c.email.trim()) contacts.push({ label: 'Email', value: c.email.trim() });
    if (c.instagram.trim()) contacts.push({ label: 'Instagram', value: c.instagram.trim() });
    if (c.web.trim()) contacts.push({ label: 'Web', value: c.web.trim() });
    // Keep any extra contact lines the user added in Settings.
    for (const x of p.contacts) if (!['tel', 'email', 'instagram', 'web'].includes(x.label.toLowerCase()) && x.value.trim()) contacts.push(x);
    p.contacts = contacts;
    p.labels = { ...(lang === 'de' ? LABELS_DE : LABELS_EN), ...(rerun ? p.labels : {}) };
    if (rerun && (lang === 'de') !== (profile.labels.title === LABELS_DE.title)) p.labels = { ...(lang === 'de' ? LABELS_DE : LABELS_EN) };
    const n = Number(lastNumber);
    p.startAfter = n > 0 ? { year, seq: n } : undefined;
    await store.saveProfile(p);
    await store.kvSet('disclaimerAccepted', true);
    close();
    toast('Setup saved. Everything can be changed later in Settings.');
    await onDone();
  };

  const nav = (canNext: () => string | null) =>
    h(
      'div',
      { class: 'row wizard-nav' },
      step > 0 ? h('button', { onClick: () => ((step -= 1), draw()) }, '← Back') : rerun ? h('button', { onClick: close }, 'Cancel') : h('span', {}),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted' }, `${step + 1} / ${steps.length}`),
      h(
        'button',
        {
          class: 'primary',
          onClick: async () => {
            const problem = canNext();
            if (problem) return toast(problem, 'error');
            if (step === steps.length - 1) await finish();
            else {
              step += 1;
              draw();
            }
          },
        },
        step === steps.length - 1 ? 'Finish' : 'Next →',
      ),
    );

  const draw = () => {
    const s = steps[step];
    box.replaceChildren();
    if (s === 'welcome') {
      box.append(
        h('h2', {}, 'Welcome to autinvoicer'),
        h('p', {}, 'A few quick questions about you, then you can write your first invoice. Labels and the footnote text have sensible defaults you can change later in Settings.'),
        h('div', { class: 'callout warn' }, DISCLAIMER),
        h('p', { class: 'muted' }, 'Your data stays on this computer: in this browser and in a save folder you choose. Nothing is uploaded, also when you use the website version: there is no server behind it.'),
        h(
          'div',
          { class: 'row' },
          h('span', { class: 'muted' }, 'Already used autinvoicer?'),
          store.folderSupported()
            ? h('button', { onClick: async () => {
                try {
                  await store.chooseFolder();
                } catch {
                  return;
                }
                const data = await store.readDataFile();
                if (!data) return toast('No autinvoicer-data.json in that folder. It will be used as your save folder.', 'error');
                await store.importBackup(data, { replaceProfile: true });
                await store.kvSet('disclaimerAccepted', true);
                close();
                toast('Loaded your save file');
                await onDone();
              } }, 'Open my save folder')
            : null,
          h('button', { onClick: () => {
            const i = h('input', { type: 'file', accept: '.json,application/json' });
            i.onchange = async () => {
              const f = i.files?.[0];
              if (!f) return;
              try {
                await store.importBackup(JSON.parse(await f.text()), { replaceProfile: true });
                await store.kvSet('disclaimerAccepted', true);
                close();
                toast('Backup imported');
                await onDone();
              } catch (e: any) {
                toast('Import failed: ' + e.message, 'error');
              }
            };
            i.click();
          } }, 'Import a backup file'),
        ),
        nav(() => null),
      );
    } else if (s === 'you') {
      box.append(
        h('h2', {}, 'Who is sending the invoices?'),
        h('p', { class: 'muted' }, 'Shown in the header and footer of every invoice.'),
        field('Your name or business name', input(p.name, (v) => (p.name = v), { autofocus: true, placeholder: 'e.g. Anna Muster' })),
        field('Street and number', input(street, (v) => (street = v), { placeholder: 'e.g. Musterstraße 1/2' })),
        field('Postcode, city, country', input(cityLine, (v) => (cityLine = v), { placeholder: 'e.g. 1010 Wien, AT' })),
        field(
          'Invoice language',
          h(
            'div',
            { class: 'row' },
            h('button', { class: lang === 'en' ? 'chip active' : 'chip', onClick: () => ((lang = 'en'), draw()) }, 'English'),
            h('button', { class: lang === 'de' ? 'chip active' : 'chip', onClick: () => ((lang = 'de'), draw()) }, 'Deutsch'),
          ),
          'Changes labels like "Invoice / Rechnung". Every label can be edited in Settings.',
        ),
        nav(() => (!p.name.trim() ? 'Please enter your name' : !street.trim() || !cityLine.trim() ? 'Please enter your full address: it is required on Austrian invoices' : null)),
      );
    } else if (s === 'pay') {
      const ibanHint = h('small', { class: 'hint' });
      const check = () => (ibanHint.textContent = !p.iban ? 'Used for the footer and the payment QR code' : isValidIban(p.iban) ? '✓ IBAN looks valid' : 'This IBAN does not pass the checksum: check for typos');
      check();
      const modeBtn = (m: TaxMode, label: string, sub: string) =>
        h('button', { class: `choice ${p.defaultTaxMode === m ? 'active' : ''}`, onClick: () => ((p.defaultTaxMode = m), draw()) }, h('b', {}, label), h('small', {}, sub));
      const numHint = h('small', { class: 'hint' });
      const numCheck = () => (numHint.textContent = lastNumber ? `Your next invoice will be ${formatNumber(p.numberFormat, year, Number(lastNumber) + 1)}` : `Leave empty to start at ${formatNumber(p.numberFormat, year, 1)}`);
      numCheck();
      box.append(
        h('h2', {}, 'Getting paid & tax'),
        field('IBAN', h('div', {}, input(p.iban, (v) => ((p.iban = v), check()), { placeholder: 'AT00 0000 0000 0000 0000' }), ibanHint)),
        field('Account holder name for the QR code (optional)', input(p.accountHolder ?? '', (v) => (p.accountHolder = v), { placeholder: p.name }), 'The name your bank has on the account, in the payment QR code. Use the order your bank uses, e.g. given names first. Accents are removed automatically. Empty: your name from above.'),
        h('div', { class: 'grid2' }, field('BIC (optional)', input(p.bic, (v) => (p.bic = v.trim()))), field('UID number (optional)', input(p.uid, (v) => (p.uid = v.trim()), { placeholder: 'ATU12345678' }), 'Needed for EU clients (reverse charge)')),
        field(
          'How do you charge VAT?',
          h(
            'div',
            { class: 'choices' },
            modeBtn('small_business', 'Kleinunternehmer', 'No VAT, the exemption note is added automatically'),
            modeBtn('vat', 'With VAT', `Adds ${p.vatRate}% VAT to every invoice`),
          ),
          'Per client you can still pick reverse charge or non-EU later. Not sure? Ask your Steuerberater.',
        ),
        field(
          `Last invoice number you already sent in ${year} (optional)`,
          h('div', {}, input(lastNumber, (v) => ((lastNumber = v.replace(/\D/g, '')), numCheck()), { inputmode: 'numeric', placeholder: 'e.g. 14' }), numHint),
        ),
        nav(() => (p.iban && !isValidIban(p.iban) ? 'Please check your IBAN' : null)),
      );
    } else if (s === 'contact') {
      box.append(
        h('h2', {}, 'How can clients reach you?'),
        h('p', { class: 'muted' }, 'Shown on the right side of the footer. Leave anything empty that you don’t want on the invoice.'),
        h(
          'div',
          { class: 'grid2' },
          field('Phone', input(c.tel, (v) => (c.tel = v), { placeholder: '+43 …' })),
          field('Email', input(c.email, (v) => (c.email = v), { type: 'email', placeholder: 'you@example.com' })),
          field('Website', input(c.web, (v) => (c.web = v), { placeholder: 'example.com' })),
          field('Instagram (optional)', input(c.instagram, (v) => (c.instagram = v), { placeholder: '@yourname' })),
        ),
        nav(() => null),
      );
    } else if (s === 'look') {
      const prev = h('div', { class: 'logo-preview big' });
      const renderLogo = () => prev.replaceChildren(p.logoDataUrl ? h('img', { src: p.logoDataUrl, alt: 'Logo' }) : h('span', { class: 'muted' }, 'No logo'));
      renderLogo();
      box.append(
        h('h2', {}, 'Your logo'),
        h('p', { class: 'muted' }, 'Appears in the top right corner of every invoice. PNG with a transparent background works best. You can skip this.'),
        h(
          'div',
          { class: 'row' },
          prev,
          h(
            'div',
            { class: 'stack' },
            h('button', { onClick: () => {
              const i = h('input', { type: 'file', accept: 'image/png,image/jpeg' });
              i.onchange = async () => {
                const f = i.files?.[0];
                if (f) {
                  p.logoDataUrl = await readFileAsDataUrl(f);
                  renderLogo();
                }
              };
              i.click();
            } }, 'Choose logo'),
            p.logoDataUrl ? h('button', { onClick: () => ((p.logoDataUrl = undefined), renderLogo()) }, 'Remove') : null,
          ),
        ),
        field(
          'Paper size',
          h(
            'div',
            { class: 'row' },
            h('button', { class: p.pageSize === 'A4' ? 'chip active' : 'chip', onClick: () => ((p.pageSize = 'A4'), draw()) }, 'A4 (Europe)'),
            h('button', { class: p.pageSize === 'Letter' ? 'chip active' : 'chip', onClick: () => ((p.pageSize = 'Letter'), draw()) }, 'US Letter'),
          ),
        ),
        h('p', { class: 'muted' }, 'After this: choose a save folder in the top bar, add your first client, and write an invoice.'),
        nav(() => null),
      );
    }
    (box.querySelector('[autofocus]') as HTMLElement | null)?.focus();
  };
  draw();
}
