import { Select } from '../SearchSelect';
import { Help } from '../help';
import { useApp } from '../App';
import { useState } from "react";
import { api } from "../api";
import type {
  OpportunityInput,
  SourceCheckInput,
  TenderOpportunities,
  TenderSources,
} from "../api/types";
import {
  Chip,
  ErrorNotice,
  Kpi,
  Loading,
  dateLabel,
  dateTimeLabel,
  useAction,
  useLoad,
} from "../ui";
import { Kpis } from '../kpis';
import { Named } from '../named';
import { TENDER_PAPER_LABEL, type ProofInput, type TenderPaperKind } from '@prima/core';
import { ProofPicker } from './Proof';

type Opp = TenderOpportunities["rows"][number];

/**
 * Tenders and quotation opportunities found (Fauzan, 4 Nov 2026). The Director Office records what it finds and sets
 * which companies enter; a company may enter one itself, or tell the Director Office about one it found. That only
 * informs the Director Office: no approval is needed.
 */
export function TenderOpportunitiesPanel({
  companyId,
}: {
  companyId?: string;
}) {
  const { data, error } = useLoad(() => api.tenderOpportunities(), []);
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="opportunities" />;
  const doa = data.canAssign;
  const open = data.rows.filter((r) => !r.closed);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Tenders and quotations found (peluang)</h3>
        {data.canRecord && !adding && (
          <button className="btn btn-sm" onClick={() => setAdding(true)}>
            {doa ? "Record what was found" : "Tell the Director Office"}
          </button>
        )}
      </div>
      <Help className="muted small" style={{ margin: "0 0 8px" }}>
        {doa
          ? data.canSetCompanies
            ? "Record each tender or quotation found and set which companies enter it. Companies can also enter one themselves or tell you about one they found; that only informs you."
            : "Record each tender or quotation found (the tender watcher's finds come from Tender sites below). Add the arahan petender you opened: Prima drafts the checklist, you check it, then share the brief. Every company gets the same brief at once and chooses by itself to enter or not; you see each answer."
          : "The Director Office lists what it found and shares a brief with the checklist from the tender instructions. Your company chooses whether to enter, or says why not. You can also enter one yourself, or tell the Director Office about a tender or quotation you found or entered. No approval needed."}
      </Help>
      {doa && (
        <Kpis>
          <Kpi label="Open" value={open.length} />
          <Kpi
            label="Open, no company yet"
            value={open.filter((r) => r.entries.length === 0).length}
            tone={open.some((r) => !r.entries.length) ? "warn" : "ok"}
          />
          <Kpi
            label="Companies told you"
            value={data.rows.reduce((a, r) => a + r.informedByCompany, 0)}
          />
          <Kpi
            label="Open, brief not shared"
            value={open.filter((r) => r.kind === "TENDER" && !r.brief?.shared).length}
          />
        </Kpis>
      )}
      {adding && (
        <RecordForm
          data={data}
          companyId={companyId}
          onDone={() => setAdding(false)}
        />
      )}
      <div className="list">
        {data.rows.length === 0 && (
          <div className="muted">Nothing recorded yet.</div>
        )}
        {data.rows.map((r) => (
          <OppRow key={r.id} r={r} data={data} companyId={companyId} />
        ))}
      </div>
    </section>
  );
}

