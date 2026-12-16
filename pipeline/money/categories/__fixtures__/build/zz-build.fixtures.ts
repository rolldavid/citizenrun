// Synthetic fixtures of the category breakdowns (12b section 9): made-up committees (C999993nn),
// people (`bioguide:Z9999nn`) and amounts; no saved FEC reply. Individuals appear only as the
// marker texts of a queue or a review sample the build must never copy.
import type { CategoryCells } from '@citizenrun/shared/funding';
import {
  BDonorEntitySchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
} from '@citizenrun/shared/kinds';
import { gunzipSync } from 'node:zlib';
import { bucketKeys } from '../../../../lib/bucket.ts';
import type { DataBucket } from '../../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext, stageFileObjectName } from '../../../../lib/runner.ts';
import type { StageMeta } from '../../../../lib/runner.ts';
import { captureLogger } from '../../../../testing/capture-log.ts';
import { BUILD_ENV } from '../../../build-testing.ts';
import { writeStageOutput } from '../../../bundle-testing.ts';
import type {
  BDonorEntity,
  BMoneyPersonCycle,
  BMoneyReceipt,
  BMoneyScope,
} from '../../../types.ts';
import type { CycleCells } from '../../build.ts';
import { CATEGORY_QUEUE_KEY, categoryReviewKey } from '../../queue.ts';
import { encodeNdjsonGz } from '../../../../lib/ndjson.ts';
import { writePartials } from '../../partials.ts';
import type { PartialLine } from '../../partials.ts';

export const CHECKED = '2026-12-10T09:00:00.000Z';
export const CAMPAIGN_A = 'C99999301';
export const CAMPAIGN_B = 'C99999302';
export const PAC_PARTY = 'C99999311';
export const PAC_SSF = 'C99999312';
export const PAC_NONCONNECTED = 'C99999313';
export const PERSON = 'bioguide:Z999901';

/** Texts no output of the build may hold: an individual's name, employer and occupation. */
export const BUILD_MARKERS: readonly string[] = [
  'Fixture Person',
  'FIXTURE EMPLOYER',
  'FIXTURE OCCUPATION',
];

export function federalScope(cycles: readonly number[] = [2024, 2026]): BMoneyScope {
  return BMoneyScopeSchema.parse({
    source_key: 'federal',
    scope: 'federal',
    topic_lines_live: false,
    topics_matched_on: null,
    cycles,
    current_cycle: cycles.at(-1),
    through: '2026-09-30',
    periods: cycles.map((cycle) => ({
      cycle,
      summary_through: `${String(cycle)}-09-30`,
      spending_through: `${String(cycle)}-09-30`,
    })),
    window_rule: 'fec_period',
    rule_m: {
      direct_cents: 50_000_000,
      independent_cents: 100_000_000,
      earmarked_cents: 100_000_000,
      window: 'current_or_previous_cycle',
      kept_for: 'cycle_and_next',
      excluded: ['party', 'candidate', 'leadership_pac', 'platform'],
    },
    official_hosts: null,
    totals_as_filed: false,
    state_site_url: null,
    checked_at: CHECKED,
  });
}

export function personCycle(
  overrides: Partial<BMoneyPersonCycle> & { committees?: readonly string[] } = {},
): BMoneyPersonCycle {
  const { committees = [CAMPAIGN_A], ...rest } = overrides;
  const personKey = rest.person_key ?? PERSON;
  const cycle = rest.cycle ?? 2026;
  return BMoneyPersonCycleSchema.parse({
    source_key: `${personKey}|federal|${String(cycle)}`,
    person_key: personKey,
    scope: 'federal',
    cycle,
    office_key: 'us-house-zz-01',
    election_key: null,
    role: 'officeholder',
    seat_class: null,
    seat_up_in_cycle: null,
    next_election_year: null,
    window_first_cycle: 2024,
    window_from: null,
    window_to: null,
    linked_committees: committees.map((id) => ({
      committee_id: id,
      designation: 'P',
      link_kind: 'campaign',
    })),
    candidate_ids: ['H6ZZ01001'],
    candidate_ids_checked: true,
    campaign_report_filed: true,
    elections_in_cycle: 2,
    total_receipts_cents: null,
    committee_money_cents: null,
    type_breakdown: null,
    lobbyist_pac_cents: null,
    individual_itemised_cents: null,
    individual_unitemised_cents: null,
    form3l_lobbyist_count: null,
    form3l_lobbyist_cents: null,
    platform_totals: [],
    coverage: 'covered',
    through: '2026-09-30',
    checked_at: CHECKED,
    ...rest,
  });
}

