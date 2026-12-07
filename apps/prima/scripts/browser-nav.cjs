// Synthetic-browser helper only. Opens a menu screen in the grouped menu (Minimal menu, 29 Nov 2026):
// the person's main screens show first, the rest sit in closed sections (one open at a time), and on a
// phone everything is in the More sheet. Finds the visible screen button, opening the More sheet and then
// each closed section ([data-nav-section]) only when the screen is not already showing.
// Never clicks a hidden button by script: a screen the person cannot see is a failure, not a pass.
function matcher(name) {
  if (name instanceof RegExp) return name;
  return new RegExp(`^\\s*${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
}

async function visibleScreenButton(page, name) {
  const re = matcher(name);
  const scopes = page.locator('nav, aside, .sheet, [role="dialog"]');
  for (const button of await scopes.getByRole('button', { name: re }).all()) {
    if (await button.isVisible().catch(() => false)) return button;
  }
  return null;
}

// Finds the screen's visible menu button, opening the phone More sheet and closed sections as a person would.
async function findScreen(page, name) {
  let button = await visibleScreenButton(page, name);
  if (!button) {
    const more = page.getByRole('button', { name: /^(More|Lagi)$/ }).last();
    // Open the sheet only when it is not already open (a fruitless search for another name leaves it open).
    if ((await more.isVisible().catch(() => false)) && (await more.getAttribute('aria-expanded')) !== 'true') {
      await more.click();
      await page.waitForTimeout(400);
      button = await visibleScreenButton(page, name);
    }
  }
  if (!button) {
    // Every section header, not only the closed ones: opening one closes the other, so a closed-only list would shift.
    for (const section of await page.locator('[data-nav-section]').all()) {
      if (!(await section.isVisible().catch(() => false))) continue;
      if ((await section.getAttribute('aria-expanded')) === 'true') continue;
      await section.click();
      await page.waitForTimeout(200);
      button = await visibleScreenButton(page, name);
      if (button) break;
    }
  }
  return button;
}

async function openScreen(page, name, { settle = 300 } = {}) {
  const button = await findScreen(page, name);
  if (!button) throw new Error(`No visible menu screen ${name}`);
  await button.scrollIntoViewIfNeeded().catch(() => {});
  await button.click();
  if (settle) await page.waitForTimeout(settle);
}

// Is the screen offered to this person at all? Leaves the phone More sheet closed again.
async function menuOffers(page, name) {
  const found = Boolean(await findScreen(page, name));
  const scrim = page.locator('.scrim');
  if (await scrim.isVisible().catch(() => false)) {
    await scrim.click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(200);
  }
  return found;
}

module.exports = { openScreen, menuOffers, findScreen, visibleScreenButton };
