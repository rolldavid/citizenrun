import {
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
} from '@citizenrun/shared';
import type { BJurisdiction, BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { NO_FETCHER, createRunContext, runStage } from '../../lib/runner.ts';
import type { RunContext, StageModule } from '../../lib/runner.ts';
import { buildLedger } from '../../ops/collection/office-ledger.ts';
import { bit, fields } from '../../ops/collection/engine.ts';
import type { Plan } from '../../ops/collection/engine.ts';
import type { Observation } from '../../ops/collection/feedback.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { makeS10Derive } from '../s10-derive.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadStageRows } from '../shared/stage-io.ts';
import {
  OFFICE_WATCH_DUE_CHECKS_FILE,
  OFFICE_WATCH_META_FILE,
  OfficeWatchDueCheckSchema,
  OfficeWatchGenerationMetaSchema,
  buildOfficeWatchDailyDueChecks,
  latestProofDayOf,
  readOfficeWatchDueChecksForState,
  readOfficeWatchDueChecksStatus,
  runOfficeWatchShadowForState,
  runOfficeWatchShadowWithPreservation,
  seatOccupancyFromEdition,
} from './office-watch-shadow.ts';
import { OfficeWatchRecordSchema, normalizeWatchProof } from './office-watch.ts';
import { DERIVE_STAGE, S10_DERIVE_FILES } from './output.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'office-watch-shadow-test',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function makeCtx(nowIso = '2026-12-29T12:00:00.000Z') {
  const bucket = createMemoryBucket();
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date(nowIso),
    bucket,
    fetcher: NO_FETCHER,
    log: captured.log,
  });
  return { ctx, bucket, captured };
}

function makeJurisdiction(state: string, pid6: string, name: string): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: `census:${pid6}`,
    census_id: pid6,
    name,
    kind: 'city',
    state,
    parent_key: `state:${state}`,
    timezone: 'America/New_York',
    population: 12000,
    budget_cents: null,
    budget_year: null,
    website: null,
    census_active: true,
    label_lng: -72.5,
    label_lat: 44.2,
    field_meta: {},
  });
}

function makeOffice(
  overrides: Partial<BOffice> & {
    readonly slug: string;
    readonly jurisdiction_key: string;
    readonly office_type_id: string;
    readonly title: string;
  },
): BOffice {
  const fieldMeta: BOffice['field_meta'] = { ...(overrides.field_meta ?? {}) };
  if (overrides.body_page_url && fieldMeta['body_page_url'] === undefined) {
    fieldMeta['body_page_url'] = {
      source_url: overrides.body_page_url,
      checked_at: '2026-12-20T12:00:00.000Z',
      quote: `${overrides.title} official page`,
      confidence: 'high',
    };
  }
  if (overrides.contact_url && fieldMeta['contact_url'] === undefined) {
    fieldMeta['contact_url'] = {
      source_url: overrides.contact_url,
      checked_at: '2026-12-20T12:00:00.000Z',
      quote: `${overrides.title} contact page`,
      confidence: 'high',
    };
  }
  return BOfficeSchema.parse({
    source_key: overrides.slug,
    slug: overrides.slug,
    jurisdiction_key: overrides.jurisdiction_key,
    office_type_id: overrides.office_type_id,
    district_key: overrides.jurisdiction_key,
    title: overrides.title,
    seats: 1,
    body_size: 1,
    seat_count_known: true,
    seats_known: true,
    seats_up_next: 1,
    vacant_seats_up_next: null,
    placeholder: false,
    term_years: 4,
    term_limit_terms: null,
    partisan: false,
    party_selection: null,
    electorate: null,
    pay_kind: 'none',
    pay_amount_cents: 0,
    pay_period: 'year',
    pay_annual_cents: 0,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    body_page_url: null,
    contact_url: null,
    ...overrides,
    field_meta: fieldMeta,
  });
}

function makeRef(office: BOffice, overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: office.slug,
    identity: `${office.jurisdiction_key}|${office.office_type_id}|${office.district_key}`,
    origin: 's04-expand',
    jurisdiction_key: office.jurisdiction_key,
    jurisdiction_kind: 'city',
    county_geoid: null,
    template_key: office.office_type_id,
    office_type_id: office.office_type_id,
    district_key: office.district_key,
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'municipal_general',
    track_set: 'nonpartisan_filing',
    stagger: [],
    stagger_group: null,
    seats: office.seats,
    body_size: office.body_size,
    term_years: office.term_years,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    seat_count_known: office.seat_count_known !== false,
    ...overrides,
  });
}

function makePerson(sourceKey: string, name: string): BPerson {
  const parts = name.split(' ');
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return BPersonSchema.parse({
    source_key: sourceKey,
    slug,
    name,
    first_name: parts[0] ?? null,
    middle_name: null,
    last_name: parts.at(-1) ?? null,
    suffix: null,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: {
      created_by: 'bundle',
      key: sourceKey,
      datasets: ['fixture-roster'],
    },
    field_meta: {},
  });
}

