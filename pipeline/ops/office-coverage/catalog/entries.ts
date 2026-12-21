// The field catalog: what every leaf of the projection is, who answers for it, at what grain, under
// which condition it applies, what evidence it needs, where it comes from and what a missing value
// means. Entries match leaves by `Component#local` key (see leaf-paths.ts); `prefix.**` matches every
// leaf at or under a prefix and the most specific match wins.
import type { FreshnessFamily } from '@citizenrun/shared';

/** How a leaf comes to hold a value. `unclassified` is debt: registered, not yet worked out. */
export const LEAF_CLASSES = [
  'collected',
  'derived',
  'first_party',
  'presentation',
  'internal',
  'proposed',
  'unclassified',
] as const;
export type LeafClass = (typeof LEAF_CLASSES)[number];

/** The four outcomes kept apart, with run split from the accountability families it never offsets. */
export const COVERAGE_DIMENSIONS = [
  'discovery',
  'run',
  'holder',
  'record',
  'funding',
  'support',
] as const;
export type CoverageDimension = (typeof COVERAGE_DIMENSIONS)[number];

/** The unit one value describes. */
export const KEY_GRAINS = [
  'office',
  'seat',
  'jurisdiction',
  'district',
  'election',
  'route',
  'result',
  'tenure',
  'person',
  'candidacy',
  'body_event',
  'measure',
  'filing_period',
  'committee',
  'topic',
  'declaration',
  'viewer',
  'response',
] as const;
export type KeyGrain = (typeof KEY_GRAINS)[number];

/** What a value needs before it can answer a question. */
export const EVIDENCE_POLICIES = [
  'official_source',
  'official_or_rule',
  'derived_from_inputs',
  'estimate_labeled',
  'first_party_only',
  'none',
] as const;
export type EvidencePolicy = (typeof EVIDENCE_POLICIES)[number];

/** What a null, absent or empty value means. */
export const MISSING_STATES = [
  'null_not_known',
  'empty_list_known',
  'null_withheld',
  'null_not_applicable',
  'absent_with_value',
  'always_present',
] as const;
export type MissingState = (typeof MISSING_STATES)[number];

/** When a leaf applies at all. */
export const APPLICABILITY = [
  'always',
  'value_present',
  'has_election',
  'has_track',
  'petition_track',
  'kind_retention',
  'has_result',
  'has_holder',
  'multi_seat',
  'party_committee',
  'national_office',
  'candidate_tools_on',
  'record_shown',
  'funding_shown',
  'signed_in',
  'declaration_owner',
  'post_filing',
] as const;
export type Applicability = (typeof APPLICABILITY)[number];

/** The stage, service or job that answers for a value. */
export const OWNERS = [
  'pipeline/s01-base',
  'pipeline/s02-known',
  'pipeline/s03-contests',
  'pipeline/s03-pay',
  'pipeline/s03-templates',
  'pipeline/s04-expand',
  'pipeline/s05-deadlines',
  'pipeline/s05-finance-reports',
  'pipeline/s06-extract',
  'pipeline/s07-money',
  'pipeline/s07-registration',
  'pipeline/s07-results',
  'pipeline/s08-filings',
  'pipeline/s09-people',
  'pipeline/s10-derive',
  'pipeline/s11-lean',
  'pipeline/s12-forms',
  'pipeline/presidency',
  'pipeline/records',
  'pipeline/money',
  'rules',
  'worker/load',
  'worker/score',
  'api/offices',
  'api/people',
  'api/forms',
  'api/run',
  'api/records',
  'api/funding',
  'api/search',
  'api/map',
] as const;
export type Owner = (typeof OWNERS)[number];

/** One catalog entry. */
export type CatalogEntry = {
  readonly id: string;
  readonly leafClass: LeafClass;
  readonly match: readonly string[];
  /** Null only for an unclassified entry: nobody answers for the leaf yet. */
  readonly owner: Owner | null;
  readonly grain: KeyGrain;
  readonly applies: Applicability;
  readonly evidence: EvidencePolicy;
  /** Set where the upstream is not a full-bundle column whose family `fieldFamily` gives. */
  readonly freshness: FreshnessFamily | null;
  /** `table.column` of the full bundle, or `<source>:<name>` for a rule, data file, bundle kind or service. */
  readonly upstream: readonly string[];
  readonly missing: MissingState;
  readonly dimensions: readonly CoverageDimension[];
  /** Why a leaf is unclassified, proposed or internal, or what a reader must not infer from it. */
  readonly note: string | null;
};

type EntryOptions = Partial<
  Pick<
    CatalogEntry,
    'applies' | 'evidence' | 'freshness' | 'upstream' | 'missing' | 'dimensions' | 'note'
  >
> &
  Pick<CatalogEntry, 'owner' | 'grain'>;

const DEFAULT_EVIDENCE: Readonly<Record<LeafClass, EvidencePolicy>> = {
  collected: 'official_source',
  derived: 'derived_from_inputs',
  first_party: 'first_party_only',
  presentation: 'none',
  internal: 'none',
  proposed: 'official_source',
  unclassified: 'none',
};

const DEFAULT_MISSING: Readonly<Record<LeafClass, MissingState>> = {
  collected: 'null_not_known',
  derived: 'null_not_known',
  first_party: 'always_present',
  presentation: 'always_present',
  internal: 'always_present',
  proposed: 'null_not_known',
  unclassified: 'null_not_known',
};

function entry(
  id: string,
  leafClass: LeafClass,
  match: readonly string[],
  options: EntryOptions,
): CatalogEntry {
  return {
    id,
    leafClass,
    match,
    owner: options.owner,
    grain: options.grain,
    applies: options.applies ?? 'always',
    evidence: options.evidence ?? DEFAULT_EVIDENCE[leafClass],
    freshness: options.freshness ?? null,
    upstream: options.upstream ?? [],
    missing: options.missing ?? DEFAULT_MISSING[leafClass],
    dimensions: options.dimensions ?? [],
    note: options.note ?? null,
  };
}

/** A proof block: present exactly when its value is not null (D-439). */
function proof(
  id: string,
  match: readonly string[],
  options: Omit<EntryOptions, 'applies' | 'missing' | 'evidence'>,
): CatalogEntry {
  return entry(id, 'collected', match, {
    ...options,
    applies: 'value_present',
    missing: 'absent_with_value',
    evidence: 'official_or_rule',
  });
}

const OFFICES = { owner: 'pipeline/s04-expand', grain: 'office' } as const;
const PAY = { owner: 'pipeline/s03-pay', grain: 'office' } as const;
const SCORE = { owner: 'worker/score', grain: 'office' } as const;
const TRACK = { owner: 'pipeline/s05-deadlines', grain: 'route' } as const;
const ELECTION = { owner: 'pipeline/s03-contests', grain: 'election' } as const;
const RESULT = { owner: 'pipeline/s07-results', grain: 'result' } as const;
const HOLDER = { owner: 'pipeline/s09-people', grain: 'tenure' } as const;
const PERSON = { owner: 'pipeline/s09-people', grain: 'person' } as const;
const CANDIDACY = { owner: 'pipeline/s08-filings', grain: 'candidacy' } as const;
const RECORDS = { owner: 'pipeline/records', grain: 'body_event' } as const;
const MONEY = { owner: 'pipeline/money', grain: 'filing_period' } as const;
const RUN = { owner: 'api/run', grain: 'declaration' } as const;
const VIEWER = { owner: 'api/offices', grain: 'viewer' } as const;

const OFFICE_ROOTS = ['OfficeSummary', 'OfficeDetail'] as const;

function onOffice(...locals: string[]): string[] {
  return OFFICE_ROOTS.flatMap((root) => locals.map((local) => `${root}#${local}`));
}

