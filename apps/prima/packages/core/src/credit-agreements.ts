/**
 * PWVSB's agreement set for group financing (Fauzan, 2 Dec 2026: "We create our own set of aggrement first. Then we
 * update new one in app when we get from lawyer"). Version 1 of each paper is PWVSB's own wording, written in Prima and
 * marked "not yet checked by a lawyer". When the lawyer's version arrives, PWVSB legal adds it in the app as the next
 * version (module credit-templates-v1); new financing then uses the newest version, and a loan keeps the version it
 * was signed on. A beneficiary agreement is collateral only (V8, V10): no paper here moves shares or ownership by itself.
 * Wording only: Prima fills the facts in, a person reads, prints and has it signed and stamped.
 */

export type AgreementKey = 'loan' | 'paid_on_behalf' | 'beneficial_interest' | 'asset_charge' | 'notice_of_default' | 'final_demand';

export interface AgreementVersion {
  /** `${key}@v${version}`, the id a loan records as its template. */
  id: string;
  key: AgreementKey;
  version: number;
  origin: 'own' | 'lawyer';
  title: string;
  /** The wording, with {{placeholders}} for the facts. */
  text: string;
  /** For a lawyer's version: the firm and its reference. */
  lawyer?: string | null;
  ref?: string | null;
  by?: string | null;
  at?: string | null;
  reason?: string | null;
}

export const AGREEMENT_TITLES: Record<AgreementKey, string> = {
  loan: 'Loan agreement (Perjanjian pinjaman)',
  paid_on_behalf: 'Paid-on-behalf repayment agreement (Perjanjian bayaran balik)',
  beneficial_interest: 'Beneficial interest agreement, collateral only (Perjanjian kepentingan benefisial)',
  asset_charge: 'Asset charge (Gadaian aset)',
  notice_of_default: 'Notice of default (Notis keingkaran)',
  final_demand: 'Final demand (Tuntutan akhir)',
};

const HEAD = `PWVSB's own wording, version 1 (2 Dec 2026). Not yet checked by a lawyer: the lawyer's version replaces it in Prima when it arrives.`;

