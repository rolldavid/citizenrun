import { z } from 'zod';
import {
  ConfidenceSchema,
  ElectionKindSchema,
  IsoDateSchema,
  LevelSchema,
  OpeningBasisSchema,
  TrackSchema,
  TurnoutClassSchema,
} from '../bundle/value-shapes.ts';
import type { MeetingTime } from '../bundle/fits-day-job.ts';
import {
  CONTACT_KINDS,
  CONTACT_OWNER_KINDS,
  ELECTION_OFFICE_DESKS,
} from '../constants/contact-points.ts';
import {
  FACT_STATED_BY,
  HOLDER_ROLES,
  PAST_HOLDER_BASES,
  PAST_TERM_CHOSEN,
  PERSON_FACT_KINDS,
} from '../constants/people-over-time.ts';
import { NO_DATE_REASONS } from '../constants/no-date.ts';
import { UNNAMED_SEAT_REASONS } from '../constants/unnamed-seats.ts';
import { PartyLabelSchema } from '../party/label.ts';
import { LIMITS } from '../policy/limits.ts';
import { SOURCE_URL_MAX } from '../policy/links.ts'; // L-links
import {
  FieldMetaSchema,
  InstantSchema,
  MediaSchema,
  NameProofSchema,
  PartDayTextSchema,
  pageSchema,
  sourcedSchema,
} from './common.ts';
import { MoneyCoverageSchema } from './money-coverage.ts';
import {
  RaceCampaignsSchema,
  RaceOutsideMoneySchema,
  SeatCampaignsSchema,
  TrackRecordFundingSchema,
} from './race-money.ts';
import { PersonRecordCoverageSchema } from './record-coverage.ts';
import { MemberVoteOptionSchema, RenderedLineSchema } from './record-line.ts';
import { UserSummarySchema } from './users.ts';

// The civic shapes. Response schemas send every key, with null for a value not known and [] for a list
// known to be empty; only the keys inside a `fieldMeta` object are optional.

// ---------------------------------------------------------------------------------------------------
// Vocabularies

const LevelComponent = LevelSchema.meta({ id: 'Level' });
const ElectionKindComponent = ElectionKindSchema.meta({ id: 'ElectionKind' });
const TurnoutClassComponent = TurnoutClassSchema.meta({ id: 'TurnoutClass' });
// The Confidence component is FieldMeta's (common.ts); a second copy with the same id would clash, so
// the confidence keys here use the stored enum as is.

/** `office_types.level` and `districts.level`. */
export type Level = z.infer<typeof LevelSchema>;

/** `jurisdictions.kind`. */
export const JurisdictionKindSchema = z
  .enum([
    'state',
    'county',
    'city',
    'township',
    'school_district',
    'special_district',
    'coop',
    'party',
    'nation', // D-943: the one row of the President's and the Vice President's offices
  ])
  .meta({ id: 'JurisdictionKind' });

export type JurisdictionKind = z.infer<typeof JurisdictionKindSchema>;

/** `office_types.electorate`: who votes for the office. */
export const ElectorateSchema = z.enum(['public', 'members', 'party']).meta({ id: 'Electorate' });

export type Electorate = z.infer<typeof ElectorateSchema>;

/** `offices.pay_kind`. */
export const PayKindSchema = z
  .enum(['salary', 'stipend', 'per_meeting', 'none'])
  .meta({ id: 'PayKind' });

export type PayKind = z.infer<typeof PayKindSchema>;

/** `offices.pay_period`. */
export const PayPeriodSchema = z
  .enum(['year', 'month', 'meeting', 'day'])
  .meta({ id: 'PayPeriod' });

export type PayPeriod = z.infer<typeof PayPeriodSchema>;

/** `offices.pay_max_period`: the period a statutory pay maximum is stated per (D-942). */
export const PayMaxPeriodSchema = z
  .enum(['meeting', 'day', 'month', 'year'])
  .meta({ id: 'PayMaxPeriod' });

export type PayMaxPeriod = z.infer<typeof PayMaxPeriodSchema>;

/** One value of `offices.benefits`. */
export const BenefitSchema = z.enum(['health', 'retirement', 'other']).meta({ id: 'Benefit' });

export type Benefit = z.infer<typeof BenefitSchema>;

/** One value of `offices.meeting_times`; the type is the one L-fits-day-job reads. */
export const MeetingTimeSchema = z
  .enum(['daytime', 'evenings', 'weekends'] satisfies [MeetingTime, ...MeetingTime[]])
  .meta({ id: 'MeetingTime' });

/** `offices.fits_day_job` (L-fits-day-job). */
export const FitsDayJobSchema = z.enum(['yes', 'likely', 'no']).meta({ id: 'FitsDayJob' });

export type FitsDayJob = z.infer<typeof FitsDayJobSchema>;

/** `filing_tracks.track` (D-081). */
export const TrackKindSchema = TrackSchema.meta({ id: 'TrackKind' });

export type TrackKind = z.infer<typeof TrackSchema>;

/** `elections.deadline_basis` and `filing_tracks.basis`. */
export const DeadlineBasisSchema = z
  .enum(['computed', 'scraped', 'both'])
  .meta({ id: 'DeadlineBasis' });

export type DeadlineBasis = z.infer<typeof DeadlineBasisSchema>;

/** `candidacies.status`. */
export const CandidacyStatusSchema = z
  .enum([
    'committee_registered',
    'filed',
    'qualified',
    'on_ballot',
    'advanced',
    'withdrawn',
    'disqualified',
    'won',
    'lost',
  ])
  .meta({ id: 'CandidacyStatus' });

export type CandidacyStatus = z.infer<typeof CandidacyStatusSchema>;

/** `districts.lean_basis` (D-323). */
export const LeanBasisSchema = z
  .enum(['precinct', 'county', 'precinct_2020_county_swing'])
  .meta({ id: 'LeanBasis' });

export type LeanBasis = z.infer<typeof LeanBasisSchema>;

/** The kind of one `offices.eligibility` requirement. */
export const EligibilityKindSchema = z
  .enum([
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ])
  .meta({ id: 'EligibilityKind' });

export type EligibilityKind = z.infer<typeof EligibilityKindSchema>;

/** `offices.party_selection`: how a party committee seat is filled (D-318). */
export const PartySelectionSchema = z
  .enum(['primary_ballot', 'caucus', 'party_meeting'])
  .meta({ id: 'PartySelection' });

export type PartySelection = z.infer<typeof PartySelectionSchema>;

/** `forms.kind`: the kinds of filing form. */
export const FormKindSchema = z
  .enum(['declaration', 'petition', 'finance_registration', 'other'])
  .meta({ id: 'FormKind' });

export type FormKind = z.infer<typeof FormKindSchema>;

/** A ballot line (L-ballot-line): a party key, `independent` or `write_in`. */
export const BALLOT_LINE_PATTERN = /^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$/;

// The wire component; the root entry already exports the bundle rows' `BallotLineSchema` of the same
// pattern, so this one keeps a name of its own.
const BallotLineComponent = z.string().regex(BALLOT_LINE_PATTERN).meta({ id: 'BallotLine' });

/** A ballot line as the API sends it. */
export type BallotLine = z.infer<typeof BallotLineComponent>;

/** The label of an Impact value. */
export const ImpactLabelSchema = z.enum(['high', 'medium', 'low']).meta({ id: 'ImpactLabel' });

export type ImpactLabel = z.infer<typeof ImpactLabelSchema>;

/** L-filing-status. */
export const FilingStatusSchema = z
  .enum(['no_election', 'closed', 'dates_not_known', 'not_open_yet', 'open', 'opens_not_known'])
  .meta({ id: 'FilingStatus' });

export type FilingStatus = z.infer<typeof FilingStatusSchema>;

/**
 * The sorts of the office list (L-office-list step 5). `ease` is "Easiest", `impact` "Biggest
 * impact on my issues" and `pay` "Most pay" (D-943 item 4); `overall` is the combined rank
 * (L-overall); `pay_term` and `pay_hourly` are pay over the term and per hour.
 */
export const OfficeSortSchema = z
  .enum(['opportunity', 'overall', 'impact', 'ease', 'pay', 'pay_term', 'pay_hourly', 'deadline'])
  .meta({ id: 'OfficeSort' });

export type OfficeSort = z.infer<typeof OfficeSortSchema>;

/** How well an office's issue relevance is supported (L-relevance-confidence). */
export const RelevanceBasisSchema = z
  .enum(['quoted', 'record_activity', 'default'])
  .meta({ id: 'RelevanceBasis' });

/** The pay a sort and the combined rank use (L-pay-rank): annual pay, else the statutory yearly maximum, marked `up_to`. */
export const PaySortSchema = z
  .object({
    cents: z.number().int().nullable(),
    basis: z.enum(['annual', 'up_to']).nullable(),
  })
  .meta({ id: 'PaySort' });

// ---------------------------------------------------------------------------------------------------
// Small parts

const Relevance = z.literal([1, 2, 3]);
const nullableText = z.string().nullable();
const nullableDate = IsoDateSchema.nullable();
const nullableInt = z.number().int().nullable();

/** A filing date as stored, with its sourced closing hour and the zone both are local to. */
export const LocalDeadlineSchema = z
  .object({
    date: IsoDateSchema,
    time: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .nullable(),
    timezone: nullableText,
  })
  .meta({ id: 'LocalDeadline' });

export type LocalDeadline = z.infer<typeof LocalDeadlineSchema>;

/** A pointer to a jurisdiction. */
export const JurisdictionRefSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: JurisdictionKindSchema,
    state: z.string(),
    website: nullableText,
    timezone: nullableText,
  })
  .meta({ id: 'JurisdictionRef' });

export type JurisdictionRef = z.infer<typeof JurisdictionRefSchema>;

/** A pointer to a district, with its tile feature id (D-052). */
export const DistrictRefSchema = z
  .object({
    id: z.uuid(),
    tileId: z.number().int(),
    name: z.string(),
    level: LevelComponent,
    geometryQuality: z.enum(['exact', 'parent_fallback', 'county_approx']),
  })
  .meta({ id: 'DistrictRef' });

export type DistrictRef = z.infer<typeof DistrictRefSchema>;

/** A pointer to an office for timelines and search rows. */
export const OfficeRefSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    state: z.string(),
    jurisdictionName: z.string(),
    retiredAt: InstantSchema.nullable(),
  })
  .meta({ id: 'OfficeRef' });

export type OfficeRef = z.infer<typeof OfficeRefSchema>;

/** A person as a card or a row shows them, with the viewer's follow flag. */
export const PersonSummarySchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    party: nullableText,
    /** The person's own party, never `nonpartisan` (L-party-label without an office, D-944). */
    partyLabel: PartyLabelSchema,
    /** Never a photo under a share-alike licence, which only PersonDetail.profilePhoto carries. */
    photo: MediaSchema.nullable(),
    /** The credit of `photo`; null with it. */
    photoCredit: nullableText,
    claimed: z.boolean(),
    rosterOnly: z.boolean(),
    retiredAt: InstantSchema.nullable(),
    viewer: z.object({ following: z.boolean() }),
  })
  .meta({ id: 'PersonSummary' });

export type PersonSummary = z.infer<typeof PersonSummarySchema>;

// The enums below repeat the bundle's (campaign_links_kind_check and the rest) so the app's entry
// point does not take in the bundle schemas.

/**
 * A campaign's website, donate or volunteer link as the campaign publishes it, read on an official
 * filing or on the campaign's own page (T-campaign_links). The API serves the stored URL and never
 * fetches it (rule 11).
 */
export const CampaignLinkViewSchema = z
  .object({
    kind: z.enum(['website', 'donate', 'volunteer']),
    url: z.string(),
    sourceKind: z.enum(['fec_form1', 'state_list', 'state_finance', 'campaign_site']),
    sourceUrl: z.string(),
    /** null: robots.txt did not allow the check. */
    reachable: z.boolean().nullable(),
    checkedAt: InstantSchema,
  })
  .meta({ id: 'CampaignLinkView' });

