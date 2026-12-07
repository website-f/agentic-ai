import { describe, expect, it } from 'vitest';
import { eInvoiceRefOf, finDuplicateAcross, parseEInvoiceQr, type FinStatus } from '../src';

// e-Invoice QR reading and "one e-Invoice is paid once". Synthetic UUIDs only.
const U = 'F9D425P6DS7D8IU7AB12CD34EF';
describe('e-Invoice QR', () => {
  it('reads the UUID from the QR link, a typed UUID or the test site; refuses anything else', () => {
    expect(parseEInvoiceQr(`https://myinvois.hasil.gov.my/${U}/share/abcdefghij-123456`)).toEqual({
      uuid: U,
      longId: 'abcdefghij-123456',
      link: `https://myinvois.hasil.gov.my/${U}/share/abcdefghij-123456`,
      test: false,
    });
    expect(parseEInvoiceQr(` ${U.toLowerCase()} `)?.uuid).toBe(U);
    expect(parseEInvoiceQr(`https://preprod.myinvois.hasil.gov.my/${U}/share/abcdefghij`)?.test).toBe(true);
    for (const bad of [
      `http://myinvois.hasil.gov.my/${U}`,
      `https://evil.example/${U}/share/abcdefghij`,
      `https://myinvois.hasil.gov.my.evil.example/${U}`,
      'https://myinvois.hasil.gov.my/short',
      'not a link',
      42,
    ])
      expect(parseEInvoiceQr(bad)).toBeNull();
    expect(eInvoiceRefOf(`https://myinvois.hasil.gov.my/${U}/share/abcdefghij`)).toBe(U);
    expect(eInvoiceRefOf(' OLD-REF-123 ')).toBe('OLD-REF-123');
  });
  it('refuses paying the same e-Invoice twice, in any company and to any payee', () => {
    const rows = [
      {
        companyId: 'c2',
        payees: [],
        payments: [
          { id: 'pay-1', payee: 'Other Sdn Bhd', amount: 10, status: 'approved', eInvoiceRef: U, invoiceNo: null, dueOn: '2026-11-01' },
        ],
      },
    ] as unknown as FinStatus[];
    const p = { companyId: 'c1', payee: 'Synthetic Supplier', payeeId: 'x', amount: 99, dueOn: '2026-11-02', invoiceNo: null };
    expect(finDuplicateAcross(rows, { ...p, eInvoiceRef: U.toLowerCase() }, null).hard).toMatch(
      /already paid or being paid by pay-1 in c2/,
    );
    expect(finDuplicateAcross(rows, { ...p, eInvoiceRef: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ' }, null).hard).toBeNull();
  });
});
