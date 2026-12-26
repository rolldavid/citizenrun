// PIPE-money-categories: `money-categories --build` (D-946, D-944), stage `s07-money-categories`,
// scope US. The partials of every federal recipient committee and `money-build`'s outputs become
// the federal `money_category_breakdowns` rows (each person cycle's individuals and committees,
// and each federal committee's own individuals), the published scheme as `donor_categories`, the
// federal scope's `category_split` and the run reports. A person's window is `money-build`'s, never
// recomputed here; individuals and `direct` rows are never added together (F4): two breakdowns,
// two rows. Rows are sums of like rows by a category of the giver, under the five rule (F3,
// L-money-category-shares); the lines follow the scheme's sort, never cents (F5, INV-73).
import { createHash } from 'node:crypto';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { looksPersonal } from '@citizenrun/shared';
import { agreementOf, publishBreakdown, shareBp } from '@citizenrun/shared/funding';
import type { CategoryCell, CategoryCells, PublishedBreakdown } from '@citizenrun/shared/funding';
import {
  BDonorCategorySchema,
  BDonorEntitySchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  CategorySplitSchema,
  categoryBreakdownKey,
} from '@citizenrun/shared/kinds';
import type {
  BDonorCategory,
  BMoneyCategoryBreakdown,
  CategoryGivers,
  CategorySplit,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { readStageMeta, runStage, stageFileObjectName } from '../../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../../lib/runner.ts';
import { FUNDING_STAGE, MissingInput, requiredFile, requiredMeta } from '../build-inputs.ts';
import type { BDonorEntity, BMoneyPersonCycle, BMoneyReceipt } from '../types.ts';
import { readCategoryCache } from './cache.ts';
import {
  committeeCells,
  emptyCommitteeMethodCents,
  isCampaignDirect,
  reviewedDecisions,
} from './committees.ts';
import { federalCells } from './federal.ts';
import type { FederalCells } from './federal.ts';
import type { GiftFigures } from './gift-figures.ts';
import { readCategoryCursor } from './partials.ts';
import type { CategoryCursor } from './partials.ts';
import { readCategoryQueue } from './queue.ts';
import {
  AgreementQueueSchema,
  CATEGORY_REPORT_FILES,
  GiftFiguresFileSchema,
  ModelReportSchema,
  SplitReportSchema,
  UnknownReportSchema,
  agreementConflict,
  modelReport,
  readBulkGiftFigures,
  readBulkReport,
  splitEntry,
  unknownReport,
} from './reports.ts';
import type { AgreementConflict, BulkReport, SplitEntry } from './reports.ts';
import { schemeIndex } from './state.ts';
import type { SchemeIndex } from './state.ts';

export const CATEGORIES_STAGE = 's07-money-categories' as const;
const SCOPE_CODE = 'US';
const FEDERAL = 'federal';

/** The data files of the stage output; their contents decide `changed`. */
export const CATEGORY_OUTPUT = {
  categories: 'donor_categories',
  breakdowns: 'money_category_breakdowns',
  split: 'category_split.json',
  giftFigures: 'gift_figures.json',
} as const;

/** The checks whose failure keeps the last good output (08 PIPE-runner). */
export const CATEGORY_BLOCKING_CHECKS = [
  'scheme_mismatch',
  'person_key_unresolved',
  'row_schema',
  'personal_data',
] as const;

/** Person rows whose key does not resolve may be at most this share of the person rows (1%). */
export const PERSON_KEY_UNRESOLVED_MAX_BP = 100;
/** How many keys or codes a check's detail names at most. */
const DETAIL_KEYS = 20;
const CAMPAIGN_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A']);

/** The FEC's page of a candidate in a cycle: the receipt of a person's breakdown. */
export function candidatePageUrl(candidateId: string, cycle: number): string {
  return `https://www.fec.gov/data/candidate/${candidateId}/?cycle=${String(cycle)}`;
}

/** The FEC's page of a committee in a cycle. */
export function committeePageUrl(committeeId: string, cycle: number): string {
  return `https://www.fec.gov/data/committee/${committeeId}/?cycle=${String(cycle)}`;
}

// ---------------------------------------------------------------------------------------------
// The scheme

/**
 * The scheme as `donor_categories` rows, in sort order. A category's `basis_url` is its basis
 * `url`, else its source's `url` when that names one document; a category with neither is listed
 * in `missingUrl` and written nowhere.
 */
export function donorCategoryRows(
  files: Pick<CategoryFiles, 'scheme'>,
  sources: readonly SourceEntry[],
): { rows: BDonorCategory[]; missingUrl: string[] } {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const rows: BDonorCategory[] = [];
  const missingUrl: string[] = [];
  for (const category of [...files.scheme.categories].sort((a, b) => a.sort - b.sort)) {
    const sourceUrl = byId.get(category.basis.source)?.url;
    const url =
      category.basis.url ??
      (sourceUrl !== undefined && !sourceUrl.includes('<') ? sourceUrl : undefined);
    if (url === undefined) {
      missingUrl.push(category.code);
      continue;
    }
    rows.push({
      code: category.code,
      kind: category.kind,
      name: category.name,
      sort: category.sort,
      basis_source: category.basis.source,
      basis_code: category.basis.code,
      basis_url: url,
      scheme_version: files.scheme.scheme_version,
    });
  }
  return { rows, missingUrl };
}

// ---------------------------------------------------------------------------------------------
// Cells and rows

/**
 * The individuals' cells of several committees summed: per category the sum of their cents and
 * the largest of their bounds, the subject's bound the largest committee's (the contributors of a
 * union are at least those of any one part). Null when no committee has cells.
 */
export function sumCommitteeCells(list: readonly CategoryCells[]): CategoryCells | null {
  if (list.length === 0) return null;
  const byCode = new Map<string, { sort: number; cents: number; bound: number }>();
  const notClassified = { cents: 0, bound: 0 };
  let subjectBound = 0;
  for (const cells of list) {
    subjectBound = Math.max(subjectBound, cells.subjectBound);
    notClassified.cents += cells.notClassified.cents;
    notClassified.bound = Math.max(notClassified.bound, cells.notClassified.bound);
    for (const cell of cells.cells) {
      const found = byCode.get(cell.code);
      if (found === undefined) {
        byCode.set(cell.code, { sort: cell.sort, cents: cell.cents, bound: cell.bound });
      } else {
        found.cents += cell.cents;
        found.bound = Math.max(found.bound, cell.bound);
      }
    }
  }
  const cells: CategoryCell[] = [...byCode.entries()]
    .map(([code, cell]) => ({ code, ...cell }))
    .sort((a, b) => a.sort - b.sort);
  return {
    subjectBound,
    cells,
    notClassified,
    baseCents: cells.reduce((sum, cell) => sum + cell.cents, notClassified.cents),
  };
}

/** The campaign committees of a person cycle: its `campaign` links with designation P or A. */
export function campaignCommittees(personCycle: BMoneyPersonCycle): string[] {
  const out = new Set<string>();
  for (const link of personCycle.linked_committees) {
    if (
      'committee_id' in link &&
      link.link_kind === 'campaign' &&
      CAMPAIGN_DESIGNATIONS.has(link.designation)
    ) {
      out.add(link.committee_id);
    }
  }
  return [...out].sort();
}

type RowHead = {
  readonly scope: string;
  readonly cycle: number;
  readonly subjectKind: 'person' | 'committee';
  readonly subjectKey: string;
  readonly givers: CategoryGivers;
};

type RowTail = {
  /** The campaign's own summary figure, or null when there is none. */
  readonly secondSourceCents: number | null;
  readonly schemeVersion: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

/** One `money_category_breakdowns` row of a published (or withheld) breakdown. */
export function breakdownRow(
  head: RowHead,
  published: PublishedBreakdown,
  tail: RowTail,
): BMoneyCategoryBreakdown {
  const agreement = agreementOf(published.baseCents, tail.secondSourceCents);
  return {
    source_key: categoryBreakdownKey(
      head.scope,
      head.cycle,
      head.subjectKind,
      head.subjectKey,
      head.givers,
    ),
    scope: head.scope,
    cycle: head.cycle,
    subject_kind: head.subjectKind,
    person_key: head.subjectKind === 'person' ? head.subjectKey : null,
    entity_key: head.subjectKind === 'committee' ? head.subjectKey : null,
    givers: head.givers,
    withheld: published.withheld,
    base_cents: published.baseCents,
    lines: published.lines.map((line) => ({ code: line.code, cents: line.cents })),
    smaller_cents: published.smallerCents,
    smaller_includes_not_classified: published.smallerIncludesNotClassified,
    not_classified_cents: published.notClassifiedCents,
    agreement,
    second_source_cents: agreement === 'no_second_source' ? null : tail.secondSourceCents,
    scheme_version: tail.schemeVersion,
    source_url: tail.sourceUrl,
    checked_at: tail.checkedAt,
  };
}

/** One cycle's partials, merged, and when its newest pass read them. */
export type CycleCells = {
  readonly cycle: number;
  readonly cells: Pick<FederalCells, 'committees' | 'methodCents' | 'counts'>;
  readonly checkedAt: string;
};

export type AssembleInput = {
  readonly files: CategoryFiles;
  /** The federal scope's loaded cycles, each with its cells. */
  readonly cycles: readonly CycleCells[];
  /** `money-build`'s federal person cycles. */
  readonly personCycles: readonly BMoneyPersonCycle[];
  /** `money-build`'s federal `direct` rows received by campaign committees. */
  readonly receipts: readonly BMoneyReceipt[];
  /** `money-build`'s FEC committees (the givers' filed codes, and the committee subjects). */
  readonly entities: readonly BDonorEntity[];
};

export type AssembleCounts = {
  person_individuals: number;
  person_committees: number;
  committee_individuals: number;
  withheld_few_contributors: number;
  committees_below_zero: number;
  conflicts: number;
  agrees: number;
  no_second_source: number;
  unknown_code_lines: number;
};

export type AssembleOutput = {
  readonly breakdowns: BMoneyCategoryBreakdown[];
  readonly split: CategorySplit;
  readonly splitEntries: SplitEntry[];
  readonly conflicts: AgreementConflict[];
  /** Person rows whose key is not a person of `money-build`'s person cycles of that cycle. */
  readonly unresolved: string[];
  readonly counts: AssembleCounts;
};

function byKey(a: { source_key: string }, b: { source_key: string }): number {
  return a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0;
}

function individualsKinds(cells: CycleCells['cells'], scheme: SchemeIndex) {
  const kinds = { industry: 0, interest_group: 0, status: 0, not_classified: 0 };
  for (const committee of cells.committees.values()) {
    kinds.not_classified += committee.notClassified.cents;
    for (const cell of committee.cells) {
      const kind = scheme.get(cell.code)?.kind;
      if (kind === undefined) kinds.not_classified += cell.cents;
      else kinds[kind] += cell.cents;
    }
  }
  return kinds;
}

/**
 * Every federal breakdown row, the scope's split and the conflicts (PIPE-money-categories steps 1
 * to 3). Pure.
 */
export function assembleBreakdowns(input: AssembleInput): AssembleOutput {
  const { files } = input;
  const scheme = schemeIndex(files);
  const schemeVersion = files.scheme.scheme_version;
  const decisions = reviewedDecisions(files);
  const entities = new Map(input.entities.map((entity) => [entity.source_key, entity]));
  const byCycle = new Map(input.cycles.map((entry) => [entry.cycle, entry]));
  const directByRecipient = new Map<string, BMoneyReceipt[]>();
  const directByCycle = new Map<number, BMoneyReceipt[]>();
  for (const row of input.receipts) {
    if (!isCampaignDirect(row) || row.recipient_committee_id === null) continue;
    const key = `${String(row.cycle)}|${row.recipient_committee_id}`;
    let forRecipient = directByRecipient.get(key);
    if (forRecipient === undefined) {
      forRecipient = [];
      directByRecipient.set(key, forRecipient);
    }
    forRecipient.push(row);
    let forCycle = directByCycle.get(row.cycle);
    if (forCycle === undefined) {
      forCycle = [];
      directByCycle.set(row.cycle, forCycle);
    }
    forCycle.push(row);
  }
  const counts: AssembleCounts = {
    person_individuals: 0,
    person_committees: 0,
    committee_individuals: 0,
    withheld_few_contributors: 0,
    committees_below_zero: 0,
    conflicts: 0,
    agrees: 0,
    no_second_source: 0,
    unknown_code_lines: input.cycles.reduce(
      (sum, entry) => sum + entry.cells.counts.unknownCodeLines,
      0,
    ),
  };
  const breakdowns: BMoneyCategoryBreakdown[] = [];
  const conflicts: AgreementConflict[] = [];
  const persons = new Set<string>();
  const tally = (row: BMoneyCategoryBreakdown): void => {
    breakdowns.push(row);
    if (row.withheld === 'few_contributors') counts.withheld_few_contributors += 1;
    if (row.agreement === 'conflict') counts.conflicts += 1;
    else if (row.agreement === 'agrees') counts.agrees += 1;
    else counts.no_second_source += 1;
  };

  // Step 1: persons.
  for (const personCycle of input.personCycles) {
    if (personCycle.scope !== FEDERAL) continue;
    const cycle = byCycle.get(personCycle.cycle);
    if (cycle === undefined) continue;
    persons.add(`${personCycle.person_key}|${String(personCycle.cycle)}`);
    const committeeIds = campaignCommittees(personCycle);
    const [candidateId] = personCycle.candidate_ids;
    const [firstCommittee] = committeeIds;
    if (firstCommittee === undefined) continue;
    const sourceUrl =
      candidateId === undefined
        ? committeePageUrl(firstCommittee, personCycle.cycle)
        : candidatePageUrl(candidateId, personCycle.cycle);
    const head = {
      scope: FEDERAL,
      cycle: personCycle.cycle,
      subjectKind: 'person' as const,
      subjectKey: personCycle.person_key,
    };
    const individuals = sumCommitteeCells(
      committeeIds
        .map((id) => cycle.cells.committees.get(id))
        .filter((cells) => cells !== undefined),
    );
    if (individuals !== null) {
      const row = breakdownRow({ ...head, givers: 'individuals' }, publishBreakdown(individuals), {
        secondSourceCents: personCycle.individual_itemised_cents,
        schemeVersion,
        sourceUrl,
        checkedAt: cycle.checkedAt,
      });
      tally(row);
      counts.person_individuals += 1;
      if (
        row.agreement === 'conflict' &&
        row.base_cents !== null &&
        row.second_source_cents !== null
      ) {
        conflicts.push(
          agreementConflict({
            sourceKey: row.source_key,
            personKey: personCycle.person_key,
            cycle: personCycle.cycle,
            baseCents: row.base_cents,
            secondSourceCents: row.second_source_cents,
          }),
        );
      }
    }
    // Step 2: the person's committees breakdown, from its `direct` rows.
    const direct = committeeIds.flatMap(
      (id) => directByRecipient.get(`${String(personCycle.cycle)}|${id}`) ?? [],
    );
    const committees = committeeCells(direct, entities, decisions, scheme);
    if (committees.cells === 'negative') {
      counts.committees_below_zero += 1;
    } else if (committees.cells !== null) {
      tally(
        breakdownRow({ ...head, givers: 'committees' }, publishBreakdown(committees.cells), {
          secondSourceCents: null,
          schemeVersion,
          sourceUrl,
          checkedAt: committees.newestCheckedAt ?? personCycle.checked_at,
        }),
      );
      counts.person_committees += 1;
    }
  }

  // Step 2: committee subjects, their own individuals breakdown from their partials.
  for (const entity of input.entities) {
    if (entity.entity_type !== 'fec_committee' || entity.fec_committee_id === null) continue;
    for (const cycle of input.cycles) {
      const cells = cycle.cells.committees.get(entity.fec_committee_id);
      if (cells === undefined) continue;
      tally(
        breakdownRow(
          {
            scope: FEDERAL,
            cycle: cycle.cycle,
            subjectKind: 'committee',
            subjectKey: entity.source_key,
            givers: 'individuals',
          },
          publishBreakdown(cells),
          {
            secondSourceCents: null,
            schemeVersion,
            sourceUrl: committeePageUrl(entity.fec_committee_id, cycle.cycle),
            checkedAt: cycle.checkedAt,
          },
        ),
      );
      counts.committee_individuals += 1;
    }
  }

  // Step 3: the scope's split, per cycle and giver kind.
  const split: CategorySplit = [];
  const splitEntries: SplitEntry[] = [];
  for (const cycle of [...input.cycles].sort((a, b) => a.cycle - b.cycle)) {
    const ind = cycle.cells.methodCents;
    const indBase = Math.max(0, ind.rule) + Math.max(0, ind.model) + Math.max(0, ind.none);
    if (indBase > 0) {
      const entry = splitEntry({
        scope: FEDERAL,
        cycle: cycle.cycle,
        givers: 'individuals',
        methods: {
          rule: ind.rule,
          model: ind.model,
          review: 0,
          filed_code: 0,
          not_classified: ind.none,
        },
        kinds: individualsKinds(cycle.cells, scheme),
      });
      splitEntries.push(entry);
      split.push(splitOf(entry));
    }
    const scopeCommittees = committeeCells(
      directByCycle.get(cycle.cycle) ?? [],
      entities,
      decisions,
      scheme,
    );
    const com = { ...emptyCommitteeMethodCents(), ...scopeCommittees.methodCents };
    const comBase = Math.max(0, com.filed_code) + Math.max(0, com.review) + Math.max(0, com.none);
    if (comBase > 0) {
      const kinds = scopeCommittees.kindCents;
      const entry = splitEntry({
        scope: FEDERAL,
        cycle: cycle.cycle,
        givers: 'committees',
        methods: {
          rule: 0,
          model: 0,
          review: com.review,
          filed_code: com.filed_code,
          not_classified: com.none,
        },
        kinds: {
          industry: kinds.industry,
          interest_group: kinds.interest_group,
          status: kinds.status,
          not_classified: kinds.none,
        },
      });
      splitEntries.push(entry);
      split.push(splitOf(entry));
    }
  }

  const unresolved = breakdowns
    .filter(
      (row) =>
        row.subject_kind === 'person' &&
        !persons.has(`${row.person_key ?? ''}|${String(row.cycle)}`),
    )
    .map((row) => row.source_key);
  breakdowns.sort(byKey);
  conflicts.sort(byKey);
  return { breakdowns, split, splitEntries, conflicts, unresolved, counts };
}

function splitOf(entry: SplitEntry): CategorySplit[number] {
  const bp = (cents: number): number => shareBp(cents, entry.base_cents);
  return {
    cycle: entry.cycle,
    givers: entry.givers,
    rule_bp: bp(entry.methods_cents.rule),
    model_bp: bp(entry.methods_cents.model),
    review_bp: bp(entry.methods_cents.review),
    filed_code_bp: bp(entry.methods_cents.filed_code),
    not_classified_bp: bp(entry.methods_cents.not_classified),
  };
}

// ---------------------------------------------------------------------------------------------
// The checks

type Check = StageResult['checks'][number];
const passed = (name: string, detail = ''): Check => ({ name, passed: true, detail });
const failed = (name: string, detail: string): Check => ({ name, passed: false, detail });

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(stringsOf);
  return [];
}

type RowFile = {
  readonly file: string;
  readonly rows: readonly Record<string, unknown>[];
  readonly schema: z.ZodType;
  readonly key: (row: Record<string, unknown>) => string;
};

/** The checks of the build: the scheme, the person keys, every row's schema and personal data. */
export function buildChecks(input: {
  readonly files: CategoryFiles;
  readonly missingUrl: readonly string[];
  readonly output: AssembleOutput;
  readonly categories: readonly BDonorCategory[];
}): Check[] {
  const checks: Check[] = [];
  const { files, output } = input;
  const version = files.scheme.scheme_version;
  const otherVersion = output.breakdowns.filter((row) => row.scheme_version !== version);
  checks.push(
    files.rules.scheme_version === version && otherVersion.length === 0
      ? passed('scheme_mismatch')
      : failed('scheme_mismatch', 'the rules, the scheme and the rows name different versions'),
  );
  const personRows = output.breakdowns.filter((row) => row.subject_kind === 'person').length;
  checks.push(
    output.unresolved.length * 10_000 > PERSON_KEY_UNRESOLVED_MAX_BP * Math.max(personRows, 1)
      ? failed('person_key_unresolved', output.unresolved.slice(0, DETAIL_KEYS).join(' '))
      : passed(
          'person_key_unresolved',
          `${String(output.unresolved.length)} of ${String(personRows)}`,
        ),
  );
  const files_: RowFile[] = [
    {
      file: CATEGORY_OUTPUT.categories,
      rows: input.categories,
      schema: BDonorCategorySchema,
      key: (row) => String(row['code']),
    },
    {
      file: CATEGORY_OUTPUT.breakdowns,
      rows: output.breakdowns,
      schema: BMoneyCategoryBreakdownSchema,
      key: (row) => String(row['source_key']),
    },
  ];
  const schemaFailures = [
    ...input.missingUrl.map((code) => `${CATEGORY_OUTPUT.categories}:${code}:no_url`),
    ...files_.flatMap(({ file, rows, schema, key }) =>
      rows.filter((row) => !schema.safeParse(row).success).map((row) => `${file}:${key(row)}`),
    ),
    ...(CategorySplitSchema.safeParse(output.split).success ? [] : [CATEGORY_OUTPUT.split]),
  ];
  checks.push(
    schemaFailures.length === 0
      ? passed('row_schema')
      : failed('row_schema', schemaFailures.slice(0, DETAIL_KEYS).join(' ')),
  );
  const personal = files_.flatMap(({ file, rows, key }) =>
    rows
      .filter((row) => Object.values(row).some((value) => stringsOf(value).some(looksPersonal)))
      .map((row) => `${file}:${key(row)}`),
  );
  checks.push(
    personal.length === 0
      ? passed('personal_data')
      : failed('personal_data', personal.slice(0, DETAIL_KEYS).join(' ')),
  );
  checks.push(
    passed(
      'unknown_codes',
      `${String(output.counts.unknown_code_lines)} partial lines name a code the scheme lacks`,
    ),
  );
  checks.push(
    passed(
      'agreement',
      `${String(output.counts.agrees)} agree, ${String(output.counts.conflicts)} conflict`,
    ),
  );
  return checks;
}

// ---------------------------------------------------------------------------------------------
// The stage

export type CategoriesBuildDeps = {
  /** The four donor category files; the data folder's when absent. */
  readonly files?: CategoryFiles;
  /** The source register; `data/sources.yaml` when absent. */
  readonly sources?: readonly SourceEntry[];
};

/** When the newest pass of a cycle read its partials: the bulk stream's or the feed's, else now. */
export function cycleCheckedAt(cursor: CategoryCursor, cycle: number, now: Date): string {
  const times = [cursor.indiv[String(cycle)]?.streamed_at, cursor.rss.read_at].filter(
    (at): at is string => typeof at === 'string',
  );
  return times.length === 0 ? now.toISOString() : (times.sort().at(-1) ?? now.toISOString());
}

type FundingInputs = {
  readonly cycles: readonly number[];
  readonly personCycles: BMoneyPersonCycle[];
  readonly receipts: BMoneyReceipt[];
  readonly entities: BDonorEntity[];
};

/** `money-build`'s newest complete output, read for the federal scope; MissingInput when absent. */
export async function loadFundingInputs(ctx: RunContext): Promise<FundingInputs> {
  await requiredMeta(ctx, FUNDING_STAGE);
  const [scope] = await requiredFile(
    ctx,
    FUNDING_STAGE,
    'money_scopes',
    BMoneyScopeSchema,
    (row) => row.scope === FEDERAL,
  );
  if (scope === undefined) {
    throw new MissingInput(FUNDING_STAGE, 'money_scopes has no federal row');
  }
  const personCycles = await requiredFile(
    ctx,
    FUNDING_STAGE,
    'money_person_cycles',
    BMoneyPersonCycleSchema,
    (row) => row.scope === FEDERAL,
  );
  const receipts = await requiredFile(
    ctx,
    FUNDING_STAGE,
    'money_receipts',
    BMoneyReceiptSchema,
    isCampaignDirect,
  );
  const entities = await requiredFile(
    ctx,
    FUNDING_STAGE,
    'donor_entities',
    BDonorEntitySchema,
    (row) => row.entity_type === 'fec_committee',
  );
  return { cycles: [...scope.cycles].sort((a, b) => a - b), personCycles, receipts, entities };
}

async function readPreviousGiftFigures(ctx: RunContext): Promise<Record<string, GiftFigures>> {
  const meta = await readStageMeta(ctx.bucket, CATEGORIES_STAGE, SCOPE_CODE);
  if (meta?.files.some((file) => file.name === CATEGORY_OUTPUT.giftFigures) !== true) {
    return {};
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.stageOut(
      CATEGORIES_STAGE,
      SCOPE_CODE,
      stageFileObjectName(CATEGORY_OUTPUT.giftFigures),
    ),
  );
  if (bytes === null) {
    return {};
  }
  try {
    return GiftFiguresFileSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
  } catch {
    return {};
  }
}

async function assembleGiftFigures(
  ctx: RunContext,
  cycles: readonly number[],
): Promise<Record<string, GiftFigures>> {
  const previous = await readPreviousGiftFigures(ctx);
  const merged = new Map<string, GiftFigures>();
  for (const cycle of cycles) {
    const bulk = await readBulkGiftFigures(ctx.bucket, cycle);
    if (bulk !== null) {
      for (const [key, value] of Object.entries(bulk.figures)) {
        if (value.gift_donor_count !== null) {
          merged.set(key, value);
        }
      }
      continue;
    }
    const suffix = `|${FEDERAL}|${String(cycle)}`;
    for (const [key, value] of Object.entries(previous)) {
      if (key.endsWith(suffix) && value.gift_donor_count !== null) {
        merged.set(key, value);
      }
    }
  }
  return Object.fromEntries([...merged.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

async function writeJson<T>(
  out: Parameters<StageModule['run']>[2]['out'],
  name: string,
  value: T,
  schema: z.ZodType<T>,
): Promise<{ name: string; rows: number; sha256: string }> {
  if (out.writeJson === undefined) throw new Error('the stage writer writes no JSON file');
  return out.writeJson(name, value, schema);
}

async function build(
  ctx: RunContext,
  out: Parameters<StageModule['run']>[2]['out'],
  deps: CategoriesBuildDeps,
): Promise<StageResult> {
  const files = deps.files ?? (await loadCategoryFiles());
  const sources = deps.sources ?? (await loadSources());
  let funding: FundingInputs;
  try {
    funding = await loadFundingInputs(ctx);
  } catch (error) {
    if (error instanceof MissingInput) {
      // Nothing to build from: the last good output stays and the run counts as done (PIPE-runner
      // rule 4), and the freshness check reports the breakdowns' age.
      ctx.log.warn('categories.build_skipped', { reason: `input:${error.stage}` });
      return { skipped: true, files: [], checks: [], datasets: {} };
    }
    throw error;
  }
  const cursor = await readCategoryCursor(ctx.bucket);
  const cycles: CycleCells[] = [];
  for (const cycle of funding.cycles) {
    cycles.push({
      cycle,
      cells: await federalCells(ctx, cycle, { files }),
      checkedAt: cycleCheckedAt(cursor, cycle, ctx.now),
    });
  }
  const output = assembleBreakdowns({
    files,
    cycles,
    personCycles: funding.personCycles,
    receipts: funding.receipts,
    entities: funding.entities,
  });
  const categories = donorCategoryRows(files, sources);
  const checks = buildChecks({
    files,
    missingUrl: categories.missingUrl,
    output,
    categories: categories.rows,
  });
  ctx.log.info('categories.build', { ...output.counts, rows: output.breakdowns.length });
  if (checks.some((check) => !check.passed)) {
    return { files: [], checks, datasets: {} };
  }

  const bulkReports: BulkReport[] = [];
  for (const cycle of funding.cycles) {
    const report = await readBulkReport(ctx.bucket, cycle);
    if (report !== null) bulkReports.push(report);
  }
  const giftFigures = await assembleGiftFigures(ctx, funding.cycles);
  const written = [
    await out.writeRows(CATEGORY_OUTPUT.categories, categories.rows),
    await out.writeRows(CATEGORY_OUTPUT.breakdowns, output.breakdowns),
    await writeJson(out, CATEGORY_OUTPUT.split, output.split, CategorySplitSchema),
    await writeJson(out, CATEGORY_OUTPUT.giftFigures, giftFigures, GiftFiguresFileSchema),
    await writeJson(
      out,
      CATEGORY_REPORT_FILES.split,
      {
        version: 1 as const,
        scheme_version: files.scheme.scheme_version,
        entries: output.splitEntries,
      },
      SplitReportSchema,
    ),
    await writeJson(
      out,
      CATEGORY_REPORT_FILES.agreement,
      { version: 1 as const, conflicts: output.conflicts },
      AgreementQueueSchema,
    ),
    await writeJson(
      out,
      CATEGORY_REPORT_FILES.model,
      modelReport({
        schemeVersion: files.scheme.scheme_version,
        promptVersion: DONOR_PROMPT_VERSION,
        queue: await readCategoryQueue(ctx.bucket),
        cache: (await readCategoryCache(ctx.bucket)).values(),
      }),
      ModelReportSchema,
    ),
    await writeJson(
      out,
      CATEGORY_REPORT_FILES.unknown,
      unknownReport(bulkReports),
      UnknownReportSchema,
    ),
  ];
  return { files: written, checks, datasets: {} };
}

/** The stage module of `money-categories --build` (stage `s07-money-categories`, scope US). */
export function categoriesBuildStage(
  deps: CategoriesBuildDeps = {},
  onResult: (result: StageResult) => void = () => undefined,
): StageModule {
  return {
    id: CATEGORIES_STAGE,
    milestone: 14,
    blockingChecks: CATEGORY_BLOCKING_CHECKS,
    states: () => Promise.resolve([SCOPE_CODE]),
    async run(ctx, state, stageOpts) {
      if (state !== SCOPE_CODE) {
        throw new Error('money-categories --build runs for scope US only');
      }
      const result = await build(ctx, stageOpts.out, deps);
      onResult(result);
      return result;
    },
  };
}

/** The sha256 of each data file the output lists, by name. */
function dataHashes(files: readonly { name: string; sha256: string }[]): Map<string, string> {
  const names: ReadonlySet<string> = new Set(Object.values(CATEGORY_OUTPUT));
  return new Map(files.filter((file) => names.has(file.name)).map((f) => [f.name, f.sha256]));
}

/** One hash over the data files' hashes, in name order. */
function contentHash(files: ReadonlyMap<string, string>): string {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) hash.update(`${name}:${files.get(name) ?? ''}\n`);
  return hash.digest('hex');
}

export type CategoriesBuildOutcome = {
  readonly exitCode: 0 | 1;
  /** True when the data files differ from the last good output's. */
  readonly changed: boolean;
  readonly result: StageResult | null;
};

/**
 * `money-categories --build [--dry-run]` through the stage runner: parts, then final names, then
 * `_meta.json`; a thrown error or a failed blocking check keeps the last good output (exit 1), and
 * so does a home with no `money-build` output, which has nothing to build (exit 0, unchanged).
 * `changed` compares the data files' content with the last good output's.
 */
export async function runCategoriesBuild(
  ctx: RunContext,
  deps: CategoriesBuildDeps = {},
): Promise<CategoriesBuildOutcome> {
  const before = await readStageMeta(ctx.bucket, CATEGORIES_STAGE, SCOPE_CODE);
  let result: StageResult | null = null;
  const module = categoriesBuildStage(deps, (value) => {
    result = value;
  });
  const run = await runStage(module, ctx, [SCOPE_CODE], { dryRun: ctx.bucket.dryRun });
  if (run.exitCode !== 0) {
    return { exitCode: 1, changed: false, result };
  }
  const done = run.summaries.find((summary) => summary.status === 'done');
  if (done === undefined) {
    return { exitCode: 0, changed: false, result };
  }
  const now = dataHashes(done.files);
  const changed = before === null || contentHash(dataHashes(before.files)) !== contentHash(now);
  return { exitCode: 0, changed, result };
}
