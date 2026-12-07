import type { KeyInAnyPaper, KeyInResult, QuoteField, QuoteRead } from '@prima/core';

/** Key-in helper, "Isi automatik" (rule KEY-IN). Suggests field values for a form; nothing here saves a record. */
export interface KeyInStatus {
  allowed: boolean;
  online: boolean;
  consentVersion: string;
}
export interface KeyInAsk {
  text: string;
  typed?: Record<string, unknown>;
  prima?: Record<string, unknown>;
}
export interface KeyInClient {
  keyInStatus(signal?: AbortSignal): Promise<KeyInStatus>;
  keyInRead(paper: KeyInAnyPaper, ask: KeyInAsk, signal?: AbortSignal): Promise<KeyInResult>;
  /** P174 quotation sheet (Asset team): who may use it and whether the AI may fill gaps. */
  quoteSheetStatus(signal?: AbortSignal): Promise<QuoteSheetStatus>;
  /** P174: the AI's suggestions for the fields the rules left empty; nothing is saved. */
  quoteSheetAi(
    ask: { text: string; want: (QuoteField | 'items')[] },
    signal?: AbortSignal,
  ): Promise<{ found: Partial<Omit<QuoteRead, 'origin'>> }>;
}
export interface QuoteSheetStatus {
  allowed: boolean;
  ai: boolean;
  left: number;
}
