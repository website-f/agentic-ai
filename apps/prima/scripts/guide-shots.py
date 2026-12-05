"""P176: a picture of every workflow screen in the Prima test version (made-up data), with the buttons to press marked.

usage: python guide_shots.py <dist-demo/index.html> <out dir> [view ...]
Writes <out>/<view>.webp (1280 wide) and <out>/report.json (what was marked, what failed).
"""

import io
import json
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HTML = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
ONLY = sys.argv[3:]

VIEWS = ONLY or json.loads(Path(OUT / "views.json").read_text(encoding="utf-8"))

MARK = r"""
() => {
  const KEY = /^(\+ ?)?(add|tambah|new|baru|record|rekod|key in|isi|create|cipta|daftar|register|log |raise|request|mohon|submit|hantar|report|lapor|import|upload|muat naik|approve|lulus|agree|setuju|publish|lock|save|simpan|start|mula|book|order|issue|assign|send)/i;
  document.querySelectorAll('.wf-mark').forEach((e) => e.remove());
  const host = document.querySelector('[data-screen-content]');
  const tools = [...document.querySelectorAll('[data-screen-tools] .btn')].filter((b) => /upload|add a record|how to/i.test(b.textContent || ''));
  const own = host ? [...host.querySelectorAll('button, a.btn')] : [];
  const seen = new Set();
  const picks = [];
  for (const b of [...own, ...tools]) {
    const t = (b.innerText || b.textContent || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > 40 || seen.has(t)) continue;
    if (b.closest('[role=tablist], nav, .drawer, [role=dialog], table tbody')) continue;
    const r = b.getBoundingClientRect();
    if (!r.width || !r.height || r.top > window.innerHeight - 10 || r.bottom < 0) continue;
    if (!KEY.test(t) && !tools.includes(b)) continue;
    seen.add(t);
    picks.push({ b, t, r });
    if (picks.length >= 8) break;
  }
  picks.forEach(({ r }, i) => {
    const box = document.createElement('div');
    box.className = 'wf-mark';
    Object.assign(box.style, { position: 'fixed', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`,
      border: '3px solid #e8590c', borderRadius: '10px', zIndex: 99999, pointerEvents: 'none', boxShadow: '0 0 0 3px rgba(232,89,12,.18)' });
    const n = document.createElement('div');
    n.textContent = String(i + 1);
    Object.assign(n.style, { position: 'absolute', left: '-14px', top: '-14px', width: '22px', height: '22px', borderRadius: '50%', background: '#e8590c',
      color: '#fff', font: '700 13px/22px system-ui', textAlign: 'center' });
    box.appendChild(n);
    document.body.appendChild(box);
  });
  return picks.map((p) => p.t);
}
"""


def main() -> None:
    report = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        page = ctx.new_page()
        page.goto(HTML.as_uri())
        page.wait_for_timeout(2500)
        page.get_by_role("button", name="English", exact=True).first.click()
        page.wait_for_timeout(400)
        page.get_by_role("button", name="Open as DEMO global admin").first.click()
        page.wait_for_timeout(2500)
        # The test version's notices (confidentiality, welcome): accept whatever is shown first.
        for word in ("I agree and will keep it confidential", "I understand", "Saya faham", "Continue", "Agree", "OK", "Got it", "Close"):
            b = page.get_by_role("button", name=word, exact=True)
            if b.count() and b.first.is_visible():
                b.first.click()
                page.wait_for_timeout(500)
        page.screenshot(path=str(OUT / "_start.png"))
        for view in VIEWS:
            try:
                page.evaluate("(v) => { location.hash = '#' + v; }", view)
                page.wait_for_timeout(1800)
                page.evaluate("() => window.scrollTo(0, 0)")
                host = page.locator("[data-screen-content]")
                if not host.count():
                    report[view] = {"error": "no screen"}
                    continue
                text = host.inner_text()[:400]
                if "not in your menu" in text.lower() or "you do not have" in text.lower():
                    report[view] = {"error": "not allowed", "text": text[:120]}
                    continue
                marked = page.evaluate(MARK)
                png = page.screenshot(full_page=False)
                img = Image.open(io.BytesIO(png)).convert("RGB")
                img = img.resize((1280, int(img.height * 1280 / img.width)), Image.LANCZOS)
                img.save(OUT / f"{view}.webp", "WEBP", quality=72, method=6)
                report[view] = {"marked": marked, "hash": page.evaluate("() => location.hash")}
            except Exception as e:  # noqa: BLE001
                report[view] = {"error": str(e)[:200]}
        browser.close()
    (OUT / "report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    bad = {k: v for k, v in report.items() if "error" in v}
    print(len(report) - len(bad), "shots;", len(bad), "failed:", json.dumps(bad)[:2000])


main()
