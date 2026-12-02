import { isGroupLeader } from './access';
import type { GuideCardSpec, GuideText } from './guide-cards';
import type { User } from './types';

/**
 * The screen map for the guide (Fauzan, 28 Nov 2026: "Make sure the ai guide also knows about all of this. And all of the
 * system"). One card per menu screen: what the screen is for, who it is for, and where to start. The task cards of each
 * department say how to do each job; these cards make sure the guide (the guide panel, Arisha and the Prima helper,
 * which all read guideCardsFor) can name every screen in Prima and send the person to the right one.
 *
 * `roles` copies the menu's own role list in apps/web/src/App.tsx (a test keeps them in step). Some screens are narrowed
 * further by department or post in the menu; the screen and the server check again, so a card never grants anything.
 */

const R: Record<string, User['role']> = { D: 'director', P: 'pwvsb_officer', C: 'company_manager', A: 'admin_exec', S: 'supervisor', G: 'guard', V: 'site_device' };

/** view, name, roles (letters above), purpose EN, purpose BM, who EN, who BM. */
type Row = [string, string, string, string, string, string, string];

export const SCREEN_ROWS: readonly Row[] = Object.freeze([
  ['home', 'Home', 'DCAS', 'Your day: what to do today, alerts and what is waiting for you; a head names who acts for them while away; mandatory leave for money posts.', 'Hari anda: apa perlu dibuat hari ini, amaran dan apa yang menunggu anda; ketua menamakan pemangku semasa tiada; cuti wajib untuk jawatan wang.', 'Everyone with an office or officer sign-in.', 'Semua yang ada log masuk pejabat atau pegawai.'],
  ['sop', 'SOP and workflows', 'DPCASG', 'Every SOP and workflow, step by step, with a link to where each step is done.', 'Setiap SOP dan aliran kerja, langkah demi langkah, dengan pautan ke tempat setiap langkah dibuat.', 'Everyone: read only.', 'Semua orang: baca sahaja.'],
  ['overview', 'Group', 'DP', 'The whole group at a glance: companies, guards, sites, cases and money flags; company status (live, paused, closing) set by the CEO.', 'Seluruh kumpulan sekali pandang: syarikat, pengawal, tapak, kes dan tanda wang; status syarikat (aktif, digantung, ditutup) oleh CEO.', 'Group leaders and central departments.', 'Pimpinan kumpulan dan jabatan pusat.'],
  ['company', 'Company today', 'DCA', "One licensed company's day: sites, attendance, cases, licences and what the company head must do.", 'Hari satu syarikat berlesen: tapak, kehadiran, kes, lesen dan tindakan ketua syarikat.', 'The company head, admin executives and leaders.', 'Ketua syarikat, eksekutif admin dan pimpinan.'],
  ['office', 'Company office', 'DCA', 'The company office desks, each with an owner and a backup; the keys register and lost and found.', 'Meja pejabat syarikat, setiap satu dengan pemilik dan pengganti; daftar kunci dan barang hilang dan dijumpai.', 'The company head and admin executives.', 'Ketua syarikat dan eksekutif admin.'],
  ['sites', 'Sites', 'DPCAS', 'Every client site: posts, guards needed, contract and readiness.', 'Setiap tapak pelanggan: pos, pengawal diperlukan, kontrak dan kesediaan.', 'Operations, company offices and officers.', 'Operasi, pejabat syarikat dan pegawai.'],
  ['roster', 'Roster', 'DPCAS', 'Who guards which post on which shift, with legal checks (age, KDN, CSG).', 'Siapa jaga pos mana pada syif mana, dengan semakan undang-undang (umur, KDN, CSG).', 'OMs, company offices and officers.', 'OM, pejabat syarikat dan pegawai.'],
  ['guardroster', 'Guard roster (engine)', 'DPC', 'Builds a month roster from the rules and shows gaps before publishing.', 'Membina jadual bulanan dari peraturan dan menunjukkan jurang sebelum diterbitkan.', 'Operations and company heads.', 'Operasi dan ketua syarikat.'],
  ['duty', 'Guard duty plans', 'DPCA', 'Duty plans for guard posts: rounds, tasks and proof.', 'Pelan tugas pos pengawal: rondaan, tugas dan bukti.', 'OMs and company offices.', 'OM dan pejabat syarikat.'],
  ['cleaning', 'Cleaning plans', 'DPCA', 'Cleaning day plans, supplies and the monthly client acknowledgement.', 'Pelan harian pembersihan, bekalan dan pengakuan bulanan pelanggan.', 'OMs, the OGM and company offices.', 'OM, OGM dan pejabat syarikat.'],
  ['sitestock', 'Site stock and fittings', 'DP', 'What equipment and fittings each site holds.', 'Peralatan dan kelengkapan yang ada di setiap tapak.', 'Operations and Procurement.', 'Operasi dan Perolehan.'],
  ['people', 'Guards', 'DPCAS', "Guard profiles, leave, training and legal papers.", 'Profil pengawal, cuti, latihan dan dokumen undang-undang.', 'OMs, HR and company offices.', 'OM, HR dan pejabat syarikat.'],
  ['attendance', 'Attendance', 'DPCAS', 'Clock-ins, no-shows and replacements; the PIC alert every 5 minutes until acted on.', 'Rekod masuk, tidak hadir dan pengganti; amaran PIC setiap 5 minit sehingga diambil tindakan.', 'OMs, officers and company offices.', 'OM, pegawai dan pejabat syarikat.'],
  ['cases', 'Cases', 'DPCAS', 'Incidents and reports with photo proof, escalated up the ladder.', 'Insiden dan laporan dengan bukti foto, dinaikkan mengikut tangga.', 'Officers, OMs and up.', 'Pegawai, OM dan ke atas.'],
  ['compliance', 'Licences', 'DPCA', 'Company licences and renewals (KDN and others) with due dates.', 'Lesen syarikat dan pembaharuan (KDN dan lain-lain) dengan tarikh tamat.', 'Company offices, Central Admin and leaders.', 'Pejabat syarikat, Pentadbiran Pusat dan pimpinan.'],
  ['selfaudit', 'Yearly self-audit', 'DPCA', "Each client's requirements and the yearly self-audit against them.", 'Keperluan setiap pelanggan dan audit kendiri tahunan.', 'Company offices and ACT.', 'Pejabat syarikat dan ACT.'],
  ['rba', 'RBA readiness', 'DPCA', 'Readiness for the Responsible Business Alliance code: committee, traces and ethics declarations.', 'Kesediaan kod RBA: jawatankuasa, jejak dan akuan etika.', 'Company offices and leaders.', 'Pejabat syarikat dan pimpinan.'],
  ['commercial', 'Tenders & quotes', 'DPCA', 'Tenders and quotations: checklist, files, sign-offs and the submission slip.', 'Tender dan sebut harga: senarai semak, fail, tandatangan dan slip penghantaran.', 'Company offices, the Director Office and leaders.', 'Pejabat syarikat, Pejabat Pengarah dan pimpinan.'],
  ['ops', 'Regional ops', 'DP', 'Regions, OMs and patrolling officers: spans, coverage and escalations.', 'Wilayah, OM dan pegawai peronda: liputan dan peningkatan kes.', 'Operations leaders.', 'Pimpinan operasi.'],
  ['hr', 'HR monitor', 'DP', 'Office staff HR: hiring, leave, claims, training, appraisal, discipline and movements.', 'HR staf pejabat: pengambilan, cuti, tuntutan, latihan, penilaian, disiplin dan pergerakan.', 'HR and the HR Director.', 'HR dan Pengarah HR.'],
  ['insurance', 'Insurance', 'DPCA', 'Insurance policies, premiums, renewals and claims.', 'Polisi insurans, premium, pembaharuan dan tuntutan.', 'Company offices, Finance and leaders.', 'Pejabat syarikat, Kewangan dan pimpinan.'],
  ['arms', 'Arms control', 'DPCSA', 'Firearms, vaults, issue and return, armed jobs and police help.', 'Senjata api, bilik kebal, keluar dan pulang, tugas bersenjata dan bantuan polis.', 'Arms Control, company heads and armed officers.', 'Kawalan Senjata, ketua syarikat dan pegawai bersenjata.'],
  ['cms', 'CMS', 'DP', 'The 24/7 command centre: alarms, dispatches and the roster of seats.', 'Pusat kawalan 24/7: penggera, penghantaran dan jadual tempat duduk.', 'CMS staff and Arms Control.', 'Staf CMS dan Kawalan Senjata.'],
  ['cmsready', 'CMS site readiness', 'DPCAS', 'Whether a site is ready to be watched by the CMS: contacts, devices and tests.', 'Sama ada tapak sedia dipantau CMS: kenalan, peranti dan ujian.', 'Company offices, officers and CMS.', 'Pejabat syarikat, pegawai dan CMS.'],
  ['audit', 'Audit trail', 'DPC', 'Who did what and when, for the records you may see.', 'Siapa buat apa dan bila, untuk rekod yang anda boleh lihat.', 'Leaders, ACT and company heads.', 'Pimpinan, ACT dan ketua syarikat.'],
  ['device', 'Site device', 'V', 'The shared site phone: clock-in, post log, gate log and site tasks.', 'Telefon tapak bersama: rekod masuk, log pos, log pintu dan tugas tapak.', 'The site device only.', 'Peranti tapak sahaja.'],
  ['doa', 'Director Office', 'DP', 'Tender protocol, weekly and monthly reports, meetings, minutes and deadlines.', 'Protokol tender, laporan mingguan dan bulanan, mesyuarat, minit dan tarikh akhir.', 'The Director Office and leaders.', 'Pejabat Pengarah dan pimpinan.'],
  ['marketing', 'Marketing', 'DP', 'The central tender desk: prepares and lodges tenders in each company\'s name.', 'Meja tender pusat: menyediakan dan menghantar tender atas nama setiap syarikat.', 'Marketing and leaders.', 'Pemasaran dan pimpinan.'],
  ['reports', 'Reports', 'DPCA', 'Monthly reports Prima makes on the 1st; the owner checks, adds and sends.', 'Laporan bulanan yang Prima buat pada 1hb; pemilik menyemak, menambah dan menghantar.', 'Report owners and the Director Office.', 'Pemilik laporan dan Pejabat Pengarah.'],
  ['surveys', 'Site survey', 'DPCAS', 'Surveys of new or changing sites with photos, reviewed before a quote.', 'Tinjauan tapak baharu atau berubah dengan foto, disemak sebelum sebut harga.', 'Operations and company offices.', 'Operasi dan pejabat syarikat.'],
  ['meetings', 'Meetings', 'DPCA', 'Meetings with an agenda, pre-briefing, minutes and actions.', 'Mesyuarat dengan agenda, taklimat awal, minit dan tindakan.', 'Every office sign-in.', 'Semua log masuk pejabat.'],
  ['mine', 'Duty', 'GSDPCA', 'Your own duty, leave and pay view (view only for guards and officers).', 'Tugas, cuti dan gaji anda sendiri (lihat sahaja untuk pengawal dan pegawai).', 'Guards, officers and staff, for themselves.', 'Pengawal, pegawai dan staf, untuk diri sendiri.'],
  ['clock', 'Clock', 'DPCAS', 'Clock in and out at a site.', 'Rekod masuk dan keluar di tapak.', 'Officers and office staff at a site.', 'Pegawai dan staf pejabat di tapak.'],
  ['staffclock', 'Staff clock', 'DPC', 'Office staff clock with photo or face and location while clocked in.', 'Jam staf pejabat dengan foto atau wajah dan lokasi semasa bekerja.', 'Office staff and their heads.', 'Staf pejabat dan ketua mereka.'],
  ['work', 'Work', 'DPCAS', 'Your tasks with due dates and proof, check-ins, 1:1s, help requests and manager readjustments.', 'Tugas anda dengan tarikh dan bukti, daftar masuk, 1:1, minta bantuan dan pelarasan pengurus.', 'Office staff and their managers.', 'Staf pejabat dan pengurus mereka.'],
  ['branchwork', 'Far branches', 'DPCA', 'Checklists, scorecards and visits for branches far from the office.', 'Senarai semak, kad skor dan lawatan untuk cawangan jauh.', 'Branch managers and company heads.', 'Pengurus cawangan dan ketua syarikat.'],
  ['fwm', 'Foreign workers', 'DPC', 'Foreign worker permits, renewals, recruitment and checks.', 'Permit pekerja asing, pembaharuan, pengambilan dan semakan.', 'FWM and company heads.', 'FWM dan ketua syarikat.'],
  ['socso', 'SOCSO claims', 'DPCAS', 'SOCSO claims step by step, rehab and restrictions.', 'Tuntutan PERKESO langkah demi langkah, pemulihan dan sekatan.', 'HR, company offices and officers.', 'HR, pejabat syarikat dan pegawai.'],
  ['fwcost', 'Recruitment cost', 'DPC', 'What each foreign worker\'s recruitment cost and how it is charged.', 'Kos pengambilan setiap pekerja asing dan cara ia dicaj.', 'FWM, Finance and company heads.', 'FWM, Kewangan dan ketua syarikat.'],
  ['fwstat', 'Nepali EPF/SOCSO', 'DPCA', 'EPF and SOCSO for Nepali workers and the recharge between companies.', 'KWSP dan PERKESO pekerja Nepal dan caj semula antara syarikat.', 'FWM, Finance and company offices.', 'FWM, Kewangan dan pejabat syarikat.'],
  ['hostels', 'Hostels', 'DPCA', 'Hostel places, moves, bills and checks.', 'Tempat asrama, pindahan, bil dan pemeriksaan.', 'FWM and company offices.', 'FWM dan pejabat syarikat.'],
  ['claims', 'Claims', 'DPCA', 'Staff claims (medical, optical, travel) with receipts and approvals.', 'Tuntutan staf (perubatan, optik, perjalanan) dengan resit dan kelulusan.', 'Office staff and approvers.', 'Staf pejabat dan pelulus.'],
  ['pdpa', 'PDPA', 'DP', 'Personal data: consents, requests, the register and breaches.', 'Data peribadi: persetujuan, permintaan, daftar dan pelanggaran.', 'The PDPA officer and the Operations Director.', 'Pegawai PDPA dan Pengarah Operasi.'],
  ['clients', 'Clients', 'DPCAS', 'Client board: onboarding, requests, reports, complaints, renewals and billing.', 'Papan pelanggan: penerimaan, permintaan, laporan, aduan, pembaharuan dan bil.', 'The COO, company offices and OMs.', 'COO, pejabat syarikat dan OM.'],
  ['requests', 'Requests', 'DPCA', 'Office expenses and site supplies requests, approved up the line.', 'Perbelanjaan pejabat dan permohonan bekalan tapak, diluluskan mengikut barisan.', 'Company offices, OMs and approvers.', 'Pejabat syarikat, OM dan pelulus.'],
  ['payreq', 'Payment requests', 'DPC', 'Payment requests to Finance, with papers and approvals.', 'Permintaan bayaran kepada Kewangan, dengan dokumen dan kelulusan.', 'Company heads and Finance.', 'Ketua syarikat dan Kewangan.'],
  ['fleet', 'Vehicles', 'DPCA', 'Vehicles, bookings, fuel cards, fill-ups and work.', 'Kenderaan, tempahan, kad minyak, isian dan kerja.', 'Transport and vehicle users.', 'Pengangkutan dan pengguna kenderaan.'],
  ['ja', 'JA app data', 'DPCAS', 'What comes from the JA Group app (guards, patrol, attendance, pay).', 'Data dari aplikasi JA Group (pengawal, rondaan, kehadiran, gaji).', 'Operations and company offices.', 'Operasi dan pejabat syarikat.'],
  ['jaswitch', 'Switch from JA', 'DPC', 'Moving work from the JA app into Prima: imports and decisions.', 'Memindahkan kerja dari aplikasi JA ke Prima: import dan keputusan.', 'Leaders and company heads.', 'Pimpinan dan ketua syarikat.'],
  ['assets', 'Asset Management', 'DP', 'Rental units, resorts, orchards, the training facility, works and rent.', 'Unit sewa, resort, dusun, pusat latihan, kerja dan sewa.', 'Asset Management and Finance.', 'Pengurusan Aset dan Kewangan.'],
  ['contracts', 'Contracts', 'DPCA', 'Client contracts, reviews, variations and renewals.', 'Kontrak pelanggan, semakan, variasi dan pembaharuan.', 'Company offices, operations and leaders.', 'Pejabat syarikat, operasi dan pimpinan.'],
  ['branches', 'Branches', 'DPCA', 'Branches under a licensed company: agreements, settlements and checks.', 'Cawangan di bawah syarikat berlesen: perjanjian, penyelesaian dan semakan.', 'Branch managers, company heads and Finance.', 'Pengurus cawangan, ketua syarikat dan Kewangan.'],
  ['finance', 'Finance', 'DP', 'Payments, month close, packs, SST, e-Invoice, collections and controls.', 'Bayaran, tutup bulan, pek, SST, e-Invois, kutipan dan kawalan.', 'Finance and leaders.', 'Kewangan dan pimpinan.'],
  ['credit', 'PWVSB credit', 'DPC', 'PWVSB lending to group companies: checks, decisions and repayments.', 'Pinjaman PWVSB kepada syarikat kumpulan: semakan, keputusan dan bayaran balik.', 'The credit officer, Finance and company heads.', 'Pegawai kredit, Kewangan dan ketua syarikat.'],
  ['grc', 'Speak up and assurance', 'GSDPCA', 'Speak up safely, gifts, OSH and risk checks.', 'Bersuara dengan selamat, hadiah, KKP dan semakan risiko.', 'Everyone; the cases go only to their named handlers.', 'Semua; kes hanya kepada pengendali yang dinamakan.'],
  ['act', 'ACT', 'DPC', 'Audit, compliance and transformation: findings, audits, timings and investigations.', 'Audit, pematuhan dan transformasi: penemuan, audit, masa dan siasatan.', 'ACT and the people a finding names.', 'ACT dan orang yang dinamakan dalam penemuan.'],
  ['payformulas', 'Pay formulas', 'DP', 'Pay formulas and pay law settings, decided and kept by date.', 'Formula gaji dan tetapan undang-undang gaji, diputuskan dan disimpan mengikut tarikh.', 'Finance, HR and leaders.', 'Kewangan, HR dan pimpinan.'],
  ['sitehours', 'Site man-hours', 'DPCA', 'Man-hours per site and approval of extra hours.', 'Jam kerja setiap tapak dan kelulusan jam tambahan.', 'Operations and company offices.', 'Operasi dan pejabat syarikat.'],
  ['salarycalc', 'Salary calculator', 'DP', 'Works out a guard\'s pay from the formulas, to check a figure.', 'Mengira gaji pengawal dari formula, untuk menyemak angka.', 'Finance, HR and leaders.', 'Kewangan, HR dan pimpinan.'],
  ['governance', 'Mandates', 'DPC', 'Board mandates and management agreements.', 'Mandat lembaga dan perjanjian pengurusan.', 'Leaders and company heads.', 'Pimpinan dan ketua syarikat.'],
  ['corporate', 'Company secretary', 'DPCA', 'SSM filings, board changes and company files.', 'Pemfailan SSM, perubahan lembaga dan fail syarikat.', 'Central Admin, the company secretary and company offices.', 'Pentadbiran Pusat, setiausaha syarikat dan pejabat syarikat.'],
  ['renewals', 'Renewals', 'DPCA', 'Everything that must be renewed, with the steps and dates.', 'Semua yang perlu diperbaharui, dengan langkah dan tarikh.', 'Central Admin and company offices.', 'Pentadbiran Pusat dan pejabat syarikat.'],
  ['purchasing', 'Procurement', 'DPCA', 'Purchase requests, three quotes, suppliers and stock.', 'Permohonan pembelian, tiga sebut harga, pembekal dan stok.', 'Procurement, requesters and approvers.', 'Perolehan, pemohon dan pelulus.'],
  // Office (Agentic Office) screens in the office menu (P121, P128, P134): one card each, roles as App.tsx NAV.
  ['equiprequests', 'Ask for equipment', 'DPCA', 'Ask for a uniform, a phone, a laptop or other equipment and follow it to delivery.', 'Minta pakaian seragam, telefon, komputer riba atau peralatan lain dan ikuti sehingga diterima.', 'Every office account; the store and the approvers act on it.', 'Setiap akaun pejabat; stor dan pelulus bertindak.'],
  ['items', 'Items and equipment', 'GSDPCA', 'Items issued to you or your site, returns and handovers.', 'Barang yang dikeluarkan kepada anda atau tapak anda, pemulangan dan serahan.', 'Everyone holding company items.', 'Semua yang memegang barang syarikat.'],
  ['it-extraction', 'AI data preview', 'DP', 'A preview of what an AI reader would take from IT records; off until switched on.', 'Pratonton apa yang pembaca AI akan ambil dari rekod IT; mati sehingga dihidupkan.', 'IT and the CEO.', 'IT dan CEO.'],
  ['connections', 'Connections', 'DPCA', 'Outlook, Teams and SharePoint connections; nothing is connected until verified.', 'Sambungan Outlook, Teams dan SharePoint; tiada yang disambung sehingga disahkan.', 'IT and office staff.', 'IT dan staf pejabat.'],
  ['continuity', 'Continuity', 'DP', 'Business continuity plans, critical roles and drills.', 'Pelan kesinambungan perniagaan, peranan kritikal dan latihan.', 'Central Admin and leaders.', 'Pentadbiran Pusat dan pimpinan.'],
  ['it', 'IT', 'DPCA', 'IT help requests, devices, domains, websites and onboarding.', 'Permintaan bantuan IT, peranti, domain, laman web dan penyertaan.', 'Everyone asks; IT does the work and the IT Manager checks it.', 'Semua boleh minta; IT buat kerja dan Pengurus IT menyemak.'],
  ['it-procurement', 'IT purchase fulfilment', 'DP', 'IT purchases from approval to delivery.', 'Pembelian IT dari kelulusan hingga penghantaran.', 'IT and the COO.', 'IT dan COO.'],
  ['work-kpi', 'Work KPIs', 'DPC', 'Speed and quality of work from arrival to done, per workflow.', 'Kepantasan dan kualiti kerja dari tiba hingga selesai, setiap aliran kerja.', 'Managers and leaders.', 'Pengurus dan pimpinan.'],
  ['it-metrics', 'Workflow time & quality', 'DPCA', 'How long each step of a workflow takes and where it waits.', 'Berapa lama setiap langkah aliran kerja dan di mana ia menunggu.', 'Managers and the people in the workflow.', 'Pengurus dan orang dalam aliran kerja.'],
  ['staff-directory', 'Staff directory', 'DP', 'Every staff record for HR, the HR Director, the CEO and IT.', 'Semua rekod staf untuk HR, Pengarah HR, CEO dan IT.', 'HR, the HR Director, the CEO and IT.', 'HR, Pengarah HR, CEO dan IT.'],
  ['members', 'Members and organization', '', 'Everyone who signs in, their role and company, companies and departments (opened from the office).', 'Semua yang log masuk, peranan dan syarikat mereka, syarikat dan jabatan (dibuka dari pejabat).', 'The office owner and administrators.', 'Pemilik dan pentadbir pejabat.'],
  ['library', 'Library', '', 'Every company file and document: folders, upload, search inside files, documents, templates and packs (kept in the office’s file store).', 'Setiap fail dan dokumen syarikat: folder, muat naik, cari dalam fail, dokumen, templat dan pek (disimpan dalam storan fail pejabat).', 'Everyone with the Agentic Office.', 'Semua yang ada Agentic Office.'],
  ['forms', 'Forms', '', 'Forms to hand in by a deadline: download the blank, hand it in, see who handed in.', 'Borang untuk dihantar sebelum tarikh akhir: muat turun borang kosong, hantar, lihat siapa sudah hantar.', 'Everyone the office gives Forms; managers add forms.', 'Semua yang diberi Borang oleh pejabat; pengurus menambah borang.'],
  ['aireports', 'AI reports', '', 'Reports your AI team wrote up: summaries and tables to sort and download.', 'Laporan yang ditulis oleh pasukan AI anda: ringkasan dan jadual untuk diisih dan dimuat turun.', 'Everyone with the Agentic Office.', 'Semua yang ada Agentic Office.'],
  ['fromlibrary', 'From the Library', '', 'Library files that look like records (licences, insurance, vehicle and staff papers, contracts, forms): Prima fills the record’s own form from the paper for you to check and save.', 'Fail Pustaka yang kelihatan seperti rekod (lesen, insurans, kertas kenderaan dan staf, kontrak, borang): Prima mengisi borang rekod itu daripada kertas untuk anda semak dan simpan.', 'Everyone with the Library; only a record’s keepers save it.', 'Semua yang ada Pustaka; hanya penyimpan rekod itu boleh menyimpan.'],
  ['orgchart', 'Org chart', 'DPCAS', 'Who reports to whom; heads put staff under them.', 'Siapa melapor kepada siapa; ketua meletakkan staf di bawah mereka.', 'Every office sign-in sees their own line; HR and leaders see all.', 'Semua log masuk pejabat melihat barisan sendiri; HR dan pimpinan melihat semua.'],
  ['posts', 'Staff posts', 'DPCA', 'Every post (jawatan), who fills it, who it reports to, what it must do and approve.', 'Setiap jawatan, siapa mengisinya, melapor kepada siapa, apa tugas dan kelulusannya.', 'Every office sign-in; the CoS, DCoS or CEO sets posts.', 'Semua log masuk pejabat; CoS, DCoS atau CEO menetapkan jawatan.'],
  ['training', 'Train my team', 'DPCA', "Coach the people under you on their post's lines in three signed steps, hand over a post, and follow the 90-day new manager track.", 'Latih orang di bawah anda mengikut tugas jawatan mereka dalam tiga langkah bertandatangan, serah jawatan, dan ikut trek pengurus baharu 90 hari.', 'Anyone with staff under them, their own manager, the HR Director and the CEO.', 'Sesiapa yang ada staf di bawahnya, pengurus mereka, Pengarah HR dan CEO.'],
  ['accounts', 'Accounts and access', 'DP', 'Sign-ins and company access: IT or HR prepares, the HR Director or the CEO approves.', 'Log masuk dan akses syarikat: IT atau HR menyediakan, Pengarah HR atau CEO meluluskan.', 'IT, HR, the HR Director and the CEO.', 'IT, HR, Pengarah HR dan CEO.'],
  ['archive', 'Old files and data', 'DPCAS', 'Old records and files for your own unit, kept and found again.', 'Rekod dan fail lama untuk unit anda, disimpan dan dicari semula.', 'Every office staff member, for their own unit.', 'Setiap staf pejabat, untuk unit sendiri.'],
  ['data-cleanup', 'Data clean-up', 'DPCA', 'Finds records to fix (gaps, duplicates); each fix is made on its own screen.', 'Mencari rekod untuk dibetulkan (kosong, berganda); setiap pembetulan di skrin sendiri.', 'Record keepers in each unit.', 'Penyimpan rekod setiap unit.'],
  ['integrity', 'Integrity checks', 'DPCA', 'Checks against ways to fool Prima: bank results, real-person checks, callbacks, second persons.', 'Semakan terhadap cara menipu Prima: keputusan bank, semakan orang sebenar, panggilan semula, orang kedua.', 'The people each check names, and leaders.', 'Orang yang dinamakan setiap semakan, dan pimpinan.'],
  ['assistant', 'Helper', 'DPCAS', 'Type what you need; the helper fills the job\'s form and sends only when you press Send.', 'Taip apa yang anda perlu; pembantu mengisi borang dan menghantar hanya apabila anda tekan Hantar.', 'Office staff and officers.', 'Staf pejabat dan pegawai.'],
  ['shared-logins', 'Shared logins', 'DPCA', 'The list of shared portal logins and who holds them (never the passwords).', 'Senarai log masuk portal bersama dan siapa memegangnya (bukan kata laluan).', 'Company offices and leaders.', 'Pejabat syarikat dan pimpinan.'],
  ['websites', 'Websites', 'DPCA', 'Group websites: pages, requests and the register.', 'Laman web kumpulan: halaman, permintaan dan daftar.', 'IT and website owners.', 'IT dan pemilik laman web.'],
  ['staffpay', 'Staff payroll', 'DPCA', 'Office staff pay: HR prepares, the CoS then the COO approve, the Vice Chairman consents to amounts; fixes after payday and the yearly pay review.', 'Gaji staf pejabat: HR menyediakan, CoS kemudian COO meluluskan, Naib Pengerusi bersetuju jumlah; pembetulan selepas hari gaji dan semakan gaji tahunan.', 'HR, the CoS, the COO and staff for their own payslip.', 'HR, CoS, COO dan staf untuk slip gaji sendiri.'],
  ['contribfiles', 'Contribution files', 'DP', 'Upload a salary sheet: Prima works out EPF, SOCSO, EIS and LINDUNG for each person and makes the KWSP and PERKESO files. Once processed, a file is locked: view, download and submit only.', 'Muat naik helaian gaji: Prima mengira KWSP, PERKESO, SIP dan LINDUNG setiap orang dan menyediakan fail KWSP dan PERKESO. Selepas diproses, fail dikunci: lihat, muat turun dan hantar sahaja.', 'HR and Finance at the group office.', 'HR dan Kewangan di pejabat kumpulan.'],
  ['guardpay', 'Guard pay', 'DPC', 'Guard pay runs (trial only): prepared, checked and approved.', 'Larian gaji pengawal (percubaan sahaja): disediakan, disemak dan diluluskan.', 'Pay preparers, the COO and Finance.', 'Penyedia gaji, COO dan Kewangan.'],
  ['advances', 'Wage advances', 'DP', 'Guard wage advances and their approval.', 'Pendahuluan gaji pengawal dan kelulusannya.', 'Finance and the COO.', 'Kewangan dan COO.'],
  ['statutory', 'Statutory rates', 'DP', 'EPF, SOCSO, EIS and PCB tables used by pay.', 'Jadual KWSP, PERKESO, SIP dan PCB untuk gaji.', 'Finance and HR.', 'Kewangan dan HR.'],
  ['arrivalcash', 'Arrival cash', 'DP', 'Cash given to new foreign workers on arrival, recorded and recovered.', 'Wang tunai kepada pekerja asing baharu semasa tiba, direkod dan dipulihkan.', 'Finance and FWM.', 'Kewangan dan FWM.'],
  ['loans', 'Advances and loans', 'DP', 'Staff and guard loans and advances, with repayments.', 'Pinjaman dan pendahuluan staf dan pengawal, dengan bayaran balik.', 'Finance and the approvers.', 'Kewangan dan pelulus.'],
  ['memos', 'Memos', 'GSDPCA', 'Memos to read and acknowledge; the CoS writes to all staff, the COO to all guards.', 'Memo untuk dibaca dan diakui; CoS kepada semua staf, COO kepada semua pengawal.', 'Everyone.', 'Semua.'],
  ['handovers', 'Hand-overs', 'DPCA', 'What another department keyed that you must act on, and imports of old records.', 'Apa jabatan lain sudah kunci yang anda perlu bertindak, dan import rekod lama.', 'The receivers named on each hand-over.', 'Penerima yang dinamakan pada setiap serahan.'],
  ['registers', 'Governance registers', 'DPCA', 'Registers the group must keep (interests, gifts, approvals and more).', 'Daftar yang kumpulan mesti simpan (kepentingan, hadiah, kelulusan dan lain-lain).', 'Central Admin, ACT and company offices.', 'Pentadbiran Pusat, ACT dan pejabat syarikat.'],
  ['quality', 'Quality and compliance', 'DPCS', 'Quality system: scope, processes, role skills matrix and quality operations.', 'Sistem kualiti: skop, proses, matriks kemahiran peranan dan operasi kualiti.', 'ACT, HR and company heads.', 'ACT, HR dan ketua syarikat.'],
]);

