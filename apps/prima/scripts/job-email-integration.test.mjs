import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const data = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const compile = (p) =>
  ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
const { jobEmailClient, validOutlookMessageLink, previewStillCurrent } = await import(
  data(compile('connections/mail/job-emails-client.ts'))
);
const token = 'a'.repeat(64) + '.' + 'b'.repeat(43),
  link = 'https://outlook.office.com/mail/id/AAAAAAAAAAAAAAAAAAAA';
const snapshot = {
  subject: 'Synthetic',
  from: null,
  to: [],
  cc: [],
  sentAt: null,
  receivedAt: null,
  body: 'Synthetic only',
  bodyTruncated: false,
  hasAttachments: false,
  webLink: link,
  internetMessageId: '<synthetic@example.invalid>',
};
const identity = { serviceId: 'mail', userId: 'u1', jobId: 'j1' };
test('supported Outlook shapes validate locally without a provider call', () => {
  for (const v of [
    link,
    'https://outlook.office.com/mail/u/0/inbox/id/AAAAAAAAAAAAAAAAAAAA',
    'https://outlook.office365.com/owa/?ItemID=AAAAAAAAAAAAAAAAAAAA',
  ])
    assert.equal(validOutlookMessageLink(v), true);
  for (const v of [
    'javascript:alert(1)',
    'https://evil.invalid/mail/id/AAAAAAAAAAAAAAAAAAAA',
    'https://outlook.office.com/redirect?ItemID=AAAAAAAAAAAAAAAAAAAA',
    link + '?token=secret',
    link + '#secret',
    link + '?ItemID=other',
    link + '?popoutv2=1&popoutv2=2',
  ])
    assert.equal(validOutlookMessageLink(v), false, v);
});
test('preview validates identity and opaque signed token; attach preserves exact token without retry', async () => {
  const calls = [];
  const c = jobEmailClient(async (method, path, body) => {
    calls.push({ method, path, body });
    if (path.endsWith('/preview')) return { ...identity, previewToken: token, expiresAt: '2099-01-01T00:00:00Z', snapshot };
    throw Error('lost response');
  });
  const p = await c.preview('u1', 'j1', link);
  assert.equal(p.previewToken, token);
  await assert.rejects(c.attach('u1', 'j1', link, p.previewToken));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, { outlookLink: link, previewToken: token });
});
test('wrong actor/job and malformed preview token cannot reach a usable preview', async () => {
  for (const change of [{ userId: 'u2' }, { jobId: 'j2' }, { previewToken: 'hash-only' }, { expiresAt: 'bad' }]) {
    const c = jobEmailClient(async () => ({ ...identity, previewToken: token, expiresAt: '2099-01-01T00:00:00Z', snapshot, ...change }));
    await assert.rejects(c.preview('u1', 'j1', link));
  }
});
test('setup request carries only operation identity, never the email link or body', async () => {
  let sent;
  const c = jobEmailClient(async (_m, _p, b) => {
    sent = b;
    return { serviceId: 'mail', userId: 'u1', requestId: 'r1', ticketRef: 'IT-1', ticketId: 'i1', replayed: false };
  });
  assert.equal((await c.setup('u1', 'r1')).ticketRef, 'IT-1');
  assert.deepEqual(sent, { requestId: 'r1' });
});
test('status never silently changes the approved 30-day copy retention', async () => {
  for (const keepDays of [29, 31, '30', NaN])
    await assert.rejects(
      jobEmailClient(async () => ({ serviceId: 'mail', userId: 'u1', status: 'ConfiguredNotVerified', keepDays })).status('u1'),
    );
});
import { HttpApi } from './http-test-loader.mjs';
function client() {
  const a = new HttpApi('https://synthetic.invalid');
  a.ready = async () => ({
    ms: { account: () => ({ homeAccountId: 'home-a', tenantId: 'tenant', localAccountId: 'oid-a' }), token: async () => 'synthetic-ms' },
  });
  a.token = 'dev-token';
  return a;
}
test('job email transport is Microsoft-only and cannot invoke Mail Send or arbitrary endpoints', async () => {
  const a = client(),
    old = global.fetch,
    calls = [];
  global.fetch = async (url, o) => {
    calls.push({ url, o });
    return { ok: true, json: async () => (url.endsWith('/me') ? { user: { id: 'u1' } } : {}) };
  };
  try {
    await a.m365Call('u1', 'GET', '/connections/mail/jobs/status');
    assert.equal(calls[0].o.headers.authorization, 'Bearer synthetic-ms');
    assert.equal(calls[0].o.credentials, 'omit');
    for (const path of [
      '/connections/mail/drafts/x/send',
      '/connections/powerbi',
      '/it/jobs',
      '/connections/mail/jobs/j1/emails?x=1',
      '/connections/mail/jobs/../emails',
    ])
      await assert.rejects(a.m365Call('u1', 'POST', path, {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});
test('missing Microsoft session refuses before fetch despite development bearer', async () => {
  const old = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    throw Error();
  };
  try {
    for (const ms of [null, { account: () => null }, { account: () => ({}), token: async () => '' }]) {
      const a = client();
      a.ready = async () => ({ ms });
      await assert.rejects(a.m365Call('u1', 'GET', '/connections/mail/jobs/status'));
    }
    assert.equal(calls, 0);
  } finally {
    global.fetch = old;
  }
});
const { requestMailboxSetup } = await import(data(compile('connections/mail/setup-request.ts')));
const op = '12345678-1234-4123-8123-123456789abc';
function marker() {
  let saved = null;
  return {
    get: () => saved,
    set: (x) => {
      saved = x;
    },
    remove: () => {
      saved = null;
    },
    claim: async (fn) => fn(),
  };
}
test('setup records only stable request ID before POST and retires confirmed receipt', async () => {
  const m = marker(),
    calls = [];
  const c = {
    setup: async (u, id) => {
      assert.equal(m.get(), id);
      calls.push([u, id]);
      return { ticketRef: 'IT-1', ticketId: 'i1' };
    },
  };
  await requestMailboxSetup(c, 'u1', m, () => op);
  assert.deepEqual(calls, [['u1', op]]);
  assert.equal(m.get(), null);
});
test('lost setup response survives a new helper instance and reuses original ID', async () => {
  const m = marker();
  await assert.rejects(
    requestMailboxSetup(
      {
        setup: async () => {
          throw Error();
        },
      },
      'u1',
      m,
      () => op,
    ),
  );
  assert.equal(m.get(), op);
  const calls = [];
  await requestMailboxSetup(
    {
      setup: async (u, id) => {
        calls.push(id);
        return { ticketRef: 'IT-1', ticketId: 'i1' };
      },
    },
    'u1',
    m,
    () => {
      throw Error('Must not generate a new operation');
    },
  );
  assert.deepEqual(calls, [op]);
  assert.equal(m.get(), null);
});
test('setup read/storage/claim failures and corrupt marker fail before POST', async () => {
  for (const mode of ['read', 'write', 'claim', 'corrupt']) {
    const m = marker();
    if (mode === 'read')
      m.get = () => {
        throw Error();
      };
    if (mode === 'write') m.set = () => {};
    if (mode === 'claim')
      m.claim = async () => {
        throw Error();
      };
    if (mode === 'corrupt') m.set('bad');
    let calls = 0;
    await assert.rejects(
      requestMailboxSetup(
        {
          setup: async () => {
            calls++;
          },
        },
        'u1',
        m,
        () => op,
      ),
    );
    assert.equal(calls, 0);
  }
});
test('setup holds the cross-tab claim through the awaited server receipt', async () => {
  const m = marker();
  let held = false;
  const base = m.claim;
  m.claim = async (fn) => {
    held = true;
    try {
      return await base(fn);
    } finally {
      held = false;
    }
  };
  await requestMailboxSetup(
    {
      setup: async () => {
        assert.equal(held, true);
        await Promise.resolve();
        assert.equal(held, true);
        return {};
      },
    },
    'u1',
    m,
    () => op,
  );
  assert.equal(held, false);
});
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
function component(initial) {
  let index = 0;
  const react = { ...React, useState: (value) => React.useState(index++ === 0 ? initial : value) };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/connections/mail/job-emails.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  new Function('require', 'module', 'exports', 'React', code)(
    (name) => {
      if (name === 'react') return react;
      if (name === './job-emails-client') return { validOutlookMessageLink, previewStillCurrent };
      if (name === './setup-request') return { mailboxSetupMarker: () => marker(), requestMailboxSetup };
      throw Error(name);
    },
    module,
    module.exports,
    React,
  );
  return module.exports.JobEmails;
}
test('initial loading/failure surface retains a retry control without provider requests during render', () => {
  let calls = 0;
  const c = new Proxy(
    {},
    {
      get: () => () => {
        calls++;
        throw Error();
      },
    },
  );
  const html = renderToStaticMarkup(React.createElement(component(null), { client: c, userId: 'u1', jobId: 'j1' }));
  assert.match(html, /Retry setup status/);
  assert.equal(calls, 0);
});
test('unconfigured mailbox still offers link-led IT setup and no message preview/provider read', () => {
  let calls = 0;
  const c = new Proxy(
    {},
    {
      get: () => () => {
        calls++;
        throw Error();
      },
    },
  );
  const html = renderToStaticMarkup(
    React.createElement(component({ configured: false, keepDays: 30 }), { client: c, userId: 'u1', jobId: 'j1' }),
  );
  assert.match(html, /Outlook email link/);
  assert.match(html, /Request Outlook setup from IT/);
  assert.match(html, /no email link, message ID, subject or body/);
  assert.doesNotMatch(html, /Preview this email|Attach to this job/);
  assert.equal(calls, 0);
});
test('account switch during token acquisition or identity check prevents mutation', async () => {
  for (const phase of ['token', 'identity', 'wrong-owner']) {
    const a = client(),
      old = global.fetch;
    let account = { homeAccountId: 'a', tenantId: 't', localAccountId: 'a' },
      posts = 0;
    a.ready = async () => ({
      ms: {
        account: () => account,
        token: async () => {
          if (phase === 'token') account = { homeAccountId: 'b', tenantId: 't', localAccountId: 'b' };
          return 'pinned-token';
        },
      },
    });
    global.fetch = async (url, o) => {
      if (o.method === 'POST') posts++;
      if (phase === 'identity') account = { homeAccountId: 'b', tenantId: 't', localAccountId: 'b' };
      return { ok: true, json: async () => ({ user: { id: phase === 'wrong-owner' ? 'u2' : 'u1' } }) };
    };
    try {
      await assert.rejects(a.m365Call('u1', 'POST', '/connections/mail/jobs/setup', { requestId: op }));
      assert.equal(posts, 0);
    } finally {
      global.fetch = old;
    }
  }
});

test('preview expiry is checked at action time including exact boundary and invalid clock', () => {
  const at = Date.parse('2026-10-31T16:00:00Z');
  assert.equal(previewStillCurrent('2026-10-31T16:00:00Z', at - 1), true);
  for (const now of [at, at + 1, NaN, Infinity]) assert.equal(previewStillCurrent('2026-10-31T16:00:00Z', now), false);
  const ui = fs.readFileSync(new URL('../apps/web/src/connections/mail/job-emails.tsx', import.meta.url), 'utf8');
  assert.ok(ui.indexOf('if(!previewStillCurrent(preview.data.expiresAt))') < ui.indexOf("pending.current={kind:'attach'"));
});

test('configuration-only status decodes fixed reasons and owner-bound open setup ticket', async () => {
  const base = {
    serviceId: 'mail',
    userId: 'u1',
    status: 'NotConfigured',
    keepDays: 30,
    providerVerified: false,
    setupReason: 'StorageNotReady',
    setupRequest: { ticketId: 't1', ticketRef: 'IT-1', status: 'open' },
  };
  const r = await jobEmailClient(async () => base).status('u1');
  assert.equal(r.setupRequest.ticketRef, 'IT-1');
  assert.equal(r.providerVerified, false);
  for (const patch of [
    { providerVerified: true },
    { setupReason: 'private error' },
    { userId: 'other' },
    { setupRequest: { ...base.setupRequest, status: 'closed' } },
    { setupRequest: { ...base.setupRequest, ticketRef: '' } },
  ])
    await assert.rejects(jobEmailClient(async () => ({ ...base, ...patch })).status('u1'));
});
