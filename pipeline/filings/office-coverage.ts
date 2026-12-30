// Office contest and filing-track coverage binding (shadow mode): joins office watch records and
// stage 2, 4, and 5 outputs to the filing adapter registry by jurisdiction, parent, office type,
// geography/county scope, term, and contest. Never assumes a state adapter establishes seat
// coverage, never delays daily discovery until a filing window exists, never invents an opening
// date from a statutory closing date, and preserves every track, filing list, remainder contest,
// map vintage, and disambiguation review item independently.
import { addDays } from '@citizenrun/rules';
import {
  ConfidenceSchema,
  ElectionKindSchema,
  IsoDateSchema,
  LocalTimeSchema,
  RefIdSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  localDateTimeIn,
} from '@citizenrun/shared';
import type {
  BDistrict,
  BElection,
  BFilingTrack,
  BJurisdiction,
  BOffice,
  ElectionKind,
  TrackOpeningBasis,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { SpecialElectionEntry } from '../lib/data-files.ts';
import type { CertificationRow } from '../stages/deadlines/certification.ts';
import {
  OFFICE_WATCH_FIELDS,
  OFFICE_WATCH_FIELD_POLICIES,
  OfficeWatchIdentitySchema,
  PartialIsoDateSchema,
  RouteUrlSchema,
  effectiveFieldReviewDays,
  officeWatchKey,
} from '../stages/derive/office-watch.ts';
import type { OfficeWatchRecord, UnresolvedMigration } from '../stages/derive/office-watch.ts';
import { byteOrder } from '../stages/derive/output.ts';
import { stateElections } from '../stages/shared/elections-io.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import type { FilingRegistry } from './adapters/index.ts';
import type { TableAdapterConfig } from './adapters/table/config.ts';
import type { AdapterClass, FilingAdapter } from './types.ts';

/** Built-in campaign-finance registration adapter IDs (early candidacy signals, not ballot lists). */
export const DEFAULT_FINANCE_REGISTRATION_IDS: ReadonlySet<string> = new Set([
  'ak-apoc-registrations',
  'al-fcpa-finance',
  'ar-sos-finance',
  'az-sos-cf',
  'ca-calaccess',
  'co-tracer-candidates',
  'ct-seec-finance',
  'ga-ethics-cf',
  'hi-csc-finance',
  'ia-ecdb-finance',
  'id-sos-cf',
  'il-sbe-finance',
  'ma-ocpf',
  'ma-ocpf-finance',
  'md-sbe-cf',
  'me-ethics-cf',
  'me-ethics-finance',
  'mn-cfb-finance',
  'ny-boe-finance',
  'nyc-cfb-candidates',
  'ri-cf-finance',
  'tx-finance',
  'tx-tec',
  'vt-sos-cf',
  'wa-finance',
  'wa-pdc',
  'wv-sos-cf',
]);

/** Shadow-mode output file names for contest coverage, discovery work, and review queues. */
export const OFFICE_COVERAGE_FILES = {
  records: 'office_coverage',
  discoveryWork: 'office_coverage_discovery_work',
  reviewQueue: 'office_coverage_review',
} as const;

/** Earliest opening minus 1 local day starts conditional hourly polling eligibility. */
export const HOURLY_POLL_LEAD_DAYS = 1;

/** Conditional hourly polling eligibility continues through 7 local days after close. */
export const HOURLY_POLL_GRACE_DAYS = 7;

const FEDERAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'president',
  'vice-president',
  'us-senate',
  'us-house',
  'us-house-delegate',
]);

const COURT_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'supreme-court',
  'appeals-judge',
  'trial-judge',
  'probate-judge',
  'municipal-judge',
  'justice-of-the-peace',
  'magistrate',
  'surrogate',
]);

const SPECIAL_DISTRICT_KINDS: ReadonlySet<string> = new Set([
  'school_district',
  'special_district',
  'coop',
]);

const STATE_DEFAULT_ZONES: Readonly<Record<string, string>> = Object.freeze({
  AK: 'America/Anchorage',
  AL: 'America/Chicago',
  AR: 'America/Chicago',
  AZ: 'America/Phoenix',
  CA: 'America/Los_Angeles',
  CO: 'America/Denver',
  CT: 'America/New_York',
  DC: 'America/New_York',
  DE: 'America/New_York',
  FL: 'America/New_York',
  GA: 'America/New_York',
  HI: 'Pacific/Honolulu',
  IA: 'America/Chicago',
  ID: 'America/Boise',
  IL: 'America/Chicago',
  IN: 'America/Indiana/Indianapolis',
  KS: 'America/Chicago',
  KY: 'America/New_York',
  LA: 'America/Chicago',
  MA: 'America/New_York',
  MD: 'America/New_York',
  ME: 'America/New_York',
  MI: 'America/Detroit',
  MN: 'America/Chicago',
  MO: 'America/Chicago',
  MS: 'America/Chicago',
  MT: 'America/Denver',
  NC: 'America/New_York',
  ND: 'America/Chicago',
  NE: 'America/Chicago',
  NH: 'America/New_York',
  NJ: 'America/New_York',
  NM: 'America/Denver',
  NV: 'America/Los_Angeles',
  NY: 'America/New_York',
  OH: 'America/New_York',
  OK: 'America/Chicago',
  OR: 'America/Los_Angeles',
  PA: 'America/New_York',
  RI: 'America/New_York',
  SC: 'America/New_York',
  SD: 'America/Chicago',
  TN: 'America/Chicago',
  TX: 'America/Chicago',
  UT: 'America/Denver',
  VA: 'America/New_York',
  VT: 'America/New_York',
  WA: 'America/Los_Angeles',
  WI: 'America/Chicago',
  WV: 'America/New_York',
  WY: 'America/Denver',
});

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanText(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !hasControlChar(value), 'control character');
}

const CountyGeoidSchema = z.string().regex(/^\d{5}$/u);

export const CoverageAuthoritySchema = z.enum([
  'federal',
  'state',
  'county',
  'clerk',
  'district',
  'court',
  'party',
]);
export type CoverageAuthority = z.infer<typeof CoverageAuthoritySchema>;

/** Authority-specific discovery check and verification fallback order. */
export const AUTHORITY_DISCOVERY_FALLBACKS: Readonly<
  Record<CoverageAuthority, { readonly first_check: string; readonly verify_and_recover: string }>
> = Object.freeze({
  federal: {
    first_check:
      'FEC new and amended Form 2 records plus candidate master by cycle, office, and district',
    verify_and_recover:
      'State filing lists, qualified ballot, and special writ; reconcile overlapping feed days by filing ID',
  },
  state: {
    first_check: 'State campaign registration, declaration, and election authority intake',
    verify_and_recover: 'County annexes then certified primary and general lists by district',
  },
  county: {
    first_check: 'County election official and state candidate download',
    verify_and_recover: 'Petition receipts, ballot amendments, and canvass by precinct or district',
  },
  clerk: {
    first_check: 'City or town clerk filing register and notices',
    verify_and_recover:
      'County consolidated list, municipal ballot, write-in list, and certification',
  },
  district: {
    first_check: 'District election officer and each administering county',
    verify_and_recover:
      'Notice of election, nomination record, cancellation order, certified returns, and signed minutes; check boundaries and numbered posts',
  },
  court: {
    first_check: 'Judicial filing authority and official retention ballot',
    verify_and_recover:
      'Commission decision, order, and clerk certification; distinguish appointment from a later retention contest',
  },
  party: {
    first_check: 'Statutory primary, caucus, or meeting by role',
    verify_and_recover:
      'Official returns or secretary certificate then organization minutes; require explicit affiliation',
  },
});

export type DailySignalDescriptor = {
  readonly state: string;
  readonly adapter_ids: readonly string[];
  readonly signal: string;
  readonly lead_url: string | null;
};

/** Default state and federal daily candidate-discovery signals used when no override is passed. */
export const DEFAULT_STATE_DAILY_SIGNALS: Readonly<Record<string, DailySignalDescriptor>> =
  Object.freeze({
    AL: {
      state: 'AL',
      adapter_ids: ['al-fcpa-finance'],
      signal: 'campaign committee registration',
      lead_url: 'https://fcpa.alabamavotes.gov/PublicSite/DataDownload.aspx',
    },
    AK: {
      state: 'AK',
      adapter_ids: ['ak-apoc-registrations', 'ak-elections'],
      signal: 'letter of intent with the Public Offices Commission',
      lead_url: 'https://www.elections.alaska.gov/candidates/',
    },
    AR: {
      state: 'AR',
      adapter_ids: [],
      signal: 'candidate registration with the state',
      lead_url: 'https://candidates.arkansas.gov/',
    },
    AZ: {
      state: 'AZ',
      adapter_ids: ['az-notices'],
      signal: 'statement of interest and committee registration',
      lead_url: 'https://seethemoney.az.gov/',
    },
    CA: {
      state: 'CA',
      adapter_ids: ['ca-notices', 'ca-sos'],
      signal: 'Form 501 statement of intention before raising money',
      lead_url: 'https://www.sos.ca.gov/campaign-lobbying/cal-access-resources/raw-data',
    },
    CO: {
      state: 'CO',
      adapter_ids: ['co-sos', 'co-tracer-candidates'],
      signal: 'candidate registration in TRACER',
      lead_url: 'https://tracer.sos.colorado.gov/PublicSite/SearchPages/CandidateSearch.aspx',
    },
    CT: {
      state: 'CT',
      adapter_ids: [],
      signal: 'committee registration',
      lead_url: 'https://seec.ct.gov/ecrisreporting/',
    },
    DC: {
      state: 'DC',
      adapter_ids: ['dc-boe-anc', 'dc-boe-general'],
      signal: 'petition pick-up list',
      lead_url: 'https://www.dcboe.org/elections/at-large_member_of_the_council_special_election',
    },
    DE: {
      state: 'DE',
      adapter_ids: ['de-elections-general', 'de-elections-primary', 'de-elections-school-board'],
      signal: 'filing with the election department',
      lead_url: 'https://elections.delaware.gov/candidates/candidatelist/',
    },
    FL: {
      state: 'FL',
      adapter_ids: ['fl-elections', 'fl-notices'],
      signal: 'state candidate list with account and withdrawal status',
      lead_url: 'https://dos.elections.myflorida.com/candidates/downloadcanlist.asp',
    },
    GA: {
      state: 'GA',
      adapter_ids: ['ga-notices'],
      signal: 'declaration of intent and committee registration',
      lead_url: 'https://api-peachfile.ethics.ga.gov/api/PublicFilerDetails/GetCandidateDetails',
    },
    HI: {
      state: 'HI',
      adapter_ids: ['hi-csc-finance'],
      signal: 'organizational report and statement of intent',
      lead_url: 'https://hicscdata.hawaii.gov/resource/hc7x-8745.json',
    },
    IA: {
      state: 'IA',
      adapter_ids: [],
      signal: 'statement of organization',
      lead_url: 'https://webapp.iecdb.iowa.gov/',
    },
    ID: {
      state: 'ID',
      adapter_ids: ['id-sos'],
      signal: 'treasurer appointment before raising money',
      lead_url: 'https://api-sunshine.voteidaho.gov/api/PublicFilerDetails/GetCandidateDetails',
    },
    IL: {
      state: 'IL',
      adapter_ids: ['il-notices'],
      signal: 'committee creation',
      lead_url: 'https://www.elections.il.gov/campaigndisclosuredatafiles/Committees.txt',
    },
    IN: {
      state: 'IN',
      adapter_ids: [],
      signal: 'committee statement CFA-1 and yearly state file in the window',
      lead_url: 'https://www.in.gov/sos/elections/candidate-information/',
    },
    KS: {
      state: 'KS',
      adapter_ids: ['ks-sos'],
      signal: 'appointment of treasurer',
      lead_url: 'https://sos.ks.gov/elections/elections_upcoming_candidate.aspx',
    },
    KY: {
      state: 'KY',
      adapter_ids: ['ky-sos', 'ky-sos-statewide'],
      signal: 'registration with the finance registry and county clerk filing registers',
      lead_url: 'https://secure.kentucky.gov/kref/publicsearch/CandidateSearch',
    },
    LA: {
      state: 'LA',
      adapter_ids: ['la-parish', 'la-sos'],
      signal: 'candidate finance record and qualifying list in window',
      lead_url: 'https://www.ethics.la.gov/CampaignFinanceSearch/SearchByName.aspx',
    },
    MA: {
      state: 'MA',
      adapter_ids: ['ma-ocpf-finance'],
      signal: 'organization with the finance office',
      lead_url: 'https://www.ocpf.us/Home/Index',
    },
    MD: {
      state: 'MD',
      adapter_ids: ['md-sbe-local', 'md-sbe-statewide'],
      signal: 'committee registration before filing',
      lead_url: 'https://api-campaignfinance.maryland.gov/api/PublicGrid/GetCommitteeList',
    },
    ME: {
      state: 'ME',
      adapter_ids: ['me-ethics-finance'],
      signal: 'candidate registration',
      lead_url: 'https://mainecampaignfinance.com/',
    },
    MI: {
      state: 'MI',
      adapter_ids: ['mi-notices'],
      signal: 'statement of organization',
      lead_url: 'https://mi-boe.entellitrak.com/',
    },
    MN: {
      state: 'MN',
      adapter_ids: [],
      signal: 'registration with the campaign finance board',
      lead_url: 'https://cfb.mn.gov/reports-and-data/viewers/campaign-finance/candidates/',
    },
    MO: {
      state: 'MO',
      adapter_ids: ['mo-notices', 'mo-sos'],
      signal: 'committee registration',
      lead_url: null,
    },
    MS: {
      state: 'MS',
      adapter_ids: ['ms-notices'],
      signal: 'statement of organization',
      lead_url: null,
    },
    MT: {
      state: 'MT',
      adapter_ids: ['mt-sos'],
      signal: 'statement of candidate C-1',
      lead_url: 'https://cers-ext.mt.gov/CampaignTracker/public/search',
    },
    NC: {
      state: 'NC',
      adapter_ids: ['nc-sbe'],
      signal: 'candidate list in the window (committee papers stay out)',
      lead_url: null,
    },
    ND: {
      state: 'ND',
      adapter_ids: ['nd-sos'],
      signal: 'committee registration',
      lead_url: 'https://cfrs.sos.nd.gov',
    },
    NE: {
      state: 'NE',
      adapter_ids: ['ne-sos'],
      signal: 'candidate committee registration',
      lead_url: 'https://nadc-e.nebraska.gov/PublicSite/SearchPages/PoliticalRaceSearch.aspx',
    },
    NH: {
      state: 'NH',
      adapter_ids: ['nh-sos'],
      signal: 'committee registration',
      lead_url: null,
    },
    NJ: {
      state: 'NJ',
      adapter_ids: ['nj-notices', 'nj-sos'],
      signal: 'candidate registration with the election law commission',
      lead_url: 'https://www.njelecefilesearch.com/api/VWEntity/DownloadDataCSV',
    },
    NM: {
      state: 'NM',
      adapter_ids: ['nm-sos'],
      signal: 'campaign registration',
      lead_url: 'https://candidateportal.servis.sos.state.nm.us/CandidateList.aspx',
    },
    NV: {
      state: 'NV',
      adapter_ids: ['nv-clark-county-2028', 'nv-washoe-county-2028'],
      signal: 'county candidate filing tables (Clark and Washoe counties)',
      lead_url:
        'https://www.clarkcountynv.gov/government/departments/elections/services/candidate-filing',
    },
    NY: {
      state: 'NY',
      adapter_ids: ['ny-boe-finance', 'nyc-cfb-candidates'],
      signal: 'active filer list and NYC CFB candidate registrations',
      lead_url: 'https://data.ny.gov/resource/epr8-9fny.json',
    },
    OH: {
      state: 'OH',
      adapter_ids: ['oh-notices'],
      signal: 'treasurer designation at the county board',
      lead_url: 'https://lookup.boe.ohio.gov/vtrapp/warren/cfis.aspx',
    },
    OK: {
      state: 'OK',
      adapter_ids: ['ok-sbe'],
      signal: 'declaration of candidacy',
      lead_url: 'https://oklahoma.gov/elections/candidates/candidate-filing.html',
    },
    OR: {
      state: 'OR',
      adapter_ids: [],
      signal: 'statement of organization in ORESTAR',
      lead_url: null,
    },
    PA: {
      state: 'PA',
      adapter_ids: ['pa-notices'],
      signal: 'committee registration and municipal special list',
      lead_url: 'https://www.pa.gov/agencies/dos/programs/voting-and-elections',
    },
    RI: {
      state: 'RI',
      adapter_ids: ['ri-cf-finance'],
      signal: 'notice of organization',
      lead_url: 'https://ricampaignfinance.com/RIPublic/Filings.aspx',
    },
    SC: {
      state: 'SC',
      adapter_ids: ['sc-ec'],
      signal: 'state list by election',
      lead_url: 'https://vrems.scvotes.sc.gov/Candidate/SelectElection',
    },
    SD: {
      state: 'SD',
      adapter_ids: [],
      signal: 'statement of organization and candidate list page',
      lead_url:
        'https://sdsos.gov/elections-voting/upcoming-elections/general-information/2028-candidate-list.aspx',
    },
    TN: {
      state: 'TN',
      adapter_ids: ['tn-sos'],
      signal: 'treasurer appointment with creation date',
      lead_url: 'https://apps.tn.gov/tncamp/public/cpsearch.htm',
    },
    TX: {
      state: 'TX',
      adapter_ids: ['tx-finance', 'tx-sos'],
      signal: 'campaign treasurer appointment',
      lead_url: null,
    },
    US: {
      state: 'US',
      adapter_ids: ['fec', 'fec-f2'],
      signal: 'FEC Form 2 and candidate master amendments',
      lead_url: 'https://www.fec.gov/campaign-finance-data/candidate-master-file-description/',
    },
    UT: {
      state: 'UT',
      adapter_ids: ['ut-ltgov'],
      signal: 'declaration or committee registration',
      lead_url: 'https://disclosures.utah.gov/Search/PublicSearch',
    },
    VA: {
      state: 'VA',
      adapter_ids: ['va-elections'],
      signal: 'statement of organization',
      lead_url: 'https://www.elections.virginia.gov/casting-a-ballot/candidate-list/',
    },
    VT: {
      state: 'VT',
      adapter_ids: ['vt-sos', 'vt-sos-primary-election'],
      signal: 'candidate registration',
      lead_url:
        'https://api.campaignfinance.vermont.gov/api/PublicFilerDetails/GetCandidateDetails',
    },
    WA: {
      state: 'WA',
      adapter_ids: ['wa-finance', 'wa-sos'],
      signal: 'registration within 14 days of becoming a candidate',
      lead_url: 'https://data.wa.gov/resource/3h9x-7bvm.csv',
    },
    WI: {
      state: 'WI',
      adapter_ids: ['wi-notices'],
      signal: 'committee registration',
      lead_url: 'https://campaignfinance.wi.gov/api/data-download/committees?queryParams=%7B%7D',
    },
    WV: {
      state: 'WV',
      adapter_ids: ['wv-sos'],
      signal: 'pre-candidacy registration',
      lead_url: 'https://cfrs.wvsos.gov',
    },
    WY: {
      state: 'WY',
      adapter_ids: ['wy-sos', 'wy-sos-primary-election'],
      signal: 'committee registration',
      lead_url: 'https://www.wycampaignfinance.gov',
    },
  });

