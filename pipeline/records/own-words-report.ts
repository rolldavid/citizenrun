// The own-words run report `report-own-words.json` (PIPE-own-words Outputs): the run's counts and
// the people it found no words for. A stage-output file only: never a bundle file and never logged.
import type { BPersonQuoteSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { PeopleFacts } from './own-words-people.ts';
import type { OwnWordsPerson } from './own-words-sources.ts';
import { scopeOfficeKeys } from './own-words-sources.ts';

type BodyEntry = RecordsBodyEntry;
type QuoteRow = z.infer<typeof BPersonQuoteSchema>;

const Count = z.int().min(0);

/** The office tiers of PIPE-ai-label 5.2's TIER_RANK, top down. */
export const OWN_WORDS_TIERS = ['congress', 'statewide', 'state', 'county', 'local'] as const;
export type OwnWordsTier = (typeof OWN_WORDS_TIERS)[number];

const TierCount = z.strictObject({ people: Count, without_words: Count });

export const OwnWordsReportSchema = z.strictObject({
  scope: z.string().min(1),
  people: Count,
  // `none`: a person of the scope with no current seat (a reviewed entry known by a filing).
  tiers: z.strictObject({
    congress: TierCount,
    statewide: TierCount,
    state: TierCount,
    county: TierCount,
    local: TierCount,
    none: TierCount,
  }),
  sources: z.strictObject({
    official_site: Count,
    official_statement: Count,
    campaign_site: Count,
    filed_questionnaire: Count,
    reviewed: Count,
    out_of_scope: Count,
  }),
  pages: z.strictObject({
    fetched: Count,
    not_modified: Count,
    gone: Count,
    refused: Count,
    deferred: Count,
  }),
  quotes: z.strictObject({
    grounded: Count,
    current: Count,
    not_an_issue: Count,
    not_on_page: Count,
    too_short: Count,
    too_long: Count,
    undated: Count,
  }),
  without_words: z.array(
    z.strictObject({
      person_key: z.string().min(1),
      name: z.string().nullable(),
      office_key: z.string().nullable(),
      official_site: z.boolean(),
      reviewed: z.boolean(),
    }),
  ),
});

export type OwnWordsReport = {
  scope: string;
  people: number; // the scope's people
  tiers: Record<OwnWordsTier | 'none', { people: number; without_words: number }>;
  // URLs by kind known after the run; reviewed = campaign_site + filed_questionnaire; out_of_scope = reviewed entries skipped
  sources: {
    official_site: number;
    official_statement: number;
    campaign_site: number;
    filed_questionnaire: number;
    reviewed: number;
    out_of_scope: number;
  };
  pages: { fetched: number; not_modified: number; gone: number; refused: number; deferred: number };
  quotes: {
    grounded: number;
    current: number;
    not_an_issue: number;
    not_on_page: number;
    too_short: number;
    too_long: number;
    undated: number;
  };
  without_words: {
    person_key: string;
    name: string | null;
    office_key: string | null;
    official_site: boolean;
    reviewed: boolean;
  }[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The report of one run, with its keys in the contract's order. `without_words` holds each person
 * of the scope with no current quote after the run, in person-key byte order; `office_key` is the
 * person's seat in the scope (null for a `filing:` key).
 */
export function ownWordsReport(i: {
  scope: string;
  people: readonly OwnWordsPerson[];
  facts: PeopleFacts;
  bodies: readonly BodyEntry[];
  quotes: readonly QuoteRow[];
  counts: Omit<OwnWordsReport, 'scope' | 'people' | 'tiers' | 'sources' | 'without_words'>;
  statementPages: number;
  outOfScope: number;
  /** The person's office tier; null for a person with no current seat. */
  tierOf: (personKey: string) => OwnWordsTier | null;
}): OwnWordsReport {
  const count = (kind: string) =>
    i.people.reduce(
      (sum, person) => sum + person.sources.filter((source) => source.sourceKind === kind).length,
      0,
    );
  const campaign = count('campaign_site');
  const questionnaire = count('filed_questionnaire');
  const withWords = new Set(
    i.quotes.filter((row) => row.replaced_by_key === null).map((row) => row.person_key),
  );
  const offices = scopeOfficeKeys(i.scope, i.facts, i.bodies);
  const withoutWords = i.people
    .filter((person) => !withWords.has(person.personKey))
    .sort((a, b) => byteOrder(a.personKey, b.personKey))
    .map((person) => ({
      person_key: person.personKey,
      name: i.facts.nameOf(person.personKey),
      office_key: person.personKey.startsWith('filing:')
        ? null
        : (offices.get(person.personKey) ?? null),
      official_site: person.sources.some((source) => source.sourceKind === 'official_site'),
      reviewed: person.sources.some((source) => source.reviewed),
    }));
  const tiers = Object.fromEntries(
    [...OWN_WORDS_TIERS, 'none' as const].map((tier) => [tier, { people: 0, without_words: 0 }]),
  ) as OwnWordsReport['tiers'];
  for (const person of i.people) {
    const counts = tiers[i.tierOf(person.personKey) ?? 'none'];
    counts.people += 1;
    if (!withWords.has(person.personKey)) counts.without_words += 1;
  }
  return {
    scope: i.scope,
    people: i.people.length,
    tiers,
    sources: {
      official_site: count('official_site'),
      official_statement: i.statementPages,
      campaign_site: campaign,
      filed_questionnaire: questionnaire,
      reviewed: campaign + questionnaire,
      out_of_scope: i.outOfScope,
    },
    pages: {
      fetched: i.counts.pages.fetched,
      not_modified: i.counts.pages.not_modified,
      gone: i.counts.pages.gone,
      refused: i.counts.pages.refused,
      deferred: i.counts.pages.deferred,
    },
    quotes: {
      grounded: i.counts.quotes.grounded,
      current: i.counts.quotes.current,
      not_an_issue: i.counts.quotes.not_an_issue,
      not_on_page: i.counts.quotes.not_on_page,
      too_short: i.counts.quotes.too_short,
      too_long: i.counts.quotes.too_long,
      undated: i.counts.quotes.undated,
    },
    without_words: withoutWords,
  };
}

/** UTF-8 JSON with two-space indentation and a final newline, validated first: the same report gives the same bytes. */
export function serializeOwnWordsReport(report: OwnWordsReport): Uint8Array {
  return Buffer.from(`${JSON.stringify(OwnWordsReportSchema.parse(report), null, 2)}\n`, 'utf8');
}
