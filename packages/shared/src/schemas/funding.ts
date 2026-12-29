import { z } from 'zod';
import { DonorCategoryKindSchema } from '../bundle/donor-category-kind.ts';
import { ISSUE_IDS } from '../design/issues.ts';
import { SPENDING_BASES, SPENDING_PURPOSES } from '../funding/vocab.ts';
import { InstantSchema, pageSchema } from './common.ts';
import { MoneySourcesSchema } from './funding-sources.ts';
import { MoneyCoverageSchema } from './money-coverage.ts';
import { CampaignFiguresSchema, MoneyOutsideTotalSchema } from './race-money.ts';
import {
  CorrectionItemSchema,
  ReceiptLinkSchema,
  RenderedLineSchema,
  ReportTargetSchema,
} from './record.ts';

// The funding shapes (FND): a person's Funding section, the rows behind "Show all", a committee's
// page and the method page. Every amount is integer cents; every line is a rendered line.

/** The money channels, in display order (L-money-channels). */
export const MoneyChannelSchema = z
  .enum([
    'direct',
    'earmarked_through',
    'ie_support',
    'ie_oppose',
    'comm_cost_support',
    'comm_cost_oppose',
    'ec',
    'via_jfc',
    'jfc_transfer',
    'bundled_3l',
    'state_direct',
    'state_ie',
  ])
  .meta({ id: 'MoneyChannel' });
export type MoneyChannel = z.infer<typeof MoneyChannelSchema>;

export const RecipientKindSchema = z
  .enum(['campaign', 'leadership_pac', 'jfc'])
  .meta({ id: 'RecipientKind' });
export type RecipientKind = z.infer<typeof RecipientKindSchema>;

export const ElectionCodeSchema = z
  .enum(['primary', 'general', 'runoff', 'special', 'convention', 'other'])
  .meta({ id: 'ElectionCode' });
export type ElectionCode = z.infer<typeof ElectionCodeSchema>;

export const RefundSourceSchema = z
  .enum(['giver_line16', 'recipient_22z'])
  .meta({ id: 'RefundSource' });
export type RefundSource = z.infer<typeof RefundSourceSchema>;

export const FilerStatusSchema = z
  .enum([
    'reconciled',
    'complete',
    'lagging',
    'over_itemised',
    'no_report',
    'not_yet_due',
    'unreconciled',
    'held',
    'partial',
  ])
  .meta({ id: 'FilerStatus' });
export type FilerStatus = z.infer<typeof FilerStatusSchema>;

// Defined alone in its module so the civic shapes can embed it (D-974).
export { MoneyCoverageSchema } from './money-coverage.ts';
export type { MoneyCoverage } from './money-coverage.ts';

export const MoneyGroupNameSchema = z
  .enum(['campaign', 'earmarked', 'others', 'leadership', 'jfc', 'bundled', 'state'])
  .meta({ id: 'MoneyGroupName' });
export type MoneyGroupName = z.infer<typeof MoneyGroupNameSchema>;

/** The comparison group of a campaign: `house`, `senate_<year>` or `senate_later`. */
export const CampaignGroupSchema = z.string().regex(/^(house|senate_\d{4}|senate_later)$/);
export type CampaignGroup = z.infer<typeof CampaignGroupSchema>;

export const TopicBasisSchema = z
  .enum(['name', 'own_statement', 'connected_org_statement'])
  .meta({ id: 'TopicBasis' });
export type TopicBasis = z.infer<typeof TopicBasisSchema>;

// A period in a response: a federal period's even year, or a state period's year, which may be odd.
const PeriodSchema = z.number().int().min(1976).max(2100);
const CentsSchema = z.number().int();
const CountSchema = z.number().int().min(0);
const DateSchema = z.iso.date();
const BpSchema = z.number().int().min(0).max(10_000);
const MoneyScopeSchema = z.string().regex(/^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/); // federal, a state or a local scope
const LinesSchema = z.array(RenderedLineSchema);

/** One money row: a receipt or a spending line, as the app shows it. */
export const MoneyRowSchema = z
  .object({
    key: z.string(),
    reportTarget: ReportTargetSchema,
    channel: MoneyChannelSchema,
    recipientKind: RecipientKindSchema,
    recipientCommittee: z.object({ fecId: z.string(), name: z.string() }),
    committee: z.object({
      key: z.string(),
      fecId: z.string().nullable(),
      name: z.string(),
      nameAsFiled: z.string(),
      fecKind: z.string().nullable(),
      designation: z.string().nullable(),
      hasPage: z.boolean(),
    }),
    cycle: PeriodSchema,
    election: ElectionCodeSchema.nullable(),
    amountCents: CentsSchema.nullable(),
    count: CountSchema.nullable(),
    smallGroup: z.boolean(),
    underFloor: z.boolean(),
    line: RenderedLineSchema,
    sideLine: RenderedLineSchema.nullable(),
    notes: LinesSchema,
    filerStatus: FilerStatusSchema,
    filerAsOf: RenderedLineSchema.nullable(),
    through: DateSchema.nullable(),
    links: z.array(ReceiptLinkSchema),
    underReview: z.boolean(),
    matchedByName: z.boolean(),
    itemUrl: z.string(),
  })
  .meta({ id: 'MoneyRow' });
