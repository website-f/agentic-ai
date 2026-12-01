import { useRef, useState } from 'react';
import { CaretRightIcon, DownloadSimpleIcon, FileCsvIcon, ReceiptIcon } from '@phosphor-icons/react';
import { api, type MyClockRecords, type MyContributions, type MyPayslips } from '../../api';
import { Card, Empty } from '../../kit';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, useLoad } from '../../ui';
import { Payslip, downloadSlip } from './Payslip';
import { CLOCK_FLAG, hoursLabel, monthLabel, rm, saveCsv } from './shared';
import '../../styles/selfservice.css';
import '../../styles/my-hr.css';

/**
 * My HR (Fitri, 1 Dec 2026: "each user login have directory on their HR related thing like they can see their
 * payslips, clock in records, contributions"): the staff member's own payslips, contributions and clock-in records,
 * as tabs of My details. Only the person's own records (GET /api/me/...); calls made here belong to My details, which
 * everyone keeps in the office.
 */

/** Today in Malaysia (YYYY-MM-DD). */
const todayMyt = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 8 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);

/** A short line on My details when the latest payslip was paid in the last 7 days. */
export function PayslipReady({ onOpen }: { onOpen: () => void }) {
  const { data } = useLoad(() => api.myPayslips().catch(() => [] as MyPayslips), []);
  const latest = data?.[0];
  if (!latest || latest.paidOn < daysAgo(7)) return null;
  return (
    <div className="hr-ready" role="status">
      <ReceiptIcon size={22} aria-hidden="true" className="hr-ready-icon" />
      <span className="hr-ready-text">
        <strong>Your payslip for {monthLabel(latest.period)} is ready</strong>
        <span className="muted small">
          {latest.companyName} · paid {dateLabel(latest.paidOn)}
        </span>
      </span>
      <button className="btn btn-sm btn-primary" onClick={onOpen}>
        Open payslips
      </button>
    </div>
  );
}

