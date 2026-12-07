// Fixed date for browser journeys (6 Dec 2026, retest step 7). Loaded with --require by scripts/run-all-journeys.cjs.
// Made-up data is dated from "today", so a journey that passes this week can fail next month. With JOURNEY_DATE set,
// both this Node process and every page Playwright opens believe it is that moment, and the clock keeps running from it.
const when = process.env.JOURNEY_DATE;
if (when) {
  const offset = Date.parse(when) - Date.now();
  if (!Number.isFinite(offset)) throw Error(`JOURNEY_DATE is not a date: ${when}`);
  const RealDate = Date;
  class JourneyDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(RealDate.now() + offset);
      else super(...a);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = JourneyDate;

  // The page side: the same shift, set before any page script runs.
  const pageShift = (ms) => {
    const RealDate = Date;
    class JourneyDate extends RealDate {
      constructor(...a) {
        if (a.length === 0) super(RealDate.now() + ms);
        else super(...a);
      }
      static now() {
        return RealDate.now() + ms;
      }
    }
    globalThis.Date = JourneyDate;
  };
  const path = require('node:path');
  const from = process.env.PLAYWRIGHT_MODULE ? path.join(path.dirname(process.env.PLAYWRIGHT_MODULE), 'index.js') : 'playwright';
  const pw = require(from);
  const shifted = new WeakSet();
  const shift = async (ctx) => {
    if (shifted.has(ctx)) return;
    shifted.add(ctx);
    await ctx.addInitScript(pageShift, offset);
  };
  for (const type of [pw.chromium, pw.firefox, pw.webkit].filter(Boolean)) {
    const launch = type.launch.bind(type);
    type.launch = async (...args) => {
      const browser = await launch(...args);
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...c) => {
        const ctx = await newContext(...c);
        await shift(ctx);
        return ctx;
      };
      const newPage = browser.newPage.bind(browser);
      browser.newPage = async (...c) => {
        const page = await newPage(...c);
        await shift(page.context());
        return page;
      };
      return browser;
    };
  }
}
