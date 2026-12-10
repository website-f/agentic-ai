import type { GuideCardSpec, GuideText } from './guide-cards';
import { onOrgChart, setsWholeChart } from './org-structure';
import { dateOf } from './time';
import type { User } from './types';

/**
 * Guide cards for Train my team and Staff posts (Fauzan, 28 Nov 2026: "Make sure the ai guide also knows about all of
 * this"). `allowed` uses the same first check as the server (an office staff account on the org chart; the CoS, DCoS or
 * CEO for setting a post); the server then checks the line (coach = line manager or that manager's manager) on each sign.
 */
const t = (en: string, bm: string): GuideText => ({ bm, en });
const office = (u: User) => !u.integration && u.role !== 'supervisor' && onOrgChart(u, dateOf(new Date().toISOString()));
const noAuto = t(
  'Prima only flags; it never rates, moves, pays or disciplines anyone from here.',
  'Prima hanya menanda; ia tidak menilai, memindah, membayar atau mendisiplinkan sesiapa dari sini.',
);
const off = t(
  'Signing is kept by database module team-training-v1 (on staging); on a database without it the skill lists show but nothing is kept.',
  'Tandatangan disimpan oleh modul pangkalan data team-training-v1 (di staging); pada pangkalan data tanpanya senarai kemahiran ditunjuk tetapi tiada disimpan.',
);

