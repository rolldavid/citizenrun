// PIPE-ai-summary step 6 (D-943): every sentence of a summary is checked by code against the items
// it cites, and the first failing check drops it with its reason. A dropped sentence is never
// repaired; a summary with no sentence left is not stored.
import { SUMMARY_FORBIDDEN_WORDS, SUMMARY_SENTENCE_MAX_CHARS } from '@citizenrun/ai';
import type { SummaryItem, SummaryVoteOption } from '@citizenrun/ai';
import { EXPRESS_ADVOCACY, RECORD_NEVER_USED, SECOND_PERSON } from '@citizenrun/shared/record';
import { tightKey } from '../extract/grounding.ts';
import type { PartiesFile } from '../lib/data-files.ts';

/** The drop reasons, in the order the checks run; `over_limit` is a kept sentence past the tier's limit. */
export const DROP_REASONS = [
  'no_cite',
  'unknown_cite',
  'too_long',
  'banned_term',
  'stance_outside_quote',
  'ungrounded_number',
  'ungrounded_quote',
  'option_mismatch',
  'over_limit',
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export type VerifiedSentence = { readonly text: string; readonly cites: readonly string[] };

export type VerifyResult = {
  readonly kept: readonly VerifiedSentence[];
  readonly dropped: Readonly<Record<DropReason, number>>;
};

/**
 * The fixed part of SUMMARY_BANNED_TERMS: the words the system block forbids and the words that
 * would name a party or a characterisation without naming one listed in `data/parties.yaml`.
 */
export const SUMMARY_FIXED_BANNED_TERMS: readonly string[] = [
  ...SUMMARY_FORBIDDEN_WORDS,
  'democrat',
  'democrats',
  'democratic',
  'republican',
  'republicans',
  'gop',
  'liberal',
  'leftist',
  'right-wing',
  'left-wing',
  'partisan',
  'bipartisan',
];

/**
 * SUMMARY_BANNED_TERMS: the fixed list and every party key (underscores read as spaces) and party
 * name of `data/parties.yaml`, lower case, each once, in byte order.
 */
export function summaryBannedTerms(parties: Pick<PartiesFile, 'aliases' | 'names'>): string[] {
  const terms = new Set<string>(SUMMARY_FIXED_BANNED_TERMS.map((term) => term.toLowerCase()));
  for (const key of [...Object.keys(parties.aliases), ...Object.keys(parties.names)]) {
    terms.add(key.replace(/_/g, ' ').toLowerCase());
  }
  for (const entry of Object.values(parties.names)) {
    terms.add(entry.name.toLowerCase());
  }
  terms.delete('');
  return [...terms].sort();
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+');
}

/** One whole-word, case-insensitive pattern for the terms. */
export function bannedTermsPattern(terms: readonly string[]): RegExp {
  if (terms.length === 0) return /(?!)/u;
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])(?:${terms.map(escape).join('|')})(?![\\p{L}\\p{N}_])`,
    'iu',
  );
}

/**
 * The text with each cited item's recorded title removed (case-insensitive): a party word inside
 * an official title (`Veterans`, `Labor`, `American`) names the measure, not a party.
 */
function withoutTitles(text: string, cited: readonly SummaryItem[]): string {
  let out = text;
  for (const item of cited) {
    if (item.title === null) continue;
    out = out.replace(new RegExp(escape(item.title), 'giu'), ' ');
  }
  return out;
}

/** A span inside straight or curly double quotation marks. */
const QUOTED = /["“]([^"“”]*)["”]/gu;

/** The quoted spans of a sentence. */
export function quotedSpans(text: string): string[] {
  return [...text.matchAll(QUOTED)].map((match) => match[1] ?? '');
}

/** The sentence with its quoted spans replaced by a space. */
export function outsideQuotes(text: string): string {
  return text.replace(QUOTED, ' ');
}

const VOTED_PHRASE = /\bvoted\s+(yes|no|for|against|in\s+favou?r(?:\s+of)?)\b/giu;
const STANCE_WORDS =
  /(?<![\p{L}\p{N}_])(?:supports?|supported|supporting|opposes?|opposed|opposing|favou?rs?|favou?red|favou?ring|against)(?![\p{L}\p{N}_])/iu;
const STANCE_FOR =
  /(?<![\p{L}\p{N}_])(?:is|was|are|were|be|been|being|stands?|stood|spoke|speaks|argued|argues|campaigned|came\s+out|comes\s+out)\s+for(?![\p{L}\p{N}_])/iu;

/** Whether a stance word is used outside a quoted span; "voted for" and "voted against" are a vote. */
function stanceOutsideQuote(outside: string): boolean {
  const withoutVotes = outside.replace(VOTED_PHRASE, ' ');
  return STANCE_WORDS.test(withoutVotes) || STANCE_FOR.test(withoutVotes);
}

/** Whether L-never-used's record rules, the express-advocacy or the second-person pattern match. */
function neverUsedHit(outside: string): boolean {
  return (
    RECORD_NEVER_USED.some((rule) => rule.applies === 'everywhere' && rule.pattern.test(outside)) ||
    EXPRESS_ADVOCACY.en.test(outside) ||
    SECOND_PERSON.en.test(outside)
  );
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_DATE = new RegExp(
  `\\b(${MONTHS.join('|')})(?:\\s+(\\d{1,2}))?,?\\s+(\\d{4})\\b`,
  'giu',
);
const NUMBER = /\d[\d,]*(?:\.\d+)?/gu;
const NUMBER_WORDS = [
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'hundred',
  'hundreds',
  'thousand',
  'thousands',
  'million',
  'millions',
  'billion',
  'billions',
  'dozen',
  'dozens',
];
const NUMBER_WORD = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${NUMBER_WORDS.join('|')})(?![\\p{L}\\p{N}_])`,
  'giu',
);
/** A measure identifier as written: letters with optional dots, then a number (`H.R. 12`, `SB 5`). */
const IDENTIFIER = /(?<![\p{L}\p{N}])((?:[A-Z]\.){1,4}\s?|[A-Z]{1,6}[\s-]?)(\d+)\b/gu;