export const SeatStructureSchema = z.enum([
  'numbered_division',
  'at_large_pool',
  'unresolved_pool',
]);
export type SeatStructure = z.infer<typeof SeatStructureSchema>;

export const TermKindSchema = z.enum(['full', 'appointed_remainder']);
export type TermKind = z.infer<typeof TermKindSchema>;

/** Every independent filing and ballot track preserved on a contest. */
export const COVERAGE_TRACK_KINDS = [
  'petition',
  'primary',
  'general',
  'runoff',
  'special',
  'write_in',
  'independent',
  'retention',
] as const;
export const CoverageTrackKindSchema = z.enum(COVERAGE_TRACK_KINDS);
export type CoverageTrackKind = z.infer<typeof CoverageTrackKindSchema>;

export const FilingRouteSchema = z.enum([
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
  'petition',
  'special',
  'retention',
  'unmodeled',
]);
export type FilingRoute = z.infer<typeof FilingRouteSchema>;

export const AdapterPollModeSchema = z.enum([
  'hourly',
  'hourly_if_validated',
  'daily',
  'daily_if_validated',
  'review_only',
  'excluded',
]);
export type AdapterPollMode = z.infer<typeof AdapterPollModeSchema>;

export const AdapterCoverageVerdictSchema = z.enum([
  'covered',
  'partial_county_coverage',
  'scope_review',
  'inherited_county_unit_mismatch',
  'excluded_by_policy',
  'not_applicable',
]);
export type AdapterCoverageVerdict = z.infer<typeof AdapterCoverageVerdictSchema>;

export const AdapterSourcePrioritySchema = z.enum([
  'official_recap',
  'official_filing_register',
  'state_signal',
  'association_lead',
]);
export type AdapterSourcePriority = z.infer<typeof AdapterSourcePrioritySchema>;

export const OfficeCoverageStatusSchema = z.enum([
  'covered',
  'partial_county_coverage',
  'scope_review',
  'missing_adapter',
  'unknown_calendar',
  'map_rebind_hold',
  'identity_review_hold',
]);
export type OfficeCoverageStatus = z.infer<typeof OfficeCoverageStatusSchema>;

export const TrackWindowEvaluationSchema = z
  .strictObject({
    earliest_known_opening: IsoDateSchema.nullable(),
    latest_known_close: IsoDateSchema.nullable(),
    hourly_window_start: IsoDateSchema.nullable(),
    hourly_window_end: IsoDateSchema.nullable(),
    in_hourly_window: z.boolean(),
    unknown_opening: z.boolean(),
    date_anomaly: z.boolean(),
  })
  .refine(
    (window) =>
      !window.in_hourly_window ||
      (window.earliest_known_opening !== null &&
        window.latest_known_close !== null &&
        window.hourly_window_start !== null &&
        window.hourly_window_end !== null &&
        !window.date_anomaly),
    'hourly window eligibility requires a known opening date, known close date, and plausible dates',
  );
export type TrackWindowEvaluation = z.infer<typeof TrackWindowEvaluationSchema>;

export const BoundFilingTrackSchema = z
  .strictObject({
    track_anchor_key: cleanText(1200),
    contest_anchor_key: cleanText(1000),
    source_key: SourceKeySchema,
    election_key: SourceKeySchema,
    track_kind: CoverageTrackKindSchema,
    route: FilingRouteSchema,
    party_track: cleanText(60).nullable(),
    opens_on: IsoDateSchema.nullable(),
    opening_basis: z.enum(['date', 'not_set_by_law', 'unknown']),
    closes_on: IsoDateSchema.nullable(),
    closes_time: LocalTimeSchema.nullable(),
    petition_opens: IsoDateSchema.nullable(),
    petition_due: IsoDateSchema.nullable(),
    earliest_known_opening: IsoDateSchema.nullable(),
    latest_known_close: IsoDateSchema.nullable(),
    hourly_window_start: IsoDateSchema.nullable(),
    hourly_window_end: IsoDateSchema.nullable(),
    in_hourly_window: z.boolean(),
    unknown_opening: z.boolean(),
    date_anomaly: z.boolean(),
    superseded_by_special: z.boolean(),
    source_url: RouteUrlSchema.nullable(),
    rule_citation: cleanText(300).nullable(),
    confidence: ConfidenceSchema.nullable(),
  })
  .refine(
    (track) =>
      !track.in_hourly_window ||
      (track.earliest_known_opening !== null &&
        track.latest_known_close !== null &&
        !track.date_anomaly),
    'in_hourly_window cannot be true without an explicit opening and close date',
  )
  .refine(
    (track) => track.opening_basis !== 'not_set_by_law' || track.opens_on === null,
    'not_set_by_law tracks must never invent an opens_on date',
  );
export type BoundFilingTrack = z.infer<typeof BoundFilingTrackSchema>;

export const CertificationCheckpointSchema = z.strictObject({
  date: IsoDateSchema,
  citation: cleanText(300),
  source_url: RouteUrlSchema,
  /** Certification check is an expected checkpoint, never proof of a result. */
  verified_proof: z.literal(false),
});
export type CertificationCheckpoint = z.infer<typeof CertificationCheckpointSchema>;

export const BoundContestSchema = z
  .strictObject({
    contest_anchor_key: cleanText(1000),
    election_key: SourceKeySchema,
    election_origin: z.enum(['s04-expand', 's02-known', 'special_order']),
    election_date: IsoDateSchema,
    election_kind: ElectionKindSchema,
    party_track: cleanText(60).nullable(),
    term_kind: TermKindSchema,
    remainder_ends_on: PartialIsoDateSchema.nullable(),
    seat_structure: SeatStructureSchema,
    seats_up: z.int().min(1).max(1000).nullable(),
    vote_limit: z.int().min(1).max(1000).nullable(),
    effective_map_vintage: cleanText(60).nullable(),
    map_vintage_matches_watch: z.boolean(),
    historical_boundary_hold: z.boolean(),
    special_order_applied: z.boolean(),
    special_order_source_url: RouteUrlSchema.nullable(),
    certification_checkpoint: CertificationCheckpointSchema.nullable(),
    tracks: z.array(BoundFilingTrackSchema),
    has_track_on_contest: z.boolean(),
    has_unknown_opening_track: z.boolean(),
    in_hourly_window: z.boolean(),
    matched_adapter_ids: z.array(cleanText(120)),
    scope_review_adapter_ids: z.array(cleanText(120)),
  })
  .refine(
    (contest) => contest.seat_structure !== 'unresolved_pool' || contest.seats_up === null,
    'unresolved pools never carry a numeric seats_up count',
  );
export type BoundContest = z.infer<typeof BoundContestSchema>;

export const AdapterMatchedDimensionsSchema = z.strictObject({
  jurisdiction: z.boolean(),
  parent: z.boolean(),
  office_type: z.boolean(),
  geography: z.boolean(),
  term: z.boolean(),
  contest: z.boolean(),
});
export type AdapterMatchedDimensions = z.infer<typeof AdapterMatchedDimensionsSchema>;

export const AdapterScopeEvaluationSchema = z
  .strictObject({
    adapter_id: cleanText(120),
    state: z.string().regex(/^(?:[A-Z]{2}|US)$/u),
    method: z.enum(['single_file', 'form_driven', 'fragmented']),
    conditional: z.boolean(),
    address: RouteUrlSchema.nullable(),
    is_finance_registration: z.boolean(),
    is_table_adapter: z.boolean(),
    reviewed_contest_parser: z.boolean(),
    source_priority: AdapterSourcePrioritySchema,
    verdict: AdapterCoverageVerdictSchema,
    poll_mode: AdapterPollModeSchema,
    hourly_eligible: z.boolean(),
    counts_as_seat_coverage: z.boolean(),
    reason: cleanText(300),
    matched_dimensions: AdapterMatchedDimensionsSchema,
    covered_county_geoids: z.array(CountyGeoidSchema),
    missing_county_geoids: z.array(CountyGeoidSchema),
    contest_anchor_keys: z.array(cleanText(1000)),
  })
  .refine(
    (evaluation) => evaluation.counts_as_seat_coverage === (evaluation.verdict === 'covered'),
    'counts_as_seat_coverage must be true strictly when verdict is covered',
  )
  .refine(
    (evaluation) =>
      !evaluation.hourly_eligible ||
      (evaluation.conditional &&
        evaluation.address !== null &&
        (evaluation.poll_mode === 'hourly' || evaluation.poll_mode === 'hourly_if_validated')),
    'hourly_eligible requires conditional support, a verified address, and an hourly poll mode',
  );
export type AdapterScopeEvaluation = z.infer<typeof AdapterScopeEvaluationSchema>;

export const DailySignalBindingSchema = z.strictObject({
  state: z.string().regex(/^(?:[A-Z]{2}|US)$/u),
  signal: cleanText(300),
  lead_url: RouteUrlSchema.nullable(),
  adapter_ids: z.array(cleanText(120)),
});
export type DailySignalBinding = z.infer<typeof DailySignalBindingSchema>;

export const DatedClerkLeadSchema = z.strictObject({
  office_lookup: cleanText(700),
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  opens_on: IsoDateSchema.nullable(),
  closes_on: IsoDateSchema.nullable(),
  source_url: RouteUrlSchema.nullable(),
});
export type DatedClerkLead = z.infer<typeof DatedClerkLeadSchema>;

export const EarlyRegistrationLeadSchema = z.strictObject({
  authority: cleanText(120),
  cycle: cleanText(40),
  candidacy_id: cleanText(120),
  office_lookup: cleanText(700),
  registered_on: IsoDateSchema.nullable(),
  source_url: RouteUrlSchema.nullable(),
});
export type EarlyRegistrationLead = z.infer<typeof EarlyRegistrationLeadSchema>;

export const ReconciliationStateSchema = z.strictObject({
  election_date: z.strictObject({
    modeled_dates: z.array(IsoDateSchema),
    special_order_dates: z.array(IsoDateSchema),
    clerk_lead_dates: z.array(IsoDateSchema),
    unknown_calendar: z.boolean(),
    date_mismatch_requires_clerk_review: z.boolean(),
    missing_track_on_next_vote_day: z.boolean(),
  }),
  track: z.strictObject({
    present_track_kinds: z.array(CoverageTrackKindSchema),
    total_tracks: z.int().min(0),
    unknown_opening_tracks: z.int().min(0),
    same_date_multi_track_dates: z.array(IsoDateSchema),
    same_date_multi_list_dates: z.array(IsoDateSchema),
  }),
  appointed_remainder: z.strictObject({
    has_active_appointment: z.boolean(),
    appointment_count: z.int().min(0),
    has_remainder_contest: z.boolean(),
    remainder_contest_keys: z.array(SourceKeySchema),
    coexists_with_full_term_same_date: z.boolean(),
    remainder_end_dates: z.array(PartialIsoDateSchema),
    requires_remainder_review: z.boolean(),
  }),
});
export type ReconciliationState = z.infer<typeof ReconciliationStateSchema>;

export const FieldCoveragePolicySchema = z
  .strictObject({
    field: z.enum(OFFICE_WATCH_FIELDS),
    reader: cleanText(60),
    review_days: z.int().min(1).max(365),
    effective_review_days: z.int().min(1).max(365),
    action: z.enum(['validate_authority_and_proof', 'exclude', 'not_applicable']),
    exclusion_reason: cleanText(300).nullable(),
  })
  .refine(
    (policy) =>
      policy.action === 'validate_authority_and_proof' || policy.exclusion_reason !== null,
    'excluded or not_applicable field policy requires a reason',
  );
export type FieldCoveragePolicy = z.infer<typeof FieldCoveragePolicySchema>;

export const IdentityReviewItemSchema = z.strictObject({
  review_id: cleanText(300),
  kind: z.enum(['ambiguous_office_collision', 'distinct_term_group_review']),
  state: StateCodeSchema,
  jurisdiction_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  district_key: SourceKeySchema,
  normalized_title: cleanText(200),
  watch_keys: z.array(cleanText(900)).min(2),
  slugs: z.array(SlugSchema),
  distinct_election_dates: z.array(IsoDateSchema),
  requires_position_proof: z.boolean(),
  countable_filing: z.literal(false),
  reason: cleanText(400),
});
export type IdentityReviewItem = z.infer<typeof IdentityReviewItemSchema>;

export const CouncilReviewItemSchema = z.strictObject({
  review_id: cleanText(300),
  authority: cleanText(120),
  cycle: cleanText(40),
  candidacy_id: cleanText(120),
  candidate_watch_keys: z.array(cleanText(900)).min(1),
  candidate_slugs: z.array(SlugSchema),
  reason: z.enum([
    'ambiguous_target_pair',
    'missing_position_number',
    'boundary_check_required',
    'position_validation_required',
  ]),
  review_only: z.literal(true),
  countable_filing: z.literal(false),
  requires_position_proof: z.literal(true),
});
export type CouncilReviewItem = z.infer<typeof CouncilReviewItemSchema>;

export const DiscoveryWorkItemSchema = z.strictObject({
  work_id: cleanText(1000),
  watch_key: cleanText(900),
  slug: SlugSchema.nullable(),
  state: StateCodeSchema,
  local_day: IsoDateSchema,
  cadence: z.enum(['hourly', 'daily']),
  coverage_status: OfficeCoverageStatusSchema,
  authority: CoverageAuthoritySchema,
  keep_discovery_active: z.literal(true),
  permit_automatic_placement: z.literal(false),
  assigned_adapter_ids: z.array(cleanText(120)),
  scope_review_adapter_ids: z.array(cleanText(120)),
  missing_county_geoids: z.array(CountyGeoidSchema),
  first_source_to_try: cleanText(300),
  fallback_first_check: cleanText(300),
  fallback_verify_and_recover: cleanText(400),
  daily_signal: cleanText(300),
  reasons: z.array(cleanText(200)).min(1),
});
export type DiscoveryWorkItem = z.infer<typeof DiscoveryWorkItemSchema>;