/** Every paid payslip, newest first; open one to see it and download it. */
export function MyPayslipsTab() {
  const { data, error } = useLoad(() => api.myPayslips(), []);
  const [open, setOpen] = useState<number | null>(null);
  const slipRef = useRef<HTMLDivElement>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="your payslips" />;
  if (!data.length)
    return (
      <Empty title="No payslips yet">
        Your payslip appears here, with a notice, once Finance has paid the month. Payslips from before Prima ran
        payroll stay with HR.
      </Empty>
    );
  const slip = open == null ? null : data[open];
  const years = [...new Set(data.map((m) => m.period.slice(0, 4)))];
  return (
    <div className="hr-tab">
      {years.map((y) => (
        <section key={y} className="hr-year" aria-label={y}>
          {years.length > 1 && <h3 className="hr-year-h">{y}</h3>}
          <ul className="pay-slips hr-list">
            {data.map((m, i) =>
              m.period.slice(0, 4) !== y ? null : (
                <li key={`${m.runId}-${m.line.personId}`}>
                  <button className="pay-slip-item" onClick={() => setOpen(i)}>
                    <span className="pay-slip-month">
                      <strong>{monthLabel(m.period)}</strong>
                      <span className="muted small">
                        {m.companyName} · paid {dateLabel(m.paidOn)}
                      </span>
                    </span>
                    <span className="pay-slip-net pay-fig">{rm(m.line.net)}</span>
                    <CaretRightIcon size={14} aria-hidden="true" className="pay-caret" />
                  </button>
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
      <p className="ss-note">Net pay is what reached your salary account. Download keeps a copy you can print or save as PDF.</p>
      {slip && (
        <Drawer title={`Payslip, ${monthLabel(slip.period)}`} sub={slip.companyName} onClose={() => setOpen(null)}>
          <div ref={slipRef}>
            <Payslip line={slip.line} period={slip.period} companyName={slip.companyName} />
          </div>
          <div>
            <button className="btn btn-sm" onClick={() => downloadSlip(slipRef.current, slip.period)}>
              <DownloadSimpleIcon size={16} aria-hidden="true" />
              Download payslip
            </button>
          </div>
        </Drawer>
      )}
    </div>
  );
}

type Month = MyContributions['months'][number];

/** EPF, SOCSO, EIS, PCB and zakat by month and year to date, and whether HR recorded each submission. */
export function MyContributionsTab() {
  const [year, setYear] = useState<string | undefined>(undefined);
  const { data, error } = useLoad(() => api.myContributions(year), [year]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="your contributions" />;
  const t = data.ytd;
  return (
    <div className="hr-tab">
      {data.years.length > 1 && (
        <div className="tabbar hr-years" role="tablist" aria-label="Year">
          {data.years.map((y) => (
            <button key={y} role="tab" aria-selected={data.year === y} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </div>
      )}
      {!data.months.length ? (
        <Empty title={`No paid months in ${data.year}`}>Your contributions appear here once a month is paid.</Empty>
      ) : (
        <>
          <section className="hr-ytd" aria-label={`${data.year} to date`}>
            <h3 className="hr-ytd-h">
              {data.year} to date · {t.months} month{t.months === 1 ? '' : 's'}
            </h3>
            <dl className="hr-figs">
              <Fig label="EPF" you={t.epfEe} employer={t.epfEr} />
              <Fig label="SOCSO" you={t.socsoEe} employer={t.socsoEr} />
              <Fig label="EIS" you={t.eisEe} employer={t.eisEr} />
              <Fig label="PCB (income tax)" you={t.pcb} />
              {t.zakat > 0 && <Fig label="Zakat" you={t.zakat} />}
            </dl>
          </section>
          <ul className="hr-months">
            {data.months.map((m) => (
              <MonthRow key={m.runId} m={m} />
            ))}
          </ul>
        </>
      )}
      <p className="ss-note">
        You see what your employer deducted and paid for you, and whether HR has recorded submitting it to KWSP, PERKESO
        and LHDN. Submissions are due by the 15th of the next month. To check your own balance, use KWSP i-Akaun or
        MyTax.
      </p>
    </div>
  );
}

function Fig({ label, you, employer }: { label: string; you: number; employer?: number }) {
  return (
    <div className="hr-fig">
      <dt>{label}</dt>
      <dd>
        <span className="pay-fig">{rm(you)}</span>
        <span className="muted small">{employer == null ? 'deducted from you' : 'from you'}</span>
      </dd>
      {employer != null && (
        <dd>
          <span className="pay-fig">{rm(employer)}</span>
          <span className="muted small">from your employer</span>
        </dd>
      )}
    </div>
  );
}

function MonthRow({ m }: { m: Month }) {
  const notYet = m.submissions.filter((s) => !s.reference).length;
  return (
    <li className="hr-month">
      <div className="hr-month-head">
        <span className="hr-month-title">
          <strong>{monthLabel(m.period)}</strong>
          <span className="muted small">
            {m.companyName} · paid {dateLabel(m.paidOn)}
          </span>
        </span>
        <Chip tone={notYet ? 'neutral' : 'ok'}>{notYet ? `${notYet} not recorded yet` : 'All submitted'}</Chip>
      </div>
      <dl className="hr-figs hr-figs-sm">
        <Fig label="EPF" you={m.epfEe} employer={m.epfEr} />
        <Fig label="SOCSO" you={m.socsoEe} employer={m.socsoEr} />
        <Fig label="EIS" you={m.eisEe} employer={m.eisEr} />
        <Fig label="PCB" you={m.pcb} />
        {m.zakat > 0 && <Fig label={m.zakatBody ? `Zakat, ${m.zakatBody}` : 'Zakat'} you={m.zakat} />}
      </dl>
      <ul className="hr-subs">
        {m.submissions.map((s) => (
          <li key={s.body} data-state={s.reference ? 'done' : 'todo'}>
            {s.reference && s.date
              ? `${s.what}: submitted to ${s.to} on ${dateLabel(s.date)}, reference ${s.reference}.`
              : `${s.what}: not recorded yet (due by ${dateLabel(s.dueOn)}).`}
          </li>
        ))}
      </ul>
    </li>
  );
}

type Day = MyClockRecords['days'][number];

/** The person's own clock-ins and clock-outs for a month, by day, with worked hours; downloadable as CSV. */
export function MyClockRecordsTab() {
  const [month, setMonth] = useState(todayMyt().slice(0, 7));
  const { data, error } = useLoad(() => api.myClockRecords(month), [month]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="your clock-in records" />;
  const csv = () =>
    saveCsv(`clock-records-${data.month}.csv`, [
      ['Date', 'Clock in', 'Clock out', 'Hours worked', 'Notes'],
      ...[...data.days].reverse().flatMap((d) =>
        d.sessions.map((s) => [
          d.date,
          s.in,
          s.out ? (s.outDate && s.outDate !== d.date ? `${s.outDate} ${s.out}` : s.out) : '',
          s.minutes == null ? '' : Math.round((s.minutes / 60) * 100) / 100,
          s.flags.map((f) => CLOCK_FLAG[f] ?? f).join('; ') || (s.open ? 'Still clocked in' : ''),
        ]),
      ),
    ]);
  return (
    <div className="hr-tab">
      <div className="hr-tools">
        <label className="field hr-month-pick">
          <span className="label">Month</span>
          <select className="select" value={data.month} onChange={(e) => setMonth(e.target.value)}>
            {data.months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-sm" disabled={!data.days.length} onClick={csv}>
          <FileCsvIcon size={16} aria-hidden="true" />
          Download CSV
        </button>
      </div>
      <dl className="hr-sum">
        <div>
          <dt>Days clocked in</dt>
          <dd>{data.totals.days}</dd>
        </div>
        <div>
          <dt>Hours worked</dt>
          <dd>{hoursLabel(data.totals.workedMin)}</dd>
        </div>
        <div data-tone={data.totals.noSignOut ? 'warn' : undefined}>
          <dt>Did not sign out</dt>
          <dd>{data.totals.noSignOut}</dd>
        </div>
      </dl>
      {!data.days.length ? (
        <Empty title={`No clock-ins in ${monthLabel(data.month)}`}>Your clock in and out on the Clock screen shows here by day.</Empty>
      ) : (
        <ul className="ss-rows hr-days">
          {data.days.map((d) => (
            <DayRow key={d.date} d={d} />
          ))}
        </ul>
      )}
      <p className="ss-note">
        Hours are from clock in to clock out, as recorded. A day you did not sign out is closed by HR, who confirms the
        hours; ask HR if a day looks wrong.
      </p>
    </div>
  );
}

function DayRow({ d }: { d: Day }) {
  const dt = new Date(`${d.date}T00:00:00Z`);
  const wd = dt.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  return (
    <li className="ss-row ss-dated hr-day" data-tone={d.flags.includes('NO_SIGN_OUT') ? 'warn' : undefined}>
      <span className="ss-date" aria-hidden="true">
        <small>{wd}</small>
        <b>{Number(d.date.slice(8, 10))}</b>
      </span>
      <span className="ss-row-main">
        <span className="ss-row-title">{dateLabel(d.date)}</span>
        {d.sessions.map((s) => (
          <span key={s.id} className="ss-meta mono">
            In {s.in} · out {s.out ?? '--:--'}
            {s.outDate && s.outDate !== d.date ? ` (${dateLabel(s.outDate)})` : ''}
            {s.minutes != null ? ` · ${hoursLabel(s.minutes)}` : ''}
          </span>
        ))}
        {d.flags.length > 0 && <span className="ss-meta">{d.flags.map((f) => CLOCK_FLAG[f] ?? f).join(', ')}</span>}
      </span>
      <span className="hr-day-side">
        {d.open ? <Chip tone="info">Clocked in</Chip> : <span className="pay-fig">{hoursLabel(d.workedMin)}</span>}
      </span>
    </li>
  );
}
