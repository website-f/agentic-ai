// Fail-closed complete-module gate. Old001-only health is intentionally insufficient.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export function requireReleaseMatch(mode, expected, report) {
  const ids = [
    'procurement',
    'rental_corrections',
    'cleanup',
    'metrics',
    'job_email',
    'item_register',
    'item_register_v2',
    'central_admin_walls',
    'central_admin_panel',
    'central_admin_delegations',
    'central_admin_legal_holds',
    'client_codes',
    'company_office',
    'company_run_links',
    'org_links',
    'special_ops',
    'fw_welfare',
    'fw_recruit',
    'fw_recruitment_cost',
    'fw_epf_socso_recharge',
    'pay_formulas',
    'guard_pay',
    'am_extras',
    'cleaning_ops',
    'governance_registers',
    'pdpa_register',
    'quality_compliance',
    'rba_readiness',
    'site_surveys',
    'staff_directory',
    'tender_opportunities',
    'time_slip',
    'speak_up_wall',
  ];
  if (!['deploy', 'rollback'].includes(mode) || !/^[a-f0-9]{64}$/.test(expected ?? '')) throw Error('Release evidence invalid.');
  if (
    report?.version !== 1 ||
    report.expected !== expected ||
    report.ready !== true ||
    report.catalog?.ready !== true ||
    report.catalog?.baseReady !== true ||
    !Array.isArray(report.catalog.codes) ||
    report.catalog.codes.length ||
    !report.catalog.modules ||
    Object.keys(report.catalog.modules).sort().join(',') !== ids.sort().join(',') ||
    ids.some(
      (id) =>
        report.catalog.modules[id]?.ready !== true ||
        !Array.isArray(report.catalog.modules[id].codes) ||
        report.catalog.modules[id].codes.length,
    )
  )
    throw Error('Complete candidate release catalog is not verified; no image change allowed.');
  return { mode, release: expected };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, hash, file] = process.argv.slice(2);
    console.log(JSON.stringify(requireReleaseMatch(mode, hash, JSON.parse(readFileSync(file, 'utf8')))));
  } catch {
    console.error('Complete release verification failed; no image change allowed.');
    process.exitCode = 1;
  }
}