export type CampaignLinkView = z.infer<typeof CampaignLinkViewSchema>;

/**
 * A campaign-finance report a candidate of the office files, with its due date, the statute it
 * comes from and the agency's published calendar as the second source (T-finance_report_deadlines).
 * `calendarAgrees` false is a conflict (D-944); null means no calendar for the cycle.
 */
export const FinanceReportViewSchema = z
  .object({
    name: z.string(),
    dueOn: IsoDateSchema,
    periodStart: nullableDate,
    periodEnd: nullableDate,
    filedWith: z.enum(['fec', 'state_agency', 'local_filing_officer']),
    agencyName: nullableText,
    citation: z.string(),
    /** null: the address holds personal data (D-084). */
    sourceUrl: nullableText,
    quote: nullableText,
    calendarSourceUrl: nullableText,
    calendarAgrees: z.boolean().nullable(),
    checkedAt: InstantSchema,
    confidence: ConfidenceSchema,
  })
  .meta({ id: 'FinanceReportView' });

export type FinanceReportView = z.infer<typeof FinanceReportViewSchema>;

/**
 * A report of a run plan. `key` names the report within its plan and stays the same when its due
 * date moves, so a calendar entry made from it is moved and never added twice.
 */
export const RunFinanceReportViewSchema = FinanceReportViewSchema.extend({
  key: z.string().regex(/^[a-z0-9_-]{1,120}$/),
}).meta({ id: 'RunFinanceReportView' });

export type RunFinanceReportView = z.infer<typeof RunFinanceReportViewSchema>;

/** One candidacy on the filing timeline (D-325). */
export const CandidacyViewSchema = z
  .object({
    id: z.uuid(),
    person: PersonSummarySchema,
    office: OfficeRefSchema,
    electionId: z.uuid(),
    electionDate: IsoDateSchema,
    electionKind: ElectionKindComponent,
    electionParty: nullableText,
    party: nullableText,
    /** `candidacies.party` in the office's context, with the fusion lines of the same person and election (D-944). */
    partyLabel: PartyLabelSchema,
    status: CandidacyStatusSchema,
    statusHistory: z.array(
      z.object({
        status: CandidacyStatusSchema,
        on: IsoDateSchema,
        /** False where no source states the day: `on` is then the day the list was read, and is never shown as the day of the status. */
        dayKnown: z.boolean(),
        sourceUrl: nullableText,
      }),
    ),
    filedOn: nullableDate,
    sourceUrl: nullableText,
    /** The person's live campaign links of this candidacy or of none; donate and volunteer only where candidate tools are on (D-095). */
    campaignLinks: z.array(CampaignLinkViewSchema),
  })
  .meta({ id: 'CandidacyView' });

export type CandidacyView = z.infer<typeof CandidacyViewSchema>;

/** A race on its person's own page. */
export const PersonCandidacyViewSchema = CandidacyViewSchema.extend({
  /** The results of the race's office list the result of this contest, by its day, kind and party. */
  resultOnFile: z.boolean(),
}).meta({ id: 'PersonCandidacyView' });

export type PersonCandidacyView = z.infer<typeof PersonCandidacyViewSchema>;

/**
 * The one Funding pointer of a person listed on an office page, and a person's own Funding key:
 * the default period shared, or null; the whole value is null while Funding does not show.
 */
const FundingPointerSchema = z.object({ cycle: z.number().int().nullable() }).nullable();

/**
 * The one record line of a person listed on an office page: non-null only when the person's current
 * body is shown `directed`; `issuesCounted` is null when the viewer has no issue picks (PC12C-12).
 */
const RecordPointerSchema = z
  .object({
    countedVotes: z.number().int().min(0),
    issuesCounted: z.number().int().min(0).nullable(),
  })
  .nullable();

/**
 * A model-written summary of a person's record on one issue (D-943, D-948): every sentence cites
 * the record items it rests on, each with its item link and label (the item's identifier, or the
 * quote's source domain), and the own-words items a sentence quotes travel verbatim with their page.
 */
export const PositionSummarySchema = z
  .object({
    sentences: z.array(
      z.object({
        text: z.string(),
        cites: z.array(z.object({ itemUrl: z.string(), label: z.string() })),
      }),
    ),
    tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    /** The provider tier, never a model version. */
    modelTier: z.literal('haiku'),
    generatedAt: InstantSchema,
    quotes: z.array(z.object({ quote: z.string(), sourceUrl: z.string() })),
  })
  .meta({ id: 'PositionSummary' });

export type PositionSummary = z.infer<typeof PositionSummarySchema>;

/** D-949: the issues of a holder's or a candidate's row on an office page (as WIN_RECORD_TOPICS). */
export const PERSON_POSITIONS_ROW_MAX = 3;
/** D-949: the issues of a logged-out person page. */
export const PERSON_POSITIONS_PUBLIC_MAX = 5;

/**
 * A person's position on one issue (D-949 item 4): the verified model summary where one is
 * servable (`method: 'model'`), else the facts the client renders L-win-path's record sentences from
 * (`method: 'template'`). `facts` and `basis` are always sent; nothing in an entry names a party, a
 * tally or a money value.
 */
export const PersonPositionSchema = z
  .object({
    issueId: z.string(),
    /** The issue's neutral topic name (12c L-25). */
    topicName: z.string(),
    method: z.enum(['model', 'template']),
    /** Set only for `model`: the stored summary under the same check as the win path's. */
    summary: PositionSummarySchema.nullable(),
    facts: z.object({
      /** RecordTopic.listedCount for the person and issue. */
      listedCount: z.number().int().min(0),
      /** The newest unheld vote or sponsored measure. */
      latest: z
        .object({
          kind: z.enum(['vote', 'sponsored']),
          identifier: z.string(),
          title: z.string(),
          option: MemberVoteOptionSchema.nullable(),
          date: IsoDateSchema,
          itemUrl: z.string(),
        })
        .nullable(),
      /** The current own words, when own words show for the person. */
      ownWords: z
        .object({
          quote: z.string(),
          sourceUrl: z.string(),
          sourceDomain: z.string(),
          pageDate: IsoDateSchema,
        })
        .nullable(),
    }),
    /** The shown items of the issue by kind; `statements` counts own words. */
    basis: z.object({
      votes: z.number().int().min(0),
      bills: z.number().int().min(0),
      statements: z.number().int().min(0),
    }),
    /** '/c/<slug>/record/<issueId>'. */
    recordHref: z.string(),
  })
  .superRefine((position, ctx) => {
    if ((position.method === 'model') !== (position.summary !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['summary'],
        message: 'A model entry carries its summary and a template entry none.',
      });
    }
  })
  .meta({ id: 'PersonPosition' });

export type PersonPosition = z.infer<typeof PersonPositionSchema>;

/**
 * A listed person's positions on the viewer's issues: null when the record of the person's seat or
 * candidacy does not show; [] when it shows and no chosen issue has a shown item (D-949 item 4).
 */
const PersonPositionsSchema = z.array(PersonPositionSchema).nullable();

/** One body of a track record: the years its count covers and the recorded votes cast in them. */
export const TrackRecordBodySchema = z
  .object({
    bodyKey: z.string(),
    name: z.string(),
    relation: z.enum(['current', 'prior_office']),
    years: z.object({ from: z.number().int(), to: z.number().int() }),
    /** Every recorded vote cast, not only those counted under the rules; null when the member's vote data is not complete. */
    votesCast: nullableInt,
    /** True where some of the votes are on file and not all, so `votesCast` is null. */
    incomplete: z.boolean(),
  })
  .meta({ id: 'TrackRecordBody' });

/**
 * A person's track record, the same shape for every person listed and never null (INV-76). `off`
 * says nothing of the person: the app-wide switch is off, votes or money are on file and not shown,
 * or the person's every office casts no recorded votes. What nothing is on file for is `not_known`.
 * The bodies: the current one first, then earlier offices, newest first.
 */
export const TrackRecordSchema = z
  .object({
    votes: z
      .object({
        status: z.enum(['known', 'not_known', 'off']),
        bodies: z.array(TrackRecordBodySchema),
      })
      .refine((votes) => (votes.status === 'known') === votes.bodies.length > 0, {
        path: ['bodies'],
        message: 'Known votes name a body, and no other status does.',
      }),
    /** The campaign money of the newest period reported on; `off` by the same rule. */
    funding: TrackRecordFundingSchema,
  })
  .meta({ id: 'TrackRecord' });

export type TrackRecord = z.infer<typeof TrackRecordSchema>;

/** The track record of a person nothing is on file for. */
export const NOT_KNOWN_TRACK_RECORD: TrackRecord = {
  votes: { status: 'not_known', bodies: [] },
  funding: { status: 'not_known', period: null },
};

/** A candidacy as an office page lists it: with the two pointers of every listed person (PC12C-13). */
export const OfficeCandidateViewSchema = CandidacyViewSchema.extend({
  recordPointer: RecordPointerSchema,
  fundingPointer: FundingPointerSchema,
  positions: PersonPositionsSchema,
  trackRecord: TrackRecordSchema,
}).meta({ id: 'OfficeCandidateView' });

export type OfficeCandidateView = z.infer<typeof OfficeCandidateViewSchema>;

/** What others see of a public declaration: no ballot line, election, plan or progress (D-482). */
export const PublicDeclarationViewSchema = z
  .object({
    id: z.uuid(),
    user: UserSummarySchema,
    office: OfficeRefSchema,
    declaredAt: InstantSchema,
  })
  .meta({ id: 'PublicDeclarationView' });

export type PublicDeclarationView = z.infer<typeof PublicDeclarationViewSchema>;

// ---------------------------------------------------------------------------------------------------
// Offices

/** The office's newest general result (L-office-summary step 8b, D-940). */
export const OfficeLastResultSchema = z
  .object({
    resultId: z.uuid(),
    electionDate: IsoDateSchema,
    totalVotes: nullableInt,
    /** The lowest winning total for a multi-seat race. */
    winnerVotes: nullableInt,
    /** Null when nobody lost. */
    marginVotes: nullableInt,
    /** 100 x marginVotes / totalVotes to one decimal (L-rounding); null when either is null or totalVotes is 0. */
    marginPoints: z.number().nullable(),
    /**
     * False: no other candidate is listed. What is said of it is soleRunOf's. Null as well where the row
     * says so and names nobody who stood.
     */
    contested: z.boolean().nullable(),
    /** Whether the votes, or a law, bear out that nobody else ran (nobodyElseRan); false wherever `contested` is not false. */
    nobodyElseRan: z.boolean(),
    /** False renders "unofficial" (D-322). */
    certified: z.boolean(),
    sourceUrl: nullableText,
    checkedAt: InstantSchema.nullable(),
    /**
     * 100 x totalVotes / turnoutDenominator to one decimal (L-rounding); null when either is null, when
     * the denominator is 0, and where turnoutConflict is not null: no exact share is stated then.
     */
    turnoutRate: z.number().nullable(),
    /** registered: a district_registrations row; adults: districts.population_18 (D-942). */
    turnoutBasis: z.enum(['registered', 'adults']).nullable(),
    turnoutDenominator: nullableInt,
    /** The registration row's as_of; null for adults. */
    turnoutAsOf: nullableDate,
    /** field_meta.population_18.population_year for adults; null for registered. */
    turnoutPopulationYear: nullableInt,
    /** The registration row's source_url, or field_meta.population_18.source_url for adults. */
    turnoutSourceUrl: nullableText,
    /** A second registration count of another basis within 7 days that differs by more than 2% (D-944). */
    turnoutConflict: z
      .object({
        registered: z.number().int(),
        basis: z.enum(['state_statistics', 'eavs']),
        asOf: IsoDateSchema,
        /** null: the address holds personal data (D-084). */
        sourceUrl: nullableText,
      })
      .nullable(),
  })
  .meta({ id: 'OfficeLastResult' });

