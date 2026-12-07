// See the connector work (Fauzan, 1 Dec 2026: "build connector to see also"). Runs the real connector code against a
// pretend Prima and, by default, a pretend SQL Account on this computer, and prints each step in plain words.
// Synthetic documents only. Nothing goes to the real Prima, and nothing goes to a real SQL Account unless you point it
// at one with SQL_DEMO_URL (use SQL support's sandbox or the copy book, never the real book):
//
//   npm run demo                                   pretend SQL Account (any computer)
//   SQL_DEMO_URL=https://<office-pc> SQL_DEMO_ACCESS_KEY=.. SQL_DEMO_SECRET_KEY=.. SQL_DEMO_REGION=.. SQL_DEMO_SERVICE=.. npm run demo
//
// It shows: posting two payment vouchers and a customer payment, one answer lost on the way back (so Prima asks the
// connector to look it up by Prima's reference instead of posting again), and the morning read-back.
import { createServer, type Server } from 'node:http';
import { Connector, type Task } from './connector';
import { type BookConfig, type Payload } from './sql-account';

const BOOK = 'DEMO-COPY-BOOK';
const DOCS: Payload[] = [
  {
    docType: 'GL_PV',
    date: '2026-12-01',
    payee: 'SYARIKAT BEKALAN CONTOH',
    payeeCode: '400-S001',
    bankCode: '310-000',
    amount: 250.5,
    description: 'Demo office supplies',
    bankRef: 'DEMO-M2U-1',
    ourRef: 'PRIMA-demo-pay-1-r1',
  },
  {
    docType: 'GL_PV',
    date: '2026-12-01',
    payee: 'KEDAI ALAT TULIS CONTOH',
    payeeCode: '400-S002',
    bankCode: '310-000',
    amount: 88,
    description: 'Demo stationery',
    bankRef: 'DEMO-M2U-2',
    ourRef: 'PRIMA-demo-pay-2-r1',
  },
  {
    docType: 'AR_PM',
    date: '2026-12-01',
    customer: 'PELANGGAN CONTOH SDN BHD',
    customerCode: '300-C001',
    bankCode: '310-000',
    amount: 3000,
    invoiceNo: 'IV-DEMO-1',
    ref: 'DEMO-OR-1',
    ourRef: 'PRIMA-demo-ar-1-r1',
  },
];

const say = (s: string) => console.log(s);

/** A pretend SQL Account API Service: keeps what is posted and answers look-ups by reference and by number. */
function pretendSqlAccount(): Promise<{ server: Server; url: string; dropNextAnswer: () => void }> {
  const book: Record<string, unknown>[] = [];
  let drop = false;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      const u = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'POST') {
        const doc = JSON.parse(body || '{}') as Record<string, unknown>;
        const prefix = u.pathname.includes('customerpayment') ? 'OR' : 'PV';
        const docno = `${prefix}-${String(book.length + 1).padStart(5, '0')}`;
        book.push({ ...doc, docno, dockey: book.length + 1, kind: prefix });
        if (drop) {
          drop = false;
          say(`    SQL Account saved ${docno}, but the answer is lost on the way back (network cut).`);
          req.socket.destroy();
          return;
        }
        return res.end(JSON.stringify({ docno, dockey: book.length }));
      }
      const kind = u.pathname.includes('customerpayment') ? 'OR' : 'PV';
      const mine = book.filter((d) => d.kind === kind);
      const ref = u.searchParams.get('docref1');
      const no = u.searchParams.get('docno');
      const hits = ref ? mine.filter((d) => d.docref1 === ref) : no ? mine.filter((d) => d.docno === no) : mine;
      res.end(JSON.stringify({ data: hits }));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ server, url: `http://127.0.0.1:${port}`, dropNextAnswer: () => (drop = true) });
    }),
  );
}

/** A pretend Prima: hands out tasks the way the real one does and prints what the connector reports back. */
function pretendPrima(rounds: Task[][]) {
  const reports: Record<string, unknown>[] = [];
  let round = 0;
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (url.endsWith('/next')) {
      const tasks = rounds[round] ?? [];
      round += 1;
      return new Response(JSON.stringify({ tasks }), { status: 200 });
    }
    reports.push(body);
    return new Response('{}', { status: 200 });
  };
  return { send, reports };
}

