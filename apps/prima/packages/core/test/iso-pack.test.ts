import { describe, expect, it } from 'vitest';
import {
  CLAUSE_SOURCES,
  ISO_SOURCES,
  MemoryStore,
  PrimaService,
  QMS_STANDARD_CODES,
  RULES,
  WORKFLOW_AREAS,
  WORKFLOW_CATALOGUE,
  allProcedures,
  generateDataset,
  isoPackHtml,
  myt,
  procedureText,
  proceduresHtml,
  type QmsStandardCode,
} from '../src';
import { SCREEN_ROWS } from '../src/screen-guide';
import { starterRequirements } from '../src/quality-seed';

// ISO pack (Fauzan, 2 Dec 2026, decision card "Also add ISO 18788/27001/45001"). Synthetic data only.
const TODAY = '2026-12-02';
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => myt(TODAY, '10:00')) };
};

describe('register: five standards', () => {
  it('the starter list holds ISO 9001, PIKM, ISO 18788, ISO 27001 and ISO 45001 with unique ids and their own editions', () => {
    const rows = starterRequirements({ by: 'Test', byId: 'u-test' }, myt(TODAY, '10:00'));
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.standard))).toEqual(new Set(QMS_STANDARD_CODES));
    const ed = (s: QmsStandardCode) => new Set(rows.filter((r) => r.standard === s).map((r) => r.edition));
    expect(ed('ISO18788')).toEqual(new Set(['2015']));
    expect(ed('ISO27001')).toEqual(new Set(['2022']));
    expect(ed('ISO45001')).toEqual(new Set(['2018']));
    // ISO 18788 rows wait until ACT checks them against the bought standard; the others are clause headings.
    expect(rows.filter((r) => r.standard === 'ISO18788').every((r) => r.placeholder)).toBe(true);
    expect(rows.filter((r) => r.standard === 'ISO27001' || r.standard === 'ISO45001').some((r) => r.placeholder)).toBe(false);
    // Every standard in the rule is a standard Prima knows.
    expect(RULES.quality.value.standards.map((s) => s.code).sort()).toEqual([...QMS_STANDARD_CODES].sort());
  });

  it('every clause mapping names a real starter row and a real source; every source names real workflows', () => {
    const rows = starterRequirements({ by: 'Test', byId: 'u-test' }, myt(TODAY, '10:00'));
    for (const std of QMS_STANDARD_CODES)
      for (const [ref, sources] of Object.entries(CLAUSE_SOURCES[std])) {
        expect(
          rows.some((r) => r.standard === std && r.ref === ref),
          `${std} ${ref}`,
        ).toBe(true);
        for (const s of sources) expect(ISO_SOURCES[s], `${std} ${ref} ${s}`).toBeTruthy();
      }
    const codes = new Set(WORKFLOW_CATALOGUE.map((w) => w.code));
    for (const [id, s] of Object.entries(ISO_SOURCES)) for (const c of s.workflows) expect(codes.has(c), `${id} ${c}`).toBe(true);
    // Most clauses of every standard find their records by themselves.
    for (const std of QMS_STANDARD_CODES) {
      const mine = rows.filter((r) => r.standard === std);
      expect(mine.filter((r) => CLAUSE_SOURCES[std][r.ref]).length / mine.length, std).toBeGreaterThan(0.6);
    }
  });
});

describe('procedures written from the workflows', () => {
  it('one procedure per workflow, every step and its owner kept, rules looked up in Prima', () => {
    const list = allProcedures();
    expect(list.length).toBe(WORKFLOW_CATALOGUE.length);
    expect(list.length).toBeGreaterThan(150);
    expect(new Set(list.map((p) => p.docCode)).size).toBe(list.length);
    const ruleIds = new Set(Object.values(RULES).map((r) => r.id));
    for (const p of list) {
      const w = WORKFLOW_CATALOGUE.find((x) => x.code === p.code)!;
      expect(p.steps.length).toBe(w.steps.length);
      expect(p.docCode).toMatch(/^[A-Z0-9][A-Z0-9-]{1,39}$/);
      expect(WORKFLOW_AREAS.some(([, name]) => name === p.area)).toBe(true);
      expect(procedureText(p).length).toBeLessThanOrEqual(4000);
    }
    // The catalogue's rules are Prima's rules (a renamed rule would show "Rule not found").
    const missing = WORKFLOW_CATALOGUE.flatMap((w) => w.rules).filter((r) => !ruleIds.has(r));
    expect(missing).toEqual([]);
    const ops1 = list.find((p) => p.code === 'OPS-1')!;
    expect(ops1.responsibilities).toContain('Guard');
    const html = proceduresHtml([ops1]);
    expect(html).toContain('SOP-OPS-1');
    expect(html).not.toContain('<script');
  });

  it('every workflow screen in the catalogue and every source screen is a real Prima screen', () => {
    const views = new Set(SCREEN_ROWS.map((r) => r[0] as string));
    const unknown = [...new Set(WORKFLOW_CATALOGUE.flatMap((w) => w.screens))].filter((s) => !views.has(s));
    expect(unknown).toEqual([]);
    // Every record source opens a real screen too.
    expect(
      Object.values(ISO_SOURCES)
        .map((s) => s.screen.view)
        .filter((v) => !views.has(v)),
    ).toEqual([]);
  });
});