export type MoneyRow = z.infer<typeof MoneyRowSchema>;

export const MoneyRowPageSchema = pageSchema(MoneyRowSchema, 'MoneyRowPage');
export type MoneyRowPage = z.infer<typeof MoneyRowPageSchema>;

/** One group of a period: its heading, short list, row count and the query for "Show all". */
export const MoneyGroupSchema = z
  .object({
    group: MoneyGroupNameSchema,
    heading: RenderedLineSchema.nullable(),
    rows: z.array(MoneyRowSchema),
    rowCount: CountSchema,
    showAll: z
      .object({
        channels: z.array(MoneyChannelSchema).min(1),
        recipientKind: RecipientKindSchema,
      })
      .nullable(),
  })
  .meta({ id: 'MoneyGroup' });
export type MoneyGroup = z.infer<typeof MoneyGroupSchema>;

/**
 * The totals check of a state period (L-money-agreement, D-944): the sum of the period's itemised
 * receipts, the agency's own summary figure for the same reports, whether they agree, and the
 * `money.totals_conflict` line when they do not. Both figures are as stored; nothing is adjusted.
 */
export const TotalsCheckSchema = z
  .object({
    agreement: z.enum(['agrees', 'conflict', 'no_second_source']),
    rowsCents: CentsSchema.nullable(),
    secondSourceCents: CentsSchema.nullable(),
    secondSourceUrl: z.url().startsWith('https://').nullable(),
    line: RenderedLineSchema.nullable(),
  })
  .meta({ id: 'TotalsCheck' });
export type TotalsCheck = z.infer<typeof TotalsCheckSchema>;

/** A purpose of a campaign's own spending (D-942 O-O): an FEC disbursement category, or none. */
export const SpendingPurposeSchema = z.enum(SPENDING_PURPOSES).meta({ id: 'SpendingPurpose' });

/** One purpose of `OwnSpending`: the period's sum and count over the person's own filers. */
export const OwnSpendingLineSchema = z
  .object({
    purpose: SpendingPurposeSchema,
    cents: CentsSchema,
    count: CountSchema,
    basis: z.enum(SPENDING_BASES),
    line: RenderedLineSchema,
  })
  .meta({ id: 'OwnSpendingLine' });

/** The purposes of `OwnSpending` given as one sum, because one of them paid fewer than five people. */
export const OwnSpendingJoinedSchema = z
  .object({
    purposes: z.array(SpendingPurposeSchema).min(2),
    cents: CentsSchema,
    count: CountSchema,
    line: RenderedLineSchema,
  })
  .meta({ id: 'OwnSpendingJoined' });

/**
 * What the person's own campaign filers spent in a period, as itemised, by purpose (D-942 O-O),
 * with the filers' own summary figures beside it. Never added to receipts or to another channel
 * (L-29), and in no group.
 */
export const OwnSpendingSchema = z
  .object({
    heading: RenderedLineSchema,
    totalCents: CentsSchema,
    secondSourceCents: CentsSchema.nullable(),
    agreement: z.enum(['agrees', 'conflict', 'no_second_source']),
    notItemised: RenderedLineSchema.nullable(),
    conflict: RenderedLineSchema.nullable(),
    lines: z.array(OwnSpendingLineSchema),
    /** Always sent, null when nothing is joined; only the answer of an older API has no such key. */
    joined: OwnSpendingJoinedSchema.nullable().optional(),
    through: DateSchema.nullable(),
    links: z.array(ReceiptLinkSchema),
  })
  .meta({ id: 'OwnSpending' });
export type OwnSpending = z.infer<typeof OwnSpendingSchema>;

/** One organisation a campaign paid, as filed (T-money_spending_payees): `money.spend_row` and its receipt. */
export const SpendingPayeeRowSchema = z
  .object({
    key: z.string(),
    line: RenderedLineSchema,
    links: z.array(ReceiptLinkSchema),
  })
  .meta({ id: 'SpendingPayeeRow' });