export const TEAM_TRAINING_GUIDE_CARDS: GuideCardSpec[] = [
  {
    id: 'training.coach',
    status: 'ready',
    dept: 'All departments',
    title: t('Coach a person under you on their post', 'Latih orang di bawah anda mengikut jawatannya'),
    purpose: t(
      "Teach each line of the person's post in three steps and sign each one, so you and your manager see who can do what alone.",
      'Ajar setiap tugas jawatan orang itu dalam tiga langkah dan tandatangan setiap satu, supaya anda dan pengurus anda tahu siapa boleh buat sendiri.',
    ),
    who: t(
      "The person's line manager, or that manager's own manager standing in. Never your own lines.",
      'Pengurus barisan orang itu, atau pengurus kepada pengurus itu sebagai pengganti. Bukan tugas anda sendiri.',
    ),
    screen: {
      view: 'training',
      name: 'Train my team',
      action: t(
        'My team: open the person, then Sign the next step on a line.',
        'Pasukan saya: buka orang itu, kemudian Tandatangan langkah seterusnya pada satu tugas.',
      ),
    },
    allowed: office,
    sources: [
      {
        what: t(
          "The person's post and its lines on Staff posts (HR adds lines there).",
          'Jawatan orang itu dan tugasnya di Jawatan kakitangan (HR menambah tugas di situ).',
        ),
        askDesk: 'hr',
      },
    ],
    enteredOnce: t(
      'The skill list comes from the post on Staff posts; never type the duties again. Each step is signed once and kept.',
      'Senarai kemahiran datang dari jawatan di Jawatan kakitangan; jangan taip tugas semula. Setiap langkah ditandatangan sekali dan disimpan.',
    ),
    actions: ['training.coach_step'],
    steps: {
      save: t(
        'Shown how, then Did it with the manager, then Does it alone. Write what you coached; for Does it alone also write what you saw them do (or the record it is in).',
        'Ditunjuk cara, kemudian Buat bersama pengurus, kemudian Buat sendiri. Tulis apa yang dilatih; untuk Buat sendiri tulis juga apa yang anda lihat (atau rekodnya).',
      ),
      review: t(
        'No second approver; your own manager sees your team on Teams under me, and HR sees every team.',
        'Tiada pelulus kedua; pengurus anda melihat pasukan anda di Pasukan di bawah saya, dan HR melihat semua pasukan.',
      ),
      returned: t(
        'A sign is not undone. If the person slips back, coach again and say so in your next 1:1.',
        'Tandatangan tidak dibatalkan. Jika orang itu mundur, latih semula dan sebut dalam 1:1 seterusnya.',
      ),
      done: t(
        'A line is done when Does it alone is signed. A person is flagged when 30 days pass with no new sign and lines remain.',
        'Satu tugas selesai apabila Buat sendiri ditandatangan. Seseorang ditanda jika 30 hari tanpa tandatangan baharu dan tugas masih ada.',
      ),
      recover: t(
        'If Sign is missing, the person is not on your line in the Org chart: ask the HR Director to set the line.',
        'Jika butang Tandatangan tiada, orang itu bukan dalam barisan anda di Carta organisasi: minta Pengarah HR menetapkan barisan.',
      ),
    },
    notVerified: [noAuto, off],
  },
  {
    id: 'training.track',
    status: 'ready',
    dept: 'All departments',
    title: t('Run the 90-day new manager track', 'Jalankan trek pengurus baharu 90 hari'),
    purpose: t(
      'Help a newly promoted person learn to lead: ten habits due by day 30, 60 and 90, each signed by their own manager.',
      'Bantu orang yang baru dinaikkan pangkat belajar memimpin: sepuluh tabiat dalam hari 30, 60 dan 90, setiap satu ditandatangan pengurusnya.',
    ),
    who: t(
      "The new manager's own line manager, the HR Director or the CEO starts and signs it; never the new manager.",
      'Pengurus barisan pengurus baharu itu, Pengarah HR atau CEO memulakan dan menandatangan; bukan pengurus baharu itu.',
    ),
    screen: {
      view: 'training',
      name: 'Train my team',
      action: t(
        'Teams under me: open the person, Start the track, then Sign each habit you saw.',
        'Pasukan di bawah saya: buka orang itu, Mulakan trek, kemudian Tandatangan setiap tabiat yang anda lihat.',
      ),
    },
    allowed: office,
    sources: [
      {
        what: t(
          "The new manager's team on the Org chart, their 1:1s and tasks on Work.",
          'Pasukan pengurus baharu di Carta organisasi, 1:1 dan tugas mereka di Kerja.',
        ),
        askDesk: 'hr',
      },
    ],
    enteredOnce: t(
      'The track list is fixed in Prima (rule TEAM-TRAINING); the team-ready line reads the coaching signs, nothing is typed twice.',
      'Senarai trek tetap dalam Prima (peraturan TEAM-TRAINING); baris pasukan sedia membaca tandatangan latihan, tiada ditaip dua kali.',
    ),
    actions: ['training.track_start', 'training.track_sign'],
    steps: {
      save: t(
        'Start with the start date (today or up to 90 days back) and the reason, for example the promotion date. Sign each habit with what you saw.',
        'Mulakan dengan tarikh mula (hari ini atau hingga 90 hari lalu) dan sebab, contohnya tarikh kenaikan pangkat. Tandatangan setiap tabiat dengan apa yang anda lihat.',
      ),
      review: t(
        'HR and the group leaders see every track in Whole group, sorted by overdue items.',
        'HR dan pimpinan kumpulan melihat semua trek di Seluruh kumpulan, mengikut perkara lewat.',
      ),
      returned: t(
        'Nothing is returned; an item not yet seen stays unsigned and shows Overdue after its day.',
        'Tiada pemulangan; perkara yang belum dilihat kekal tidak ditandatangan dan menunjukkan Lewat selepas harinya.',
      ),
      done: t(
        'Done when all ten habits are signed; a new track can start after 90 days.',
        'Selesai apabila kesemua sepuluh tabiat ditandatangan; trek baharu boleh bermula selepas 90 hari.',
      ),
      recover: t(
        'If Start is missing, you are not their line manager: ask the HR Director.',
        'Jika butang Mula tiada, anda bukan pengurus barisan mereka: tanya Pengarah HR.',
      ),
    },
    notVerified: [noAuto, off],
  },
  {
    id: 'training.handover',
    status: 'ready',
    dept: 'All departments',
    title: t('Hand over your post to the new holder', 'Serahkan jawatan anda kepada pemegang baharu'),
    purpose: t(
      'Before you move or leave, write your open work, contacts and how things are done, so the new holder can start at once.',
      'Sebelum berpindah atau berhenti, tulis kerja yang belum siap, kenalan dan cara kerja, supaya pemegang baharu boleh terus mula.',
    ),
    who: t(
      'The person leaving the post, or their manager for someone under them who has already gone. Only the new holder answers.',
      'Orang yang meninggalkan jawatan, atau pengurusnya bagi orang di bawahnya yang sudah pergi. Hanya pemegang baharu menjawab.',
    ),
    screen: {
      view: 'training',
      name: 'Train my team',
      action: t(
        'Handovers: choose the new holder, write one line each, then Send the handover. The new holder presses I got it all or Something is missing.',
        'Serahan: pilih pemegang baharu, tulis satu baris setiap satu, kemudian Hantar serahan. Pemegang baharu tekan Saya terima semua atau Ada yang tertinggal.',
      ),
    },
    allowed: office,
    sources: [
      {
        what: t(
          'Your own open tasks on Work and the records on your screens.',
          'Tugas anda yang belum siap di Kerja dan rekod di skrin anda.',
        ),
        askDesk: null,
        askName: 'Your own manager',
      },
    ],
    enteredOnce: t(
      'Open records stay where they are; the handover only points to them. Never write passwords: shared logins stay on Shared logins.',
      'Rekod terbuka kekal di tempatnya; serahan hanya menunjuk kepadanya. Jangan tulis kata laluan: log masuk bersama kekal di Log masuk bersama.',
    ),
    actions: ['training.handover', 'training.handover_received'],
    steps: {
      save: t(
        'Send the handover to someone in your own line or who holds the same post.',
        'Hantar serahan kepada seseorang dalam barisan anda atau yang memegang jawatan yang sama.',
      ),
      review: t(
        'Both managers and HR see it and whether it was received.',
        'Kedua-dua pengurus dan HR melihatnya dan sama ada ia diterima.',
      ),
      returned: t(
        'If the new holder says something is missing, write a new handover with what they asked for.',
        'Jika pemegang baharu kata ada yang tertinggal, tulis serahan baharu dengan apa yang diminta.',
      ),
      done: t('Done when the new holder presses I got it all.', 'Selesai apabila pemegang baharu tekan Saya terima semua.'),
      recover: t(
        'If the person is not in the list, they are not in your line or post yet: ask the HR Director to set their post first.',
        'Jika orang itu tiada dalam senarai, mereka belum dalam barisan atau jawatan anda: minta Pengarah HR menetapkan jawatan dahulu.',
      ),
    },
    notVerified: [off],
  },
  {
    id: 'posts.set',
    status: 'ready',
    dept: 'HR',
    title: t("Set a staff member's post", 'Tetapkan jawatan kakitangan'),
    purpose: t(
      'Put a person into a post (jawatan) straight away, with a reason; their access follows the post.',
      'Letakkan seseorang ke dalam jawatan serta-merta, dengan sebab; akses mereka mengikut jawatan.',
    ),
    who: t(
      "The Chief of Staff, the Deputy Chief of Staff or the CEO. Never their own post, a leader's or the CEO's.",
      'Ketua Staf, Timbalan Ketua Staf atau CEO. Bukan jawatan sendiri, pemimpin atau CEO.',
    ),
    screen: {
      view: 'posts',
      name: 'Staff posts',
      action: t(
        "Set a staff member's post: choose the person and the post, fill the details the post needs, write the reason, then Set.",
        'Tetapkan jawatan: pilih orang dan jawatan, isi butiran yang diperlukan, tulis sebab, kemudian Tetapkan.',
      ),
    },
    allowed: (u) => setsWholeChart(u),
    sources: [
      {
        what: t(
          'The promotion or move decided by HR (Staff movements on the HR screen).',
          'Kenaikan atau pindahan yang diputuskan HR (Pergerakan staf di skrin HR).',
        ),
        askDesk: 'hr',
      },
    ],
    enteredOnce: t(
      "The post is the account's job fields: every screen and approval reads them; never set the same thing again in Accounts and access.",
      'Jawatan ialah medan kerja akaun: setiap skrin dan kelulusan membacanya; jangan tetapkan perkara sama lagi di Akaun dan akses.',
    ),
    actions: ['org.post_set'],
    steps: {
      save: t(
        'Set applies at once and is kept in Post changes. A money post waits for a second of the CoS, DCoS or CEO.',
        'Tetapkan berkuat kuasa serta-merta dan disimpan dalam Perubahan jawatan. Jawatan wang menunggu orang kedua (CoS, DCoS atau CEO).',
      ),
      review: t(
        'No second approval except money posts; the change is audited.',
        'Tiada kelulusan kedua kecuali jawatan wang; perubahan diaudit.',
      ),
      returned: t('To undo, set the earlier post again with the reason.', 'Untuk batal, tetapkan jawatan sebelumnya dengan sebab.'),
      done: t(
        'Done when the person shows under the new post. Then start their handover and, if they now lead people, their new manager track on Train my team.',
        'Selesai apabila orang itu muncul di bawah jawatan baharu. Kemudian mulakan serahan dan, jika kini memimpin orang, trek pengurus baharu di Latih pasukan saya.',
      ),
      recover: t(
        'If the person is not in the list, their post is set by its own decision or their access is closed.',
        'Jika orang itu tiada dalam senarai, jawatannya ditetapkan melalui keputusan sendiri atau akses mereka ditutup.',
      ),
    },
    notVerified: [
      t(
        'Uses database module staff-posts-v1 (on staging, after accounts-access-v1).',
        'Menggunakan modul pangkalan data staff-posts-v1 (di staging, selepas accounts-access-v1).',
      ),
    ],
  },
];
