// PIPE-records-documents rule Q1: an ethics document's quote is the first sentence of its extracted
// text that names the linked person by family name, at most 600 characters (a longer sentence is cut
// at the last word boundary before 600 and grounds as a prefix), and it must ground in the stored
// text by PIPE-grounding's tight key. The quote is always the text's own span, never rewritten, so it
// is also a plain substring of the text the bundle lists (records_gate_11). No model is called.
import { tightKey } from '../extract/grounding.ts';
import { familyKey } from './documents-match.ts';

export const QUOTE_MIN = 20;
export const QUOTE_MAX = 600;

/** The sentences of a text, each trimmed: split after `. `, `? ` and `! ` and at every line break. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const piece = text.slice(start, end).trim();
    if (piece !== '') out.push(piece);
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n' || ch === '\r') {
      push(i);
      start = i + 1;
    } else if ((ch === '.' || ch === '?' || ch === '!') && text[i + 1] === ' ') {
      push(i + 1);
      start = i + 1;
    }
  }
  push(text.length);
  return out;
}

/** U+0000 to U+001F or U+007F, which a bundle's text field refuses. */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** True when the family name's words appear in the sentence as whole words, in order. */
export function namesFamily(sentence: string, family: string): boolean {
  const wanted = familyKey(family);
  if (wanted === '') return false;
  return ` ${familyKey(sentence)} `.includes(` ${wanted} `);
}

/** The sentence, or its prefix cut at the last space before QUOTE_MAX characters. */
function capped(sentence: string): string {
  if (sentence.length <= QUOTE_MAX) return sentence;
  const cut = sentence.slice(0, QUOTE_MAX + 1).lastIndexOf(' ');
  return (cut > 0 ? sentence.slice(0, cut) : sentence.slice(0, QUOTE_MAX)).trimEnd();
}

export type QuoteResult = { quote: string } | { drop: 'no_quote' };

/**
 * Q1 for one document and one person: the first sentence naming the family name that is 20 to 600
 * characters once capped, holds no control character, is a substring of the text and grounds by
 * the tight key; `no_quote` when none does (the document then writes no row for the person).
 */
export function documentQuote(text: string, family: string): QuoteResult {
  const textKey = tightKey(text);
  for (const sentence of sentences(text)) {
    if (!namesFamily(sentence, family)) continue;
    const quote = capped(sentence);
    if (Array.from(quote).length < QUOTE_MIN || hasControl(quote) || !text.includes(quote)) {
      continue;
    }
    const key = tightKey(quote);
    if (key !== '' && textKey.includes(key)) {
      return { quote };
    }
  }
  return { drop: 'no_quote' };
}