describe('ISO pack from the workflow records', () => {
  it('ACT makes a pack for one company: records found per clause, nothing saved, never a compliant statement', async () => {
    const { svc, ds } = fresh();
    const before = JSON.stringify(ds.qmsEntries);
    const act = await svc.user('u-audit');
    const p = await svc.quality.isoPack(act, { companyId: 'co-sasa', from: '2026-01-01', to: TODAY });
    expect(p.companyId).toBe('co-sasa');
    expect(p.from).toBe('2026-01-01');
    expect(new Set(p.clauses.map((c) => c.standard))).toEqual(new Set(QMS_STANDARD_CODES));
    expect(p.totals.withRecords).toBeGreaterThan(20);
    const c85 = p.clauses.find((c) => c.standard === 'ISO9001' && c.ref === '8.5')!;
    expect(c85.found.map((f) => f.source)).toEqual(['instructions', 'roster', 'attendance', 'patrol', 'cases']);
    expect(c85.found.find((f) => f.source === 'roster')!.count).toBeGreaterThan(0);
    expect(c85.procedures.map((x) => x.docCode)).toContain('SOP-OPS-1');
    // Clause states come from the register; Prima's finds never mark anything checked.
    expect(p.clauses.every((c) => c.state !== 'checked' || c.linked.some((l) => l.checked))).toBe(true);
    expect(JSON.stringify(ds.qmsEntries)).toBe(before);
    // People's records are counts only.
    for (const c of p.clauses) for (const f of c.found) if (ISO_SOURCES[f.source].countsOnly) expect(f.samples).toEqual([]);
    const html = isoPackHtml(p);
    expect(html).toContain('ISO evidence pack');
    expect(html).toContain('It is not a statement that the company meets any standard');
    expect(html).not.toMatch(/\bis compliant\b/i);
    expect(p.procedures.length).toBeGreaterThan(20);
  });

  it('one standard only; the period is capped and the end never passes today', async () => {
    const { svc } = fresh();
    const act = await svc.user('u-audit');
    const p = await svc.quality.isoPack(act, { companyId: 'co-sasa', standard: 'ISO27001', to: '2030-01-01' });
    expect(p.clauses.every((c) => c.standard === 'ISO27001')).toBe(true);
    expect(p.to).toBe(TODAY);
    await expect(svc.quality.isoPack(act, { companyId: 'co-sasa', from: '2020-01-01', to: TODAY })).rejects.toThrow(/two years/);
  });

  it('a company manager gets only their own company; guards, officers and admin executives get no pack', async () => {
    const { svc, ds } = fresh();
    const cm = await svc.quality.isoPack(await svc.user('u-cm-sasa'), { companyId: 'co-arsh' });
    expect(cm.companyId).toBe('co-sasa');
    const guard = ds.users.find((u) => u.role === 'guard')!;
    await expect(svc.quality.isoPack(guard)).rejects.toThrow(/Not allowed/);
    await expect(svc.quality.isoPack(await svc.user('u-sv-sasa'))).rejects.toThrow(/Not allowed/);
    await expect(svc.quality.isoPack(await svc.user('u-ae-arsh'))).rejects.toThrow(/Not allowed/);
    const ceo = await svc.quality.isoPack(await svc.user('u-fauzan'), { companyId: 'co-arsh' });
    expect(ceo.companyId).toBe('co-arsh');
  });

  it('a source whose table is not installed shows as not known, never as none', async () => {
    const { ds } = fresh();
    const store = new MemoryStore(ds);
    (store as unknown as { hasTable: (t: string) => Promise<boolean> }).hasTable = async (t) => t !== 'oshAssessments';
    const svc = new PrimaService(store, () => myt(TODAY, '10:00'));
    const p = await svc.quality.isoPack(await svc.user('u-audit'), { companyId: 'co-sasa', standard: 'ISO45001' });
    const osh = p.clauses.find((c) => c.ref === '6.1.2')!.found.find((f) => f.source === 'osh')!;
    expect(osh.count).toBeNull();
    expect(osh.detail).toMatch(/Not known/);
  });
});