function makeHolder(
  sourceKey: string,
  officeSlug: string,
  personKey: string,
  overrides: Partial<BOfficeholder> = {},
): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: sourceKey,
    office_key: officeSlug,
    person_key: personKey,
    seat_label: null,
    since: '2025-01-01',
    term_end: '2029-01-01',
    until: null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: {
      person: {
        source_url: 'https://fixture-city.example.invalid/officials',
        checked_at: '2026-12-20T12:00:00.000Z',
        quote: 'Fixture official roll',
        confidence: 'high',
      },
    },
    ...overrides,
  });
}

async function seedStateInputs(
  ctx: RunContext,
  state: string,
  data: {
    readonly jurisdictions: readonly BJurisdiction[];
    readonly offices: readonly BOffice[];
    readonly officeRefs: readonly OfficeRefRow[];
    readonly people: readonly BPerson[];
    readonly officeholders: readonly BOfficeholder[];
  },
): Promise<void> {
  const s01: StageModule = {
    id: 's01-base',
    milestone: 1,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    run: async (_ctx, _st, opts) => ({
      files: [await opts.out.writeRows('jurisdictions', data.jurisdictions)],
      checks: [],
      datasets: {},
    }),
  };
  const s04: StageModule = {
    id: 's04-expand',
    milestone: 4,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    run: async (_ctx, _st, opts) => ({
      files: [
        await opts.out.writeRows('offices', data.offices),
        await opts.out.writeRows(OFFICE_REFS_FILE, data.officeRefs),
      ],
      checks: [],
      datasets: {},
    }),
  };
  const s09: StageModule = {
    id: 's09-people',
    milestone: 9,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    run: async (_ctx, _st, opts) => ({
      files: [
        await opts.out.writeRows('people', data.people),
        await opts.out.writeRows('officeholders', data.officeholders),
      ],
      checks: [],
      datasets: {},
    }),
  };
  expect((await runStage(s01, ctx, [state], { dryRun: false })).exitCode).toBe(0);
  expect((await runStage(s04, ctx, [state], { dryRun: false })).exitCode).toBe(0);
  expect((await runStage(s09, ctx, [state], { dryRun: false })).exitCode).toBe(0);
}