export type SpendingPayeeRow = z.infer<typeof SpendingPayeeRowSchema>;

/**
 * How a person's own campaign spent in a period, as filed (D-948): per purpose its subtotal
 * (`money.spend_purpose_total`, summed by code over the purpose's rows) and its organisation payees
 * by amount, then name; people paid only as one total (`money.spend_people`), never named.
 */
export const MoneySpendingSchema = z
  .object({
    heading: RenderedLineSchema,
    purposes: z.array(
      z.object({
        purpose: SpendingPurposeSchema,
        total: RenderedLineSchema,
        rows: z.array(SpendingPayeeRowSchema),
      }),
    ),
    people: RenderedLineSchema.nullable(),
  })
  .meta({ id: 'MoneySpending' });
export type MoneySpending = z.infer<typeof MoneySpendingSchema>;

/**
 * Where the money comes from, as lines (D-946, D-948): the classified share and the
 * individuals' total, one line per published category largest share first, then the smaller
 * categories and the not-classified share, and the method line. Shares are of the individuals'
 * itemised receipts; no individual is named.
 */
export const MoneySourceLinesSchema = z
  .object({
    lines: LinesSchema,
    groups: z.array(z.object({ code: z.string(), line: RenderedLineSchema })),
    method: RenderedLineSchema,
    /** What the shares are of, where the period says another sum of the same gifts; one tap away. */
    basis: RenderedLineSchema.nullable().optional(),
  })
  .meta({ id: 'MoneySourceLines' });
export type MoneySourceLines = z.infer<typeof MoneySourceLinesSchema>;

const HttpsUrlSchema = z.url().startsWith('https://');
/** A number of people or gifts that may be shown: five or more (INV-75). */
const ShownCountSchema = z.number().int().min(5);

/**
 * A period's gift figures (D-1117): itemised gifts from individuals, with the gifts they cover.
 * Null on the period, never in part, when fewer than five people gave.
 */
export const MoneyGiftsSchema = z
  .object({
    /** An estimate: `lines.donors` says "about". */
    donorCount: ShownCountSchema,
    giftCount: ShownCountSchema,
    averageCents: CentsSchema,
    medianCents: CentsSchema,
    through: DateSchema,
    /** The amount above which the law asks for a donor's name; 0 when every gift is named. */
    thresholdCents: CentsSchema.nullable(),
    /** The page of that law. */
    thresholdUrl: HttpsUrlSchema.nullable(),
    lines: z.object({
      donors: RenderedLineSchema,
      average: RenderedLineSchema,
      covered: RenderedLineSchema,
    }),
  })
  .meta({ id: 'MoneyGifts' });
export type MoneyGifts = z.infer<typeof MoneyGiftsSchema>;

/**
 * Money from donors who gave $200 or less (D-1117), and its share of `baseCents`, the money from
 * individuals; the share and its base are null together when that money is not all known.
 */
export const MoneySmallDonorsSchema = z
  .object({
    cents: z.number().int().min(0),
    baseCents: z.number().int().min(1).nullable(),
    shareBp: z.number().int().min(0).max(10_000).nullable(),
    line: RenderedLineSchema,
  })
  .meta({ id: 'MoneySmallDonors' });
export type MoneySmallDonors = z.infer<typeof MoneySmallDonorsSchema>;

/**
 * What the person themselves put into the campaign in a federal period, given and lent, never added
 * to each other: a loan may be paid back. Null, never in part, when neither is known.
 */
export const OwnMoneySchema = z
  .object({
    givenCents: CentsSchema.nullable(),
    lentCents: CentsSchema.nullable(),
    line: RenderedLineSchema,
  })
  .meta({ id: 'OwnMoney' });
export type OwnMoney = z.infer<typeof OwnMoneySchema>;

/** What the person's campaign had left on a day, with the page it was read from. */
export const CampaignCashSchema = z
  .object({
    cents: z.number().int().min(0),
    asOf: DateSchema,
    sourceUrl: HttpsUrlSchema.nullable(),
    line: RenderedLineSchema,
  })
  .meta({ id: 'CampaignCash' });
export type CampaignCash = z.infer<typeof CampaignCashSchema>;

/**
 * What a campaign's own summary says of a period beside what it raised, and where its named gifts
 * came from. Every amount and share is null when the source does not give it, and never 0 for it.
 */
