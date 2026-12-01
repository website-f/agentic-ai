import type { StaffPayLine } from "@prima/core";
import { monthLabel, rm } from "./shared";
import "../../styles/payroll.css";

/**
 * The payslip and its download, moved out of StaffPay.tsx (My HR, 1 Dec 2026) so both Staff payroll and the staff
 * member's own My details use the same one. No API calls here (the office's screen catalogue follows imports).
 *
 * Fauzan, 2 Nov 2026 (slice 3F): payslips are delivered in the app and staff download them. The file is the payslip
 * as shown, as a page the staff member can keep or print to PDF. Nothing leaves the phone.
 */
export function downloadSlip(node: HTMLElement | null, period: string) {
  if (!node) return;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Payslip ${period}</title><style>body{font-family:system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px;color:#111}.list-item{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #ddd}.muted{color:#555}h3{margin:0 0 4px}section{margin-bottom:32px;break-after:page}</style></head><body>${node.innerHTML}</body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `payslip-${period}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Payslip({
  line: l,
  period,
  companyName,
}: {
  line: StaffPayLine;
  period: string;
  companyName: string;
}) {
  const row = (label: string, amount: number, minus = false, kind?: string) => (
    <div key={label} className="list-item pay-slip-row" data-kind={kind}>
      <span>{label}</span>
      <span className="pay-fig">{minus && amount ? `(${rm(amount)})` : rm(amount)}</span>
    </div>
  );
  return (
    <section className="pay-slip">
      <header className="pay-slip-head">
        <h3>
          {l.name} · {l.staffNo}
        </h3>
        <span className="muted small">
          {companyName} · {monthLabel(period)} · {l.jobTitle}
        </span>
      </header>
      <div className="pay-slip-rows">
        {row("Basic pay", l.basic)}
        {l.allowanceLines.map((a) => row(a.label, a.amount))}
        {l.unpaidDays > 0 &&
          row(
            `Unpaid leave, ${l.unpaidDays} day${l.unpaidDays === 1 ? "" : "s"}`,
            l.unpaidDeduction,
            true,
          )}
        {row("Gross pay", l.gross, false, "sum")}
        {row("EPF (employee)", l.epfEe, true)}
        {row("SOCSO (employee)", l.socsoEe, true)}
        {l.lindungStatus === "opted_out" ? (
          <div className="list-item pay-slip-row">
            <span>LINDUNG 24 Jam</span>
            <span className="muted">Opted out</span>
          </div>
        ) : (
          l.lindungStatus === "deducted" &&
          row(
            `LINDUNG 24 Jam (${(l.lindungRate * 100).toFixed(2)}%)`,
            l.lindungEe,
            true,
          )
        )}
        {row("EIS (employee)", l.eisEe, true)}
        {row(
          `${l.pcbSource === "estimate" ? "PCB (estimate)" : "PCB"}${(l.zakat ?? 0) > 0 ? `, after zakat rebate of ${rm(Math.min(l.zakat ?? 0, l.pcbBeforeZakat ?? 0))}` : ""}`,
          l.pcb,
          true,
        )}
        {(l.zakat ?? 0) > 0 &&
          row(
            `Zakat to ${l.zakatBody} (${l.zakatPercent}%, your choice)`,
            l.zakat ?? 0,
            true,
          )}
        {l.claims > 0 && row("Claims paid back", l.claims)}
        <div className="list-item pay-slip-row" data-kind="net">
          <strong>Net pay</strong>
          <strong className="pay-fig">{rm(l.net)}</strong>
        </div>
      </div>
      <p className="muted small pay-slip-foot">
        Paid by your employer on top: EPF {rm(l.epfEr)}, SOCSO {rm(l.socsoEr)},
        EIS {rm(l.eisEr)}.{" "}
        {l.bank
          ? `Paid to ${l.bank.bank} ${l.bank.accountMasked}.`
          : "No salary account on record."}
      </p>
    </section>
  );
}