function OppRow({
  r,
  data,
  companyId,
}: {
  r: Opp;
  data: TenderOpportunities;
  companyId?: string;
}) {
  const act = useAction();
  const [picked, setPicked] = useState<string[]>([]);
  const [pick, setPick] = useState(false);
  const doa = data.canAssign;
  const mine = companyId ? r.canEnter.includes(companyId) : false;
  const companyName = (id: string) =>
    data.companies.find((c) => c.id === id)?.name ?? id;
  return (
    <div
      className="list-item"
      style={{ alignItems: "flex-start", flexDirection: "column", gap: 4 }}
    >
      <div style={{ fontWeight: 600 }}>
        {r.title}{" "}
        <span className="muted small">
          ({r.kind === "TENDER" ? "Tender" : "Quotation"})
        </span>
      </div>
      <div className="muted small">
        {r.buyer}
        {r.ref ? (
          <>
            {" · "}
            <span className="mono">{r.ref}</span>
          </>
        ) : null}
        {" · "}
        {r.channel === "GOVERNMENT" ? "Government" : "Private"} · closes{" "}
        {dateLabel(r.closesOn)}
        {r.closed
          ? " (closed)"
          : r.daysLeft <= 7
            ? ` (${r.daysLeft} day(s) left)`
            : ""}{" "}
        · found via {r.source}
      </div>
      <div className="muted small">
        {r.origin === "DOA"
          ? "Recorded by the Director Office"
          : "A company told the Director Office"}{" "}
        ({r.foundBy}, {dateTimeLabel(r.foundAt)}){r.note ? ` · ${r.note}` : ""}
      </div>
      <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
        {r.entries.length === 0 && (doa || !(r.passes ?? []).length) && (
          <Chip tone={r.closed ? "neutral" : "warn"}>
            {/* A company sees only its own answer, so it is never told about other companies. */}
            {doa ? "No company entering yet" : "Your company has not answered yet"}
          </Chip>
        )}
        {r.entries.map((e) => (
          <Chip
            key={e.companyId}
            tone={e.setBy === "DOA" ? "ok" : "neutral"}
            title={`${e.by}, ${dateTimeLabel(e.at)}${e.note ? `: ${e.note}` : ""}`}
          >
            {e.companyName}: {e.setBy === "DOA" ? "set by DOA" : "own entry"}
          </Chip>
        ))}
      </div>
      {(r.passes ?? []).length > 0 && (
        <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
          {r.passes.map((p) => (
            <Chip key={p.companyId} tone="neutral" title={`${p.by}, ${dateTimeLabel(p.at)}`}>
              {p.companyName}: not entering ({p.reason})
            </Chip>
          ))}
        </div>
      )}
      {doa && r.brief?.shared && data.companyCount > 0 && (
        <div className="muted small">
          Brief shared {dateTimeLabel(r.brief.shared.at)} by {r.brief.shared.by} ·{" "}
          {r.entries.length + (r.passes ?? []).length} of {data.companyCount} companies answered
        </div>
      )}
      <DocLinks docs={r.docLinks ?? []} title="Where to get the tender papers" />
      <BriefPanel r={r} doa={doa} guide={data.tenderGuide} />
      <ErrorNotice error={act.error} />
      {doa && data.canSetCompanies && !r.closed && r.canEnter.length > 0 && !pick && (
        <button className="btn btn-sm" onClick={() => setPick(true)}>
          Set companies to enter
        </button>
      )}
      {doa && pick && (
        <div className="field">
          {r.canEnter.map((c) => (
            <label key={c} className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={picked.includes(c)}
                onChange={(x) =>
                  setPicked(
                    x.target.checked
                      ? [...picked, c]
                      : picked.filter((p) => p !== c),
                  )
                }
              />
              {companyName(c)}
            </label>
          ))}
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !picked.length}
              onClick={async () => {
                if (
                  await act.run(
                    () => api.enterTenderOpportunity(r.id, picked, ""),
                    "Companies set to enter.",
                  )
                ) {
                  setPick(false);
                  setPicked([]);
                }
              }}
            >
              Set them to enter
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setPick(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {!doa && mine && <EnterForm id={r.id} companyId={companyId!} tender={r.kind === 'TENDER'} />}
      {!doa && companyId && (r.canPass ?? []).includes(companyId) && !(r.passes ?? []).some((p) => p.companyId === companyId) && (
        <PassForm id={r.id} companyId={companyId} />
      )}
    </div>
  );
}

/** Document links the tender watcher found (links only; the files stay on the buyer's site). */
function DocLinks({ docs, title }: { docs: { name: string; url: string }[]; title: string }) {
  if (!docs.length) return null;
  return (
    <div className="small" style={{ minWidth: 0, maxWidth: "100%" }}>
      <span className="muted">{title}: </span>
      {docs.map((d, i) => (
        <span key={d.url}>
          {i > 0 ? " · " : ""}
          <a href={d.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}>
            {d.name}
          </a>
        </span>
      ))}
    </div>
  );
}

/**
 * The company enters. Fauzan, 1 Dec 2026: when the company manager enters a tender with a comment, that is also the
 * decision to teruskan, so there is no second step; an admin executive's entry waits for the manager's decision.
 */
function EnterForm({ id, companyId, tender }: { id: string; companyId: string; tender: boolean }) {
  const { me } = useApp();
  const act = useAction();
  const [note, setNote] = useState("");
  const manager = me.user.role === "company_manager" && tender;
  return (
    <div className="field">
      {manager && (
        <Named label="Comment (also your decision to teruskan)">
          <input
            className="input"
            aria-label="Entry comment"
            value={note}
            maxLength={300}
            placeholder="For example: within our area, guards available"
            onChange={(e) => setNote(e.target.value)}
          />
        </Named>
      )}
      <ErrorNotice error={act.error} />
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() =>
          act.run(
            () => api.enterTenderOpportunity(id, [companyId], note),
            manager && note.trim() ? "Entered, teruskan recorded. The Director Office is informed." : "Entered. The Director Office is informed.",
          )
        }
      >
        {manager && note.trim() ? "We are entering this: teruskan" : "We are entering this"}
      </button>
    </div>
  );
}

/** A company says it is not entering, with the reason; the Director Office sees it (Fauzan, 1 Dec 2026). */
function PassForm({ id, companyId }: { id: string; companyId: string }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open)
    return (
      <button className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>
        We are not entering
      </button>
    );
  return (
    <div className="field">
      <Named label="Why not (the Director Office sees this)">
        <input
          className="input"
          value={reason}
          maxLength={300}
          placeholder="For example: outside our area, not enough guards"
          onChange={(e) => setReason(e.target.value)}
        />
      </Named>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || reason.trim().length < 3}
          onClick={() => act.run(() => api.passTenderOpportunity(id, companyId, reason), "Answer sent to the Director Office.")}
        >
          Send answer
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type Facts = NonNullable<NonNullable<Opp["brief"]>["facts"]>;
type Sums = NonNullable<Opp["brief"]>["sums"];
const rm = (x: number) => `RM${x.toLocaleString("en-MY", { maximumFractionDigits: 2 })}`;

/** The tender's facts and the buyer's own figures: budget, ceiling and floor price (Fauzan, 1 Dec 2026). */
function FactsView({ f, sums }: { f: Facts; sums: Sums }) {
  const lines = [
    f.budgetTotal != null ? `Buyer's budget ${rm(f.budgetTotal)}${f.contractMonths ? ` for ${f.contractMonths} months` : ""} (${f.budgetSource})` : "No budget in the papers",
    sums?.perMonth != null ? `about ${rm(sums.perMonth)} a month` : "",
    sums?.perGuardMonth != null ? `about ${rm(sums.perGuardMonth)} per guard a month` : "",
    f.ceilingPrice != null ? `Ceiling price ${rm(f.ceilingPrice)} ${f.priceUnit}` : "",
    f.floorPrice != null ? `Floor price ${rm(f.floorPrice)} ${f.priceUnit}` : "",
    sums?.posts ? `${f.dayPosts ?? 0} day and ${f.nightPosts ?? 0} night post(s)${f.shiftHours ? `, ${f.shiftHours}-hour shifts` : ""}, about ${sums.guards} guards with rest days` : "",
    f.closesAt ? `closes at ${f.closesAt}` : "",
    f.briefingOn ? `briefing ${dateLabel(f.briefingOn)}${f.briefingMandatory ? " (mandatory)" : ""}` : "",
    f.siteVisitOn ? `site visit ${dateLabel(f.siteVisitOn)}${f.siteVisitMandatory ? " (mandatory)" : ""}` : "",
    f.docsBy ? `documents by ${dateLabel(f.docsBy)}` : "",
    f.mofCodes.length ? `MOF ${f.mofCodes.join(", ")}` : "",
    f.kdnArea ? `KDN area ${f.kdnArea}` : "",
    f.bumiputeraOnly ? "Bumiputera only" : "",
  ].filter(Boolean);
  return (
    <div className="small">
      {lines.join(" · ")}
      <div className="muted">The buyer's own figures. Each company works out its own price for its bid.</div>
    </div>
  );
}

/** The Director Office keys in the tender's facts from the papers before sharing. */
function FactsForm({ id, f }: { id: string; f: Facts | null }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const str = (v: number | null | undefined) => (v == null ? "" : String(v));
  const [v, setV] = useState<Record<string, string | boolean>>({
    budgetTotal: str(f?.budgetTotal),
    budgetSource: f?.budgetSource ?? "",
    ceilingPrice: str(f?.ceilingPrice),
    floorPrice: str(f?.floorPrice),
    priceUnit: f?.priceUnit ?? "RM per guard per month",
    contractMonths: str(f?.contractMonths),
    dayPosts: str(f?.dayPosts),
    nightPosts: str(f?.nightPosts),
    shiftHours: str(f?.shiftHours ?? 12),
    closesAt: f?.closesAt ?? "",
    briefingOn: f?.briefingOn ?? "",
    briefingMandatory: f?.briefingMandatory ?? false,
    siteVisitOn: f?.siteVisitOn ?? "",
    siteVisitMandatory: f?.siteVisitMandatory ?? false,
    docsBy: f?.docsBy ?? "",
    mofCodes: (f?.mofCodes ?? []).join(", "),
    kdnArea: f?.kdnArea ?? "",
  });
  if (!open)
    return (
      <button className="btn btn-sm" onClick={() => setOpen(true)}>
        {f ? "Change the tender facts" : "Key in the tender facts (budget, ceiling and floor price)"}
      </button>
    );
  const field = (k: string, label: string, type = "text") => (
    <Named label={label}>
      <input className="input" type={type} value={String(v[k] ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </Named>
  );
  const tick = (k: string, label: string) => (
    <label className="row" style={{ gap: 6 }}>
      <input type="checkbox" checked={!!v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <div className="field">
      {field("budgetTotal", "Buyer's budget for the whole term (RM)", "number")}
      {field("budgetSource", "Where the budget is in the papers")}
      {field("ceilingPrice", "Ceiling price given by the tender", "number")}
      {field("floorPrice", "Floor price given by the tender", "number")}
      {field("priceUnit", "Unit of the ceiling and floor")}
      {field("contractMonths", "Contract months", "number")}
      {field("dayPosts", "Day posts", "number")}
      {field("nightPosts", "Night posts", "number")}
      {field("shiftHours", "Shift hours", "number")}
      {field("closesAt", "Closing time (HH:MM)")}
      {field("briefingOn", "Briefing date", "date")}
      {tick("briefingMandatory", "Briefing is mandatory")}
      {field("siteVisitOn", "Site visit date", "date")}
      {tick("siteVisitMandatory", "Site visit is mandatory")}
      {field("docsBy", "Last day to get the documents", "date")}
      {field("mofCodes", "MOF codes (6 digits, comma between)")}
      {field("kdnArea", "KDN licence area")}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={async () => {
            if (await act.run(() => api.setOpportunityFacts(id, v), "Tender facts saved.")) setOpen(false);
          }}
        >
          Save facts
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const PAPER_KINDS: TenderPaperKind[] = ["ARAHAN", "IKLAN", "TEKNIKAL", "KEWANGAN", "HARGA", "TAKLIMAT", "PINDAAN", "PENGHANTARAN"];

/**
 * The Director Office's tender brief (Fauzan, 1 Dec 2026): the papers it opened, the checklist Prima drafted from the
 * arahan petender and the Director Office checked, shared with every company at once.
 */
function BriefPanel({ r, doa, guide }: { r: Opp; doa: boolean; guide: TenderOpportunities["tenderGuide"] }) {
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<TenderPaperKind>("ARAHAN");
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [shareNote, setShareNote] = useState("");
  const b = r.brief;
  if (!b && !r.canBrief) return null;
  return (
    <div style={{ width: "100%", borderLeft: "3px solid var(--line, #ddd)", paddingLeft: 8 }}>
      <div style={{ fontWeight: 600 }}>
        Tender brief{" "}
        {b?.shared ? <Chip tone="ok">Shared with every company</Chip> : <Chip tone="warn">Not shared yet</Chip>}
      </div>
      {b?.facts && <FactsView f={b.facts} sums={b.sums} />}
      {b && b.papers.length > 0 && (
        <div className="muted small">
          Papers read:{" "}
          {b.papers.map((p) => `${p.name} (${TENDER_PAPER_LABEL[p.kind]}${p.read ? "" : ", not readable: check by eye"})`).join(", ")}
        </div>
      )}
      {b && b.checklist.length > 0 && (
        <ol className="small" style={{ margin: "4px 0", paddingLeft: 20 }}>
          {b.checklist.map((c) => (
            <li key={c.id}>
              {r.canBrief && (
                <input
                  type="checkbox"
                  aria-label={`Remove ${c.label}`}
                  title="Tick to remove"
                  checked={remove.includes(c.id)}
                  onChange={(e) => setRemove(e.target.checked ? [...remove, c.id] : remove.filter((x) => x !== c.id))}
                />
              )}{" "}
              <strong>{c.label}</strong>
              {c.needsDocument ? " (document)" : ""}
              {c.detail ? <span className="muted"> · {c.detail}</span> : null}
              {c.ref ? <span className="muted"> · {c.ref}</span> : null}
            </li>
          ))}
        </ol>
      )}
      {b?.review && (
        <div className="muted small">
          Checked by {b.review.by}, {dateTimeLabel(b.review.at)}: {b.review.note}
        </div>
      )}
      {b?.shared?.note ? <div className="muted small">Note to companies: {b.shared.note}</div> : null}
      {b && guide.length > 0 && (
        <details className="small">
          <summary>Our tender guide (Panduan Kerja Tender): {guide.length} steps every company's bid follows</summary>
          <ul style={{ margin: "4px 0", paddingLeft: 20 }}>
            {guide.map((g) => (
              <li key={g.code + g.label}>
                {g.code} {g.label}
              </li>
            ))}
          </ul>
        </details>
      )}
      {doa && r.canBrief && <FactsForm id={r.id} f={b?.facts ?? null} />}
      <ErrorNotice error={act.error} />
      {doa && r.canBrief && !adding && (
        <button className="btn btn-sm" onClick={() => setAdding(true)}>
          Add tender papers
        </button>
      )}
      {doa && r.canBrief && adding && (
        <div className="field">
          <Named label="Kind of paper">
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as TenderPaperKind)}>
              {PAPER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {TENDER_PAPER_LABEL[k]}
                </option>
              ))}
            </select>
          </Named>
          <ProofPicker site={null} refText="Tender" items={proof} onChange={setProof} documentsOnly required />
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !proof.length}
              onClick={async () => {
                if (await act.run(() => api.addOpportunityPapers(r.id, kind, proof), "Papers read. Check the checklist.")) {
                  setProof([]);
                  setAdding(false);
                }
              }}
            >
              Read the papers
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {doa && r.canBrief && b && b.checklist.length > 0 && (
        <div className="field">
          <Named label="Add a missing item (optional)">
            <input className="input" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
          </Named>
          <Named label="Note on your check">
            <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || note.trim().length < 3}
            onClick={async () => {
              if (
                await act.run(
                  () => api.reviewOpportunityChecklist(r.id, { remove, add: label.trim() ? [{ label }] : [], note }),
                  "Checklist checked.",
                )
              ) {
                setRemove([]);
                setLabel("");
                setNote("");
              }
            }}
          >
            Save my check
          </button>
        </div>
      )}
      {doa && r.canBrief && b?.review && (
        <div className="field">
          <Named label="Note to every company (optional)">
            <input className="input" value={shareNote} maxLength={300} onChange={(e) => setShareNote(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.shareOpportunityBrief(r.id, shareNote), "Shared with every company.")}
          >
            Share with every company
          </button>
        </div>
      )}
    </div>
  );
}

function RecordForm({
  data,
  companyId,
  onDone,
}: {
  data: TenderOpportunities;
  companyId?: string;
  onDone: () => void;
}) {
  const act = useAction();
  const doa = data.canAssign;
  const [f, setF] = useState<OpportunityInput>({
    kind: "TENDER",
    ref: "",
    title: "",
    buyer: "",
    channel: "GOVERNMENT",
    source: "",
    closesOn: "",
    guards: null,
    note: "",
  });
  const [picked, setPicked] = useState<string[]>([]);
  const ownCompany =
    companyId && data.companies.some((c) => c.id === companyId)
      ? companyId
      : data.companies[0]?.id;
  const set = (patch: Partial<OpportunityInput>) => setF({ ...f, ...patch });
  return (
    <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field">
          <span className="label">Kind</span>
          <select
            className="select"
            value={f.kind}
            onChange={(e) =>
              set({ kind: e.target.value as OpportunityInput["kind"] })
            }
          >
            <option value="TENDER">Tender</option>
            <option value="QUOTATION">
              Quotation (sebut harga) or proposal
            </option>
          </select>
        </label>
        <label className="field">
          <span className="label">Government or private</span>
          <select
            className="select"
            value={f.channel}
            onChange={(e) =>
              set({ channel: e.target.value as OpportunityInput["channel"] })
            }
          >
            <option value="GOVERNMENT">Government</option>
            <option value="PRIVATE">Private</option>
          </select>
        </label>
        <label className="field">
          <span className="label">Closes on</span>
          <input
            className="input"
            type="date"
            value={f.closesOn}
            onChange={(e) => set({ closesOn: e.target.value })}
          />
        </label>
      </div>
      <label className="field">
        <span className="label">Title</span>
        <input
          className="input"
          value={f.title}
          onChange={(e) => set({ title: e.target.value })}
          placeholder="e.g. Guarding services, Zone E"
        />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field">
          <span className="label">Buyer or client</span>
          <input
            className="input"
            value={f.buyer}
            onChange={(e) => set({ buyer: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Tender or quotation number</span>
          <input
            className="input"
            value={f.ref}
            onChange={(e) => set({ ref: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Where found</span>
          <input
            className="input"
            value={f.source}
            onChange={(e) => set({ source: e.target.value })}
            placeholder="Portal, client, branch"
          />
        </label>
        <label className="field">
          <span className="label">Guards (if known)</span>
          <input
            className="input"
            type="number"
            min={0}
            value={f.guards ?? ""}
            onChange={(e) =>
              set({
                guards: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        </label>
      </div>
      <label className="field">
        <span className="label">Note</span>
        <input
          className="input"
          value={f.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder="Briefing, site visit, conditions"
        />
      </label>
      {doa && !data.canSetCompanies ? (
        <p className="muted small">
          Shared on the list for every company. Each company chooses whether to enter it.
        </p>
      ) : doa ? (
        <div className="field">
          <span className="label">
            Companies to enter (you can also set them later)
          </span>
          {data.companies.map((c) => (
            <label key={c.id} className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={picked.includes(c.id)}
                onChange={(x) =>
                  setPicked(
                    x.target.checked
                      ? [...picked, c.id]
                      : picked.filter((p) => p !== c.id),
                  )
                }
              />
              {c.name}
            </label>
          ))}
        </div>
      ) : (
        <p className="muted small">
          Your company is entered and the Director Office is informed.
        </p>
      )}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={async () => {
            const input = doa
              ? { ...f, companyIds: picked }
              : { ...f, companyId: ownCompany };
            if (
              await act.run(
                () => api.recordTenderOpportunity(input),
                doa
                  ? "Recorded."
                  : "Recorded. The Director Office is informed.",
              )
            )
              onDone();
          }}
        >
          Save
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Buyer and portal sites the Director Office checks for tenders (Fauzan, 4 Nov 2026). Prima never visits these sites;
 * staff record what they saw. A page that could be read is not proof every tender was seen.
 */
export function TenderSourcesPanel() {
  const { data, error } = useLoad(() => api.tenderSources(), []);
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="tender sites" />;
  const rows = showAll ? data.rows : data.rows.filter((r) => r.active);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Sites to check for tenders</h3>
        {data.canEdit && (
          <div className="row" style={{ gap: 6 }}>
            {data.starterLeft > 0 && (
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  act.run(() => api.loadTenderSourceStarter(), "Sites added.")
                }
              >
                Add the {data.starterLeft} sites from the 4 Nov sweep
              </button>
            )}
            {!adding && (
              <button className="btn btn-sm" onClick={() => setAdding(true)}>
                Add a site
              </button>
            )}
          </div>
        )}
      </div>
      <Help className="muted small" style={{ margin: "0 0 8px" }}>
        Staff check each site and record what they saw. Where the Director
        Office has read a site's terms and allowed it, the tender watcher also
        reads its public pages once a day, lists the guarding notices it finds
        and the papers each notice links to (fixed rules, no AI). Prima never registers, fills
        forms or logs in to these sites. A page that could be read does not
        prove every tender or vendor invitation was seen; a failed or partly
        read page is checked again on the next sweep.
      </Help>
      <Kpis>
        <Kpi label="Sites watched" value={data.summary.watched} />
        <Kpi label="Read by the watcher" value={data.summary.byWatcher} />
        <Kpi
          label="New from the watcher"
          value={data.summary.newFinds}
          tone={data.summary.newFinds ? "warn" : "ok"}
        />
        <Kpi
          label="Due for checking"
          value={data.summary.due}
          tone={data.summary.due ? "warn" : "ok"}
        />
        <Kpi
          label="Vendor login not reached"
          value={data.summary.vendorLimited}
        />
        <Kpi
          label="Partly read"
          value={data.summary.partial}
          tone={data.summary.partial ? "warn" : undefined}
        />
        <Kpi
          label="Could not open"
          value={data.summary.error}
          tone={data.summary.error ? "crit" : undefined}
        />
      </Kpis>
      <ErrorNotice error={act.error} />
      {adding && <AddSource onDone={() => setAdding(false)} />}
      <div className="list">
        {rows.length === 0 && <div className="muted">No sites yet.</div>}
        {rows.map((r) => (
          <SourceRow
            key={r.id}
            r={r}
            canEdit={data.canEdit}
            canAllowWatch={data.canAllowWatch}
            labels={data.statusLabels}
          />
        ))}
      </div>
      {data.rows.some((r) => !r.active) && (
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? "Hide sites no longer watched"
            : "Show sites no longer watched"}
        </button>
      )}
    </section>
  );
}

function SourceRow({
  r,
  canEdit,
  canAllowWatch,
  labels,
}: {
  r: TenderSources["rows"][number];
  canEdit: boolean;
  canAllowWatch: boolean;
  labels: TenderSources["statusLabels"];
}) {
  const [checking, setChecking] = useState(false);
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pages, setPages] = useState("");
  const act = useAction();
  const last = r.checks[0];
  const tone = !last
    ? "warn"
    : last.status === "ERROR"
      ? "crit"
      : last.status === "PARTIAL"
        ? "warn"
        : "ok";
  return (
    <div
      className="list-item"
      style={{ alignItems: "flex-start", flexDirection: "column", gap: 4 }}
    >
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <strong>{r.buyer}</strong>
        <Chip tone={tone}>{r.statusLabel}</Chip>
        {r.due && <Chip tone="warn">{r.why}</Chip>}
        {!r.active && <Chip tone="neutral">Not watched</Chip>}
        {r.watchAllowed && <Chip tone="info">Read by the watcher daily</Chip>}
      </div>
      <div
        className="small"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 2,
          minWidth: 0,
          maxWidth: "100%",
        }}
      >
        {r.urls.map((u) => (
          <a
            key={u}
            href={u}
            target="_blank"
            rel="noopener noreferrer"
            style={{ overflowWrap: "anywhere" }}
          >
            {u}
          </a>
        ))}
      </div>
      {last && (
        <div className="muted small">
          {dateTimeLabel(last.at)} by {last.by}: {last.result}
          {last.found ? ` · ${last.found} found` : ""}
          {last.followUp ? ` · Follow-up: ${last.followUp}` : ""}
        </div>
      )}
      {history &&
        r.checks.slice(1).map((c) => (
          <div key={c.at} className="muted small">
            {dateTimeLabel(c.at)} by {c.by}: {labels[c.status]}. {c.result}
          </div>
        ))}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {canEdit && r.active && !checking && (
          <button className="btn btn-sm" onClick={() => setChecking(true)}>
            Record a check
          </button>
        )}
        {r.checks.length > 1 && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setHistory(!history)}
          >
            {history
              ? "Hide earlier checks"
              : `Earlier checks (${r.checks.length - 1})`}
          </button>
        )}
        {canEdit && !editing && (
          <button className="btn btn-ghost btn-sm" onClick={() => { setPages(r.urls.join("\n")); setEditing(true); }}>
            Change pages
          </button>
        )}
        {canEdit && (
          <button
            className="btn btn-ghost btn-sm"
            disabled={act.busy}
            onClick={() =>
              act.run(
                () => api.updateTenderSource(r.id, { active: !r.active }),
                r.active ? "No longer watched." : "Watched again.",
              )
            }
          >
            {r.active ? "Stop watching" : "Watch again"}
          </button>
        )}
      </div>
      {editing && (
        <div className="field">
          <Named label="Pages to watch on this site (one web address a line, up to 6)">
            <textarea className="input" rows={4} value={pages} onChange={(e) => setPages(e.target.value)} />
          </Named>
          <div className="muted small">A page on a new site needs that site's terms read again before the watcher reads it.</div>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={async () => {
                const urls = pages.split(/\s+/).map((u) => u.trim()).filter(Boolean);
                if (await act.run(() => api.updateTenderSource(r.id, { urls }), "Pages saved.")) setEditing(false);
              }}
            >
              Save pages
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {checking && (
        <CheckForm
          id={r.id}
          labels={labels}
          onDone={() => setChecking(false)}
        />
      )}
      <WatchPanel r={r} canEdit={canEdit} canAllowWatch={canAllowWatch} />
    </div>
  );
}

/**
 * The tender watcher on one site (Marketing item AH11): whether it may read the site, its last run, and the guarding
 * notices it found, each recorded as an opportunity or dropped with the reason.
 */
function WatchPanel({
  r,
  canEdit,
  canAllowWatch,
}: {
  r: TenderSources["rows"][number];
  canEdit: boolean;
  canAllowWatch: boolean;
}) {
  const act = useAction();
  const [allowing, setAllowing] = useState(false);
  const [note, setNote] = useState("");
  const [showDone, setShowDone] = useState(false);
  const finds = r.watchFinds ?? [];
  const open = finds.filter((f) => f.state === "NEW");
  const done = finds.filter((f) => f.state !== "NEW");
  const run = r.watchRuns?.[0];
  return (
    <div style={{ display: "grid", gap: 4, width: "100%" }}>
      {r.watchAllowed && (
        <div className="muted small">
          Watcher allowed by {r.watchAllowed.by},{" "}
          {dateLabel(r.watchAllowed.at.slice(0, 10))}: {r.watchAllowed.note}
          {run
            ? ` · Last run ${dateTimeLabel(run.at)}: ${run.pages.filter((p) => p.outcome === "READ").length} of ${run.pages.length} page(s) read, ${run.fresh} new`
            : " · Not run yet"}
        </div>
      )}
      {open.map((f) => (
        <FindRow key={f.key} sourceId={r.id} f={f} canEdit={canEdit} />
      ))}
      {done.length > 0 && (
        <button
          className="btn btn-ghost btn-sm"
          style={{ justifySelf: "start" }}
          onClick={() => setShowDone(!showDone)}
        >
          {showDone ? "Hide answered finds" : `Answered finds (${done.length})`}
        </button>
      )}
      {showDone &&
        done.map((f) => (
          <div key={f.key} className="muted small">
            {f.state === "RECORDED" ? "Recorded" : "Not for us"}: {f.title}
            {f.answer
              ? ` · ${f.answer.by}${f.answer.note ? `: ${f.answer.note}` : ""}`
              : ""}
          </div>
        ))}
      <ErrorNotice error={act.error} />
      {canAllowWatch && r.active && !r.watchAllowed && !allowing && (
        <button
          className="btn btn-ghost btn-sm"
          style={{ justifySelf: "start" }}
          onClick={() => setAllowing(true)}
        >
          Let the watcher read this site
        </button>
      )}
      {allowing && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <label className="field" style={{ flex: "1 1 260px" }}>
            <span className="label">
              Which of the site's terms did you read, and do they allow
              automatic reading of public pages?
            </span>
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Terms of use page, 23 Nov: no ban on reading public notices"
            />
          </label>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={async () => {
              if (
                await act.run(
                  () => api.setTenderSourceWatch(r.id, { allowed: true, note }),
                  "The watcher will read this site once a day.",
                )
              )
                setAllowing(false);
            }}
          >
            Allow
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setAllowing(false)}
          >
            Cancel
          </button>
        </div>
      )}
      {canAllowWatch && r.watchAllowed && (
        <button
          className="btn btn-ghost btn-sm"
          style={{ justifySelf: "start" }}
          disabled={act.busy}
          onClick={() =>
            act.run(
              () => api.setTenderSourceWatch(r.id, { allowed: false }),
              "The watcher no longer reads this site.",
            )
          }
        >
          Stop the watcher here
        </button>
      )}
    </div>
  );
}

function FindRow({
  sourceId,
  f,
  canEdit,
}: {
  sourceId: string;
  f: NonNullable<TenderSources["rows"][number]["watchFinds"]>[number];
  canEdit: boolean;
}) {
  const act = useAction();
  const [mode, setMode] = useState<"" | "record" | "drop">("");
  const [closesOn, setClosesOn] = useState(f.closesOn ?? "");
  const [channel, setChannel] = useState<"GOVERNMENT" | "PRIVATE">(
    "GOVERNMENT",
  );
  const [kind, setKind] = useState<"TENDER" | "QUOTATION">("TENDER");
  const [note, setNote] = useState("");
  return (
    <div
      className="small"
      style={{
        borderLeft: "3px solid var(--warn, #c80)",
        paddingLeft: 8,
        display: "grid",
        gap: 4,
      }}
    >
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <Chip tone="warn">Found by the watcher</Chip>
        <span style={{ overflowWrap: "anywhere" }}>{f.title}</span>
      </div>
      <div className="muted">
        {f.ref ? `${f.ref} · ` : ""}
        {f.closesOn
          ? `closes ${dateLabel(f.closesOn)}`
          : "closing date not found"}
        {" · "}found {dateTimeLabel(f.foundAt)} ("{f.word}")
        {f.link && (
          <>
            {" · "}
            <a href={f.link} target="_blank" rel="noopener noreferrer">
              Open
            </a>
          </>
        )}
      </div>
      <DocLinks docs={f.docs ?? []} title="Documents the watcher found on the notice" />
      {(f.papers ?? []).length > 0 && (
        <div className="muted small">
          Papers the watcher read: {(f.papers ?? []).map((p) => `${p.name}${p.read ? "" : " (scanned: read by eye)"}`).join(", ")}. Recording it starts the brief with the checklist drafted from them.
        </div>
      )}
      <ErrorNotice error={act.error} />
      {canEdit && !mode && (
        <div className="row" style={{ gap: 6 }}>
          <button className="btn btn-sm" onClick={() => setMode("record")}>
            Record as opportunity
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setMode("drop")}
          >
            Not for us
          </button>
        </div>
      )}
      {mode === "record" && (
        <div
          className="row"
          style={{ gap: 6, flexWrap: "wrap", alignItems: "flex-end" }}
        >
          <label className="field">
            <span className="label">Kind</span>
            <select
              className="select"
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <option value="TENDER">Tender</option>
              <option value="QUOTATION">Quotation</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Government or private</span>
            <select
              className="select"
              value={channel}
              onChange={(e) => setChannel(e.target.value as typeof channel)}
            >
              <option value="GOVERNMENT">Government</option>
              <option value="PRIVATE">Private</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Closes on (check it on the notice)</span>
            <input
              className="input"
              type="date"
              value={closesOn}
              onChange={(e) => setClosesOn(e.target.value)}
            />
          </label>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={async () => {
              if (
                await act.run(
                  () =>
                    api.answerTenderWatchFind(sourceId, f.key, {
                      action: "RECORD",
                      kind,
                      channel,
                      closesOn,
                    }),
                  "Recorded on the opportunities list.",
                )
              )
                setMode("");
            }}
          >
            Record
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setMode("")}>
            Cancel
          </button>
        </div>
      )}
      {mode === "drop" && (
        <div
          className="row"
          style={{ gap: 6, flexWrap: "wrap", alignItems: "flex-end" }}
        >
          <label className="field" style={{ flex: "1 1 240px" }}>
            <span className="label">Reason</span>
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. cleaning only, outside our areas, closed"
            />
          </label>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={async () => {
              if (
                await act.run(
                  () =>
                    api.answerTenderWatchFind(sourceId, f.key, {
                      action: "NOT_FOR_US",
                      note,
                    }),
                  "Dropped.",
                )
              )
                setMode("");
            }}
          >
            Drop it
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setMode("")}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function CheckForm({
  id,
  labels,
  onDone,
}: {
  id: string;
  labels: TenderSources["statusLabels"];
  onDone: () => void;
}) {
  const act = useAction();
  const [f, setF] = useState<SourceCheckInput>({
    status: "CHECKED",
    result: "",
    followUp: "",
    found: 0,
  });
  return (
    <div style={{ display: "grid", gap: 8, width: "100%" }}>
      <label className="field">
        <span className="label">What the check found</span>
        <Select
          className="select"
          value={f.status}
          onChange={(e) =>
            setF({ ...f, status: e.target.value as SourceCheckInput["status"] })
          }
        >
          {(["CHECKED", "VENDOR_LIMITED", "PARTIAL", "ERROR"] as const).map(
            (s) => (
              <option key={s} value={s}>
                {labels[s]}
              </option>
            ),
          )}
        </Select>
      </label>
      <label className="field">
        <span className="label">Result and gaps</span>
        <textarea
          className="textarea"
          value={f.result}
          onChange={(e) => setF({ ...f, result: e.target.value })}
          placeholder="e.g. 6 guarding tenders confirmed from the PDFs; supplier page timed out"
        />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field">
          <span className="label">Tenders found</span>
          <input
            className="input"
            type="number"
            min={0}
            value={f.found}
            onChange={(e) => setF({ ...f, found: Number(e.target.value) || 0 })}
          />
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span className="label">Follow-up</span>
          <input
            className="input"
            value={f.followUp}
            onChange={(e) => setF({ ...f, followUp: e.target.value })}
            placeholder="Confirm registration, certificates, field codes; retry"
          />
        </label>
      </div>
      {f.found > 0 && (
        <p className="muted small">
          Record each tender found in the list above so the companies can enter
          it.
        </p>
      )}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={async () => {
            if (
              await act.run(
                () => api.recordTenderSourceCheck(id, f),
                "Check recorded.",
              )
            )
              onDone();
          }}
        >
          Save check
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function AddSource({ onDone }: { onDone: () => void }) {
  const act = useAction();
  const [buyer, setBuyer] = useState("");
  const [urls, setUrls] = useState("");
  return (
    <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
      <label className="field">
        <span className="label">Buyer or portal</span>
        <input
          className="input"
          value={buyer}
          onChange={(e) => setBuyer(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="label">Web addresses (one per line, https)</span>
        <textarea
          className="textarea"
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
        />
      </label>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={async () => {
            const list = urls.split(/\s+/).filter(Boolean);
            if (
              await act.run(
                () => api.addTenderSource({ buyer, urls: list, note: "" }),
                "Site added.",
              )
            )
              onDone();
          }}
        >
          Add
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