export type OfficeLastResult = z.infer<typeof OfficeLastResultSchema>;

/** The electoral college figures of the President's and the Vice President's offices (D-943). */
export const ElectoralSummarySchema = z
  .object({
    /** The target election's date (offices.next_election_id); null when none. */
    electionDate: nullableDate,
    /** The sum of electoral_votes of that election's contests of this office. */
    totalElectors: nullableInt,
    /** L-electoral-votes-to-win of totalElectors; null with it. */
    electoralVotesToWin: nullableInt,
    /** The newest election with electoral votes recorded; null when none is. */
    last: z
      .object({
        electionDate: IsoDateSchema,
        /** The candidate with the most electoral votes of this office; null on a tie. */
        winnerName: nullableText,
        winnerParty: nullableText,
        winnerElectoralVotes: nullableInt,
        /** Electoral votes cast in that election for this office. */
        totalElectoralVotes: nullableInt,
        sourceUrl: nullableText,
        checkedAt: InstantSchema.nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'ElectoralSummary' });

export type ElectoralSummary = z.infer<typeof ElectoralSummarySchema>;

// ---------------------------------------------------------------------------------------------------
// What it takes to win (D-943)

/** The FEC's candidate search: where a federal office's money is checked when nothing is known. */
export const FEC_CANDIDATES_URL = 'https://www.fec.gov/data/candidates/'; // D-943
/** The most of the viewer's issues the record part carries. */
export const WIN_RECORD_TOPICS = 3; // D-943
/** The newest record rows of one topic the record part carries. */
export const WIN_RECORD_LATEST = 3; // D-943
/** The most holders up next the money part carries. */
export const WIN_MONEY_HOLDERS = 3; // D-943
/** The most industries and interest groups the money part lists. */
export const WIN_MONEY_INDUSTRIES = 3; // D-943

/** not_shown: withheld by a switch (D-577) or a hold; the client draws nothing for it (D-943). */
export const WinPartStatusSchema = z
  .enum(['known', 'not_known', 'not_shown'])
  .meta({ id: 'WinPartStatus' });

export type WinPartStatus = z.infer<typeof WinPartStatusSchema>;

/** Where a value of the win path was read, and when (the as-of instant). */
// Its own key schemas, so the coverage catalog never takes WinProof for the base of another
// component that shares the `nullableText` instance.
export const WinProofSchema = z
  .object({ sourceUrl: z.string().nullable(), checkedAt: InstantSchema.nullable() })
  .meta({ id: 'WinProof' });

export type WinProof = z.infer<typeof WinProofSchema>;

const WinTurnoutBaseSchema = z.enum(['registered', 'adults']);
const WinLargestKindSchema = z.enum(['small_donors', 'individuals', 'committees', 'party', 'own']);

/**
 * The one line "What it takes to win" of a card, row, Explore item, in-app search result or share
 * image (D-943, L-office-summary step 8c). `money` and `record` are null when not known, switched off
 * or held (D-948); `notKnown` names the parts null because nothing is known, in this order.
 */
export const OfficeWinLineSchema = z
  .object({
    result: z
      .union([
        z.object({
          kind: z.literal('unopposed'),
          year: z.number().int(),
          /** False where votes went to names not listed: then only that no other candidate is listed is known. */
          nobodyElseRan: z.boolean(),
          certified: z.boolean(),
        }),
        z.object({
          kind: z.literal('margin'),
          year: z.number().int(),
          marginVotes: z.number().int(),
          marginPoints: z.number().nullable(),
          /** Null when the number of seats is not known (D-1111). */
          seats: nullableInt,
          certified: z.boolean(),
        }),
        z.object({
          /** The stored outcome under the state's threshold; `retention` when none is stated (D-1049). */
          kind: z.enum(['retained', 'not_retained', 'retention']),
          year: z.number().int(),
          yesPoints: z.number(),
          certified: z.boolean(),
        }),
      ])
      .nullable(),
    turnout: z.object({ rateBp: z.number().int(), baseKind: WinTurnoutBaseSchema }).nullable(),
    votes: z.object({ votesToWin: z.number().int(), estimated: z.boolean() }).nullable(),
    ballot: z
      .object({
        deadline: LocalDeadlineSchema.nullable(),
        feeCents: nullableInt,
        signatures: nullableInt,
      })
      .nullable(),
    money: z
      .object({
        personId: z.uuid(),
        name: z.string(),
        cycle: z.number().int(),
        totalReceiptsCents: z.number().int(),
        /** The largest inside kind; outside spending is never a kind here. */
        largestKind: WinLargestKindSchema.nullable(),
        /** The office group's median (sample of at least five), else null. */
        benchmarkCents: nullableInt,
        proof: WinProofSchema,
      })
      .nullable(),
    record: z
      .object({
        personId: z.uuid(),
        name: z.string(),
        issueId: z.string(),
        topicName: z.string(),
        listedCount: z.number().int().min(0),
        latest: z
          .object({
            kind: z.enum(['vote', 'sponsored']),
            identifier: z.string(),
            option: MemberVoteOptionSchema.nullable(),
            date: IsoDateSchema,
            itemUrl: z.string(),
          })
          .nullable(),
        proof: WinProofSchema,
      })
      .nullable(),
    notKnown: z.array(z.enum(['result', 'votes', 'ballot', 'money', 'record'])),
  })
  .meta({ id: 'OfficeWinLine' });

export type OfficeWinLine = z.infer<typeof OfficeWinLineSchema>;

/** Card-level office data with the viewer's flags (L-office-summary). */
export const OfficeSummarySchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    officeTypeId: z.string(),
    level: LevelComponent,
    electorate: ElectorateSchema,
    state: z.string(),
    jurisdiction: JurisdictionRefSchema,
    district: DistrictRefSchema,
    outline: z
      .object({
        svg: z.string(),
        bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      })
      .nullable(),
    placeholder: z.boolean(),
    completeness: z.enum(['complete', 'partial', 'minimal']).nullable(),
    partisan: z.boolean().nullable(),
    /** offices.party_selection: how a party seat is filled; null for every other office. */
    partySelection: PartySelectionSchema.nullable(),
    seats: z.number().int(),
    /** False when the number of seats is not known: `seats` is then 1 and says nothing (D-1111). */
    seatsKnown: z.boolean(),
    bodySize: nullableInt,
    seatsUpNext: nullableInt,
    payAnnualCents: nullableInt,
    payKind: PayKindSchema.nullable(),
    payAmountCents: nullableInt,
    payPeriod: PayPeriodSchema.nullable(),
    /** offices.pay_max_cents: the most a statute lets the body pay, shown "up to"; never pay (D-942). */
    payMaxCents: nullableInt,
    payMaxPeriod: PayMaxPeriodSchema.nullable(),
    /** offices.pay_max_annual_cents: the statute's yearly cap, or the monthly maximum times 12. */
    payMaxAnnualCents: nullableInt,
    /**
     * offices.pay_min_cents: the least a statute lets the body pay, shown as the law's minimum only
     * where neither the pay nor a maximum is known; never pay, and read by no sort or filter (D-1111).
     */
    payMinCents: nullableInt,
    payMinPeriod: PayMaxPeriodSchema.nullable(),
    /** offices.pay_min_annual_cents: the statute's yearly minimum, or the monthly one times 12. */
    payMinAnnualCents: nullableInt,
    /** offices.pay_sort_cents and pay_sort_basis: what the pay sorts and the combined rank read (L-pay-rank). */
    paySort: PaySortSchema,
    /** Annual pay times the term, what `pay_term` sorts by; null unless both are known. */
    termPayCents: nullableInt,
    /**
     * Annual pay by the hours a week, what `pay_hourly` sorts by; null unless both are known. The
     * hours are an estimate, so it is always shown with "about".
     */
    effectiveHourlyCents: nullableInt,
    hoursPerWeek: z.number().nullable(),
    fitsDayJob: FitsDayJobSchema.nullable(),
    fullTime: z.boolean().nullable(),
    signaturesRequired: nullableInt,
    filingFeeCents: nullableInt,
    costToRunCents: nullableInt,
    ease: nullableInt,
    easeConfidence: ConfidenceSchema.nullable(),
    impact: nullableInt,
    impactMode: z.enum(['personal', 'single_issue']),
    impactIssueId: nullableText,
    opportunity: nullableInt,
    /** The combined rank (L-overall): Opportunity × pay factor × confidence factor, rounded; null when Opportunity is null. */
    overall: nullableInt,
    votesToWin: nullableInt,
    votesLow: nullableInt,
    votesHigh: nullableInt,
    votesEstimated: z.boolean().nullable(),
    nextElection: z
      .object({
        id: z.uuid(),
        electionDate: IsoDateSchema,
        kind: ElectionKindComponent,
        party: nullableText,
      })
      .nullable(),
    /**
     * The next vote in which voters choose who holds the office (nextVoteOf), also when filing for it
     * has closed: `nextElection` is the one a person can still file for. `expected`: the day was worked
     * out from past elections and is not set. Null where no source states a coming day.
     */
    nextVote: z
      .object({
        electionDate: IsoDateSchema,
        kind: ElectionKindComponent,
        expected: z.boolean(),
      })
      .nullable(),
    /**
     * The first day to file for `nextElection`; null where it is not known, and with a status of `open`
     * where the law sets none.
     */
    filingOpens: nullableDate,
    filingDeadline: LocalDeadlineSchema.nullable(),
    filingStatus: FilingStatusSchema,
    headlineIssueId: nullableText,
    issues: z.array(z.object({ issueId: z.string(), relevance: Relevance })),
    featuredOfficeholder: PersonSummarySchema.nullable(),
    featuredHolderSince: nullableDate,
    /** officeholders.term_end of the featured officeholder; null when there is none or it is not known. */
    featuredHolderTermEnd: nullableDate,
    /** The featured officeholder's party in this office's context; null with featuredOfficeholder (D-944). */
    featuredHolderParty: PartyLabelSchema.nullable(),
    /**
     * The day the term of the holder a card features ended by law while no successor is on file, for
     * the 90 days the holder is still shown; null for a holder in their term. Never worked out from
     * the term's end, and sent also where a live body's featuredOfficeholder is not (D-1111).
     */
    featuredHolderTermEndedOn: nullableDate,
    openSeat: z.enum(['vacant', 'term_limited', 'not_running']).nullable(),
    lastResult: OfficeLastResultSchema.nullable(),
    /** Non-null only for us-president and us-vice-president. */
    electoral: ElectoralSummarySchema.nullable(),
    /** The one-line "What it takes to win" (L-office-summary step 8c, D-943). */
    winLine: OfficeWinLineSchema,
    fieldMeta: z.object({
      payAnnualCents: FieldMetaSchema.optional(),
      payAmountCents: FieldMetaSchema.optional(),
      payMaxCents: FieldMetaSchema.optional(),
      /** The law's page, with its words as the quote. */
      payMinCents: FieldMetaSchema.optional(),
      hoursPerWeek: FieldMetaSchema.optional(),
      /** The proof of the term that `termPayCents` counts. */
      termYears: FieldMetaSchema.optional(),
      filingFeeCents: FieldMetaSchema.optional(),
      filingDeadline: FieldMetaSchema.optional(),
      featuredHolderSince: FieldMetaSchema.optional(),
      featuredHolderTermEnd: FieldMetaSchema.optional(),
    }),
    retiredAt: InstantSchema.nullable(),
    /**
     * The last day of the office's government, once it has ended (D-1111); null for every other
     * office, one that is only missing from the current edition (`retiredAt`) included. No election
     * after it is sent anywhere.
     */
    endedOn: nullableDate,
    viewer: z.object({
      following: z.boolean(),
      bookmarked: z.boolean(),
      running: z.boolean(),
      declarationId: z.uuid().nullable(),
    }),
  })
  .meta({ id: 'OfficeSummary' });

