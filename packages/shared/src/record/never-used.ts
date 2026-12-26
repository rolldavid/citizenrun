// L-never-used: the never-used word lists, the imperative, second-person and express-advocacy
// patterns, and the scans of catalogs, rubric phrases and display names.
import { RUBRIC_PHRASE_MAX } from './constants.ts';

export type NeverUsedRule = {
  id: string;
  pattern: RegExp;
  applies: 'everywhere' | { onlyIn: readonly string[] } | { except: readonly string[] };
  source: string;
};

export type ScanFinding = { rule: string; key: string; match: string };

const SOURCE = 'D-414';

/** The token of a phrase that stands for one whole word, as in `pro-<word>`. */
const WORD_TOKEN = '<word>';
const WORD_SOURCE = '[\\p{L}\\p{N}]+';
const BEFORE = '(?<![\\p{L}\\p{N}_])';
const AFTER = '(?![\\p{L}\\p{N}_])';
const STARTS_WORDLIKE = /^[\p{L}\p{N}]/u;
const ENDS_WORDLIKE = /[\p{L}\p{N}]$/u;

function escapeLiteral(text: string): string {
  // An apostrophe matches the straight and the curly form.
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/'/g, "['’]");
}

/**
 * The source of one phrase: escaped, with `<word>` as one whole word when `withToken`, and a word
 * boundary only on a side where the phrase starts or ends with a letter, a digit or `<word>`.
 */
function phraseSource(phrase: string, withToken: boolean): string {
  const parts = withToken ? phrase.split(WORD_TOKEN) : [phrase];
  const body = parts.map(escapeLiteral).join(WORD_SOURCE);
  const startsWithWord =
    STARTS_WORDLIKE.test(phrase) || (withToken && phrase.startsWith(WORD_TOKEN));
  const endsWithWord = ENDS_WORDLIKE.test(phrase) || (withToken && phrase.endsWith(WORD_TOKEN));
  return `${startsWithWord ? BEFORE : ''}${body}${endsWithWord ? AFTER : ''}`;
}

/** One whole-word, case-insensitive pattern for a list of literal phrases. */
function phrasePattern(phrases: readonly string[]): RegExp {
  return new RegExp(`(?:${phrases.map((phrase) => phraseSource(phrase, true)).join('|')})`, 'iu');
}

/** The rules whose phrases name a variable; they read the value with its variables in place. */
const RAW_VALUE_RULES = new Set<string>();

function rule(
  id: string,
  phrases: readonly string[],
  applies: NeverUsedRule['applies'] = 'everywhere',
): NeverUsedRule {
  if (phrases.some((phrase) => phrase.includes('{{'))) {
    RAW_VALUE_RULES.add(id);
  }
  return { id, pattern: phrasePattern(phrases), applies, source: SOURCE };
}

export const RECORD_NEVER_USED: readonly NeverUsedRule[] = [
  rule('lean', ['lean', 'leans', 'leaning']),
  rule('likely', ['likely', 'expected to']),
  rule('supports_opposes', [
    'support',
    'supports',
    'supported',
    'supporting',
    'oppose',
    'opposes',
    'opposing',
  ]),
  rule('person_adjective', [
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
    'pro-<word>',
    'anti-<word>',
  ]),
  rule('grade', ['grade', 'score', 'rating', 'ranked', 'rank', 'percentile']),
  rule('motive', ['sided with', 'caved', 'betrayed', 'flip-flopped', 'because']),
  rule('money_cause', ['bought', 'funded by', 'then voted', 'in exchange for']),
  rule('mixed_category', ['mixed record', 'no clear pattern']),
];

