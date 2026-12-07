// The Prima connector for SQL Account. Synthetic data, a fake Prima and a fake SQL Account API Service on this machine.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Connector, primaHeaders, type Task } from '../src/connector';
import { SqlAccountApi, readDoc, toSql, type BookConfig, type PvPayload } from '../src/sql-account';
import { signV4 } from '../src/sigv4';

const PV: PvPayload = {
  docType: 'GL_PV',
  date: '2026-11-30',
  payee: 'SYARIKAT BEKALAN PEJABAT',
  payeeCode: '400-S001',
  bankCode: '310-000',
  amount: 250.5,
  description: 'Synthetic supplies',
  bankRef: 'M2U-1',
  ourRef: 'PRIMA-pay-1-r1',
};

describe('AWS Signature Version 4', () => {
  it('matches the published AWS test vector (get-vanilla)', () => {
    const h = signV4({
      method: 'GET',
      url: 'https://example.amazonaws.com/',
      accessKey: 'AKIDEXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 'service',
      now: new Date('2015-08-30T12:36:00Z'),
    });
    assert.equal(h['x-amz-date'], '20150830T123600Z');
    assert.equal(
      h.authorization,
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });
});

describe('SQL Account documents', () => {
  it('writes a payment voucher with Prima reference and reads a document back in either case', () => {
    const doc = toSql(PV);
    assert.equal(doc.docref1, 'PRIMA-pay-1-r1');
    assert.equal(doc.docamt, 250.5);
    assert.deepEqual((doc.sdsdocdetail as { code: string }[])[0].code, '400-S001');
    assert.deepEqual(
      readDoc({
        data: [
          {
            DOCNO: 'PV-9',
            DOCKEY: 9,
            DOCDATE: '2026-11-30',
            DOCAMT: '250.50',
            PAYMENTMETHOD: '310-000',
            DOCREF1: 'PRIMA-pay-1-r1',
            sdsDocDetail: [{ CODE: '400-S001' }],
          },
        ],
      }),
      {
        docNo: 'PV-9',
        docKey: '9',
        date: '2026-11-30',
        amount: 250.5,
        codes: ['310-000', '400-S001'],
        ourRef: 'PRIMA-pay-1-r1',
      },
    );
    assert.equal(readDoc({ data: [] }), null);
  });
});

describe('the connector against a fake SQL Account on this machine', () => {
  let server: Server;
  let port = 0;
  const seen: { method: string; url: string; auth: string; body: string }[] = [];
  let mode: 'ok' | 'reject' | 'closed' | 'hang' = 'ok';
  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization ?? ''), body });
        if (mode === 'hang') return; // never answers
        res.setHeader('content-type', 'application/json');
        const pv = (no: string, ref: string) => ({
          docno: no,
          dockey: no.replace(/\D/g, ''),
          docdate: '2026-11-30',
          docamt: 250.5,
          docref1: ref,
        });
        if (req.method === 'GET') {
          const u = req.url!;
          // A filter SQL Account ignores: the whole list comes back, none of it ours.
          if (u.includes('PRIMA-ignored'))
            return res.end(JSON.stringify({ data: [pv('PV-1', 'OTHER-1'), pv('PV-2', ''), pv('PV-3', 'PRIMA-pay-9-r1')] }));
          if (u.includes('PRIMA-two')) return res.end(JSON.stringify({ data: [pv('PV-5', 'PRIMA-two'), pv('PV-6', 'PRIMA-two')] }));
          return res.end(JSON.stringify({ data: u.includes('PRIMA-none') ? [] : [pv('PV-7', 'PRIMA-pay-1-r1')] }));
        }
        if (mode === 'reject') return ((res.statusCode = 400), res.end(JSON.stringify({ message: 'Code 400-S001 not found' })));
        if (mode === 'closed')
          return ((res.statusCode = 400), res.end(JSON.stringify({ message: 'Transaction date is in a closed period' })));
        res.end(JSON.stringify({ docno: 'PV-7', dockey: 7 }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  const book = (p = port, timeoutSeconds = 5): BookConfig => ({
    url: `http://127.0.0.1:${p}`,
    accessKey: 'AKID-SYN',
    secretKey: 'secret-syn',
    region: 'test-region',
    service: 'test-service',
    timeoutSeconds,
  });

  it('posts a signed document and returns its number; refusals and closed periods are told apart', async () => {
    mode = 'ok';
    const api = new SqlAccountApi(book());
    assert.deepEqual(await api.post(PV), { ok: true, docNo: 'PV-7', docKey: '7' });
    const last = seen[seen.length - 1];
    assert.equal(last.url, '/paymentvoucher');
    assert.match(
      last.auth,
      /^AWS4-HMAC-SHA256 Credential=AKID-SYN\/\d{8}\/test-region\/test-service\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    mode = 'reject';
    assert.deepEqual(await api.post(PV), { ok: false, error: 'rejected', message: 'Code 400-S001 not found' });
    mode = 'closed';
    assert.equal(((await api.post(PV)) as { error: string }).error, 'closed_period');
    mode = 'ok';
    assert.deepEqual(
      (await api.findByRef('GL_PV', 'PRIMA-pay-1-r1')).map((d) => d.docNo),
      ['PV-7'],
    );
    assert.deepEqual(await api.findByRef('GL_PV', 'PRIMA-none'), []);
    assert.equal((await api.fetchDoc('GL_PV', 'PV-7'))!.amount, 250.5);
    assert.equal(seen[seen.length - 1].url, '/paymentvoucher/*?docno=PV-7');
  });

  it('never passes off another document as ours: only exact reference matches, and every one of them', async () => {
    mode = 'ok';
    const api = new SqlAccountApi(book());
    // The answer held three documents, none with our reference: nothing is ours.
    assert.deepEqual(await api.findByRef('GL_PV', 'PRIMA-ignored'), []);
    // Two documents carry our reference: both go back, so Prima sends the job to Finance.
    assert.deepEqual(
      (await api.findByRef('GL_PV', 'PRIMA-two')).map((d) => d.docNo),
      ['PV-5', 'PV-6'],
    );
    // A read-back by number returns only that exact number.
    assert.equal(await api.fetchDoc('GL_PV', 'PV-8'), null);
  });

  it('nothing listening is "network" (safe to try again); no answer after sending is "timeout" (looked up, never resent)', async () => {
    const closed = createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const dead = (closed.address() as { port: number }).port;
    closed.close();
    assert.equal(((await new SqlAccountApi(book(dead)).post(PV)) as { error: string }).error, 'network');
    mode = 'hang';
    assert.equal(((await new SqlAccountApi(book(port, 1)).post(PV)) as { error: string }).error, 'timeout');
    mode = 'ok';
  });

  it('asks Prima for work with a signed call, does each task and reports every answer', async () => {
    mode = 'ok';
    const tasks: Task[] = [
      { kind: 'post', jobId: 'job-1', book: 'BOOK-A', docType: 'GL_PV', payload: PV, ourRef: PV.ourRef },
      { kind: 'find', jobId: 'job-2', book: 'BOOK-A', docType: 'GL_PV', ourRef: 'PRIMA-none' },
      { kind: 'fetch', jobId: 'job-3', book: 'BOOK-A', docType: 'GL_PV', docNo: 'PV-7' },
      { kind: 'post', jobId: 'job-4', book: 'BOOK-UNKNOWN', docType: 'GL_PV', payload: PV, ourRef: PV.ourRef },
    ];
    const reports: Record<string, unknown>[] = [];
    const fakePrima = (async (url: string, init: RequestInit) => {
      const body = String(init.body);
      const h = init.headers as Record<string, string>;
      assert.equal(h['x-signature'], createHmac('sha256', 'prima-secret').update(`${h['x-timestamp']}.${body}`).digest('hex'));
      if (url.endsWith('/next')) return new Response(JSON.stringify({ tasks }));
      reports.push(JSON.parse(body));
      return new Response('{}');
    }) as typeof fetch;
    const c = new Connector(
      { primaUrl: 'https://prima.example.test', primaKey: 'k', primaSecret: 'prima-secret', books: { 'BOOK-A': book() } },
      fakePrima,
    );
    const r = await c.runOnce();
    assert.deepEqual(r, { tasks: 4, reported: 4, off: undefined, errors: [] });
    assert.deepEqual(reports[0], { jobId: 'job-1', kind: 'post', ok: true, docNo: 'PV-7', docKey: '7' });
    assert.deepEqual(reports[1], { jobId: 'job-2', kind: 'find', docs: [], count: 0 });
    assert.equal((reports[2].doc as { docNo: string; book: string }).book, 'BOOK-A');
    assert.equal(reports[3].error, 'network');
    assert.match(String(reports[3].message), /no SQL Account key for book BOOK-UNKNOWN/);
  });

  it('signs calls to Prima the way Prima checks them', () => {
    const h = primaHeaders('{"max":5}', 'k', 's', Date.parse('2026-11-30T01:00:00Z'));
    assert.equal(h['x-timestamp'], '2026-11-30T01:00:00.000Z');
    assert.equal(h['x-signature'], createHmac('sha256', 's').update('2026-11-30T01:00:00.000Z.{"max":5}').digest('hex'));
  });
});
