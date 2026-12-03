// Quotation sheet AI switch (Agentic Office P174, 3 Dec 2026). No provider is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteSheetAiConfig } from '../src/quote-sheet.controller';

test('the quotation sheet AI is off unless switched on and the office AI is set', () => {
  const office = { OFFICE_MODEL_URL: 'http://api:8501/internal/prima/model', OFFICE_SIGNING_SECRET: 'x'.repeat(40) };
  assert.equal(quoteSheetAiConfig({ ...office } as NodeJS.ProcessEnv), null);
  assert.equal(quoteSheetAiConfig({ ...office, QUOTE_SHEET_AI_ENABLED: 'yes' } as NodeJS.ProcessEnv), null);
  assert.equal(quoteSheetAiConfig({ QUOTE_SHEET_AI_ENABLED: 'true' } as NodeJS.ProcessEnv), null);
  assert.equal(quoteSheetAiConfig({ ...office, QUOTE_SHEET_AI_ENABLED: 'true' } as NodeJS.ProcessEnv)?.url, 'http://api:8501/internal/prima/model');
});