/** Every entry of the catalog, in a fixed order. */
export const CATALOG_ENTRIES: readonly CatalogEntry[] = Object.freeze([
  // ---------------------------------------------------------------------------------------------
  // Offices: identity, discovery and seats
  entry('office.keys', 'internal', onOffice('id', 'slug', 'officeTypeId', 'state'), {
    ...OFFICES,
    upstream: ['offices.slug', 'offices.office_type_id', 'offices.jurisdiction_key'],
    dimensions: ['discovery'],
  }),
  entry('office.title', 'collected', onOffice('title'), {
    ...OFFICES,
    upstream: ['offices.title'],
    missing: 'always_present',
    dimensions: ['discovery'],
  }),
  entry(
    'office.type',
    'derived',
    [...onOffice('level', 'electorate'), 'OfficeDetail#officeTypeName'],
    {
      owner: 'pipeline/s03-templates',
      grain: 'office',
      upstream: ['offices.office_type_id', 'data:office-types'],
      missing: 'always_present',
      freshness: 'reference',
      dimensions: ['discovery'],
    },
  ),
  entry('office.placeholder', 'derived', onOffice('placeholder'), {
    ...OFFICES,
    upstream: ['offices.placeholder'],
    missing: 'always_present',
    dimensions: ['discovery'],
    note: 'An office expected but not expanded; it holds no pay, fee, signatures or where-to-file.',
  }),
  entry('office.retired', 'internal', onOffice('retiredAt'), {
    owner: 'worker/load',
    grain: 'office',
    missing: 'null_not_applicable',
    dimensions: ['discovery'],
  }),
  entry('office.completeness', 'derived', onOffice('completeness'), {
    owner: 'pipeline/s10-derive',
    grain: 'office',
    upstream: ['formula:completeness'],
    freshness: 'reference',
  }),
  entry('office.outline', 'presentation', onOffice('outline.**'), {
    owner: 'api/offices',
    grain: 'district',
    upstream: ['districts.geom_hash'],
    missing: 'null_not_known',
  }),
  entry('office.seats', 'collected', onOffice('seats', 'bodySize', 'seatsUpNext'), {
    ...OFFICES,
    upstream: ['offices.seats', 'offices.body_size', 'offices.seats_up_next'],
    dimensions: ['discovery', 'holder'],
    note: 'Seat capacity; indistinguishable at-large seats are a pool, never numbered positions.',
  }),
  entry('office.terms', 'collected', ['OfficeDetail#termYears', 'OfficeDetail#termLimitTerms'], {
    ...OFFICES,
    upstream: ['offices.term_years', 'offices.term_limit_terms'],
    dimensions: ['run', 'holder'],
  }),
  entry('office.partisan', 'collected', [...onOffice('partisan'), 'OfficeDetail#partySelection'], {
    ...OFFICES,
    upstream: ['offices.partisan', 'offices.party_selection'],
    dimensions: ['run'],
  }),
  entry('office.electorate-count', 'collected', ['OfficeDetail#electorateCount'], {
    owner: 'pipeline/s07-registration',
    grain: 'office',
    upstream: ['offices.electorate'],
  }),
  proof('office.proof', ['OfficeSummary#fieldMeta.**', 'OfficeDetail#fieldMeta.**'], {
    ...OFFICES,
    upstream: ['offices.field_meta'],
  }),

  // Jurisdictions and districts
  entry('jurisdiction.keys', 'internal', ['JurisdictionRef#id'], {
    owner: 'pipeline/s01-base',
    grain: 'jurisdiction',
    upstream: ['jurisdictions.source_key'],
    dimensions: ['discovery'],
  }),
  entry(
    'jurisdiction.facts',
    'collected',
    ['JurisdictionRef#name', 'JurisdictionRef#kind', 'JurisdictionRef#state'],
    {
      owner: 'pipeline/s01-base',
      grain: 'jurisdiction',
      upstream: ['jurisdictions.name', 'jurisdictions.kind', 'jurisdictions.state'],
      missing: 'always_present',
      dimensions: ['discovery'],
    },
  ),
  entry(
    'jurisdiction.contact',
    'collected',
    ['JurisdictionRef#website', 'JurisdictionRef#timezone'],
    {
      owner: 'pipeline/s01-base',
      grain: 'jurisdiction',
      upstream: ['jurisdictions.website', 'jurisdictions.timezone'],
      dimensions: ['run'],
    },
  ),
  entry('district.keys', 'internal', ['DistrictRef#id', 'DistrictRef#tileId'], {
    owner: 'pipeline/s01-base',
    grain: 'district',
    upstream: ['districts.source_key'],
  }),
  entry('district.facts', 'collected', ['DistrictRef#name', 'DistrictRef#level'], {
    owner: 'pipeline/s01-base',
    grain: 'district',
    upstream: ['districts.name', 'districts.level'],
    missing: 'always_present',
    dimensions: ['discovery'],
  }),
  entry('district.geometry-quality', 'derived', ['DistrictRef#geometryQuality'], {
    owner: 'pipeline/s01-base',
    grain: 'district',
    upstream: ['districts.geometry_quality'],
    missing: 'always_present',
    note: 'A parent or approximate outline never asserts that an address is inside the district.',
  }),

  // Pay, time and the job
  entry(
    'office.pay',
    'collected',
    onOffice(
      'payAnnualCents',
      'payKind',
      'payAmountCents',
      'payPeriod',
      'payMaxCents',
      'payMaxPeriod',
      'payMaxAnnualCents',
    ),
    {
      ...PAY,
      upstream: [
        'offices.pay_annual_cents',
        'offices.pay_kind',
        'offices.pay_amount_cents',
        'offices.pay_period',
        'offices.pay_max_cents',
        'offices.pay_max_period',
        'offices.pay_max_annual_cents',
      ],
      note: 'A statutory maximum is never pay; an explicit unpaid role is a valid zero.',
    },
  ),
  entry('office.pay-note', 'collected', ['OfficeDetail#payChangeNote', 'OfficeDetail#benefits[]'], {
    ...PAY,
    upstream: ['offices.pay_change_note', 'offices.benefits'],
  }),
  entry(
    'office.pay-derived',
    'derived',
    ['OfficeDetail#termPayCents', 'OfficeDetail#effectiveHourlyCents'],
    {
      ...PAY,
      upstream: [
        'offices.pay_annual_cents',
        'offices.term_years',
        'offices.hours_per_week',
        'formula:pay',
      ],
      freshness: 'official_pages',
    },
  ),
  entry(
    'office.time',
    'collected',
    [...onOffice('hoursPerWeek', 'fullTime'), 'OfficeDetail#meetingTimes[]'],
    {
      owner: 'pipeline/s06-extract',
      grain: 'office',
      upstream: ['offices.hours_per_week', 'offices.full_time', 'offices.meeting_times'],
      note: 'A meeting length never establishes working hours.',
    },
  ),
  entry('office.fits-day-job', 'derived', onOffice('fitsDayJob'), {
    owner: 'pipeline/s06-extract',
    grain: 'office',
    upstream: ['offices.fits_day_job'],
  }),

  // Filing, office summary (a route reads its own track, never these)
  entry('office.filing-summary', 'collected', onOffice('filingFeeCents', 'signaturesRequired'), {
    owner: 'pipeline/s05-deadlines',
    grain: 'office',
    upstream: ['offices.filing_fee_cents', 'offices.signatures_required'],
    dimensions: ['run'],
    note: 'A summary across tracks; a route takes its fee and signatures from its own track.',
  }),
  entry('office.where-to-file', 'collected', ['OfficeDetail#whereToFile'], {
    owner: 'pipeline/s05-deadlines',
    grain: 'office',
    upstream: ['offices.where_to_file'],
    dimensions: ['run'],
  }),
  entry('office.eligibility', 'collected', ['OfficeDetail#eligibility[].**'], {
    owner: 'pipeline/s04-expand',
    grain: 'office',
    upstream: ['offices.eligibility'],
    dimensions: ['run'],
    note: 'Readiness describes the stated requirements, never a person’s own eligibility.',
  }),
  entry('office.filing-deadline', 'derived', ['LocalDeadline#**'], {
    owner: 'api/offices',
    grain: 'route',
    upstream: ['filing_tracks.closes_on', 'filing_tracks.closes_time', 'jurisdictions.timezone'],
    freshness: 'official_pages',
    dimensions: ['run'],
  }),
  entry('office.filing-status', 'derived', onOffice('filingStatus'), {
    owner: 'api/offices',
    grain: 'office',
    upstream: ['formula:filing-status', 'filing_tracks.opens_on', 'filing_tracks.closes_on'],
    freshness: 'official_pages',
    missing: 'always_present',
    dimensions: ['run'],
  }),
  entry('office.next-election', 'derived', onOffice('nextElection.**'), {
    owner: 'api/offices',
    grain: 'election',
    upstream: ['elections.election_date', 'elections.kind', 'elections.party'],
    freshness: 'official_pages',
    missing: 'null_not_known',
    dimensions: ['run'],
  }),

  // Budget, powers and issues
  entry('office.budget', 'collected', ['OfficeDetail#budget.cents', 'OfficeDetail#budget.year'], {
    owner: 'pipeline/s01-base',
    grain: 'jurisdiction',
    upstream: ['jurisdictions.budget_cents', 'jurisdictions.budget_year'],
    note: 'The jurisdiction’s budget, never one official’s spending authority.',
  }),
  proof('office.budget-proof', ['OfficeDetail#budget.meta'], {
    owner: 'pipeline/s01-base',
    grain: 'jurisdiction',
    upstream: ['jurisdictions.field_meta'],
  }),
  entry(
    'office.powers',
    'collected',
    [
      'OfficeDetail#powers[].powerId',
      'OfficeDetail#powers[].relevance',
      'OfficeDetail#powers[].quote',
      'OfficeDetail#powers[].sourceUrl',
      'OfficeDetail#powers[].confidence',
      'OfficeDetail#powers[].checkedAt',
    ],
    {
      owner: 'pipeline/s03-templates',
      grain: 'office',
      upstream: [
        'office_powers.power_id',
        'office_powers.relevance',
        'office_powers.quote',
        'office_powers.source_url',
        'office_powers.confidence',
        'office_powers.checked_at',
      ],
      freshness: 'official_pages',
      missing: 'empty_list_known',
      dimensions: ['holder'],
      note: 'A general default is marked by its confidence; shared authority is not direct authority.',
    },
  ),
  entry(
    'office.power-names',
    'presentation',
    [
      'OfficeDetail#powers[].name',
      'OfficeDetail#powers[].description',
      'OfficeDetail#powers[].issueIds[]',
    ],
    {
      owner: 'api/offices',
      grain: 'office',
      upstream: ['data:powers', 'data:issues'],
    },
  ),
  entry(
    'office.issues',
    'derived',
    [
      ...onOffice('issues[].**', 'headlineIssueId', 'impactIssueId', 'impactMode'),
      'OfficeDetail#issueRelevance[].**',
      'OfficeDetail#headlineIssue.**',
    ],
    {
      ...SCORE,
      upstream: ['office_powers.relevance', 'data:issues', 'formula:issue-selection'],
      freshness: 'reference',
      missing: 'always_present',
    },
  ),

  // Scores and estimates
  entry('office.impact', 'derived', [...onOffice('impact'), 'OfficeDetail#impactInputs.**'], {
    ...SCORE,
    upstream: ['formula:impact', 'districts.population', 'jurisdictions.population'],
    freshness: 'reference',
  }),
  entry(
    'office.ease',
    'derived',
    [...onOffice('ease', 'easeConfidence'), 'OfficeDetail#easeInputs[].**'],
    {
      ...SCORE,
      upstream: ['formula:ease'],
      freshness: 'reference',
      note: 'Each input keeps its source and whether it was known; a missing input is never a zero.',
    },
  ),
  entry('office.opportunity', 'derived', onOffice('opportunity'), {
    ...SCORE,
    upstream: ['formula:opportunity'],
    freshness: 'reference',
  }),
  entry(
    'office.pay-rank',
    'derived',
    ['PaySort#cents', 'PaySort#basis', 'OfficeDetail#rankInputs.payFactor'],
    {
      ...SCORE,
      upstream: [
        'offices.pay_annual_cents',
        'offices.pay_kind',
        'offices.pay_max_annual_cents',
        'formula:pay-rank',
      ],
      freshness: 'official_pages',
      note: 'A statutory maximum stands in only where pay is not known, and is always marked up_to.',
    },
  ),
  entry(
    'office.overall',
    'derived',
    [
      ...onOffice('overall'),
      'OfficeDetail#rankInputs.relevanceBasis',
      'OfficeDetail#rankInputs.confidenceFactor',
    ],
    {
      ...SCORE,
      upstream: ['formula:overall', 'formula:opportunity', 'formula:relevance-confidence'],
      freshness: 'reference',
      note: 'Pay and relevance confidence enter the combined rank only, never Impact or Ease.',
    },
  ),
  entry(
    'office.votes',
    'derived',
    [
      ...onOffice('votesToWin', 'votesLow', 'votesHigh', 'votesEstimated'),
      'OfficeDetail#votesBasis',
      'OfficeDetail#decidedIn',
      'OfficeDetail#rankInputs.turnout.**',
      'OfficeDetail#rankInputs.retentionOnly',
    ],
    {
      owner: 'pipeline/s10-derive',
      grain: 'office',
      upstream: ['results.total_votes', 'districts.population_18', 'formula:votes-to-win'],
      evidence: 'estimate_labeled',
      freshness: 'results',
      dimensions: ['run'],
      note: 'An estimate is shown as one and never satisfies an official requirement.',
    },
  ),
  entry('office.lean', 'derived', ['OfficeDetail#lean.**', 'OfficeDetail#entrenched'], {
    owner: 'pipeline/s11-lean',
    grain: 'district',
    upstream: ['districts.lean', 'districts.lean_basis'],
    evidence: 'estimate_labeled',
  }),
  entry(
    'office.cost',
    'derived',
    [...onOffice('costToRunCents'), 'OfficeDetail#effort.**', 'RunPlan#costToRun.effort.**'],
    {
      ...SCORE,
      upstream: ['formula:effort', 'offices.filing_fee_cents'],
      evidence: 'estimate_labeled',
      freshness: 'reference',
      dimensions: ['run'],
      note: 'Modeled costs are kept apart from fixed charges.',
    },
  ),
  entry('office.board-control', 'derived', ['OfficeDetail#boardControl.**'], {
    ...SCORE,
    upstream: [
      'officeholders.person_key',
      'people.party',
      'offices.body_size',
      'formula:board-control',
    ],
    freshness: 'holders',
    dimensions: ['holder'],
    note: 'A body’s majority is not its quorum; a nonpartisan seat is not a personal affiliation.',
  }),
  entry('office.open-seat', 'derived', onOffice('openSeat'), {
    ...HOLDER,
    upstream: [
      'officeholders.term_limited',
      'officeholders.not_running',
      'offices.vacant_seats_up_next',
    ],
    dimensions: ['holder'],
    note: 'Silence is never a vacancy.',
  }),
  entry('office.changed', 'internal', ['OfficeDetail#changedAt'], {
    owner: 'worker/load',
    grain: 'office',
  }),

  // Viewer flags
  entry('office.viewer', 'first_party', onOffice('viewer.**'), { ...VIEWER, applies: 'signed_in' }),

  // ---------------------------------------------------------------------------------------------
  // Elections and filing tracks
  entry('election.keys', 'internal', ['ElectionView#id', 'ElectionView#officeId'], {
    ...ELECTION,
    upstream: ['elections.source_key', 'elections.office_key'],
  }),
  entry(
    'election.facts',
    'collected',
    [
      'ElectionView#electionDate',
      'ElectionView#kind',
      'ElectionView#party',
      'ElectionView#turnoutClass',
    ],
    {
      ...ELECTION,
      upstream: [
        'elections.election_date',
        'elections.kind',
        'elections.party',
        'elections.turnout_class',
      ],
      applies: 'has_election',
      missing: 'always_present',
      dimensions: ['run'],
      note: 'A cycle inference stays a lead until a source states the election.',
    },
  ),
  proof('election.date-proof', ['ElectionView#electionDateMeta'], {
    ...ELECTION,
    upstream: ['elections.field_meta'],
    dimensions: ['run'],
  }),
  entry(
    'election.filing-summary',
    'derived',
    [
      'ElectionView#filingOpens',
      'ElectionView#petitionDue',
      'ElectionView#deadlineBasis',
      'ElectionView#filingStatus',
    ],
    {
      owner: 'api/offices',
      grain: 'election',
      upstream: ['filing_tracks.opens_on', 'filing_tracks.petition_due', 'filing_tracks.basis'],
      dimensions: ['run'],
      note: 'A summary across the election’s tracks; never combined into one route.',
    },
  ),
  entry(
    'election.deadline-conflict',
    'collected',
    ['ElectionView#deadlineConflict[].**', 'RunPlan#deadlineConflict[].**'],
    {
      ...TRACK,
      grain: 'election',
      upstream: ['elections.deadline_conflict'],
      evidence: 'official_or_rule',
      missing: 'null_not_applicable',
      dimensions: ['run'],
      note: 'An unresolved conflict pauses precise alerts.',
    },
  ),
  entry('election.candidates-count', 'derived', ['ElectionView#candidatesCount'], {
    ...CANDIDACY,
    grain: 'election',
    upstream: ['filings:candidacies'],
    freshness: 'registrations',
    missing: 'always_present',
    dimensions: ['support'],
    note: 'Zero candidates is not the same as an unknown candidate list.',
  }),
  entry('track.keys', 'internal', ['FilingTrack#id'], {
    ...TRACK,
    upstream: ['filing_tracks.source_key'],
  }),
  entry('track.kind', 'collected', ['FilingTrack#track'], {
    ...TRACK,
    upstream: ['filing_tracks.track'],
    applies: 'has_track',
    missing: 'always_present',
    dimensions: ['run'],
  }),
  entry(
    'track.dates',
    'collected',
    ['FilingTrack#opensOn', 'FilingTrack#closesOn', 'FilingTrack#closesTime'],
    {
      ...TRACK,
      upstream: ['filing_tracks.opens_on', 'filing_tracks.closes_on', 'filing_tracks.closes_time'],
      evidence: 'official_or_rule',
      applies: 'has_track',
      dimensions: ['run'],
      note: 'A closing hour is null unless a source states it.',
    },
  ),
  entry(
    'track.petition',
    'collected',
    ['FilingTrack#petitionOpens', 'FilingTrack#petitionDue', 'FilingTrack#signatures'],
    {
      ...TRACK,
      upstream: [
        'filing_tracks.petition_opens',
        'filing_tracks.petition_due',
        'filing_tracks.signatures',
      ],
      evidence: 'official_or_rule',
      applies: 'petition_track',
      dimensions: ['run'],
    },
  ),
  entry('track.fee', 'collected', ['FilingTrack#feeCents'], {
    ...TRACK,
    upstream: ['filing_tracks.fee_cents'],
    applies: 'has_track',
    dimensions: ['run'],
    note: 'A sourced zero fee is a value.',
  }),
  entry('track.where-to-file', 'collected', ['FilingTrack#whereToFile'], {
    ...TRACK,
    upstream: ['filing_tracks.where_to_file'],
    applies: 'has_track',
    dimensions: ['run'],
  }),
  entry(
    'track.proof',
    'collected',
    [
      'FilingTrack#sourceUrl',
      'FilingTrack#quote',
      'FilingTrack#ruleCitation',
      'FilingTrack#confidence',
      'FilingTrack#checkedAt',
    ],
    {
      ...TRACK,
      upstream: [
        'filing_tracks.source_url',
        'filing_tracks.quote',
        'filing_tracks.rule_citation',
        'filing_tracks.confidence',
        'filing_tracks.checked_at',
      ],
      evidence: 'official_or_rule',
      applies: 'has_track',
      dimensions: ['run'],
    },
  ),
  entry('track.basis', 'derived', ['FilingTrack#basis'], {
    ...TRACK,
    upstream: ['filing_tracks.basis'],
    missing: 'always_present',
    dimensions: ['run'],
  }),
  entry('track.timezone', 'derived', ['FilingTrack#timezone'], {
    ...TRACK,
    upstream: ['jurisdictions.timezone', 'data:timezones'],
    freshness: 'reference',
    dimensions: ['run'],
  }),
  proof('track.field-proof', ['FilingTrack#fieldMeta.**'], {
    ...TRACK,
    upstream: ['filing_tracks.field_meta'],
    dimensions: ['run'],
  }),
  entry('track.method', 'proposed', ['FilingTrack#method'], {
    ...TRACK,
    applies: 'has_track',
    dimensions: ['run'],
    note: 'How a route is filed: in person, by mail or through an online portal. No field states it yet.',
  }),
  entry('finance.reports', 'collected', ['FinanceReportView#**'], {
    owner: 'pipeline/s05-finance-reports',
    grain: 'filing_period',
    upstream: ['rules:finance-report-deadlines'],
    freshness: 'official_pages',
    applies: 'post_filing',
    missing: 'empty_list_known',
    dimensions: ['run'],
    note: 'A post-filing obligation, kept apart from the route.',
  }),

  // Results and electors
  entry('result.keys', 'internal', ['ResultView#id', 'OfficeLastResult#resultId'], {
    ...RESULT,
    upstream: ['results.source_key'],
  }),
  entry(
    'result.facts',
    'collected',
    [
      'ResultView#electionDate',
      'ResultView#kind',
      'ResultView#party',
      'ResultView#turnoutClass',
      'ResultView#totalVotes',
      'ResultView#winnerVotes',
      'ResultView#marginVotes',
      'ResultView#contested',
      'ResultView#certified',
      'ResultView#sourceUrl',
      'ResultView#checkedAt',
      'ResultView#candidates[].**',
      'OfficeLastResult#electionDate',
      'OfficeLastResult#totalVotes',
      'OfficeLastResult#winnerVotes',
      'OfficeLastResult#marginVotes',
      'OfficeLastResult#contested',
      'OfficeLastResult#certified',
      'OfficeLastResult#sourceUrl',
      'OfficeLastResult#checkedAt',
    ],
    {
      ...RESULT,
      upstream: [
        'results.election_date',
        'results.kind',
        'results.party',
        'results.turnout_class',
        'results.total_votes',
        'results.winner_votes',
        'results.margin_votes',
        'results.contested',
        'results.certified',
        'results.candidates',
        'results.source_url',
        'results.checked_at',
      ],
      applies: 'has_result',
      dimensions: ['holder'],
      note: 'No contest, suppressed totals and zero are different; an uncertified total is provisional.',
    },
  ),
  entry(
    'result.retention',
    'collected',
    [
      'ResultView#retention.yesVotes',
      'ResultView#retention.noVotes',
      'ResultView#retention.retained',
    ],
    {
      ...RESULT,
      upstream: ['results.yes_votes', 'results.no_votes', 'results.retained'],
      applies: 'kind_retention',
      missing: 'null_not_applicable',
      dimensions: ['holder'],
    },
  ),
  entry(
    'result.rates',
    'derived',
    [
      'ResultView#turnoutPct',
      'ResultView#retention.yesPct',
      'OfficeLastResult#marginPoints',
      'OfficeLastResult#turnoutRate',
    ],
    {
      ...RESULT,
      upstream: [
        'results.total_votes',
        'results.margin_votes',
        'results.yes_votes',
        'formula:rounding',
      ],
      applies: 'has_result',
    },
  ),
  entry(
    'result.turnout-basis',
    'collected',
    [
      'OfficeLastResult#turnoutBasis',
      'OfficeLastResult#turnoutDenominator',
      'OfficeLastResult#turnoutAsOf',
      'OfficeLastResult#turnoutPopulationYear',
      'OfficeLastResult#turnoutSourceUrl',
      'OfficeLastResult#turnoutConflict.**',
    ],
    {
      owner: 'pipeline/s07-registration',
      grain: 'result',
      upstream: [
        'district_registrations.registered',
        'district_registrations.as_of',
        'district_registrations.basis',
        'district_registrations.source_url',
        'districts.population_18',
      ],
      freshness: 'registrations',
      applies: 'has_result',
      note: 'Turnout uses ballots over a stated denominator; differing counts keep their bases.',
    },
  ),
  entry('elector.keys', 'internal', ['ElectorContestView#id'], {
    owner: 'pipeline/presidency',
    grain: 'result',
    upstream: ['elector_contests.source_key'],
  }),
  entry(
    'elector.facts',
    'collected',
    [
      'ElectorContestView#electionDate',
      'ElectorContestView#state',
      'ElectorContestView#unit',
      'ElectorContestView#allocation',
      'ElectorContestView#electoralVotes',
      'ElectorContestView#totalVotes',
      'ElectorContestView#marginVotes',
      'ElectorContestView#candidates[].**',
      'ElectorContestView#certified',
      'ElectorContestView#sourceUrl',
      'ElectorContestView#checkedAt',
    ],
    {
      owner: 'pipeline/presidency',
      grain: 'result',
      upstream: [
        'elector_contests.election_date',
        'elector_contests.state',
        'elector_contests.unit',
        'elector_contests.allocation',
        'elector_contests.electoral_votes',
        'elector_contests.total_votes',
        'elector_contests.margin_votes',
        'elector_contests.candidates',
        'elector_contests.certified',
        'elector_contests.source_url',
        'elector_contests.checked_at',
      ],
      freshness: 'results',
      applies: 'national_office',
      missing: 'null_not_applicable',
      note: 'Pledged and counted electors are different counts.',
    },
  ),
  entry('elector.margin-points', 'derived', ['ElectorContestView#marginPoints'], {
    owner: 'pipeline/presidency',
    grain: 'result',
    upstream: ['elector_contests.margin_votes', 'elector_contests.total_votes', 'formula:rounding'],
    freshness: 'results',
    applies: 'national_office',
  }),
  proof('elector.proof', ['ElectorContestView#fieldMeta.**'], {
    owner: 'pipeline/presidency',
    grain: 'result',
    upstream: ['elector_contests.field_meta'],
    freshness: 'results',
  }),
  entry('elector.summary', 'derived', ['ElectoralSummary#**'], {
    owner: 'api/offices',
    grain: 'office',
    upstream: [
      'elector_contests.electoral_votes',
      'data:electoral-votes',
      'formula:electoral-votes-to-win',
    ],
    freshness: 'results',
    applies: 'national_office',
    missing: 'null_not_applicable',
  }),

  // ---------------------------------------------------------------------------------------------
  // Holders and people
  entry(
    'holder.tenure',
    'collected',
    [
      'OfficeDetail#officeholders[].seatLabel',
      'OfficeDetail#officeholders[].since',
      'OfficeDetail#officeholders[].termEnd',
      'OfficeDetail#officeholders[].seatUpNext',
      'OfficeDetail#officeholders[].termLimited',
      'OfficeDetail#officeholders[].notRunning',
      ...onOffice('featuredHolderSince', 'featuredHolderTermEnd'),
    ],
    {
      ...HOLDER,
      upstream: [
        'officeholders.seat_label',
        'officeholders.since',
        'officeholders.term_end',
        'officeholders.seat_up_next',
        'officeholders.term_limited',
        'officeholders.not_running',
      ],
      applies: 'has_holder',
      dimensions: ['holder'],
      note: 'The office and tenure are matched before the person; a certified winner may never take office.',
    },
  ),
  proof('holder.proof', ['OfficeDetail#officeholders[].fieldMeta.**'], {
    ...HOLDER,
    upstream: ['officeholders.field_meta'],
    dimensions: ['holder'],
  }),
  entry(
    'holder.cash',
    'collected',
    [
      'OfficeDetail#officeholders[].cashOnHandCents',
      'OfficeDetail#officeholders[].cashAsOf',
      'OfficeDetail#officeholders[].cashSourceUrl',
    ],
    {
      ...HOLDER,
      owner: 'pipeline/s07-money',
      upstream: [
        'officeholders.cash_on_hand_cents',
        'officeholders.cash_as_of',
        'officeholders.cash_source_url',
      ],
      applies: 'has_holder',
      dimensions: ['funding'],
      note: 'Cash is a balance on a date, never a total raised.',
    },
  ),
  entry(
    'holder.record-pointer',
    'derived',
    ['OfficeDetail#officeholders[].recordPointer.**', 'OfficeCandidateView#recordPointer.**'],
    {
      owner: 'api/records',
      grain: 'tenure',
      upstream: ['records:roll-calls', 'records:bodies'],
      freshness: 'votes_state',
      applies: 'record_shown',
      evidence: 'official_source',
      missing: 'null_withheld',
      dimensions: ['record'],
      note: 'Null while the person’s current body is not shown directed, even when votes exist.',
    },
  ),
  entry('holder.positions', 'derived', ['PersonPosition#**'], {
    owner: 'api/records',
    grain: 'tenure',
    upstream: ['records:roll-calls', 'records:bodies', 'records:labels'],
    freshness: 'votes_state',
    applies: 'record_shown',
    evidence: 'official_source',
    missing: 'null_withheld',
    dimensions: ['record'],
    note: 'Null while the person’s Record section does not show; a model summary only while every item it cites shows.',
  }),
  entry(
    'holder.funding-pointer',
    'derived',
    [
      'OfficeDetail#officeholders[].fundingPointer.**',
      'OfficeCandidateView#fundingPointer.**',
      'PersonDetail#funding.**',
    ],
    {
      owner: 'api/funding',
      grain: 'tenure',
      upstream: ['money:periods', 'money:coverage'],
      freshness: 'money',
      applies: 'funding_shown',
      evidence: 'official_source',
      missing: 'null_withheld',
      dimensions: ['funding'],
      note: 'Null while Funding does not show for the period, even when filings exist.',
    },
  ),
  entry(
    'person.keys',
    'internal',
    ['PersonSummary#id', 'PersonSummary#slug', 'PersonSummary#retiredAt'],
    {
      ...PERSON,
      upstream: ['people.source_key', 'people.slug'],
    },
  ),
  entry('person.name', 'collected', ['PersonSummary#name', 'PersonSummary#rosterOnly'], {
    ...PERSON,
    upstream: ['people.name', 'people.roster_only'],
    missing: 'always_present',
    dimensions: ['holder'],
  }),
  entry('person.party', 'collected', ['PersonSummary#party'], {
    ...PERSON,
    upstream: ['people.party'],
    dimensions: ['holder'],
  }),
  proof('person.party-proof', ['PersonDetail#fieldMeta.**'], {
    ...PERSON,
    upstream: ['people.field_meta'],
  }),
  entry('person.party-label', 'derived', ['PartyLabel#**'], {
    owner: 'api/people',
    grain: 'tenure',
    upstream: ['people.party', 'data:parties', 'formula:party-label'],
    freshness: 'holders',
    missing: 'always_present',
    dimensions: ['holder'],
  }),
  entry(
    'person.photo',
    'collected',
    [
      'PersonSummary#photo',
      'PersonSummary#photoCredit',
      'PersonDetail#photoLicense',
      'PersonDetail#photoSourceUrl',
      'PersonDetail#photoSource',
    ],
    {
      ...PERSON,
      upstream: ['people.photo'],
      freshness: 'reference',
      note: 'A photo shows only with its rights recorded.',
    },
  ),
  entry('person.claimed', 'first_party', ['PersonSummary#claimed', 'PersonDetail#claimedBy'], {
    owner: 'api/people',
    grain: 'person',
    note: 'Claim state is app-owned.',
  }),
  entry('person.viewer', 'first_party', ['PersonSummary#viewer.**', 'PersonDetail#viewer.**'], {
    owner: 'api/people',
    grain: 'viewer',
    applies: 'signed_in',
  }),
  entry('person.origin', 'internal', ['PersonDetail#origin'], {
    ...PERSON,
    upstream: ['people.origin'],
    missing: 'null_not_known',
  }),
  entry('person.website', 'collected', ['PersonDetail#website'], {
    ...PERSON,
    upstream: ['people.website'],
    dimensions: ['support'],
  }),
  entry(
    'person.campaign-urls',
    'derived',
    ['PersonDetail#donateUrl', 'PersonDetail#volunteerUrl'],
    {
      owner: 'api/people',
      grain: 'person',
      upstream: ['filings:campaign_links'],
      freshness: 'reference',
      applies: 'candidate_tools_on',
      missing: 'null_withheld',
      dimensions: ['support'],
    },
  ),
  entry('person.pending-links', 'first_party', ['PersonDetail#pendingLinks.**'], {
    owner: 'api/people',
    grain: 'person',
    applies: 'declaration_owner',
    missing: 'null_not_applicable',
  }),
  entry('person.seats', 'collected', ['PersonDetail#seats[].**'], {
    ...HOLDER,
    upstream: [
      'officeholders.seat_label',
      'officeholders.since',
      'officeholders.until',
      'officeholders.term_end',
    ],
    missing: 'empty_list_known',
    dimensions: ['holder'],
  }),
  entry('person.record-summary', 'derived', ['PersonDetail#record.**'], {
    owner: 'api/records',
    grain: 'person',
    upstream: ['records:roll-calls', 'records:bodies'],
    freshness: 'votes_state',
    applies: 'record_shown',
    evidence: 'official_source',
    missing: 'null_withheld',
    dimensions: ['record'],
  }),
  entry('person.social', 'first_party', ['PersonDetail#followerCount', 'PersonDetail#help.**'], {
    owner: 'api/people',
    grain: 'person',
    note: 'Outside the public collection denominator.',
  }),
  entry('person.tools', 'internal', ['PersonDetail#tools.**'], {
    owner: 'api/people',
    grain: 'person',
    note: 'Feature switches read at request time.',
  }),
  entry('office-ref', 'derived', ['OfficeRef#**'], {
    owner: 'api/offices',
    grain: 'office',
    upstream: ['offices.slug', 'offices.title', 'jurisdictions.name'],
    freshness: 'official_pages',
    missing: 'always_present',
  }),

  // Candidacies and support
  entry('candidacy.keys', 'internal', ['CandidacyView#id', 'CandidacyView#electionId'], {
    ...CANDIDACY,
    upstream: ['filings:candidacies'],
    freshness: 'registrations',
  }),
  entry(
    'candidacy.facts',
    'collected',
    [
      'CandidacyView#electionDate',
      'CandidacyView#electionKind',
      'CandidacyView#electionParty',
      'CandidacyView#party',
      'CandidacyView#status',
      'CandidacyView#statusHistory[].**',
      'CandidacyView#filedOn',
      'CandidacyView#sourceUrl',
    ],
    {
      ...CANDIDACY,
      upstream: ['filings:candidacies'],
      freshness: 'registrations',
      dimensions: ['support'],
      note: 'A declaration, a committee registration and ballot status are three different events.',
    },
  ),
  entry('candidacy.links', 'collected', ['CampaignLinkView#**'], {
    ...CANDIDACY,
    upstream: ['filings:campaign_links'],
    freshness: 'reference',
    applies: 'candidate_tools_on',
    missing: 'empty_list_known',
    dimensions: ['support'],
    note: 'Donate and volunteer show only where candidate tools are on; the API never fetches them.',
  }),
  entry('candidacy.count', 'derived', ['OfficeDetail#candidatesCount'], {
    ...CANDIDACY,
    grain: 'office',
    upstream: ['filings:candidacies'],
    freshness: 'registrations',
    missing: 'always_present',
    dimensions: ['support'],
  }),
  entry(
    'declaration.public',
    'first_party',
    ['PublicDeclarationView#**', 'OfficeDetail#declaredRunnersCount', 'UserSummary#**'],
    {
      owner: 'api/run',
      grain: 'declaration',
      note: 'A declaration in the app is never an election status.',
    },
  ),

  // ---------------------------------------------------------------------------------------------
  // Explore, search and the map
  entry('search.response', 'internal', ['SearchResult#searchId'], {
    owner: 'api/search',
    grain: 'response',
    missing: 'null_not_known',
  }),
  entry(
    'search.match',
    'derived',
    ['SearchResult#intent', 'SearchResult#powers[].**', 'OfficeSearchItem#**'],
    {
      owner: 'api/search',
      grain: 'response',
      upstream: ['data:powers', 'data:power-phrases', 'data:search-synonyms'],
      freshness: 'reference',
    },
  ),
  entry('map.meta', 'presentation', ['MapMeta#**'], { owner: 'api/map', grain: 'response' }),
  entry('map.coverage', 'derived', ['Coverage#**'], {
    owner: 'api/map',
    grain: 'response',
    upstream: ['worker:loaded-states'],
    freshness: 'reference',
    missing: 'empty_list_known',
    dimensions: ['discovery'],
    note: 'Loaded states, not complete ones.',
  }),

  // ---------------------------------------------------------------------------------------------
  // Run plan, forms and declarations
  entry(
    'run.declaration',
    'first_party',
    [
      'RunPlan#declarationId',
      'RunPlan#ballotLine',
      'RunPlan#filed',
      'RunPlan#petition.collected',
      'RunPlan#petition.updatedAt',
      'DeclarationView#**',
    ],
    {
      ...RUN,
      applies: 'declaration_owner',
      note: 'Signed forms and petition progress stay private.',
    },
  ),
  entry('run.generated', 'internal', ['RunPlan#generatedAt'], RUN),
  entry('run.state', 'derived', ['RunPlan#state', 'RunPlan#phase', 'RunPlan#lowestConfidence'], {
    ...RUN,
    upstream: ['offices.jurisdiction_key', 'formula:filing-status'],
    freshness: 'official_pages',
    missing: 'always_present',
    dimensions: ['run'],
  }),
  entry('run.ballot-lines', 'derived', ['RunPlan#ballotLineOptions[].**'], {
    ...RUN,
    grain: 'route',
    upstream: ['filing_tracks.track', 'formula:ballot-select'],
    freshness: 'official_pages',
    missing: 'empty_list_known',
    dimensions: ['run'],
  }),
  entry('run.eligibility', 'collected', ['RunPlan#eligibility.checks[].**'], {
    owner: 'pipeline/s04-expand',
    grain: 'office',
    upstream: ['offices.eligibility'],
    dimensions: ['run'],
  }),
  entry('run.hatch-act', 'derived', ['RunPlan#eligibility.hatchActNotice'], {
    owner: 'rules',
    grain: 'office',
    upstream: ['rules:hatch-act'],
    freshness: 'reference',
    missing: 'always_present',
    dimensions: ['run'],
  }),
  entry(
    'run.sourced-values',
    'collected',
    [
      'RunPlan#whereToFile.value',
      'RunPlan#fee.value',
      'RunPlan#signatures.required.value',
      'RunPlan#petition.required',
      'RunPlan#costToRun.filingFeeCents',
    ],
    {
      ...TRACK,
      upstream: [
        'filing_tracks.where_to_file',
        'filing_tracks.fee_cents',
        'filing_tracks.signatures',
        'offices.where_to_file',
      ],
      dimensions: ['run'],
    },
  ),
  proof(
    'run.sourced-proof',
    ['RunPlan#whereToFile.meta', 'RunPlan#fee.meta', 'RunPlan#signatures.required.meta'],
    {
      ...TRACK,
      upstream: ['filing_tracks.field_meta', 'offices.field_meta'],
      dimensions: ['run'],
    },
  ),
  entry(
    'run.sheets',
    'derived',
    [
      'RunPlan#signatures.rowsPerSheet',
      'RunPlan#signatures.sheetsToPrint',
      'FormView#sheetsToPrint',
    ],
    {
      owner: 'api/forms',
      grain: 'route',
      upstream: ['forms.field_map', 'filing_tracks.signatures'],
      freshness: 'official_pages',
      applies: 'petition_track',
      dimensions: ['run'],
    },
  ),
  entry(
    'run.template-costs',
    'collected',
    [
      'RunPlan#costToRun.notarizationCents',
      'RunPlan#costToRun.requiredAdsCents',
      'RunPlan#costToRun.campaignFundsChildcare.**',
    ],
    {
      owner: 'rules',
      grain: 'office',
      upstream: ['rules:run-plan-template'],
      evidence: 'official_or_rule',
      freshness: 'reference',
      dimensions: ['run'],
      note: 'Fixed charges a rule states, kept apart from modeled costs.',
    },
  ),
  entry('run.win-number', 'derived', ['RunPlan#winNumber.**'], {
    owner: 'pipeline/s10-derive',
    grain: 'office',
    upstream: ['formula:votes-to-win'],
    evidence: 'estimate_labeled',
    freshness: 'results',
  }),
  entry('run.training', 'collected', ['RunPlan#trainingLinks[].**'], {
    owner: 'api/run',
    grain: 'office',
    upstream: ['data:training'],
    freshness: 'reference',
    missing: 'empty_list_known',
    dimensions: ['run'],
  }),
  entry('run.notice', 'presentation', ['RunPlan#noticeKey'], RUN),
  entry(
    'run.steps',
    'derived',
    [
      'RunPlanStep#id',
      'RunPlanStep#order',
      'RunPlanStep#passed',
      'RunPlanStep#formKinds[]',
      'RunPlanStep#deadlineSource.field',
    ],
    {
      owner: 'rules',
      grain: 'route',
      upstream: ['rules:run-steps'],
      freshness: 'official_pages',
      missing: 'always_present',
      dimensions: ['run'],
      note: 'Legally required pre-filing steps are part of the route.',
    },
  ),
  proof('run.step-proof', ['RunPlanStep#deadlineSource.meta'], {
    ...TRACK,
    upstream: ['filing_tracks.field_meta', 'elections.field_meta'],
    dimensions: ['run'],
  }),
  entry('run.step-note', 'collected', ['RunPlanStep#note.**'], {
    owner: 'rules',
    grain: 'route',
    upstream: ['rules:run-plan-template'],
    evidence: 'official_or_rule',
    freshness: 'official_pages',
    missing: 'null_not_applicable',
    dimensions: ['run'],
  }),
  entry('run.step-progress', 'first_party', ['RunPlanStep#done', 'RunPlanStep#doneAt'], {
    ...RUN,
    applies: 'declaration_owner',
  }),
  entry('form.keys', 'internal', ['FormView#id', 'FormView#preparedOn', 'FormView#file.**'], {
    owner: 'api/forms',
    grain: 'route',
    note: 'The prepared copy in the app’s store; its address is signed per request.',
  }),
  entry(
    'form.facts',
    'collected',
    [
      'FormView#kind',
      'FormView#title',
      'FormView#status',
      'FormView#checkByHand',
      'FormView#sourceUrl',
      'FormView#checkedAt',
      'FormView#sha256',
      'FormView#ballotLine',
      'FormView#jurisdictionId',
      'FormView#officeTypeId',
    ],
    {
      owner: 'pipeline/s12-forms',
      grain: 'route',
      upstream: [
        'forms.kind',
        'forms.title',
        'forms.status',
        'forms.check_by_hand',
        'forms.source_url',
        'forms.checked_at',
        'forms.sha256',
        'forms.ballot_line',
        'forms.jurisdiction_key',
        'forms.office_type_id',
      ],
      freshness: 'official_pages',
      missing: 'always_present',
      dimensions: ['run'],
      note: 'A form matches state, jurisdiction, office type, track and ballot line, and its edition.',
    },
  ),
  entry('form.field-map', 'collected', ['FormView#fieldMap.**'], {
    owner: 'pipeline/s12-forms',
    grain: 'route',
    upstream: ['forms.field_map'],
    freshness: 'official_pages',
    dimensions: ['run'],
  }),

  // ---------------------------------------------------------------------------------------------
  // Record
  entry('record.person', 'derived', ['PersonRecord#coverage', 'PersonRecord#minutesUrl'], {
    ...RECORDS,
    grain: 'person',
    upstream: ['records:bodies', 'records:coverage'],
    freshness: 'votes_state',
    missing: 'always_present',
    dimensions: ['record'],
  }),
  entry(
    'record.keys',
    'internal',
    [
      'PersonRecord#personId',
      'PersonService#personId',
      'PersonDocuments#personId',
      'ReportTarget#**',
    ],
    {
      ...RECORDS,
      grain: 'person',
    },
  ),
  entry(
    'record.links',
    'presentation',
    [
      'PersonRecord#itemUrl',
      'RecordTopic#votesHref',
      'RenderedLine#**',
      'CorrectionItem#subject.href',
    ],
    {
      owner: 'api/records',
      grain: 'response',
    },
  ),
  entry('record.bodies', 'derived', ['RecordBodyView#**', 'RecordCoverage#bodies[].**'], {
    ...RECORDS,
    upstream: ['records:bodies', 'records:coverage'],
    freshness: 'votes_state',
    missing: 'empty_list_known',
    dimensions: ['record'],
    note: 'An unsupported body is counted, never treated as a missed vote.',
  }),
  entry(
    'record.topics',
    'derived',
    [
      'RecordTopic#issueId',
      'RecordTopic#largerCount',
      'RecordTopic#listedCount',
      'RecordTopic#topicName',
      'FamilyClaim#**',
      'TopicMoneyLine#**',
    ],
    {
      ...RECORDS,
      grain: 'topic',
      upstream: ['records:labels', 'records:claims', 'data:rubric'],
      freshness: 'votes_state',
      dimensions: ['record'],
      note: 'A direction comes only from an approved label; a missing direction is never guessed.',
    },
  ),
  entry(
    'record.votes',
    'collected',
    [
      'RecordVoteRow#bodyKey',
      'RecordVoteRow#bodyName',
      'RecordVoteRow#contest',
      'RecordVoteRow#counted',
      'RecordVoteRow#date',
      'RecordVoteRow#kind',
      'RecordVoteRow#measure.**',
      'RecordVoteRow#motion',
      'RecordVoteRow#notCountedReason',
      'RecordVoteRow#option',
      'RecordVoteRow#partyTallies[].**',
      'RecordVoteRow#readFrom',
      'RecordVoteRow#result',
      'RecordVoteRow#rollCallKey',
      'RecordVoteRow#sourceQuote',
      'RecordVoteRow#tallies.**',
      'RecordVoteRow#textChanged',
      'RecordVoteRow#links[].**',
      'ReceiptLink#**',
    ],
    {
      ...RECORDS,
      upstream: ['records:roll-calls', 'records:member-votes'],
      freshness: 'votes_state',
      dimensions: ['record'],
      note: 'Absent, excused, abstaining and voice votes are kept apart.',
    },
  ),
  entry('record.vote-labels', 'derived', ['RecordVoteRow#label.**', 'RecordVoteRow#group'], {
    ...RECORDS,
    upstream: ['records:labels'],
    freshness: 'votes_state',
    missing: 'null_not_known',
    dimensions: ['record'],
  }),
  entry(
    'record.review-flags',
    'internal',
    [
      'RecordVoteRow#underReview',
      'RecordVoteRow#itemUrl',
      'PersonQuote#underReview',
      'PersonDocument#underReview',
    ],
    {
      owner: 'api/records',
      grain: 'body_event',
      note: 'Dispute and hold state is app-owned and authoritative at every read.',
    },
  ),
  entry(
    'record.measures',
    'collected',
    [
      'MeasureDetail#bodyKey',
      'MeasureDetail#bodyName',
      'MeasureDetail#identifier',
      'MeasureDetail#key',
      'MeasureDetail#session',
      'MeasureDetail#slug',
      'MeasureDetail#sourceUrl',
      'MeasureDetail#stage',
      'MeasureDetail#title',
      'MeasureDetail#versions[].**',
      'MeasureDetail#rollCalls[].**',
    ],
    {
      ...RECORDS,
      grain: 'measure',
      upstream: ['records:measures', 'records:roll-calls'],
      freshness: 'votes_state',
      dimensions: ['record'],
    },
  ),
  entry('record.measure-labels', 'derived', ['MeasureDetail#labels[].**'], {
    ...RECORDS,
    grain: 'measure',
    upstream: ['records:labels', 'data:rubric'],
    freshness: 'votes_state',
    missing: 'empty_list_known',
    dimensions: ['record'],
  }),
  entry('record.measure-link', 'presentation', ['MeasureDetail#itemUrl'], {
    owner: 'api/records',
    grain: 'response',
  }),
  entry('record.committees', 'collected', ['CommitteeSeatView#**'], {
    ...RECORDS,
    grain: 'tenure',
    upstream: ['records:committee-seats'],
    freshness: 'votes_state',
    missing: 'empty_list_known',
    dimensions: ['record'],
  }),
  entry('record.attendance', 'derived', ['AttendancePeriod#**'], {
    ...RECORDS,
    grain: 'tenure',
    upstream: ['records:roll-calls', 'records:member-votes'],
    freshness: 'votes_state',
    dimensions: ['record'],
    note: 'An executive is never scored as missing legislative votes.',
  }),
  entry('record.executive', 'collected', ['ExecutiveActionRow#**'], {
    ...RECORDS,
    upstream: ['records:executive-actions'],
    freshness: 'votes_state',
    missing: 'empty_list_known',
    dimensions: ['record'],
  }),
  entry(
    'record.quotes',
    'collected',
    [
      'PersonQuote#checkedOn',
      'PersonQuote#current',
      'PersonQuote#id',
      'PersonQuote#issueId',
      'PersonQuote#pageDate',
      'PersonQuote#quote',
      'PersonQuote#sourceDomain',
      'PersonQuote#sourceKind',
      'PersonQuote#sourceUrl',
      'PersonQuote#topicName',
    ],
    {
      ...RECORDS,
      grain: 'person',
      upstream: ['records:quotes'],
      freshness: 'official_pages',
      missing: 'empty_list_known',
      dimensions: ['record'],
      note: 'Exact words are kept apart from any reading of them.',
    },
  ),
  entry('record.quote-link', 'presentation', ['PersonQuote#itemUrl'], {
    owner: 'api/records',
    grain: 'response',
  }),
  entry(
    'record.documents',
    'collected',
    [
      'PersonDocuments#asOf',
      'PersonDocument#checkedAt',
      'PersonDocument#date',
      'PersonDocument#disposition',
      'PersonDocument#documentUrl',
      'PersonDocument#family',
      'PersonDocument#key',
      'PersonDocument#kind',
      'PersonDocument#publisher.**',
      'PersonDocument#quote',
      'PersonDocument#sourceUrl',
      'PersonDocument#title',
      'PersonDocument#year',
    ],
    {
      ...RECORDS,
      grain: 'person',
      upstream: ['records:documents'],
      freshness: 'official_pages',
      missing: 'empty_list_known',
      dimensions: ['record'],
      note: 'A complaint never implies an outcome.',
    },
  ),
  entry('record.replies', 'first_party', ['PersonReply#**'], {
    owner: 'api/records',
    grain: 'person',
    note: 'An in-app reply, kept apart from official words and outside the collection denominator.',
  }),
  entry(
    'record.corrections',
    'first_party',
    [
      'CorrectionItem#date',
      'CorrectionItem#id',
      'CorrectionItem#kind',
      'CorrectionItem#subject.key',
      'CorrectionItem#subject.kind',
      'CorrectionItem#subject.name',
      'CorrectionItem#targetType',
    ],
    {
      owner: 'api/records',
      grain: 'body_event',
      note: 'Corrections are carried to caches and derived values.',
    },
  ),

  // ---------------------------------------------------------------------------------------------
  // Funding
  entry(
    'funding.person',
    'derived',
    [
      'PersonMoney#coverage',
      'PersonMoney#defaultCycle',
      'PersonMoney#scope',
      'PersonMoney#scopes[]',
      'PersonMoney#seat.**',
      'MoneyPeriod#**',
      'MoneyGroup#**',
    ],
    {
      ...MONEY,
      upstream: ['money:periods', 'money:coverage'],
      freshness: 'money',
      dimensions: ['funding'],
      note: 'An uncovered period is never zero money.',
    },
  ),
  entry(
    'funding.person-facts',
    'collected',
    ['PersonMoney#name', 'PersonMoney#asFiled', 'PersonMoney#stateSiteUrl'],
    {
      ...MONEY,
      grain: 'person',
      upstream: ['money:entities'],
      freshness: 'money',
      dimensions: ['funding'],
    },
  ),
  entry(
    'funding.keys',
    'internal',
    ['PersonMoney#personId', 'MoneyRow#key', 'CommitteeDetail#key', 'StateLobbyingLine#key'],
    {
      ...MONEY,
    },
  ),
  entry(
    'funding.links',
    'presentation',
    [
      'PersonMoney#itemUrl',
      'MoneyRow#itemUrl',
      'CommitteeDetail#itemUrl',
      'CommitteeDetail#facts[].itemUrl',
      'CommitteeDetail#topics[].itemUrl',
      'TopicMoneyList#items[].itemUrl',
      'TopicMoneyList#nextCursor',
    ],
    {
      owner: 'api/funding',
      grain: 'response',
      missing: 'null_not_known',
    },
  ),
  entry(
    'funding.rows',
    'collected',
    [
      'MoneyRow#amountCents',
      'MoneyRow#channel',
      'MoneyRow#committee.**',
      'MoneyRow#count',
      'MoneyRow#cycle',
      'MoneyRow#election',
      'MoneyRow#filerStatus',
      'MoneyRow#recipientCommittee.**',
      'MoneyRow#recipientKind',
      'MoneyRow#through',
    ],
    {
      ...MONEY,
      upstream: ['money:rows'],
      freshness: 'money',
      dimensions: ['funding'],
      note: 'Independent spending is separate from direct receipts; amendments and transfers reconcile first.',
    },
  ),
  entry(
    'funding.row-flags',
    'derived',
    [
      'MoneyRow#smallGroup',
      'MoneyRow#underFloor',
      'MoneyRow#matchedByName',
      'MoneyRow#underReview',
    ],
    {
      ...MONEY,
      upstream: ['money:rows', 'formula:money-floors'],
      freshness: 'money',
      missing: 'always_present',
      dimensions: ['funding'],
      note: 'A private donor is never identified from aggregate data.',
    },
  ),
  entry(
    'funding.committee',
    'collected',
    [
      'CommitteeDetail#connectedOrganisation.**',
      'CommitteeDetail#fecId',
      'CommitteeDetail#fecKind.**',
      'CommitteeDetail#name',
      'CommitteeDetail#nameAsFiled',
      'CommitteeDetail#registrant.**',
      'CommitteeDetail#reported[].**',
      'CommitteeDetail#transfers[].**',
      'CommitteeDetail#stateLobbying[].**',
      'StateLobbyingLine#amountCents',
      'StateLobbyingLine#amountText',
      'StateLobbyingLine#benefitKind',
      'StateLobbyingLine#checkedAt',
      'StateLobbyingLine#employerName',
      'StateLobbyingLine#kind',
      'StateLobbyingLine#roleText',
      'StateLobbyingLine#sourceUrl',
      'StateLobbyingLine#year',
    ],
    {
      ...MONEY,
      grain: 'committee',
      upstream: ['money:committees', 'money:lobbying'],
      freshness: 'money',
      dimensions: ['funding'],
    },
  ),
  entry(
    'funding.committee-derived',
    'derived',
    [
      'CommitteeDetail#filers[].**',
      'CommitteeDetail#reach[].**',
      'CommitteeDetail#shownTotals[].**',
      'CommitteeDetail#topics[].basis',
      'CommitteeDetail#topics[].issueId',
      'CommitteeDetail#topics[].topicName',
      'CommitteeDetail#topics[].underReview',
    ],
    {
      ...MONEY,
      grain: 'committee',
      upstream: ['money:rows', 'money:topic-lists'],
      freshness: 'money',
      dimensions: ['funding'],
    },
  ),
  entry(
    'funding.sources',
    'derived',
    [
      'CommitteeDetail#sources[].**',
      'MoneySources#**',
      'MoneySourceBreakdown#**',
      'MoneySourceLine#**',
    ],
    {
      ...MONEY,
      upstream: ['money:category-breakdowns', 'data:donor-categories'],
      freshness: 'money',
      dimensions: ['funding'],
      note: 'A line never rests on fewer than five contributors, never names an individual and never maps a category to an issue.',
    },
  ),
  entry(
    'funding.topic-list',
    'derived',
    [
      'TopicMoneyList#counts.**',
      'TopicMoneyList#exclusions[]',
      'TopicMoneyList#issueId',
      'TopicMoneyList#items[].basis',
      'TopicMoneyList#items[].fecId',
      'TopicMoneyList#items[].key',
      'TopicMoneyList#items[].name',
      'TopicMoneyList#items[].reviewedOn',
      'TopicMoneyList#items[].underReview',
      'TopicMoneyList#scanTerms[]',
      'TopicMoneyList#subject',
      'TopicMoneyList#topicName',
    ],
    {
      ...MONEY,
      grain: 'topic',
      upstream: ['money:topic-lists', 'data:issues'],
      freshness: 'money',
      missing: 'empty_list_known',
      dimensions: ['funding'],
      note: 'A supported relationship is required; a vote motive is never inferred.',
    },
  ),
  entry('funding.topic-live', 'internal', ['TopicMoneyList#live'], {
    owner: 'api/funding',
    grain: 'topic',
    note: 'A feature switch read at request time.',
  }),
  entry('funding.method', 'presentation', ['MoneyMethod#**'], {
    owner: 'api/funding',
    grain: 'response',
    upstream: ['money:method'],
    note: 'The method page: thresholds, the loaded version and counts, no person.',
  }),

  // ---------------------------------------------------------------------------------------------
  // What it takes to win (D-943): the office page's parts and the one line of a card
  entry(
    'win.result',
    'collected',
    [
      'WinResultPart#retention.resultId',
      'WinResultPart#retention.electionDate',
      'WinResultPart#retention.yesVotes',
      'WinResultPart#retention.noVotes',
      'WinResultPart#retention.certified',
      'WinResultPart#retention.retained',
    ],
    {
      ...RESULT,
      upstream: [
        'results.election_date',
        'results.yes_votes',
        'results.no_votes',
        'results.certified',
        'results.retained',
      ],
      applies: 'kind_retention',
      missing: 'null_not_applicable',
      dimensions: ['holder'],
    },
  ),
  entry(
    'win.result-derived',
    'derived',
    [
      'WinResultPart#retention.yesPoints',
      'WinResultPart#turnout.ballots',
      'WinResultPart#turnout.base',
      'WinResultPart#turnout.baseKind',
      'WinResultPart#turnout.rateBp',
      'WinResultPart#conflict',
      'OfficeWinLine#result.kind',
      'OfficeWinLine#result.year',
      'OfficeWinLine#result.certified',
      'OfficeWinLine#result.marginVotes',
      'OfficeWinLine#result.marginPoints',
      'OfficeWinLine#result.seats',
      'OfficeWinLine#result.yesPoints',
      'OfficeWinLine#turnout.rateBp',
      'OfficeWinLine#turnout.baseKind',
    ],
    {
      ...RESULT,
      upstream: [
        'results.total_votes',
        'results.margin_votes',
        'results.yes_votes',
        'district_registrations.registered',
        'districts.population_18',
        'formula:rounding',
      ],
      freshness: 'results',
      applies: 'has_result',
      dimensions: ['holder'],
      note: 'Turnout keeps its base; a disagreeing second source is shown as a conflict, never resolved.',
    },
  ),
  entry(
    'win.votes',
    'derived',
    [
      'WinVotesPart#votesToWin',
      'WinVotesPart#votesLow',
      'WinVotesPart#votesHigh',
      'WinVotesPart#estimated',
      'WinVotesPart#basis',
      'WinVotesPart#decidedIn',
      'OfficeWinLine#votes.votesToWin',
      'OfficeWinLine#votes.estimated',
    ],
    {
      owner: 'pipeline/s10-derive',
      grain: 'office',
      upstream: ['results.total_votes', 'districts.population_18', 'formula:votes-to-win'],
      evidence: 'estimate_labeled',
      freshness: 'results',
      dimensions: ['run'],
      note: 'An estimate is shown as one and never satisfies an official requirement.',
    },
  ),
  entry('win.ease', 'derived', ['WinVotesPart#ease', 'WinVotesPart#easeConfidence'], {
    ...SCORE,
    upstream: ['formula:ease'],
    freshness: 'reference',
  }),
  entry('win.open-seat', 'derived', ['WinVotesPart#openSeat'], {
    ...HOLDER,
    upstream: [
      'officeholders.term_limited',
      'officeholders.not_running',
      'offices.vacant_seats_up_next',
    ],
    dimensions: ['holder'],
    note: 'Silence is never a vacancy.',
  }),
  entry(
    'win.election',
    'collected',
    [
      'WinVotesPart#electionDate',
      'WinVotesPart#electionKind',
      'WinBallotPart#electionDate',
      'WinBallotPart#electionKind',
    ],
    {
      ...ELECTION,
      upstream: ['elections.election_date', 'elections.kind'],
      applies: 'has_election',
      dimensions: ['run'],
    },
  ),
  entry(
    'win.ballot',
    'collected',
    [
      'WinBallotPart#feeCents',
      'WinBallotPart#signatures',
      'WinBallotPart#whereToFile',
      'WinBallotPart#obligations[].kind',
      'WinBallotPart#obligations[].dueOn',
      'OfficeWinLine#ballot.feeCents',
      'OfficeWinLine#ballot.signatures',
    ],
    {
      ...TRACK,
      upstream: [
        'filing_tracks.fee_cents',
        'filing_tracks.signatures',
        'filing_tracks.where_to_file',
      ],
      applies: 'has_track',
      dimensions: ['run'],
      note: 'A sourced zero fee is a value.',
    },
  ),
  entry('win.ballot-status', 'derived', ['WinBallotPart#filingStatus', 'WinBallotPart#conflict'], {
    ...TRACK,
    upstream: ['formula:filing-status', 'filing_tracks.opens_on', 'filing_tracks.closes_on'],
    applies: 'has_track',
    dimensions: ['run'],
  }),
  entry(
    'win.support',
    'collected',
    [
      'WinBallotPart#support[].personId',
      'WinBallotPart#support[].name',
      'WinBallotPart#support[].campaignUrl',
      'WinBallotPart#support[].donateUrl',
      'WinBallotPart#support[].volunteerUrl',
    ],
    {
      ...CANDIDACY,
      upstream: ['filings:campaign_links'],
      freshness: 'reference',
      applies: 'candidate_tools_on',
      missing: 'empty_list_known',
      dimensions: ['support'],
      note: 'Donate and volunteer show only where candidate tools are on; the API never fetches them.',
    },
  ),
  entry(
    'win.links',
    'presentation',
    [
      'WinBallotPart#runPlanHref',
      'WinMoneyHolder#fundingHref',
      'WinRecordPart#recordHref',
      'WinRecordTopic#votesHref',
    ],
    {
      owner: 'api/offices',
      grain: 'office',
      note: 'An in-app link; it holds no value of its own.',
    },
  ),
  entry('win.status', 'derived', ['WinMoneyPart#status', 'WinMoneyPart#checkUrl'], {
    owner: 'api/offices',
    grain: 'office',
    upstream: ['formula:win-path'],
    freshness: 'reference',
    missing: 'always_present',
    note: 'not_shown is a switch or a hold, never a missing value; a check link is stored, never fetched.',
  }),
  entry('win.not-known', 'derived', ['OfficeWinLine#notKnown[]'], {
    owner: 'api/offices',
    grain: 'office',
    upstream: ['formula:win-path'],
    freshness: 'reference',
    missing: 'empty_list_known',
  }),
  entry(
    'win.money',
    'collected',
    [
      'WinMoneyHolder#personId',
      'WinMoneyHolder#name',
      'WinMoneyHolder#cycle',
      'WinMoneyHolder#scope',
      'WinMoneyHolder#coverage',
      'WinMoneyHolder#through',
      'WinMoneyHolder#cashOnHandCents',
      'WinMoneyHolder#cashAsOf',
      'WinMoneyKinds#**',
      'OfficeWinLine#money.personId',
      'OfficeWinLine#money.name',
      'OfficeWinLine#money.cycle',
      'OfficeWinLine#money.totalReceiptsCents',
      'OfficeWinLine#money.largestKind',
    ],
    {
      ...MONEY,
      upstream: ['money:periods', 'money:coverage', 'money:category-breakdowns'],
      freshness: 'money',
      applies: 'funding_shown',
      missing: 'null_withheld',
      dimensions: ['funding'],
      note: 'Never an individual contributor and never a group of fewer than five; outside spending is never a kind of the candidate’s own money.',
    },
  ),
  entry(
    'win.benchmark',
    'derived',
    [
      'WinBenchmark#medianReceiptsCents',
      'WinBenchmark#sample',
      'WinBenchmark#groupLevel',
      'WinBenchmark#cycles[]',
      'WinBenchmark#checkedAt',
      'OfficeWinLine#money.benchmarkCents',
    ],
    {
      ...MONEY,
      grain: 'office',
      upstream: ['money:win-benchmarks'],
      freshness: 'money',
      applies: 'funding_shown',
      missing: 'null_not_known',
      dimensions: ['funding'],
      note: 'The median of past winners of the office group, shown only with a sample of at least five.',
    },
  ),
  entry(
    'win.record',
    'collected',
    [
      'WinRecordPart#personId',
      'WinRecordPart#name',
      'WinRecordTopic#issueId',
      'WinRecordTopic#topicName',
      'WinRecordTopic#stage',
      'WinRecordTopic#listedCount',
      'WinRecordTopic#counts[].familyId',
      'PositionSummary#sentences[].text',
      'PositionSummary#sentences[].cites[].itemUrl',
      'PositionSummary#sentences[].cites[].label',
      'PositionSummary#tier',
      'PositionSummary#modelTier',
      'PositionSummary#generatedAt',
      'PositionSummary#quotes[].quote',
      'PositionSummary#quotes[].sourceUrl',
      'WinRecordTopic#latest[].kind',
      'WinRecordTopic#latest[].identifier',
      'WinRecordTopic#latest[].title',
      'WinRecordTopic#latest[].option',
      'WinRecordTopic#latest[].date',
      'WinRecordTopic#latest[].itemUrl',
      'WinRecordTopic#latest[].links[].kind',
      'WinRecordTopic#latest[].links[].url',
      'WinRecordTopic#latest[].links[].host',
      'WinRecordTopic#ownWords.quote',
      'WinRecordTopic#ownWords.sourceUrl',
      'WinRecordTopic#ownWords.sourceDomain',
      'WinRecordTopic#ownWords.pageDate',
      'OfficeWinLine#record.personId',
      'OfficeWinLine#record.name',
      'OfficeWinLine#record.issueId',
      'OfficeWinLine#record.topicName',
      'OfficeWinLine#record.listedCount',
      'OfficeWinLine#record.latest.kind',
      'OfficeWinLine#record.latest.identifier',
      'OfficeWinLine#record.latest.option',
      'OfficeWinLine#record.latest.date',
      'OfficeWinLine#record.latest.itemUrl',
    ],
    {
      ...RECORDS,
      grain: 'person',
      upstream: ['records:roll-calls', 'records:bodies', 'records:labels'],
      freshness: 'votes_state',
      applies: 'record_shown',
      missing: 'null_withheld',
      dimensions: ['record'],
      note: 'Counts and the newest rows of the viewer’s issues; no value tells the reader how to vote.',
    },
  ),
  proof('proof.win-path', ['WinProof#sourceUrl', 'WinProof#checkedAt'], {
    owner: 'api/offices',
    grain: 'office',
  }),

  // ---------------------------------------------------------------------------------------------
  // The proof block itself
  entry(
    'proof.source',
    'collected',
    [
      'FieldMeta#sourceUrl',
      'FieldMeta#quote',
      'FieldMeta#confidence',
      'FieldMeta#checkedAt',
      'FieldMeta#ruleCitation',
      'FieldMeta#secondSourceUrl',
      'FieldMeta#conflict[].**',
    ],
    {
      owner: 'pipeline/s06-extract',
      grain: 'response',
      evidence: 'official_or_rule',
      missing: 'always_present',
      note: 'Source publication, last verification and load are different times; a retry never resets age.',
    },
  ),
  entry('proof.read-time', 'derived', ['FieldMeta#asOf', 'FieldMeta#stale'], {
    owner: 'api/offices',
    grain: 'response',
    upstream: ['formula:freshness-targets'],
    freshness: 'reference',
    missing: 'always_present',
  }),
  entry('proof.derived', 'derived', ['FieldMeta#derived.**'], {
    owner: 'pipeline/s10-derive',
    grain: 'response',
    upstream: ['formula:derived-rules'],
    freshness: 'reference',
    missing: 'absent_with_value',
  }),

  // ---------------------------------------------------------------------------------------------
  // Debt: a leaf no entry above describes is registered here until it is worked out.
  entry('unclassified.pending', 'unclassified', ['**'], {
    owner: null,
    grain: 'response',
    note: 'Found by the walk and not yet worked out; counted as debt of its family.',
  }),
]);