describe('office watch shadow caller and daily due checks', () => {
  it('determines open seats strictly from edition officeholders and never miscounts filled seats without an address as open', () => {
    const filledNoRouteOffice = makeOffice({
      slug: 'vt-mapleton-mayor',
      jurisdiction_key: 'census:500101',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      body_page_url: null,
      contact_url: null,
    });
    const openWithRouteOffice = makeOffice({
      slug: 'vt-mapleton-clerk',
      jurisdiction_key: 'census:500101',
      office_type_id: 'municipal-clerk',
      title: 'City Clerk',
      seats: 1,
      body_size: 1,
      body_page_url: 'https://mapleton.example.invalid/clerk',
      contact_url: 'https://mapleton.example.invalid/contact',
    });
    const partialBoardOffice = makeOffice({
      slug: 'vt-mapleton-council',
      jurisdiction_key: 'census:500101',
      office_type_id: 'city-council',
      title: 'City Council',
      seats: 3,
      body_size: 3,
      body_page_url: null,
      contact_url: null,
    });
    const placeholderOffice = makeOffice({
      slug: 'vt-oakton-placeholder',
      jurisdiction_key: 'census:500102',
      office_type_id: 'city-council',
      title: 'Placeholder Board',
      seats: 1,
      body_size: null,
      placeholder: true,
      seat_count_known: false,
      seats_known: undefined,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_annual_cents: null,
      body_page_url: null,
      contact_url: null,
    });

    const shadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [filledNoRouteOffice, openWithRouteOffice, partialBoardOffice, placeholderOffice],
      officeRefs: [
        makeRef(filledNoRouteOffice),
        makeRef(openWithRouteOffice),
        makeRef(partialBoardOffice),
        makeRef(placeholderOffice, { seat_count_known: false }),
      ],
      officeholders: [
        makeHolder('holder:vt-mayor-1', filledNoRouteOffice.slug, 'person:alex-rivera'),
        makeHolder('holder:vt-council-1', partialBoardOffice.slug, 'person:jordan-patel', {
          seat_label: 'Seat 1',
        }),
      ],
    });

    expect(shadow.audit.passed).toBe(true);
    expect(shadow.watch.summary.duplicate_watch_keys).toBe(0);
    expect(shadow.watch.summary.slots_balanced).toBe(true);

    const bySlug = new Map(shadow.dueChecks.map((row) => [row.slug, row]));
    const filledNoRoute = bySlug.get(filledNoRouteOffice.slug);
    expect(filledNoRoute).toBeDefined();
    expect(filledNoRoute?.has_primary_route).toBe(false);
    expect(filledNoRoute?.route_count).toBe(0);
    expect(filledNoRoute?.filled_slots).toBe(1);
    expect(filledNoRoute?.open_slots).toBe(0);
    expect(filledNoRoute?.seat_open).toBe(false);
    expect(filledNoRoute?.check_kind).toBe('filled_refresh');

    const openWithRoute = bySlug.get(openWithRouteOffice.slug);
    expect(openWithRoute).toBeDefined();
    expect(openWithRoute?.has_primary_route).toBe(true);
    expect(openWithRoute?.filled_slots).toBe(0);
    expect(openWithRoute?.open_slots).toBe(1);
    expect(openWithRoute?.seat_open).toBe(true);
    expect(openWithRoute?.check_kind).toBe('open_seat_discovery');

    const partialBoard = bySlug.get(partialBoardOffice.slug);
    expect(partialBoard).toBeDefined();
    expect(partialBoard?.filled_slots).toBe(1);
    expect(partialBoard?.open_slots).toBe(2);
    expect(partialBoard?.seat_open).toBe(true);
    expect(partialBoard?.check_kind).toBe('open_seat_discovery');

    const placeholder = bySlug.get(placeholderOffice.slug);
    expect(placeholder).toBeDefined();
    expect(placeholder?.seat_open).toBe(false);
    expect(placeholder?.open_slots).toBe(0);
    expect(placeholder?.check_kind).toBe('placeholder_review');

    expect(shadow.dueSummary.filled_offices).toBe(1);
    expect(shadow.dueSummary.filled_without_route_offices).toBe(1);
    expect(shadow.dueSummary.open_seat_offices).toBe(2);
    expect(shadow.dueSummary.open_slots).toBe(3);
    expect(shadow.dueSummary.placeholder_offices).toBe(1);

    const recordMap = new Map(shadow.watch.records.map((r) => [r.slug, r]));
    const mayorRecord = recordMap.get(filledNoRouteOffice.slug);
    expect(mayorRecord).toBeDefined();
    if (mayorRecord !== undefined) {
      expect(seatOccupancyFromEdition(mayorRecord)).toEqual({
        current_named_slots: 1,
        confirmed_vacancies: 0,
        unresolved_slots: 0,
        filled_slots: 1,
        vacant_slots: 0,
        open_slots: 0,
        held_holder_observations: 0,
        seat_open: false,
        has_primary_route: false,
      });
    }
  });

  it('keeps holder and seat-count proof clocks independent in both date directions on a 1-seat VT mayor', () => {
    const mayor = makeOffice({
      slug: 'vt-riverbend-mayor',
      jurisdiction_key: 'census:500401',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://riverbend.example.invalid/charter',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'One elected mayor',
          confidence: 'high',
        },
      },
    });
    const staleHolder = makeHolder('holder:vt-rb-1', mayor.slug, 'person:casey-lin', {
      since: '2025-01-01',
      term_end: '2029-01-01',
      field_meta: {
        person: {
          source_url: 'https://riverbend.example.invalid/officials',
          checked_at: '2026-12-01T12:00:00.000Z',
          quote: 'Mayor Casey Lin',
          confidence: 'high',
        },
      },
    });

    // Direction 1: holder evidence Dec 1, seat-count evidence Dec 29 -> holder MUST be due, office_exists NOT due.
    const dir1 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [mayor],
      officeRefs: [makeRef(mayor)],
      officeholders: [staleHolder],
    });
    expect(dir1.audit.passed).toBe(true);
    expect(dir1.dueChecks).toHaveLength(1);
    expect(dir1.dueChecks[0]?.due_fields).toContain('holder');
    expect(dir1.dueChecks[0]?.due_fields).not.toContain('office_exists');

    // Direction 2 (reverse): holder evidence Dec 29, seat-count evidence Dec 1 -> holder MUST NOT be due.
    const staleSeatMayor = makeOffice({
      ...mayor,
      field_meta: {
        seats: {
          source_url: 'https://riverbend.example.invalid/charter',
          checked_at: '2026-12-01T12:00:00.000Z',
          quote: 'One elected mayor',
          confidence: 'high',
        },
      },
    });
    const freshHolder = makeHolder('holder:vt-rb-1', mayor.slug, 'person:casey-lin', {
      since: '2025-01-01',
      term_end: '2029-01-01',
      field_meta: {
        person: {
          source_url: 'https://riverbend.example.invalid/officials',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'Mayor Casey Lin',
          confidence: 'high',
        },
      },
    });
    const dir2 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [staleSeatMayor],
      officeRefs: [makeRef(staleSeatMayor)],
      officeholders: [freshHolder],
    });
    expect(dir2.audit.passed).toBe(true);
    expect(dir2.dueChecks).toHaveLength(1);
    expect(dir2.dueChecks[0]?.due_fields).not.toContain('holder');
    expect(dir2.dueChecks[0]?.due_fields).toContain('office_exists');
  });

  it('queues holder on fresh seat-count + no holder and avoids re-dispatching non-actionable fields on day+1', () => {
    const emptyOffice = makeOffice({
      slug: 'vt-brookside-mayor',
      jurisdiction_key: 'census:500402',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://brookside.example.invalid/charter',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'One elected mayor',
          confidence: 'high',
        },
      },
    });
    const emptyShadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [emptyOffice],
      officeRefs: [makeRef(emptyOffice)],
      officeholders: [],
      blockedFieldsByOffice: new Map([
        [emptyOffice.slug, { office_contact: 'host_rate_limited_cooldown' }],
      ]),
      inapplicableFieldsByOffice: new Map([
        [emptyOffice.slug, { party_or_nonpartisan: 'nonpartisan_charter_office' }],
      ]),
    });
    expect(emptyShadow.dueChecks).toHaveLength(1);
    const emptyCheck = emptyShadow.dueChecks[0];
    expect(emptyCheck?.due_fields).toEqual(['holder']);
    expect(emptyCheck?.missing_proof_fields).toContain('holder');
    expect(emptyCheck?.missing_proof_fields).toContain('pay');
    expect(emptyCheck?.unsupported_fields).toContain('votes');
    expect(emptyCheck?.inapplicable_fields).toContain('party_or_nonpartisan');
    expect(emptyCheck?.temporarily_blocked_fields).toContain('office_contact');
    expect(emptyCheck?.check_kind).toBe('open_seat_discovery');

    // Repeat a normal filled fixture (fresh holder + fresh seat count) on day+1 without new evidence:
    // must NOT re-dispatch the 16 non-actionable unproved fields while keeping unknowns visible.
    const freshHolder = makeHolder('holder:vt-bs-1', emptyOffice.slug, 'person:drew-ellis', {
      field_meta: {
        person: {
          source_url: 'https://brookside.example.invalid/officials',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'Mayor Drew Ellis',
          confidence: 'high',
        },
      },
    });
    const day1 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [emptyOffice],
      officeRefs: [makeRef(emptyOffice)],
      officeholders: [freshHolder],
    });
    expect(day1.dueChecks).toHaveLength(0);
    expect(day1.readiness[0]?.missing_proof_fields.length).toBeGreaterThan(0);
    expect(day1.readiness[0]?.unsupported_fields.length).toBeGreaterThan(0);
    expect(day1.readiness[0]?.inapplicable_fields.length).toBeGreaterThan(0);

    const day2 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-30T12:00:00.000Z',
      today: '2026-12-30',
      offices: [emptyOffice],
      officeRefs: [makeRef(emptyOffice)],
      officeholders: [freshHolder],
      previousRecords: day1.watch.records,
    });
    expect(day2.dueChecks).toHaveLength(0);
    expect(day2.dueSummary.field_bucket_counts.missing_proof).toBeGreaterThan(0);
    expect(day2.dueSummary.field_bucket_counts.unsupported).toBeGreaterThan(0);
    expect(day2.dueSummary.field_bucket_counts.inapplicable).toBeGreaterThan(0);
  });

  it('partitions confirmed dated vacancies with open_slots = 0 and vacancy_followup instead of open_seat_discovery, and allows future winner overlap with 0 extra slots', () => {
    const vacantMayor = makeOffice({
      slug: 'vt-clearwater-mayor',
      jurisdiction_key: 'census:500403',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://clearwater.example.invalid/charter',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'One elected mayor',
          confidence: 'high',
        },
      },
    });
    const vacancyShadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [vacantMayor],
      officeRefs: [makeRef(vacantMayor)],
      officeholders: [],
      vacancies: [
        {
          office_key: vacantMayor.slug,
          seat_label: null,
          start: '2026-12-15',
          source_url: 'https://clearwater.example.invalid/minutes/2026-12-15',
          checked_at: '2026-12-29T12:00:00.000Z',
        },
      ],
    });
    expect(vacancyShadow.audit.passed).toBe(true);
    const record = vacancyShadow.watch.records[0];
    expect(record).toBeDefined();
    if (record !== undefined) {
      expect(seatOccupancyFromEdition(record)).toMatchObject({
        current_named_slots: 0,
        confirmed_vacancies: 1,
        unresolved_slots: 0,
        filled_slots: 0,
        vacant_slots: 1,
        open_slots: 0,
        seat_open: false,
      });
    }
    const due = vacancyShadow.dueChecks[0];
    expect(due).toBeDefined();
    expect(due?.vacant_slots).toBe(1);
    expect(due?.open_slots).toBe(0);
    expect(due?.seat_open).toBe(false);
    expect(due?.check_kind).toBe('vacancy_followup');
    expect(due?.next_action).toBe('vacancy_appointment_or_special_check');
    expect(vacancyShadow.dueSummary.open_seat_offices).toBe(0);
    expect(vacancyShadow.dueSummary.open_slots).toBe(0);
    expect(vacancyShadow.dueSummary.vacancy_followup_offices).toBe(1);
    expect(vacancyShadow.dueSummary.confirmed_vacant_slots).toBe(1);

    // A future winner overlapping a current incumbent contributes 0 extra occupied slots.
    const incumbent = makeHolder('holder:cw-inc', vacantMayor.slug, 'person:sam-quinn', {
      since: '2023-01-01',
      term_end: '2026-12-31',
      until: '2026-12-31',
    });
    const futureWinner = makeHolder('holder:cw-next', vacantMayor.slug, 'person:riley-park', {
      since: '2027-01-01',
      term_end: '2031-01-01',
      until: null,
    });
    const overlapShadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [vacantMayor],
      officeRefs: [makeRef(vacantMayor)],
      officeholders: [incumbent, futureWinner],
    });
    expect(overlapShadow.audit.passed).toBe(true);
    expect(overlapShadow.watch.records[0]?.named_slots).toHaveLength(1);
    expect(overlapShadow.watch.records[0]?.named_slots[0]?.person_key).toBe('person:sam-quinn');
    expect(overlapShadow.watch.records[0]?.held_observations).toHaveLength(0);
  });

  it('retains unknown-size body observations as evidence without reporting filled_slots = 1', () => {
    const unknownBoard = makeOffice({
      slug: 'vt-hillcrest-board',
      jurisdiction_key: 'census:500404',
      office_type_id: 'city-council',
      title: 'Town Board',
      seats: 1,
      body_size: null,
      seat_count_known: false,
      seats_known: false,
    });
    const observedHolder = makeHolder('holder:vt-hc-1', unknownBoard.slug, 'person:jamie-cole');
    const shadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [unknownBoard],
      officeRefs: [makeRef(unknownBoard, { seat_count_known: false, body_size: null })],
      officeholders: [observedHolder],
    });
    expect(shadow.audit.passed).toBe(true);
    const record = shadow.watch.records[0];
    expect(record?.capacity_mode).toBe('unknown_size');
    expect(record?.named_slots).toHaveLength(0);
    expect(record?.held_observations).toHaveLength(1);
    if (record !== undefined) {
      expect(seatOccupancyFromEdition(record)).toEqual({
        current_named_slots: null,
        confirmed_vacancies: null,
        unresolved_slots: null,
        filled_slots: null,
        vacant_slots: null,
        open_slots: null,
        held_holder_observations: 1,
        seat_open: false,
        has_primary_route: false,
      });
    }
    const due = shadow.dueChecks[0];
    expect(due?.filled_slots).toBeNull();
    expect(due?.open_slots).toBeNull();
    expect(due?.sized_slots).toBeNull();
    expect(due?.held_holder_observations).toBe(1);
    expect(due?.check_kind).toBe('capacity_review');
    expect(shadow.dueSummary.filled_offices).toBe(0);
    expect(shadow.dueSummary.unknown_size_offices).toBe(1);
  });

  it('derives transition signal for a Dec 31 term-end and prevents Jan 1 effective_on from suppressing a Jan 5 check', () => {
    const mayor = makeOffice({
      slug: 'vt-northfield-mayor',
      jurisdiction_key: 'census:500405',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://northfield.example.invalid/charter',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'One mayor',
          confidence: 'high',
        },
      },
    });
    const expiringHolder = makeHolder('holder:vt-nf-1', mayor.slug, 'person:morgan-hale', {
      since: '2023-01-01',
      term_end: '2026-12-31',
      until: null,
      field_meta: {
        person: {
          source_url: 'https://northfield.example.invalid/officials',
          checked_at: '2026-12-20T12:00:00.000Z',
          quote: 'Mayor Morgan Hale',
          confidence: 'high',
        },
      },
    });

    // Ordinary stage rows WITHOUT manually supplying extra transitionKeys -> signal MUST be 'transition'.
    const transitionShadow = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [mayor],
      officeRefs: [makeRef(mayor)],
      officeholders: [expiringHolder],
    });
    expect(transitionShadow.watch.records[0]?.signal).toBe('transition');
    expect(transitionShadow.watch.records[0]?.silence_days).toBe(1);
    expect(transitionShadow.dueChecks[0]?.check_kind).toBe('transition_check');

    // Proof observed Dec 29 with future effective_on Jan 1:
    // latestProofDayOf MUST return Dec 29 (never Jan 1), and Jan 5 check (7 days after Dec 29) MUST NOT be suppressed!
    const proofWithFutureEffective = normalizeWatchProof({
      source_url: 'https://northfield.example.invalid/oath',
      timestamps: {
        seen_at: '2026-12-29T12:00:00.000Z',
        effective_on: '2027-01-01',
      },
    });
    expect(latestProofDayOf(proofWithFutureEffective)).toBe('2026-12-29');

    const controlMayor = makeOffice({
      ...mayor,
      slug: 'vt-southfield-mayor',
      jurisdiction_key: 'census:500406',
    });
    const controlHolder = makeHolder('holder:vt-sf-1', controlMayor.slug, 'person:avery-reed', {
      since: '2025-01-01',
      term_end: '2029-01-01',
      field_meta: {
        person: {
          source_url: 'https://southfield.example.invalid/officials',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'Mayor Avery Reed',
          confidence: 'high',
        },
      },
    });
    const onDec30 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2026-12-30T12:00:00.000Z',
      today: '2026-12-30',
      offices: [controlMayor],
      officeRefs: [makeRef(controlMayor)],
      officeholders: [controlHolder],
      fieldProofsByOffice: new Map([
        [
          controlMayor.slug,
          {
            holder: {
              source_url: 'https://southfield.example.invalid/officials',
              timestamps: {
                seen_at: '2026-12-29T12:00:00.000Z',
                effective_on: '2027-01-01',
              },
            },
          },
        ],
      ]),
    });
    expect(onDec30.readiness[0]?.next_effective_on).toBe('2027-01-01');

    const onJan5 = runOfficeWatchShadowForState({
      state: 'VT',
      now: '2027-01-05T12:00:00.000Z',
      today: '2027-01-05',
      offices: [controlMayor],
      officeRefs: [makeRef(controlMayor)],
      officeholders: [controlHolder],
      previousRecords: onDec30.watch.records,
    });
    expect(onJan5.dueChecks).toHaveLength(1);
    expect(onJan5.dueChecks[0]?.due_fields).toContain('holder');
  });

  it('preserves the last valid shadow generation when a shadow upsert throws or fails invariants, and distinguishes unreadable from complete-empty', async () => {
    const office = makeOffice({
      slug: 'vt-weston-mayor',
      jurisdiction_key: 'census:500407',
      office_type_id: 'mayor',
      title: 'Mayor',
      seats: 1,
      body_size: 1,
      field_meta: {
        seats: {
          source_url: 'https://weston.example.invalid/charter',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'One mayor',
          confidence: 'high',
        },
      },
    });
    const holder = makeHolder('holder:vt-w-1', office.slug, 'person:quinn-parker');

    const goodGen = runOfficeWatchShadowWithPreservation({
      state: 'VT',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      editionVersion: '20261229T120000Z-full',
      offices: [office],
      officeRefs: [makeRef(office)],
      officeholders: [holder],
    });
    expect(goodGen.preservedPrevious).toBe(false);
    expect(goodGen.records).toHaveLength(1);
    expect(goodGen.dueChecks).toHaveLength(1);
    expect(goodGen.meta?.status).toBe('complete');

    // Failed runner (throws error) MUST preserve prior valid generation instead of empty arrays.
    const failedRun = runOfficeWatchShadowWithPreservation(
      {
        state: 'VT',
        now: '2026-12-30T12:00:00.000Z',
        today: '2026-12-30',
        editionVersion: '20261230T120000Z-full',
        offices: [office],
        officeRefs: [makeRef(office)],
        officeholders: [holder],
        previousRecords: goodGen.records,
        previousMigrations: goodGen.migrations,
        previousDueChecks: goodGen.dueChecks,
        previousMeta: goodGen.meta,
      },
      () => {
        throw new Error('simulated shadow upsert failure');
      },
    );
    expect(failedRun.preservedPrevious).toBe(true);
    expect(failedRun.failureReason).toContain('shadow_run_error');
    expect(failedRun.records).toEqual(goodGen.records);
    expect(failedRun.dueChecks).toEqual(goodGen.dueChecks);
    expect(failedRun.meta?.status).toBe('preserved_previous');

    // Missing edition version also preserves prior generation.
    const missingEdition = runOfficeWatchShadowWithPreservation({
      state: 'VT',
      now: '2026-12-30T12:00:00.000Z',
      today: '2026-12-30',
      editionVersion: '',
      offices: [office],
      officeRefs: [makeRef(office)],
      officeholders: [holder],
      previousRecords: goodGen.records,
      previousDueChecks: goodGen.dueChecks,
      previousMeta: goodGen.meta,
    });
    expect(missingEdition.preservedPrevious).toBe(true);
    expect(missingEdition.failureReason).toBe('missing_edition_version');
    expect(missingEdition.records).toEqual(goodGen.records);

    // Failed invariant audit also preserves prior generation.
    const badAudit = runOfficeWatchShadowWithPreservation(
      {
        state: 'VT',
        now: '2026-12-30T12:00:00.000Z',
        today: '2026-12-30',
        editionVersion: '20261230T120000Z-full',
        offices: [office],
        officeRefs: [makeRef(office)],
        officeholders: [holder],
        previousRecords: goodGen.records,
        previousDueChecks: goodGen.dueChecks,
        previousMeta: goodGen.meta,
      },
      (inp) => {
        const res = runOfficeWatchShadowForState(inp);
        return {
          ...res,
          audit: { ...res.audit, passed: false, failures: ['simulated invariant failure'] },
        };
      },
    );
    expect(badAudit.preservedPrevious).toBe(true);
    expect(badAudit.failureReason).toContain('invariant_audit_failed');
    expect(badAudit.records).toEqual(goodGen.records);

    // Verify complete-empty vs unreadable distinction in bucket reader.
    const { ctx, bucket } = makeCtx('2026-12-29T12:00:00.000Z');
    const freshHolder = makeHolder('holder:vt-w-fresh', office.slug, 'person:quinn-parker', {
      field_meta: {
        person: {
          source_url: 'https://weston.example.invalid/officials',
          checked_at: '2026-12-29T12:00:00.000Z',
          quote: 'Mayor Quinn Parker',
          confidence: 'high',
        },
      },
    });
    await seedStateInputs(ctx, 'VT', {
      jurisdictions: [makeJurisdiction('VT', '500407', 'Town of Weston')],
      offices: [office],
      officeRefs: [makeRef(office)],
      people: [makePerson('person:quinn-parker', 'Quinn Parker')],
      officeholders: [freshHolder],
    });
    const stage = makeS10Derive({
      filingAdapters: [],
      officeLevels: () => Promise.resolve(new Map([['mayor', 'local']])),
    });
    expect((await runStage(stage, ctx, ['VT'], { dryRun: false })).exitCode).toBe(0);
    const completeEmpty = await readOfficeWatchDueChecksStatus(bucket, 'VT');
    expect(completeEmpty.status).toBe('complete');
    if (completeEmpty.status === 'complete') {
      expect(completeEmpty.byWatchKey.size).toBe(0);
      expect(completeEmpty.meta?.status).toBe('complete');
      expect(completeEmpty.meta?.record_count).toBe(1);
    }

    // Corrupting the due-checks file must report 'unreadable', NEVER 'complete' with 0 due!
    const dueKey = bucketKeys.stageOut(
      DERIVE_STAGE,
      'VT',
      `${OFFICE_WATCH_DUE_CHECKS_FILE}.ndjson.gz`,
    );
    await bucket.putBytes(dueKey, Buffer.from('not-valid-gzip'), 'application/gzip');
    const unreadable = await readOfficeWatchDueChecksStatus(bucket, 'VT');
    expect(unreadable.status).toBe('unreadable');
  });

  it('runs in shadow mode inside Stage 10 across multiple states with zero duplicate keys on replay and feeds the office ledger', async () => {
    const { ctx, bucket } = makeCtx('2026-12-29T12:00:00.000Z');
    const vtMayor = makeOffice({
      slug: 'vt-cedarville-mayor',
      jurisdiction_key: 'census:500201',
      office_type_id: 'mayor',
      title: 'Mayor',
      body_page_url: null,
      contact_url: null,
    });
    const vtTreasurer = makeOffice({
      slug: 'vt-cedarville-treasurer',
      jurisdiction_key: 'census:500201',
      office_type_id: 'municipal-treasurer',
      title: 'Treasurer',
      body_page_url: 'https://cedarville.example.invalid/treasurer',
      contact_url: null,
    });
    const wyMayor = makeOffice({
      slug: 'wy-pinehaven-mayor',
      jurisdiction_key: 'census:560201',
      office_type_id: 'mayor',
      title: 'Mayor',
      body_page_url: null,
      contact_url: null,
    });

    await seedStateInputs(ctx, 'VT', {
      jurisdictions: [makeJurisdiction('VT', '500201', 'City of Cedarville')],
      offices: [vtMayor, vtTreasurer],
      officeRefs: [makeRef(vtMayor), makeRef(vtTreasurer)],
      people: [makePerson('person:morgan-chen', 'Morgan Chen')],
      officeholders: [makeHolder('holder:vt-1', vtMayor.slug, 'person:morgan-chen')],
    });
    await seedStateInputs(ctx, 'WY', {
      jurisdictions: [makeJurisdiction('WY', '560201', 'City of Pinehaven')],
      offices: [wyMayor],
      officeRefs: [makeRef(wyMayor)],
      people: [makePerson('person:taylor-brooks', 'Taylor Brooks')],
      officeholders: [makeHolder('holder:wy-1', wyMayor.slug, 'person:taylor-brooks')],
    });

    const stage = makeS10Derive({
      filingAdapters: [],
      officeLevels: () =>
        Promise.resolve(
          new Map([
            ['mayor', 'local'],
            ['municipal-treasurer', 'local'],
          ]),
        ),
    });

    // First run across both states.
    const firstRun = await runStage(stage, ctx, ['VT', 'WY'], { dryRun: false });
    expect(firstRun.exitCode).toBe(0);

    // Replay both states a second time to verify idempotency and zero duplicate keys.
    const secondRun = await runStage(stage, ctx, ['VT', 'WY'], { dryRun: false });
    expect(secondRun.exitCode).toBe(0);

    const vtRecords =
      (await loadStageRows(
        ctx,
        DERIVE_STAGE,
        'VT',
        S10_DERIVE_FILES.officeWatch,
        OfficeWatchRecordSchema,
      )) ?? [];
    const wyRecords =
      (await loadStageRows(
        ctx,
        DERIVE_STAGE,
        'WY',
        S10_DERIVE_FILES.officeWatch,
        OfficeWatchRecordSchema,
      )) ?? [];
    expect(vtRecords).toHaveLength(2);
    expect(wyRecords).toHaveLength(1);
    expect(new Set(vtRecords.map((r) => r.watch_key)).size).toBe(2);
    expect(new Set(wyRecords.map((r) => r.watch_key)).size).toBe(1);

    const vtMeta =
      (await loadStageRows(
        ctx,
        DERIVE_STAGE,
        'VT',
        OFFICE_WATCH_META_FILE,
        OfficeWatchGenerationMetaSchema,
      )) ?? [];
    expect(vtMeta).toHaveLength(1);
    expect(vtMeta[0]?.audit_passed).toBe(true);

    const vtDueChecks =
      (await loadStageRows(
        ctx,
        DERIVE_STAGE,
        'VT',
        OFFICE_WATCH_DUE_CHECKS_FILE,
        OfficeWatchDueCheckSchema,
      )) ?? [];
    expect(vtDueChecks).toHaveLength(2);
    expect(vtDueChecks.find((row) => row.slug === vtMayor.slug)?.seat_open).toBe(false);
    expect(vtDueChecks.find((row) => row.slug === vtMayor.slug)?.has_primary_route).toBe(false);
    expect(vtDueChecks.find((row) => row.slug === vtTreasurer.slug)?.seat_open).toBe(true);

    // Verify office-ledger reads Stage 10's shadow due-check list and keeps filled-without-route distinct from open.
    const loadedDueMap = await readOfficeWatchDueChecksForState(bucket, 'VT');
    expect(loadedDueMap.size).toBe(2);

    const plan: Plan = {
      version: '20261229T090700Z-full',
      day: '2026-12-29',
      state: 'VT',
      pending: 0,
      receipts: [],
      access: [],
      metrics: [],
    };
    const inventory = new Map<string, Observation>([
      [
        vtMayor.slug,
        {
          unit: vtMayor.jurisdiction_key,
          type: vtMayor.office_type_id,
          district: vtMayor.district_key,
          seats: 1,
          due: null,
          hits: bit('nonPlaceholder') | bit('withHolder'),
          page: false,
        },
      ],
      [
        vtTreasurer.slug,
        {
          unit: vtTreasurer.jurisdiction_key,
          type: vtTreasurer.office_type_id,
          district: vtTreasurer.district_key,
          seats: 1,
          due: null,
          hits: bit('nonPlaceholder') | bit('bodyPage'),
          page: true,
        },
      ],
    ]);

    const ledger = buildLedger(plan, inventory, null, undefined, {
      watchDueChecks: loadedDueMap,
    });
    expect(ledger.book.signals).toEqual([...fields]);
    expect(ledger.watchSummary).toEqual({
      dueOffices: 2,
      openOffices: 1,
      vacancyFollowupOffices: 0,
      filledOffices: 1,
      filledWithoutRouteOffices: 1,
      unknownSizeOffices: 0,
    });
  });

  it('deduplicates any duplicate watch keys deterministically when generating daily due checks', () => {
    const office = makeOffice({
      slug: 'de-oakton-mayor',
      jurisdiction_key: 'census:100301',
      office_type_id: 'mayor',
      title: 'Mayor',
    });
    const shadow = runOfficeWatchShadowForState({
      state: 'DE',
      now: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
      offices: [office],
      officeRefs: [makeRef(office)],
      officeholders: [],
    });
    const firstRecord = shadow.watch.records[0];
    expect(firstRecord).toBeDefined();
    if (firstRecord === undefined) return;
    const due = buildOfficeWatchDailyDueChecks([firstRecord, firstRecord], '2026-12-29');
    expect(due.checks).toHaveLength(1);
    expect(due.summary.duplicate_watch_keys).toBe(1);
  });
});