function itemFields(item: SummaryItem): string[] {
  return [item.date, item.identifier, item.title, item.body, item.text].filter(
    (value): value is string => value !== null,
  );
}

function numbersIn(text: string): number[] {
  return [...text.matchAll(NUMBER)].map((match) => Number(match[0].replace(/,/g, '')));
}

/** Identifier letters and number with spaces, dots and hyphens removed, upper case. */
function compactIdentifier(text: string): string {
  return text.replace(/[\s.-]/g, '').toUpperCase();
}

/** Whether every number, date and identifier of the sentence appears in a cited item's fields. */
function numbersGrounded(text: string, cited: readonly SummaryItem[]): boolean {
  const fields = cited.flatMap(itemFields);
  const known = new Set(fields.flatMap(numbersIn));
  for (const value of numbersIn(text)) {
    if (!known.has(value)) return false;
  }
  const lowerFields = fields.map((field) => field.toLowerCase());
  for (const match of text.matchAll(NUMBER_WORD)) {
    const word = match[0].toLowerCase();
    if (!lowerFields.some((field) => new RegExp(`\\b${word}\\b`, 'u').test(field))) return false;
  }
  const dates = cited.map((item) => item.date).filter((date): date is string => date !== null);
  for (const match of text.matchAll(MONTH_DATE)) {
    const month = String(MONTHS.indexOf((match[1] ?? '').toLowerCase()) + 1).padStart(2, '0');
    const day = match[2] === undefined ? null : match[2].padStart(2, '0');
    const prefix = `${match[3] ?? ''}-${month}${day === null ? '' : `-${day}`}`;
    if (!dates.some((date) => date.startsWith(prefix))) return false;
  }
  const identifiers = fields.map(compactIdentifier);
  for (const match of text.matchAll(IDENTIFIER)) {
    const compact = compactIdentifier(match[0]);
    if (!identifiers.some((field) => field.includes(compact))) return false;
  }
  return true;
}

