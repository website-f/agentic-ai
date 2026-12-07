import type { GuideCardSpec, GuideText } from './guide-cards';
import { isHrDirector } from './access';
import { canEndOthers } from './web-sessions';
import type { User } from './types';

/**
 * What IT must do for Prima and Microsoft (Fauzan, 29 Nov 2026: "Make sure it department knows what needed to do with
 * prima secure and microsoft intergration", "Yes intune", "To laptop"). Read-only help cards: a card never signs in,
 * changes a Microsoft setting or connects to a computer by itself. The full steps, with Microsoft's own pages, are in
 * docs/IT_MICROSOFT_AND_PRIMA.md. Nobody, IT included, ever asks a person for their password or sign-in code.
 */
const t = (bm: string, en: string): GuideText => ({ bm, en });
const itDept = (u: User) => !u.integration && u.department === 'it';
const everyone = (u: User) => !u.integration && u.role !== 'guard' && u.role !== 'supervisor' && u.role !== 'site_device';
const fromCeo = [
  {
    what: t(
      'Penyewa Microsoft (tenant) dan lesen dipegang oleh CEO sebagai pemilik semua sistem.',
      'The Microsoft tenant and licences are held by the CEO as owner of every system.',
    ),
    askDesk: null,
    askName: 'CEO',
  },
];
const noPasswords = t(
  'Tiada siapa, termasuk IT, akan minta kata laluan atau kod masuk anda.',
  'Nobody, IT included, ever asks for your password or sign-in code.',
);
const doc = t(
  'Langkah penuh dengan pautan Microsoft: docs/IT_MICROSOFT_AND_PRIMA.md.',
  'Full steps with Microsoft links: docs/IT_MICROSOFT_AND_PRIMA.md.',
);

