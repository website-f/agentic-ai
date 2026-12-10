import type { ViewName } from '../App';

/**
 * P177n (Fitri, 7 Dec 2026: "group all the navs ... by modules like HR system, inventory system, IT system ... see the
 * workflow and the navs one by one and group them exactly, so in their home they can see all apps/modules system and can
 * easily do their work within their scope of work based on their staff post"): the proposed Systems design (/prima-new).
 *
 * Every screen of Prima's menu (App.tsx NAV) sits in exactly one business system here. The grouping was checked against
 * the 199 workflows of the workflow catalogue (@prima/core WORKFLOW_CATALOGUE: each workflow's screens) so that a system
 * holds the screens its own workflows pass through:
 *  - HR holds staff records, the guard register (guard leave and discipline, OPS-4, HR-11), org chart and posts (ORG-1..3),
 *    attendance and the staff clock (OPS-1/2/14, ALL-5, HR-6), SOCSO (HR-14);
 *  - Payroll holds every pay run and pay rule (PAY-1..10), with arrival cash (PAY-5);
 *  - Operations holds sites, rosters, duty and cleaning plans, the site device and branches (OPS-1..15, OPS-9);
 *  - Security holds cases, arms and CMS (OPS-3, SO-1..17); Inventory holds items, site stock, assets and vehicles
 *    (PUR-2, AM-1..11, SO-6); Procurement holds buying, store requests and office needs (PUR-1..10, N1);
 *  - Finance (FIN-1..12), Clients and sales (COM-1..13), Compliance and audit (ACT-1..8, INT-1..9, CA-1, CA-6),
 *    Management (CA-2/3/5/7..12, ALL-12/13), IT (IT-1..11, ACC-1), Documents (ALL-10, N2), and the person's own work.
 *
 * This file only places and describes screens. Who may open a screen is still decided by the menu filter in App.tsx and
 * by the server: a person sees a system only when their own menu has at least one of its screens.
 * scripts/systems-catalog.test.mjs checks that every menu screen sits in exactly one system.
 *
 * Text is written in English and Bahasa Melayu ("BM + English" shows the Malay).
 */

export interface Words {
  en: string;
  ms: string;
}

export type SystemId = 'my' | 'hr' | 'pay' | 'fw' | 'ops' | 'security' | 'stock' | 'buy' | 'finance' | 'sales' | 'gov' | 'board' | 'it' | 'docs' | 'more';

/** A page of the Systems design itself (not a Prima screen): opened as #sys/<system>:<page>. */
export type ExtraPageId = 'today' | 'import';

export interface SystemGroup {
  title: Words;
  views: ViewName[];
}

export interface SystemExtra {
  id: ExtraPageId;
  title: Words;
  blurb: Words;
  /** Shown only to people whose menu has one of these screens (the same data, the same server checks). */
  needs: ViewName[];
}

export interface SystemDef {
  id: SystemId;
  title: Words;
  /** One plain line for the system's tile. */
  blurb: Words;
  /** What the system is for, in two or three plain sentences (the system's overview page). */
  about: Words;
  /** "What to do here": short plain steps for someone new. */
  todo: Words[];
  /** The icon's name (SystemIcon in SystemsShell.tsx). */
  icon: string;
  groups: SystemGroup[];
  /** Pages of the Systems design inside this system (HR: who is in today, import clock data). */
  extras?: SystemExtra[];
}

const W = (en: string, ms: string): Words => ({ en, ms });