export const CampaignTotalsSchema = CampaignFiguresSchema.extend({
  /** The first day the amounts cover; the period's `through` is the last. */
  coveredFrom: DateSchema.nullable(),
  /** The candidate's loans the campaign paid back. */
  loansRepaidCents: CentsSchema.min(0).nullable(),
  /** The shares of the named gifts, of those whose giver's state is filed, by where the giver lives. */
  homeStateShareBp: BpSchema.nullable(),
  homeDistrictShareBp: BpSchema.nullable(),
  /** The share from the own state whose district cannot be told. */
  districtUnsureShareBp: BpSchema.nullable(),
}).meta({ id: 'CampaignTotals' });
export type CampaignTotals = z.infer<typeof CampaignTotalsSchema>;

/** One period of a person's window. */
export const MoneyPeriodSchema = z
  .object({
    cycle: PeriodSchema,
    soFar: z.boolean(),
    heading: RenderedLineSchema.nullable(),
    coverage: MoneyCoverageSchema,
    coverageLine: RenderedLineSchema.nullable(),
    // D-1110: the law or the declaration behind a `no_report` line; null for any other coverage.
    coverageUrl: HttpsUrlSchema.nullable(),
    role: z.enum(['officeholder', 'candidate', 'both']),
    through: DateSchema.nullable(),
    // The page the period's figures were reported on: the FEC's candidate page or the state's site.
    sourceUrl: HttpsUrlSchema.nullable(),
    raised: RenderedLineSchema.nullable(),
    noCommitteeMoney: RenderedLineSchema.nullable(),
    typeBreakdown: RenderedLineSchema.nullable(),
    typeBreakdownRows: LinesSchema,
    registrantTotal: RenderedLineSchema.nullable(),
    individualsTotal: RenderedLineSchema.nullable(),
    // D-1117: null when not known, or when fewer than five people gave.
    gifts: MoneyGiftsSchema.nullable(),
    smallDonors: MoneySmallDonorsSchema.nullable(),
    // L-29: one total per kind and side with a listed row, none added to another.
    outside: z.array(MoneyOutsideTotalSchema),
    // Whether a side with no total in `outside` was looked at: the spending file was read, and no
    // row is under review or withheld. Alone it proves "none" for a federal period only: a state's
    // or a place's file leaves out a spender it does not identify, so there a side with no total is
    // not known, whatever this says (INV-81).
    outsideChecked: z.boolean(),
    // L-35, D-721: one `money.platform_total` per platform; `[]` for a state or uncovered period.
    platformTotals: LinesSchema,
    // D-946: where the money comes from in this period; null when neither giver row exists.
    sources: MoneySourcesSchema.nullable(),
    // D-948: `sources`' individuals as sent lines; null when no individuals' breakdown is sent.
    sourceLines: MoneySourceLinesSchema.nullable(),
    // The next six are always sent; only the answer of an older API has no such key.
    // `sources`' committees as sent lines; null when no committees' breakdown is sent.
    committeeSourceLines: MoneySourceLinesSchema.nullable().optional(),
    // Why `sourceLines` is null: too few people gave, or nobody counted them; else null.
    sourcesWithheld: RenderedLineSchema.nullable().optional(),
    ownMoney: OwnMoneySchema.nullable().optional(),
    // What was spent, held and owed, and the home shares; null with none of them known.
    totals: CampaignTotalsSchema.nullable().optional(),
    // True where the person has several campaigns, or accounts, in the period, and nothing says which
    // of them the totals hold (D-1169).
    severalCampaigns: z.boolean().nullable().optional(),
    // The sentence `stateSummary` is for the default period, for each covered period of a state.
    summary: RenderedLineSchema.nullable().optional(),
    groups: z.array(MoneyGroupSchema),
    // D-942 O-O: what the person's own campaign filers spent in the period; null with no line.
    ownSpending: OwnSpendingSchema.nullable(),
    // D-948: the organisations the campaign paid, by purpose; null with no payee and no total.
    spending: MoneySpendingSchema.nullable(),
    // D-944: a state period's totals check; null for a federal period and for a state period whose
    // person cycle carries none.
    totalsCheck: TotalsCheckSchema.nullable(),
    ieNone: RenderedLineSchema.nullable(),
    noneItemUrls: z.object({
      ie: z.string().nullable(),
      committeeMoney: z.string().nullable(),
    }),
    noneReportTargets: z.object({
      ie: ReportTargetSchema.nullable(),
      committeeMoney: ReportTargetSchema.nullable(),
    }),
  })
  .meta({ id: 'MoneyPeriod' });
export type MoneyPeriod = z.infer<typeof MoneyPeriodSchema>;

const LobbyingYearSchema = z.number().int().min(2000).max(2100);

