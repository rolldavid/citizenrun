import { z } from 'zod';
import { FACT_STATED_BY, PERSON_FACT_KINDS } from '../constants/people-over-time.ts';
import type { PersonFactKind } from '../constants/people-over-time.ts';
import { CampaignLinkSubjectKeySchema } from './campaign-links.ts';
import { ConfidenceSchema, IsoInstantSchema, SafeUrlSchema, text } from './common.ts';
import { sha256Hex } from './sha256.ts';

// The facts about a person (B-person_facts): what they did, where they studied, how they served. Each
// has its source. A fact is a few words and never a passage of a page, and never the person's family,
// faith, birth or home.

/** The most values one fact has, and the most letters of one. */
export const FACT_VALUES_MAX = 20;
export const FACT_VALUE_MAX = 160;

/** `<subject key>|<kind>|<year>|<sha256 of source_url, 16 hex>` (T-person_facts). */
export function personFactKey(
  subjectKey: string,
  kind: PersonFactKind,
  year: number | null,
  sourceUrl: string,
): string {
  const at = year === null ? '' : String(year);
  return `${subjectKey}|${kind}|${at}|${sha256Hex(sourceUrl).slice(0, 16)}`;
}

/** One line of person_facts.ndjson.gz (B-person_facts). */
export const BPersonFactSchema = z
  .strictObject({
    source_key: text(700),
    subject_key: CampaignLinkSubjectKeySchema, // a person source key or filing:<filing key>
    kind: z.enum(PERSON_FACT_KINDS),
    values: z.array(text(FACT_VALUE_MAX)).min(1).max(FACT_VALUES_MAX),
    /** The school, the branch, the office that made the evaluation. */
    issuer: text(200).nullable(),
    year: z.int().min(1900).max(2100).nullable(),
    stated_by: z.enum(FACT_STATED_BY),
    source_url: SafeUrlSchema,
    quote: text(2000),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema,
  })
  .refine(
    (f) => f.source_key === personFactKey(f.subject_key, f.kind, f.year, f.source_url),
    'source_key is <subject key>|<kind>|<year>|<sha256 of source_url, 16 hex>',
  )
  .refine((f) => new Set(f.values).size === f.values.length, 'no value twice')
  .refine(
    (f) => f.year === null || f.year <= Number(f.checked_at.slice(0, 4)),
    'no year after the day it was read',
  );
export type BPersonFact = z.infer<typeof BPersonFactSchema>;

const COUNTED = String.raw`(?:\d+|two|three|four|five|six|seven|eight|his|her|their)`;
const KIN = String.raw`(?:sons?|daughters?|child(?:ren)?|kids?|grand(?:sons?|daughters?|child(?:ren)?|kids?)|twins)`;

/**
 * The words of a person's private life: a marriage, children, a faith, a birth. `Children's Hospital`,
 * `Smith & Sons` and `child psychologist` are none.
 */
const PRIVATE_LIFE = new RegExp(
  [
    String.raw`\b(?:marri(?:ed|age)|spouse|husband|wife|widow(?:er|ed)?|divorced|fianc[ée]e?|domestic partner)\b`,
    String.raw`\b${COUNTED}\s+(?:\p{L}+\s+)?${KIN}\b(?!['\u2019])`,
    String.raw`\b(?:father|mother|parent|grandfather|grandmother|grandparent|son|daughter)\s+(?:of|to)\b`,
    String.raw`\b(?:born|birth\s*(?:day|date|place)|date of birth|dob|native of)\b`,
    String.raw`\b(?:religio(?:n|us)|faith|denomination)\b`,
    String.raw`\b(?:member|parishioner|deacon|elder)\s+(?:of|at)\s+[^.;]*\b(?:church|parish|synagogue|temple|mosque|congregation)\b`,
  ].join('|'),
  'iu',
);

/** Whether a text speaks of a person's family, faith or birth. */
export function tellsPrivateLife(words: string): boolean {
  return PRIVATE_LIFE.test(words);
}

/** Whether a fact, in its values, its issuer or its quote, tells of the person's private life. */
export function factIsPrivate(fact: Pick<BPersonFact, 'values' | 'issuer' | 'quote'>): boolean {
  return [...fact.values, fact.issuer ?? '', fact.quote].some(tellsPrivateLife);
}
