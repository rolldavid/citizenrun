// L-never-used: the never-used word lists, the imperative and second-person patterns, and the
// rubric phrase scan.
import { RUBRIC_PHRASE_MAX } from './constants.ts';

export type NeverUsedRule = {
  id: string;
  pattern: RegExp;
  applies: 'everywhere';
  source: string;
};

const SOURCE = 'L-never-used';

/** One whole-word, case-insensitive pattern for a list of words, each given as pattern source. */
function words(...sources: string[]): RegExp {
  return new RegExp(`\\b(?:${sources.join('|')})\\b`, 'iu');
}

function rule(id: string, ...sources: string[]): NeverUsedRule {
  return { id, pattern: words(...sources), applies: 'everywhere', source: SOURCE };
}

export const RECORD_NEVER_USED: readonly NeverUsedRule[] = [
  rule('lean', 'lean', 'leans', 'leaning'),
  rule('likely', 'likely', 'expected to'),
  rule(
    'supports_opposes',
    'support',
    'supports',
    'supported',
    'supporting',
    'oppose',
    'opposes',
    'opposing',
  ),
  rule(
    'person_adjective',
    'progressive',
    'conservative',
    'moderate',
    'extreme',
    'extremist',
    'radical',
    'liberal',
    'corporate',
    'far-left',
    'far-right',
    'pro-\\w+',
    'anti-\\w+',
  ),
  rule('grade', 'grade', 'score', 'rating', 'ranked', 'rank', 'percentile'),
  rule('motive', 'sided with', 'caved', 'betrayed', 'flip-flopped', 'because'),
  rule('money_cause', 'bought', 'funded by', 'then voted', 'in exchange for'),
  rule('mixed_category', 'mixed record', 'no clear pattern'),
];

/** The three funding rules the rubric scan applies (L-never-used). */
const RUBRIC_FUNDING_RULES: readonly NeverUsedRule[] = [
  rule(
    'identity',
    'Jewish',
    'Zionist',
    'foreign money',
    'dual loyalty',
    'Israeli',
    'Palestinian',
    'Arab',
    'Muslim',
    'Iranian',
    'Lebanese',
  ),
  rule('causal', 'after receiving', 'then voted', 'in exchange for', 'because', 'despite taking'),
  rule('forecast', 'likely', 'lean', 'leans', 'expected to'),
];

export const IMPERATIVE_VERBS: Readonly<Record<'en' | 'es', readonly string[]>> = {
  en: [
    'vote',
    'elect',
    'defeat',
    'replace',
    'remember',
    'reject',
    'support',
    'oppose',
    'unseat',
    're-elect',
    'reelect',
    'recall',
    'donate',
    'call',
    'tell',
    'stop',
    'fire',
    'back',
  ],
  es: [
    'vote',
    'vota',
    'voten',
    'elija',
    'elige',
    'derrote',
    'derrota',
    'reemplace',
    'reemplaza',
    'recuerde',
    'recuerda',
    'rechace',
    'rechaza',
    'apoye',
    'apoya',
    'done',
    'dona',
    'llame',
    'llama',
    'destituya',
  ],
};

/** A word bounded by anything that is not a letter, a digit or an underscore, in any script. */
const NOT_WORD = '[\\p{L}\\p{M}\\p{N}_]';

export const SECOND_PERSON: Readonly<Record<'en' | 'es', RegExp>> = {
  en: /\b(?:you|you['’]re|you['’]ll|yourself)\b/iu,
  es: new RegExp(`(?<!${NOT_WORD})(?:usted|ustedes|tú)(?!${NOT_WORD})`, 'iu'),
};

export type ScanFinding = { rule: string; key: string; match: string };

const KEY = 'rubric';

/** The first word of a text, with any punctuation around it removed. */
function firstWord(text: string): string | null {
  const match = /^[^\p{L}\p{N}]*([\p{L}\p{M}\p{N}'’-]+)/u.exec(text);
  return match?.[1] ?? null;
}

/** Every rule a rubric phrase breaks; [] when it passes (L-never-used). */
export function scanRubricPhrase(text: string, locale: 'en' | 'es'): ScanFinding[] {
  const findings: ScanFinding[] = [];
  if (Array.from(text).length > RUBRIC_PHRASE_MAX) {
    findings.push({ rule: 'length', key: KEY, match: text });
  }
  const first = firstWord(text);
  if (first !== null) {
    const lower = first.toLowerCase();
    if (locale === 'en' && lower === 'would') {
      findings.push({ rule: 'starts_with_would', key: KEY, match: first });
    }
    if (IMPERATIVE_VERBS[locale].includes(lower)) {
      findings.push({ rule: 'imperative', key: KEY, match: first });
    }
  }
  const second = SECOND_PERSON[locale].exec(text);
  if (second !== null) {
    findings.push({ rule: 'second_person', key: KEY, match: second[0] });
  }
  for (const item of [...RECORD_NEVER_USED, ...RUBRIC_FUNDING_RULES]) {
    const match = item.pattern.exec(text);
    if (match !== null) {
      findings.push({ rule: item.id, key: KEY, match: match[0] });
    }
  }
  return findings;
}