export const IT_MICROSOFT_GUIDE_CARDS: GuideCardSpec[] = [
  {
    id: 'it.ms.prima_signin',
    status: 'ready',
    dept: 'IT',
    title: t('Sambung akaun Microsoft staf kepada Prima', "Link a staff member's Microsoft account to Prima"),
    purpose: t(
      'Staf pejabat masuk Prima dengan akaun Microsoft kerja. IT memautkan setiap akaun kepada rekod staf Prima dengan ID objek Microsoft, sekali sahaja.',
      "Office staff sign in to Prima with their work Microsoft account. IT links each account to the person's Prima staff record by its Microsoft object ID, once.",
    ),
    who: t('Pasukan IT (IT Manager dan IT Lead).', 'The IT team (IT Manager and IT Lead).'),
    screen: {
      view: 'it',
      name: 'IT > Onboarding',
      action: t(
        'Ikut langkah "Sambung Microsoft" dalam docs/MICROSOFT_SIGN_IN.md (skrip entra:link, diaudit).',
        'Follow "Link Microsoft" in docs/MICROSOFT_SIGN_IN.md (the audited entra:link script).',
      ),
    },
    allowed: itDept,
    sources: fromCeo,
    enteredOnce: t(
      'ID objek dari Entra disimpan sekali pada rekod staf; jangan taip nama atau emel sebagai pautan.',
      'The Entra object ID is saved once on the staff record; never link by name or email.',
    ),
    steps: {
      save: t(
        'Cari ID objek dalam Entra admin center > Users, kemudian jalankan entra:link.',
        'Find the object ID in Entra admin center > Users, then run entra:link.',
      ),
      review: t(
        'Staf itu masuk sekali dan sahkan nama dan jawatannya betul.',
        'The person signs in once and checks their name and post are right.',
      ),
      returned: t(
        'Jika Prima kata "belum dipautkan", ID objek itu salah atau belum disimpan.',
        'If Prima says "not linked yet", the object ID is wrong or not saved.',
      ),
      done: t(
        'Staf boleh masuk dengan Microsoft, dengan MFA seperti yang ditetapkan penyewa.',
        'The person signs in with Microsoft, with MFA as the tenant requires.',
      ),
      recover: t(
        'Pautan salah? Pautkan semula dengan ID yang betul; setiap pautan diaudit.',
        'Wrong link? Link again with the right ID; every link is audited.',
      ),
    },
    notVerified: [noPasswords, doc],
  },
  {
    id: 'it.ms.intune_enrol',
    status: 'ready',
    dept: 'IT',
    title: t('Daftar PC dan laptop syarikat dalam Intune', 'Enrol company PCs and laptops in Intune'),
    purpose: t(
      'Setiap PC dan laptop syarikat didaftar dalam Microsoft Intune supaya IT boleh kunci, mula semula, padam dan bantu dari jauh, walaupun laptop berada di luar pejabat.',
      'Every company PC and laptop is enrolled in Microsoft Intune so IT can lock, restart, wipe and help remotely, even when a laptop is away from the office.',
    ),
    who: t('Pasukan IT.', 'The IT team.'),
    screen: {
      view: 'it',
      name: 'IT > Devices',
      action: t(
        'Selepas daftar, catat dalam Prima bahawa peranti itu diurus Intune.',
        'After enrolling, note on the device in Prima that it is managed by Intune.',
      ),
    },
    allowed: itDept,
    sources: fromCeo,
    enteredOnce: t(
      'Nombor siri peranti sudah ada dalam senarai peranti IT Prima; jangan cipta peranti kedua.',
      "The device's serial is already on Prima's IT device list; never add the device twice.",
    ),
    steps: {
      save: t(
        'Entra admin center > Mobility (MDM and MAM) > Microsoft Intune: hidupkan pendaftaran automatik untuk kumpulan staf. Pada laptop: Settings > Accounts > Access work or school > Connect, masuk dengan akaun kerja.',
        'Entra admin center > Mobility (MDM and MAM) > Microsoft Intune: turn on automatic enrolment for the staff group. On the laptop: Settings > Accounts > Access work or school > Connect, sign in with the work account.',
      ),
      review: t(
        'Intune admin center > Devices: peranti muncul sebagai Corporate dan Compliant.',
        'Intune admin center > Devices: the device shows as Corporate and Compliant.',
      ),
      returned: t(
        'Tidak muncul? Semak lesen Intune staf itu dan kumpulan pendaftaran.',
        "Not showing? Check the person's Intune licence and the enrolment group.",
      ),
      done: t(
        'Peranti diurus: tindakan jauh dan Remote Help boleh digunakan.',
        'The device is managed: remote actions and Remote Help work.',
      ),
      recover: t(
        'Didaftar sebagai peribadi? Tukar Ownership kepada Corporate dalam Intune.',
        'Enrolled as personal? Change Ownership to Corporate in Intune.',
      ),
    },
    notVerified: [
      t(
        'Intune Plan 1 termasuk dalam Microsoft 365 Business Premium; semak lesen sebelum mula.',
        'Intune Plan 1 comes with Microsoft 365 Business Premium; check licences before starting.',
      ),
      doc,
    ],
  },
  {
    id: 'it.ms.remote_actions',
    status: 'ready',
    dept: 'IT',
    title: t('Kunci, mula semula atau padam laptop dari jauh', 'Lock, restart or wipe a laptop remotely'),
    purpose: t(
      'Laptop hilang, dicuri atau staf berhenti: IT mengunci, mula semula atau memadam laptop syarikat dari Intune. Ia berlaku apabila laptop dihidupkan dan ada internet.',
      'A laptop is lost, stolen or a person leaves: IT locks, restarts or wipes the company laptop from Intune. It takes effect when the laptop is on and online.',
    ),
    who: t('IT Manager (dengan sebab yang direkod dalam tiket IT).', 'The IT Manager (with the reason recorded on an IT ticket).'),
    screen: {
      view: 'it',
      name: 'IT > Help requests',
      action: t(
        'Buka tiket dengan sebab, kemudian buat tindakan dalam Intune admin center > Devices > peranti itu.',
        'Open a ticket with the reason, then act in Intune admin center > Devices > that device.',
      ),
    },
    allowed: itDept,
    sources: fromCeo,
    enteredOnce: t(
      'Sebab ditulis sekali dalam tiket IT Prima; Intune menyimpan log tindakannya sendiri.',
      'The reason is written once on the Prima IT ticket; Intune keeps its own action log.',
    ),
    steps: {
      save: t(
        'Pilih Remote lock (kunci), Restart, Retire (buang data syarikat) atau Wipe (padam semua).',
        'Choose Remote lock, Restart, Retire (removes company data) or Wipe (erases everything).',
      ),
      review: t(
        'Wipe hanya dengan kebenaran CEO atau COO, kerana ia tidak boleh dibatalkan.',
        'Wipe only with the CEO or the COO saying so, because it cannot be undone.',
      ),
      returned: t(
        'Tindakan "Pending"? Laptop belum dihidupkan atau tiada internet.',
        'Action "Pending"? The laptop is not on or has no internet yet.',
      ),
      done: t('Tutup tiket selepas Intune tunjuk tindakan Complete.', 'Close the ticket after Intune shows the action Complete.'),
      recover: t(
        'Tersalah kunci? Buka semula dengan kod yang Intune tunjuk kepada IT, bukan melalui staf.',
        'Locked by mistake? Unlock with the code Intune shows IT, never through the staff member.',
      ),
    },
    notVerified: [doc],
  },
  {
    id: 'it.ms.remote_help',
    status: 'ready',
    dept: 'IT',
    title: t(
      'Bantu staf dengan melihat dan mengawal skrin (Remote Help)',
      'Help a person by seeing and driving their screen (Remote Help)',
    ),
    purpose: t(
      'IT melihat atau mengawal skrin PC atau laptop syarikat untuk membetulkan masalah. Staf menerima sesi, atau tanpa sesiapa di meja untuk peranti syarikat yang ditetapkan.',
      'IT sees or drives the screen of a company PC or laptop to fix a problem. The person accepts the session, or with nobody at the desk on company devices set up for it.',
    ),
    who: t('Pasukan IT dengan peranan Remote Help dalam Intune.', 'IT staff given the Remote Help role in Intune.'),
    screen: {
      view: 'it',
      name: 'IT > Help requests',
      action: t(
        'Mulakan dari tiket: Intune admin center > Devices > peranti > New remote assistance session.',
        'Start from the ticket: Intune admin center > Devices > the device > New remote assistance session.',
      ),
    },
    allowed: itDept,
    sources: fromCeo,
    enteredOnce: t(
      'Setiap sesi dilog oleh Intune (siapa, peranti, berapa lama); tulis nombor tiket dalam nota sesi.',
      'Intune logs every session (who, device, how long); put the ticket number in the session note.',
    ),
    steps: {
      save: t(
        'Sekali untuk penyewa: Intune admin center > Tenant administration > Remote Help > Enable. Beri peranan Help Desk Operator kepada IT. Pasang aplikasi Remote Help pada setiap peranti.',
        'Once for the tenant: Intune admin center > Tenant administration > Remote Help > Enable. Give IT the Help Desk Operator role. Install the Remote Help app on every device.',
      ),
      review: t(
        'Sebelum mengawal, sahkan dengan staf melalui panggilan; hanya IT yang dibenarkan boleh menyambung.',
        'Before taking control, confirm with the person on the call; only authorised IT can connect.',
      ),
      returned: t(
        '"Remote Help tidak dihidupkan"? Lesen baharu boleh ambil sehingga 8 jam.',
        '"Remote Help isn\'t enabled"? New licences can take up to 8 hours.',
      ),
      done: t('Tamatkan sesi dan tutup tiket dengan apa yang dibetulkan.', 'End the session and close the ticket with what was fixed.'),
      recover: t(
        'Staf yang keluar pasukan IT: buang peranan Remote Help mereka pada hari yang sama.',
        'Someone leaves the IT team: remove their Remote Help role the same day.',
      ),
    },
    notVerified: [
      t(
        'Remote Help ialah langganan tambahan kepada Intune, untuk pembantu dan staf; dan staf diberitahu dalam polisi penggunaan IT.',
        'Remote Help is an add-on subscription to Intune, for helpers and staff; staff are told in the IT-use policy.',
      ),
      t(
        'Tanpa sesiapa di meja: hanya PC syarikat x64 yang Entra joined, dengan agen Azure Virtual Desktop dan Remote Desktop dihidupkan.',
        'With nobody at the desk: only x64 company PCs that are Entra joined, with the Azure Virtual Desktop agent and Remote Desktop on.',
      ),
      doc,
    ],
  },
  {
    id: 'it.prima.signed_in',
    status: 'ready',
    dept: 'IT',
    title: t('Log keluar komputer seseorang dari Prima', "Sign a person's computer out of Prima"),
    purpose: t(
      'Prima dibiarkan terbuka pada PC kongsi atau laptop hilang: IT Manager atau CEO melog keluar tab Prima itu dari jauh, dengan sebab. Ini hanya Prima, bukan seluruh komputer.',
      'Prima left open on a shared PC or a lost laptop: the IT Manager or the CEO signs that Prima tab out remotely, with a reason. This is Prima only, not the whole computer.',
    ),
    who: t(
      'IT Manager dan CEO (komputer pemimpin kumpulan: CEO sahaja).',
      "The IT Manager and the CEO (a group leader's computer: the CEO only).",
    ),
    screen: {
      view: 'it',
      name: 'IT > Signed-in computers',
      action: t('Tekan "Log keluar" pada baris itu dan tulis sebab.', 'Press "Sign out" on that line and write the reason.'),
    },
    allowed: (u) => !u.integration && canEndOthers(u),
    sources: [
      {
        what: t(
          'Prima menyimpan label pelayar dan masa sahaja; tiada skrin, ketukan atau lokasi.',
          'Prima keeps only the browser label and times; no screen, keystroke or place.',
        ),
        askDesk: 'it',
        askName: 'IT Manager',
      },
    ],
    enteredOnce: t('Sebab ditulis sekali dan masuk log audit.', 'The reason is written once and goes into the audit log.'),
    steps: {
      save: t(
        'Pilih baris (nama, peranti, masa guna terakhir) dan tekan Log keluar.',
        'Pick the line (name, device, last use) and press Sign out.',
      ),
      review: t(
        'Orang itu melihat "dilog keluar dari peranti lain" pada klik seterusnya.',
        'The person sees "signed out from another device" at their next click.',
      ),
      returned: t(
        'Laptop hilang? Log keluar Prima di sini, kemudian kunci laptop dalam Intune.',
        'Lost laptop? Sign Prima out here, then lock the laptop in Intune.',
      ),
      done: t('Baris itu hilang dari senarai terbuka.', 'The line leaves the open list.'),
      recover: t(
        'Tersalah log keluar? Orang itu hanya masuk semula dengan Microsoft.',
        'Signed out by mistake? The person simply signs in again with Microsoft.',
      ),
    },
    notVerified: [t('Perlu modul web-sessions-v1 dalam pangkalan data.', 'Needs module web-sessions-v1 in the database.')],
  },
  {
    id: 'prima.signed_in_mine',
    status: 'ready',
    dept: 'IT',
    title: t('Komputer yang anda masuk Prima, dan kunci automatik', 'The computers you are signed in on, and the idle lock'),
    purpose: t(
      'Prima mengunci tab yang dibiarkan: 60 minit untuk kerja wang dan HR, 120 minit untuk yang lain (HR boleh tetapkan masa lain untuk anda). Anda boleh log keluar mana-mana komputer anda dari telefon.',
      'Prima locks a tab left alone: 60 minutes for money and HR jobs, 120 minutes for everyone else (HR may set another time for you). You can sign any of your computers out from your phone.',
    ),
    who: t('Semua staf pejabat.', 'Every office staff member.'),
    screen: {
      view: 'it',
      name: 'IT > Signed-in computers',
      action: t(
        'Tekan "Log keluar" pada komputer yang anda tinggalkan, atau "Log keluar yang lain".',
        'Press "Sign out" on the computer you left, or "Sign out all the others".',
      ),
    },
    allowed: everyone,
    sources: [{ what: t('Senarai ini datang dari Prima sendiri.', 'The list comes from Prima itself.'), askDesk: 'it' }],
    enteredOnce: t('Tiada apa ditaip.', 'Nothing is typed in.'),
    steps: {
      save: t(
        'Tinggalkan PC kongsi? Log keluar dahulu, atau log keluar dari telefon nanti.',
        'Leaving a shared PC? Sign out first, or sign it out from your phone later.',
      ),
      review: t(
        'Selepas dikunci, pilih akaun Microsoft anda untuk buka semula. Kata laluan (dan Authenticator, jika IT hidupkan) diminta sekali sehari atau seminggu, seperti ditetapkan HR; CEO dan Pengarah ACT sebulan sekali.',
        'After a lock, pick your Microsoft account to open again. The password (and the Authenticator, if IT has it on) is asked once a day or once a week, as HR set it; the CEO and the ACT Director once a month.',
      ),
      returned: t(
        'Komputer yang anda tidak kenal dalam senarai? Log keluar dan beritahu IT segera.',
        'A computer you do not know on the list? Sign it out and tell IT at once.',
      ),
      done: t('Komputer itu keluar dari senarai.', 'The computer leaves the list.'),
      recover: t('Tersalah log keluar? Masuk semula dengan Microsoft.', 'Signed out by mistake? Sign in again with Microsoft.'),
    },
    notVerified: [noPasswords],
  },
  {
    id: 'prima.signin_check_set',
    status: 'ready',
    dept: 'IT',
    title: t('Tetapkan masa kunci dan semakan masuk Microsoft seseorang', "Set a person's lock time and Microsoft sign-in check"),
    purpose: t(
      'HR memilih untuk setiap staf pejabat berapa lama tab Prima boleh dibiarkan sebelum dikunci (30, 60, 120 atau 240 minit) dan berapa kerap Microsoft minta kata laluan semula (setiap hari atau setiap minggu). CEO dan Pengarah ACT ditetapkan sebulan sekali oleh pemilik.',
      'HR picks for each office person how long a Prima tab may sit idle before it locks (30, 60, 120 or 240 minutes) and how often Microsoft asks for the password again (every day or every week). The CEO and the ACT Director are fixed at once a month by the owner.',
    ),
    who: t(
      'Pentadbir HR dan Pengarah HR (CoS atau DCoS); pemimpin kumpulan melihat sahaja.',
      'The HR Administrator and the HR Director (CoS or DCoS); group leaders only see it.',
    ),
    screen: {
      view: 'hr',
      name: 'HR > Lock time and Microsoft sign-in check',
      action: t(
        'Tekan "Tukar" pada baris orang itu, pilih masa dan kekerapan, tulis sebab, tekan Simpan.',
        'Press "Change" on the person\'s line, pick the time and how often, write the reason, press Save.',
      ),
    },
    allowed: (u) => !u.integration && ((u.role === 'pwvsb_officer' && u.department === 'hr') || isHrDirector(u)),
    sources: [
      {
        what: t(
          'Kerja wang dan HR bermula setiap hari, yang lain setiap minggu.',
          'Money and HR jobs start at every day, others at every week.',
        ),
        askDesk: 'hr',
        askName: 'HR Director',
      },
    ],
    enteredOnce: t(
      'Sebab ditulis sekali dan masuk log audit; perubahan lama disimpan.',
      'The reason is written once and goes into the audit log; older settings are kept.',
    ),
    steps: {
      save: t('Bukan tetapan anda sendiri, dan bukan CEO atau Pengarah ACT.', 'Never your own, and never the CEO or the ACT Director.'),
      review: t(
        'Tetapan berkuat kuasa pada tab baharu orang itu; tab terbuka dikunci bila tempohnya tamat.',
        "The setting applies to the person's next tab; an open tab locks when its period runs out.",
      ),
      returned: t(
        'Authenticator muncul atau tidak ditetapkan oleh IT dalam Microsoft, bukan dalam Prima.',
        'Whether the Authenticator shows is set by IT in Microsoft, not in Prima.',
      ),
      done: t('Baris orang itu menunjukkan masa dan kekerapan baharu.', "The person's line shows the new time and period."),
      recover: t('Tersilap? Tukar semula dengan sebab, atau pilih Default.', 'A mistake? Change it back with a reason, or pick Default.'),
    },
    notVerified: [
      t(
        'Perlu modul sign-in-checks-v1, dan SIGNIN_CHECK=on dengan kebenaran CEO.',
        "Needs module sign-in-checks-v1, and SIGNIN_CHECK=on with the CEO's go-ahead.",
      ),
    ],
  },
];