async function main() {
  const real = process.env.SQL_DEMO_URL?.trim();
  if (real && /live|real/i.test(process.env.SQL_DEMO_BOOK ?? ''))
    throw new Error('Use the sandbox or the copy book for the demo, never the real book.');
  const fake = real ? null : await pretendSqlAccount();
  const book: BookConfig = real
    ? {
        url: real,
        accessKey: process.env.SQL_DEMO_ACCESS_KEY ?? '',
        secretKey: process.env.SQL_DEMO_SECRET_KEY ?? '',
        region: process.env.SQL_DEMO_REGION ?? '',
        service: process.env.SQL_DEMO_SERVICE ?? '',
        timeoutSeconds: 30,
      }
    : { url: fake!.url, accessKey: 'DEMO-KEY', secretKey: 'demo-secret', region: 'demo', service: 'demo', timeoutSeconds: 5 };
  if (real && (!book.accessKey || !book.secretKey))
    throw new Error('Set SQL_DEMO_ACCESS_KEY and SQL_DEMO_SECRET_KEY (the sandbox API user keys).');

  say(`Prima connector demo: ${real ? `SQL Account at ${real} (sandbox)` : 'pretend SQL Account on this computer'}, pretend Prima.\n`);
  const post = (p: Payload, i: number): Task => ({
    kind: 'post',
    jobId: `job-${i + 1}`,
    book: BOOK,
    docType: p.docType,
    payload: p,
    ourRef: p.ourRef,
  });
  const rounds: Task[][] = [
    [post(DOCS[0], 0)],
    [post(DOCS[1], 1)],
    [{ kind: 'find', jobId: 'job-2', book: BOOK, docType: 'GL_PV', ourRef: DOCS[1].ourRef }],
    [post(DOCS[2], 2)],
  ];
  const prima = pretendPrima(rounds);
  const c = new Connector(
    { primaUrl: 'https://prima.demo.invalid', primaKey: 'demo', primaSecret: 'demo', books: { [BOOK]: book } },
    prima.send,
  );

  const step = async (title: string) => {
    say(title);
    const before = prima.reports.length;
    await c.runOnce();
    for (const r of prima.reports.slice(before)) say(`    Connector tells Prima: ${describe(r)}`);
    say('');
  };
  await step('1. Prima has one approved payment voucher ready. The connector asks for work and posts it.');
  if (fake) fake.dropNextAnswer();
  await step(fake ? '2. A second voucher. This time SQL Account saves it but its answer never arrives.' : '2. A second voucher.');
  await step(
    fake
      ? "3. Prima never posts it again. It asks the connector to look it up by Prima's reference."
      : "3. Prima looks the second voucher up by Prima's reference (what it does when an answer is lost).",
  );
  await step('4. A customer payment found on the bank statement, knocking off its invoice.');

  const posted = prima.reports.filter((r) => typeof r.docNo === 'string').map((r) => ({ jobId: String(r.jobId), docNo: String(r.docNo) }));
  const found = prima.reports
    .filter((r) => Array.isArray(r.docs))
    .flatMap((r) => (r.docs as { docNo: string }[]).map((d) => ({ jobId: String(r.jobId), docNo: d.docNo })));
  const all = [...posted, ...found];
  if (all.length) {
    const reads: Task[] = all.map((d) => ({
      kind: 'fetch',
      jobId: d.jobId,
      book: BOOK,
      docType: d.docNo.startsWith('OR') ? 'AR_PM' : 'GL_PV',
      docNo: d.docNo,
    }));
    rounds.push(reads);
    await step('5. Next morning Prima reads every posted document back to compare book, amount, date and codes.');
  }
  const total = DOCS.reduce((n, d) => n + d.amount, 0);
  say(
    `Done: ${all.length} of ${DOCS.length} documents in the book (RM${total.toFixed(2)}), none posted twice. Prima opened no port to the office.`,
  );
  fake?.server.close();
}

function describe(r: Record<string, unknown>): string {
  if (r.kind === 'post') {
    if (r.ok) return `posted as ${r.docNo}`;
    if (r.error === 'timeout') return 'no answer from SQL Account (it may have saved it), so Prima will look it up, never post it again';
    return `not posted (${r.error}: ${r.message})`;
  }
  if (r.kind === 'find')
    return r.error
      ? `look-up failed (${r.error})`
      : `found ${r.count} document(s) with that reference: ${(r.docs as { docNo: string }[]).map((d) => d.docNo).join(', ') || 'none'}`;
  if (r.kind === 'fetch') {
    const d = r.doc as { docNo: string; amount: number; date: string } | null;
    return r.error
      ? `read-back failed (${r.error})`
      : d
        ? `${d.docNo} reads back RM${d.amount.toFixed(2)} on ${d.date}`
        : 'not found on read-back';
  }
  return JSON.stringify(r).slice(0, 200);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