/** One of an official's state lobbying records in a state scope (D-942; INV-77: no vote). */
export const StateLobbyingLineSchema = z
  .strictObject({
    key: z.string(),
    /** The state the report was filed with. Only the answer of an older API has no such key. */
    state: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    kind: z.enum(['official_employment', 'official_benefit']),
    year: LobbyingYearSchema,
    employerName: z.string(),
    roleText: z.string().nullable(),
    benefitKind: z.enum(['employment', 'entertainment', 'gift', 'travel', 'other']),
    amountCents: CentsSchema.nullable(),
    amountText: z.string().nullable(),
    sourceUrl: z.string(),
    checkedAt: InstantSchema,
    // `money.lobby_*`: the employer's report about the official; no lobbyist is a value.
    line: RenderedLineSchema,
  })
  .meta({ id: 'StateLobbyingLine' });
export type StateLobbyingLine = z.infer<typeof StateLobbyingLineSchema>;

/** One employer year linked by review to a committee's entity (`CommitteeDetail.stateLobbying`). */
export const CommitteeStateLobbyingSchema = z.strictObject({
  scope: z.string().regex(/^[A-Z]{2}$/),
  year: LobbyingYearSchema,
  employerName: z.string(),
  compensationCents: CentsSchema.nullable(),
  expensesCents: CentsSchema.nullable(),
  crossCheck: z.enum(['agrees', 'conflict', 'single_source']),
  crossCheckCents: CentsSchema.nullable(),
  sourceUrl: z.string(),
  checkedAt: InstantSchema,
});
export type CommitteeStateLobbying = z.infer<typeof CommitteeStateLobbyingSchema>;

/**
 * One money scope of a person as the scope control names it: its level, its name (a state's name;
 * null where no stored name exists) and the filing system's publisher (null when no credit names it).
 */
export const MoneyScopeViewSchema = z
  .object({
    scope: MoneyScopeSchema,
    level: z.enum(['federal', 'state', 'local']),
    name: z.string().nullable(),
    system: z.string().nullable(),
  })
  .meta({ id: 'MoneyScopeView' });
export type MoneyScopeView = z.infer<typeof MoneyScopeViewSchema>;

/**
 * One period of a person's money in one scope, in short (D-1117). Nothing is summed over periods,
 * and a figure that is not known is null.
 */
export const MoneyHistoryEntrySchema = z
  .object({
    scope: MoneyScopeSchema,
    level: z.enum(['federal', 'state', 'local']),
    /** The scope's stored name; null where none is stored. */
    scopeName: z.string().nullable(),
    cycle: PeriodSchema,
    /** The days of the money raised. A scope kept by election year stores each campaign's own first and last contribution, so they never date `outside`. */
    from: DateSchema.nullable(),
    to: DateSchema.nullable(),
    through: DateSchema.nullable(),
    role: z.enum(['officeholder', 'candidate', 'both']),
    /** The office the period serves; null when not known. */
    office: z.object({ id: z.uuid(), title: z.string(), slug: z.string() }).nullable(),
    coverage: MoneyCoverageSchema,
    coverageLine: RenderedLineSchema.nullable(),
    coverageUrl: HttpsUrlSchema.nullable(),
    raisedCents: CentsSchema.nullable(),
    /** `money.total_not_known` for a covered period with no total; null for any other. */
    raisedNotKnown: RenderedLineSchema.nullable(),
    /** The campaign's own summary states another total than its itemised reports. */
    totalsConflict: z.boolean(),
    /** The person has several campaigns in the period, and the total may not hold them all. */
    severalCampaigns: z.boolean(),
    smallDonors: MoneySmallDonorsSchema.omit({ line: true }).nullable(),
    /** The gifts and their average, with the line that says which gifts they cover. */
    gifts: z
      .object({
        giftCount: ShownCountSchema,
        averageCents: CentsSchema,
        covered: RenderedLineSchema,
      })
      .nullable(),
    outside: z.array(MoneyOutsideTotalSchema.omit({ line: true })),
    /**
     * Whether a side with no total in `outside` was looked at, as `MoneyPeriod.outsideChecked`: it
     * does not prove "none" for a state or a local period.
     */
    outsideChecked: z.boolean(),
    /** For a covered period with no total in `outside`: none reported, or not known. */
    outsideNone: RenderedLineSchema.nullable(),
    sourceUrl: HttpsUrlSchema.nullable(),
  })
  .meta({ id: 'MoneyHistoryEntry' });
export type MoneyHistoryEntry = z.infer<typeof MoneyHistoryEntrySchema>;