/**
 * PWVSB central staff who are not group leaders see their own line of work only (Fauzan, 26 Oct 2026). A copy of the
 * menu's lists in apps/web/src/App.tsx (OFFICE_ALWAYS from the menu filter, LINE per department); a test keeps them in step.
 */
export const OFFICE_ALWAYS: readonly string[] = ['mine', 'claims', 'staffpay', 'memos', 'meetings', 'fleet', 'it', 'it-metrics', 'work-kpi', 'archive', 'data-cleanup', 'integrity', 'assistant', 'staff-directory', 'orgchart', 'posts', 'training', 'accounts', 'shared-logins', 'it-procurement', 'grc', 'act', 'rba', 'handovers', 'connections', 'jaswitch', 'work', 'clock', 'contribfiles', 'sop'];
export const DEPT_LINE: Readonly<Record<string, readonly string[]>> = {
  operations: ['ops', 'cmsready', 'purchasing', 'clients', 'contracts', 'requests', 'ja', 'pdpa', 'hostels', 'sites', 'roster', 'guardroster', 'duty', 'cleaning', 'sitestock', 'people', 'attendance', 'sitehours', 'salarycalc', 'advances', 'statutory', 'arrivalcash', 'loans', 'cases', 'fwm', 'socso', 'reports', 'meetings', 'clock', 'surveys', 'quality'],
  hr: ['hr', 'ja', 'people', 'socso', 'staffclock', 'hostels', 'claims', 'staffpay', 'sitehours', 'guardpay', 'advances', 'arrivalcash', 'loans', 'statutory', 'reports', 'meetings', 'clock', 'quality', 'attendance', 'items'],
  arms_control: ['arms', 'cms', 'cases', 'audit', 'reports', 'meetings', 'clock', 'cmsready'],
  cms: ['cms', 'ja', 'arms', 'fleet', 'clock', 'cmsready'],
  director_office: ['doa', 'commercial', 'guardpay', 'reports', 'meetings', 'clock'],
  marketing: ['marketing', 'commercial', 'reports', 'meetings', 'clock'],
  chief_of_staff: ['requests', 'claims', 'staffpay', 'insurance', 'corporate', 'reports', 'meetings', 'clock'],
  fwm: ['arrivalcash', 'fwm', 'fwcost', 'fwstat', 'ja', 'hostels', 'people', 'reports', 'meetings', 'clock'],
  pdpa: ['pdpa', 'fleet', 'reports', 'meetings', 'clock'],
  transport: ['fleet', 'reports', 'meetings', 'clock'],
  asset: ['assets', 'reports', 'meetings', 'clock'],
  finance: ['finance', 'staffpay', 'guardpay', 'advances', 'arrivalcash', 'loans', 'statutory', 'assets', 'credit', 'purchasing', 'items', 'websites', 'reports', 'meetings', 'clock', 'fwcost', 'fwstat'],
  it: ['it', 'items', 'websites', 'connections', 'continuity', 'reports', 'meetings', 'clock'],
  legal: ['credit', 'governance', 'corporate', 'reports', 'meetings', 'clock', 'registers'],
  audit: ['act', 'guardroster', 'payformulas', 'statutory', 'sitehours', 'salarycalc', 'grc', 'audit', 'selfaudit', 'items', 'websites', 'reports', 'meetings', 'clock', 'renewals', 'cleaning', 'registers', 'quality'],
  procurement: ['purchasing', 'items', 'reports', 'meetings', 'clock', 'sitestock', 'quality'],
};

