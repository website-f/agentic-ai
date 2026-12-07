import { PHONE_QUEUE_JS } from './phone-queue';
// The operator dashboard (plan section 6), first version: alarm queue, who has been told, device health and refused
// feeds. Plain HTML and one script file, so the page runs under a strict content security policy with no inline script.

export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CMS Command Centre</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header><h1>CMS Command Centre</h1><span id="clock"></span>
<form id="signin"><label>Operator key <input id="token" type="password" autocomplete="off" required></label><button>Sign in</button></form>
<button id="signout" hidden>Sign out</button></header>
<p class="rule">CMS watches and tells. The company decides and acts. Gate and panel commands are off.</p>
<main hidden id="app">
<p id="loadIssue" class="unk" role="status" aria-live="polite" hidden></p>
<section id="phone" aria-labelledby="phoneTitle" hidden><h2 id="phoneTitle">Phone fallback <span id="phoneState" role="status" aria-live="polite"></span></h2>
<p class="rule">If CMS cannot reach its server, keep this page open and work by phone: call from the sheet below and write each call here. Your sheet and calls are kept on this computer locked to your key: nobody else who signs in here can read or send them, and they are sent under your name when the line is back. Target: CMS back within 1 hour. Print the sheet at the start of each shift in case this computer fails too.</p>
<p><button id="printSheet" type="button">Print the call sheet</button> <span id="sheetAsOf" class="unk"></span></p>
<div id="phoneMode" hidden>
<form id="callForm"><fieldset><legend>Write a call made by phone</legend>
<label>Site <select id="callSite"><option value="">No site</option></select></label>
<label>Who was called <input id="callWho" required maxlength="80" autocomplete="off"></label>
<label>Phone <input id="callPhone" inputmode="tel" maxlength="20" autocomplete="off"></label>
<label>How it ended <select id="callOutcome"><option value="reached">Reached</option><option value="no_answer">No answer</option><option value="left_message">Left a message</option></select></label><br>
<label>What was said <textarea id="callSaid" rows="2" cols="50" required maxlength="500"></textarea></label><br>
<button>Save the call</button></fieldset></form>
<p id="callsWaiting" role="status" aria-live="polite"></p>
</div>
<label>Find a site <input id="sheetFind" type="search" autocomplete="off"></label>
<table id="sheet"><caption class="unk">Call order for each site: the site first, then its company, then the group.</caption><thead><tr><th scope="col">Company</th><th scope="col">Site</th><th scope="col">Call, in this order</th></tr></thead><tbody id="sheetRows"></tbody></table>
<p id="sheetGroup"></p>
</section>
<section id="assistant" lang="ms"><h2>Pembantu Pemantauan: perkara utama sekarang <span id="fcount"></span></h2>
<p class="rule">Cadangan sahaja, disusun mengikut keutamaan dengan sebabnya. Operator dan syarikat memutuskan. Pembantu ini tidak mengakui, menutup, menaikkan atau menyembunyikan penggera, dan tidak boleh mengawal sebarang peranti. Ambang masih cadangan.</p>
<p><button id="briefBtn" type="button">Ringkasan syif (draf)</button></p>
<div id="brief" hidden><p class="unk">Draf ringkasan daripada senarai di bawah, dibuat di pelayan dalaman CMS. Senarai di bawah ialah rekod; jika berbeza, ikut senarai.</p><p id="briefText" class="brieftext"></p></div>
<ol id="findings"></ol>
<h3>Sistem bersambung</h3><table><thead><tr><th>Sistem</th><th>Keadaan</th><th>Peranti (dalam talian / luar / belum didengar)</th><th>Peristiwa 24 jam</th><th>Ditolak 24 jam</th><th>Nota</th></tr></thead><tbody id="systems"></tbody></table></section>
<section id="handover" lang="ms"><h2>Serah tugas syif (Head Control)</h2>
<p class="rule">Jadual tugas dari Prima. Head Control yang keluar menulis serah tugas dalam jam terakhir syif; Head Control yang masuk mengambilnya. Rekod dihantar ke Prima (tanpa klip video).</p>
<p id="hoState"></p>
<ul id="hoItems"></ul>
<div id="hoForm" hidden><label>Nota<br><textarea id="hoNote" rows="3" cols="50"></textarea></label><br>
<button id="hoGive" type="button" hidden>Tulis serah tugas</button>
<button id="hoAgree" type="button" hidden>Setuju dan ambil alih</button>
<button id="hoDisagree" type="button" hidden>Ambil alih, tidak setuju</button></div></section>
<section><h2>Alarm queue <span id="count"></span></h2><table><thead><tr><th>Severity</th><th>What</th><th>Opened</th><th>State</th><th>Actions</th></tr></thead><tbody id="queue"></tbody></table></section>
<section><h2>Response, last 24 hours <span class="unk">(targets proposed, owner to confirm)</span></h2><table><thead><tr><th>Measure</th><th>All</th><th>Critical</th><th>High</th><th>Normal</th></tr></thead><tbody id="kpis"></tbody></table><p id="kpiDevices"></p><table><thead><tr><th>Company</th><th>Alarms</th><th>Acknowledge median</th><th>Over target</th><th>Waiting over target</th><th>False rate</th><th>Devices unknown</th></tr></thead><tbody id="kpiCompanies"></tbody></table></section>
<section id="clips" hidden><h2>Camera clips for Prima Home <span id="clipCount"></span></h2>
<p class="rule">Full recordings stay on the site recorder. Export a short clip (up to 120 seconds) only for an incident or a Prima Home request. Prima Home keeps it 6 months; CMS keeps no copy.</p>
<p><button id="clipRefresh" type="button">Check requests</button> <span id="clipState" role="status" aria-live="polite"></span></p>
<table><thead><tr><th>Asked</th><th>Site</th><th>What</th><th>Time</th><th>Reason</th><th>Answer</th></tr></thead><tbody id="clipRequests"></tbody></table>
<form id="clipForm"><fieldset><legend>Export a clip</legend>
<label>Prima Home request <input id="clipReq" maxlength="80" autocomplete="off"></label>
<label>CMS event <input id="clipEvent" maxlength="80" autocomplete="off"></label>
<label>Gate entry <input id="clipGate" maxlength="80" autocomplete="off"></label><br>
<label>Site <input id="clipSite" maxlength="80" autocomplete="off"></label>
<label>Camera <input id="clipDevice" maxlength="80" autocomplete="off"></label><br>
<label>From <input id="clipFrom" type="datetime-local" step="1" required></label>
<label>To <input id="clipTo" type="datetime-local" step="1" required></label><br>
<label>Why <input id="clipWhy" required maxlength="300" size="50" autocomplete="off"></label>
<button id="clipSend">Export and send</button></fieldset></form>
</section>
<section><h2>Who CMS told</h2><ul id="told"></ul></section>
<section><h2>Device health</h2><table><thead><tr><th>Device</th><th>Site</th><th>Kind</th><th>State</th><th>Last seen</th></tr></thead><tbody id="health"></tbody></table></section>
<section><h2>Gaps: nobody to tell</h2><ul id="gaps"></ul></section>
<section><h2>Refused feed messages</h2><ul id="refused"></ul></section>
<section><h2>Prima did not accept (kept, retried)</h2><ul id="parked"></ul></section>
</main>
<dialog id="closeDialog"><form id="closeForm" method="dialog">
<h2>Close alarm</h2><p id="closeWhat"></p>
<fieldset><legend>What was it?</legend>
<label><input type="radio" name="outcome" value="real" required> Real alarm (the company opens a case)</label><br>
<label><input type="radio" name="outcome" value="false"> False alarm</label></fieldset>
<label>Note (required)<br><textarea id="closeNote" rows="3" cols="40" required></textarea></label>
<p><button id="closeOk" value="ok">Close alarm</button> <button id="closeCancel" type="button">Cancel, keep it open</button></p>
</form></dialog>
<script src="/app.js"></script>
</body>
</html>`;

export const CSS = `:root{--bg:#f7f7f5;--fg:#1d1d1b;--muted:#666;--line:#ddd;--crit:#b3261e;--high:#c25e00;--ok:#1e7a3c}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#eee;--muted:#aaa;--line:#333;--crit:#ff6b60;--high:#ffa64d;--ok:#5fd38a}}
body{margin:0;font:14px/1.4 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
header{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid var(--line)}
h1{font-size:18px;margin:0}h2{font-size:15px;margin:16px 0 8px}
main,.rule{padding:0 16px}.rule{color:var(--muted)}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px;border-bottom:1px solid var(--line);vertical-align:top}
.critical{color:var(--crit);font-weight:600}.high{color:var(--high);font-weight:600}.on{color:var(--ok)}.off{color:var(--crit)}.unk{color:var(--muted)}
button{margin:2px}section{overflow-x:auto}
#findings{padding-left:20px}#findings li{margin:0 0 12px;padding:8px;border:1px solid var(--line);border-radius:6px}
#findings .why,#findings .next{margin:4px 0 0 0;padding-left:18px}#findings .next li,#findings .why li{border:0;margin:0;padding:0}
.done{opacity:.7}.brieftext{white-space:pre-wrap;border-left:3px solid var(--line);padding-left:10px}h3{font-size:14px;margin:12px 0 6px}
#phone.down{border:2px solid var(--crit);border-radius:6px;padding-bottom:8px}#phone label{display:inline-block;margin:4px 8px 4px 0}
#sheet a{color:inherit}
:focus-visible{outline:3px solid var(--high);outline-offset:2px}
@media print{header,.rule,main>section:not(#phone),#phoneMode,#printSheet,#sheetFind,label[for],dialog{display:none!important}main{display:block!important}#phone label{display:none}}
@media (max-width:600px){button{min-height:44px}}`;

export const SCRIPT = `${PHONE_QUEUE_JS}
(() => {
  const $ = (id) => document.getElementById(id);
  let token = '';
  try { token = sessionStorage.getItem('cmsToken') || ''; } catch {}
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const t = (iso) => iso ? new Date(iso).toLocaleString() : '';
  async function api(path, body, as) {
    const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + (as || token), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401) { if (!as || as === token) signOut(); throw new Error('Signed out'); }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed');
    return data;
  }
  function signOut() { token = ''; try { sessionStorage.removeItem('cmsToken'); } catch {} if (typeof phone !== 'undefined') { phone.signOut(); sheet = null; renderSheet(); } $('app').hidden = true; $('signout').hidden = true; $('signin').hidden = false; }
  function closeChoice(id) {
    return new Promise((resolve) => {
      const d = $('closeDialog'); const f = $('closeForm');
      f.reset(); $('closeWhat').textContent = 'Alarm ' + id.slice(0, 8);
      const done = (v) => { $('closeCancel').onclick = null; f.onsubmit = null; d.onclose = null; if (d.open) d.close(); resolve(v); };
      $('closeCancel').onclick = () => done(null);
      d.onclose = () => done(null);
      f.onsubmit = (e) => {
        e.preventDefault();
        const picked = f.querySelector('input[name=outcome]:checked');
        const note = $('closeNote').value.trim();
        if (!picked || !note) return;
        done({ outcome: picked.value, note });
      };
      d.showModal();
    });
  }
  async function act(id, verb) {
    const body = {};
    if (verb === 'actioned') { body.by = prompt('Who is acting on it?'); if (!body.by) return; }
    if (verb === 'close') {
      // Real or false is an explicit choice; Cancel only closes the dialog and leaves the alarm open.
      const choice = await closeChoice(id);
      if (!choice) return;
      body.outcome = choice.outcome; body.note = choice.note;
    }
    if (verb === 'escalate') { body.reason = prompt('Reason for escalating above the Regional OM (required)'); if (!body.reason) return; }
    try { await api('/api/alarms/' + encodeURIComponent(id) + '/' + verb, body); } catch (e) { alert(e.message); }
    load();
  }
  function render(s) {
    $('count').textContent = '(' + s.queue.length + ' open)';
    const q = $('queue'); q.replaceChildren();
    for (const a of s.queue) {
      const tr = el('tr');
      tr.append(el('td', a.severity, a.severity), el('td', a.summary + (a.repeats ? ' (x' + (a.repeats + 1) + ')' : '') + (a.restoredAt ? ' - restored' : '') + (a.notes && a.notes.length ? ' - ' + a.notes[a.notes.length - 1].text : '')), el('td', t(a.openedAt)), el('td', a.state + (a.actionBy ? ' by ' + a.actionBy : '')));
      const td = el('td');
      for (const [verb, label] of [['acknowledge','Acknowledge'],['actioned','Someone acting'],['close','Close'],['escalate','Escalate']]) {
        const b = el('button', label); b.addEventListener('click', () => act(a.id, verb)); td.append(b);
      }
      tr.append(td); q.append(tr);
    }
    const told = $('told'); told.replaceChildren();
    for (const n of s.notifications) told.append(el('li', t(n.at) + ' - ' + n.to.name + ' (' + n.to.role + ', ' + n.to.phone + '): ' + n.message));
    const h = $('health'); h.replaceChildren();
    for (const d of s.health) { const tr = el('tr'); tr.append(el('td', d.deviceId), el('td', d.siteId), el('td', d.kind), el('td', d.state === 'offline' ? 'OFFLINE' : d.state, d.state === 'online' ? 'on' : d.state === 'offline' ? 'off' : 'unk'), el('td', t(d.lastSeen) || 'never')); h.append(tr); }
    const g = $('gaps'); g.replaceChildren();
    for (const x of s.gaps) g.append(el('li', t(x.at) + ' - alarm ' + x.alarmId.slice(0, 8) + ': nobody set for ' + x.missingRoles.join(', ')));
    const r = $('refused'); r.replaceChildren();
    for (const x of s.refused) r.append(el('li', t(x.at) + ' - ' + x.source + ': ' + x.reason));
    const p = $('parked'); p.replaceChildren();
    for (const x of (s.primaRejected || [])) p.append(el('li', t(x.at) + ' - ' + x.kind + ' ' + x.id.slice(0, 12) + ': ' + x.reason + ' (tries: ' + x.attempts + ')'));
  }
  const m = (v) => v === null || v === undefined ? '-' : v + ' min';
  function renderKpis(k) {
    const rows = [
      ['Alarms', (f) => f.alarms],
      ['Time to acknowledge, median', (f) => m(f.ackMedianMin)],
      ['Time to acknowledge, 90% within', (f) => m(f.ackP90Min)],
      ['Acknowledged over target', (f) => f.ackOverTarget],
      ['Waiting now, over target', (f) => f.waitingOverTarget],
      ['Time to someone acting, median', (f) => m(f.actMedianMin)],
      ['Acting over target', (f) => f.actOverTarget],
      ['Time to close, median', (f) => m(f.closeMedianMin)],
      ['False alarms', (f) => f.falseAlarms + (f.falseRatePct === null ? '' : ' (' + f.falseRatePct + '%)')],
      ['Repeats', (f) => f.repeats],
    ];
    const b = $('kpis'); b.replaceChildren();
    for (const [label, get] of rows) { const tr = el('tr'); tr.append(el('td', label), el('td', String(get(k.all))), el('td', String(get(k.bySeverity.critical))), el('td', String(get(k.bySeverity.high))), el('td', String(get(k.bySeverity.normal)))); b.append(tr); }
    const d = k.devices;
    $('kpiDevices').textContent = 'Devices: ' + d.online + ' online, ' + d.offline + ' offline, ' + d.unknown + ' unknown' + (d.unknownPct === null ? '' : ' (' + d.unknownPct + '% unknown; unknown is never green)') + '. These are last reported states and alarm handling times; they do not show contracted post-minutes covered or recording integrity. Gaps: ' + k.gaps + '. Waiting to send to Prima: ' + k.toPrimaWaiting + '. Prima did not accept: ' + k.primaParked + '.';
    const c = $('kpiCompanies'); c.replaceChildren();
    for (const x of k.byCompany) { const tr = el('tr'); tr.append(el('td', x.companyId), el('td', String(x.figures.alarms)), el('td', m(x.figures.ackMedianMin)), el('td', String(x.figures.ackOverTarget)), el('td', String(x.figures.waitingOverTarget)), el('td', x.figures.falseRatePct === null ? '-' : x.figures.falseRatePct + '%'), el('td', x.devices.unknown + ' of ' + x.devices.total)); c.append(tr); }
  }
  const SEV = { critical: 'KRITIKAL', high: 'TINGGI', normal: 'BIASA', info: 'MAKLUMAT' };
  const STATE = { ok: 'Baik', attention: 'Perlu perhatian', quiet: 'Senyap', unknown: 'Tidak diketahui' };
  async function feedback(key, useful, li) {
    const note = useful ? '' : (prompt('Kenapa tidak berguna? (pilihan)') || '');
    try { await api('/api/assistant/feedback', { key, useful, note }); li.querySelector('.fb').textContent = 'Terima kasih, dicatat.'; } catch (e) { alert(e.message); }
  }
  function renderAssistant(v) {
    $('fcount').textContent = '(' + v.findings.length + ')';
    const ol = $('findings'); ol.replaceChildren();
    if (!v.findings.length) ol.append(el('li', 'Tiada penggera terbuka.'));
    for (const f of v.findings) {
      const li = el('li', undefined, f.allActioned ? 'done' : '');
      const head = el('div'); head.append(el('strong', SEV[f.severity] + ' ', f.severity), el('strong', f.title), el('span', ' - ' + f.alarmIds.length + ' penggera, sejak ' + t(f.firstOpenedAt), 'unk'));
      const why = el('ul', undefined, 'why'); for (const r of f.reasons) why.append(el('li', r));
      const next = el('ol', undefined, 'next'); for (const s of f.suggestions) next.append(el('li', s));
      const fb = el('div', undefined, 'fb');
      const yes = el('button', 'Berguna'); yes.addEventListener('click', () => feedback(f.key, true, li));
      const no = el('button', 'Tidak berguna'); no.addEventListener('click', () => feedback(f.key, false, li));
      fb.append(yes, no);
      li.append(head, el('div', 'Kenapa di sini:', 'unk'), why, el('div', 'Cadangan langkah seterusnya:', 'unk'), next, fb);
      ol.append(li);
    }
    const tb = $('systems'); tb.replaceChildren();
    for (const s of v.systems) {
      const tr = el('tr'); const d = s.devices;
      tr.append(el('td', s.label), el('td', STATE[s.state], s.state === 'ok' ? 'on' : s.state === 'quiet' ? 'off' : s.state === 'attention' ? 'high' : 'unk'), el('td', d.total ? d.online + ' / ' + d.offline + ' / ' + d.unknown : '-'), el('td', String(s.events24h)), el('td', String(s.refused24h)), el('td', s.note));
      tb.append(tr);
    }
  }
  function renderHandover(h) {
    const st = $('hoState'); const items = $('hoItems'); items.replaceChildren();
    $('hoGive').hidden = true; $('hoAgree').hidden = true; $('hoDisagree').hidden = true; $('hoForm').hidden = true;
    if (!h.roster) { st.textContent = 'Jadual tugas CMS belum diterima dari Prima.'; st.className = 'unk'; return; }
    st.className = '';
    const w = h.written; const k = h.taken;
    const parts = [];
    parts.push(h.ending ? 'Keluar: ' + (h.ending.staffName || 'tiada') + ' (tamat ' + t(h.ending.end) + ')' : 'Tiada syif sedang tamat');
    parts.push(h.starting ? 'Masuk: ' + (h.starting.staffName || 'tiada') + ' (mula ' + t(h.starting.start) + ')' : 'Tiada syif seterusnya dalam jadual');
    parts.push(w ? 'Ditulis ' + t(w.outgoing.at) + ': ' + w.outgoing.note : 'Belum ditulis');
    if (k) parts.push('Diambil ' + t(k.incoming.at) + (k.incoming.agree ? '' : ' (TIDAK SETUJU)') + ': ' + k.incoming.note);
    st.textContent = parts.join(' · ');
    if (w) for (const a of w.outgoing.openAlarms) items.append(el('li', a.kind + ': ' + a.summary + ' (' + a.state + ')'));
    const me = h.operator;
    const canGive = h.ending && h.ending.staffName === me && !w && Date.now() >= Date.parse(h.ending.end) - 3600000;
    const canTake = h.starting && h.starting.staffName === me && !k;
    if (canGive || canTake) { $('hoForm').hidden = false; $('hoGive').hidden = !canGive; $('hoAgree').hidden = !canTake; $('hoDisagree').hidden = !canTake; }
  }
  async function handover(path, body) {
    try { await api(path, Object.assign({ note: $('hoNote').value }, body)); $('hoNote').value = ''; load(); } catch (e) { alert(e.message); }
  }
  $('hoGive').addEventListener('click', () => handover('/api/handover/give', {}));
  $('hoAgree').addEventListener('click', () => handover('/api/handover/take', { agree: true }));
  $('hoDisagree').addEventListener('click', () => handover('/api/handover/take', { agree: false }));
  // Phone fallback (Fauzan, 2 Dec 2026: "Use phone in cms"; locked per operator after the review of PR #263). Off
  // unless the server says it is on (CMS_PHONE_FALLBACK=on). The sheet and calls are kept locked to the operator's key.
  const phone = phoneQueue(localStorage, crypto.subtle, (calls, as) => api('/api/phone-calls', { calls }, as));
  let fallbackOn = false; try { fallbackOn = sessionStorage.getItem('cmsPhoneOn') === '1'; } catch {}
  let sheet = null; let sheetAt = 0; let downSince = null; let fails = 0;
  const ROLE = { site_post: 'Site post', site_supervisor: 'Site supervisor', patrolling_officer: 'Patrolling officer', operations_manager: 'Operations Manager', regional_om: 'Regional OM', company_oncall: 'Company on call', company_manager: 'Company manager', building_management: 'Building management', ogm: 'OGM', operations_director: 'Operations Director', coo: 'COO', ceo: 'CEO', arms_control: 'Arms Control', it: 'IT', transport_head: 'Transport head' };
  const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  function setFallback(on) { fallbackOn = !!on; try { sessionStorage.setItem('cmsPhoneOn', on ? '1' : '0'); } catch {} $('phone').hidden = !fallbackOn; }
  function renderSheet() {
    const rows = $('sheetRows'); rows.replaceChildren();
    $('sheetAsOf').textContent = sheet ? 'Sheet from Prima of ' + t(sheet.asOf) + ', kept on this computer locked to your key.' : 'No call sheet of yours on this computer yet.';
    if (!sheet) { $('sheetGroup').textContent = ''; return; }
    const q = $('sheetFind').value.trim().toLowerCase();
    const sel = $('callSite'); const keep = sel.value; sel.replaceChildren(el('option', 'No site'));
    sel.firstChild.value = '';
    for (const s of sheet.sites) {
      const o = el('option', s.company + ' - ' + s.site); o.value = s.siteId; sel.append(o);
      if (q && !(s.site + ' ' + s.company).toLowerCase().includes(q)) continue;
      const tr = el('tr'); const td = el('td'); const ol = el('ol');
      for (const c of s.calls) { const li = el('li', (ROLE[c.role] || c.role) + ': ' + c.name + ' '); const a = el('a', c.phone); a.href = 'tel:' + c.phone.replace(/[^0-9+]/g, ''); li.append(a); ol.append(li); }
      if (!s.calls.length) ol.append(el('li', 'Nobody set for this site: call the group below.', 'off'));
      td.append(ol); tr.append(el('td', s.company), el('td', s.site), td); rows.append(tr);
    }
    sel.value = keep;
    $('sheetGroup').textContent = 'Group: ' + sheet.group.map((c) => (ROLE[c.role] || c.role) + ' ' + c.name + ' ' + c.phone).join(' · ');
  }
  async function showWaiting(note) {
    const n = await phone.waiting(); const others = phone.lockedForOthers();
    $('callsWaiting').textContent = (note ? note + ' ' : '') + (n ? n + ' call(s) of yours kept on this computer, sent when CMS is back.' : 'No calls of yours waiting.') + (others ? ' ' + others + ' call(s) of another operator are kept locked here until they sign in again.' : '');
  }
  async function sendCalls() {
    try { const r = await phone.flush(); await showWaiting(r.refused.length ? 'Not sent: ' + r.refused.join('; ') + '.' : ''); } catch (e) { await showWaiting('Calls written in phone mode could not be sent yet; they stay on this desk and are sent when the line is back.'); }
  }
  function lineDown() {
    if (!fallbackOn) return;
    fails++; if (fails < 2) return;
    if (!downSince) downSince = Date.now();
    $('phone').classList.add('down'); $('phoneMode').hidden = false;
    $('phoneState').textContent = '- CMS cannot reach its server since ' + hm(downSince) + '. Work by phone. Target back by ' + hm(downSince + 3600000) + '.';
    $('phoneState').className = 'off'; showWaiting();
  }
  async function lineUp() {
    fails = 0;
    if (!fallbackOn) return;
    if (downSince) { downSince = null; $('phoneState').textContent = '- Back online. Sending the calls written by phone.'; $('phoneState').className = 'on'; }
    $('phone').classList.remove('down'); $('phoneMode').hidden = (await phone.waiting()) === 0;
    await sendCalls();
    if (Date.now() - sheetAt > 5 * 60000) { try { sheet = await api('/api/callsheet'); sheetAt = Date.now(); await phone.saveSheet(sheet); renderSheet(); } catch (e) { loadIssue('Could not refresh the call sheet; the copy on this desk is from ' + (sheetAt ? new Date(sheetAt).toLocaleTimeString() : 'earlier') + '.'); } }
  }
  $('sheetFind').addEventListener('input', renderSheet);
  $('printSheet').addEventListener('click', () => { $('sheetFind').value = ''; renderSheet(); window.print(); });
  $('callForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const call = { ref: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10), at: new Date().toISOString(), siteId: $('callSite').value || null, called: $('callWho').value.trim(), phone: $('callPhone').value.trim(), said: $('callSaid').value.trim(), outcome: $('callOutcome').value };
    if (call.called.length < 2 || call.said.length < 3) return;
    try { await phone.add(call); $('callForm').reset(); await showWaiting(); $('callWho').focus(); } catch (err) { $('callsWaiting').textContent = err.message; }
  });
  setFallback(fallbackOn);
  renderSheet();
  async function phoneIn() { if (fallbackOn && !phone.signedIn() && token) { try { sheet = await phone.signIn(token, true); renderSheet(); } catch {} } }
  async function load() { if (!token) return; await phoneIn(); try { const st = await api('/api/state'); setFallback(st.phoneFallback); render(st); } catch (e) { if (token) lineDown(); return; } await phoneIn(); await lineUp();
    // Retest of 6 Dec 2026 (step 3): a part that could not load says so, instead of an empty box that looks like nothing.
    const missed = [];
    for (const [name, path, draw] of [['shift handover', '/api/handover', renderHandover], ['assistant', '/api/assistant', renderAssistant], ['response measures', '/api/kpis', renderKpis]]) {
      try { draw(await api(path)); } catch (e) { missed.push(name); }
    }
    loadIssue(missed.length ? 'Could not load: ' + missed.join(', ') + '. Shown as last loaded; it tries again on the next refresh.' : '');
  }
  function loadIssue(text) { const el = $('loadIssue'); el.textContent = text; el.hidden = !text; }
  $('signin').addEventListener('submit', async (e) => {
    e.preventDefault(); token = $('token').value; $('token').value = '';
    let st = null; let down = false;
    try { st = await api('/api/state'); } catch (err) { down = err instanceof TypeError; }
    if (st) { setFallback(st.phoneFallback); render(st); if (fallbackOn) { sheet = await phone.signIn(token, true); renderSheet(); } }
    else if (down && fallbackOn) {
      // CMS is down: an operator whose own sheet is locked on this computer works by phone.
      try { sheet = await phone.signIn(token, false); renderSheet(); fails = 1; lineDown(); } catch (err) { alert(err.message); token = ''; return; }
    } else { alert('Key not accepted'); token = ''; return; }
    try { sessionStorage.setItem('cmsToken', token); } catch {} $('app').hidden = false; $('signout').hidden = false; $('signin').hidden = true; if (st) { load(); loadClips(); }
  });
  $('signout').addEventListener('click', signOut);
  $('briefBtn').addEventListener('click', async () => {
    $('brief').hidden = false; $('briefText').textContent = 'Menyediakan...';
    try {
      const b = await api('/api/assistant/briefing');
      $('briefText').textContent = b.state === 'ok' ? b.text : b.state === 'off' ? 'Ringkasan syif belum dihidupkan di pelayan dalaman CMS. Gunakan senarai di bawah.' : 'Ringkasan tidak dapat dibuat: ' + b.reason + ' Gunakan senarai di bawah.';
    } catch (e) { $('briefText').textContent = e.message; }
  });
  // Camera clips for Prima Home (clips.ts). The section shows only when the Prima link is set on the CMS server.
  const local = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };
  const NONE = [['not_recorded', 'Not recorded'], ['recorder_offline', 'Recorder offline'], ['overwritten', 'Already overwritten'], ['camera_not_facing', 'No camera covers it'], ['other', 'Other']];
  function useRequest(r) {
    $('clipReq').value = r.requestId; $('clipEvent').value = r.eventId || ''; $('clipGate').value = r.gateRef || ''; $('clipSite').value = r.siteId;
    if (r.at) { const at = Date.parse(r.at); $('clipFrom').value = local(new Date(at - 30000).toISOString()); $('clipTo').value = local(new Date(at + 60000).toISOString()); }
    $('clipWhy').value = 'Prima Home request: ' + r.reason; $('clipDevice').focus();
  }
  function renderClipRequests(list) {
    const body = $('clipRequests'); body.textContent = '';
    $('clipCount').textContent = list.length ? '(' + list.length + ' to answer)' : '';
    for (const r of list) {
      const tr = el('tr');
      tr.append(el('td', t(r.askedAt)), el('td', r.siteCode + ' ' + r.siteName), el('td', r.gateRef ? 'Gate entry ' + r.gateRef + (r.entryIn ? ', in ' + t(r.entryIn) : '') : r.eventId ? (r.alarmKind || 'CMS event') + ' ' + r.eventId : (r.place || 'A time at the site')), el('td', t(r.at)), el('td', r.reason));
      const td = el('td'); const use = el('button', 'Use'); use.type = 'button'; use.dataset.clipUse = r.requestId; use.addEventListener('click', () => useRequest(r));
      const no = el('button', 'No clip'); no.type = 'button';
      no.addEventListener('click', () => {
        if (td.querySelector('select')) return;
        const sel = el('select'); for (const [v, l] of NONE) { const o = el('option', l); o.value = v; sel.append(o); }
        const note = el('input'); note.placeholder = 'What was checked'; note.maxLength = 300;
        const go = el('button', 'Send'); go.type = 'button';
        go.addEventListener('click', async () => { try { await api('/api/clips/none', { siteId: r.siteId, requestId: r.requestId, reason: sel.value, note: note.value }); $('clipState').textContent = 'Answered: no clip for request ' + r.requestId; loadClips(); } catch (e) { $('clipState').textContent = e.message; } });
        td.append(sel, note, go);
      });
      td.append(use, no); tr.append(td); body.append(tr);
    }
  }
  async function loadClips() {
    if (!token) return;
    try { const r = await api('/api/clips/requests'); $('clips').hidden = false; renderClipRequests(r.requests || []); }
    catch (e) { if (/off/.test(e.message)) $('clips').hidden = true; else $('clipState').textContent = e.message; }
  }
  $('clipRefresh').addEventListener('click', loadClips);
  $('clipForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const iso = (v) => v ? new Date(v).toISOString() : '';
    $('clipState').textContent = 'Fetching from the recorder and sending...'; $('clipSend').disabled = true;
    try {
      const r = await api('/api/clips/export', { requestId: $('clipReq').value, eventId: $('clipEvent').value, gateRef: $('clipGate').value, siteId: $('clipSite').value, deviceId: $('clipDevice').value, from: iso($('clipFrom').value), to: iso($('clipTo').value), reason: $('clipWhy').value });
      $('clipState').textContent = 'Sent to Prima Home: clip ' + r.clipId + ' (' + Math.round(r.sizeBytes / 1000) + ' kB)'; $('clipForm').reset(); loadClips();
    } catch (err) { $('clipState').textContent = err.message; }
    finally { $('clipSend').disabled = false; }
  });
  setInterval(loadClips, 60000);
  if (token) loadClips();
  setInterval(() => { $('clock').textContent = new Date().toLocaleString(); load(); }, 5000);
  if (token) { $('app').hidden = false; $('signout').hidden = false; $('signin').hidden = true; load(); }
})();`;