/** The Funding section of one person (E-FND-01). */
export const PersonMoneySchema = z
  .object({
    personId: z.uuid(),
    name: z.string(),
    scope: MoneyScopeSchema,
    scopes: z.array(MoneyScopeSchema).min(1),
    // `scopes` in the same order, each with its level, name and filing system.
    scopeViews: z.array(MoneyScopeViewSchema).min(1),
    coverage: MoneyCoverageSchema,
    coverageLine: RenderedLineSchema.nullable(),
    coverageUrl: HttpsUrlSchema.nullable(),
    seat: z
      .object({
        senateClass: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        upInCycle: z.boolean(),
        nextElectionYear: z.number().int(),
        line: RenderedLineSchema,
      })
      .nullable(),
    defaultCycle: PeriodSchema.nullable(),
    periods: z.array(MoneyPeriodSchema),
    // Every stored period of every scope in `scopes`, newest first, whatever the request names.
    history: z.array(MoneyHistoryEntrySchema),
    notShown: RenderedLineSchema.nullable(),
    stateSummary: RenderedLineSchema.nullable(),
    /** The holder's cash; null when not known. Only the answer of an older API has no such key. */
    cash: CampaignCashSchema.nullable().optional(),
    asFiled: z.boolean(),
    stateSiteUrl: z.url().startsWith('https://').nullable(),
    lobbying: z.array(StateLobbyingLineSchema),
    footer: RenderedLineSchema,
    itemUrl: z.string(),
  })
  .meta({ id: 'PersonMoney' });
export type PersonMoney = z.infer<typeof PersonMoneySchema>;

const CommitteeTopicSchema = z.object({
  issueId: z.string(),
  topicName: z.string(),
  basis: TopicBasisSchema,
  line: RenderedLineSchema,
  underReview: z.boolean(),
  itemUrl: z.string(),
  reportTarget: ReportTargetSchema,
});

/** A committee's page (E-FND-03). No field lists recipients or ranks people. */
export const CommitteeDetailSchema = z
  .object({
    key: z.string(),
    fecId: z.string(),
    name: z.string(),
    nameAsFiled: z.string(),
    fecKind: z.object({
      committeeType: z.string().nullable(),
      designation: z.string().nullable(),
      organisationType: z.string().nullable(),
      isLobbyistRegistrant: z.boolean().nullable(),
      isMulticandidate: z.boolean().nullable(),
    }),
    connectedOrganisation: z
      .object({ name: z.string(), source: z.enum(['bulk_cm', 'form1', 'api']) })
      .nullable(),
    reportTarget: ReportTargetSchema,
    topics: z.array(CommitteeTopicSchema),
    facts: z.array(
      z.object({
        line: RenderedLineSchema,
        reportTarget: ReportTargetSchema.nullable(),
        itemUrl: z.string().nullable(),
      }),
    ),
    reported: z.array(
      z.object({
        cycle: PeriodSchema,
        line23Cents: CentsSchema.nullable(),
        line23Through: DateSchema.nullable(),
        ieCents: CentsSchema.nullable(),
        ieThrough: DateSchema.nullable(),
      }),
    ),
    shownTotals: z.array(
      z.object({
        cycle: PeriodSchema,
        channel: MoneyChannelSchema,
        amountCents: CentsSchema,
        rows: CountSchema,
      }),
    ),
    reach: z.array(
      z.object({
        cycle: PeriodSchema,
        channel: MoneyChannelSchema,
        house: CountSchema,
        senate: CountSchema,
      }),
    ),
    transfers: z.array(
      z.object({
        cycle: PeriodSchema,
        to: z.object({
          key: z.string(),
          fecId: z.string().nullable(),
          name: z.string(),
          hasPage: z.boolean(),
        }),
        amountCents: CentsSchema,
      }),
    ),
    filers: z.array(
      z.object({
        cycle: PeriodSchema,
        line23Status: FilerStatusSchema,
        spendStatus: FilerStatusSchema.nullable(),
        filerAsOf: RenderedLineSchema.nullable(),
        notShown: z.boolean(),
      }),
    ),
    registrant: z
      .object({ name: z.string().min(1), issueCodes: z.array(z.string()).nullable() })
      .nullable(),
    // D-946: the committee's own receipts by the givers' category per cycle, newest first.
    sources: z.array(z.strictObject({ cycle: PeriodSchema, ...MoneySourcesSchema.shape })),
    /**
     * The same as sentences, one entry per cycle that has one, newest first; `withheld` says why the
     * named gifts are not grouped. Always sent; only the answer of an older API has no such key.
     */
    sourceLines: z
      .array(
        z.strictObject({
          cycle: PeriodSchema,
          individuals: MoneySourceLinesSchema.nullable(),
          committees: MoneySourceLinesSchema.nullable(),
          withheld: RenderedLineSchema.nullable(),
        }),
      )
      .optional(),
    /**
     * The person whose own campaign committee this is, where `sources` leaves periods out for it:
     * their page gives the campaign's money together. Null for any other committee.
     */
    campaignOf: z.strictObject({ name: z.string(), slug: z.string() }).nullable(),
    stateLobbying: z.array(CommitteeStateLobbyingSchema),
    links: z.array(ReceiptLinkSchema),
    changes: z.array(CorrectionItemSchema),
    itemUrl: z.string(),
  })
  .meta({ id: 'CommitteeDetail' });