export const OfficeCoverageRecordSchema = z
  .strictObject({
    watch_key: cleanText(900),
    identity: OfficeWatchIdentitySchema,
    slug: SlugSchema.nullable(),
    title: cleanText(200),
    state: StateCodeSchema,
    authority: CoverageAuthoritySchema,
    local_day: IsoDateSchema,
    timezone: cleanText(64),
    seat_structure: SeatStructureSchema,
    capacity_mode: z.enum(['sized', 'unknown_size', 'placeholder']),
    parent_jurisdiction_key: SourceKeySchema.nullable(),
    administering_county_geoids: z.array(CountyGeoidSchema),
    multi_county: z.boolean(),
    covered_county_geoids: z.array(CountyGeoidSchema),
    missing_county_geoids: z.array(CountyGeoidSchema),
    coverage_status: OfficeCoverageStatusSchema,
    has_verified_seat_coverage: z.boolean(),
    keep_discovery_active: z.boolean(),
    permit_automatic_placement: z.literal(false),
    hourly_poll_eligible: z.boolean(),
    in_hourly_window: z.boolean(),
    unknown_opening: z.boolean(),
    unknown_calendar: z.boolean(),
    map_rebind_required: z.boolean(),
    contests: z.array(BoundContestSchema),
    historical_map_contests: z.array(BoundContestSchema),
    adapter_evaluations: z.array(AdapterScopeEvaluationSchema),
    verified_adapters: z.array(cleanText(120)),
    scope_review_adapters: z.array(cleanText(120)),
    rejected_inherited_county_adapters: z.array(cleanText(120)),
    excluded_adapters: z.array(cleanText(120)),
    daily_signals: z.array(DailySignalBindingSchema).min(1),
    early_registrations: z.array(EarlyRegistrationLeadSchema),
    clerk_leads: z.array(DatedClerkLeadSchema),
    reconciliation: ReconciliationStateSchema,
    field_policies: z.array(FieldCoveragePolicySchema).length(OFFICE_WATCH_FIELDS.length),
    identity_review: IdentityReviewItemSchema.nullable(),
    council_review_only: z.array(CouncilReviewItemSchema),
    official_recap_sources: z.array(cleanText(120)),
    association_lead_sources: z.array(cleanText(120)),
    first_source_to_try: cleanText(300),
    fallback_first_check: cleanText(300),
    fallback_verify_and_recover: cleanText(400),
  })
  .refine(
    (record) =>
      record.state !== 'NC' ||
      record.field_policies.some(
        (policy) => policy.field === 'campaign_money' && policy.action === 'exclude',
      ),
    'NC campaign_money field must always be excluded',
  )
  .refine(
    (record) => !record.hourly_poll_eligible || record.in_hourly_window,
    'hourly_poll_eligible cannot be true outside an active hourly window',
  )
  .refine(
    (record) =>
      !record.has_verified_seat_coverage ||
      (record.missing_county_geoids.length === 0 &&
        !record.map_rebind_required &&
        record.verified_adapters.length > 0),
    'verified seat coverage requires zero missing administering counties, no map rebind hold, and a verified adapter',
  );
export type OfficeCoverageRecord = z.infer<typeof OfficeCoverageRecordSchema>;

export type CoverageJurisdictionInput = {
  readonly source_key: string;
  readonly kind: BJurisdiction['kind'];
  readonly name: string;
  readonly state: string;
  readonly parent_key: string | null;
  readonly timezone?: string | null | undefined;
  /** Administering county 5-digit GEOIDs; required for multi-county units. */
  readonly county_geoids?: readonly string[] | undefined;
};

export type CoverageDistrictInput = {
  readonly source_key: string;
  readonly jurisdiction_key: string;
  readonly name: string;
  readonly map_vintage?: string | null | undefined;
  readonly county_geoids?: readonly string[] | undefined;
};

export type CoverageOfficeMetaInput = {
  readonly office_lookup: string;
  readonly title?: string | null | undefined;
  readonly jurisdiction_kind?: OfficeRefRow['jurisdiction_kind'] | 'nation' | null | undefined;
  readonly parent_jurisdiction_key?: string | null | undefined;
  readonly county_geoid?: string | null | undefined;
  readonly county_geoids?: readonly string[] | undefined;
  readonly district_name?: string | null | undefined;
  readonly seats?: number | null | undefined;
  readonly seats_up_next?: number | null | undefined;
  readonly vote_limit?: number | null | undefined;
  readonly seat_structure?: SeatStructure | undefined;
  readonly term_years?: number | null | undefined;
  readonly unit_adapter_ids?: readonly string[] | undefined;
};

export type CoverageContestInput = {
  readonly source_key: string;
  readonly office_lookup: string;
  readonly election_date: string;
  readonly kind: ElectionKind;
  readonly party?: string | null | undefined;
  readonly origin?: 's04-expand' | 's02-known' | 'special_order' | undefined;
  readonly term_kind?: TermKind | undefined;
  readonly remainder_ends_on?: string | null | undefined;
  readonly seats_up?: number | null | undefined;
  readonly vote_limit?: number | null | undefined;
  readonly effective_map_vintage?: string | null | undefined;
};

export type CoverageTrackInput = {
  readonly source_key: string;
  readonly election_key: string;
  readonly track: BFilingTrack['track'] | 'petition' | 'special' | 'retention';
  readonly opens_on: string | null;
  readonly opening_basis?: TrackOpeningBasis | 'unknown' | null | undefined;
  readonly closes_on: string | null;
  readonly closes_time?: string | null | undefined;
  readonly petition_opens?: string | null | undefined;
  readonly petition_due?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly rule_citation?: string | null | undefined;
  readonly confidence?: 'high' | 'medium' | 'low' | null | undefined;
};

export type SpecialOrderOverrideInput = {
  readonly source_key: string;
  readonly office_lookup: string;
  readonly election_date: string;
  readonly kind?: ElectionKind | undefined;
  readonly party?: string | null | undefined;
  readonly supersedes_election_key?: string | null | undefined;
  readonly opens_on?: string | null | undefined;
  readonly closes_on?: string | null | undefined;
  readonly petition_opens?: string | null | undefined;
  readonly petition_due?: string | null | undefined;
  readonly term_kind?: TermKind | undefined;
  readonly remainder_ends_on?: string | null | undefined;
  readonly effective_map_vintage?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly citation?: string | null | undefined;
};

export type FilingRegistryEntryInput = {
  readonly id: string;
  readonly state: string;
  readonly method: AdapterClass;
  readonly conditional: boolean;
  readonly address?: string | null | undefined;
  readonly jurisdiction_key?: string | null | undefined;
  readonly parent_jurisdiction_key?: string | null | undefined;
  /** Explicit jurisdiction keys covered by this adapter (beyond a single jurisdiction_key). */
  readonly explicit_unit_keys?: readonly string[] | undefined;
  /**
   * When set, identifies the county whose configuration this adapter was inherited from while
   * covering only specific cities or units (never automatically covering other units in the county).
   */
  readonly inherited_from_county_key?: string | null | undefined;
  /** Explicit flag for a county-hosted list that covers only a single municipality. */
  readonly single_city_only?: boolean | undefined;
  /** True only when a county adapter explicitly covers child cities/districts in that county. */
  readonly covers_child_units?: boolean | undefined;
  /** True when a statewide/national adapter explicitly covers statewide or federal contests. */
  readonly covers_statewide?: boolean | undefined;
  /** True when a statewide adapter explicitly covers local offices with verified unit parsing. */
  readonly covers_local_offices?: boolean | undefined;
  /** 5-digit county GEOIDs explicitly covered by this adapter. */
  readonly covered_county_geoids?: readonly string[] | undefined;
  /** Explicit office_type_id values supported by the adapter's reviewed parser. */
  readonly office_types?: readonly string[] | undefined;
  /** Fixed election dates this list covers; omitted/empty when dynamic across cycles. */
  readonly election_dates?: readonly string[] | undefined;
  /** Fixed election kinds this list covers; omitted/empty when dynamic across phases. */
  readonly election_kinds?: readonly ElectionKind[] | undefined;
  /** Whether the adapter covers appointed-remainder / unexpired-term contests. */
  readonly covers_appointed_remainder?: boolean | undefined;
  readonly reviewed_contest_parser?: boolean | undefined;
  readonly is_finance_registration?: boolean | undefined;
  readonly is_table_adapter?: boolean | undefined;
  readonly source_priority?: AdapterSourcePriority | undefined;
};

export type CouncilReviewLeadInput = {
  readonly authority: string;
  readonly cycle: string;
  readonly candidacy_id: string;
  readonly candidate_office_lookups: readonly string[];
  readonly reason:
    | 'ambiguous_target_pair'
    | 'missing_position_number'
    | 'boundary_check_required'
    | 'position_validation_required';
};

export type BuildOfficeCoverageInput = {
  readonly now: string;
  /** Optional explicit authority local date (`YYYY-MM-DD`); overrides timezone projection when set. */
  readonly localDay?: string | undefined;
  readonly zoneOf?: ((state: string) => string | null) | undefined;
  readonly watchRecords: readonly OfficeWatchRecord[];
  readonly unresolvedMigrations?: readonly UnresolvedMigration[] | undefined;
  readonly officeMeta?: readonly CoverageOfficeMetaInput[] | undefined;
  readonly jurisdictions?: readonly CoverageJurisdictionInput[] | undefined;
  readonly districts?: readonly CoverageDistrictInput[] | undefined;
  readonly contests?: readonly CoverageContestInput[] | undefined;
  readonly tracks?: readonly CoverageTrackInput[] | undefined;
  readonly certifications?: readonly CertificationRow[] | undefined;
  readonly specialOrders?: readonly SpecialOrderOverrideInput[] | undefined;
  readonly registryEntries?: readonly FilingRegistryEntryInput[] | undefined;
  readonly filingAdapters?: readonly FilingAdapter[] | undefined;
  readonly tableAdapterConfigs?: readonly TableAdapterConfig[] | undefined;
  readonly stateSignals?: Readonly<Record<string, DailySignalDescriptor>> | undefined;
  readonly clerkLeads?: readonly DatedClerkLead[] | undefined;
  readonly earlyRegistrations?: readonly EarlyRegistrationLead[] | undefined;
  readonly councilReviewLeads?: readonly CouncilReviewLeadInput[] | undefined;
};

export type OfficeCoverageSummary = {
  readonly total_offices: number;
  readonly active_offices: number;
  readonly covered_offices: number;
  readonly partial_county_offices: number;
  readonly scope_review_offices: number;
  readonly missing_adapter_offices: number;
  readonly unknown_calendar_offices: number;
  readonly map_rebind_hold_offices: number;
  readonly identity_review_hold_offices: number;
  readonly total_contests: number;
  readonly total_tracks: number;
  readonly hourly_window_offices: number;
  readonly hourly_eligible_offices: number;
  readonly unknown_opening_offices: number;
  readonly discovery_work_items: number;
  readonly identity_review_items: number;
  readonly council_review_items: number;
  readonly rejected_inherited_county_matches: number;
  readonly nc_campaign_money_excluded_offices: number;
};

export type BuildOfficeCoverageResult = {
  readonly records: readonly OfficeCoverageRecord[];
  readonly discoveryWork: readonly DiscoveryWorkItem[];
  readonly identityReviews: readonly IdentityReviewItem[];
  readonly councilReviews: readonly CouncilReviewItem[];
  readonly summary: OfficeCoverageSummary;
};

export type OfficeCoverageAuditResult = {
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly summary: OfficeCoverageSummary;
};

const COUNTY_GEOID_IN_KEY = /(?:county|tiger:county):(\d{5})$/u;
const NUMBERED_DIVISION_PATTERN =
  /(?:district|ward|division|precinct|seat|position|post|zone|subdistrict|place|area|circuit|group)\s*(?:#\s*)?[a-z0-9-]+$/iu;
const NUMBERED_DISTRICT_KEY_PATTERN =
  /(?:ward|sldu|sldl|cd|vtd|district|division|precinct|seat|post|pos|position|zone|subdistrict)[:_-][a-z0-9-]+$/iu;

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(byteOrder);
}

