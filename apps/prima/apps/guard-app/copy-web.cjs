// Copies the web build into www/ for Capacitor, with guard.html as the start page, so the phone app loads only the
// guard screens and not the whole office app (review action 5, 13 Dec 2026: first load 1.3 MB instead of 3.0 MB).
const { cpSync, copyFileSync, existsSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const from = join(__dirname, '../web/dist');
const to = join(__dirname, 'www');
if (!existsSync(join(from, 'guard.html'))) {
  console.error('apps/web/dist/guard.html is missing: build the web first (npm run web).');
  process.exit(1);
}
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
copyFileSync(join(to, 'guard.html'), join(to, 'index.html'));
console.log('www/ ready: index.html is the guard start page.');