export type CommitteeDetail = z.infer<typeof CommitteeDetailSchema>;

/**
 * A place on the method page (E-FND-04): the federal level, each of the 50 states and DC, and each
 * local scope that is loaded. `loaded` has its periods and dates; a place that is
 * `not_known` or, by a decision, `not_shown` has none of them, and the site to look at instead.
 */
export const MoneyPlaceSchema = z
  .object({
    ...MoneyScopeViewSchema.shape,
    status: z.enum(['loaded', 'not_known', 'not_shown']),
    /** The periods with a report or a spending file loaded, newest first. */
    cycles: z.array(PeriodSchema),
    /** The last day the loaded reports cover; null when none says. */
    through: DateSchema.nullable(),
    checkedAt: InstantSchema.nullable(),
    /** Whether anyone is linked to the place's money; null where it is not known. */
    linked: z.boolean().nullable(),
    /** The official page the place's campaign money is published on. */
    siteUrl: HttpsUrlSchema.nullable(),
  })
  .meta({ id: 'MoneyPlace' });
export type MoneyPlace = z.infer<typeof MoneyPlaceSchema>;

/** The method page's money part (E-FND-04): rule M, thresholds, places, platforms and filer statuses. */
export const MoneyMethodSchema = z
  .object({
    ruleM: z.object({
      directCents: CentsSchema,
      independentCents: CentsSchema,
      earmarkedCents: CentsSchema,
      cycles: z.array(PeriodSchema),
    }),
    thresholds: z.object({
      rowFloorCents: CentsSchema,
      smallGroup: CountSchema,
      medianMinCampaigns: CountSchema,
      shortListDirectMinCents: CentsSchema,
      shortListDirectMax: CountSchema,
      shortListSpendingMinCents: CentsSchema,
      typeBreakdownMinBp: CountSchema,
    }),
    /**
     * Federal first, then the states by name, then the local scopes. Always sent; only the answer of
     * an older API has no such key.
     */
    places: z.array(MoneyPlaceSchema).optional(),
    platforms: z.array(z.object({ key: z.string(), name: z.string(), basis: z.string() })),
    filersByStatus: z.array(
      z.object({
        cycle: PeriodSchema,
        line: z.enum(['line23', 'spending']),
        status: FilerStatusSchema,
        count: CountSchema,
      }),
    ),
    notShown: z.array(
      z.object({
        cycle: PeriodSchema,
        committee: z.object({ key: z.string(), name: z.string() }),
        // Null when the committee's line 23 summary is 0 or null, which gives no ratio.
        differenceBp: z.number().int().nullable(),
        line: RenderedLineSchema,
      }),
    ),
    topics: z
      .array(
        z.object({
          issueId: z.string(),
          topicName: z.string(),
          subject: z.string(),
          scanTerms: z.array(z.string()),
          exclusions: z.array(z.string()),
          queued: CountSchema,
          listed: CountSchema,
          rejected: CountSchema,
          equalTreatment: z.object({
            committeesListed: CountSchema,
            peopleNamedByParty: z.array(z.object({ party: z.string(), count: CountSchema })),
          }),
        }),
      )
      .nullable(),
    loaded: z.object({ version: z.string(), loadedAt: InstantSchema }).nullable(),
    // D-946: the published donor scheme in sort order and each scope's split; null before a bundle carries it.
    donorCategories: z
      .object({
        schemeVersion: z.string(),
        categories: z.array(
          z.object({
            code: z.string(),
            kind: DonorCategoryKindSchema,
            name: z.string(),
            basisCode: z.string(),
            basisUrl: z.string(),
          }),
        ),
        split: z.array(
          z.object({
            scope: MoneyScopeSchema,
            cycle: PeriodSchema,
            givers: z.enum(['individuals', 'committees']),
            ruleBp: CountSchema,
            modelBp: CountSchema,
            reviewBp: CountSchema,
            filedCodeBp: CountSchema,
            notClassifiedBp: CountSchema,
          }),
        ),
      })
      .nullable(),
  })
  .meta({ id: 'MoneyMethod' });
export type MoneyMethod = z.infer<typeof MoneyMethodSchema>;