function normalizeTitleForCollision(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function extractCountyGeoid(key: string | null | undefined): string | null {
  if (key === null || key === undefined) return null;
  if (/^\d{5}$/u.test(key)) return key;
  const match = COUNTY_GEOID_IN_KEY.exec(key);
  return match?.[1] ?? null;
}

function resolveTimezone(
  state: string,
  jurisdictionTimezone: string | null | undefined,
  zoneOf: ((state: string) => string | null) | undefined,
): string {
  if (jurisdictionTimezone !== null && jurisdictionTimezone !== undefined) {
    return jurisdictionTimezone;
  }
  const fromFn = zoneOf?.(state);
  if (fromFn !== null && fromFn !== undefined) return fromFn;
  return STATE_DEFAULT_ZONES[state] ?? 'America/New_York';
}

function resolveLocalDay(now: string, timezone: string, overrideLocalDay?: string): string {
  if (overrideLocalDay !== undefined) {
    return IsoDateSchema.parse(overrideLocalDay);
  }
  return localDateTimeIn(timezone, new Date(now)).date;
}

/**
 * Pure conditional-hourly window evaluator.
 * Eligible strictly from `min(opens_on, petition_opens) - 1 local day` through
 * `max(closes_on, petition_due) + 7 local days`. Never invents an opening date from a closing date.
 */
export function evaluateTrackHourlyWindow(
  input: {
    readonly opens_on: string | null;
    readonly opening_basis?: TrackOpeningBasis | 'unknown' | null | undefined;
    readonly closes_on: string | null;
    readonly petition_opens?: string | null | undefined;
    readonly petition_due?: string | null | undefined;
    readonly track_kind?: CoverageTrackKind | undefined;
  },
  localDay: string,
): TrackWindowEvaluation {
  const validDay = IsoDateSchema.parse(localDay);
  const opensOn = input.opening_basis === 'not_set_by_law' ? null : input.opens_on;
  const petitionOpens = input.petition_opens ?? null;
  const closesOn = input.closes_on;
  const petitionDue = input.petition_due ?? null;

  const starts = [opensOn, petitionOpens].filter((value): value is string => value !== null);
  const ends = [closesOn, petitionDue].filter((value): value is string => value !== null);

  const earliestKnownOpening =
    starts.length === 0 ? null : starts.reduce((min, cur) => (cur < min ? cur : min));
  const latestKnownClose =
    ends.length === 0 ? null : ends.reduce((max, cur) => (cur > max ? cur : max));

  const filingInverted = opensOn !== null && closesOn !== null && opensOn > closesOn;
  const petitionInverted =
    petitionOpens !== null && petitionDue !== null && petitionOpens > petitionDue;
  const rangeInverted =
    earliestKnownOpening !== null &&
    latestKnownClose !== null &&
    earliestKnownOpening > latestKnownClose;
  const dateAnomaly = filingInverted || petitionInverted || rangeInverted;

  const unknownOpening =
    input.opening_basis === 'not_set_by_law' ||
    earliestKnownOpening === null ||
    (input.track_kind !== 'petition' && opensOn === null && closesOn !== null);

  if (earliestKnownOpening === null || latestKnownClose === null || dateAnomaly) {
    return TrackWindowEvaluationSchema.parse({
      earliest_known_opening: earliestKnownOpening,
      latest_known_close: latestKnownClose,
      hourly_window_start: null,
      hourly_window_end: null,
      in_hourly_window: false,
      unknown_opening: unknownOpening,
      date_anomaly: dateAnomaly,
    });
  }

  const windowStart = addDays(earliestKnownOpening, -HOURLY_POLL_LEAD_DAYS);
  const windowEnd = addDays(latestKnownClose, HOURLY_POLL_GRACE_DAYS);
  const inHourlyWindow = windowStart <= validDay && validDay <= windowEnd;

  return TrackWindowEvaluationSchema.parse({
    earliest_known_opening: earliestKnownOpening,
    latest_known_close: latestKnownClose,
    hourly_window_start: windowStart,
    hourly_window_end: windowEnd,
    in_hourly_window: inHourlyWindow,
    unknown_opening: unknownOpening,
    date_anomaly: false,
  });
}

/** Converts a configured table adapter YAML definition into a registry entry for scope checks. */
export function tableConfigToRegistryEntry(config: TableAdapterConfig): FilingRegistryEntryInput {
  const officeTypes = uniqueSorted(config.contest_rules.map((rule) => rule.office_key));
  const address = config.url ?? config.page ?? null;
  const hasRowJurisdiction = config.contest_rules.some((rule) => rule.jurisdiction === 'row');
  const countyGeoid = extractCountyGeoid(config.jurisdiction_key);
  const isStatewide =
    config.jurisdiction_key === null || config.jurisdiction_key === `state:${config.state}`;

  return {
    id: config.source,
    state: config.state,
    method: 'single_file',
    conditional: config.conditional,
    address,
    jurisdiction_key: isStatewide ? null : config.jurisdiction_key,
    explicit_unit_keys:
      config.jurisdiction_key !== null && !isStatewide ? [config.jurisdiction_key] : [],
    covered_county_geoids: countyGeoid !== null ? [countyGeoid] : [],
    covers_child_units: hasRowJurisdiction,
    covers_statewide: isStatewide,
    covers_local_offices: !isStatewide || hasRowJurisdiction,
    office_types: officeTypes,
    election_dates: config.election.from === 'fixed' ? [config.election.date] : [],
    election_kinds: config.election.from === 'fixed' ? [config.election.kind] : [],
    reviewed_contest_parser: config.contest_rules.length > 0,
    is_finance_registration: DEFAULT_FINANCE_REGISTRATION_IDS.has(config.source),
    is_table_adapter: true,
    source_priority: 'official_filing_register',
  };
}

/** Converts a coded `FilingAdapter` into a baseline registry entry (without assuming seat scope). */
export function filingAdapterToRegistryEntry(
  adapter: FilingAdapter,
  jurisdictionKey?: string | null,
): FilingRegistryEntryInput {
  const countyGeoid = extractCountyGeoid(jurisdictionKey);
  const isStatewide =
    jurisdictionKey === undefined ||
    jurisdictionKey === null ||
    jurisdictionKey === `state:${adapter.state}`;

  return {
    id: adapter.id,
    state: adapter.state,
    method: adapter.class,
    conditional: adapter.conditional,
    address: null,
    jurisdiction_key: isStatewide ? null : jurisdictionKey,
    explicit_unit_keys: !isStatewide ? [jurisdictionKey] : [],
    covered_county_geoids: countyGeoid !== null ? [countyGeoid] : [],
    covers_child_units: false,
    covers_statewide: adapter.state === 'US' || isStatewide,
    covers_local_offices: adapter.coversLocalOffices,
    office_types: [],
    election_dates: [],
    election_kinds: [],
    reviewed_contest_parser: false,
    is_finance_registration: DEFAULT_FINANCE_REGISTRATION_IDS.has(adapter.id),
    is_table_adapter: false,
    source_priority: DEFAULT_FINANCE_REGISTRATION_IDS.has(adapter.id)
      ? 'state_signal'
      : 'official_filing_register',
  };
}

function mergeRegistryEntries(
  explicitEntries: readonly FilingRegistryEntryInput[],
  adapters: readonly FilingAdapter[],
  tableConfigs: readonly TableAdapterConfig[],
): readonly FilingRegistryEntryInput[] {
  const byId = new Map<string, FilingRegistryEntryInput>();
  for (const adapter of adapters) {
    byId.set(adapter.id, filingAdapterToRegistryEntry(adapter));
  }
  for (const config of tableConfigs) {
    byId.set(config.source, tableConfigToRegistryEntry(config));
  }
  for (const entry of explicitEntries) {
    const prev = byId.get(entry.id);
    if (prev === undefined) {
      byId.set(entry.id, entry);
      continue;
    }
    byId.set(entry.id, {
      ...prev,
      ...entry,
      explicit_unit_keys: entry.explicit_unit_keys ?? prev.explicit_unit_keys,
      covered_county_geoids: entry.covered_county_geoids ?? prev.covered_county_geoids,
      office_types: entry.office_types ?? prev.office_types,
      election_dates: entry.election_dates ?? prev.election_dates,
      election_kinds: entry.election_kinds ?? prev.election_kinds,
    });
  }
  return [...byId.values()].sort((a, b) => byteOrder(a.id, b.id));
}

function deriveAuthority(
  watch: OfficeWatchRecord,
  jurisdictionKind: CoverageJurisdictionInput['kind'] | null,
): CoverageAuthority {
  if (watch.party_gate || watch.selection_scope === 'party' || jurisdictionKind === 'party') {
    return 'party';
  }
  if (
    FEDERAL_OFFICE_TYPES.has(watch.identity.office_type_id) ||
    jurisdictionKind === 'nation' ||
    watch.identity.jurisdiction_key === 'nation:US'
  ) {
    return 'federal';
  }
  if (COURT_OFFICE_TYPES.has(watch.identity.office_type_id)) {
    return 'court';
  }
  if (
    jurisdictionKind === 'state' ||
    watch.identity.jurisdiction_key === `state:${watch.identity.state}`
  ) {
    return 'state';
  }
  if (jurisdictionKind === 'county' || watch.identity.jurisdiction_key.startsWith('county:')) {
    return 'county';
  }
  if (jurisdictionKind !== null && SPECIAL_DISTRICT_KINDS.has(jurisdictionKind)) {
    return 'district';
  }
  return 'clerk';
}

function deriveSeatStructure(
  watch: OfficeWatchRecord,
  meta: CoverageOfficeMetaInput | undefined,
  district: CoverageDistrictInput | undefined,
): SeatStructure {
  if (watch.capacity_mode !== 'sized') {
    return 'unresolved_pool';
  }
  if (meta?.seat_structure !== undefined) {
    return meta.seat_structure;
  }
  const title = meta?.title ?? watch.slug ?? watch.identity.role_key;
  const districtName = meta?.district_name ?? district?.name ?? '';
  if (
    NUMBERED_DIVISION_PATTERN.test(title) ||
    NUMBERED_DIVISION_PATTERN.test(districtName) ||
    NUMBERED_DISTRICT_KEY_PATTERN.test(watch.identity.district_key)
  ) {
    return 'numbered_division';
  }
  if (watch.sized_slots !== null && watch.sized_slots > 1) {
    return 'at_large_pool';
  }
  if (/\bat[\s-]+large\b/iu.test(title) || /\bat[\s-]+large\b/iu.test(districtName)) {
    return 'at_large_pool';
  }
  return 'numbered_division';
}

function collectAdministeringCounties(
  watch: OfficeWatchRecord,
  meta: CoverageOfficeMetaInput | undefined,
  jurisdiction: CoverageJurisdictionInput | undefined,
  district: CoverageDistrictInput | undefined,
): string[] {
  const geoids = new Set<string>();
  for (const candidate of [
    ...(meta?.county_geoids ?? []),
    ...(jurisdiction?.county_geoids ?? []),
    ...(district?.county_geoids ?? []),
  ]) {
    const parsed = extractCountyGeoid(candidate);
    if (parsed !== null) geoids.add(parsed);
  }
  for (const single of [
    meta?.county_geoid,
    extractCountyGeoid(watch.identity.jurisdiction_key),
    extractCountyGeoid(meta?.parent_jurisdiction_key),
    extractCountyGeoid(jurisdiction?.parent_key),
    extractCountyGeoid(watch.identity.district_key),
  ]) {
    if (single !== null && single !== undefined && /^\d{5}$/u.test(single)) {
      geoids.add(single);
    }
  }
  return uniqueSorted(geoids);
}

function classifyTrackKind(
  electionKind: ElectionKind,
  rawTrack: CoverageTrackInput['track'],
): CoverageTrackKind {
  if (rawTrack === 'petition') return 'petition';
  if (rawTrack === 'write_in') return 'write_in';
  if (rawTrack === 'independent') return 'independent';
  if (rawTrack === 'retention' || electionKind === 'retention') return 'retention';
  if (electionKind === 'primary_runoff' || electionKind === 'general_runoff') return 'runoff';
  if (rawTrack === 'special' || electionKind === 'special') return 'special';
  if (rawTrack === 'party_primary' || electionKind === 'primary') return 'primary';
  return 'general';
}

function normalizeFilingRoute(rawTrack: CoverageTrackInput['track']): FilingRoute {
  switch (rawTrack) {
    case 'party_primary':
    case 'independent':
    case 'nonpartisan':
    case 'write_in':
    case 'incumbent':
    case 'petition':
    case 'special':
    case 'retention':
      return rawTrack;
  }
}

function buildContestAnchorKey(params: {
  readonly watchKey: string;
  readonly electionKey: string;
  readonly electionDate: string;
  readonly electionKind: ElectionKind;
  readonly partyTrack: string | null;
  readonly termKind: TermKind;
  readonly effectiveMapVintage: string | null;
  readonly seatStructure: SeatStructure;
}): string {
  return [
    params.watchKey,
    params.electionKey,
    params.electionDate,
    params.electionKind,
    `party=${params.partyTrack ?? ''}`,
    `term=${params.termKind}`,
    `map=${params.effectiveMapVintage ?? ''}`,
    `seat=${params.seatStructure}`,
  ].join('|');
}

function buildTrackAnchorKey(
  contestAnchorKey: string,
  trackKind: CoverageTrackKind,
  route: FilingRoute,
  sourceKey: string,
): string {
  return `${contestAnchorKey}|track=${trackKind}|route=${route}|src=${sourceKey}`;
}

function expandBoundTracksForContest(params: {
  readonly contestAnchorKey: string;
  readonly electionKey: string;
  readonly electionKind: ElectionKind;
  readonly partyTrack: string | null;
  readonly rawTracks: readonly CoverageTrackInput[];
  readonly specialOrder: SpecialOrderOverrideInput | null;
  readonly localDay: string;
}): BoundFilingTrack[] {
  const out: BoundFilingTrack[] = [];

  if (params.specialOrder !== null) {
    const specialOpens = params.specialOrder.opens_on ?? null;
    const specialCloses = params.specialOrder.closes_on ?? null;
    const specialPetOpens = params.specialOrder.petition_opens ?? null;
    const specialPetDue = params.specialOrder.petition_due ?? null;

    const mainWindow = evaluateTrackHourlyWindow(
      {
        opens_on: specialOpens,
        opening_basis: specialOpens !== null ? 'date' : 'unknown',
        closes_on: specialCloses,
        petition_opens: specialPetOpens,
        petition_due: specialPetDue,
        track_kind: 'special',
      },
      params.localDay,
    );
    out.push(
      BoundFilingTrackSchema.parse({
        track_anchor_key: buildTrackAnchorKey(
          params.contestAnchorKey,
          'special',
          'special',
          params.specialOrder.source_key,
        ),
        contest_anchor_key: params.contestAnchorKey,
        source_key: params.specialOrder.source_key,
        election_key: params.electionKey,
        track_kind: 'special',
        route: 'special',
        party_track: params.partyTrack,
        opens_on: specialOpens,
        opening_basis: specialOpens !== null ? 'date' : 'unknown',
        closes_on: specialCloses,
        closes_time: null,
        petition_opens: specialPetOpens,
        petition_due: specialPetDue,
        earliest_known_opening: mainWindow.earliest_known_opening,
        latest_known_close: mainWindow.latest_known_close,
        hourly_window_start: mainWindow.hourly_window_start,
        hourly_window_end: mainWindow.hourly_window_end,
        in_hourly_window: mainWindow.in_hourly_window,
        unknown_opening: mainWindow.unknown_opening,
        date_anomaly: mainWindow.date_anomaly,
        superseded_by_special: true,
        source_url: params.specialOrder.source_url ?? null,
        rule_citation: params.specialOrder.citation ?? null,
        confidence:
          params.specialOrder.source_url !== undefined && params.specialOrder.source_url !== null
            ? 'high'
            : 'low',
      }),
    );

    if (specialPetOpens !== null || specialPetDue !== null) {
      const petWindow = evaluateTrackHourlyWindow(
        {
          opens_on: specialPetOpens,
          opening_basis: specialPetOpens !== null ? 'date' : 'unknown',
          closes_on: specialPetDue,
          petition_opens: specialPetOpens,
          petition_due: specialPetDue,
          track_kind: 'petition',
        },
        params.localDay,
      );
      const petSourceKey = `${params.specialOrder.source_key}|petition`;
      out.push(
        BoundFilingTrackSchema.parse({
          track_anchor_key: buildTrackAnchorKey(
            params.contestAnchorKey,
            'petition',
            'petition',
            petSourceKey,
          ),
          contest_anchor_key: params.contestAnchorKey,
          source_key: petSourceKey,
          election_key: params.electionKey,
          track_kind: 'petition',
          route: 'petition',
          party_track: params.partyTrack,
          opens_on: specialPetOpens,
          opening_basis: specialPetOpens !== null ? 'date' : 'unknown',
          closes_on: specialPetDue,
          closes_time: null,
          petition_opens: specialPetOpens,
          petition_due: specialPetDue,
          earliest_known_opening: petWindow.earliest_known_opening,
          latest_known_close: petWindow.latest_known_close,
          hourly_window_start: petWindow.hourly_window_start,
          hourly_window_end: petWindow.hourly_window_end,
          in_hourly_window: petWindow.in_hourly_window,
          unknown_opening: petWindow.unknown_opening,
          date_anomaly: petWindow.date_anomaly,
          superseded_by_special: true,
          source_url: params.specialOrder.source_url ?? null,
          rule_citation: params.specialOrder.citation ?? null,
          confidence:
            params.specialOrder.source_url !== undefined && params.specialOrder.source_url !== null
              ? 'high'
              : 'low',
        }),
      );
    }
    return out.sort((a, b) => byteOrder(a.track_anchor_key, b.track_anchor_key));
  }

  for (const raw of params.rawTracks) {
    const trackKind = classifyTrackKind(params.electionKind, raw.track);
    const route = normalizeFilingRoute(raw.track);
    const openingBasis: 'date' | 'not_set_by_law' | 'unknown' =
      raw.opening_basis === 'not_set_by_law'
        ? 'not_set_by_law'
        : raw.opens_on !== null
          ? 'date'
          : 'unknown';
    const opensOn = openingBasis === 'not_set_by_law' ? null : raw.opens_on;
    const petitionOpens = raw.petition_opens ?? null;
    const petitionDue = raw.petition_due ?? null;

    const evaluated = evaluateTrackHourlyWindow(
      {
        opens_on: opensOn,
        opening_basis: openingBasis,
        closes_on: raw.closes_on,
        petition_opens: petitionOpens,
        petition_due: petitionDue,
        track_kind: trackKind,
      },
      params.localDay,
    );

    out.push(
      BoundFilingTrackSchema.parse({
        track_anchor_key: buildTrackAnchorKey(
          params.contestAnchorKey,
          trackKind,
          route,
          raw.source_key,
        ),
        contest_anchor_key: params.contestAnchorKey,
        source_key: raw.source_key,
        election_key: params.electionKey,
        track_kind: trackKind,
        route,
        party_track: params.partyTrack,
        opens_on: opensOn,
        opening_basis: openingBasis,
        closes_on: raw.closes_on,
        closes_time: raw.closes_time ?? null,
        petition_opens: petitionOpens,
        petition_due: petitionDue,
        earliest_known_opening: evaluated.earliest_known_opening,
        latest_known_close: evaluated.latest_known_close,
        hourly_window_start: evaluated.hourly_window_start,
        hourly_window_end: evaluated.hourly_window_end,
        in_hourly_window: evaluated.in_hourly_window,
        unknown_opening: evaluated.unknown_opening,
        date_anomaly: evaluated.date_anomaly,
        superseded_by_special: false,
        source_url: raw.source_url ?? null,
        rule_citation: raw.rule_citation ?? null,
        confidence: raw.confidence ?? null,
      }),
    );

    // Preserve petition window independently alongside any non-petition filing track whenever
    // petition dates are present, even when petition_due equals closes_on.
    if (trackKind !== 'petition' && (petitionOpens !== null || petitionDue !== null)) {
      const petWindow = evaluateTrackHourlyWindow(
        {
          opens_on: petitionOpens,
          opening_basis: petitionOpens !== null ? 'date' : 'unknown',
          closes_on: petitionDue,
          petition_opens: petitionOpens,
          petition_due: petitionDue,
          track_kind: 'petition',
        },
        params.localDay,
      );
      const petSourceKey = `${raw.source_key}|petition`;
      out.push(
        BoundFilingTrackSchema.parse({
          track_anchor_key: buildTrackAnchorKey(
            params.contestAnchorKey,
            'petition',
            'petition',
            petSourceKey,
          ),
          contest_anchor_key: params.contestAnchorKey,
          source_key: petSourceKey,
          election_key: params.electionKey,
          track_kind: 'petition',
          route: 'petition',
          party_track: params.partyTrack,
          opens_on: petitionOpens,
          opening_basis: petitionOpens !== null ? 'date' : 'unknown',
          closes_on: petitionDue,
          closes_time: null,
          petition_opens: petitionOpens,
          petition_due: petitionDue,
          earliest_known_opening: petWindow.earliest_known_opening,
          latest_known_close: petWindow.latest_known_close,
          hourly_window_start: petWindow.hourly_window_start,
          hourly_window_end: petWindow.hourly_window_end,
          in_hourly_window: petWindow.in_hourly_window,
          unknown_opening: petWindow.unknown_opening,
          date_anomaly: petWindow.date_anomaly,
          superseded_by_special: false,
          source_url: raw.source_url ?? null,
          rule_citation: raw.rule_citation ?? null,
          confidence: raw.confidence ?? null,
        }),
      );
    }
  }

  return out.sort((a, b) => byteOrder(a.track_anchor_key, b.track_anchor_key));
}

function buildFieldPolicies(
  watch: OfficeWatchRecord,
  overdue: boolean,
): readonly FieldCoveragePolicy[] {
  return OFFICE_WATCH_FIELD_POLICIES.map((policy) => {
    const effectiveDays = effectiveFieldReviewDays(policy.review_days, watch.silence_days, overdue);
    if (watch.identity.state === 'NC' && policy.field === 'campaign_money') {
      return FieldCoveragePolicySchema.parse({
        field: policy.field,
        reader: policy.reader,
        review_days: policy.review_days,
        effective_review_days: effectiveDays,
        action: 'exclude',
        exclusion_reason:
          'North Carolina campaign committee papers are excluded; use official candidate lists in the filing window',
      });
    }
    return FieldCoveragePolicySchema.parse({
      field: policy.field,
      reader: policy.reader,
      review_days: policy.review_days,
      effective_review_days: effectiveDays,
      action: 'validate_authority_and_proof',
      exclusion_reason: null,
    });
  });
}

function evaluateAdapterForOffice(params: {
  readonly entry: FilingRegistryEntryInput;
  readonly watch: OfficeWatchRecord;
  readonly authority: CoverageAuthority;
  readonly parentJurisdictionKey: string | null;
  readonly administeringCounties: readonly string[];
  readonly unitAdapterIds: ReadonlySet<string>;
  readonly stateSignalAdapterIds: ReadonlySet<string>;
  readonly contests: readonly BoundContest[];
  readonly officeInHourlyWindow: boolean;
  readonly mapRebindRequired: boolean;
}): AdapterScopeEvaluation | null {
  const { entry, watch } = params;
  const state = watch.identity.state;
  const stateMatches =
    entry.state === state || (entry.state === 'US' && params.authority === 'federal');
  if (!stateMatches) {
    return null;
  }

  const isFinance =
    entry.is_finance_registration === true || DEFAULT_FINANCE_REGISTRATION_IDS.has(entry.id);
  const isTable = entry.is_table_adapter === true;
  const reviewedParser = entry.reviewed_contest_parser === true;
  const sourcePriority: AdapterSourcePriority =
    entry.source_priority ?? (isFinance ? 'state_signal' : 'official_filing_register');
  const address = entry.address ?? null;

  const explicitUnits = new Set<string>(entry.explicit_unit_keys ?? []);
  if (entry.jurisdiction_key !== null && entry.jurisdiction_key !== undefined) {
    explicitUnits.add(entry.jurisdiction_key);
  }
  const hasExplicitUnitRestriction = explicitUnits.size > 0;
  const exactUnitMatch = explicitUnits.has(watch.identity.jurisdiction_key);

  const adapterCounties = new Set<string>(
    (entry.covered_county_geoids ?? [])
      .map((value) => extractCountyGeoid(value))
      .filter((value): value is string => value !== null),
  );
  const inferredAdapterCounty =
    extractCountyGeoid(entry.inherited_from_county_key) ??
    extractCountyGeoid(entry.parent_jurisdiction_key) ??
    extractCountyGeoid(entry.jurisdiction_key);
  if (inferredAdapterCounty !== null) {
    adapterCounties.add(inferredAdapterCounty);
  }

  const sameParentCounty =
    (entry.inherited_from_county_key !== null &&
      entry.inherited_from_county_key !== undefined &&
      (entry.inherited_from_county_key === params.parentJurisdictionKey ||
        entry.inherited_from_county_key === watch.identity.jurisdiction_key ||
        params.administeringCounties.includes(
          extractCountyGeoid(entry.inherited_from_county_key) ?? '',
        ))) ||
    (entry.parent_jurisdiction_key !== null &&
      entry.parent_jurisdiction_key !== undefined &&
      (entry.parent_jurisdiction_key === params.parentJurisdictionKey ||
        entry.parent_jurisdiction_key === watch.identity.jurisdiction_key)) ||
    params.administeringCounties.some((geoid) => adapterCounties.has(geoid));

  const explicitlyListedOnUnit = params.unitAdapterIds.has(entry.id);
  const listedInStateSignals = params.stateSignalAdapterIds.has(entry.id);

  // Skip completely unrelated unit-scoped adapters in other counties of the same state unless
  // attached directly to the office's unit or sharing its county/parent scope.
  const isUnitScopedAdapter = hasExplicitUnitRestriction || entry.single_city_only === true;
  if (isUnitScopedAdapter && !exactUnitMatch && !sameParentCounty && !explicitlyListedOnUnit) {
    return null;
  }

  // NC campaign-money policy exclusion.
  if (state === 'NC' && isFinance) {
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'excluded_by_policy',
      poll_mode: 'excluded',
      hourly_eligible: false,
      counts_as_seat_coverage: false,
      reason: 'North Carolina campaign finance committee feeds are excluded by policy',
      matched_dimensions: {
        jurisdiction: exactUnitMatch,
        parent: sameParentCounty,
        office_type: false,
        geography: false,
        term: false,
        contest: false,
      },
      covered_county_geoids: [],
      missing_county_geoids: [...params.administeringCounties],
      contest_anchor_keys: [],
    });
  }

  // Inherited county / single-city non-coverage guard: a county-inherited or single-city config
  // that covers one city must never claim coverage for another unit in the same county.
  const isInheritedSingleUnitMismatch =
    !exactUnitMatch &&
    (entry.single_city_only === true ||
      (entry.inherited_from_county_key !== null &&
        entry.inherited_from_county_key !== undefined &&
        hasExplicitUnitRestriction) ||
      (hasExplicitUnitRestriction && entry.covers_child_units !== true));

  if (isInheritedSingleUnitMismatch && (sameParentCounty || explicitlyListedOnUnit)) {
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'inherited_county_unit_mismatch',
      poll_mode: 'review_only',
      hourly_eligible: false,
      counts_as_seat_coverage: false,
      reason:
        'Configuration is scoped to another unit or single municipality in the county and does not cover this jurisdiction',
      matched_dimensions: {
        jurisdiction: false,
        parent: sameParentCounty,
        office_type: false,
        geography: false,
        term: false,
        contest: false,
      },
      covered_county_geoids: [],
      missing_county_geoids: [...params.administeringCounties],
      contest_anchor_keys: [],
    });
  }

  // Parent & jurisdiction matching.
  const isStatewideOrFederalOffice = params.authority === 'federal' || params.authority === 'state';
  const parentMatch =
    (entry.covers_child_units === true && sameParentCounty) ||
    (entry.jurisdiction_key !== null &&
      entry.jurisdiction_key !== undefined &&
      entry.jurisdiction_key === params.parentJurisdictionKey &&
      entry.covers_child_units === true);

  const jurisdictionMatch =
    exactUnitMatch ||
    parentMatch ||
    (isStatewideOrFederalOffice &&
      entry.covers_statewide === true &&
      !hasExplicitUnitRestriction) ||
    (!isStatewideOrFederalOffice &&
      entry.covers_local_offices === true &&
      !hasExplicitUnitRestriction &&
      reviewedParser &&
      (entry.office_types?.length ?? 0) > 0);

  // Office-type matching.
  const declaredOfficeTypes = entry.office_types ?? [];
  const officeTypeExplicitlyMatched =
    declaredOfficeTypes.length > 0 && declaredOfficeTypes.includes(watch.identity.office_type_id);
  const officeTypeExplicitlyExcluded =
    declaredOfficeTypes.length > 0 && !declaredOfficeTypes.includes(watch.identity.office_type_id);

  // Geography / multi-county matching.
  const statewideCoversAllCounties =
    !hasExplicitUnitRestriction &&
    adapterCounties.size === 0 &&
    (entry.covers_statewide === true || entry.covers_local_offices === true);

  const coveredCounties =
    params.administeringCounties.length === 0
      ? []
      : statewideCoversAllCounties
        ? [...params.administeringCounties]
        : params.administeringCounties.filter((geoid) => adapterCounties.has(geoid));
  const missingCounties = params.administeringCounties.filter(
    (geoid) => !coveredCounties.includes(geoid),
  );
  const geographyMatch =
    params.administeringCounties.length === 0
      ? jurisdictionMatch
      : missingCounties.length === 0 &&
        coveredCounties.length === params.administeringCounties.length;
  const partialCountyMatch =
    params.administeringCounties.length > 1 &&
    coveredCounties.length > 0 &&
    missingCounties.length > 0;

  // Contest & term matching.
  const fixedDates = new Set(entry.election_dates ?? []);
  const fixedKinds = new Set(entry.election_kinds ?? []);
  const matchingContests = params.contests.filter((contest) => {
    if (fixedDates.size > 0 && !fixedDates.has(contest.election_date)) return false;
    if (fixedKinds.size > 0 && !fixedKinds.has(contest.election_kind)) return false;
    if (contest.term_kind === 'appointed_remainder' && entry.covers_appointed_remainder === false) {
      return false;
    }
    return true;
  });

  const hasRemainderContestOnly =
    params.contests.length > 0 &&
    params.contests.every((contest) => contest.term_kind === 'appointed_remainder');
  const termMatch = !(hasRemainderContestOnly && entry.covers_appointed_remainder === false);
  const contestMatch =
    params.contests.length === 0 ? fixedDates.size === 0 : matchingContests.length > 0;

  const matchedContestInHourlyWindow =
    matchingContests.length > 0
      ? matchingContests.some((contest) => contest.in_hourly_window)
      : params.officeInHourlyWindow;

  // Association leads never establish verified seat coverage and stay in scope review.
  if (sourcePriority === 'association_lead') {
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'scope_review',
      poll_mode: address === null ? 'review_only' : 'daily_if_validated',
      hourly_eligible: false,
      counts_as_seat_coverage: false,
      reason:
        'Association lead is kept separate from official recaps and never establishes coverage',
      matched_dimensions: {
        jurisdiction: jurisdictionMatch,
        parent: parentMatch,
        office_type: officeTypeExplicitlyMatched,
        geography: geographyMatch,
        term: termMatch,
        contest: contestMatch,
      },
      covered_county_geoids: coveredCounties,
      missing_county_geoids: missingCounties,
      contest_anchor_keys: matchingContests.map((contest) => contest.contest_anchor_key),
    });
  }

  // If adapter explicitly declares office types or fixed election dates and does not match, it is
  // not applicable to this seat (unless explicitly attached as a unit adapter, in which case keep
  // it visible for scope review).
  if (
    (officeTypeExplicitlyExcluded ||
      (fixedDates.size > 0 && params.contests.length > 0 && !contestMatch)) &&
    !explicitlyListedOnUnit
  ) {
    if (!listedInStateSignals) {
      return null;
    }
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'not_applicable',
      poll_mode: address === null ? 'review_only' : 'daily_if_validated',
      hourly_eligible: false,
      counts_as_seat_coverage: false,
      reason: officeTypeExplicitlyExcluded
        ? 'Adapter office types do not include this office'
        : 'Adapter fixed election date or phase does not match modeled contests',
      matched_dimensions: {
        jurisdiction: jurisdictionMatch,
        parent: parentMatch,
        office_type: officeTypeExplicitlyMatched,
        geography: geographyMatch,
        term: termMatch,
        contest: contestMatch,
      },
      covered_county_geoids: coveredCounties,
      missing_county_geoids: missingCounties,
      contest_anchor_keys: [],
    });
  }

  // Multi-county partial coverage: an adapter covering only a subset of administering counties
  // never claims full seat coverage.
  if (
    partialCountyMatch &&
    (exactUnitMatch || parentMatch || explicitlyListedOnUnit) &&
    officeTypeExplicitlyMatched &&
    reviewedParser &&
    termMatch &&
    contestMatch &&
    !params.mapRebindRequired
  ) {
    const canHourly = address !== null && entry.conditional && matchedContestInHourlyWindow;
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'partial_county_coverage',
      poll_mode: address === null ? 'review_only' : canHourly ? 'hourly' : 'daily',
      hourly_eligible: canHourly,
      counts_as_seat_coverage: false,
      reason: `Covers ${String(coveredCounties.length)} of ${String(params.administeringCounties.length)} administering counties; missing counties stay in discovery`,
      matched_dimensions: {
        jurisdiction: jurisdictionMatch,
        parent: parentMatch,
        office_type: officeTypeExplicitlyMatched,
        geography: false,
        term: termMatch,
        contest: contestMatch,
      },
      covered_county_geoids: coveredCounties,
      missing_county_geoids: missingCounties,
      contest_anchor_keys: matchingContests.map((contest) => contest.contest_anchor_key),
    });
  }

  // Verified full seat coverage requires ALL six dimensions plus a reviewed contest parser,
  // an address, no finance-only shortcut, and no map rebind hold.
  const verifiedFullCoverage =
    !isFinance &&
    !params.mapRebindRequired &&
    address !== null &&
    reviewedParser &&
    jurisdictionMatch &&
    officeTypeExplicitlyMatched &&
    geographyMatch &&
    termMatch &&
    contestMatch;

  if (verifiedFullCoverage) {
    const canHourly = entry.conditional && matchedContestInHourlyWindow;
    return AdapterScopeEvaluationSchema.parse({
      adapter_id: entry.id,
      state: entry.state,
      method: entry.method,
      conditional: entry.conditional,
      address,
      is_finance_registration: isFinance,
      is_table_adapter: isTable,
      reviewed_contest_parser: reviewedParser,
      source_priority: sourcePriority,
      verdict: 'covered',
      poll_mode: canHourly ? 'hourly' : 'daily',
      hourly_eligible: canHourly,
      counts_as_seat_coverage: true,
      reason:
        'Verified jurisdiction, office type, county geography, term, contest, and parser scope',
      matched_dimensions: {
        jurisdiction: jurisdictionMatch,
        parent: parentMatch,
        office_type: officeTypeExplicitlyMatched,
        geography: geographyMatch,
        term: termMatch,
        contest: contestMatch,
      },
      covered_county_geoids: coveredCounties,
      missing_county_geoids: [],
      contest_anchor_keys: matchingContests.map((contest) => contest.contest_anchor_key),
    });
  }

  // Otherwise, if the adapter is a state/federal signal candidate or explicitly attached to the
  // unit, emit a `scope_review` record (never claiming verified seat coverage merely because a
  // state has an adapter).
  if (!explicitlyListedOnUnit && !listedInStateSignals && !exactUnitMatch && !sameParentCounty) {
    return null;
  }

  const pollMode: AdapterPollMode =
    address === null
      ? 'review_only'
      : entry.conditional && matchedContestInHourlyWindow
        ? 'hourly_if_validated'
        : 'daily_if_validated';

  const reviewReasons: string[] = [];
  if (params.mapRebindRequired) reviewReasons.push('map vintage rebind required');
  if (isFinance) reviewReasons.push('finance registration signal only (not ballot coverage)');
  if (!reviewedParser) reviewReasons.push('unverified contest parser');
  if (!jurisdictionMatch) reviewReasons.push('unverified jurisdiction scope');
  if (!officeTypeExplicitlyMatched) reviewReasons.push('unverified office type scope');
  if (!geographyMatch) reviewReasons.push('unverified county geography scope');
  if (!termMatch) reviewReasons.push('remainder term coverage not verified');
  if (!contestMatch) reviewReasons.push('contest date or phase not matched');
  if (address === null) reviewReasons.push('missing source address');

  return AdapterScopeEvaluationSchema.parse({
    adapter_id: entry.id,
    state: entry.state,
    method: entry.method,
    conditional: entry.conditional,
    address,
    is_finance_registration: isFinance,
    is_table_adapter: isTable,
    reviewed_contest_parser: reviewedParser,
    source_priority: sourcePriority,
    verdict: 'scope_review',
    poll_mode: pollMode,
    hourly_eligible: pollMode === 'hourly_if_validated',
    counts_as_seat_coverage: false,
    reason: reviewReasons.join('; '),
    matched_dimensions: {
      jurisdiction: jurisdictionMatch,
      parent: parentMatch,
      office_type: officeTypeExplicitlyMatched,
      geography: geographyMatch,
      term: termMatch,
      contest: contestMatch,
    },
    covered_county_geoids: coveredCounties,
    missing_county_geoids: missingCounties,
    contest_anchor_keys: matchingContests.map((contest) => contest.contest_anchor_key),
  });
}

