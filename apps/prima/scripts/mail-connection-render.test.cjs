const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  ts = require('typescript'),
  React = require('react'),
  { renderToStaticMarkup } = require('react-dom/server');
const source = fs.readFileSync('apps/web/src/connections/mail/connection-card.tsx', 'utf8');
function render(patch = {}) {
  const state = {
      owner: 'u1',
      phase: 'idle',
      configured: false,
      pending: false,
      failure: false,
      storageBlocked: false,
      ticketRef: null,
      ...patch,
    },
    exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (id) =>
        id === 'react'
          ? React
          : id === 'react/jsx-runtime'
            ? require('react/jsx-runtime')
            : id === './setup-request'
              ? { mailboxSetupMarker: () => ({}) }
              : id === './connection-session'
                ? {
                    MailConnectionSession: class {
                      snapshot = () => state;
                      subscribe = () => () => {};
                      start() {}
                      dispose() {}
                      refresh() {}
                      request() {}
                      cancelRead() {}
                    },
                  }
                : {},
    },
  );
  return renderToStaticMarkup(React.createElement(exports.MailConnectionCard, { userId: 'u1', client: {} }));
}
test('not configured Outlook is implemented selected-email workflow, not planned generic Mail', () => {
  const html = render();
  assert.match(html, /Not configured/);
  assert.match(html, /Opening Connections checks Prima.{1,6}s own settings only/);
  assert.match(html, /Request selected-email setup/);
  assert.match(html, /IT job you are authorized/);
  assert.doesNotMatch(html, /Check my access|>Send<|Planned/);
});
test('configured label never implies verified mailbox; message preview remains in job', () => {
  const html = render({ configured: true });
  assert.match(html, /Server setup present, mailbox access not yet verified/);
  assert.match(html, /job-specific preview checks actual access/);
  assert.doesNotMatch(html, /Request selected-email setup|Verified for you/);
});
test('known setup receipt is not connection and same-screen repeat is omitted', () => {
  const html = render({ ticketRef: 'IT-SYN' });
  assert.match(html, /IT-SYN/);
  assert.match(html, /not Microsoft consent or a connected mailbox/);
  assert.doesNotMatch(html, /Request selected-email setup/);
});
test('pending setup can reconcile, blocked recovery cannot submit, failure retains retry', () => {
  assert.match(render({ pending: true }), /Reconcile pending Outlook setup request/);
  const blocked = render({ storageBlocked: true, failure: true });
  assert.match(blocked, /Safe setup-request recovery storage is unavailable/);
  assert.match(blocked, /disabled=""[^>]*>Request selected-email setup/);
  assert.match(blocked, /Refresh Outlook setup status/);
});
test('previous-owner state is hidden before options or status can leak', () => {
  const html = render({ owner: 'other', ticketRef: 'OLD-PRIVATE' });
  assert.doesNotMatch(html, /OLD-PRIVATE|Request selected-email/);
  assert.match(html, /this account/);
});
test('Connections mounts only existing selected-mail client, not generic Send adapter', () => {
  const s = fs.readFileSync('apps/web/src/views/Connections.tsx', 'utf8');
  assert.match(s, /jobEmailClient\(/);
  assert.match(s, /api\.m365Call\(userId/);
  assert.match(s, /serviceId==='mail'\?<MailConnectionCard/);
  assert.doesNotMatch(s, /createRegistry\(\[.*mailAdapter|createRegistry\(\[.*powerBiAdapter/);
});

test('fixed setup reason is actionable without pretending provider verification', () => {
  assert.match(render({ setupReason: 'StorageNotReady' }), /Protected email storage needs administrator setup/);
  assert.match(render({ configured: true, setupReason: 'ReadyForSelectedPreview' }), /Actual message access is checked only/);
});
