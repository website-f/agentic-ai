import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

// Ask a colleague on a record (Slack and Salesforce plan, idea 8; Fauzan 12 Dec 2026). Synthetic data only.
const TODAY = '2026-10-26';
const setup = () => {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => myt(TODAY, '10:00')) };
};

describe('Ask a colleague on a record', () => {
  it('names only colleagues who can open the record, and they see it in the bell (never red) until they open it', async () => {
    const { svc } = setup();
    const cm = await svc.user('u-cm-sasa');
    const gm = await svc.user('u-gm-sasa');
    const caseId = 'cs-sasa-c0001';
    const who = await svc.noteColleagues(cm, 'case', caseId);
    expect(who.some((x) => x.id === 'u-gm-sasa')).toBe(true);
    expect(who.some((x) => x.id === 'u-cm-arsh')).toBe(false);
    expect(who.some((x) => x.id === 'u-cm-sasa')).toBe(false);

    // Another company's manager cannot open this case, so cannot be named.
    await expect(svc.addRecordNote(cm, 'case', caseId, { text: 'Can you check?', mentions: ['u-cm-arsh'] })).rejects.toThrow(
      /cannot open this record/,
    );
    await expect(svc.addRecordNote(cm, 'case', caseId, { text: 'x', mentions: ['u-cm-sasa'] })).rejects.toThrow(/yourself/);
    await expect(svc.addRecordNote(cm, 'case', caseId, { text: 'x', mentions: ['a', 'b', 'c', 'd'] })).rejects.toThrow(/at most 3/);
    await expect(svc.addRecordNote(cm, 'case', caseId, { text: '   ' })).rejects.toThrow(/Write/);
    await expect(svc.addRecordNote(cm, 'tender', caseId, { text: 'x' })).rejects.toThrow(/only on clients/);

    const note = await svc.addRecordNote(cm, 'case', caseId, { text: 'Did the client sign the report?', mentions: ['u-gm-sasa'] });
    expect(note.label).toMatch(/^Case /);
    const bell = (await svc.alertItems(gm)).filter((i) => i.tag === 'Colleague asked you');
    expect(bell).toHaveLength(1);
    expect(bell[0].tone).toBe('info');
    expect(bell[0].go).toMatchObject({ view: 'cases', caseId });
    expect((await svc.alertItemsToSend(gm, 'urgent')).some((i) => i.tag === 'Colleague asked you' && i.tone === 'crit')).toBe(false);

    // Opening the notes marks them seen; the bell line goes.
    const read = await svc.recordNotes(gm, 'case', caseId);
    expect(read.notes.map((n) => n.text)).toEqual(['Did the client sign the report?']);
    expect((await svc.alertItems(gm)).some((i) => i.tag === 'Colleague asked you')).toBe(false);

    // A correction is a new note pointing at the first; the first stays as written.
    const fix = await svc.addRecordNote(gm, 'case', caseId, { text: 'Signed on Monday, filed.', fixes: note.id });
    expect(fix.fixes).toBe(note.id);
    expect((await svc.recordNotes(cm, 'case', caseId)).notes.map((n) => n.text)).toEqual([
      'Did the client sign the report?',
      'Signed on Monday, filed.',
    ]);
  });

  it('refuses someone who cannot open the record, on reading and writing', async () => {
    const { svc } = setup();
    const other = await svc.user('u-cm-arsh');
    await expect(svc.recordNotes(other, 'case', 'cs-sasa-c0001')).rejects.toThrow();
    await expect(svc.addRecordNote(other, 'lead', 'lead-co-sasa-1', { text: 'Hello' })).rejects.toThrow();
    await expect(svc.noteColleagues(other, 'client', 'cl-st-sasa-001')).rejects.toThrow();
  });
});
