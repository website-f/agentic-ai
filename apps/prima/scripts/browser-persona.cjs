// Synthetic-browser helper only. Loading is neither a signed-in session nor a persona chooser.
// Wait for an actual UI state instead of reading count() before the demo has bootstrapped.
async function openPersonaChooser(page, switchName) {
  const chooser = page.locator('.persona').first();
  // On a phone, Switch person sits in the More sheet; open it when neither is showing.
  const visibleSwitch = page.locator('button:visible', { hasText: new RegExp(`^\\s*${switchName}\\s*$`) }).first();
  const more = page.getByRole('button', { name: 'More', exact: true }).last();
  await page.waitForTimeout(300);
  if (!(await chooser.isVisible()) && !(await visibleSwitch.count()) && (await more.isVisible().catch(() => false))) {
    await more.click();
    await page.waitForTimeout(400);
  }
  try {
    await chooser.or(visibleSwitch).first().waitFor({ state: 'visible' });
  } catch (cause) {
    throw new Error(`Persona UI readiness failed: expected a visible persona chooser or the exact "${switchName}" button.`, { cause });
  }
  if (!(await chooser.isVisible())) await visibleSwitch.click();
  await chooser.waitFor({ state: 'visible' });
}
module.exports = { openPersonaChooser };