export function committeeEntity(
  committeeId: string,
  overrides: Partial<BDonorEntity> = {},
): BDonorEntity {
  return BDonorEntitySchema.parse({
    source_key: `fec:${committeeId}`,
    entity_type: 'fec_committee',
    scope: 'federal',
    fec_committee_id: committeeId,
    name_as_filed: `Fixture Committee ${committeeId.slice(-3)}`,
    display_name: null,
    display_name_on: null,
    fec_committee_type: 'Q',
    fec_designation: 'U',
    fec_org_type: null,
    connected_org_name: null,
    connected_org_source: null,
    connected_org_relationship: null,
    is_lobbyist_registrant: false,
    is_conduit: false,
    conduit_basis: null,
    is_platform: false,
    platform_basis: null,
    is_major: false,
    major_channel: null,
    major_cycle: null,
    major_amount_cents: null,
    group_key: null,
    lda_registrant_ids: null,
    lda_registrant_name: null,
    lda_issue_codes: null,
    reviewed_on: null,
    field_meta: {},
    ...overrides,
  });
}

/** The giver committees of the fixtures: a party, a corporate SSF and a nonconnected PAC. */
export function giverEntities(): BDonorEntity[] {
  return [
    committeeEntity(CAMPAIGN_A, { fec_committee_type: 'H', fec_designation: 'P' }),
    committeeEntity(CAMPAIGN_B, { fec_committee_type: 'H', fec_designation: 'A' }),
    committeeEntity(PAC_PARTY, { fec_committee_type: 'X', fec_designation: 'U' }),
    committeeEntity(PAC_SSF, {
      name_as_filed: 'Fixture Widget Company Political Action Committee',
      fec_committee_type: 'Q',
      fec_designation: 'B',
      is_lobbyist_registrant: true,
      fec_org_type: 'C',
      connected_org_name: 'Fixture Widget Company',
      connected_org_source: 'bulk_cm',
      connected_org_relationship: 'connected_organization',
    }),
    committeeEntity(PAC_NONCONNECTED),
  ];
}