const OWN: Record<AgreementKey, string> = {
  loan: `${HEAD}

LOAN AGREEMENT
Date: {{signedOn}}    Reference: {{ref}}
Between {{lender}} ("the Lender") and {{company}} ("the Borrower").

1. Amount. The Lender lends the Borrower RM{{principal}} for {{purpose}}.
2. Interest. Simple interest at {{ratePct}}% a year, not more than the Moneylenders Act 1951 s.17A limit (12% secured, 18% unsecured).
3. Repayment. {{termMonths}} monthly instalments from {{startOn}}, as in the schedule attached. Payment is by bank transfer to the Lender's account; a payment counts only when it is in the Lender's bank statement.
4. Security. {{security}}
5. Default. An instalment unpaid {{cureDays}} days after its due date, with no open dispute or agreed deferral, is a default. The Lender then sends a notice of default and the parties meet before any further step.
6. No ownership change. Nothing in this agreement transfers shares, a licence or control of the Borrower. Any change needs the Borrower's board, KDN and SSM steps in law.
7. Stamping. The Lender stamps this agreement within 30 days of signing (Stamp Act 1949 s.47A).
8. Disputes. The parties first meet in good faith; then the courts of Malaysia.

Signed for the Lender: ____________________    Signed for the Borrower: ____________________
Name and post: ____________________            Name and post: ____________________`,
  paid_on_behalf: `${HEAD}

REPAYMENT AGREEMENT FOR SUMS PAID ON BEHALF
Date: {{signedOn}}    Reference: {{ref}}
Between {{lender}} and {{company}}.

1. Sum. The Lender paid RM{{principal}} on the Company's behalf for {{purpose}}.
2. Charge. {{ratePct}}% a year simple, within the Moneylenders Act 1951 s.17A limit.
3. Repayment. {{termMonths}} monthly instalments from {{startOn}}, counted only when in the Lender's bank statement.
4. Default and no ownership change, as in clauses 5 and 6 of PWVSB's loan agreement.
5. Stamping within 30 days of signing.

Signed for PWVSB: ____________________    Signed for the Company: ____________________`,
  beneficial_interest: `${HEAD}

BENEFICIAL INTEREST AGREEMENT (COLLATERAL ONLY)
Date: {{signedOn}}    Reference: {{collateralRef}}
Between the holder(s) of shares in {{company}} and {{lender}}.

1. Purpose. This agreement secures financing reference {{ref}} only.
2. Collateral only. The beneficial interest is security. It gives no vote, no dividend and no control while the financing is not in default.
3. On default. After a default confirmed under the financing agreement, the cure period and a board meeting, the Lender may ask the holder to transfer, only through the company's board, KDN approval for a licensed security company, and SSM lodgement. Prima never changes ownership by itself.
4. Release. When the financing is repaid in full, this agreement ends and the Lender confirms the release in writing.

Signed: ____________________    Signed: ____________________`,
  asset_charge: `${HEAD}

ASSET CHARGE
Date: {{signedOn}}    Reference: {{collateralRef}}
{{company}} charges the asset described below to {{lender}} as security for financing {{ref}}.

Asset: ____________________
1. Lodgement. The charge is lodged with SSM within 30 days of creation (Companies Act 2016 s.352).
2. Use. The company keeps and insures the asset and does not sell or charge it again without the Lender's written consent.
3. Release on full repayment.

Signed for the company (two directors or a director and the secretary): ____________________`,
  notice_of_default: `${HEAD}

NOTICE OF DEFAULT
Date: {{today}}    To: {{company}}    Financing: {{ref}}

Instalment {{instalmentNo}} of RM{{instalmentAmount}}, due on {{dueOn}}, is unpaid after the {{cureDays}}-day cure period. Our bank records were reconciled and no dispute or deferral is open.
Please pay or contact us within 14 days. We invite your board to meet us before any further step. This notice changes no ownership.

For {{lender}}: ____________________`,
  final_demand: `${HEAD}

FINAL DEMAND
Date: {{today}}    To: {{company}}    Financing: {{ref}}

Despite our notice of default, RM{{outstanding}} remains unpaid. Please pay within 14 days of this letter. After that, PWVSB's board will decide the next step under the financing agreement. Recovery follows the law (Moneylenders Act 1951 s.29B: no oppressive recovery).

For {{lender}}: ____________________`,
};

export const AGREEMENT_KEYS = Object.keys(OWN) as AgreementKey[];

/** Version 1 of each paper: PWVSB's own wording. */
export const OWN_AGREEMENTS: AgreementVersion[] = AGREEMENT_KEYS.map((key) => ({
  id: `${key}@v1`,
  key,
  version: 1,
  origin: 'own',
  title: AGREEMENT_TITLES[key],
  text: OWN[key],
}));

/** Every version, own and lawyer's, newest first per key. */
export function agreementSet(lawyerVersions: AgreementVersion[]): AgreementVersion[] {
  return [...OWN_AGREEMENTS, ...lawyerVersions].sort((a, b) => a.key.localeCompare(b.key) || b.version - a.version);
}

/** The version new financing uses: the newest for the key. */
export function currentAgreement(all: AgreementVersion[], key: AgreementKey): AgreementVersion {
  return all.filter((a) => a.key === key).sort((a, b) => b.version - a.version)[0] ?? OWN_AGREEMENTS.find((a) => a.key === key)!;
}

/** A template a loan names is in the set (own or lawyer's): enforcement steps 7 to 9 are open for it. */
export function agreementInSet(all: AgreementVersion[], templateId: string): boolean {
  return all.some((a) => a.id === templateId);
}

/** The paper with the facts filled in; an unknown placeholder is left as a blank line to fill by hand. */
export function fillAgreement(a: AgreementVersion, facts: Record<string, string | number | null | undefined>): string {
  return a.text.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
    const v = facts[k];
    return v == null || v === '' ? '__________' : String(v);
  });
}