/** One topic's list of committees (E-FND-05): the listed committees in FEC id order with their basis. */
export const TopicMoneyListSchema = z
  .object({
    issueId: z.string(),
    topicName: z.string(),
    subject: z.string(),
    scanTerms: z.array(z.string()),
    exclusions: z.array(z.string()),
    counts: z.object({ queued: CountSchema, listed: CountSchema, rejected: CountSchema }),
    live: z.boolean(),
    items: z.array(
      z.object({
        key: z.string(),
        fecId: z.string(),
        name: z.string(),
        basis: TopicBasisSchema,
        line: RenderedLineSchema,
        reviewedOn: DateSchema,
        underReview: z.boolean(),
        itemUrl: z.string(),
        reportTarget: ReportTargetSchema,
      }),
    ),
    nextCursor: z.string().max(512).nullable(),
  })
  .meta({ id: 'TopicMoneyList' });
export type TopicMoneyList = z.infer<typeof TopicMoneyListSchema>;

// Request schemas. In a query string a list is one comma-separated parameter; unknown parameters
// are dropped.

const CHANNELS_MAX = 12;
const COMMITTEES_MAX = 20;
const ROWS_LIMIT_MAX = 50;
const ROWS_LIMIT_DEFAULT = 25;

const RequestCycleSchema = z.coerce.number().int().min(2000).max(2100);

const STATE_SCOPE = /^[A-Z]{2}(-[A-Z0-9]{2,8})?$/; // a state or local scope

/** A federal cycle is even; a state or local scope's period year may be odd. */
function cycleFitsScope(query: {
  cycle?: number | undefined;
  scope?: string | undefined;
}): boolean {
  return (
    query.cycle === undefined ||
    query.cycle % 2 === 0 ||
    (query.scope !== undefined && STATE_SCOPE.test(query.scope))
  );
}

const ODD_CYCLE = {
  path: ['cycle'],
  params: { code: 'invalid_value' },
  message: 'odd cycle',
};

/** A comma list of 1 to `max` values, each matching `one`. */
function commaList(one: string, max: number) {
  return z.string().regex(new RegExp(`^${one}(,${one}){0,${String(max - 1)}}$`));
}

function isDistinctList(list: string): boolean {
  const values = list.split(',');
  return new Set(values).size === values.length;
}

export const PersonMoneyParamsSchema = z.object({ id: z.uuid() });
export type PersonMoneyParams = z.infer<typeof PersonMoneyParamsSchema>;

/** The query of `GET /v1/people/:id/money` (E-FND-01). */
export const PersonMoneyQuerySchema = z
  .object({
    cycle: RequestCycleSchema.optional(),
    scope: MoneyScopeSchema.optional(),
  })
  .refine(cycleFitsScope, ODD_CYCLE);
export type PersonMoneyQuery = z.infer<typeof PersonMoneyQuerySchema>;

/** The query of `GET /v1/people/:id/money/rows` (E-FND-02). */
export const PersonMoneyRowsQuerySchema = z
  .object({
    cycle: RequestCycleSchema,
    channel: commaList(`(${MoneyChannelSchema.options.join('|')})`, CHANNELS_MAX).refine(
      isDistinctList,
      { params: { code: 'invalid_value' }, message: 'a channel is repeated' },
    ),
    recipientKind: RecipientKindSchema,
    committee: commaList('fec:C\\d{8}', COMMITTEES_MAX).optional(),
    scope: MoneyScopeSchema.optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(ROWS_LIMIT_MAX).default(ROWS_LIMIT_DEFAULT),
  })
  .refine(cycleFitsScope, ODD_CYCLE);
export type PersonMoneyRowsQuery = z.infer<typeof PersonMoneyRowsQuerySchema>;

export const CommitteeParamsSchema = z.object({ fecId: z.string().regex(/^C\d{8}$/) });
export type CommitteeParams = z.infer<typeof CommitteeParamsSchema>;

const TOPIC_LIMIT_MAX = 50;
const TOPIC_LIMIT_DEFAULT = 50;

/** The path of `GET /v1/money/topics/:issueId` (E-FND-05). */
export const TopicMoneyListParamsSchema = z.object({ issueId: z.enum(ISSUE_IDS) });
export type TopicMoneyListParams = z.infer<typeof TopicMoneyListParamsSchema>;

/** The query of `GET /v1/money/topics/:issueId` (E-FND-05). */
export const TopicMoneyListQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(TOPIC_LIMIT_MAX).default(TOPIC_LIMIT_DEFAULT),
});
export type TopicMoneyListQuery = z.infer<typeof TopicMoneyListQuerySchema>;
