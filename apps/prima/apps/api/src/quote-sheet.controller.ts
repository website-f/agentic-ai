import { Body, Controller, Get, Header, HttpException, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { QUOTE_FIELDS, QUOTE_SHEET_RULE, keyInRedact, quoteSheetAiPrompt, quoteSheetFromAi, type QuoteField } from '@prima/core';
import { AuthGuard, UserId } from './auth';
import { Db } from './db';
import { officeModel, officeModelConfig, type OfficeModelConfig } from './arisha-office';
import { ArishaBusy, type ArishaModel } from './arisha';
import { withinArishaBudget } from './arisha-transport';

/** QUOTE_SHEET_AI_ENABLED=true and the office AI set: the quotation sheet may ask it for what the rules left empty. */
export function quoteSheetAiConfig(env: NodeJS.ProcessEnv = process.env): OfficeModelConfig | null {
  if (env.QUOTE_SHEET_AI_ENABLED?.trim().toLowerCase() !== 'true') return null;
  return officeModelConfig(env);
}

const ASKABLE = [...QUOTE_FIELDS, 'items'] as const;
type Askable = QuoteField | 'items';

/**
 * Quotation sheet, "Fill gaps with AI" (Agentic Office P174). Returns suggested values for the screen only; nothing is
 * saved. The quotation's words are redacted (IC, passport, bank, card and phone numbers, emails) and cut short before
 * they go to the office AI, which runs the turn as the linked person and counts it in their AI allowance.
 */
@Controller('api/quote-sheet')
@UseGuards(AuthGuard)
export class QuoteSheetController {
  private readonly cfg = quoteSheetAiConfig();
  private readonly used = new Map<string, { day: string; n: number }>();
  constructor(private readonly db: Db) {}

  private allowed(uid: string) {
    return this.db.asUser(uid, async (svc, user) => ({ ok: svc.quoteSheetAllowed(user), today: svc.today() }));
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async status(@UserId() uid: string) {
    const { ok, today } = await this.allowed(uid);
    const used = this.used.get(uid);
    return { allowed: ok, ai: ok && !!this.cfg, left: QUOTE_SHEET_RULE.aiPerUserPerDay - (used?.day === today ? used.n : 0) };
  }

  @Post('ai')
  @Header('Cache-Control', 'no-store')
  async fill(@UserId() uid: string, @Body() body: unknown) {
    const { ok, today } = await this.allowed(uid);
    if (!ok) throw new HttpException({ code: 'FORBIDDEN', message: 'The quotation sheet is for the Asset Management team.' }, HttpStatus.FORBIDDEN);
    if (!this.cfg) throw new HttpException({ code: 'AI_OFF', message: 'The AI is not switched on for the quotation sheet.' }, HttpStatus.SERVICE_UNAVAILABLE);
    const b = (body && typeof body === 'object' ? body : {}) as { text?: unknown; want?: unknown };
    const text = typeof b.text === 'string' ? b.text : '';
    const want = (Array.isArray(b.want) ? b.want : []).filter((w): w is Askable => (ASKABLE as readonly string[]).includes(w as string));
    if (!text.trim() || !want.length) throw new HttpException({ code: 'INVALID_INPUT', message: 'Send the quotation words and the empty fields.' }, HttpStatus.BAD_REQUEST);
    const used = this.used.get(uid);
    const n = used?.day === today ? used.n : 0;
    if (n >= QUOTE_SHEET_RULE.aiPerUserPerDay) throw new HttpException({ code: 'LIMIT', message: `Up to ${QUOTE_SHEET_RULE.aiPerUserPerDay} AI reads a day. Fill the rest by hand or try tomorrow.` }, HttpStatus.TOO_MANY_REQUESTS);
    this.used.set(uid, { day: today, n: n + 1 });
    if (this.used.size > 2000) for (const [k, v] of this.used) if (v.day !== today) this.used.delete(k);
    const model: ArishaModel = officeModel(this.cfg, uid);
    const words = keyInRedact(text).slice(0, QUOTE_SHEET_RULE.maxAiChars);
    try {
      const res = await withinArishaBudget(60_000, (signal) =>
        model({ messages: [{ role: 'system', content: quoteSheetAiPrompt(want) }, { role: 'user', content: words }], maxTokens: want.includes('items') ? 3000 : 600, quick: !want.includes('items') }, signal),
      );
      return { found: quoteSheetFromAi(res.choices?.[0]?.message?.content ?? '', want) };
    } catch (e) {
      if (e instanceof ArishaBusy) throw new HttpException({ code: 'BUSY', message: e.message || 'The AI is busy. Try again in a minute.' }, HttpStatus.TOO_MANY_REQUESTS);
      throw new HttpException({ code: 'AI_FAILED', message: e instanceof Error && e.message.length < 300 ? e.message : 'The AI could not read this quotation. Fill it in by hand.' }, HttpStatus.BAD_GATEWAY);
    }
  }
}
