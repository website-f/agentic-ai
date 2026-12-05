// The phone fallback's store on the desk computer (review of PR #263, 2 Dec 2026). Plain browser JavaScript kept as a
// string so the page and the tests run the same code.
//
// - Each operator's call sheet and unsent calls are locked to that operator: stored encrypted (AES-GCM) under a key
//   made from the operator's own CMS key (PBKDF2), so after sign-out the next person on the desk can neither read nor
//   send them. They are sent, under the operator who wrote them, the next time that operator signs in.
// - An operator can sign in while the CMS server is down only if their own sheet is already locked on this computer
//   (the key opens it); a wrong key opens nothing.
// - Sending is one at a time. A send removes only the calls it sent (by their line id), so a call written while a send
//   is on its way is kept. The server keeps each line id once.
// - All storage changes run one after another, so two changes never overwrite each other.
// - Anything older than 7 days is cleared (the server refuses calls older than that).
export const PHONE_QUEUE_JS = String.raw`
function phoneQueue(storage, subtle, sendCalls) {
  const PREFIX = 'cmsPhone:';
  const WEEK = 7 * 86400000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  let me = null; // { id, key, token }
  let chain = Promise.resolve();
  let sending = null;
  const serial = (fn) => { const next = chain.then(fn, fn); chain = next.catch(() => {}); return next; };
  async function keysFor(token) {
    const idBytes = new Uint8Array(await subtle.digest('SHA-256', enc.encode('prima-cms-phone-id:' + token)));
    const id = Array.from(idBytes.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = await subtle.importKey('raw', enc.encode(token), 'PBKDF2', false, ['deriveKey']);
    const key = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('prima-cms-phone:' + id), iterations: 100000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { id, key, token };
  }
  async function seal(value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, me.key, enc.encode(JSON.stringify(value))));
    return b64(iv) + '.' + b64(ct);
  }
  async function open(text, k) {
    const [iv, ct] = String(text).split('.');
    return JSON.parse(dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, k.key, unb64(ct))));
  }
  function raw(id, part) { try { return JSON.parse(storage.getItem(PREFIX + id + ':' + part) || 'null'); } catch { return null; } }
  function put(id, part, v) { try { if (v == null) storage.removeItem(PREFIX + id + ':' + part); else storage.setItem(PREFIX + id + ':' + part, JSON.stringify(v)); } catch {} }
  async function read(part) {
    const r = raw(me.id, part);
    if (!r) return null;
    try { return await open(r.box, me); } catch { return null; }
  }
  async function write(part, value, count) { put(me.id, part, { at: Date.now(), n: count == null ? null : count, box: await seal(value) }); }
  function tidy() {
    const now = Date.now();
    for (let i = storage.length - 1; i >= 0; i--) {
      const k = storage.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      try { const v = JSON.parse(storage.getItem(k) || 'null'); if (!v || now - v.at > WEEK) storage.removeItem(k); } catch { storage.removeItem(k); }
    }
    // The old open copies from before the lock.
    try { storage.removeItem('cmsCallSheet'); storage.removeItem('cmsPhoneCalls'); } catch {}
  }
  const calls = async () => (await read('calls')) || [];
  return {
    /** Online: the server took the key. Offline: only a key that opens this operator's own locked sheet. */
    async signIn(token, online) {
      tidy();
      const k = await keysFor(token);
      if (!online) {
        const r = raw(k.id, 'sheet');
        if (!r) throw new Error('No call sheet of yours is kept on this computer. Use the printed sheet and write calls on paper.');
        try { await open(r.box, k); } catch { throw new Error('Key not accepted.'); }
      }
      me = k;
      return this.sheet();
    },
    signOut() { me = null; sending = null; },
    signedIn() { return !!me; },
    sheet() { return me ? read('sheet') : Promise.resolve(null); },
    saveSheet(sheet) { return serial(async () => { if (me) await write('sheet', sheet); }); },
    add(call) { return serial(async () => { if (!me) throw new Error('Sign in first.'); const list = (await calls()).concat([call]).slice(-200); await write('calls', list, list.length); return list.length; }); },
    async waiting() { return me ? (await calls()).length : 0; },
    /** Calls kept locked for other operators on this computer (counts only). */
    lockedForOthers() {
      let n = 0;
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(PREFIX) || !k.endsWith(':calls') || (me && k === PREFIX + me.id + ':calls')) continue;
        try { n += Number(JSON.parse(storage.getItem(k) || 'null').n) || 0; } catch {}
      }
      return n;
    },
    /** Send this operator's calls once; a second call while one is on its way waits for it. */
    flush() {
      if (!me) return Promise.resolve({ sent: 0, refused: [] });
      if (sending) return sending;
      const who = me;
      sending = (async () => {
        const batch = await serial(() => calls());
        if (!batch.length || me !== who) return { sent: 0, refused: [] };
        const r = await sendCalls(batch, who.token);
        const bad = new Set((r.refused || []).map((x) => { const m = /^line (\d+):/.exec(String(x)); return m ? Number(m[1]) - 1 : -1; }));
        const done = new Set(batch.filter((_, i) => !bad.has(i)).map((c) => c.ref));
        await serial(async () => { if (me !== who) return; const left = (await calls()).filter((c) => !done.has(c.ref)); await write('calls', left, left.length); });
        return { sent: done.size, refused: r.refused || [] };
      })().finally(() => { sending = null; });
      return sending;
    },
  };
}
`;