export const FUNDING_NEVER_USED: readonly NeverUsedRule[] = [
  rule('earmark_gave', ['{{committee}} gave', 'from {{committee}}'], {
    onlyIn: [
      'money.earmarked',
      'money.earmarked_no_count',
      'money.earmarked_small',
      'money.earmarked_withheld',
      'money.under_earmarked',
      'money.jfc_line',
      'money.earmark_median_house',
      'money.earmark_median_senate_year',
      'money.earmark_median_senate_later',
    ],
  }),
  rule('direction_control', ['directed', 'steered']),
  rule('bundled', ['bundled'], {
    except: [
      'money.bundled',
      'money.bundled_people',
      'money.bundled_people_small',
      'money.link_form3l',
    ],
  }),
  rule('returned', ['returned']),
  rule('refunded', ['refunded'], {
    except: ['money.refunded_by_recipient', 'money.refunded_by_giver'],
  }),
  rule('spending_attribution', [
    'funded by',
    'paid for',
    'bankrolled',
    '{{committee}} spent',
    '{{organization}} spent',
  ]),
  rule('affiliation', ["'s super PAC", 'front group', 'arm of']),
  rule('lobby_sum', ['lobby', 'lobbies', 'major']),
  rule('person_label', [
    'pro-<word>',
    'anti-<word>',
    'AIPAC-backed',
    'backed by',
    'aligned with',
    'friendly to',
  ]),
  rule('control', ['bought', 'owned', 'in the pocket of', 'beholden', 'puppet']),
  rule(
    'causal',
    ['after receiving', 'then voted', 'in exchange for', 'because', 'despite taking'],
    {
      except: [
        'money.basis_name',
        'money.basis_own_statement',
        'money.basis_connected_org',
        // Why the app leaves an amount out, not why anyone gave or voted.
        'money.earmarked_withheld',
      ],
    },
  ),
  rule('forecast', ['likely', 'lean', 'leans', 'expected to']),
  rule('identity', [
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
  ]),
  rule('rank', [
    'top recipient',
    'most',
    'biggest',
    '#1',
    'rank',
    'ranked',
    'of {{count}} members',
  ]),
];

function fundingRule(id: string): NeverUsedRule {
  const found = FUNDING_NEVER_USED.find((item) => item.id === id);
  if (found === undefined) {
    throw new Error(`no funding rule ${id}`);
  }
  return found;
}

/** The one word rule a `method` value passes. */
const METHOD_RULES: readonly NeverUsedRule[] = [fundingRule('identity')];
/** The funding rules a rubric phrase passes, beside every record rule. */
const RUBRIC_FUNDING_RULES: readonly NeverUsedRule[] = ['identity', 'causal', 'forecast'].map(
  fundingRule,
);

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

export const SECOND_PERSON: Readonly<Record<'en' | 'es', RegExp>> = {
  en: phrasePattern(['you', "you're", "you'll", 'yourself']),
  es: phrasePattern(['usted', 'ustedes', 'tú']),
};

/**
 * One case-insensitive pattern for a list of phrases in the imperative form: the phrase opens the
 * sentence, after any punctuation and any hyphenated prefix (`Re-elect`), so the noun in
 * "counted as a vote for the measure" passes.
 */
function imperativePattern(phrases: readonly string[]): RegExp {
  const body = phrases.map((phrase) => phraseSource(phrase, false)).join('|');
  return new RegExp(`^[^\\p{L}\\p{N}]*(?:[\\p{L}\\p{N}]+-)*(?:${body})`, 'iu');
}

/** D-356's four, in the imperative form only; tested against each sentence. */
export const EXPRESS_ADVOCACY: Readonly<Record<'en' | 'es', RegExp>> = {
  en: imperativePattern(['vote for', 'vote against', 'elect', 'defeat']),
  es: imperativePattern([
    'vote por',
    'vota por',
    'voten por',
    'elija',
    'elige',
    'derrote',
    'derrota',
  ]),
};

/** Key families that hold a phrase placed inside a template, never a sentence of its own. */
const NESTED_PHRASE_PREFIXES: readonly string[] = [
  'fecKind.',
  'committeeKind.',
  'electionIn.',
  'electionYear.',
  'changeReason.',
  'labelValue.',
];
const NESTED_PHRASE_KEYS: ReadonlySet<string> = new Set(['windowOne', 'windowRange']);

const PLURAL_SUFFIX = /_(?:one|other)$/;
const VARIABLE = /\{\{[^}]*\}\}/g;

