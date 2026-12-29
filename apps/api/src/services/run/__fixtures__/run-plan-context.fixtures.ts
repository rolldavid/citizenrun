import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type {
  BallotLine,
  ElectionView,
  FieldMeta,
  FilingTrack,
  RunPlanTemplate,
} from '@citizenrun/shared';
import type { RunPlanContext, RunPlanOffice } from '../build-run-plan.ts';

// A complete RunPlanContext in memory (no database), for the unit tests of assembleRunPlan. Every
// value is a fixture of the fixture state ZZ. The default is a nonpartisan office
// of a Chicago-zoned fixture county whose general election is open for filing at FIXTURE_NOW.

/** Noon on 2027-03-05 in Chicago. */
export const FIXTURE_NOW = new Date('2027-03-05T18:00:00.000Z');
export const FIXTURE_ZONE = 'America/Chicago';

export const FIXTURE_IDS = {
  declaration: '00000000-0000-7000-8000-000000000a01',
  office: '00000000-0000-7000-8000-000000000a02',
  election: '00000000-0000-7000-8000-000000000a03',
  track: '00000000-0000-7000-8000-000000000a04',
  incumbentTrack: '00000000-0000-7000-8000-000000000a05',
} as const;

/** A distinct fixture proof per key, so a test can tell which proof a value carries. */
export function fixtureProof(key: string, confidence: FieldMeta['confidence'] = 'high'): FieldMeta {
  return {
    sourceUrl: `https://example.test/fixture-${key}`,
    quote: `Fixture quote for ${key}.`,
    confidence,
    checkedAt: '2027-02-01T08:00:00.000Z',
    ruleCitation: null,
    asOf: '2027-02-01',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

const TRACK_PROOF_KEYS = [
  'opensOn',
  'closesOn',
  'closesTime',
  'petitionOpens',
  'petitionDue',
  'feeCents',
  'signatures',
  'whereToFile',
] as const;

/** A filing track with a proof for each non-null act-on column; `fieldMeta` given merges over them. */
export function fixtureTrack(overrides: Partial<FilingTrack> = {}): FilingTrack {
  const { fieldMeta: metaOverrides, ...columns } = overrides;
  const track: Omit<FilingTrack, 'fieldMeta'> = {
    id: FIXTURE_IDS.track,
    track: 'nonpartisan',
    opensOn: '2027-03-01',
    openingBasis: null,
    closesOn: '2027-04-01',
    closesTime: '12:00',
    timezone: FIXTURE_ZONE,
    petitionOpens: null,
    petitionDue: null,
    feeCents: 10_000,
    signatures: 500,
    whereToFile: 'Fixture County Clerk',
    basis: 'computed',
    sourceUrl: 'https://example.test/fixture-calendar',
    quote: 'Fixture calendar quote.',
    ruleCitation: null,
    confidence: 'high',
    checkedAt: '2027-02-01T08:00:00.000Z',
    ...columns,
  };
  const fieldMeta: FilingTrack['fieldMeta'] = {};
  for (const key of TRACK_PROOF_KEYS) {
    if (track[key] !== null) {
      fieldMeta[key] = fixtureProof(`track-${key}`);
    }
  }
  return { ...track, fieldMeta: { ...fieldMeta, ...metaOverrides } };
}

/** The office of the default context: nonpartisan, with its own act-on values and proofs. */
export function fixtureOffice(overrides: Partial<RunPlanOffice> = {}): RunPlanOffice {
  return {
    id: FIXTURE_IDS.office,
    state: 'ZZ',
    officeTypeId: 'fixture_office_type',
    partisan: false,
    timezone: FIXTURE_ZONE,
    signaturesRequired: { value: 300, meta: fixtureProof('office-signatures', 'medium') },
    filingFeeCents: { value: 5_000, meta: fixtureProof('office-fee', 'medium') },
    governmentEndsOn: { value: null, meta: null },
    whereToFile: { value: 'Fixture Board of Elections', meta: fixtureProof('office-where') },
    eligibility: [
      {
        kind: 'min_age',
        value: '18',
        quote: 'Fixture eligibility quote.',
        sourceUrl: 'https://example.test/fixture-eligibility',
        confidence: 'high',
      },
    ],
    effort: { hours: 120, costCents: 254_300, assumptions: [] },
    winNumber: {
      votesToWin: 1_200,
      votesLow: 1_000,
      votesHigh: 1_400,
      votesEstimated: true,
      decidedIn: 'general',
    },
    electionOffice: null,
    ...overrides,
  };
}

/** What a test changes of the default context. */
export type RunPlanContextOverrides = {
  office?: Partial<RunPlanOffice>;
  /** The selected track's columns; null leaves the election without a selected track. */
  track?: Partial<FilingTrack> | null;
  /** The election's incumbent track beside the selected one; absent by default. */
  incumbentTrack?: Partial<FilingTrack> | null;
  /** The election's keys; null means no election. */
  election?: Partial<Omit<ElectionView, 'tracks'>> | null;
  ballotLine?: BallotLine | null;
  planState?: unknown;
  rowsPerSheet?: number | null;
};

/** A complete RunPlanContext built in memory. */
export function runPlanContext(overrides: RunPlanContextOverrides = {}): RunPlanContext {
  const office = fixtureOffice(overrides.office);
  const track = overrides.track === null ? null : fixtureTrack(overrides.track);
  const incumbent =
    overrides.incumbentTrack === undefined || overrides.incumbentTrack === null
      ? null
      : fixtureTrack({
          id: FIXTURE_IDS.incumbentTrack,
          track: 'incumbent',
          ...overrides.incumbentTrack,
        });
  const tracks = [track, incumbent].filter((item): item is FilingTrack => item !== null);
  const election: ElectionView | null =
    overrides.election === null
      ? null
      : {
          id: FIXTURE_IDS.election,
          officeId: office.id,
          electionDate: '2027-06-01',
          electionDateMeta: fixtureProof('election-date'),
          kind: 'general',
          party: null,
          turnoutClass: 'standalone_local',
          filingOpens: '2027-03-01',
          filingDeadline: { date: '2027-04-01', time: '12:00', timezone: office.timezone },
          petitionDue: null,
          deadlineBasis: 'computed',
          deadlineConflict: null,
          filingStatus: 'open',
          candidatesCount: 0,
          ...overrides.election,
          tracks,
        };
  return {
    declaration: {
      id: FIXTURE_IDS.declaration,
      officeId: office.id,
      ballotLine: overrides.ballotLine ?? null,
      planState: overrides.planState ?? {},
    },
    office,
    ballot: {
      officeId: office.id,
      partisan: office.partisan,
      nextElectionId: election?.id ?? null,
      timezone: office.timezone,
      upcoming:
        election === null
          ? []
          : [
              {
                id: election.id,
                kind: election.kind,
                party: election.party,
                electionDate: election.electionDate,
                trackKinds: tracks.map((item) => item.track).sort(),
              },
            ],
    },
    selection: {
      electionId: election?.id ?? null,
      trackKind: election === null ? null : (track?.track ?? null),
      hasIncumbentTrack: election !== null && incumbent !== null,
    },
    election,
    rowsPerSheet: overrides.rowsPerSheet === undefined ? null : overrides.rowsPerSheet,
    financeReports: [],
  };
}

/**
 * A state template of the fixture state ZZ: the generic steps with register_committee after
 * prepare_declaration, seven days before the close, and cited cost lines.
 */
export const FIXTURE_TEMPLATE: RunPlanTemplate = {
  state: 'ZZ',
  validFrom: '2026-01-01',
  steps: [
    ...GENERIC_RUN_PLAN_STEPS.slice(0, 4).map((step) => ({ ...step, formKinds: [...step.formKinds] })),
    {
      id: 'register_committee',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: -7,
      ruleCitation: 'Fixture Stat. § 1',
      formKinds: ['finance_registration'],
      note: {
        quote: 'Fixture quote.',
        sourceUrl: 'https://example.test/fixture-rule',
        ruleCitation: 'Fixture Stat. § 1',
      },
    },
    ...GENERIC_RUN_PLAN_STEPS.slice(4).map((step) => ({ ...step, formKinds: [...step.formKinds] })),
  ],
  notarizationCents: 1_500,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};
