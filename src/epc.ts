// EPC QR code payload ("GiroCode" / SEPA payment QR), per EPC069-12 version 002.
// Scannable by most Austrian and German banking apps for SEPA credit transfers in EUR.

import { normalizeIban } from './model';

export interface EpcInput {
  name: string; // beneficiary, max 70 chars
  iban: string;
  bic?: string; // optional within the EEA for version 002
  amount: number; // EUR, 0.01 – 999999999.99
  text?: string; // unstructured remittance info, max 140 chars
}

export function epcPayload(i: EpcInput): string {
  if (!i.name.trim()) throw new Error('Name is required for the payment QR code.');
  if (!normalizeIban(i.iban)) throw new Error('IBAN is required for the payment QR code.');
  if (!(i.amount >= 0.01 && i.amount <= 999999999.99)) throw new Error('Amount must be between 0.01 and 999,999,999.99 EUR.');
  const lines = [
    'BCD',
    '002',
    '1', // UTF-8
    'SCT',
    (i.bic ?? '').replace(/\s+/g, '').toUpperCase(),
    i.name.trim().slice(0, 70),
    normalizeIban(i.iban),
    'EUR' + i.amount.toFixed(2),
    '', // purpose code
    '', // structured reference
    (i.text ?? '').slice(0, 140),
  ];
  // Trailing empty lines may be omitted.
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}
