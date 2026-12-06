// Browser-check helper (button research, 5 Dec 2026): on a phone a screen with more than five tabs shows only its open
// section; a tap on it lists the others. Clicks in the checks that press a tab first open that list, like a person does.
// Call once with any page: require('./phone-tabs.cjs')(page).
let done = false;
module.exports = function phoneTabs(page) {
  if (done) return;
  const proto = Object.getPrototypeOf(page.locator('body'));
  const openMenus = async function () {
    if (!/getByRole\('tab'|role="?tab"?\]/.test(String(this))) return;
    const page = this.page();
    // Wait (up to 30 s, as a click would) until the tab shows, or a closed section menu is there to open.
    for (let i = 0; i < 300; i++) {
      try {
        if (await this.first().isVisible()) return;
        const opened = await page.evaluate(() => {
          let n = 0;
          for (const bar of document.querySelectorAll('.tabbar-many:not(.tabbar-open)')) {
            const sel = bar.querySelector(':scope > [role="tab"][aria-selected="true"]');
            if (sel) {
              sel.click();
              n++;
            }
          }
          return n;
        });
        void opened; // the screen may still redraw its tabs: look again until the tab shows
      } catch {
        return;
      }
      await page.waitForTimeout(100);
    }
  };
  for (const name of ['click', 'evaluate', 'tap', 'check']) {
    const orig = proto[name];
    proto[name] = async function (...args) {
      await openMenus.call(this);
      return orig.apply(this, args);
    };
  }
  done = true;
};
