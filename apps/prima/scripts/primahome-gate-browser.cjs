// Synthetic browser check of the Prima Home gate on the site device (docs/prima-home/04). Test version only: the demo
// build with a made-up estate (localStorage prima-demo-primahome = 1). Never calls Prima Home or any provider.
// Run: npm run build:demo -w apps/web && node scripts/primahome-gate-browser.cjs
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { resolve } = require('node:path');
const { demoPin } = require('../packages/core/dist');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const OUT = resolve(__dirname, '../artifacts/primahome-gate');
const STAFF = 'SASA0002';

(async () => {
  const html = await readFile(resolve(__dirname, '../apps/web/dist-demo/index.html'));
  await mkdir(OUT, { recursive: true });
  const server = createServer((_q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 412, height: 915 },
      geolocation: { latitude: 3.1, longitude: 101.6, accuracy: 10 },
      permissions: ['geolocation'],
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let external = 0;
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === origin) return r.continue();
      if (u.origin !== 'https://fonts.googleapis.com') external++;
      return r.abort();
    });
    const open = async (estate) => {
      await page.goto(origin);
      await page.evaluate((on) => {
        localStorage.clear();
        localStorage.setItem('prima-demo-user', 'u-dev-sasa-001');
        localStorage.setItem('prima-demo-all-staff', '1');
        // English screens: the language buttons sit under More on a phone, so the EN press below can miss.
        localStorage.setItem('prima.lang', 'en');
        if (on) localStorage.setItem('prima-demo-primahome', '1');
      }, estate);
      await page.reload();
      await page
        .getByRole('button', { name: /Saya setuju|I agree/ })
        .click({ timeout: 2500 })
        .catch(() => {});
      await page
        .getByRole('button', { name: 'EN', exact: true })
        .click({ timeout: 1000 })
        .catch(() => {});
      await page.getByText('Write in post log').or(page.getByText('Tulis dalam log pos')).first().waitFor();
      await page.waitForTimeout(1500);
    };
    const sign = async () => {
      await page.getByPlaceholder('e.g. SASA0002').fill(STAFF);
      for (const k of demoPin(STAFF)) await page.getByRole('button', { name: k, exact: true }).click();
    };
    const photo = async () => {
      await page.getByRole('button', { name: 'Take photo', exact: true }).first().click();
      await page.getByRole('button', { name: 'Take photo', exact: true }).first().click();
      await page.getByRole('button', { name: 'Use this photo' }).click();
      await page.getByText('Photo ready').waitFor();
    };
    const card = async (name) => {
      await page.getByRole('button', { name: 'MyKad', exact: true }).click();
      await page.getByLabel('Name as on the card').fill(name);
      await page.getByRole('button', { name: 'Check face' }).click();
    };
    const gate = page.locator('[data-anchor="primahome-gate"]');

    // An ordinary site: no Gate section.
    await open(false);
    assert.equal(await gate.count(), 0, 'Gate section must not show at a site without Prima Home');
    console.log('PASS ordinary site: no Prima Home Gate section');

    await open(true);
    await gate.waitFor();
    await page.screenshot({ path: `${OUT}/1-home.png`, fullPage: true });

    // A. Invited guest with the live QR: green, ID, In.
    const t0 = Date.now();
    await gate.getByRole('button', { name: 'Invited guest' }).click();
    await page.getByRole('button', { name: 'Sample pass 1' }).click();
    await page.locator('[data-pass-check="green"]').waitFor();
    await page.getByRole('button', { name: 'Check the ID' }).click();
    await card('Test Guest One');
    await photo();
    await sign();
    await page.getByRole('button', { name: 'Sign in at the gate' }).click();
    await page.getByText(/recorded\./).waitFor();
    console.log(`PASS invited guest by QR: green, ID, In (${Date.now() - t0} ms of scripted clicks)`);
    await page.screenshot({ path: `${OUT}/2-guest-in.png`, fullPage: true });
    await page.getByRole('button', { name: /^(Done|Selesai)$/ }).click();

    // The same pass again: used up, red.
    await gate.getByRole('button', { name: 'Invited guest' }).click();
    await page.getByRole('button', { name: 'Sample pass 1' }).click();
    await page.locator('[data-pass-check="red"]').waitFor();
    assert.match(await page.locator('[data-pass-check]').innerText(), /already used/);
    console.log('PASS same pass again: red, already used');
    // A wrong typed code, then the right code for pass 2.
    await page.getByLabel('Pass code').fill('111111');
    await page.getByRole('button', { name: 'Check code' }).click();
    await page.getByText('No pass has this code.').waitFor();
    await page.getByLabel('Pass code').fill('654321');
    await page.getByRole('button', { name: 'Check code' }).click();
    await page.locator('[data-pass-check="green"]').waitFor();
    console.log('PASS typed code: wrong code refused, right code green');
    await page.getByRole('button', { name: /^(Back|Kembali)$/ }).click();

    // E/D. Still inside, then Out with fewer people: flagged.
    await gate.getByText('Test Guest One').waitFor();
    await gate
      .locator('.list-item', { hasText: 'Test Guest One' })
      .getByRole('button', { name: /^(Out|Keluar)$/ })
      .click();
    await page.getByLabel('People going out').fill('1');
    await page.getByText(/Differs from the 2 who came in/).waitFor();
    await sign();
    await page.getByRole('button', { name: 'Record as left' }).click();
    await gate.getByText('No Prima Home visitors inside.').waitFor({ timeout: 15000 });
    console.log('PASS out with 1 of 2 people: count differs shown, list cleared');

    // B. Walk-in to a no-app unit: ask, Call the unit at once, then refuse.
    await gate.getByRole('button', { name: 'Walk-in' }).click();
    await page.getByLabel('Unit').fill('A-2-3');
    await page.getByLabel(/^(Purpose|Tujuan)$/).fill('Selling insurance');
    await page.getByText(/no app \(call the unit\)/).waitFor();
    await page.getByRole('button', { name: /record the ID/ }).click();
    await card('Test Walker');
    await photo();
    await sign();
    await page.getByRole('button', { name: 'Ask unit A-2-3' }).click();
    await page.getByText(/Waiting for unit A-2-3/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Sign in at the gate' }).isDisabled(), true);
    await page.getByRole('button', { name: 'Call the unit' }).click();
    await page.getByText('Prima Home is calling the unit').waitFor();
    await page.screenshot({ path: `${OUT}/3-walkin-waiting.png`, fullPage: true });
    console.log('PASS walk-in: asked, In stays off while waiting, Call the unit for a no-app unit');
    await page.locator('[data-anchor="primahome-parts"]').getByRole('button', { name: 'Refuse entry' }).click();
    await page.getByLabel(/needed/).fill('Household did not answer, visitor left');
    await sign();
    await page.getByRole('button', { name: 'Record refused entry' }).click();
    await gate.waitFor();
    console.log('PASS refused entry recorded');

    // C. Rider to a unit with let_riders_in: no ask.
    await gate.getByRole('button', { name: 'Rider or e-hailing' }).click();
    await page.getByLabel('Unit').fill('A-1-1');
    await page.getByLabel(/Company|Syarikat/).fill('Test Food Co');
    await page.getByLabel(/^(Purpose|Tujuan)$/).fill('Food delivery');
    await page.getByRole('button', { name: /record the ID/ }).click();
    await card('Test Rider');
    await photo();
    await sign();
    assert.equal(await page.getByRole('button', { name: /Ask unit/ }).count(), 0);
    await page.getByRole('button', { name: 'Sign in at the gate' }).click();
    await page.getByText(/recorded\./).waitFor();
    await page.getByRole('button', { name: /^(Done|Selesai)$/ }).click();
    await gate
      .locator('.list-item', { hasText: 'Test Rider' })
      .getByText(/allowed 20 min/)
      .waitFor();
    console.log('PASS rider under the unit standing rule: no ask, 20 minutes allowed');

    // Police, Bomba or ambulance: one button, no ID.
    await gate.getByRole('button', { name: 'Police, Bomba or ambulance' }).click();
    await page.getByRole('button', { name: 'Bomba', exact: true }).click();
    await page.getByLabel(/^(Plate|Plat)/).fill('BOMBA1');
    await sign();
    await page.getByRole('button', { name: /Bomba in$/ }).click();
    await gate.locator('.list-item', { hasText: 'BOMBA1' }).waitFor();
    await page.screenshot({ path: `${OUT}/4-inside.png`, fullPage: true });
    console.log('PASS emergency service recorded without ID');

    // 05. Parcel desk: in with a masked label, no_parcels unit turned back, code hand-over, reopen, count, lock, return.
    const makeLabel = async (n) =>
      Buffer.from(
        (
          await page.evaluate((n) => {
            const c = document.createElement('canvas');
            c.width = 320;
            c.height = 200;
            const x = c.getContext('2d');
            x.fillStyle = '#fff';
            x.fillRect(0, 0, 320, 200);
            x.fillStyle = '#000';
            x.font = '20px sans-serif';
            ['TEST SENDER SDN BHD', `To: Test Resident ${n}`, 'Unit A-1-1', 'Tel 000-0000000'].forEach((t, i) =>
              x.fillText(t, 12, 40 + i * 40),
            );
            return c.toDataURL('image/png');
          }, n)
        ).split(',')[1],
        'base64',
      );
    let labels = 0;
    const desk = page.locator('[data-anchor="primahome-parcels"]');
    const parcelIn = async (unit) => {
      await desk.locator('[data-parcel-open="in"]').click();
      await sign();
      await page.locator('[data-parcel-unit]').fill(unit);
      await page.getByRole('button', { name: 'S2', exact: true }).click();
      await page
        .locator('[data-label-photo]')
        .setInputFiles({ name: 'label.png', mimeType: 'image/png', buffer: await makeLabel(++labels) });
      const cv = page.locator('[data-label-mask]');
      await cv.waitFor();
      const b = await cv.boundingBox();
      await page.mouse.move(b.x + b.width * 0.03, b.y + b.height * 0.32);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.7, { steps: 5 });
      await page.mouse.up();
      // The kept picture is blurred outside the box: the top-left corner holds no sharp text pixels.
      const corner = await cv.evaluate((c) => {
        const d = c.getContext('2d').getImageData(0, 0, Math.round(c.width * 0.9), Math.round(c.height * 0.15)).data;
        let dark = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 60) dark++;
        return dark;
      });
      assert.equal(corner, 0, 'Sender line must be blurred on the kept picture');
      await page.locator('[data-parcel-act="shelf"]').click();
      await desk.waitFor();
    };
    await parcelIn('A-1-1');
    await desk.locator('[data-parcel="on_shelf"]', { hasText: 'A-1-1' }).waitFor();
    await desk.locator('[data-parcel="on_shelf"]', { hasText: 'A-1-1' }).filter({ hasNotText: 'no code' }).waitFor({ timeout: 15000 });
    console.log('PASS parcel in: masked label, shelf, code hash from Prima Home');
    await page.screenshot({ path: `${OUT}/5-parcel-shelf.png`, fullPage: true });

    await desk.locator('[data-parcel-open="in"]').click();
    await sign();
    await page.locator('[data-parcel-unit]').fill('A-2-3');
    await page.getByText(/does not take parcels at the gate/).waitFor();
    await page.locator('[data-parcel-act="refuse"]').click();
    await desk.waitFor();
    console.log('PASS no_parcels unit: courier turned back and recorded');

    await desk.locator('[data-parcel-open="collect"]').click();
    await sign();
    await page.locator('[data-parcel-unit]').fill('A-1-1');
    await page.locator('[data-parcel-code]').fill('111111');
    await page.locator('[data-parcel-act="check"]').click();
    await page.locator('[data-parcel-msg]', { hasText: /Wrong code\. 4 tries left/ }).waitFor();
    assert.equal(await page.locator('[data-parcel-shelf]').count(), 0, 'Shelf must not show on a wrong code');
    await page.locator('[data-parcel-code]').fill('246810');
    await page.locator('[data-parcel-act="check"]').click();
    assert.equal(await page.locator('[data-parcel-shelf]').getAttribute('data-parcel-shelf'), 'S2');
    await page.getByRole('button', { name: 'Family', exact: true }).click();
    await page.locator('[data-parcel-collector]').fill('Test Family');
    await page.locator('[data-parcel-act="handover"]').click();
    await desk.locator('[data-parcel="collected"]').waitFor();
    console.log('PASS hand-over: wrong code hides the shelf, right code shows it, collected');

    await desk.locator('[data-parcel-open="correct"]').click();
    await sign();
    await page.locator('[data-parcel-note]').fill('Gave to the wrong person, taken back');
    await page.locator('[data-parcel-act="fix"]').click();
    await desk.locator('[data-parcel="on_shelf"]', { hasText: 'A-1-1' }).waitFor({ timeout: 15000 });
    console.log('PASS reopen within the shift: back on the shelf, history kept');

    await desk.locator('[data-parcel-open="count"]').click();
    await sign();
    await page.locator('[data-count-row]').first().locator('[data-mark="missing"]').click();
    await page.locator('[data-parcel-act="count"]').click();
    await desk.getByText(/marked missing at the last shift count/).waitFor({ timeout: 15000 });
    console.log('PASS shift count: missing parcel flagged');

    await parcelIn('A-1-1');
    await desk.locator('[data-parcel-open="collect"]').click();
    await sign();
    await page.locator('[data-parcel-unit]').fill('A-1-1');
    for (let i = 0; i < 5; i++) {
      await page.locator('[data-parcel-code]').fill(String(100000 + i));
      await page.locator('[data-parcel-act="check"]').click();
      await page.locator('[data-parcel-msg]').waitFor();
    }
    await page.locator('[data-parcel-msg]', { hasText: /locked for the office/ }).waitFor();
    await page.getByRole('button', { name: /^(Back|Kembali)$/ }).click();
    await desk.locator('[data-parcel="locked"]').first().waitFor({ timeout: 15000 });
    console.log('PASS five wrong codes: parcels locked for the office');

    await desk.locator('[data-parcel-open="return"]').click();
    await sign();
    await page.locator('label.list-item', { hasText: 'locked' }).first().locator('input').check();
    await page.locator('[data-parcel-courier]').fill('Test Courier');
    await page.locator('[data-slip-photo]').setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: await makeLabel(9) });
    await page.getByText(/Slip photo taken/).waitFor();
    await page.locator('[data-parcel-act="return"]').click();
    await desk.waitFor();
    console.log('PASS return to courier with slip photo');
    await page.screenshot({ path: `${OUT}/6-parcels-after.png`, fullPage: true });

    // 06. Watch list on the device: the licence matches by its salted hash with no internet; the plate matches too.
    await gate.getByRole('button', { name: 'Walk-in' }).click();
    await page.getByLabel('Unit').fill('A-1-1');
    await page.getByLabel(/^(Purpose|Tujuan)$/).fill('Visit');
    await page.getByRole('button', { name: /record the ID/ }).click();
    await page.getByRole('button', { name: 'Driving licence', exact: true }).click();
    await page.getByLabel('Name as on the card').fill('Someone Else');
    await page.getByLabel('Full ID number').fill('D6660001');
    await page.locator('[data-watch-hit="id"]').waitFor();
    await page.getByLabel('Full ID number').fill('D1234567');
    await page.getByLabel('Plate').fill('BAD 6660');
    await page.locator('[data-watch-hit="plate"]').waitFor();
    await page.screenshot({ path: `${OUT}/7-watch-hit.png`, fullPage: true });
    console.log('PASS watch list: ID by hash and plate matched on the device');
    await page
      .getByRole('button', { name: /^(Back|Kembali)$/ })
      .first()
      .click();
    await gate.waitFor();

    // 06. A resident presses panic: it shows on the device; the guard goes, arrives, resolves with a note and photo.
    await gate.locator('[data-test-panic]').click();
    await gate.locator('[data-panic]').first().waitFor({ timeout: 20000 });
    await page.screenshot({ path: `${OUT}/8-panic.png`, fullPage: true });
    await gate.locator('[data-panic-open]').first().click();
    await sign();
    await page.locator('[data-panic-step="on_the_way"]').click();
    await page.locator('[data-panic-step="on_the_way"]', { hasText: '✓' }).waitFor();
    await page.locator('[data-panic-step="arrived"]').click();
    await page.locator('[data-panic-step="arrived"]', { hasText: '✓' }).waitFor();
    assert.equal(await page.locator('[data-panic-step="resolved"]').isDisabled(), true, 'resolve needs outcome, note and photo');
    await page.locator('[data-panic-outcome="false"]').click();
    await page.locator('[data-panic-note]').fill('Resident pressed by mistake, all well');
    await page.locator('[data-panic-photo]').click();
    await page.getByRole('button', { name: 'Take photo', exact: true }).first().click();
    await page.getByRole('button', { name: 'Use this photo' }).click();
    await page.getByText('Photo ready').waitFor();
    await page.locator('[data-panic-step="resolved"]').click();
    await gate.waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-panic]').length === 0, null, { timeout: 20000 });
    console.log('PASS panic: shown on the device, on the way, arrived, resolved with note and photo');

    // 06. B40: the guard sets a duress PIN (must differ from the PIN).
    await gate.locator('[data-duress-open]').click();
    await sign();
    const duress = demoPin(STAFF) === '9876' ? '6789' : '9876';
    await page.locator('[data-duress-pin]').fill(duress);
    await page.locator('[data-duress-again]').fill(duress);
    await page.locator('[data-duress-save]').click();
    await gate.waitFor();
    console.log('PASS duress PIN saved');

    // 06. A resident report arrives without errors (the office answer is covered by the service tests).
    await gate.locator('[data-test-report]').click();
    await page.waitForTimeout(500);

    // 09. Estate life (link additions 15 to 22): booking check-in, a courier return on the code, a parked car with a
    // photo, and a fire roll call asked from the device.
    const estate = page.locator('[data-anchor="primahome-estate"]');
    await estate.locator('[data-estate-open="booking"]').click();
    await sign();
    await page.locator('[data-estate-act="booking_checkin"]').click();
    await estate.waitFor();
    console.log('PASS facility booking checked in');

    await estate.locator('[data-estate-open="returns"]').click();
    await sign();
    await page.locator('[data-estate-act="return_dropped"]').click();
    await estate.waitFor();
    await estate.locator('[data-estate-open="returns"]').click();
    await sign();
    await page.getByRole('button', { name: 'Courier is here' }).click();
    await page.locator('[data-estate-code]').fill('111111');
    await page.locator('[data-estate-act="return_collected"]').click();
    await page.getByText('Wrong code. Do not hand the parcel over.').waitFor();
    await page.locator('[data-estate-code]').fill('975310');
    await page.locator('[data-estate-act="return_collected"]').click();
    await estate.waitFor();
    console.log('PASS courier return: left at the guardhouse, wrong code refused, handed over on the right code');

    await estate.locator('[data-estate-open="parking"]').click();
    await sign();
    await page.locator('[data-estate-plate]').fill('WXY 1234');
    await page.locator('[data-estate-place]').fill('Fire lane by Block A');
    assert.equal(await page.locator('[data-estate-act="parking_offence"]').isDisabled(), true, 'a parked car needs a photo');
    await page.locator('[data-estate-photo]').click();
    await page.getByRole('button', { name: 'Take photo', exact: true }).first().click();
    await page.getByRole('button', { name: 'Use this photo' }).click();
    await page.getByText('Photo taken').waitFor();
    await page.locator('[data-estate-act="parking_offence"]').click();
    await estate.waitFor();
    console.log('PASS wrongly parked car recorded with a photo');

    await estate.locator('[data-estate-open="rollcall"]').click();
    await sign();
    await page.locator('[data-rollcall-blocks]').fill('A');
    await page.locator('[data-rollcall-reason]').fill('Test drill');
    await page.locator('[data-rollcall-drill="yes"]').click();
    await page.locator('[data-estate-act="rollcall_start"]').click();
    await estate.locator('[data-rollcall-banner="waiting"]').waitFor({ timeout: 15000 });
    await page.screenshot({ path: `${OUT}/9-estate.png`, fullPage: true });
    console.log('PASS fire roll call asked; the device shows it waiting for Prima Home');

    // 10. Build 4 (link additions 25 to 29): a knock answered, a holiday watch pass with a photo, a child kept at the
    // guardhouse, and the face check on a visitor still inside (when one came in during the last hour).
    await estate.locator('[data-tasks-banner]').waitFor();
    await estate.locator('[data-estate-open="tasks"]').click();
    await sign();
    await page.locator('[data-task-open="task-demo-knock"]').click();
    await page.locator('[data-task="task-demo-knock"] [data-task-step="seen"]').click();
    await estate.waitFor();
    await estate.locator('[data-estate-open="tasks"]').click();
    await sign();
    await page.locator('[data-task="task-demo-knock"] [data-task-sent="seen"]').waitFor({ timeout: 15000 });
    await page.locator('[data-task-open="task-demo-knock"]').click();
    await page.locator('[data-task="task-demo-knock"] [data-task-step="answered"]').click();
    await estate.waitFor();
    await estate.locator('[data-estate-open="tasks"]').click();
    await sign();
    await page.locator('[data-task-open="task-demo-watch"]').click();
    assert.equal(
      await page.locator('[data-task="task-demo-watch"] [data-task-step="done"]').isDisabled(),
      true,
      'a holiday watch pass needs a photo',
    );
    await page.locator('[data-task="task-demo-watch"] [data-estate-photo]').click();
    await page.getByRole('button', { name: 'Take photo', exact: true }).first().click();
    await page.getByRole('button', { name: 'Use this photo' }).click();
    await page.getByText('Photo taken').waitFor();
    await page.locator('[data-task="task-demo-watch"] [data-task-step="done"]').click();
    await estate.waitFor();
    console.log('PASS tasks: knock answered, holiday watch passed with a photo');

    await estate.locator('[data-estate-open="children"]').click();
    await sign();
    await page.locator('[data-child-open="child-demo-1"]').click();
    await page.locator('[data-child-outcome="held_at_gate"]').click();
    await estate.waitFor();
    await estate.locator('[data-estate-open="children"]').click();
    await page.locator('[data-child="child-demo-1"] [data-child-stopped="held_at_gate"]').waitFor({ timeout: 15000 });
    await page.locator('[data-estate-back]').click();
    await estate.waitFor();
    console.log('PASS child on the list kept at the guardhouse');

    if (await gate.locator('[data-face-open]').count()) {
      await gate.locator('[data-face-open]').first().click();
      await sign();
      await page.locator('[data-face-result="match"]').first().click();
      await page.waitForTimeout(1500);
      await page.locator('[data-estate-back]').click();
      console.log('PASS face check sent for a visitor still inside');
    } else console.log('SKIP face check: no visitor came in during the last hour');
    await page.screenshot({ path: `${OUT}/10-build4.png`, fullPage: true });

    assert.deepEqual(errors, []);
    assert.equal(external, 0);
    console.log('PASS no page errors, no outside requests');
  } catch (e) {
    for (const p of browser.contexts().flatMap((c) => c.pages()))
      await p.screenshot({ path: `${OUT}/failed.png`, fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
