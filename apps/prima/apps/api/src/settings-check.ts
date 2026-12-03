import { SETTINGS_SHEET, SHEET_RUNTIME_ONLY, type SettingKind, type SheetStage } from './settings-sheet';

/**
 * Start-up check against the settings sheet (Agentic Office P174, 3 Dec 2026; go-live checklist W14 step 2). The server's
 * settings are compared with the column of settings-sheet.ts named by SETTINGS_SHEET_STAGE (office, staging or
 * production). SETTINGS_SHEET_CHECK:
 *   enforce  a switch, secret or ID that differs stops the API with the list of names (values of secrets and IDs are never
 *            shown); a plain setting that differs is logged only;
 *   warn     (the default) every difference is logged and the API starts;
 *   off      no check.
 * A value not recorded in the sheet for that server is not compared.
 */
export interface SheetDiff {
  name: string;
  kind: SettingKind;
  want: string;
  have: string;
}

const STAGES: SheetStage[] = ['office', 'staging', 'production'];

export function settingsDiffs(env: NodeJS.ProcessEnv, stage: SheetStage): SheetDiff[] {
  const out: SheetDiff[] = [];
  for (const r of SETTINGS_SHEET) {
    if (SHEET_RUNTIME_ONLY.has(r.name)) continue;
    const want = r[stage];
    if (want === undefined) continue;
    const raw = (env[r.name] ?? '').trim();
    const masked = r.kind === 'secret' || r.kind === 'id';
    const have = raw === '' ? '<unset>' : masked ? '<set>' : raw;
    const ok = want === '<unset>' ? raw === '' : want === '<set>' ? raw !== '' : !masked && raw === want;
    if (!ok) out.push({ name: r.name, kind: r.kind, want, have });
  }
  return out;
}

export function settingsCheck(env: NodeJS.ProcessEnv = process.env, log: (m: string) => void = (m) => console.warn(m)) {
  const mode = (env.SETTINGS_SHEET_CHECK ?? 'warn').trim().toLowerCase();
  if (!['enforce', 'warn', 'off'].includes(mode)) throw new Error('SETTINGS_SHEET_CHECK must be enforce, warn or off.');
  const stage = (env.SETTINGS_SHEET_STAGE ?? '').trim() as SheetStage;
  if (mode === 'off') return { mode, stage: null, diffs: [] as SheetDiff[] };
  if (!stage) {
    if (mode === 'enforce') throw new Error('SETTINGS_SHEET_CHECK=enforce needs SETTINGS_SHEET_STAGE (office, staging or production).');
    return { mode, stage: null, diffs: [] as SheetDiff[] };
  }
  if (!STAGES.includes(stage)) throw new Error(`SETTINGS_SHEET_STAGE must be one of ${STAGES.join(', ')}.`);
  const diffs = settingsDiffs(env, stage);
  const hard = diffs.filter((d) => d.kind !== 'setting');
  const line = (d: SheetDiff) => `${d.name} (${d.kind}): sheet ${d.want}, server ${d.have}`;
  if (diffs.length) log(`Settings sheet (${stage}): ${diffs.length} difference(s): ${diffs.map(line).join('; ')}`);
  if (mode === 'enforce' && hard.length)
    throw new Error(
      `Settings sheet (${stage}): ${hard.length} switch(es) differ from the sheet: ${hard.map(line).join('; ')}. Change the server back, or write Fauzan's go in apps/api/src/settings-sheet.ts first.`,
    );
  return { mode, stage, diffs };
}
