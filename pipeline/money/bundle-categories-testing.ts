// Test harness of the money bundle's donor categories: synthetic breakdown rows for the fixture
// persons and committees of `__fixtures__/bundle/` (person `bioguide:Z000001`, campaign committee
// C99999201, committee subject `fec:C99999101`), the scheme from the repository's data files, and
// synthetic partials whose contributor bounds a test chooses. No row names an individual. Test code
// only; no command imports it.
import type {
  BDonorCategory,
  BMoneyCategoryBreakdown,
  CategorySplit,
} from '@citizenrun/shared/kinds';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import type { StageMeta } from '../lib/runner.ts';
import { writeStageOutput } from './bundle-testing.ts';
import { CATEGORIES_STAGE, donorCategoryRows } from './categories/build.ts';
import { writePartials } from './categories/partials.ts';
import type { PartialLine } from './categories/partials.ts';

export const FIXTURE_PERSON = 'bioguide:Z000001';
export const FIXTURE_CYCLE = 2026;
/** The fixture person's campaign committee in 2026 (zz-pass-money_person_cycles). */
export const FIXTURE_CAMPAIGN = 'C99999201';
/** A committee subject of the fixture's donor_entities. */
export const FIXTURE_ENTITY = 'fec:C99999101';
export const FIXTURE_ENTITY_COMMITTEE = 'C99999101';
const CHECKED_AT = '2026-12-04T09:00:00.000Z';
const FILE_NUMBER = 1001;

/** The repository's published scheme as donor_categories rows, in sort order. */
export async function schemeRows(): Promise<BDonorCategory[]> {
  return donorCategoryRows(await loadCategoryFiles(), await loadSources()).rows;
}

/** The fixture person's individuals breakdown as the five rule publishes the cells of `partials`. */
export function personIndividuals(
  schemeVersion: string,
  over: Partial<BMoneyCategoryBreakdown> = {},
): BMoneyCategoryBreakdown {
  return {
    source_key: `cat|federal|${String(FIXTURE_CYCLE)}|person|${FIXTURE_PERSON}|individuals`,
    scope: 'federal',
    cycle: FIXTURE_CYCLE,
    subject_kind: 'person',
    person_key: FIXTURE_PERSON,
    entity_key: null,
    givers: 'individuals',
    withheld: null,
    base_cents: 125_000,
    lines: [{ code: 'naics-11', cents: 90_000 }],
    smaller_cents: 35_000,
    smaller_includes_not_classified: true,
    not_classified_cents: null,
    agreement: 'no_second_source',
    second_source_cents: null,
    scheme_version: schemeVersion,
    source_url: `https://www.fec.gov/data/candidate/H6ZZ01001/?cycle=${String(FIXTURE_CYCLE)}`,
    checked_at: CHECKED_AT,
    ...over,
  };
}

/** The fixture person's committees breakdown: one interest group, no five rule. */
export function personCommittees(schemeVersion: string): BMoneyCategoryBreakdown {
  return {
    ...personIndividuals(schemeVersion),
    source_key: `cat|federal|${String(FIXTURE_CYCLE)}|person|${FIXTURE_PERSON}|committees`,
    givers: 'committees',
    base_cents: 50_000,
    lines: [{ code: 'ig-labor', cents: 50_000 }],
    smaller_cents: null,
    smaller_includes_not_classified: false,
    not_classified_cents: 0,
  };
}

/** The fixture committee's own individuals breakdown, from the same cells. */
export function committeeIndividuals(schemeVersion: string): BMoneyCategoryBreakdown {
  return {
    ...personIndividuals(schemeVersion),
    source_key: `cat|federal|${String(FIXTURE_CYCLE)}|committee|${FIXTURE_ENTITY}|individuals`,
    subject_kind: 'committee',
    person_key: null,
    entity_key: FIXTURE_ENTITY,
    source_url: `https://www.fec.gov/data/committee/${FIXTURE_ENTITY_COMMITTEE}/?cycle=${String(FIXTURE_CYCLE)}`,
  };
}

/** The federal scope's split the fixture output carries. */
export const FIXTURE_SPLIT: CategorySplit = [
  {
    cycle: FIXTURE_CYCLE,
    givers: 'individuals',
    rule_bp: 9600,
    model_bp: 0,
    review_bp: 0,
    filed_code_bp: 0,
    not_classified_bp: 400,
  },
];

export type FixtureBounds = {
  readonly subject: number;
  readonly agriculture: number;
  readonly construction: number;
  readonly notClassified: number;
};

/** Bounds under which `personIndividuals` is what the five rule publishes. */
export const PUBLISHED_BOUNDS: FixtureBounds = {
  subject: 5,
  agriculture: 5,
  construction: 5,
  notClassified: 2,
};

/**
 * One electronic filing's partials: agriculture 900.00, construction 300.00 and 50.00 not
 * classified, each with the bound given.
 */
export function partialLines(bounds: FixtureBounds): PartialLine[] {
  const source = `efile:${String(FILE_NUMBER)}`;
  const cell = (code: string | null, cents: number, bound: number): PartialLine => ({
    kind: 'cell',
    source,
    file_num: FILE_NUMBER,
    code,
    cents,
    rule_cents: code === null ? 0 : cents,
    model_cents: 0,
    bound,
  });
  return [
    {
      kind: 'filing',
      source,
      file_num: FILE_NUMBER,
      bound: bounds.subject,
      amends: null,
      coverage_from: null,
      coverage_through: null,
    },
    cell('naics-11', 90_000, bounds.agriculture),
    cell('naics-23', 30_000, bounds.construction),
    cell(null, 5_000, bounds.notClassified),
  ];
}

/** The agreement queue the fixture output carries, copied to the bundle's reports. */
export const FIXTURE_AGREEMENT_QUEUE = { version: 1, conflicts: [] };

/**
 * Writes the `s07-money-categories` output (the scheme, `breakdowns`, the split and one report)
 * and the partials of the fixture's campaign committee and committee subject.
 */
export async function writeCategoryInputs(
  bucket: DataBucket,
  opts: {
    readonly breakdowns?: (schemeVersion: string) => readonly BMoneyCategoryBreakdown[];
    readonly bounds?: FixtureBounds;
    readonly runId?: string;
  } = {},
): Promise<{ meta: StageMeta; scheme: BDonorCategory[] }> {
  const scheme = await schemeRows();
  const version = scheme[0]?.scheme_version ?? '';
  const breakdowns = (opts.breakdowns ?? defaultBreakdowns)(version);
  const meta = await writeStageOutput(
    bucket,
    CATEGORIES_STAGE,
    {
      donor_categories: scheme,
      money_category_breakdowns: breakdowns,
      'category_split.json': FIXTURE_SPLIT,
      'queue-category-agreement.json': FIXTURE_AGREEMENT_QUEUE as unknown as unknown[],
    },
    opts.runId === undefined ? {} : { runId: opts.runId },
  );
  const lines = partialLines(opts.bounds ?? PUBLISHED_BOUNDS);
  await writePartials(bucket, FIXTURE_CYCLE, FIXTURE_CAMPAIGN, lines);
  await writePartials(bucket, FIXTURE_CYCLE, FIXTURE_ENTITY_COMMITTEE, lines);
  return { meta, scheme };
}

function defaultBreakdowns(schemeVersion: string): BMoneyCategoryBreakdown[] {
  return [
    personIndividuals(schemeVersion),
    personCommittees(schemeVersion),
    committeeIndividuals(schemeVersion),
  ];
}
