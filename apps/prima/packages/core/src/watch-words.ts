import type { Id, IsoDateTime } from './types';

/**
 * Watch words (plan "Adding the 11 Slack and Salesforce ideas", idea 6, Fauzan 12 Dec 2026): new text from guards,
 * cases and clients that holds a word on the Arms Control Manager's list shows once on the CMS desk until Head Control
 * marks it seen. CMS only looks; the company still decides. Pure helpers; the service gathers scoped text.
 */
export interface WatchSeen {
  key: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}
export interface WatchMute {
  word: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** Lower case, single spaces, letters and digits only: "Tembak!" and "tembak" are the same word. */
export function cleanWatchWord(w: string): string {
  return String(w ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/** The listed words found in a text, whole words only, so "polis" does not match "polisi" or "apolis". */
export function watchHits(text: string, words: string[]): string[] {
  const t = ` ${cleanWatchWord(String(text ?? '').slice(0, 5000)).replace(/ /g, '  ')} `;
  return words.filter((w) => w && t.includes(` ${w.replace(/ /g, '  ')} `));
}

/** An excerpt around the first hit, so the desk reads the context without opening the record. */
export function watchExcerpt(text: string, word: string, room = 70): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ');
  const i = flat.toLowerCase().indexOf(word);
  if (i < 0) return flat.slice(0, room * 2);
  const from = Math.max(0, i - room);
  return `${from > 0 ? '…' : ''}${flat.slice(from, i + word.length + room)}${i + word.length + room < flat.length ? '…' : ''}`;
}
