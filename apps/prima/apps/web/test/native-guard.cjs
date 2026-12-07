// Guard phone app helpers (apps/web/src/native-guard.ts), evaluated from the exact TS with a stubbed Capacitor.
// Synthetic values only; no phone, browser or server.
const J = (x) => JSON.parse(JSON.stringify(x));
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/native-guard.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function load(native, platform = 'android') {
  const calls = [];
  const beat = {
    start: async (o) => calls.push(['beat-start', o]),
    stop: async () => calls.push(['beat-stop']),
    status: async () => ({ running: true, last: null }),
  };
  const out = {};
  const plugin = {
    addWatcher: async (opts, cb) => (calls.push(['add', opts]), (plugin.cb = cb), 'w1'),
    removeWatcher: async (o) => calls.push(['remove', o.id]),
    openSettings: async () => calls.push(['settings']),
  };
  vm.runInNewContext(compiled, {
    exports: out,
    require: (id) =>
      id === '@capacitor/core'
        ? {
            Capacitor: { isNativePlatform: () => native, getPlatform: () => platform },
            registerPlugin: (n) => (n === 'DutyBeat' ? beat : plugin),
          }
        : {},
    Date,
    URLSearchParams,
  });
  return { ...out, calls, plugin };
}

(async () => {
  const web = load(false);
  const app = load(true);
  // 1. Only the app is native.
  assert.equal(web.isNativeApp(), false);
  assert.equal(app.isNativeApp(), true);

  // 2. A heartbeat is due on the rule interval (60 s), allowing 5 s of timer drift; never twice in a burst of fixes.
  assert.equal(app.beatDue(null, 1_000_000, 60), true);
  assert.equal(app.beatDue(1_000_000, 1_030_000, 60), false);
  assert.equal(app.beatDue(1_000_000, 1_055_000, 60), true);
  assert.equal(app.beatDue(1_000_000, 1_054_000, 60), false);

  // 3. A watcher fix is reused for up to 2 minutes, then the GPS is asked again.
  const fix = { lat: 3.1, lng: 101.6, accuracyM: 8, atMs: 1_000_000 };
  assert.deepEqual(J(app.freshFix(fix, 1_100_000)), fix);
  assert.equal(app.freshFix(fix, 1_120_001), null);
  assert.equal(app.freshFix(null, 1_000_000), null);

  // 4. The office link, pasted into the app, gives the enrolment; anything else gives nothing.
  assert.deepEqual(J(app.enrolLinkParts('https://prima.example/#guard-phone?u=u-1&p=gp-2&c=ABCD2345')), {
    userId: 'u-1',
    phoneId: 'gp-2',
    code: 'ABCD2345',
  });
  assert.deepEqual(J(app.enrolLinkParts('  #guard-phone?c=ZZ99ZZ99&u=u-9&p=gp-9 ')), { userId: 'u-9', phoneId: 'gp-9', code: 'ZZ99ZZ99' });
  assert.equal(app.enrolLinkParts('https://prima.example/#guard-phone?u=u-1&p=gp-2'), null);
  assert.equal(app.enrolLinkParts('hello'), null);

  // 5. In a browser the watcher never starts; in the app it starts with a visible notice and stops cleanly.
  const stopWeb = await web.watchOnDuty(
    () => assert.fail('no fix in a browser'),
    () => {},
  );
  stopWeb();
  assert.equal(web.calls.length, 0);
  const got = [];
  const errs = [];
  const stop = await app.watchOnDuty(
    (f) => got.push(f),
    (m) => errs.push(m),
  );
  assert.equal(app.calls[0][0], 'add');
  assert.match(app.calls[0][1].backgroundMessage, /only during your shift/);
  assert.equal(app.calls[0][1].requestPermissions, true);
  app.plugin.cb({ latitude: 3.2, longitude: 101.7, accuracy: 12.4, time: 5 });
  assert.deepEqual(J(got), [{ lat: 3.2, lng: 101.7, accuracyM: 12, atMs: 5 }]);
  app.plugin.cb(undefined, { code: 'NOT_AUTHORIZED', message: 'x' });
  assert.match(errs[0], /not allowed/);
  stop();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(J(app.calls.at(-1)), ['remove', 'w1']);

  // 6. Android with the server address: the app's own service sends (the screen pauses when locked), with the token
  //    and the rule interval, and no second watcher; it stops when the screen says so. A plain http address or no
  //    sign-in falls back to the watcher; the iPhone always uses the watcher.
  const target = { url: 'https://api.example/api/guard-phone/me/heartbeat', token: 'tok-1' };
  assert.equal(app.nativeSender('android', target), true);
  assert.equal(app.nativeSender('ios', target), false);
  assert.equal(app.nativeSender('android', null), false);
  assert.equal(app.nativeSender('android', { url: 'http://api.example/x', token: 't' }), false);
  const droid = load(true, 'android');
  const stopBeat = await droid.watchOnDuty(
    () => {},
    () => {},
    { target, intervalSec: 60 },
  );
  assert.equal(droid.calls.length, 1);
  assert.equal(droid.calls[0][0], 'beat-start');
  assert.deepEqual(J([droid.calls[0][1].url, droid.calls[0][1].token, droid.calls[0][1].intervalSec]), [target.url, 'tok-1', 60]);
  assert.match(droid.calls[0][1].text, /only during your shift/);
  stopBeat();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(J(droid.calls.at(-1)), ['beat-stop']);
  const iphone = load(true, 'ios');
  await iphone.watchOnDuty(
    () => {},
    () => {},
    { target, intervalSec: 60 },
  );
  assert.equal(iphone.calls[0][0], 'add');
  const noSign = load(true, 'android');
  await noSign.watchOnDuty(
    () => {},
    () => {},
    { target: null, intervalSec: 60 },
  );
  assert.equal(noSign.calls[0][0], 'add');
  console.log('native-guard: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