export type OfficeSummary = z.infer<typeof OfficeSummarySchema>;

/** One filing track of an election, with the proof of each act-on column (02 T-filing_tracks). */
export const FilingTrackSchema = z
  .object({
    id: z.uuid(),
    track: TrackKindSchema,
    opensOn: nullableDate,
    /** `not_set_by_law`: the law names no first day to file; null where nothing says how it is known. */
    openingBasis: OpeningBasisSchema.nullable(),
    closesOn: nullableDate,
    closesTime: nullableText,
    timezone: nullableText,
    petitionOpens: nullableDate,
    petitionDue: nullableDate,
    feeCents: nullableInt,
    signatures: nullableInt,
    whereToFile: nullableText,
    basis: DeadlineBasisSchema,
    sourceUrl: nullableText,
    quote: nullableText,
    ruleCitation: nullableText,
    confidence: ConfidenceSchema,
    checkedAt: InstantSchema,
    fieldMeta: z.object({
      opensOn: FieldMetaSchema.optional(),
      closesOn: FieldMetaSchema.optional(),
      closesTime: FieldMetaSchema.optional(),
      petitionOpens: FieldMetaSchema.optional(),
      petitionDue: FieldMetaSchema.optional(),
      feeCents: FieldMetaSchema.optional(),
      signatures: FieldMetaSchema.optional(),
      whereToFile: FieldMetaSchema.optional(),
    }),
  })
  .meta({ id: 'FilingTrack' });

export type FilingTrack = z.infer<typeof FilingTrackSchema>;

/** One election of an office, with its tracks. */
export const ElectionViewSchema = z
  .object({
    id: z.uuid(),
    officeId: z.uuid(),
    electionDate: IsoDateSchema,
    electionDateMeta: FieldMetaSchema.nullable(),
    kind: ElectionKindComponent,
    party: nullableText,
    turnoutClass: TurnoutClassComponent,
    filingOpens: nullableDate,
    filingDeadline: LocalDeadlineSchema.nullable(),
    petitionDue: nullableDate,
    deadlineBasis: DeadlineBasisSchema.nullable(),
    deadlineConflict: z
      .array(
        z.object({
          track: TrackKindSchema,
          field: z.string(),
          computed: z.object({ value: nullableText, ruleCitation: nullableText }),
          scraped: z.object({
            value: nullableText,
            sourceUrl: nullableText,
            quote: nullableText,
            checkedAt: InstantSchema.nullable(),
          }),
        }),
      )
      .nullable(),
    filingStatus: FilingStatusSchema,
    tracks: z.array(FilingTrackSchema),
    candidatesCount: z.number().int(),
  })
  .meta({ id: 'ElectionView' });

export type ElectionView = z.infer<typeof ElectionViewSchema>;

/** A race that no vote decided: the law that declares whoever filed the winner. */
export const ResultNoVoteSchema = z
  .object({
    /** How many seats were to be filled; never fewer than the names of the result. */
    seats: z.number().int().min(1),
    /** The law as its state cites it. */
    law: z.string(),
    lawUrl: nullableText,
  })
  .meta({ id: 'ResultNoVote' });

export type ResultNoVote = z.infer<typeof ResultNoVoteSchema>;

/** One past result of an office. */
export const ResultViewSchema = z
  .object({
    id: z.uuid(),
    electionDate: IsoDateSchema,
    kind: ElectionKindComponent,
    party: nullableText,
    /** The seat of a board that filled more than one in contests of their own that day, by its stored name (`ward-1`); else null. The words are resultSeatOf's. */
    seat: nullableText,
    turnoutClass: TurnoutClassComponent,
    totalVotes: nullableInt,
    turnoutPct: nullableInt,
    winnerVotes: nullableInt,
    marginVotes: nullableInt,
    contested: z.boolean().nullable(),
    candidates: z
      .array(
        z.object({
          name: z.string(),
          party: nullableText,
          votes: z.number().int(),
          winner: z.boolean(),
        }),
      )
      .nullable(),
    certified: z.boolean(),
    sourceUrl: nullableText,
    checkedAt: InstantSchema.nullable(),
    /** Non-null exactly when kind is retention (O-E). yesPct = 100 x yes / (yes + no) to one decimal (L-rounding). */
    retention: z
      .object({
        yesVotes: nullableInt,
        noVotes: nullableInt,
        yesPct: z.number().nullable(),
        retained: z.boolean().nullable(),
      })
      .nullable(),
    /** Set only where a law on file and a paper (`sourceUrl`) prove that no vote was held; null says nothing of whether one was. */
    noVote: ResultNoVoteSchema.nullable(),
  })
  .superRefine((view, ctx) => {
    if ((view.kind === 'retention') !== (view.retention !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['retention'],
        params: { code: 'not_allowed' },
        message: 'A retention result carries its yes and no votes; no other result does.',
      });
    }
  })
  .meta({ id: 'ResultView' });

export type ResultView = z.infer<typeof ResultViewSchema>;

/** One state's (or one congressional district's) contest for the electors of a presidential election (T-elector_contests, D-943). */
export const ElectorContestViewSchema = z
  .object({
    id: z.uuid(),
    electionDate: IsoDateSchema,
    state: z.string(),
    /** 'state', or 'cd:<n>' for a district of a state that allocates by district. */
    unit: z.string().regex(/^(state|cd:[0-9]{1,2})$/),
    allocation: z.enum(['statewide', 'district']),
    electoralVotes: z.number().int(),
    /** The state's popular figures; null for the Vice President and for a district unit. */
    totalVotes: nullableInt,
    marginVotes: nullableInt,
    /** 100 x marginVotes / totalVotes to one decimal (L-rounding); null when either is null or totalVotes is 0. */
    marginPoints: z.number().nullable(),
    candidates: z
      .array(
        z.object({
          name: z.string(),
          party: nullableText,
          votes: nullableInt,
          electoralVotes: nullableInt,
          winner: z.boolean(),
        }),
      )
      .nullable(),
    certified: z.boolean(),
    /** The ways onto the state's presidential ballot; null: not known yet. */
    ballotAccess: z.array(FilingTrackSchema).nullable(),
    sourceUrl: nullableText,
    checkedAt: InstantSchema.nullable(),
    fieldMeta: z.object({
      electoralVotes: FieldMetaSchema.optional(),
      allocation: FieldMetaSchema.optional(),
      candidates: FieldMetaSchema.optional(),
    }),
  })
  .meta({ id: 'ElectorContestView' });

export type ElectorContestView = z.infer<typeof ElectorContestViewSchema>;

/** The last result part of the win path: the newest general, or the newest retention result when it is newer. */
export const WinResultPartSchema = z
  .object({
    /** known when general or retention is not null. */
    status: WinPartStatusSchema,
    /** = OfficeSummary.lastResult. */
    general: OfficeLastResultSchema.nullable(),
    /** The newest retention result when newer than general; yesPoints = 100 x yes / (yes + no) to one decimal (L-rounding). */
    retention: z
      .object({
        resultId: z.uuid(),
        electionDate: IsoDateSchema,
        yesVotes: z.number().int(),
        noVotes: z.number().int(),
        yesPoints: z.number(),
        certified: z.boolean(),
        /** results.retained, the outcome under the state's cited threshold; null when not stated (D-1049). */
        retained: z.boolean().nullable(),
        proof: WinProofSchema,
      })
      .nullable(),
    /** The shown result's total votes over the registered count, else the district's adults; rateBp = 10000 x ballots / base (L-rounding). */
    turnout: z
      .object({
        ballots: z.number().int(),
        base: z.number().int(),
        baseKind: WinTurnoutBaseSchema,
        rateBp: z.number().int(),
        baseProof: WinProofSchema,
      })
      .nullable(),
    /** A second source disagrees on the newest general (D-944); false when no marker exists. */
    conflict: z.boolean(),
    /** not_known: the jurisdiction's website; null when none. */
    checkUrl: nullableText,
  })
  .meta({ id: 'WinResultPart' });

export type WinResultPart = z.infer<typeof WinResultPartSchema>;

/** Votes to win next time and Ease, as stored. */
export const WinVotesPartSchema = z
  .object({
    /** known when votesToWin is not null. */
    status: WinPartStatusSchema,
    votesToWin: nullableInt,
    votesLow: nullableInt,
    votesHigh: nullableInt,
    estimated: z.boolean().nullable(),
    /** = OfficeDetail.votesBasis. */
    basis: z.enum(['results', 'estimate']).nullable(),
    ease: nullableInt,
    easeConfidence: ConfidenceSchema.nullable(),
    decidedIn: z.enum(['primary', 'general']).nullable(),
    /** = OfficeSummary.openSeat. */
    openSeat: z.enum(['vacant', 'term_limited', 'not_running']).nullable(),
    electionDate: nullableDate,
    electionKind: ElectionKindComponent.nullable(),
    /** The ease_inputs row votes_to_win's source and as-of. */
    proof: WinProofSchema,
    checkUrl: nullableText,
  })
  .meta({ id: 'WinVotesPart' });

export type WinVotesPart = z.infer<typeof WinVotesPartSchema>;

/** A holder's money by kind; every channel stands on its own and is never added to another (L-29). */
export const WinMoneyKindsSchema = z
  .object({
    totalReceiptsCents: nullableInt,
    smallDonorsCents: nullableInt,
    itemisedIndividualsCents: nullableInt,
    committees: z.array(z.object({ fecKind: z.string(), cents: z.number().int() })),
    partyCents: nullableInt,
    candidateContributionsCents: nullableInt,
    candidateLoansCents: nullableInt,
    outside: z.array(
      z.object({
        channel: z.enum(['ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec']),
        cents: z.number().int(),
      }),
    ),
    /** Industries and interest groups for the person and period (D-946); null when none are known. */
    industries: z
      .object({
        top: z.array(
          z.object({
            code: z.string(),
            kind: z.enum(['industry', 'interest_group']),
            /** The category's name; null where the scheme no longer holds the code. */
            name: nullableText,
            shareBp: z.number().int(),
          }),
        ),
        classifiedShareBp: z.number().int(),
        proof: WinProofSchema,
      })
      .nullable(),
  })
  .meta({ id: 'WinMoneyKinds' });

export type WinMoneyKinds = z.infer<typeof WinMoneyKindsSchema>;

/** One holder up next's money for the default period (L-money-window). */
export const WinMoneyHolderSchema = z
  .object({
    personId: z.uuid(),
    name: z.string(),
    /** 'federal', a state code or a local scope of a state. */
    scope: z.string(),
    cycle: z.number().int(),
    through: nullableDate,
    coverage: MoneyCoverageSchema,
    /** null when coverage is not covered. */
    kinds: WinMoneyKindsSchema.nullable(),
    cashOnHandCents: nullableInt,
    cashAsOf: nullableDate,
    /** '/c/<slug>/funding'. */
    fundingHref: z.string(),
    proof: WinProofSchema,
  })
  .meta({ id: 'WinMoneyHolder' });

export type WinMoneyHolder = z.infer<typeof WinMoneyHolderSchema>;

/** What winners of the office usually raise: a fact about many campaigns, never a rank. */
export const WinBenchmarkSchema = z
  .object({
    /** null when the sample is under five. */
    medianReceiptsCents: nullableInt,
    sample: z.number().int().min(0),
    /** What the winners spent in the middle, and how many of them it is of; null under five. An older answer sends neither. */
    medianSpentCents: nullableInt,
    spentSample: nullableInt,
    /** The cycles read, newest first. */
    cycles: z.array(z.number().int()),
    groupLevel: z.enum(['state', 'national']),
    checkedAt: InstantSchema,
  })
  .meta({ id: 'WinBenchmark' });

export type WinBenchmark = z.infer<typeof WinBenchmarkSchema>;