export const SYSTEMS: SystemDef[] = [
  {
    id: 'my',
    title: W('My work', 'Kerja saya'),
    blurb: W('Your day, your clock, your own records and requests.', 'Hari anda, jam kerja, rekod dan permohonan anda.'),
    about: W(
      'Everything about you: what needs you today, clocking in and out, your details, leave and payslips, your tasks, claims, memos and meetings.',
      'Semua tentang anda: apa yang perlu anda buat hari ini, daftar masuk dan keluar, butiran anda, cuti dan slip gaji, tugasan, tuntutan, memo dan mesyuarat.',
    ),
    todo: [
      W('Start the day on Today: it lists what is waiting for you.', 'Mulakan hari di Hari ini: ia menyenaraikan apa yang menunggu anda.'),
      W('Clock in when you start work and clock out when you finish.', 'Daftar masuk bila mula bekerja dan daftar keluar bila selesai.'),
      W('Apply for leave and see your payslips under My details.', 'Mohon cuti dan lihat slip gaji di Butiran saya.'),
    ],
    icon: 'my',
    groups: [
      { title: W('Today', 'Hari ini'), views: ['home', 'clock', 'work'] },
      { title: W('My records', 'Rekod saya'), views: ['mine', 'claims'] },
      { title: W('Messages and meetings', 'Mesej dan mesyuarat'), views: ['memos', 'meetings', 'handovers', 'assistant'] },
    ],
  },
  {
    id: 'hr',
    title: W('HR', 'HR'),
    blurb: W('Staff, guards, attendance, leave and staff posts.', 'Staf, pengawal, kehadiran, cuti dan jawatan staf.'),
    about: W(
      'People records from joining to leaving: staff and guard files, who reports to whom, each post and its duties, attendance and the staff clock, leave, SOCSO claims and training.',
      'Rekod kakitangan dari masuk hingga keluar: fail staf dan pengawal, siapa melapor kepada siapa, setiap jawatan dan tugasnya, kehadiran dan jam kerja staf, cuti, tuntutan PERKESO dan latihan.',
    ),
    todo: [
      W('Check who is in today: late and not clocked in are shown first.', 'Semak siapa hadir hari ini: lewat dan belum daftar masuk ditunjukkan dahulu.'),
      W('Bring in clock records from another system with Import clock data.', 'Bawa masuk rekod jam dari sistem lain dengan Import data jam.'),
      W('Decide leave, joiners and leavers in the HR monitor.', 'Putuskan cuti, staf masuk dan keluar di Pemantauan HR.'),
    ],
    icon: 'hr',
    groups: [
      { title: W('Staff and guards', 'Staf dan pengawal'), views: ['hr', 'members', 'people', 'staff-directory'] },
      { title: W('Time and attendance', 'Masa dan kehadiran'), views: ['attendance', 'staffclock'] },
      { title: W('Organisation', 'Organisasi'), views: ['orgchart', 'posts', 'postings', 'training'] },
      { title: W('Welfare', 'Kebajikan'), views: ['socso'] },
    ],
    extras: [
      {
        id: 'today',
        title: W('Who is in today', 'Siapa hadir hari ini'),
        blurb: W('Clocked in, late, not in yet and on leave, live.', 'Sudah masuk, lewat, belum masuk dan bercuti, semasa.'),
        needs: ['staffclock'],
      },
      {
        id: 'import',
        title: W('Import clock data', 'Import data jam'),
        blurb: W('Clock records from another system, any columns.', 'Rekod jam dari sistem lain, apa-apa lajur.'),
        needs: ['attendance'],
      },
    ],
  },
  {
    id: 'pay',
    title: W('Payroll', 'Gaji'),
    blurb: W('Pay runs, payslips, contributions, advances and loans.', 'Larian gaji, slip gaji, caruman, pendahuluan dan pinjaman.'),
    about: W(
      'Monthly pay for office staff and guards, the EPF, SOCSO and EIS files, pay formulas and statutory rates, wage advances, loans and arrival cash.',
      'Gaji bulanan staf pejabat dan pengawal, fail KWSP, PERKESO dan SIP, formula gaji dan kadar berkanun, pendahuluan gaji, pinjaman dan wang ketibaan.',
    ),
    todo: [
      W('Prepare the month in Staff payroll or Guard pay, then send it for checking.', 'Sediakan bulan di Gaji staf atau Gaji pengawal, kemudian hantar untuk semakan.'),
      W('Make the contribution files after the pay is approved.', 'Buat fail caruman selepas gaji diluluskan.'),
      W('Check a guard’s pay with the salary calculator before answering a question.', 'Semak gaji pengawal dengan kalkulator gaji sebelum menjawab soalan.'),
    ],
    icon: 'pay',
    groups: [
      { title: W('Pay runs', 'Larian gaji'), views: ['staffpay', 'guardpay', 'contribfiles'] },
      { title: W('Rules and rates', 'Peraturan dan kadar'), views: ['payformulas', 'salarycalc', 'statutory'] },
      { title: W('Advances and loans', 'Pendahuluan dan pinjaman'), views: ['advances', 'loans', 'arrivalcash'] },
    ],
  },
  {
    id: 'fw',
    title: W('Foreign workers', 'Pekerja asing'),
    blurb: W('Permits, passports, hostels and costs.', 'Permit, pasport, asrama dan kos.'),
    about: W(
      'Foreign workers from recruitment to exit: permits and papers, moves between sites, hostels and utility bills, and what each company pays.',
      'Pekerja asing dari pengambilan hingga keluar: permit dan dokumen, pertukaran tapak, asrama dan bil utiliti, dan kos setiap syarikat.',
    ),
    todo: [
      W('Renew permits before they expire: the list shows the nearest first.', 'Baharui permit sebelum tamat: senarai menunjukkan yang terdekat dahulu.'),
      W('Record hostel bills and check-outs in Hostels.', 'Rekod bil asrama dan daftar keluar di Asrama.'),
    ],
    icon: 'fw',
    groups: [{ title: W('Foreign workers', 'Pekerja asing'), views: ['fwm', 'fwcost', 'fwstat', 'hostels'] }],
  },
  {
    id: 'ops',
    title: W('Operations', 'Operasi'),
    blurb: W('Sites, rosters, duty plans and site devices.', 'Tapak, jadual tugas, pelan tugas dan peranti tapak.'),
    about: W(
      'Guarding work at every site: the sites and their posts, weekly and monthly rosters, guard duty and cleaning plans, allowed hours, site surveys, far branches and the site device guards clock in on.',
      'Kerja kawalan di setiap tapak: tapak dan posnya, jadual mingguan dan bulanan, pelan tugas pengawal dan pembersihan, jam dibenarkan, tinjauan tapak, cawangan jauh dan peranti tapak untuk daftar masuk pengawal.',
    ),
    todo: [
      W('Build next week on Roster and publish it.', 'Bina minggu depan di Jadual tugas dan terbitkan.'),
      W('Keep each site’s duty plan up to date.', 'Kemas kini pelan tugas setiap tapak.'),
      W('Ask for extra hours before a site goes over its limit.', 'Mohon jam tambahan sebelum tapak melebihi hadnya.'),
    ],
    icon: 'ops',
    groups: [
      { title: W('Sites', 'Tapak'), views: ['ops', 'sites', 'sitehours', 'surveys', 'device'] },
      { title: W('Rosters and duty', 'Jadual dan tugas'), views: ['roster', 'guardroster', 'duty', 'cleaning'] },
      { title: W('Branches', 'Cawangan'), views: ['branchwork', 'branches'] },
    ],
  },
  {
    id: 'security',
    title: W('Security and CMS', 'Keselamatan dan CMS'),
    blurb: W('Incidents, firearms, CCTV and alarms.', 'Insiden, senjata api, CCTV dan penggera.'),
    about: W(
      'Incidents and complaints from report to close, firearms and vaults, and the CMS control room: alarms, CCTV and each site’s readiness.',
      'Insiden dan aduan dari laporan hingga tutup, senjata api dan bilik kebal, dan bilik kawalan CMS: penggera, CCTV dan kesediaan setiap tapak.',
    ),
    todo: [
      W('Report an incident as soon as it happens, with photos.', 'Laporkan insiden sebaik ia berlaku, dengan gambar.'),
      W('Issue and take back firearms only through Arms control.', 'Keluarkan dan terima balik senjata api hanya melalui Kawalan senjata.'),
    ],
    icon: 'security',
    groups: [
      { title: W('Incidents', 'Insiden'), views: ['cases'] },
      { title: W('Arms and CMS', 'Senjata dan CMS'), views: ['arms', 'cms', 'cmsready'] },
    ],
  },
  {
    id: 'stock',
    title: W('Inventory and assets', 'Inventori dan aset'),
    blurb: W('Items, uniforms, site stock, vehicles and assets.', 'Barang, uniform, stok tapak, kenderaan dan aset.'),
    about: W(
      'Everything the group owns and lends out: equipment and uniforms with their QR codes, stock kept at sites, company vehicles and the assets and properties Asset Management looks after.',
      'Semua yang dimiliki dan dipinjamkan oleh kumpulan: peralatan dan uniform dengan kod QR, stok di tapak, kenderaan syarikat serta aset dan hartanah yang dijaga Pengurusan Aset.',
    ),
    todo: [
      W('Scan an item to see who holds it, or to issue and take it back.', 'Imbas barang untuk melihat siapa memegangnya, atau untuk keluarkan dan terima balik.'),
      W('Count stock on the day it is due, and say why when it does not match.', 'Kira stok pada hari ia perlu, dan nyatakan sebab jika tidak sepadan.'),
    ],
    icon: 'stock',
    groups: [
      { title: W('Equipment', 'Peralatan'), views: ['items', 'sitestock'] },
      { title: W('Vehicles and assets', 'Kenderaan dan aset'), views: ['fleet', 'assets'] },
    ],
  },
  {
    id: 'buy',
    title: W('Procurement', 'Perolehan'),
    blurb: W('Buying, suppliers, the store and requests.', 'Pembelian, pembekal, stor dan permohonan.'),
    about: W(
      'Asking for things and buying them: uniform and site supply requests, purchases from request to delivery, suppliers, the uniform store, and office needs.',
      'Memohon barang dan membelinya: permohonan uniform dan bekalan tapak, pembelian dari permohonan hingga penghantaran, pembekal, stor uniform dan keperluan pejabat.',
    ),
    todo: [
      W('Ask for uniforms and site supplies in Ask for equipment.', 'Mohon uniform dan bekalan tapak di Mohon peralatan.'),
      W('Raise a purchase with its quotes; it goes for approval by amount.', 'Buat pembelian dengan sebut harga; ia dihantar untuk kelulusan mengikut jumlah.'),
    ],
    icon: 'buy',
    groups: [{ title: W('Buying and requests', 'Pembelian dan permohonan'), views: ['equiprequests', 'purchasing', 'requests'] }],
  },
  {
    id: 'finance',
    title: W('Finance', 'Kewangan'),
    blurb: W('Accounts, payments, credit and insurance.', 'Akaun, bayaran, kredit dan insurans.'),
    about: W(
      'Money for each company: payments and their approvals, payment requests, invoices and collections, month-end close, credit between group companies, and insurance policies and claims.',
      'Wang setiap syarikat: bayaran dan kelulusannya, permohonan bayaran, invois dan kutipan, tutup akaun bulanan, kredit antara syarikat kumpulan, serta polisi dan tuntutan insurans.',
    ),
    todo: [
      W('Ask for a payment with its papers; follow its approvals here.', 'Mohon bayaran dengan dokumennya; ikuti kelulusannya di sini.'),
      W('Close the month once every payment is recorded.', 'Tutup bulan selepas semua bayaran direkodkan.'),
    ],
    icon: 'finance',
    groups: [
      { title: W('Money', 'Wang'), views: ['finance', 'payreq', 'credit'] },
      { title: W('Insurance', 'Insurans'), views: ['insurance'] },
    ],
  },
  {
    id: 'sales',
    title: W('Clients and sales', 'Pelanggan dan jualan'),
    blurb: W('Tenders, quotations, clients and contracts.', 'Tender, sebut harga, pelanggan dan kontrak.'),
    about: W(
      'Winning and keeping clients: tenders and quotations, the client list and their contact people, contracts from signing to go-live and renewal.',
      'Mendapat dan mengekalkan pelanggan: tender dan sebut harga, senarai pelanggan dan orang hubungan, kontrak dari tandatangan hingga mula dan pembaharuan.',
    ),
    todo: [
      W('Record each tender as soon as it is found, then follow its checklist.', 'Rekod setiap tender sebaik ditemui, kemudian ikuti senarai semaknya.'),
      W('Start a new site from its contract so the posts and roster follow.', 'Mulakan tapak baharu dari kontraknya supaya pos dan jadual mengikut.'),
    ],
    icon: 'sales',
    groups: [{ title: W('Clients and sales', 'Pelanggan dan jualan'), views: ['commercial', 'marketing', 'clients', 'contracts'] }],
  },
  {
    id: 'gov',
    title: W('Compliance and audit', 'Pematuhan dan audit'),
    blurb: W('Licences, renewals, audits, quality and integrity.', 'Lesen, pembaharuan, audit, kualiti dan integriti.'),
    about: W(
      'Staying licensed and honest: licences and renewals, readiness checks, ACT audit findings, integrity checks, quality, the audit trail and speak-up reports.',
      'Kekal berlesen dan jujur: lesen dan pembaharuan, semakan kesediaan, penemuan audit ACT, semakan integriti, kualiti, jejak audit dan laporan pemberi maklumat.',
    ),
    todo: [
      W('Renew licences before they expire: the nearest dates are shown first.', 'Baharui lesen sebelum tamat: tarikh terdekat ditunjukkan dahulu.'),
      W('Answer each audit finding with what was fixed and the proof.', 'Jawab setiap penemuan audit dengan apa yang dibaiki dan buktinya.'),
    ],
    icon: 'gov',
    groups: [
      { title: W('Licences and readiness', 'Lesen dan kesediaan'), views: ['compliance', 'renewals', 'rba', 'selfaudit'] },
      { title: W('Audit and quality', 'Audit dan kualiti'), views: ['act', 'integrity', 'audit', 'quality', 'grc'] },
    ],
  },
  {
    id: 'board',
    title: W('Management', 'Pengurusan'),
    blurb: W('Dashboards, the Director Office, reports and governance.', 'Papan pemuka, Pejabat Pengarah, laporan dan tadbir urus.'),
    about: W(
      'Running the group: each company at a glance, the company office desks, the Director Office, monthly reports, work KPIs, mandates, registers, the company secretary and PDPA.',
      'Mengurus kumpulan: setiap syarikat sepintas lalu, meja pejabat syarikat, Pejabat Pengarah, laporan bulanan, KPI kerja, mandat, daftar, setiausaha syarikat dan PDPA.',
    ),
    todo: [
      W('Read the group and company dashboards each morning.', 'Baca papan pemuka kumpulan dan syarikat setiap pagi.'),
      W('Send the monthly reports Prima drafts for you, after a check.', 'Hantar laporan bulanan yang Prima sediakan, selepas semakan.'),
    ],
    icon: 'board',
    groups: [
      { title: W('Dashboards and reports', 'Papan pemuka dan laporan'), views: ['overview', 'company', 'reports', 'work-kpi'] },
      { title: W('Offices', 'Pejabat'), views: ['office', 'doa'] },
      { title: W('Governance', 'Tadbir urus'), views: ['governance', 'registers', 'corporate', 'pdpa'] },
    ],
  },
  {
    id: 'it',
    title: W('IT and systems', 'IT dan sistem'),
    blurb: W('IT help, sign-ins, equipment, websites and data.', 'Bantuan IT, log masuk, peralatan, laman web dan data.'),
    about: W(
      'IT help and IT equipment, staff sign-ins and access, shared logins, Microsoft 365 connections, websites, backups, the JA Group app data and data clean-up.',
      'Bantuan dan peralatan IT, log masuk dan akses staf, log masuk kongsi, sambungan Microsoft 365, laman web, sandaran, data aplikasi JA Group dan pembersihan data.',
    ),
    todo: [
      W('Ask IT for help in IT; you confirm when it is fixed.', 'Minta bantuan IT di IT; anda sahkan bila ia selesai.'),
      W('Give a new joiner their sign-in in Accounts and access.', 'Beri staf baharu log masuk di Akaun dan akses.'),
    ],
    icon: 'it',
    groups: [
      { title: W('IT help', 'Bantuan IT'), views: ['it', 'it-procurement', 'it-metrics'] },
      { title: W('Sign-ins and access', 'Log masuk dan akses'), views: ['accounts', 'shared-logins', 'hr-it-intake', 'connections'] },
      { title: W('Systems and data', 'Sistem dan data'), views: ['websites', 'continuity', 'ja', 'jaswitch', 'data-cleanup', 'it-extraction'] },
    ],
  },
  {
    id: 'docs',
    title: W('Documents and guides', 'Dokumen dan panduan'),
    blurb: W('The Library, forms, old files and how-to guides.', 'Pustaka, borang, fail lama dan panduan.'),
    about: W(
      'Company files and how work is done: the Library, forms to hand in, AI reports, records filled from Library papers, old files, and every SOP and workflow step by step.',
      'Fail syarikat dan cara kerja dilakukan: Pustaka, borang untuk dihantar, laporan AI, rekod diisi dari dokumen Pustaka, fail lama, serta setiap SOP dan aliran kerja langkah demi langkah.',
    ),
    todo: [
      W('Look up how a job is done in SOP and workflows.', 'Cari cara sesuatu kerja dilakukan di SOP dan aliran kerja.'),
      W('Keep company files in the Library, not on your own computer.', 'Simpan fail syarikat dalam Pustaka, bukan di komputer sendiri.'),
    ],
    icon: 'docs',
    groups: [
      { title: W('Library', 'Pustaka'), views: ['library', 'forms', 'aireports', 'fromlibrary', 'libanalytics', 'archive'] },
      { title: W('Guides', 'Panduan'), views: ['sop'] },
    ],
  },
];

