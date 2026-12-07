// Audit fixes batch 1, "Let Prima fill it" (Fauzan, 1 Dec 2026: "Minimize redundancy and easier to use. Us bot or ai
// to when needed"; decision card "All five in order"). Plain rules that fill a form from records Prima already holds,
// so a person checks a number instead of typing it. Nothing here saves or sends anything.
import { finBillingDue } from './finance-billing';
import type { FinBillingLine } from './finance-billing';
import type { ClientAccount, Contract } from './types';

export interface InvoiceSuggestion {
  period: string;
  amount: number;
  from: 'finance' | 'contract' | 'last';
  /** Finance's SQL Account invoice numbers, when the amount is what Finance recorded. */
  invoiceNos?: string[];
  note: string;
}

/**
 * A4: the amount to put on a client's invoice for a finished month. When every contract of the client that ran in the
 * month has a fixed monthly amount (a fixed fee, or contracted hours times the rate), it is their sum. Otherwise it is
 * the last invoice's amount, to check against the month's hours. Null when there is neither.
 */
export function invoiceSuggestion(
  a: Pick<ClientAccount, 'id' | 'companyId' | 'invoices'>,
  contracts: Contract[],
  period: string,
  billing: FinBillingLine[] = [],
): InvoiceSuggestion | null {
  const due = finBillingDue(contracts, a.companyId, period).filter((x) => x.contract.clientAccountId === a.id);
  // Item 12 (Fauzan, 3 Dec 2026, key once): Finance already recorded the month's SQL Account invoice for every one of
  // the client's contracts, so the amount is what Finance invoiced.
  const done = due.map((x) => billing.find((b) => b.contractId === x.contract.id && b.period === period && b.invoice));
  if (due.length && done.every(Boolean)) {
    const amount = Math.round(done.reduce((n, b) => n + (b!.invoice!.amount ?? 0), 0) * 100) / 100;
    const nos = done.map((b) => b!.invoice!.no);
    if (amount > 0)
      return { period, amount, from: 'finance', invoiceNos: nos, note: `As Finance invoiced in SQL Account: ${nos.join(', ')}` };
  }
  if (due.length && due.every((x) => x.expected != null)) {
    const amount = Math.round(due.reduce((n, x) => n + (x.expected ?? 0), 0) * 100) / 100;
    if (amount > 0)
      return { period, amount, from: 'contract', note: `From ${due.map((x) => x.contract.ref).join(', ')}: the contract's monthly amount` };
  }
  const last = [...(a.invoices ?? [])].filter((x) => x.period < period && x.amount > 0).sort((x, y) => y.period.localeCompare(x.period))[0];
  if (last)
    return { period, amount: last.amount, from: 'last', note: `Same as the ${last.period} invoice; check it against this month's hours` };
  return null;
}