/** NFC, with curly quotes made straight. */
function normalise(text: string): string {
  return text.normalize('NFC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The first word of a text, with any punctuation around it removed. */
function firstWord(text: string): string | null {
  const match = /^[^\p{L}\p{N}]*([\p{L}\p{M}\p{N}'’-]+)/u.exec(text);
  return match?.[1] ?? null;
}

function appliesTo(item: NeverUsedRule, base: string): boolean {
  if (item.applies === 'everywhere') {
    return true;
  }
  if ('onlyIn' in item.applies) {
    return item.applies.onlyIn.includes(base);
  }
  return !item.applies.except.includes(base);
}

/** Each sentence of a text: split at `.`, `!` or `?` before whitespace, and at line breaks. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}

/** Every rule a catalog of `record`, `funding` or `method` breaks; [] when it passes (L-never-used). */
export function scanCatalog(
  namespace: 'record' | 'funding' | 'method',
  locale: 'en' | 'es',
  entries: ReadonlyArray<[key: string, text: string]>,
): ScanFinding[] {
  const wordRules: readonly NeverUsedRule[] =
    locale === 'es'
      ? []
      : namespace === 'record'
        ? RECORD_NEVER_USED
        : namespace === 'funding'
          ? FUNDING_NEVER_USED
          : METHOD_RULES;
  const findings: ScanFinding[] = [];
  for (const [key, text] of entries) {
    const raw = normalise(text);
    const unvaried = raw.replace(VARIABLE, ' ');
    const stripped = collapse(unvaried);
    const base = key.replace(PLURAL_SUFFIX, '');
    for (const item of wordRules) {
      if (!appliesTo(item, base)) {
        continue;
      }
      const match = item.pattern.exec(RAW_VALUE_RULES.has(item.id) ? raw : stripped);
      if (match !== null) {
        findings.push({ rule: item.id, key, match: match[0] });
      }
    }
    const nested =
      NESTED_PHRASE_KEYS.has(base) ||
      NESTED_PHRASE_PREFIXES.some((prefix) => base.startsWith(prefix));
    if (!nested) {
      for (const sentence of sentences(unvaried)) {
        const first = firstWord(sentence);
        if (first !== null && IMPERATIVE_VERBS[locale].includes(first.toLowerCase())) {
          findings.push({ rule: 'imperative', key, match: first });
        }
      }
    }
    const second = SECOND_PERSON[locale].exec(stripped);
    if (second !== null) {
      findings.push({ rule: 'second_person', key, match: second[0] });
    }
    for (const sentence of sentences(unvaried)) {
      const advocacy = EXPRESS_ADVOCACY[locale].exec(collapse(sentence));
      if (advocacy !== null) {
        findings.push({ rule: 'express_advocacy', key, match: advocacy[0] });
        break;
      }
    }
  }
  return findings;
}

const RUBRIC_KEY = 'rubric';

/** Every rule a rubric phrase breaks; [] when it passes (L-never-used). */
export function scanRubricPhrase(text: string, locale: 'en' | 'es'): ScanFinding[] {
  const findings: ScanFinding[] = [];
  if (Array.from(text).length > RUBRIC_PHRASE_MAX) {
    findings.push({ rule: 'length', key: RUBRIC_KEY, match: text });
  }
  const first = firstWord(text);
  if (first !== null) {
    const lower = first.toLowerCase();
    if (locale === 'en' && lower === 'would') {
      findings.push({ rule: 'starts_with_would', key: RUBRIC_KEY, match: first });
    }
    if (IMPERATIVE_VERBS[locale].includes(lower)) {
      findings.push({ rule: 'imperative', key: RUBRIC_KEY, match: first });
    }
  }
  const second = SECOND_PERSON[locale].exec(text);
  if (second !== null) {
    findings.push({ rule: 'second_person', key: RUBRIC_KEY, match: second[0] });
  }
  for (const item of [...RECORD_NEVER_USED, ...RUBRIC_FUNDING_RULES]) {
    const match = item.pattern.exec(text);
    if (match !== null) {
      findings.push({ rule: item.id, key: RUBRIC_KEY, match: match[0] });
    }
  }
  return findings;
}

const DISPLAY_NAME_KEY = 'display_name';

/**
 * Every funding rule a committee's display name breaks by adding words its filed name lacks;
 * a display name may shorten the filed name and keep any of its words (L-never-used).
 */
export function scanDisplayName(displayName: string, nameAsFiled: string): ScanFinding[] {
  const name = normalise(displayName);
  const filed = normalise(nameAsFiled);
  const findings: ScanFinding[] = [];
  for (const item of FUNDING_NEVER_USED) {
    if (item.applies !== 'everywhere' && !('except' in item.applies)) {
      continue;
    }
    const every = new RegExp(item.pattern.source, `${item.pattern.flags}g`);
    for (const match of name.matchAll(every)) {
      const kept = new RegExp(phraseSource(match[0], false), 'iu').test(filed);
      if (!kept) {
        findings.push({ rule: item.id, key: DISPLAY_NAME_KEY, match: match[0] });
        break;
      }
    }
  }
  return findings;
}