/** Whether the menu can show this screen to this person (role, then a central staff member's own line). */
export function screenInLine(u: User, view: string, roles: ReadonlySet<User['role']>): boolean {
  if (u.integration) return false;
  const leader = isGroupLeader(u);
  if (!(leader ? roles.has('director') : roles.has(u.role))) return false;
  if (u.role !== 'pwvsb_officer' || leader) return true;
  return OFFICE_ALWAYS.includes(view) || (DEPT_LINE[u.department ?? ''] ?? ['clock']).includes(view);
}

const t = (en: string, bm: string): GuideText => ({ bm, en });

/** The screen map as guide cards (one per menu screen). */
export const SCREEN_GUIDE_CARDS: GuideCardSpec[] = SCREEN_ROWS.map(([view, name, roles, pEn, pBm, wEn, wBm]) => {
  const allowedRoles = new Set([...roles].map((l) => R[l]));
  return {
    id: `screen.${view}`,
    status: 'ready' as const,
    dept: 'Screens',
    title: t(`Screen: ${name}`, `Skrin: ${name}`),
    purpose: t(pEn, pBm),
    who: t(wEn, wBm),
    screen: { view, name, action: t(`Open ${name} from the menu.`, `Buka ${name} dari menu.`) },
    allowed: (u: User) => screenInLine(u, view, allowedRoles),
    sources: [{ what: t('The records Prima already holds for your company and unit.', 'Rekod yang Prima sudah simpan untuk syarikat dan unit anda.'), askDesk: null, askName: 'Your own manager, or IT for a sign-in problem' }],
    enteredOnce: t('What is keyed on this screen is used by every other screen that needs it; never key it again elsewhere.', 'Apa yang dikunci di skrin ini digunakan oleh skrin lain yang memerlukannya; jangan kunci semula di tempat lain.'),
    steps: {
      save: t('Each task on the screen has its own button and checks; its own guide card gives the steps.', 'Setiap tugas di skrin ada butang dan semakan sendiri; kad panduannya memberi langkah.'),
      review: t('Approvals need a comment, and nobody approves their own.', 'Kelulusan perlu ulasan, dan tiada siapa meluluskan kerja sendiri.'),
      returned: t('A returned item shows on the same screen with the reason.', 'Perkara yang dipulangkan muncul di skrin yang sama dengan sebab.'),
      done: t('Done when the screen shows it finished, under your name.', 'Selesai apabila skrin menunjukkan ia selesai, atas nama anda.'),
      recover: t('If the screen is not in your menu, your post does not use it: ask your manager.', 'Jika skrin tiada dalam menu anda, jawatan anda tidak menggunakannya: tanya pengurus anda.'),
    },
    notVerified: [t('The menu narrows some screens further by department or post; the screen and the server check again.', 'Menu menyempitkan sesetengah skrin mengikut jabatan atau jawatan; skrin dan pelayan menyemak semula.')],
  };
});