/** The money part: the holders up next and the office's win benchmark. */
export const WinMoneyPartSchema = z
  .object({
    /** not_shown while funding does not show for the office's scope; known when a holder has kinds. */
    status: WinPartStatusSchema,
    holders: z.array(WinMoneyHolderSchema),
    benchmark: WinBenchmarkSchema.nullable(),
    checkUrl: nullableText,
  })
  .meta({ id: 'WinMoneyPart' });

export type WinMoneyPart = z.infer<typeof WinMoneyPartSchema>;

/** The holder's record on one of the viewer's issues. */
export const WinRecordTopicSchema = z
  .object({
    issueId: z.string(),
    topicName: z.string(),
    stage: z.enum(['listed', 'directed']),
    /** directed only; [] on a listed body. */
    counts: z.array(z.object({ familyId: z.string(), lines: z.array(RenderedLineSchema) })),
    latest: z.array(
      z.object({
        kind: z.enum(['vote', 'sponsored', 'executive', 'local_vote']),
        date: IsoDateSchema,
        identifier: z.string(),
        title: z.string(),
        option: MemberVoteOptionSchema.nullable(),
        links: z.array(z.object({ kind: z.string(), url: z.string(), host: z.string() })),
        itemUrl: z.string(),
      }),
    ),
    listedCount: z.number().int().min(0),
    ownWords: z
      .object({
        quote: z.string(),
        sourceUrl: z.string(),
        sourceDomain: z.string(),
        pageDate: IsoDateSchema,
      })
      .nullable(),
    /** '/c/<slug>/record/<issueId>'. */
    votesHref: z.string(),
    /** null: no stored summary, its inputs changed, or a cited item is not shown; the client shows L-win-path's record sentences. */
    positionSummary: PositionSummarySchema.nullable(),
  })
  .meta({ id: 'WinRecordTopic' });

export type WinRecordTopic = z.infer<typeof WinRecordTopicSchema>;

/** The record part: the featured or first holder up next on the viewer's issues. */
export const WinRecordPartSchema = z
  .object({
    /** not_shown while the person's Record section would not show; known when a topic is listed. */
    status: WinPartStatusSchema,
    personId: z.uuid().nullable(),
    name: nullableText,
    topics: z.array(WinRecordTopicSchema),
    /** '/c/<slug>/record'. */
    recordHref: nullableText,
    checkUrl: nullableText,
  })
  .meta({ id: 'WinRecordPart' });

export type WinRecordPart = z.infer<typeof WinRecordPartSchema>;

/** Getting on the ballot, and running and supporting (D-945). */
export const WinBallotPartSchema = z
  .object({
    /** known when nextElection is not null and any of deadline, fee, signatures is known. */
    status: WinPartStatusSchema,
    electionDate: nullableDate,
    electionKind: ElectionKindComponent.nullable(),
    deadline: LocalDeadlineSchema.nullable(),
    filingStatus: FilingStatusSchema,
    /** The headline track's (L-office-summary step 6). */
    feeCents: nullableInt,
    signatures: nullableInt,
    whereToFile: nullableText,
    /** The election's deadline_conflict is not null. */
    conflict: z.boolean(),
    /** The headline track's proof. */
    proof: WinProofSchema,
    /** '/office/<slug>/run' when the office's state and type have a run plan. */
    runPlanHref: nullableText,
    /** The obligations after filing, in due order; [] when none is known. */
    obligations: z.array(
      z.object({ kind: z.string(), dueOn: nullableDate, proof: WinProofSchema }),
    ),
    /** Each filed candidate with at least one https campaign link, in E-OFF-02's order; at most 20. */
    support: z.array(
      z.object({
        personId: z.uuid(),
        name: z.string(),
        campaignUrl: nullableText,
        donateUrl: nullableText,
        volunteerUrl: nullableText,
        proof: WinProofSchema,
      }),
    ),
    checkUrl: nullableText,
  })
  .meta({ id: 'WinBallotPart' });

export type WinBallotPart = z.infer<typeof WinBallotPartSchema>;

/** "What it takes to win" (D-943): five parts, each with its status, values and proof. */
export const WinPathSchema = z
  .object({
    result: WinResultPartSchema,
    votes: WinVotesPartSchema,
    money: WinMoneyPartSchema,
    record: WinRecordPartSchema,
    ballot: WinBallotPartSchema,
  })
  .meta({ id: 'WinPath' });

export type WinPath = z.infer<typeof WinPathSchema>;

/**
 * One official phone, address, mailbox, hours, account, meeting link or contact page (T-contact_points,
 * D-1125): its value written from its parts, whom it belongs to, its source and the day it was
 * checked. No part of it is a text of the source, and none is a person's.
 */
export const ContactPointViewSchema = z
  .object({
    /** The office itself, the body it sits on, or the unit of government. */
    ownerKind: z.enum(CONTACT_OWNER_KINDS),
    kind: z.enum(CONTACT_KINDS),
    /** A phone as (336) 555-2368, an address, a mailbox, hours, or an https link. */
    value: z.string(),
    /** The desk, a code of CONTACT_DESKS; a client that does not know it shows a plain word. */
    desk: z.string(),
    /** True when the elections office is reached here too, so that the entry names both. */
    alsoElections: z.boolean(),
    sourceUrl: z.string(),
    checkedOn: IsoDateSchema,
  })
  .meta({ id: 'ContactPointView' });

export type ContactPointView = z.infer<typeof ContactPointViewSchema>;

/**
 * The election office a person asks about running for an office (L-election-office): that of the
 * office's own government, else of its one county. It is whom to ask, and never said to be who takes
 * the filing. Never a person's own number.
 */
export const ElectionOfficeViewSchema = z
  .object({
    /** The elections office of the place, or the clerk of a city or a town. */
    desk: z.enum(ELECTION_OFFICE_DESKS),
    /** The government the desk belongs to, by which it is named. */
    place: z.object({ name: z.string(), kind: JurisdictionKindSchema, state: z.string() }),
    /** As (336) 555-2368. Null only when `pageUrl` is not. */
    phone: nullableText,
    /** The desk's own page; never the front page of its government. */
    pageUrl: nullableText,
    /** The page the phone was read on; without a phone, the one its page was read on. */
    sourceUrl: z.string(),
    checkedOn: IsoDateSchema,
  })
  .meta({ id: 'ElectionOfficeView' });

export type ElectionOfficeView = z.infer<typeof ElectionOfficeViewSchema>;

/** A government that ended, as the page of each of its offices states it (D-1111). */
export const EndedGovernmentSchema = z
  .object({
    /** Its last day. */
    on: IsoDateSchema,
    /** The government that took its place; null when none is on file. */
    successor: z
      .object({
        name: z.string(),
        kind: JurisdictionKindSchema,
        state: z.string(),
        /**
         * The successor's office a reader goes on to: one of the same office type; null when it has
         * none here.
         */
        office: z.object({ slug: z.string(), title: z.string() }).nullable(),
      })
      .nullable(),
    /** The proof of the day and of the successor, each with its source. */
    fieldMeta: z.object({
      on: FieldMetaSchema.optional(),
      successor: FieldMetaSchema.optional(),
    }),
  })
  .meta({ id: 'EndedGovernment' });

export type EndedGovernment = z.infer<typeof EndedGovernmentSchema>;

/** The winners of one election day who do not hold the office yet. */
const IncomingDaySchema = z.object({
  names: z.array(z.string()).min(1),
  /** The first day of the term; null when it is not known. A day in the past says when the term began, never that the winner took the seat. */
  takesOfficeOn: nullableDate,
  electionDate: IsoDateSchema,
  sourceUrl: nullableText,
  checkedAt: InstantSchema.nullable(),
});

/** The office page: every summary key and the page's own. */
/** A role the holder of a seat has inside the body today: Speaker, president of the council. */
export const HolderRoleViewSchema = z
  .object({
    /** A later version may send a role this list does not have. */
    role: z.enum(HOLDER_ROLES),
    /** The words of the source, `Speaker of the House`. */
    roleAsWritten: z.string(),
    /** Who gave the role, in the words of the source; null where it does not say. */
    chosenBy: nullableText,
    since: PartDayTextSchema.nullable(),
    until: PartDayTextSchema.nullable(),
    meta: FieldMetaSchema,
    /** The whole year's pay in the post; null where only an extra is printed, or nothing. */
    pay: z.object({ annualCents: z.number().int().min(0), meta: FieldMetaSchema }).nullable(),
  })
  .meta({ id: 'HolderRoleView' });

export type HolderRoleView = z.infer<typeof HolderRoleViewSchema>;

/** Someone who held the office and holds it no longer. */
export const PastHolderViewSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** The person's page; null for a name that no source joins to one safely. */
    person: z.object({ id: z.uuid(), slug: z.string() }).nullable(),
    seatLabel: nullableText,
    /** The first and the last day a source names them in the seat, as exactly as it states it. */
    firstListed: PartDayTextSchema.nullable(),
    lastListed: PartDayTextSchema,
    /** The first day a source names somebody else; null where the source states the last day itself. */
    nextListed: PartDayTextSchema.nullable(),
    /** `seat`: the two days are those of the term. `list_editions`: those of the lists that name them. */
    basis: z.enum(PAST_HOLDER_BASES),
    chosen: z.enum(PAST_TERM_CHOSEN).nullable(),
    sourceUrl: nullableText,
    /** The page is known and its address kept back. */
    sourceWithheld: z.boolean(),
    nextSourceUrl: nullableText,
    /** The words of the source; null where they are not sent. */
    quote: nullableText,
    checkedAt: InstantSchema.nullable(),
  })
  .meta({ id: 'PastHolderView' });

export type PastHolderView = z.infer<typeof PastHolderViewSchema>;

export const PastHolderViewPageSchema = pageSchema(PastHolderViewSchema, 'PastHolderViewPage');