function buildLookupIndex(watchRecords: readonly OfficeWatchRecord[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const record of watchRecords) {
    map.set(record.watch_key, record.watch_key);
    if (record.slug !== null) {
      map.set(record.slug, record.watch_key);
    }
    if (!map.has(record.legacy_identity)) {
      map.set(record.legacy_identity, record.watch_key);
    }
    for (const redirect of record.redirects) {
      if (redirect.from_slug !== null && !map.has(redirect.from_slug)) {
        map.set(redirect.from_slug, record.watch_key);
      }
      if (redirect.from_watch_key !== null && !map.has(redirect.from_watch_key)) {
        map.set(redirect.from_watch_key, record.watch_key);
      }
    }
  }
  return map;
}

/**
 * Binds every future contest, filing track, jurisdiction/county scope, daily discovery signal,
 * reconciliation check, and review queue item to the office watch records in shadow mode.
 */
export function buildOfficeCoverage(input: BuildOfficeCoverageInput): BuildOfficeCoverageResult {
  const signalCatalog: Readonly<Record<string, DailySignalDescriptor>> = {
    ...DEFAULT_STATE_DAILY_SIGNALS,
    ...(input.stateSignals ?? {}),
  };

  const registryEntries = mergeRegistryEntries(
    input.registryEntries ?? [],
    input.filingAdapters ?? [],
    input.tableAdapterConfigs ?? [],
  );

  const watchLookup = buildLookupIndex(input.watchRecords);
  const watchByKey = new Map<string, OfficeWatchRecord>(
    input.watchRecords.map((record) => [record.watch_key, record]),
  );

  const jurisdictionByKey = new Map<string, CoverageJurisdictionInput>(
    (input.jurisdictions ?? []).map((unit) => [unit.source_key, unit]),
  );
  const districtByKey = new Map<string, CoverageDistrictInput>(
    (input.districts ?? []).map((district) => [district.source_key, district]),
  );

  const metaByWatchKey = new Map<string, CoverageOfficeMetaInput>();
  for (const meta of input.officeMeta ?? []) {
    const watchKey = watchLookup.get(meta.office_lookup);
    if (watchKey !== undefined && !metaByWatchKey.has(watchKey)) {
      metaByWatchKey.set(watchKey, meta);
    }
  }

  const migrationsByWatchKey = new Map<string, UnresolvedMigration[]>();
  for (const migration of input.unresolvedMigrations ?? []) {
    for (const key of [...migration.from_watch_keys, ...migration.to_watch_keys]) {
      const list = migrationsByWatchKey.get(key) ?? [];
      list.push(migration);
      migrationsByWatchKey.set(key, list);
    }
  }

  const tracksByElectionKey = new Map<string, CoverageTrackInput[]>();
  for (const track of input.tracks ?? []) {
    const list = tracksByElectionKey.get(track.election_key) ?? [];
    list.push(track);
    tracksByElectionKey.set(track.election_key, list);
  }

  const certByElectionKey = new Map<string, CertificationRow>(
    (input.certifications ?? []).map((row) => [row.election_key, row]),
  );

  const contestsByWatchKey = new Map<string, CoverageContestInput[]>();
  for (const contest of input.contests ?? []) {
    const watchKey = watchLookup.get(contest.office_lookup);
    if (watchKey === undefined) continue;
    const list = contestsByWatchKey.get(watchKey) ?? [];
    list.push(contest);
    contestsByWatchKey.set(watchKey, list);
  }

  const specialOrdersByWatchKey = new Map<string, SpecialOrderOverrideInput[]>();
  for (const order of input.specialOrders ?? []) {
    const watchKey = watchLookup.get(order.office_lookup);
    if (watchKey === undefined) continue;
    const list = specialOrdersByWatchKey.get(watchKey) ?? [];
    list.push(order);
    specialOrdersByWatchKey.set(watchKey, list);
  }

  const clerkLeadsByWatchKey = new Map<string, DatedClerkLead[]>();
  for (const lead of input.clerkLeads ?? []) {
    const watchKey = watchLookup.get(lead.office_lookup);
    if (watchKey === undefined) continue;
    const list = clerkLeadsByWatchKey.get(watchKey) ?? [];
    list.push(DatedClerkLeadSchema.parse(lead));
    clerkLeadsByWatchKey.set(watchKey, list);
  }

  const registrationsByWatchKey = new Map<string, EarlyRegistrationLead[]>();
  for (const reg of input.earlyRegistrations ?? []) {
    const watchKey = watchLookup.get(reg.office_lookup);
    if (watchKey === undefined) continue;
    const list = registrationsByWatchKey.get(watchKey) ?? [];
    list.push(EarlyRegistrationLeadSchema.parse(reg));
    registrationsByWatchKey.set(watchKey, list);
  }

  // Build deduplicated council_review_only items: one registration event per (authority, cycle,
  // candidacy_id), holding the full set of possible target offices and never counting as a filing.
  const councilReviewByKey = new Map<string, CouncilReviewItem>();
  const councilReviewsByWatchKey = new Map<string, CouncilReviewItem[]>();
  for (const lead of input.councilReviewLeads ?? []) {
    const targetWatchKeys = uniqueSorted(
      lead.candidate_office_lookups
        .map((lookup) => watchLookup.get(lookup))
        .filter((value): value is string => value !== undefined),
    );
    if (targetWatchKeys.length === 0) continue;
    const reviewId = `${lead.authority}|${lead.cycle}|${lead.candidacy_id}`;
    const existing = councilReviewByKey.get(reviewId);
    const mergedKeys = uniqueSorted([
      ...(existing?.candidate_watch_keys ?? []),
      ...targetWatchKeys,
    ]);
    const mergedSlugs = uniqueSorted(
      mergedKeys
        .map((key) => watchByKey.get(key)?.slug)
        .filter((slug): slug is string => slug !== null && slug !== undefined),
    );
    const item = CouncilReviewItemSchema.parse({
      review_id: reviewId,
      authority: lead.authority,
      cycle: lead.cycle,
      candidacy_id: lead.candidacy_id,
      candidate_watch_keys: mergedKeys,
      candidate_slugs: mergedSlugs,
      reason: lead.reason,
      review_only: true,
      countable_filing: false,
      requires_position_proof: true,
    });
    councilReviewByKey.set(reviewId, item);
  }
  const councilReviews = [...councilReviewByKey.values()].sort((a, b) =>
    byteOrder(a.review_id, b.review_id),
  );
  for (const item of councilReviews) {
    for (const watchKey of item.candidate_watch_keys) {
      const list = councilReviewsByWatchKey.get(watchKey) ?? [];
      list.push(item);
      councilReviewsByWatchKey.set(watchKey, list);
    }
  }

  // Detect same-title office collisions across identical (state, jurisdiction, office_type, district,
  // normalized title). Distinct modeled election dates separate term groups without conflation;
  // identical or missing dates hold for explicit position proof.
  const collisionBuckets = new Map<string, OfficeWatchRecord[]>();
  for (const watch of input.watchRecords) {
    if (watch.lifecycle !== 'active') continue;
    const meta = metaByWatchKey.get(watch.watch_key);
    const title = meta?.title ?? watch.slug ?? watch.identity.role_key;
    const normalizedTitle = normalizeTitleForCollision(title);
    const bucketKey = [
      watch.identity.state,
      watch.identity.jurisdiction_key,
      watch.identity.office_type_id,
      watch.identity.district_key,
      normalizedTitle,
    ].join('|');
    const list = collisionBuckets.get(bucketKey) ?? [];
    list.push(watch);
    collisionBuckets.set(bucketKey, list);
  }

  const identityReviews: IdentityReviewItem[] = [];
  const identityReviewByWatchKey = new Map<string, IdentityReviewItem>();
  for (const [bucketKey, watches] of [...collisionBuckets.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    if (watches.length < 2) continue;
    const sortedWatches = [...watches].sort((a, b) => byteOrder(a.watch_key, b.watch_key));
    const perWatchDates = sortedWatches.map((watch) =>
      uniqueSorted(
        (contestsByWatchKey.get(watch.watch_key) ?? []).map((contest) => contest.election_date),
      ),
    );
    const allDates = uniqueSorted(perWatchDates.flat());
    const everyWatchHasDate = perWatchDates.every((dates) => dates.length > 0);
    const distinctDateSets =
      everyWatchHasDate &&
      new Set(perWatchDates.map((dates) => dates.join(','))).size === sortedWatches.length;

    const first = sortedWatches[0];
    if (first === undefined) continue;
    const normalizedTitle = normalizeTitleForCollision(
      metaByWatchKey.get(first.watch_key)?.title ?? first.slug ?? first.identity.role_key,
    );
    const reviewItem = IdentityReviewItemSchema.parse({
      review_id: `collision|${bucketKey}`,
      kind: distinctDateSets ? 'distinct_term_group_review' : 'ambiguous_office_collision',
      state: first.identity.state,
      jurisdiction_key: first.identity.jurisdiction_key,
      office_type_id: first.identity.office_type_id,
      district_key: first.identity.district_key,
      normalized_title: normalizedTitle,
      watch_keys: sortedWatches.map((watch) => watch.watch_key),
      slugs: uniqueSorted(
        sortedWatches.map((watch) => watch.slug).filter((slug): slug is string => slug !== null),
      ),
      distinct_election_dates: allDates,
      requires_position_proof: !distinctDateSets,
      countable_filing: false,
      reason: distinctDateSets
        ? 'Multiple offices share a title with distinct modeled election dates; preserve term classes separately and verify division proof'
        : 'Multiple offices share a title without distinct dates or explicit position proof; hold placement until position and charter proof exist',
    });
    identityReviews.push(reviewItem);
    for (const watch of sortedWatches) {
      identityReviewByWatchKey.set(watch.watch_key, reviewItem);
    }
  }

  const records: OfficeCoverageRecord[] = [];
  const discoveryWork: DiscoveryWorkItem[] = [];

  const sortedWatches = [...input.watchRecords].sort((a, b) => byteOrder(a.watch_key, b.watch_key));

  for (const watch of sortedWatches) {
    const meta = metaByWatchKey.get(watch.watch_key);
    const jurisdiction = jurisdictionByKey.get(watch.identity.jurisdiction_key);
    const district = districtByKey.get(watch.identity.district_key);
    const jurisdictionKind = meta?.jurisdiction_kind ?? jurisdiction?.kind ?? null;
    const authority = deriveAuthority(watch, jurisdictionKind);
    const seatStructure = deriveSeatStructure(watch, meta, district);
    const parentJurisdictionKey = meta?.parent_jurisdiction_key ?? jurisdiction?.parent_key ?? null;
    const administeringCounties = collectAdministeringCounties(watch, meta, jurisdiction, district);
    const timezone = resolveTimezone(watch.identity.state, jurisdiction?.timezone, input.zoneOf);
    const localDay = resolveLocalDay(input.now, timezone, input.localDay);
    const title = meta?.title ?? watch.slug ?? watch.identity.role_key;

    const watchMigrations = migrationsByWatchKey.get(watch.watch_key) ?? [];
    const hasMapMigration = watchMigrations.some(
      (migration) =>
        migration.kind === 'map_vintage_changed' ||
        migration.kind === 'split' ||
        migration.kind === 'merger' ||
        migration.kind === 'changed_division',
    );
    const districtMapMismatch =
      district?.map_vintage !== undefined &&
      district.map_vintage !== null &&
      watch.identity.map_vintage !== null &&
      district.map_vintage !== watch.identity.map_vintage;

    const rawContests = contestsByWatchKey.get(watch.watch_key) ?? [];
    const specialOrders = specialOrdersByWatchKey.get(watch.watch_key) ?? [];
    const specialBySupersededKey = new Map<string, SpecialOrderOverrideInput>();
    const standaloneSpecials: SpecialOrderOverrideInput[] = [];
    for (const order of specialOrders) {
      if (order.supersedes_election_key !== null && order.supersedes_election_key !== undefined) {
        specialBySupersededKey.set(order.supersedes_election_key, order);
      } else {
        standaloneSpecials.push(order);
      }
    }

    const activeContests: BoundContest[] = [];
    const historicalMapContests: BoundContest[] = [];

    for (const rawContest of rawContests) {
      const supersedingSpecial = specialBySupersededKey.get(rawContest.source_key) ?? null;
      const effectiveDate = supersedingSpecial?.election_date ?? rawContest.election_date;
      const effectiveKind = supersedingSpecial?.kind ?? rawContest.kind;
      const effectiveParty = supersedingSpecial?.party ?? rawContest.party ?? null;
      const effectiveTermKind = supersedingSpecial?.term_kind ?? rawContest.term_kind ?? 'full';
      const effectiveRemainderEnds =
        supersedingSpecial?.remainder_ends_on ?? rawContest.remainder_ends_on ?? null;
      const effectiveMapVintage =
        supersedingSpecial?.effective_map_vintage ??
        rawContest.effective_map_vintage ??
        district?.map_vintage ??
        watch.identity.map_vintage;
      const mapVintageMatches =
        watch.identity.map_vintage === null ||
        effectiveMapVintage === null ||
        effectiveMapVintage === watch.identity.map_vintage;
      const historicalHold = !mapVintageMatches;

      const contestAnchorKey = buildContestAnchorKey({
        watchKey: watch.watch_key,
        electionKey: rawContest.source_key,
        electionDate: effectiveDate,
        electionKind: effectiveKind,
        partyTrack: effectiveParty,
        termKind: effectiveTermKind,
        effectiveMapVintage,
        seatStructure,
      });

      const boundTracks = expandBoundTracksForContest({
        contestAnchorKey,
        electionKey: rawContest.source_key,
        electionKind: effectiveKind,
        partyTrack: effectiveParty,
        rawTracks: tracksByElectionKey.get(rawContest.source_key) ?? [],
        specialOrder: supersedingSpecial,
        localDay,
      });

      const cert = certByElectionKey.get(rawContest.source_key);
      const seatsUp =
        seatStructure === 'unresolved_pool'
          ? null
          : (rawContest.seats_up ?? meta?.seats_up_next ?? watch.sized_slots);
      const voteLimit =
        seatStructure === 'at_large_pool'
          ? (rawContest.vote_limit ?? meta?.vote_limit ?? seatsUp)
          : null;

      const boundContest = BoundContestSchema.parse({
        contest_anchor_key: contestAnchorKey,
        election_key: rawContest.source_key,
        election_origin:
          supersedingSpecial !== null ? 'special_order' : (rawContest.origin ?? 's04-expand'),
        election_date: effectiveDate,
        election_kind: effectiveKind,
        party_track: effectiveParty,
        term_kind: effectiveTermKind,
        remainder_ends_on: effectiveRemainderEnds,
        seat_structure: seatStructure,
        seats_up: seatsUp,
        vote_limit: voteLimit,
        effective_map_vintage: effectiveMapVintage,
        map_vintage_matches_watch: mapVintageMatches,
        historical_boundary_hold: historicalHold,
        special_order_applied: supersedingSpecial !== null,
        special_order_source_url: supersedingSpecial?.source_url ?? null,
        certification_checkpoint:
          cert !== undefined
            ? {
                date: cert.date,
                citation: cert.citation,
                source_url: cert.source_url,
                verified_proof: false,
              }
            : null,
        tracks: boundTracks,
        has_track_on_contest: boundTracks.length > 0,
        has_unknown_opening_track: boundTracks.some((track) => track.unknown_opening),
        in_hourly_window: boundTracks.some((track) => track.in_hourly_window),
        matched_adapter_ids: [],
        scope_review_adapter_ids: [],
      });

      if (historicalHold) {
        historicalMapContests.push(boundContest);
      } else {
        activeContests.push(boundContest);
      }
    }

    // Standalone special election writs that do not supersede a regular modeled election.
    for (const order of standaloneSpecials) {
      const effectiveKind = order.kind ?? 'special';
      const effectiveParty = order.party ?? null;
      const effectiveTermKind = order.term_kind ?? 'appointed_remainder';
      const effectiveMapVintage = order.effective_map_vintage ?? watch.identity.map_vintage;
      const mapVintageMatches =
        watch.identity.map_vintage === null ||
        effectiveMapVintage === null ||
        effectiveMapVintage === watch.identity.map_vintage;
      const contestAnchorKey = buildContestAnchorKey({
        watchKey: watch.watch_key,
        electionKey: order.source_key,
        electionDate: order.election_date,
        electionKind: effectiveKind,
        partyTrack: effectiveParty,
        termKind: effectiveTermKind,
        effectiveMapVintage,
        seatStructure,
      });
      const boundTracks = expandBoundTracksForContest({
        contestAnchorKey,
        electionKey: order.source_key,
        electionKind: effectiveKind,
        partyTrack: effectiveParty,
        rawTracks: [],
        specialOrder: order,
        localDay,
      });
      const seatsUp =
        seatStructure === 'unresolved_pool' ? null : (meta?.seats_up_next ?? watch.sized_slots);
      const boundContest = BoundContestSchema.parse({
        contest_anchor_key: contestAnchorKey,
        election_key: order.source_key,
        election_origin: 'special_order',
        election_date: order.election_date,
        election_kind: effectiveKind,
        party_track: effectiveParty,
        term_kind: effectiveTermKind,
        remainder_ends_on: order.remainder_ends_on ?? null,
        seat_structure: seatStructure,
        seats_up: seatsUp,
        vote_limit: seatStructure === 'at_large_pool' ? (meta?.vote_limit ?? seatsUp) : null,
        effective_map_vintage: effectiveMapVintage,
        map_vintage_matches_watch: mapVintageMatches,
        historical_boundary_hold: !mapVintageMatches,
        special_order_applied: true,
        special_order_source_url: order.source_url ?? null,
        certification_checkpoint: null,
        tracks: boundTracks,
        has_track_on_contest: boundTracks.length > 0,
        has_unknown_opening_track: boundTracks.some((track) => track.unknown_opening),
        in_hourly_window: boundTracks.some((track) => track.in_hourly_window),
        matched_adapter_ids: [],
        scope_review_adapter_ids: [],
      });
      if (!mapVintageMatches) {
        historicalMapContests.push(boundContest);
      } else {
        activeContests.push(boundContest);
      }
    }

    activeContests.sort(
      (a, b) =>
        byteOrder(a.election_date, b.election_date) ||
        byteOrder(a.contest_anchor_key, b.contest_anchor_key),
    );
    historicalMapContests.sort(
      (a, b) =>
        byteOrder(a.election_date, b.election_date) ||
        byteOrder(a.contest_anchor_key, b.contest_anchor_key),
    );

    const mapRebindRequired =
      watch.rebind_required ||
      hasMapMigration ||
      districtMapMismatch ||
      historicalMapContests.length > 0;

    // Daily signals: always bind state signal, and ALSO bind US signal for federal offices.
    const dailySignals: DailySignalBinding[] = [];
    const stateSignal = signalCatalog[watch.identity.state] ?? {
      state: watch.identity.state,
      adapter_ids: [],
      signal: 'state and local election authority notice and registration inventory',
      lead_url: null,
    };
    dailySignals.push(
      DailySignalBindingSchema.parse({
        state: stateSignal.state,
        signal: stateSignal.signal,
        lead_url: stateSignal.lead_url,
        adapter_ids: uniqueSorted(stateSignal.adapter_ids),
      }),
    );
    if (authority === 'federal') {
      const usSignal = signalCatalog['US'];
      if (usSignal !== undefined) {
        dailySignals.push(
          DailySignalBindingSchema.parse({
            state: usSignal.state,
            signal: usSignal.signal,
            lead_url: usSignal.lead_url,
            adapter_ids: uniqueSorted(usSignal.adapter_ids),
          }),
        );
      }
    }

    const stateSignalAdapterIds = new Set<string>(
      dailySignals.flatMap((binding) => binding.adapter_ids),
    );
    const unitAdapterIds = new Set<string>(meta?.unit_adapter_ids ?? []);
    const officeInHourlyWindow = activeContests.some((contest) => contest.in_hourly_window);

    // Evaluate all candidate filing adapters against the 6 scope dimensions.
    const evaluations: AdapterScopeEvaluation[] = [];
    for (const entry of registryEntries) {
      const evaluated = evaluateAdapterForOffice({
        entry,
        watch,
        authority,
        parentJurisdictionKey,
        administeringCounties,
        unitAdapterIds,
        stateSignalAdapterIds,
        contests: activeContests,
        officeInHourlyWindow,
        mapRebindRequired,
      });
      if (evaluated !== null) {
        evaluations.push(evaluated);
      }
    }
    evaluations.sort((a, b) => byteOrder(a.adapter_id, b.adapter_id));

    // Attach matched and scope-review adapters to each bound contest, preserving multiple lists on
    // the same contest date independently.
    const contestsWithAdapters = activeContests.map((contest) => {
      const matchedIds = uniqueSorted(
        evaluations
          .filter(
            (ev) =>
              (ev.verdict === 'covered' || ev.verdict === 'partial_county_coverage') &&
              ev.contest_anchor_keys.includes(contest.contest_anchor_key),
          )
          .map((ev) => ev.adapter_id),
      );
      const reviewIds = uniqueSorted(
        evaluations
          .filter(
            (ev) =>
              ev.verdict === 'scope_review' &&
              ev.contest_anchor_keys.includes(contest.contest_anchor_key),
          )
          .map((ev) => ev.adapter_id),
      );
      return BoundContestSchema.parse({
        ...contest,
        matched_adapter_ids: matchedIds,
        scope_review_adapter_ids: reviewIds,
      });
    });

    // Multi-county coverage aggregation: when active contests exist, require all administering
    // counties to be covered on the same upcoming contest rather than unioning across unrelated
    // election cycles.
    const multiCounty = administeringCounties.length > 1;
    const coveredCountiesSet = new Set<string>();
    const contributingMultiCountyAdapterIds = new Set<string>();
    const nextActiveContest = contestsWithAdapters[0];
    if (multiCounty && nextActiveContest !== undefined) {
      for (const ev of evaluations) {
        if (
          (ev.verdict === 'covered' || ev.verdict === 'partial_county_coverage') &&
          ev.contest_anchor_keys.includes(nextActiveContest.contest_anchor_key)
        ) {
          for (const geoid of ev.covered_county_geoids) {
            coveredCountiesSet.add(geoid);
          }
          contributingMultiCountyAdapterIds.add(ev.adapter_id);
        }
      }
    } else {
      for (const ev of evaluations) {
        if (ev.verdict === 'covered' || ev.verdict === 'partial_county_coverage') {
          for (const geoid of ev.covered_county_geoids) {
            coveredCountiesSet.add(geoid);
          }
          contributingMultiCountyAdapterIds.add(ev.adapter_id);
        }
      }
    }
    const coveredCounties = uniqueSorted(coveredCountiesSet);
    const missingCounties = administeringCounties.filter((geoid) => !coveredCountiesSet.has(geoid));

    const multiCountyFullyCoveredByUnion =
      multiCounty && missingCounties.length === 0 && contributingMultiCountyAdapterIds.size > 0;

    const verifiedAdapters = uniqueSorted(
      evaluations
        .filter(
          (ev) =>
            ev.verdict === 'covered' ||
            (multiCountyFullyCoveredByUnion &&
              ev.verdict === 'partial_county_coverage' &&
              contributingMultiCountyAdapterIds.has(ev.adapter_id)),
        )
        .map((ev) => ev.adapter_id),
    );
    const partialCountyAdapters = uniqueSorted(
      evaluations
        .filter((ev) => ev.verdict === 'partial_county_coverage')
        .map((ev) => ev.adapter_id),
    );
    const scopeReviewAdapters = uniqueSorted(
      evaluations.filter((ev) => ev.verdict === 'scope_review').map((ev) => ev.adapter_id),
    );
    const rejectedInheritedCountyAdapters = uniqueSorted(
      evaluations
        .filter((ev) => ev.verdict === 'inherited_county_unit_mismatch')
        .map((ev) => ev.adapter_id),
    );
    const excludedAdapters = uniqueSorted(
      evaluations.filter((ev) => ev.verdict === 'excluded_by_policy').map((ev) => ev.adapter_id),
    );
    const officialRecapSources = uniqueSorted(
      evaluations
        .filter(
          (ev) =>
            ev.source_priority === 'official_recap' &&
            ev.verdict !== 'not_applicable' &&
            ev.verdict !== 'inherited_county_unit_mismatch',
        )
        .map((ev) => ev.adapter_id),
    );
    const associationLeadSources = uniqueSorted(
      evaluations
        .filter((ev) => ev.source_priority === 'association_lead')
        .map((ev) => ev.adapter_id),
    );

    const identityReview = identityReviewByWatchKey.get(watch.watch_key) ?? null;
    const councilReviewOnly = councilReviewsByWatchKey.get(watch.watch_key) ?? [];
    const unknownCalendar = contestsWithAdapters.length === 0;
    const unknownOpening = contestsWithAdapters.some(
      (contest) => contest.has_unknown_opening_track,
    );

    const hasAmbiguousIdentityHold =
      identityReview !== null && identityReview.kind === 'ambiguous_office_collision';

    let coverageStatus: OfficeCoverageStatus;
    if (mapRebindRequired) {
      coverageStatus = 'map_rebind_hold';
    } else if (hasAmbiguousIdentityHold) {
      coverageStatus = 'identity_review_hold';
    } else if (unknownCalendar) {
      coverageStatus = 'unknown_calendar';
    } else if (multiCounty && missingCounties.length > 0 && coveredCounties.length > 0) {
      coverageStatus = 'partial_county_coverage';
    } else if (verifiedAdapters.length > 0 && missingCounties.length === 0) {
      coverageStatus = 'covered';
    } else if (scopeReviewAdapters.length > 0 || partialCountyAdapters.length > 0) {
      coverageStatus = 'scope_review';
    } else {
      coverageStatus = 'missing_adapter';
    }

    const hasVerifiedSeatCoverage =
      coverageStatus === 'covered' &&
      verifiedAdapters.length > 0 &&
      missingCounties.length === 0 &&
      !mapRebindRequired;

    const hourlyPollEligible = officeInHourlyWindow && evaluations.some((ev) => ev.hourly_eligible);

    // Separate reconciliations for election date, tracks, and appointed remainders.
    const clerkLeads = (clerkLeadsByWatchKey.get(watch.watch_key) ?? []).sort((a, b) =>
      byteOrder(a.election_date, b.election_date),
    );
    const earlyRegistrations = (registrationsByWatchKey.get(watch.watch_key) ?? []).sort((a, b) =>
      byteOrder(a.candidacy_id, b.candidacy_id),
    );

    const modeledDates = uniqueSorted(contestsWithAdapters.map((contest) => contest.election_date));
    const specialOrderDates = uniqueSorted(
      contestsWithAdapters
        .filter((contest) => contest.special_order_applied)
        .map((contest) => contest.election_date),
    );
    const clerkLeadDates = uniqueSorted(clerkLeads.map((lead) => lead.election_date));
    const modeledDateSet = new Set(modeledDates);
    const dateMismatchRequiresClerkReview = clerkLeadDates.some(
      (date) => !modeledDateSet.has(date),
    );
    const nextVoteDay = modeledDates[0] ?? null;
    const missingTrackOnNextVoteDay =
      nextVoteDay !== null &&
      contestsWithAdapters
        .filter((contest) => contest.election_date === nextVoteDay)
        .every((contest) => !contest.has_track_on_contest);

    const allTracks = contestsWithAdapters.flatMap((contest) => contest.tracks);
    const presentTrackKinds = uniqueSorted(
      allTracks.map((track) => track.track_kind),
    ) as CoverageTrackKind[];
    const trackCountByDate = new Map<string, number>();
    const adapterSetByDate = new Map<string, Set<string>>();
    for (const contest of contestsWithAdapters) {
      trackCountByDate.set(
        contest.election_date,
        (trackCountByDate.get(contest.election_date) ?? 0) + contest.tracks.length,
      );
      const set = adapterSetByDate.get(contest.election_date) ?? new Set<string>();
      for (const adapterId of [
        ...contest.matched_adapter_ids,
        ...contest.scope_review_adapter_ids,
      ]) {
        set.add(adapterId);
      }
      adapterSetByDate.set(contest.election_date, set);
    }
    const sameDateMultiTrackDates = uniqueSorted(
      [...trackCountByDate.entries()].filter(([, count]) => count >= 2).map(([date]) => date),
    );
    const sameDateMultiListDates = uniqueSorted(
      [...adapterSetByDate.entries()].filter(([, set]) => set.size >= 2).map(([date]) => date),
    );

    const remainderContests = contestsWithAdapters.filter(
      (contest) => contest.term_kind === 'appointed_remainder',
    );
    const fullTermDates = new Set(
      contestsWithAdapters
        .filter((contest) => contest.term_kind === 'full')
        .map((contest) => contest.election_date),
    );
    const coexistsWithFullTermSameDate = remainderContests.some((contest) =>
      fullTermDates.has(contest.election_date),
    );
    const remainderEndDates = uniqueSorted([
      ...watch.appointments
        .map((appointment) => appointment.remainder_ends_on)
        .filter((value): value is string => value !== null),
      ...remainderContests
        .map((contest) => contest.remainder_ends_on)
        .filter((value): value is string => value !== null),
    ]);
    const hasActiveAppointment = watch.appointments.length > 0;
    const hasRemainderContest = remainderContests.length > 0;
    const requiresRemainderReview =
      hasActiveAppointment || hasRemainderContest || coexistsWithFullTermSameDate;

    const reconciliation = ReconciliationStateSchema.parse({
      election_date: {
        modeled_dates: modeledDates,
        special_order_dates: specialOrderDates,
        clerk_lead_dates: clerkLeadDates,
        unknown_calendar: unknownCalendar,
        date_mismatch_requires_clerk_review: dateMismatchRequiresClerkReview,
        missing_track_on_next_vote_day: missingTrackOnNextVoteDay,
      },
      track: {
        present_track_kinds: presentTrackKinds,
        total_tracks: allTracks.length,
        unknown_opening_tracks: allTracks.filter((track) => track.unknown_opening).length,
        same_date_multi_track_dates: sameDateMultiTrackDates,
        same_date_multi_list_dates: sameDateMultiListDates,
      },
      appointed_remainder: {
        has_active_appointment: hasActiveAppointment,
        appointment_count: watch.appointments.length,
        has_remainder_contest: hasRemainderContest,
        remainder_contest_keys: uniqueSorted(
          remainderContests.map((contest) => contest.election_key),
        ),
        coexists_with_full_term_same_date: coexistsWithFullTermSameDate,
        remainder_end_dates: remainderEndDates,
        requires_remainder_review: requiresRemainderReview,
      },
    });

    const fallback = AUTHORITY_DISCOVERY_FALLBACKS[authority];
    const firstSourceToTry =
      verifiedAdapters[0] ??
      officialRecapSources[0] ??
      scopeReviewAdapters[0] ??
      fallback.first_check;

    const fieldPolicies = buildFieldPolicies(watch, watch.election_schedule.expected_event_overdue);

    const keepDiscoveryActive = watch.lifecycle === 'active';

    const record = OfficeCoverageRecordSchema.parse({
      watch_key: watch.watch_key,
      identity: watch.identity,
      slug: watch.slug,
      title,
      state: watch.identity.state,
      authority,
      local_day: localDay,
      timezone,
      seat_structure: seatStructure,
      capacity_mode: watch.capacity_mode,
      parent_jurisdiction_key: parentJurisdictionKey,
      administering_county_geoids: administeringCounties,
      multi_county: multiCounty,
      covered_county_geoids: coveredCounties,
      missing_county_geoids: missingCounties,
      coverage_status: coverageStatus,
      has_verified_seat_coverage: hasVerifiedSeatCoverage,
      keep_discovery_active: keepDiscoveryActive,
      permit_automatic_placement: false,
      hourly_poll_eligible: hourlyPollEligible,
      in_hourly_window: officeInHourlyWindow,
      unknown_opening: unknownOpening,
      unknown_calendar: unknownCalendar,
      map_rebind_required: mapRebindRequired,
      contests: contestsWithAdapters,
      historical_map_contests: historicalMapContests,
      adapter_evaluations: evaluations,
      verified_adapters: verifiedAdapters,
      scope_review_adapters: scopeReviewAdapters,
      rejected_inherited_county_adapters: rejectedInheritedCountyAdapters,
      excluded_adapters: excludedAdapters,
      daily_signals: dailySignals,
      early_registrations: earlyRegistrations,
      clerk_leads: clerkLeads,
      reconciliation,
      field_policies: fieldPolicies,
      identity_review: identityReview,
      council_review_only: councilReviewOnly,
      official_recap_sources: officialRecapSources,
      association_lead_sources: associationLeadSources,
      first_source_to_try: firstSourceToTry,
      fallback_first_check: fallback.first_check,
      fallback_verify_and_recover: fallback.verify_and_recover,
    });
    records.push(record);

    // Never delay discovery until a filing window exists: emit due discovery work for every active
    // office watch, including filled seats, unknown calendars, missing openings, and missing adapters.
    if (keepDiscoveryActive) {
      const reasons: string[] = [];
      if (hourlyPollEligible) reasons.push('active_filing_or_petition_window_hourly_poll');
      else reasons.push('daily_continuous_discovery');
      if (unknownCalendar) reasons.push('unknown_calendar');
      if (unknownOpening) reasons.push('unknown_opening_date');
      if (coverageStatus === 'missing_adapter') reasons.push('missing_adapter');
      if (coverageStatus === 'scope_review') reasons.push('adapter_scope_review_required');
      if (coverageStatus === 'partial_county_coverage') {
        reasons.push('multi_county_missing_administering_county');
      }
      if (mapRebindRequired) reasons.push('map_vintage_rebind_required');
      if (hasAmbiguousIdentityHold) reasons.push('identity_position_proof_required');
      if (rejectedInheritedCountyAdapters.length > 0) {
        reasons.push('inherited_county_single_unit_excluded');
      }
      if (earlyRegistrations.length > 0) reasons.push('early_registration_monitoring');
      if (dateMismatchRequiresClerkReview) reasons.push('clerk_lead_date_reconciliation');
      if (missingTrackOnNextVoteDay) reasons.push('missing_track_on_next_vote_day');
      if (requiresRemainderReview) reasons.push('appointed_remainder_reconciliation');

      discoveryWork.push(
        DiscoveryWorkItemSchema.parse({
          work_id: `${watch.watch_key}|${localDay}`,
          watch_key: watch.watch_key,
          slug: watch.slug,
          state: watch.identity.state,
          local_day: localDay,
          cadence: hourlyPollEligible ? 'hourly' : 'daily',
          coverage_status: coverageStatus,
          authority,
          keep_discovery_active: true,
          permit_automatic_placement: false,
          assigned_adapter_ids: uniqueSorted([...verifiedAdapters, ...partialCountyAdapters]),
          scope_review_adapter_ids: scopeReviewAdapters,
          missing_county_geoids: missingCounties,
          first_source_to_try: firstSourceToTry,
          fallback_first_check: fallback.first_check,
          fallback_verify_and_recover: fallback.verify_and_recover,
          daily_signal: dailySignals
            .map((signal) => `${signal.state}: ${signal.signal}`)
            .join(' | '),
          reasons,
        }),
      );
    }
  }

  const summary = summarizeOfficeCoverage(records, discoveryWork, identityReviews, councilReviews);
  return {
    records,
    discoveryWork,
    identityReviews,
    councilReviews,
    summary,
  };
}

/** Single-office coverage lookup by durable watch key, slug, or legacy identity. */
export function planOfficeCoverage(
  result: BuildOfficeCoverageResult,
  officeLookup: string,
): OfficeCoverageRecord | null {
  return (
    result.records.find(
      (record) =>
        record.watch_key === officeLookup ||
        record.slug === officeLookup ||
        officeWatchKey(record.identity) === officeLookup,
    ) ?? null
  );
}

/** Aggregates summary counts across office coverage records, discovery work, and review queues. */
export function summarizeOfficeCoverage(
  records: readonly OfficeCoverageRecord[],
  discoveryWork: readonly DiscoveryWorkItem[],
  identityReviews: readonly IdentityReviewItem[],
  councilReviews: readonly CouncilReviewItem[],
): OfficeCoverageSummary {
  let activeOffices = 0;
  let coveredOffices = 0;
  let partialCountyOffices = 0;
  let scopeReviewOffices = 0;
  let missingAdapterOffices = 0;
  let unknownCalendarOffices = 0;
  let mapRebindHoldOffices = 0;
  let identityReviewHoldOffices = 0;
  let totalContests = 0;
  let totalTracks = 0;
  let hourlyWindowOffices = 0;
  let hourlyEligibleOffices = 0;
  let unknownOpeningOffices = 0;
  let rejectedInheritedCountyMatches = 0;
  let ncExcludedOffices = 0;

  for (const record of records) {
    if (record.keep_discovery_active) activeOffices += 1;
    switch (record.coverage_status) {
      case 'covered':
        coveredOffices += 1;
        break;
      case 'partial_county_coverage':
        partialCountyOffices += 1;
        break;
      case 'scope_review':
        scopeReviewOffices += 1;
        break;
      case 'missing_adapter':
        missingAdapterOffices += 1;
        break;
      case 'unknown_calendar':
        unknownCalendarOffices += 1;
        break;
      case 'map_rebind_hold':
        mapRebindHoldOffices += 1;
        break;
      case 'identity_review_hold':
        identityReviewHoldOffices += 1;
        break;
    }
    totalContests += record.contests.length;
    totalTracks += record.reconciliation.track.total_tracks;
    if (record.in_hourly_window) hourlyWindowOffices += 1;
    if (record.hourly_poll_eligible) hourlyEligibleOffices += 1;
    if (record.unknown_opening) unknownOpeningOffices += 1;
    rejectedInheritedCountyMatches += record.rejected_inherited_county_adapters.length;
    if (
      record.state === 'NC' &&
      record.field_policies.some(
        (policy) => policy.field === 'campaign_money' && policy.action === 'exclude',
      )
    ) {
      ncExcludedOffices += 1;
    }
  }

  return {
    total_offices: records.length,
    active_offices: activeOffices,
    covered_offices: coveredOffices,
    partial_county_offices: partialCountyOffices,
    scope_review_offices: scopeReviewOffices,
    missing_adapter_offices: missingAdapterOffices,
    unknown_calendar_offices: unknownCalendarOffices,
    map_rebind_hold_offices: mapRebindHoldOffices,
    identity_review_hold_offices: identityReviewHoldOffices,
    total_contests: totalContests,
    total_tracks: totalTracks,
    hourly_window_offices: hourlyWindowOffices,
    hourly_eligible_offices: hourlyEligibleOffices,
    unknown_opening_offices: unknownOpeningOffices,
    discovery_work_items: discoveryWork.length,
    identity_review_items: identityReviews.length,
    council_review_items: councilReviews.length,
    rejected_inherited_county_matches: rejectedInheritedCountyMatches,
    nc_campaign_money_excluded_offices: ncExcludedOffices,
  };
}

/** Verifies every structural, scope, discovery, hourly-window, and policy invariant. */
export function verifyOfficeCoverageInvariants(
  result: BuildOfficeCoverageResult,
): OfficeCoverageAuditResult {
  const failures: string[] = [];
  const seenWatchKeys = new Set<string>();
  const workByWatchKey = new Map<string, DiscoveryWorkItem>(
    result.discoveryWork.map((item) => [item.watch_key, item]),
  );

  for (const record of result.records) {
    const parsed = OfficeCoverageRecordSchema.safeParse(record);
    if (!parsed.success) {
      failures.push(
        `schema violation on ${record.watch_key}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
      );
    }
    if (seenWatchKeys.has(record.watch_key)) {
      failures.push(`duplicate watch_key in coverage: ${record.watch_key}`);
    }
    seenWatchKeys.add(record.watch_key);

    if (record.keep_discovery_active && !workByWatchKey.has(record.watch_key)) {
      failures.push(`active office missing discovery work item: ${record.watch_key}`);
    }

    if (record.state === 'NC') {
      const moneyPolicy = record.field_policies.find((policy) => policy.field === 'campaign_money');
      if (moneyPolicy?.action !== 'exclude') {
        failures.push(`NC campaign_money must be excluded on ${record.watch_key}`);
      }
      if (
        record.adapter_evaluations.some(
          (ev) => ev.is_finance_registration && ev.verdict !== 'excluded_by_policy',
        )
      ) {
        failures.push(`NC finance registration adapter not excluded on ${record.watch_key}`);
      }
    }

    if (
      record.multi_county &&
      record.missing_county_geoids.length > 0 &&
      record.has_verified_seat_coverage
    ) {
      failures.push(
        `multi-county office falsely claims full coverage with missing counties on ${record.watch_key}`,
      );
    }

    for (const contest of record.contests) {
      for (const track of contest.tracks) {
        if (track.in_hourly_window && track.earliest_known_opening === null) {
          failures.push(`track invented opening date for hourly window: ${track.track_anchor_key}`);
        }
        if (track.opening_basis === 'not_set_by_law' && track.opens_on !== null) {
          failures.push(`not_set_by_law track carries opens_on: ${track.track_anchor_key}`);
        }
      }
    }

    for (const ev of record.adapter_evaluations) {
      if (ev.source_priority === 'association_lead' && ev.counts_as_seat_coverage) {
        failures.push(`association lead falsely claimed seat coverage: ${ev.adapter_id}`);
      }
      if (ev.verdict === 'inherited_county_unit_mismatch' && ev.counts_as_seat_coverage) {
        failures.push(`inherited county single-unit mismatch claimed coverage: ${ev.adapter_id}`);
      }
    }
  }

  const seenCouncilReviews = new Set<string>();
  for (const review of result.councilReviews) {
    const parsed = CouncilReviewItemSchema.safeParse(review);
    if (!parsed.success) {
      failures.push(`council review schema violation on ${review.review_id}`);
    }
    if (seenCouncilReviews.has(review.review_id)) {
      failures.push(`duplicate council review item: ${review.review_id}`);
    }
    seenCouncilReviews.add(review.review_id);
  }

  for (const review of result.identityReviews) {
    const parsed = IdentityReviewItemSchema.safeParse(review);
    if (!parsed.success) {
      failures.push(`identity review schema violation on ${review.review_id}`);
    }
  }

  const summary = summarizeOfficeCoverage(
    result.records,
    result.discoveryWork,
    result.identityReviews,
    result.councilReviews,
  );

  return {
    passed: failures.length === 0,
    failures,
    summary,
  };
}

/**
 * Projects stage 2 (`s02-known`), stage 4 (`s04-expand`), and stage 5 (`s05-deadlines`) outputs
 * together with office watch records and the filing registry into a `BuildOfficeCoverageInput`.
 * Stage 4 elections supersede stage 2 elections for offices that stage 4 dates.
 */
export function buildOfficeCoverageInputFromStageRows(input: {
  readonly now: string;
  readonly localDay?: string | undefined;
  readonly zoneOf?: ((state: string) => string | null) | undefined;
  readonly watchRecords: readonly OfficeWatchRecord[];
  readonly unresolvedMigrations?: readonly UnresolvedMigration[] | undefined;
  readonly jurisdictions: readonly BJurisdiction[];
  readonly districts: readonly BDistrict[];
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly expandElections: readonly BElection[];
  readonly knownElections?: readonly BElection[] | undefined;
  readonly filingTracks: readonly BFilingTrack[];
  readonly certifications?: readonly CertificationRow[] | undefined;
  readonly specialElections?: readonly SpecialElectionEntry[] | undefined;
  readonly registry?: FilingRegistry | undefined;
  readonly tableAdapterConfigs?: readonly TableAdapterConfig[] | undefined;
  readonly registryEntries?: readonly FilingRegistryEntryInput[] | undefined;
  readonly countyGeoidsByJurisdiction?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly mapVintageByDistrict?: ReadonlyMap<string, string> | undefined;
  readonly unitAdaptersByOffice?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly clerkLeads?: readonly DatedClerkLead[] | undefined;
  readonly earlyRegistrations?: readonly EarlyRegistrationLead[] | undefined;
  readonly councilReviewLeads?: readonly CouncilReviewLeadInput[] | undefined;
}): BuildOfficeCoverageInput {
  const refBySlug = new Map<string, OfficeRefRow>(input.officeRefs.map((ref) => [ref.slug, ref]));
  const districtByKey = new Map<string, BDistrict>(
    input.districts.map((district) => [district.source_key, district]),
  );
  const jurisdictionByKey = new Map<string, BJurisdiction>(
    input.jurisdictions.map((unit) => [unit.source_key, unit]),
  );

  const coverageJurisdictions: CoverageJurisdictionInput[] = input.jurisdictions.map((unit) => ({
    source_key: unit.source_key,
    kind: unit.kind,
    name: unit.name,
    state: unit.state,
    parent_key: unit.parent_key,
    timezone: unit.timezone,
    county_geoids: input.countyGeoidsByJurisdiction?.get(unit.source_key),
  }));

  const coverageDistricts: CoverageDistrictInput[] = input.districts.map((district) => ({
    source_key: district.source_key,
    jurisdiction_key: district.jurisdiction_key,
    name: district.name,
    map_vintage: input.mapVintageByDistrict?.get(district.source_key) ?? null,
  }));

  const officeMeta: CoverageOfficeMetaInput[] = input.offices.map((office) => {
    const ref = refBySlug.get(office.slug);
    const unit = jurisdictionByKey.get(office.jurisdiction_key);
    const district = districtByKey.get(office.district_key);
    return {
      office_lookup: office.slug,
      title: office.title,
      jurisdiction_kind: ref?.jurisdiction_kind ?? unit?.kind ?? null,
      parent_jurisdiction_key: unit?.parent_key ?? null,
      county_geoid: ref?.county_geoid ?? null,
      county_geoids: input.countyGeoidsByJurisdiction?.get(office.jurisdiction_key),
      district_name: district?.name ?? null,
      seats: office.seats,
      seats_up_next: office.seats_up_next,
      term_years: office.term_years,
      unit_adapter_ids: input.unitAdaptersByOffice?.get(office.slug),
    };
  });

  const knownRaw = input.knownElections ?? [];
  const { known } = stateElections(knownRaw, input.expandElections);
  const seenElectionKeys = new Set<string>();
  const contests: CoverageContestInput[] = [];
  for (const row of input.expandElections) {
    if (seenElectionKeys.has(row.source_key)) continue;
    seenElectionKeys.add(row.source_key);
    contests.push({
      source_key: row.source_key,
      office_lookup: row.office_key,
      election_date: row.election_date,
      kind: row.kind,
      party: row.party,
      origin: 's04-expand',
    });
  }
  for (const row of known) {
    if (seenElectionKeys.has(row.source_key)) continue;
    seenElectionKeys.add(row.source_key);
    contests.push({
      source_key: row.source_key,
      office_lookup: row.office_key,
      election_date: row.election_date,
      kind: row.kind,
      party: row.party,
      origin: 's02-known',
    });
  }

  const tracks: CoverageTrackInput[] = input.filingTracks.map((track) => ({
    source_key: track.source_key,
    election_key: track.election_key,
    track: track.track,
    opens_on: track.opens_on,
    opening_basis: track.opening_basis ?? null,
    closes_on: track.closes_on,
    closes_time: track.closes_time,
    petition_opens: track.petition_opens,
    petition_due: track.petition_due,
    source_url: track.source_url,
    rule_citation: track.rule_citation,
    confidence: track.confidence,
  }));

  const specialOrders: SpecialOrderOverrideInput[] = [];
  for (const entry of input.specialElections ?? []) {
    const targetSlug = entry.target.office_slug;
    if (targetSlug === undefined || entry.election_date === null) continue;
    const matchedContest = contests.find(
      (contest) =>
        contest.office_lookup === targetSlug && contest.election_date === entry.election_date,
    );
    const primaryFiling = entry.filing[0];
    specialOrders.push({
      source_key: `special:${entry.id}`,
      office_lookup: targetSlug,
      election_date: entry.election_date,
      kind: entry.kind,
      party: entry.party,
      supersedes_election_key: matchedContest?.source_key ?? null,
      opens_on: primaryFiling?.opens_on ?? null,
      closes_on: primaryFiling?.closes_on ?? null,
      petition_opens: primaryFiling?.petition_opens ?? null,
      petition_due: primaryFiling?.petition_due ?? null,
      term_kind: entry.term_end !== null ? 'appointed_remainder' : 'full',
      remainder_ends_on: entry.term_end,
      source_url: entry.source_url,
      citation: primaryFiling?.rule_citation ?? entry.rule_citation,
    });
  }

  const codedEntries =
    input.registry?.adapters.map((adapter) =>
      filingAdapterToRegistryEntry(adapter, input.registry?.jurisdictions.get(adapter.id) ?? null),
    ) ?? [];

  return {
    now: input.now,
    localDay: input.localDay,
    zoneOf: input.zoneOf,
    watchRecords: input.watchRecords,
    unresolvedMigrations: input.unresolvedMigrations,
    officeMeta,
    jurisdictions: coverageJurisdictions,
    districts: coverageDistricts,
    contests,
    tracks,
    certifications: input.certifications,
    specialOrders,
    registryEntries: [...codedEntries, ...(input.registryEntries ?? [])],
    tableAdapterConfigs: input.tableAdapterConfigs,
    clerkLeads: input.clerkLeads,
    earlyRegistrations: input.earlyRegistrations,
    councilReviewLeads: input.councilReviewLeads,
  };
}