/** Whether every quoted span is verbatim (by the tight key) in a cited own-words item's text. */
function quotesGrounded(text: string, cited: readonly SummaryItem[]): boolean {
  const spans = quotedSpans(text);
  if (spans.length === 0) return true;
  const own = cited
    .filter((item) => item.kind === 'own_words' && item.text !== null)
    .map((item) => tightKey(item.text ?? ''));
  return spans.every((span) => {
    const key = tightKey(span);
    return key !== '' && own.some((textKey) => textKey.includes(key));
  });
}

/** The options a sentence states with "voted yes", "voted for", "voted no" or "voted against". */
function statedOptions(outside: string): Set<SummaryVoteOption> {
  const stated = new Set<SummaryVoteOption>();
  for (const match of outside.matchAll(VOTED_PHRASE)) {
    const word = (match[1] ?? '').toLowerCase();
    stated.add(word === 'no' || word === 'against' ? 'no' : 'yes');
  }
  return stated;
}

/** Whether every cited vote's option is one the sentence states, when it states one. */
function optionsMatch(outside: string, cited: readonly SummaryItem[]): boolean {
  const stated = statedOptions(outside);
  if (stated.size === 0) return true;
  const votes = cited.filter((item) => item.kind === 'vote' || item.kind === 'local_vote');
  if (votes.length === 0) return false;
  return votes.every((item) => item.option !== null && stated.has(item.option));
}

function emptyCounts(): Record<DropReason, number> {
  return Object.fromEntries(DROP_REASONS.map((reason) => [reason, 0])) as Record<
    DropReason,
    number
  >;
}

const SURROGATE_PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

/** Characters as code points: a surrogate pair is one. */
function length(text: string): number {
  return text.length - (text.match(SURROGATE_PAIR)?.length ?? 0);
}

/**
 * Checks each sentence in order (no_cite, unknown_cite, too_long, banned_term (a party term inside
 * a cited item's recorded title excepted),
 * stance_outside_quote, ungrounded_number, ungrounded_quote, option_mismatch); the first failure
 * drops it. Kept sentences stay in order, at most the tier's max_sentences (the rest are
 * `over_limit`). `bannedTerms` is SUMMARY_BANNED_TERMS (summaryBannedTerms).
 */
export function verifySummary(
  items: readonly SummaryItem[],
  sentences: readonly { readonly text: string; readonly cites: readonly string[] }[],
  tier: { readonly max_sentences: number },
  bannedTerms: readonly string[],
): VerifyResult {
  const byId = new Map(items.map((item) => [item.id, item]));
  const fixed = new Set(SUMMARY_FIXED_BANNED_TERMS.map((term) => term.toLowerCase()));
  const always = bannedTermsPattern([...fixed]);
  const fromParties = bannedTermsPattern(
    bannedTerms.filter((term) => !fixed.has(term.toLowerCase())),
  );
  const dropped = emptyCounts();
  const kept: VerifiedSentence[] = [];
  for (const sentence of sentences) {
    const text = sentence.text;
    const cites = [...new Set(sentence.cites)];
    const reason = ((): DropReason | null => {
      if (cites.length === 0) return 'no_cite';
      const cited = cites.map((id) => byId.get(id));
      if (cited.some((item) => item === undefined)) return 'unknown_cite';
      if (text.trim() === '' || length(text) > SUMMARY_SENTENCE_MAX_CHARS) return 'too_long';
      const outside = outsideQuotes(text);
      const items = cited as SummaryItem[];
      if (
        always.test(outside) ||
        fromParties.test(withoutTitles(outside, items)) ||
        neverUsedHit(outside)
      ) {
        return 'banned_term';
      }
      if (stanceOutsideQuote(outside)) return 'stance_outside_quote';
      if (!numbersGrounded(text, items)) return 'ungrounded_number';
      if (!quotesGrounded(text, items)) return 'ungrounded_quote';
      if (!optionsMatch(outside, items)) return 'option_mismatch';
      return null;
    })();
    if (reason !== null) {
      dropped[reason] += 1;
    } else if (kept.length >= tier.max_sentences) {
      dropped.over_limit += 1;
    } else {
      kept.push({ text, cites });
    }
  }
  return { kept, dropped };
}