export const OfficeDetailSchema = OfficeSummarySchema.extend({
  officeTypeName: z.string(),
  termYears: nullableInt,
  termLimitTerms: nullableInt,
  electorateCount: nullableInt,
  benefits: z.array(BenefitSchema).nullable(),
  meetingTimes: z.array(MeetingTimeSchema).nullable(),
  payChangeNote: nullableText,
  whereToFile: nullableText,
  /** The official page of the governing body, with its proof in `fieldMeta`; null without one (D-1110). */
  bodyPageUrl: nullableText,
  /**
   * The official contact page of the governing body, never a person's, with its proof in `fieldMeta`;
   * null without one, and always null for a judge or a prosecutor (D-1110).
   */
  contactUrl: nullableText,
  /**
   * The official contact points of the office, then of its body, then of its unit, at most
   * CONTACT_POINTS_MAX (L-contact-points, D-1125). [] when none is on file; null when the office may
   * have none: a judge or a prosecutor (D-1110), or an office of a government that has ended (D-1111).
   */
  contactPoints: z.array(ContactPointViewSchema).nullable(),
  /** Whom to ask about running (L-election-office); null when none is certain or on file. */
  electionOffice: ElectionOfficeViewSchema.nullable(),
  /**
   * The official page of the office's state that says where to vote (L-voting-page). Null for a
   * national office, where the page does not tell of the office's vote, once the government has ended,
   * and for a state whose page is not confirmed.
   */
  voterInfoUrl: nullableText,
  eligibility: z
    .array(
      z.object({
        kind: EligibilityKindSchema,
        value: z.string(),
        quote: nullableText,
        sourceUrl: nullableText,
        confidence: ConfidenceSchema,
      }),
    )
    .nullable(),
  budget: z.object({
    cents: nullableInt,
    year: nullableInt,
    meta: FieldMetaSchema.nullable(),
  }),
  powers: z.array(
    z.object({
      powerId: z.string(),
      name: z.string(),
      description: z.string(),
      relevance: Relevance,
      quote: nullableText,
      sourceUrl: nullableText,
      /** The page is known and its address kept back. */
      sourceWithheld: z.boolean(),
      confidence: ConfidenceSchema,
      checkedAt: InstantSchema.nullable(),
      issueIds: z.array(z.string()),
    }),
  ),
  issueRelevance: z.array(z.object({ issueId: z.string(), relevance: Relevance })),
  headlineIssue: z
    .object({
      issueId: z.string(),
      a: z.number(),
      relevance: Relevance,
      impact: z.number().int(),
      impactLabel: ImpactLabelSchema,
      powerId: nullableText,
      powerName: nullableText,
    })
    .nullable(),
  impactInputs: z.object({
    issues: z.array(
      z.object({
        issueId: z.string(),
        starred: z.boolean(),
        a: z.number(),
        relevance: z.literal([0, 1, 2, 3]),
        /** L-relevance-confidence over the office's powers of this issue. */
        relevanceBasis: RelevanceBasisSchema,
      }),
    ),
    scale: z.number().nullable(),
    pivot: z.number().nullable(),
    termFactor: z.number().nullable(),
    population: nullableInt,
    populationSource: nullableText,
    label: ImpactLabelSchema.nullable(),
  }),
  easeInputs: z
    .array(
      z.object({
        key: z.enum([
          'votes_to_win',
          'uncontested',
          'open_seat',
          'margin_pct',
          'incumbent_cash',
          'cash_advantage',
          'ballot_cost',
          'deadline_pressure',
          'lean',
          'turnout',
        ]),
        value: z.number().nullable(),
        known: z.boolean(),
        sourceUrl: nullableText,
        checkedAt: InstantSchema.nullable(),
        contribution: z.number(),
        note: nullableText,
      }),
    )
    .nullable(),
  /** What the combined rank reads beside Opportunity (L-overall), and the turnout votes to win used; stored by J-score.offices, null before it runs. */
  rankInputs: z.object({
    payFactor: z.number().nullable(),
    paySort: PaySortSchema,
    relevanceBasis: RelevanceBasisSchema.nullable(),
    confidenceFactor: z.number().nullable(),
    turnout: z
      .object({
        rateBp: z.number().int(),
        baseKind: z.enum(['registered', 'adults']),
        measured: z.boolean(),
      })
      .nullable(),
    retentionOnly: z.boolean().nullable(),
  }),
  entrenched: z.boolean().nullable(),
  decidedIn: z.enum(['primary', 'general']).nullable(),
  lean: z.object({
    points: z.number().nullable(),
    basis: LeanBasisSchema.nullable(),
    approximate: z.boolean(),
  }),
  votesBasis: z.enum(['results', 'estimate']).nullable(),
  effort: z
    .object({
      hours: z.number().int(),
      costCents: z.number().int(),
      assumptions: z.array(
        z.object({ key: z.string(), value: z.number().nullable(), unit: z.string() }),
      ),
    })
    .nullable(),
  nextElectionDetail: ElectionViewSchema.nullable(),
  upcomingElections: z.array(ElectionViewSchema),
  results: z.array(ResultViewSchema),
  /** The two national offices: the target election's contests, then the newest past election's, each by state then unit; [] for every other office. */
  electorContests: z.array(ElectorContestViewSchema),
  officeholders: z.array(
    z.object({
      person: PersonSummarySchema,
      /** The holder's party in this office's context (D-944). */
      partyLabel: PartyLabelSchema,
      seatLabel: nullableText,
      since: nullableDate,
      termEnd: nullableDate,
      fieldMeta: z.object({
        since: FieldMetaSchema.optional(),
        termEnd: FieldMetaSchema.optional(),
        termEndedOn: FieldMetaSchema.optional(),
      }),
      /** Where the name was read and when; null when no proof of it is stored (D-1140). */
      nameProof: NameProofSchema.nullable(),
      /** As OfficeSummary.featuredHolderTermEndedOn, for this holder. */
      termEndedOn: nullableDate,
      /** The day this holder's government ended, for one who held the office on that day; else null (D-1111). */
      until: nullableDate,
      seatUpNext: z.boolean().nullable(),
      termLimited: z.boolean().nullable(),
      notRunning: z.boolean().nullable(),
      /**
       * Why this holder is not in the next race for their seat, with its proof. Null where nothing says
       * so, and once voters have chosen who follows: never "they run".
       */
      leaving: z
        .object({ reason: z.enum(['term_limited', 'not_running']), meta: FieldMetaSchema })
        .nullable(),
      cashOnHandCents: nullableInt,
      cashAsOf: nullableDate,
      cashSourceUrl: nullableText,
      /** The holder's roles inside the body today, in the order of HOLDER_ROLES; [] for none on file. */
      roles: z.array(HolderRoleViewSchema),
      recordPointer: RecordPointerSchema,
      fundingPointer: FundingPointerSchema,
      positions: PersonPositionsSchema,
      trackRecord: TrackRecordSchema,
    }),
  ),
  /**
   * Who held the office before, the newest first: the first ten, how many there are, and where the
   * next page of `GET /offices/{id}/past-holders` begins. Nobody who holds it today is among them.
   */
  pastHolders: z.object({
    items: z.array(PastHolderViewSchema),
    count: z.number().int().min(0),
    nextCursor: z.string().max(512).nullable(),
  }),
  /**
   * How many seats have a holder nobody can name. Of a known number of seats, where the office has
   * one seat (D-1153) or is the whole body: its seats less the holders listed, the vacancies a
   * source states (D-1140) and the other seats of `unnamedSeats`. Else the seats whose last holder's
   * term ended more than 90 days ago with no successor on file (D-1111) and no answer.
   */
  holdersNotKnown: z.number().int().min(0),
  /**
   * Why seats have no name (T-offices `unnamed_seats`), each answer with its proof, where they fit
   * beside the holders listed and nothing newer is known of the seat; null when no answer stands. A
   * seat with an answer is not counted in `holdersNotKnown`.
   */
  unnamedSeats: z
    .array(
      z.object({
        seatLabel: nullableText,
        seats: z.number().int().min(1),
        /** A later version may send a reason this list does not have. */
        reason: z.enum(UNNAMED_SEAT_REASONS),
        /** The day of the list, notice or election that proves it; null where a law or a register does. */
        asOf: PartDayTextSchema.nullable(),
        /** The day it began, where the source says so. */
        since: PartDayTextSchema.nullable(),
        /** The office the holder went to, or has this seat with; null where it is not on file. */
        otherOffice: z.object({ slug: z.string(), title: z.string() }).nullable(),
        sourceUrl: nullableText,
        /** The source has an address that is not sent, as it can name a person (D-084). */
        sourceWithheld: z.boolean(),
        /** Whose site the source is, `example.gov`, where its address is not sent; null where it can name a person. */
        publisher: nullableText,
        /** The words of the source; null where they can hold a person's name. */
        quote: nullableText,
        confidence: ConfidenceSchema,
        checkedAt: InstantSchema,
      }),
    )
    .min(1)
    .nullable(),
  /**
   * Why the office has no date for its next election (T-offices `no_date`), with the law or the source
   * that proves it in `fieldMeta`; `from` and `to` ('MM-DD') are set for a window alone. Null where
   * nothing proves a reason, and always beside an election that is ahead.
   */
  noDate: z
    .object({
      /** A later version may send a reason this list does not have. */
      reason: z.enum(NO_DATE_REASONS),
      from: nullableText,
      to: nullableText,
    })
    .nullable(),
  /**
   * The winners of the office's newest certified general who do not hold it yet (L-incoming-winners,
   * D-1134), in the order of the result; null when there are none. `earlier` has the winners of the
   * same vote's days before that one, the newest first, each with its own page: the seats of a board
   * that were won in the general while others went to a runoff. Nobody is named twice.
   */
  incomingWinners: IncomingDaySchema.extend({ earlier: z.array(IncomingDaySchema) }).nullable(),
  /**
   * The people of the office's newest past ballot while no result of it is on file, by party and name:
   * of each election of that day whose day a source states. Null when there are none. A status of `won`, `lost` or `advanced` is
   * no result and is never worded as one here.
   */
  lastBallot: z
    .object({
      electionDate: IsoDateSchema,
      /** Of the election of the first of `people`. */
      electionDateMeta: FieldMetaSchema,
      /** What states the day of the other elections of that day, each page once; `[]` for no other page. */
      otherDateMetas: z.array(FieldMetaSchema),
      /** At most 60. */
      people: z.array(
        z.object({
          candidacyId: z.uuid(),
          person: PersonSummarySchema,
          party: nullableText,
          partyLabel: PartyLabelSchema,
          /** The party whose primary it was; null for any other election. */
          electionParty: nullableText,
          status: CandidacyStatusSchema,
          sourceUrl: nullableText,
          checkedAt: InstantSchema.nullable(),
        }),
      ),
      peopleCount: z.number().int().min(1),
    })
    .nullable(),
  /**
   * The pay in each year a source states, newest first, one row for each period it is stated in
   * (T-office_pay_years); empty where no source states one.
   */
  payYears: z.array(
    z.object({
      year: z.number().int(),
      period: z.enum(['year', 'month', 'meeting', 'day']),
      amountCents: z.number().int().min(0),
      /** Whether the law sets it or a register of what was paid states it. */
      basis: z.enum(['statute', 'register']),
      sourceUrl: nullableText,
      checkedAt: InstantSchema,
    }),
  ),
  boardControl: z
    .object({
      /** Null when the number of seats is not known (D-1111). */
      seats: nullableInt,
      bodySize: nullableInt,
      seatsUpNext: nullableInt,
      majority: nullableInt,
      partySplit: z
        .array(z.object({ party: nullableText, count: z.number().int().min(0) }))
        .nullable(),
    })
    .nullable(),
  candidates: z.array(OfficeCandidateViewSchema),
  candidatesCount: z.number().int().min(0),
  /** Outside spending in the race, of everyone in it, in the candidate list's order (D-1117). */
  raceOutside: RaceOutsideMoneySchema,
  /**
   * What everyone in the race raised, spent and had left, in the candidate list's order. An older
   * answer sends neither this nor the next.
   */
  raceCampaigns: RaceCampaignsSchema,
  /** The money of the winner and the runner-up in the last races of the seat. */
  seatCampaigns: SeatCampaignsSchema,
  declaredRunners: z.array(PublicDeclarationViewSchema),
  declaredRunnersCount: z.number().int().min(0),
  /** The campaign-finance reports due from today for the office's level, type and upcoming elections; at most 12. */
  financeReports: z.array(FinanceReportViewSchema),
  /** Set exactly when `endedOn` is: the office is then neither open to run for nor held (D-1111). */
  ended: EndedGovernmentSchema.nullable(),
  /** "What it takes to win" (D-943), built by buildWinPath. */
  winPath: WinPathSchema,
  changedAt: InstantSchema,
  fieldMeta: z.object({
    payAnnualCents: FieldMetaSchema.optional(),
    payKind: FieldMetaSchema.optional(),
    payAmountCents: FieldMetaSchema.optional(),
    payPeriod: FieldMetaSchema.optional(),
    payMaxCents: FieldMetaSchema.optional(),
    payMaxPeriod: FieldMetaSchema.optional(),
    payMaxAnnualCents: FieldMetaSchema.optional(),
    /** The law's page, with its words as the quote. */
    payMinCents: FieldMetaSchema.optional(),
    benefits: FieldMetaSchema.optional(),
    hoursPerWeek: FieldMetaSchema.optional(),
    fullTime: FieldMetaSchema.optional(),
    meetingTimes: FieldMetaSchema.optional(),
    payChangeNote: FieldMetaSchema.optional(),
    filingFeeCents: FieldMetaSchema.optional(),
    signaturesRequired: FieldMetaSchema.optional(),
    whereToFile: FieldMetaSchema.optional(),
    bodyPageUrl: FieldMetaSchema.optional(),
    contactUrl: FieldMetaSchema.optional(),
    seats: FieldMetaSchema.optional(),
    bodySize: FieldMetaSchema.optional(),
    seatsUpNext: FieldMetaSchema.optional(),
    termYears: FieldMetaSchema.optional(),
    termLimitTerms: FieldMetaSchema.optional(),
    partisan: FieldMetaSchema.optional(),
    partySelection: FieldMetaSchema.optional(),
    electorateCount: FieldMetaSchema.optional(),
    filingDeadline: FieldMetaSchema.optional(),
    noDate: FieldMetaSchema.optional(),
  }),
}).meta({ id: 'OfficeDetail' });

