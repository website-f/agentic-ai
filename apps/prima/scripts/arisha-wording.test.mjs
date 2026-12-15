// Offline branding regression: no provider/model calls or database access.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const web = readFileSync(new URL('../apps/web/src/Arisha.tsx', import.meta.url), 'utf8');
const itPlan = readFileSync(new URL('../apps/web/src/views/ItPlan.tsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../apps/api/src/arisha.ts', import.meta.url), 'utf8');
const policyHashes = {
  web: 'f51ab869c9dc8852a850dc7f854f2a3ced63304f5c457a3a0d0dc8b277a08d59',
  itPlan: 'd6dac0b58d3c63e65512bf058562f1c1b3a532fd1c7ec67b55eb7760f9c6b6ce',
  api: 'ce89f94e7f27c12c9e959f120e0ccf56cb19454337befa7a0f75daf103cdfe1e',
};
const hash = (value) => createHash('sha256').update(value).digest('hex');
const prompt = (source, pattern) => {
  const result = source.match(pattern);
  assert.ok(result, 'prompt must exist');
  return result[1];
};
const policyAfterIdentity = (value) => value.slice(value.indexOf('.') + 1);

test('title and launcher label say assistant in English and mixed language; Malay says pembantu AI', () => {
  for (const text of [
    "en: 'Arisha, your AI assistant'",
    "mix: 'Arisha, assistant AI anda'",
    "ms: 'Arisha, pembantu AI anda'",
    'Open Arisha, your AI assistant (drag to move)',
    'Buka Arisha, assistant AI anda (drag untuk alih)',
    'Buka Arisha, pembantu AI anda (seret untuk alih)',
  ])
    assert.ok(web.includes(text), text);
  const title = web.match(/  title: (.*),/)[1];
  const open = web.match(/  open: (.*),/)[1];
  assert.doesNotMatch(title + open, /helper|pembantu anda/);
});
test('all three greetings identify Arisha as an AI assistant', () => {
  for (const text of [
    'Hi {name}, I am Arisha, your AI assistant.',
    'Hai {name}, saya Arisha, pembantu AI anda.',
    'Hai {name}, saya Arisha, assistant AI anda.',
  ])
    assert.ok(web.includes(text), text);
});
test('client identities and original safety policy remain unchanged alongside bounded role guides', () => {
  const brief = prompt(web, /    const brief = `([\s\S]*?)`;\n    const history/);
  const plan = prompt(itPlan, /    const prompt = `([\s\S]*?)`;\n    try \{/);
  assert.ok(brief.startsWith('You are Arisha, the AI assistant inside Prima Secure.'));
  assert.ok(plan.startsWith('You are Arisha, the AI assistant inside Prima Secure.'));
  // The integration adds only bounded role-scoped guide references, not permission changes.
  const additions = [
    'Use task_guide to explain how to do a task: explain only from the returned cards, say when a card is partly built or switched off, and never describe a screen, field or connection the cards do not show.\n',
    '${caGuide(user, view)}\n',
    "${financeGuides ? `FINANCE TASK GUIDES (the same cards this person sees on screen, for their role only; versioned, do not add fields, documents or contacts):\\n${financeGuides}` : ''}\n",
  ];
  let original = brief;
  for (const line of additions) {
    assert.equal(original.split(line).length, 2, 'exactly one reviewed bounded guide addition');
    original = original.replace(line, '');
  }
  assert.equal(hash(policyAfterIdentity(original)), policyHashes.web);
  assert.equal(hash(policyAfterIdentity(plan)), policyHashes.itPlan);
});
test('server system identity says AI assistant without changing any remaining safety policy byte', () => {
  const system = prompt(api, /export const ARISHA_SYSTEM_RULES = `([\s\S]*?)`;/);
  assert.ok(system.startsWith('You are Arisha, the AI assistant in Prima Secure.'));
  assert.equal(hash(policyAfterIdentity(system)), policyHashes.api);
});
test('tool scope checks and explicit human submission remain present', () => {
  assert.ok(web.includes('const toolSpecs = arishaToolsFor(user);'));
  assert.ok(web.includes('arishaMayDraftRecord(user, d.kind)'));
  assert.ok(web.includes("api.arishaSubmit({ type: 'record'"));
  assert.ok(
    api.includes("if (!(input.toolSpecs ?? ARISHA_TOOLS).some((t) => t.name === c.function.name)) throw new Error('Tool not available.');"),
  );
  assert.ok(api.includes('if (calls.length > 4 || toolCallsUsed + calls.length > 12)'));
});