export function directRow(
  giver: string,
  recipient: string,
  cents: number,
  overrides: Partial<BMoneyReceipt> = {},
): BMoneyReceipt {
  const cycle = overrides.cycle ?? 2026;
  return BMoneyReceiptSchema.parse({
    source_key: `fec:${String(cycle)}:${recipient}:${giver}:direct`,
    scope: 'federal',
    cycle,
    channel: 'direct',
    election: null,
    election_year: null,
    position: null,
    entity_key: `fec:${giver}`,
    committee_id: giver,
    recipient_committee_id: recipient,
    candidate_id: null,
    state_filer_id: null,
    recipient_kind: 'campaign',
    via_committee_id: null,
    via_committee_name: null,
    jfc_own_cents: null,
    amount_net_cents: cents,
    gross_cents: Math.max(cents, 0),
    voids_cents: 0,
    refunds_cents: Math.max(-cents, 0),
    refund_source: cents < 0 ? 'recipient_22z' : null,
    voids_unloaded_cents: 0,
    count: 1,
    count_kind: 'contributions',
    small_group: false,
    built_from: 'bulk_pas2',
    earmark_text: false,
    notice_cents: null,
    notices_from: null,
    max_single_cents: null,
    matched_by_name: false,
    through: '2026-09-30',
    source_files: [1000011],
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${giver}/1000011/`,
    filer_status: 'complete',
    checked_at: CHECKED,
    ...overrides,
  });
}

/** A cells value: `[code, sort, cents, bound]` per category, then not classified and the subject's bound. */
export function cells(
  rows: readonly (readonly [string, number, number, number])[],
  notClassified: { cents: number; bound: number } = { cents: 0, bound: 0 },
  subjectBound = 5,
): CategoryCells {
  const list = rows.map(([code, sort, cents, bound]) => ({ code, sort, cents, bound }));
  return {
    subjectBound,
    cells: list,
    notClassified,
    baseCents: list.reduce((sum, cell) => sum + cell.cents, notClassified.cents),
  };
}

export function cycleCells(
  cycle: number,
  committees: Readonly<Record<string, CategoryCells>>,
  methodCents = { rule: 0, model: 0, none: 0 },
): CycleCells {
  return {
    cycle,
    cells: {
      committees: new Map(Object.entries(committees)),
      methodCents,
      counts: { committees: 0, unknownCodeLines: 0, flooredCells: 0, supersededByLog: 0 },
    },
    checkedAt: CHECKED,
  };
}

/** One bulk pass's partial lines of a committee: a filing per category set and the cycle bounds. */
export function bulkLines(
  fileNum: number,
  list: readonly (readonly [string | null, number, number, 'rule' | 'model' | null])[],
  subjectBound: number,
): PartialLine[] {
  const source = 'bulk:2026-12-14';
  return [
    { kind: 'subject', source, bound: subjectBound },
    ...list.map(([code, , bound]): PartialLine => ({ kind: 'cycle', source, code, bound })),
    {
      kind: 'filing',
      source,
      file_num: fileNum,
      bound: subjectBound,
      amends: null,
      coverage_from: null,
      coverage_through: null,
    },
    ...list.map(
      ([code, cents, bound, method]): PartialLine => ({
        kind: 'cell',
        source,
        file_num: fileNum,
        code,
        cents,
        rule_cents: method === 'rule' ? cents : 0,
        model_cents: method === 'model' ? cents : 0,
        bound,
      }),
    ),
  ];
}

/** `money-build`'s output for the fixtures, written as the runner would leave it. */
export async function writeFundingOutput(
  bucket: DataBucket,
  input: {
    readonly personCycles: readonly BMoneyPersonCycle[];
    readonly receipts: readonly BMoneyReceipt[];
    readonly entities: readonly BDonorEntity[];
    readonly cycles?: readonly number[];
  },
): Promise<StageMeta> {
  return writeStageOutput(bucket, 's07-funding', {
    money_scopes: [federalScope(input.cycles)],
    money_person_cycles: input.personCycles,
    money_receipts: input.receipts,
    donor_entities: input.entities,
  });
}

/** A private queue and review sample holding individuals' texts, which no output may copy. */
export async function writePrivateMarkers(bucket: DataBucket): Promise<void> {
  const text = `${BUILD_MARKERS[1] ?? ''} 7`;
  await bucket.putBytes(
    CATEGORY_QUEUE_KEY,
    encodeNdjsonGz([
      {
        hash: 'a'.repeat(64),
        field: 'employer',
        text,
        cents: 12_345,
        scheme_version: '2026-12',
        prompt_version: 'donor-category-v1',
        attempt: 1,
        batch_id: null,
        enqueued_on: '2026-12-14',
      },
    ]),
    'application/gzip',
  );
  await bucket.putBytes(
    categoryReviewKey('fixture-run'),
    encodeNdjsonGz([{ marker: `${BUILD_MARKERS[0] ?? ''} 7`, occupation: BUILD_MARKERS[2] }]),
    'application/gzip',
  );
}

/**
 * A whole fixture home: `money-build`'s output for one person with two campaign committees and the
 * givers, each committee's bulk partials (some categories under five contributors) and the private
 * queue and review sample with individuals' marker texts.
 */
export async function writeBuildWorld(
  bucket: DataBucket,
  opts: { readonly itemised?: number | null } = {},
): Promise<void> {
  await writeFundingOutput(bucket, {
    personCycles: [
      personCycle({
        committees: [CAMPAIGN_A, CAMPAIGN_B],
        individual_itemised_cents: opts.itemised === undefined ? 190_000 : opts.itemised,
      }),
    ],
    receipts: [
      directRow(PAC_PARTY, CAMPAIGN_A, 300_000),
      directRow(PAC_SSF, CAMPAIGN_B, 20_000),
      directRow(PAC_NONCONNECTED, CAMPAIGN_B, 50_000),
    ],
    entities: giverEntities(),
    cycles: [2026],
  });
  await writePartials(
    bucket,
    2026,
    CAMPAIGN_A,
    bulkLines(
      1_000_101,
      [
        ['naics-5411', 60_000, 5, 'rule'],
        ['naics-52', 40_000, 5, 'model'],
        ['st-retired', 3_000, 2, 'rule'],
        [null, 7_000, 5, null],
      ],
      5,
    ),
  );
  await writePartials(
    bucket,
    2026,
    CAMPAIGN_B,
    bulkLines(1_000_102, [['naics-5411', 80_000, 4, 'rule']], 4),
  );
  await writePrivateMarkers(bucket);
}

/** A run context over `bucket` with a kept log and no fetcher; `runId` keeps runs apart. */
export function categoriesContext(
  bucket: DataBucket,
  runId = 'fixture-run-1',
  now = '2026-12-15T13:07:00.000Z',
) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: runId },
    now: new Date(now),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, events: () => lines.map((line) => line.parsed), lines };
}

/** The text of a stage output file of `money-categories --build`, or null. */
export async function categoriesOutput(bucket: DataBucket, name: string): Promise<string | null> {
  const bytes = await bucket.getBytes(
    bucketKeys.stageOut('s07-money-categories', 'US', stageFileObjectName(name)),
  );
  if (bytes === null) return null;
  return name.endsWith('.json')
    ? Buffer.from(bytes).toString('utf8')
    : gunzipSync(Buffer.from(bytes)).toString('utf8');
}

/** The rows of an NDJSON output file of the build, parsed as JSON. */
export async function categoriesRows(
  bucket: DataBucket,
  name: string,
): Promise<Record<string, unknown>[]> {
  const text = (await categoriesOutput(bucket, name)) ?? '';
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