export type OfficeDetail = z.infer<typeof OfficeDetailSchema>;

/** A page of the office list, with the size of the matched set on the set path (D-518). */
export const OfficeListPageSchema = z
  .object({
    items: z.array(OfficeSummarySchema),
    nextCursor: z.string().nullable(),
    total: z.number().int().min(0).nullable(),
  })
  .meta({ id: 'OfficeListPage' });

export type OfficeListPage = z.infer<typeof OfficeListPageSchema>;

/** A search hit that is an office: which branch found it and, from the power branch, the power. */
export const OfficeSearchItemSchema = z
  .object({
    kind: z.literal('office'),
    office: OfficeSummarySchema,
    via: z.enum(['power', 'name']),
    powerId: z.string().nullable(),
  })
  .meta({ id: 'OfficeSearchItem' });

export type OfficeSearchItem = z.infer<typeof OfficeSearchItemSchema>;

/**
 * A search hit that is a person, with the office they are named by: of the race they stand in now,
 * else of a current seat, else of their newest candidacy.
 */
export const PersonSearchItemSchema = z
  .object({
    kind: z.literal('person'),
    person: PersonSummarySchema,
    office: OfficeRefSchema.nullable(),
    /**
     * What the person is to `office` today: they hold it, or run for it. Null for a race that is
     * over or was left, a term whose last day has passed, a retired office, and with no office.
     */
    officeStatus: z.enum(['holds', 'runs']).nullable(),
  })
  .meta({ id: 'PersonSearchItem' });

export type PersonSearchItem = z.infer<typeof PersonSearchItemSchema>;

/** One item of a search: an office, a person, or a user account for the tag picker. */
export const SearchItemSchema = z
  .discriminatedUnion('kind', [
    OfficeSearchItemSchema,
    PersonSearchItemSchema,
    z.object({ kind: z.literal('user'), user: UserSummarySchema }),
  ])
  .meta({ id: 'SearchItem' });

export type SearchItem = z.infer<typeof SearchItemSchema>;

/** The answer of `GET /v1/search` (E-EXP-04). */
export const SearchResultSchema = z
  .object({
    searchId: z.string().nullable(),
    intent: z.enum(['power', 'name']),
    powers: z.array(z.object({ powerId: z.string(), name: z.string(), score: z.number() })),
    items: z.array(SearchItemSchema),
  })
  .meta({ id: 'SearchResult' });

export type SearchResult = z.infer<typeof SearchResultSchema>;

/** The keys of OfficeDetail that hold user-written or user-identifying content (D-480). */
export const OFFICE_USER_CONTENT_KEYS = ['declaredRunners', 'declaredRunnersCount'] as const;

/** The item keys of OfficeDetail's listed people that the Record and Funding features add (D-575). */
export const OFFICE_RECORD_KEYS = ['recordPointer', 'fundingPointer', 'trackRecord'] as const;

/** A page of offices, as the viewer's bookmarks are listed (E-OFF-11). */
export const OfficeSummaryPageSchema = pageSchema(OfficeSummarySchema, 'OfficeSummaryPage');

export type OfficeSummaryPage = z.infer<typeof OfficeSummaryPageSchema>;

/** A page of an office's public declarations (E-OFF-10). */
export const PublicDeclarationViewPageSchema = pageSchema(
  PublicDeclarationViewSchema,
  'PublicDeclarationViewPage',
);

export type PublicDeclarationViewPage = z.infer<typeof PublicDeclarationViewPageSchema>;

// ---------------------------------------------------------------------------------------------------
// Run

/** The owner's view of a declaration; never sent to anyone else, because it holds the ballot line. */
export const DeclarationViewSchema = z
  .object({
    id: z.uuid(),
    office: OfficeSummarySchema,
    electionId: z.uuid().nullable(),
    /** The day of that election, which may have passed; null when electionId is. */
    electionDate: IsoDateSchema.nullable(),
    ballotLine: BallotLineComponent.nullable(),
    isPublic: z.boolean(),
    nameInAlerts: z.boolean(),
    announcedAt: InstantSchema.nullable(),
    hiddenAt: InstantSchema.nullable(),
    endedAt: InstantSchema.nullable(),
    candidacyId: z.uuid().nullable(),
    createdAt: InstantSchema,
    stepsDone: z.number().int().min(0),
    petition: z.object({ collected: z.number().int().min(0), updatedAt: InstantSchema }).nullable(),
    filed: z.boolean(),
    publicListed: z.boolean(),
  })
  .meta({ id: 'DeclarationView' });

export type DeclarationView = z.infer<typeof DeclarationViewSchema>;

/** A page of the viewer's declarations (E-RUN-02). */
export const DeclarationViewPageSchema = pageSchema(DeclarationViewSchema, 'DeclarationViewPage');

export type DeclarationViewPage = z.infer<typeof DeclarationViewPageSchema>;

/** A step id of L-run-steps; the key under `plan_state.steps`. */
const RunStepIdSchema = z.string().regex(/^[a-z][a-z0-9_]{2,40}$/);

/** One step of a run plan (L-run-steps). */
export const RunPlanStepSchema = z
  .object({
    id: RunStepIdSchema,
    order: z.number().int().min(1),
    deadline: LocalDeadlineSchema.nullable(),
    deadlineSource: z
      .object({
        field: z.enum(['opens_on', 'closes_on', 'petition_opens', 'petition_due', 'election_date']),
        meta: FieldMetaSchema.nullable(),
      })
      .nullable(),
    passed: z.boolean(),
    done: z.boolean(),
    doneAt: InstantSchema.nullable(),
    formKinds: z.array(FormKindSchema),
    note: z
      .object({ quote: z.string(), sourceUrl: z.string(), ruleCitation: nullableText })
      .nullable(),
  })
  .meta({ id: 'RunPlanStep' });

export type RunPlanStep = z.infer<typeof RunPlanStepSchema>;

/** The checklist with dates of a declaration, built on request (L-run-plan). */
export const RunPlanSchema = z
  .object({
    declarationId: z.uuid(),
    generatedAt: InstantSchema,
    state: z.string(),
    ballotLine: BallotLineComponent.nullable(),
    ballotLineOptions: z.array(
      z.object({
        line: BallotLineComponent.nullable(),
        electionId: z.uuid().nullable(),
        available: z.boolean(),
      }),
    ),
    election: ElectionViewSchema.nullable(),
    track: FilingTrackSchema.nullable(),
    incumbentTrack: FilingTrackSchema.nullable(),
    phase: FilingStatusSchema,
    eligibility: z.object({
      checks: z
        .array(
          z.object({
            kind: EligibilityKindSchema,
            value: z.string(),
            quote: nullableText,
            sourceUrl: nullableText,
            confidence: ConfidenceSchema,
          }),
        )
        .nullable(),
      hatchActNotice: z.boolean(),
    }),
    steps: z.array(RunPlanStepSchema),
    /**
     * The last day of the office's government, stated before it has come (D-1111). Null where none is
     * on file, and from that day on, when the office's own `endedOn` says it.
     */
    governmentEndsOn: sourcedSchema(IsoDateSchema),
    whereToFile: sourcedSchema(z.string()),
    /** Whom to ask about running, as on the office's page (L-election-office). */
    electionOffice: ElectionOfficeViewSchema.nullable(),
    fee: sourcedSchema(z.number().int()),
    signatures: z.object({
      required: sourcedSchema(z.number().int()),
      rowsPerSheet: nullableInt,
      sheetsToPrint: nullableInt,
    }),
    petition: z.object({
      required: nullableInt,
      collected: nullableInt,
      updatedAt: InstantSchema.nullable(),
      due: LocalDeadlineSchema.nullable(),
    }),
    costToRun: z.object({
      filingFeeCents: nullableInt,
      effort: OfficeDetailSchema.shape.effort,
      notarizationCents: nullableInt,
      requiredAdsCents: nullableInt,
      campaignFundsChildcare: z
        .object({ allowed: z.boolean(), citation: z.string(), quote: z.string() })
        .nullable(),
    }),
    winNumber: z.object({
      votesToWin: nullableInt,
      votesLow: nullableInt,
      votesHigh: nullableInt,
      votesEstimated: z.boolean().nullable(),
      decidedIn: z.enum(['primary', 'general']).nullable(),
    }),
    trainingLinks: z.array(
      z.object({ name: z.string(), url: z.string(), scope: z.string(), cost: z.string() }),
    ),
    deadlineConflict: ElectionViewSchema.shape.deadlineConflict,
    lowestConfidence: ConfidenceSchema.nullable(),
    noticeKey: z.literal('common:confirmBeforeFiling'),
    filed: z.boolean(),
    /** The selected election's reports and the calendar reports due before its next general. */
    financeReports: z.array(RunFinanceReportViewSchema),
  })
  .meta({ id: 'RunPlan' });

export type RunPlan = z.infer<typeof RunPlanSchema>;

/** A declaration with its run plan (E-RUN-01, E-RUN-03, E-RUN-04). */
export const DeclarationDetailSchema = z
  .object({ declaration: DeclarationViewSchema, plan: RunPlanSchema })
  .meta({ id: 'DeclarationDetail' });

export type DeclarationDetail = z.infer<typeof DeclarationDetailSchema>;

/** One official form that applies to a declaration, with its field map when it can be filled (D-334). */
export const FormViewSchema = z
  .object({
    id: z.uuid(),
    kind: FormKindSchema,
    title: z.string(),
    status: z.enum(['fillable', 'link_only']),
    checkByHand: z.boolean(),
    sourceUrl: z.string(),
    checkedAt: InstantSchema,
    preparedOn: z.iso.date(),
    sha256: z.string(),
    file: z.object({ key: z.string(), url: z.string() }),
    fieldMap: z
      .object({
        fields: z.array(
          z.object({
            pdfName: z.string(),
            type: z.enum(['text', 'checkbox', 'radio', 'choice']),
            source: z.enum(['name', 'address', 'office', 'district', 'election_date', 'party']),
            optionValue: nullableText,
            maxLength: nullableInt,
            note: nullableText,
          }),
        ),
        neverFill: z.array(z.string()),
        flatten: z.boolean(),
        rowsPerSheet: nullableInt,
      })
      .nullable(),
    ballotLine: BallotLineComponent.nullable(),
    jurisdictionId: z.uuid().nullable(),
    officeTypeId: nullableText,
    sheetsToPrint: nullableInt,
  })
  .meta({ id: 'FormView' });

export type FormView = z.infer<typeof FormViewSchema>;

/** The forms of a declaration (E-FORM-01); `nextCursor` is always null. */
export const FormViewPageSchema = pageSchema(FormViewSchema, 'FormViewPage');

export type FormViewPage = z.infer<typeof FormViewPageSchema>;

// ---------------------------------------------------------------------------------------------------
// People

/**
 * A photo that may be shown on the person's own page only (D-089, D-1110): whole, with its credit and
 * its licence. It never goes into a round avatar, a row, a card or a preview.
 */
export const ProfilePhotoSchema = z
  .object({
    media: MediaSchema,
    credit: z.string(),
    /** The licence's SPDX id, its name as the page prints it, and its text. */
    licenseId: z.string(),
    licenseName: z.string(),
    licenseUrl: z.string(),
    sourceUrl: z.string(),
  })
  .meta({ id: 'ProfilePhoto' });

export type ProfilePhoto = z.infer<typeof ProfilePhotoSchema>;