/** Screens of a person's menu that no system holds yet (none today; the test keeps it so). */
const MORE: SystemDef = {
  id: 'more',
  title: W('More', 'Lain-lain'),
  blurb: W('Other screens.', 'Skrin lain.'),
  about: W('Screens not yet placed in a system.', 'Skrin yang belum diletakkan dalam sistem.'),
  todo: [],
  icon: 'more',
  groups: [],
};

const WHERE = new Map<string, SystemDef>();
for (const s of SYSTEMS) for (const g of s.groups) for (const v of g.views) WHERE.set(v, s);

/** The system a screen sits in (undefined for a screen not placed yet: it shows under "More"). */
export function systemOf(view: string): SystemDef | undefined {
  return WHERE.get(view);
}

export const systemById = (id: string): SystemDef | undefined => (id === 'more' ? MORE : SYSTEMS.find((s) => s.id === id));

export interface PlacedSystem<T> {
  def: SystemDef;
  groups: { title: Words; items: T[] }[];
  items: T[];
  extras: SystemExtra[];
}

/**
 * The systems this person has, in the catalogue's order, each with the screens of their own menu (and nothing else).
 * Screens of the menu that are not placed fall into a last "More" system, so nothing the person has is ever lost.
 */
export function systemsFor<T extends { view: string }>(menu: T[]): PlacedSystem<T>[] {
  const byView = new Map(menu.map((m) => [m.view, m]));
  const has = (v: string) => byView.has(v);
  const out: PlacedSystem<T>[] = [];
  for (const def of SYSTEMS) {
    const groups = def.groups
      .map((g) => ({ title: g.title, items: g.views.map((v) => byView.get(v)).filter((x): x is T => !!x) }))
      .filter((g) => g.items.length);
    const items = groups.flatMap((g) => g.items);
    if (!items.length) continue;
    out.push({ def, groups, items, extras: (def.extras ?? []).filter((e) => e.needs.some(has)) });
  }
  const rest = menu.filter((m) => !WHERE.has(m.view));
  if (rest.length) out.push({ def: MORE, groups: [{ title: MORE.title, items: rest }], items: rest, extras: [] });
  return out;
}

