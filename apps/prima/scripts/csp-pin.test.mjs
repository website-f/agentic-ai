// Security retest (6 Dec 2026): a server build's website policy names only the API it was built for.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const src = fs.readFileSync(new URL('../apps/web/vite.config.ts', import.meta.url), 'utf8');
const fn = src.match(/export function pinApiInCsp[\s\S]*?\n}\n/)[0];
const js = ts.transpileModule(fn, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
const { pinApiInCsp } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const policy = fs.readFileSync(new URL('../apps/web/public/staticwebapp.config.json', import.meta.url), 'utf8');

test('the API wildcard becomes the exact API address', () => {
  const out = pinApiInCsp(policy, 'https://ca-prima-api-staging.example.invalid');
  assert.match(out, /connect-src 'self' https:\/\/ca-prima-api-staging\.example\.invalid https:\/\/login\.microsoftonline\.com/);
  assert.doesNotMatch(out, /\*\.azurecontainerapps/);
});
test('a same-origin API keeps only the website itself', () => {
  assert.match(pinApiInCsp(policy, ''), /connect-src 'self' https:\/\/login\.microsoftonline\.com/);
});
test('a policy without the wildcard is refused, so the pin is never silently skipped', () => {
  assert.throws(() => pinApiInCsp('{}', 'https://x.example'));
});
