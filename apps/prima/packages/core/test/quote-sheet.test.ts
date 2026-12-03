// Quotation sheet (Agentic Office P174, 3 Dec 2026; Loop feedback from the Asset team). Synthetic suppliers only.
import { describe, expect, it } from 'vitest';
import { exportXlsx, quoteItemIn, quoteSheetAiPrompt, quoteSheetChecks, quoteSheetFromAi, quoteSheetGaps, quoteSheetRead, quoteSheetTables } from '../src';

const QUOTE = `CONTOH PERABOT SDN BHD (123456-X)
No. 8, Jalan Contoh 3, 40000 Shah Alam
Tel: 03-5555 0000
QUOTATION
To: Syarikat Pelanggan Sdn Bhd
Attn: Puan Contoh
Quotation No: QT-2026-0418
Date: 02/12/2026
No Description Qty Unit Unit Price Amount
1 Office chair, mesh back 10 pcs 250.00 2,500.00
2 Meeting table 2400mm 1 unit 1,850.00 1,850.00
3. Delivery and installation 1 lot 300.00 300.00
Sub Total 4,650.00
SST 8% 372.00
Grand Total RM 5,022.00
Validity: 30 days
Bank: 5140 1234 5678`;

describe('quotation reader (rules)', () => {
  it('finds the supplier, number, dates, items and totals', () => {
    const q = quoteSheetRead(QUOTE);
    expect(q.supplier).toBe('CONTOH PERABOT SDN BHD');
    expect(q.quoteNo).toBe('QT-2026-0418');
    expect(q.date).toBe('2026-12-02');
    expect(q.validUntil).toBe('2027-01-01');
    expect(q.items).toEqual([
      { description: 'Office chair, mesh back', qty: 10, unit: 'pcs', unitPrice: 250, amount: 2500 },
      { description: 'Meeting table 2400mm', qty: 1, unit: 'unit', unitPrice: 1850, amount: 1850 },
      { description: 'Delivery and installation', qty: 1, unit: 'lot', unitPrice: 300, amount: 300 },
    ]);
    expect([q.subtotal, q.sst, q.total]).toEqual([4650, 372, 5022]);
    expect(q.origin.supplier).toBe('rules');
    expect(quoteSheetGaps(q)).toEqual([]);
    expect(quoteSheetChecks(q, '2026-12-03')).toEqual([]);
    expect(quoteSheetChecks(q, '2027-01-02')).toEqual(['expired']);
  });

  it('never takes the customer it is addressed to as the supplier, and leaves gaps empty', () => {
    const q = quoteSheetRead('QUOTATION\nTo: Syarikat Pelanggan Sdn Bhd\nDate: 2026-12-01\nThank you');
    expect(q.supplier).toBeNull();
    expect(q.total).toBeNull();
    expect(quoteSheetGaps(q)).toEqual(['supplier', 'quoteNo', 'validUntil', 'subtotal', 'sst', 'total', 'items']);
    expect(quoteSheetChecks(q, '2026-12-03')).toEqual(['no_total', 'no_supplier']);
  });

  it('an item line must add up: quantity x unit price is the amount', () => {
    expect(quoteItemIn('Chair 10 250.00 2,400.00')).toBeNull();
    expect(quoteItemIn('Sub Total 1 100.00 100.00')).toBeNull();
    expect(quoteItemIn('Kertas A4 80gsm 5 kotak 12.50 62.50')).toEqual({ description: 'Kertas A4 80gsm', qty: 5, unit: 'kotak', unitPrice: 12.5, amount: 62.5 });
  });

  it('flags items and SST that do not reach the total', () => {
    const q = quoteSheetRead(QUOTE.replace('Grand Total RM 5,022.00', 'Grand Total RM 5,522.00'));
    expect(quoteSheetChecks(q, '2026-12-03')).toEqual(['items_vs_total']);
  });
});

describe('what the AI may fill', () => {
  it('keeps only asked fields of the right type', () => {
    const asked = ['supplier', 'date', 'total', 'items'] as const;
    const got = quoteSheetFromAi(
      'Here: {"supplier":"Contoh <b>Trading</b>","date":"02/12/2026","total":"5,022.00","quoteNo":"X1","items":[{"description":"Chair","qty":2,"unitPrice":10,"amount":20},{"qty":1}]}',
      [...asked],
    );
    expect(got).toEqual({ supplier: 'Contoh b Trading /b', total: 5022, items: [{ description: 'Chair', qty: 2, unit: null, unitPrice: 10, amount: 20 }] });
    expect(quoteSheetFromAi('not json', ['total'])).toEqual({});
    expect(quoteSheetAiPrompt(['total'])).toMatch(/"total"/);
    expect(quoteSheetAiPrompt(['total'])).not.toMatch(/"supplier"/);
  });
});

describe('the Excel file', () => {
  it('has a quotation sheet and an item sheet', () => {
    const q = quoteSheetRead(QUOTE);
    q.origin.sst = 'ai';
    const sheets = quoteSheetTables([{ file: 'contoh.pdf', read: q }], '2026-12-03');
    expect(sheets.map((s) => s.name)).toEqual(['Quotations', 'Items']);
    expect(sheets[0].rows[0].slice(2, 4)).toEqual(['CONTOH PERABOT SDN BHD', 'QT-2026-0418']);
    expect(sheets[0].rows[0].at(-1)).toBe('sst');
    expect(sheets[1].rows).toHaveLength(3);
    const bytes = exportXlsx(sheets, { title: 'Quotation sheet', ref: 'QS-1', at: '2026-12-03T09:00:00+08:00', by: 'Test', sensitivity: null });
    expect(bytes[0]).toBe(0x50);
  });
});