/** The person page: every summary key and the page's own. */
/** A fact about a person with its source: their job, their schools, their service. */
export const PersonFactViewSchema = z
  .object({
    /** A later version may send a kind this list does not have. */
    kind: z.enum(PERSON_FACT_KINDS),
    values: z.array(z.string()).min(1),
    /** The school, the branch, the office that made the evaluation. */
    issuer: nullableText,
    year: nullableInt,
    statedBy: z.enum(FACT_STATED_BY),
    sourceUrl: nullableText,
    /** The page is known and its address kept back. */
    sourceWithheld: z.boolean(),
    quote: nullableText,
    confidence: ConfidenceSchema,
    checkedAt: InstantSchema,
  })
  .meta({ id: 'PersonFactView' });

export type PersonFactView = z.infer<typeof PersonFactViewSchema>;

export const PersonDetailSchema = PersonSummarySchema.extend({
  /** The name as its source prints it; null when `name` is the same. */
  nameAsFiled: nullableText,
  /** The licence and the source of `photo`; null with it. */
  photoLicense: nullableText,
  photoSourceUrl: nullableText,
  /** The photo of a person whose licence keeps it to this page; null for every other person. */
  profilePhoto: ProfilePhotoSchema.nullable(),
  photoSource: z.enum(['public_record', 'owner']).nullable(),
  origin: z.enum(['bundle', 'filing', 'admin']).nullable(),
  website: nullableText,
  donateUrl: nullableText,
  volunteerUrl: nullableText,
  pendingLinks: z
    .object({
      website: nullableText,
      donateUrl: nullableText,
      volunteerUrl: nullableText,
      requestedAt: InstantSchema,
    })
    .nullable(),
  /** The proof of `party` (`people.field_meta.party`), with a second source or a conflict (D-944). */
  fieldMeta: z.object({ party: FieldMetaSchema.optional() }),
  seats: z.array(
    z.object({
      office: OfficeRefSchema,
      /** What kind of body the seat's office belongs to: a cooperative and a party are no government. */
      jurisdictionKind: JurisdictionKindSchema,
      seatLabel: nullableText,
      since: nullableDate,
      until: nullableDate,
      termEnd: nullableDate,
      /** The zone of the office's place, by which its dates are past or ahead. */
      timezone: nullableText,
      /**
       * The day the term ended by law while no successor is on file. With `current` true the person is
       * still shown as the holder; after 90 days `current` is false and who holds the seat is not known
       * (D-1111).
       */
      termEndedOn: nullableDate,
      /**
       * The day the seat's government ended, for a person who held the seat on that day; `until` is
       * then the same day (D-1111). Null for every other seat.
       */
      governmentEndedOn: nullableDate,
      /** The proof of each date above that has one, as an office's holder has them. */
      fieldMeta: z.object({
        since: FieldMetaSchema.optional(),
        termEnd: FieldMetaSchema.optional(),
        termEndedOn: FieldMetaSchema.optional(),
        governmentEndedOn: FieldMetaSchema.optional(),
      }),
      /** As an office's holder has it; null for a seat that is not `current` (D-1140). */
      nameProof: NameProofSchema.nullable(),
      current: z.boolean(),
      /** The person's party in that seat's office's context (D-944). */
      partyLabel: PartyLabelSchema,
      /** As an office's holder has them; [] for a seat that is not `current`. */
      roles: z.array(HolderRoleViewSchema),
    }),
  ),
  /**
   * The facts about the person, by kind in the order of PERSON_FACT_KINDS, the newest year first; []
   * where none is on file, and for someone who neither holds an office nor stands for one.
   */
  facts: z.array(PersonFactViewSchema),
  candidacies: z.array(PersonCandidacyViewSchema),
  /** The person's live campaign links; donate and volunteer only where candidate tools are on (D-095). */
  campaignLinks: z.array(CampaignLinkViewSchema),
  /**
   * The person's Record: null when the section does not show; the counts are null unless the
   * person's current body is shown `directed` (counted roll calls, and issues with a family of three
   * or more counted votes, after holds).
   */
  record: z
    .object({
      coverage: PersonRecordCoverageSchema,
      countedVotes: z.number().int().min(0).nullable(),
      topicsWithCounts: z.number().int().min(0).nullable(),
    })
    .nullable(),
  /** The person's Funding: the default period when it is covered; null while Funding does not show. */
  funding: FundingPointerSchema,
  /** The person's positions on the viewer's issues ("On your issues"); null while the record of the person's seat or candidacy does not show. */
  positions: PersonPositionsSchema,
  trackRecord: TrackRecordSchema,
  /** The claimed owner through visibleUser: null when unclaimed, the owner is not active, or the pair block each other. */
  claimedBy: UserSummarySchema.nullable(),
  followerCount: z.number().int().min(0),
  tools: z.object({ claims: z.boolean(), links: z.boolean(), help: z.boolean() }),
  help: z.object({ available: z.boolean(), offered: z.boolean() }).nullable(),
  viewer: z.object({
    following: z.boolean(),
    isOwner: z.boolean(),
    claimStatus: z.enum(['pending', 'approved', 'rejected', 'revoked']).nullable(),
    photoPending: z.boolean(),
    pendingClaim: z
      .object({ code: z.string(), senderEmail: z.string(), sendTo: z.string() })
      .nullable(),
  }),
}).meta({ id: 'PersonDetail' });

export type PersonDetail = z.infer<typeof PersonDetailSchema>;

/** The keys of PersonDetail that hold user-identifying content (D-480). */
export const PERSON_USER_CONTENT_KEYS = ['claimedBy'] as const;

/** The keys of PersonDetail that the Record and Funding features add (D-575). */
export const PERSON_RECORD_KEYS = ['record', 'funding', 'trackRecord'] as const;

// ---------------------------------------------------------------------------------------------------
// Field reports

/**
 * What a field report may name (L-field-report-fields): two things that can be wrong about who holds
 * the office, then the office and election columns.
 */
export const FIELD_REPORT_FIELDS = [
  'wrong_person',
  'no_longer_in_office',
  'title',
  'seats',
  'body_size',
  'seats_up_next',
  'term_years',
  'term_limit_terms',
  'partisan',
  'pay_annual_cents',
  'pay_kind',
  'pay_amount_cents',
  'pay_period',
  'pay_change_note',
  'benefits',
  'hours_per_week',
  'full_time',
  'meeting_times',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
  'eligibility',
  'election_date',
  'filing_opens',
  'filing_deadline',
  'petition_due',
] as const;

export const FieldReportFieldSchema = z.enum(FIELD_REPORT_FIELDS).meta({ id: 'FieldReportField' });

export type FieldReportField = z.infer<typeof FieldReportFieldSchema>;

/**
 * The body of a field report: a note, a link or both. An absent key means null. The link is a bounded
 * string here; the service checks it with parseSafeUrl, so an unsafe link answers link_invalid.
 */
export const FieldReportInputSchema = z
  .object({
    field: FieldReportFieldSchema.nullable().optional(),
    message: z.string().trim().min(1).max(LIMITS.reportNoteChars).nullable().optional(),
    sourceUrl: z.string().trim().max(SOURCE_URL_MAX).nullable().optional(),
  })
  .superRefine((body, ctx) => {
    const hasMessage = body.message !== null && body.message !== undefined;
    const hasLink = body.sourceUrl !== null && body.sourceUrl !== undefined;
    if (!hasMessage && !hasLink) {
      ctx.addIssue({
        code: 'custom',
        path: ['message'],
        params: { code: 'required' },
        message: 'A note or a link is required.',
      });
    }
  })
  .meta({ id: 'FieldReportInput' });

export type FieldReportInput = z.infer<typeof FieldReportInputSchema>;

// ---------------------------------------------------------------------------------------------------
// Coverage

/** The Jump areas of the map (PB-41). */
export const COVERAGE_AREAS = [
  'lower48',
  'alaska',
  'hawaii',
  'puerto_rico',
  'guam',
  'us_virgin_islands',
  'american_samoa',
  'northern_mariana_islands',
] as const;

/** The covered state codes, sorted, and the covered Jump areas (E-TILE-06); both lists are [] when nothing is covered. */
export const CoverageSchema = z
  .object({
    states: z.array(z.string().regex(/^[A-Z]{2}$/)).max(56),
    areas: z.array(z.enum(COVERAGE_AREAS)).max(8),
  })
  .meta({ id: 'Coverage' });

export type Coverage = z.infer<typeof CoverageSchema>;

// ---------------------------------------------------------------------------------------------------
// MapMeta

const Thresholds = z.tuple([z.number(), z.number(), z.number(), z.number()]);

/** E-TILE-05: the current tile version, the style URLs, the tile sources and the legend thresholds. */
export const MapMetaSchema = z
  .object({
    tileVersion: z.string().regex(/^(none|[a-z0-9]{6,24})$/),
    styles: z.object({ light: z.url(), dark: z.url() }),
    /** The same styles without the base map's place names, for a map that draws the `labels` source (D-1087). */
    baseStyles: z.object({ light: z.url(), dark: z.url() }).optional(),
    /** The filter keys of this version's tiles; absent with a version whose tiles have none (D-1087). */
    filterKeys: z
      .object({
        issues: z.array(z.string()).max(31),
        profiles: z.array(z.string()).max(5000),
        days: z.array(z.string()).max(20_000),
        /** The keys of the offices whose seat is known to be open; absent with a version whose tiles do not tell. */
        open: z.array(z.string()).max(20_000).optional(),
        /** The keys of the offices with a known next vote; absent with a version whose tiles do not tell. */
        votes: z.array(z.string()).max(20_000).optional(),
      })
      .optional(),
    /** Six, or nine with a version whose tiles hold the special districts, precincts and labels. */
    sources: z
      .array(
        z.object({
          id: z.string(),
          layer: z.enum(['offices', 'districts', 'mask', 'precincts', 'labels']),
          level: LevelComponent.nullable(),
          minzoom: z.number().int().min(0).max(22),
          maxzoom: z.number().int().min(0).max(22),
          tiles: z.string(),
        }),
      )
      .min(6)
      .max(9),
    clusterBelowZoom: z.number().int(),
    legend: z.object({
      opportunity: Thresholds,
      ease: Thresholds,
      payBandsCents: Thresholds,
      deadlineDays: Thresholds,
    }),
  })
  .meta({ id: 'MapMeta' });

export type MapMeta = z.infer<typeof MapMetaSchema>;

// ---------------------------------------------------------------------------------------------------
// MapPlace

/** What a chosen place is; `other` is a district that is no place, such as a school district. */
export const MapPlaceKindSchema = z.enum(['state', 'county', 'city', 'township', 'other']);

/** The path of `GET /v1/map/places/{districtId}`. */
export const MapPlaceParamsSchema = z.object({ districtId: z.uuid() });

export type MapPlaceParams = z.infer<typeof MapPlaceParamsSchema>;

/** Every office whose district covers some or all of a place, counted by level under the caller's filters (D-1087). */
export const MapPlaceSchema = z
  .object({
    district: DistrictRefSchema,
    kind: MapPlaceKindSchema,
    state: z.string(),
    /** False while the districts that overlap the place are not worked out: only its own offices and those placed through it are counted. */
    complete: z.boolean(),
    total: z.number().int(),
    /** The five levels, always all, from federal to special. */
    groups: z
      .array(
        z.object({
          level: LevelComponent,
          count: z.number().int(),
          /** Of `count`, the offices whose own boundary is not known, placed by their county or parent. */
          approximate: z.number().int(),
          /** Largest first. */
          types: z.array(
            z.object({
              officeTypeId: z.string(),
              count: z.number().int(),
              approximate: z.number().int(),
            }),
          ),
        }),
      )
      .length(5),
  })
  .meta({ id: 'MapPlace' });

export type MapPlace = z.infer<typeof MapPlaceSchema>;