/** Words in the person's language: English, or Malay for "Bahasa Melayu" and "BM + English". */
export function say(w: Words, lang: string): string {
  return lang === 'en' ? w.en : w.ms;
}

/* ---------- Addresses of the Systems design ---------- */

/**
 * #sys is the Systems home, #sys/hr a system's overview, #sys/hr:today one of its own pages. Every other address is a
 * Prima screen as before (#attendance, #hr/leave), so links, bookmarks and the office's sidebar keep working.
 */
export type Place = { kind: 'home' } | { kind: 'system'; id: SystemId; page?: ExtraPageId } | { kind: 'screen' };

export function placeOfHash(hash: string): Place {
  const h = hash.replace(/^#/, '');
  if (h === '' || h === 'sys') return { kind: 'home' };
  const m = /^sys\/([a-z]+)(?::([a-z]+))?$/.exec(h);
  if (m && systemById(m[1])) {
    const page = m[2] === 'today' || m[2] === 'import' ? m[2] : undefined;
    return page ? { kind: 'system', id: m[1] as SystemId, page } : { kind: 'system', id: m[1] as SystemId };
  }
  if (h.startsWith('sys')) return { kind: 'home' };
  return { kind: 'screen' };
}

export function hashOfPlace(p: Place): string {
  if (p.kind === 'home') return '#sys';
  if (p.kind === 'system') return p.page ? `#sys/${p.id}:${p.page}` : `#sys/${p.id}`;
  return '';
}
