import { z } from 'zod';
import { MoneyCoverageSchema } from './money-coverage.ts';
import { RenderedLineSchema } from './record-line.ts';

// What the office page and the race cards say of money (D-1117), alone in its module: importing it
// never brings the funding schemas along (D-974).

const Cents = z.number().int();
const Day = z.iso.date();
const Amount = Cents.min(0);
const ShareBp = z.number().int().min(0).max(10_000);
const HttpsUrl = z.url().startsWith('https://');

/** Outside spending of one kind and side in a period; never added to another or to money raised (L-29). */
export const MoneyOutsideTotalSchema = z
  .object({
    channel: z.enum([
      'ie_support',
      'ie_oppose',
      'comm_cost_support',
      'comm_cost_oppose',
      'ec',
      'state_ie',
    ]),
    /** For or against the person; null when the communication only names them. */
    position: z.enum(['support', 'oppose']).nullable(),
    cents: Cents,
    line: RenderedLineSchema,
  })
  .meta({ id: 'MoneyOutsideTotal' });
export type MoneyOutsideTotal = z.infer<typeof MoneyOutsideTotalSchema>;

/** The one period of a track record: the newest any of the person's campaigns has reported on. */
const TrackRecordPeriodSchema = z.object({
  scope: z.string(),
  level: z.enum(['federal', 'state', 'local']),
  /**
   * The place whose office a local campaign was for; null when not known, and for a federal or a
   * state campaign, which its scope names. An older answer sends none.
   */
  scopeName: z.string().nullable(),
  /** The even year of a federal period; the election year a state's or a place's period ends in. */
  cycle: z.number().int(),
  /** The days of the money raised, never of what others spent. */
  from: Day.nullable(),
  to: Day.nullable(),
  through: Day.nullable(),
  raisedCents: Cents,
  /** The share of the money from individuals that came from donors who gave $200 or less. */
  smallDonorShareBp: z.number().int().min(0).max(10_000).nullable(),
  /** Itemised gifts and their average; null together, and always with fewer than five donors. */
  giftCount: z.number().int().min(5).nullable(),
  averageGiftCents: Cents.nullable(),
});

/** The money half of a person's track record, the same shape for every person listed (INV-76). */
export const TrackRecordFundingSchema = z
  .object({
    status: z.enum(['known', 'not_known', 'off']),
    period: TrackRecordPeriodSchema.nullable(),
  })
  .refine((funding) => (funding.status === 'known') === (funding.period !== null), {
    path: ['period'],
    message: 'Known funding has a period, and no other status does.',
  })
  .meta({ id: 'TrackRecordFunding' });
export type TrackRecordFunding = z.infer<typeof TrackRecordFundingSchema>;

const RaceOutsideTotalSchema = z.object({ cents: Cents, line: RenderedLineSchema });

/**
 * Outside spending in a race (D-1117): everyone in the race, in the candidate list's order, whether
 * or not a page lists them, and the race's independent spending for and against. For and against are never added together; communications to
 * members and those that only name a candidate stay a candidate's own figures (L-29).
 */
export const RaceOutsideMoneySchema = z
  .object({
    status: z.enum(['known', 'not_known', 'off']),
    candidates: z.array(
      z.object({
        personId: z.uuid(),
        name: z.string(),
        /** Null when the person has no public page. */
        slug: z.string().nullable(),
        /** Null when the candidate has no period for the election. */
        cycle: z.number().int().nullable(),
        through: Day.nullable(),
        totals: z.array(MoneyOutsideTotalSchema),
        /** With no total: none reported, or not known; null with one. */
        none: RenderedLineSchema.nullable(),
      }),
    ),
    support: RaceOutsideTotalSchema.nullable(),
    oppose: RaceOutsideTotalSchema.nullable(),
    /** How many of the race's candidates the two totals count, when it is not all of them. */
    counted: RenderedLineSchema.nullable(),
    /**
     * The official page the race's spending can be checked on: the FEC's page of the election, or the
     * state's site; null when none is known. An older answer sends none.
     */
    sourceUrl: HttpsUrl.nullable(),
  })
  .meta({ id: 'RaceOutsideMoney' });
export type RaceOutsideMoney = z.infer<typeof RaceOutsideMoneySchema>;

/**
 * What one campaign's own summary says beside what it raised. Each is null when the source does not
 * give it, and 0 when the campaign reported a zero.
 */
export const CampaignFiguresSchema = z.object({
  /** What was spent, less money moved to the campaign's own other committees. */
  spentCents: Amount.nullable(),
  /** Cash and debts as they stood on `balancesAsOf`. */
  cashCents: Amount.nullable(),
  debtsCents: Amount.nullable(),
  balancesAsOf: Day.nullable(),
});

/** Everyone in a race side by side: each campaign's own money in the period of the election. */
export const RaceCampaignsSchema = z
  .object({
    status: z.enum(['known', 'not_known', 'off']),
    /** Everyone in the race, in the candidate list's order. */
    campaigns: z.array(
      CampaignFiguresSchema.extend({
        personId: z.uuid(),
        name: z.string(),
        /** Null when the person has no public page. */
        slug: z.string().nullable(),
        /** Null when the person has no period for the election. */
        cycle: z.number().int().nullable(),
        coverage: MoneyCoverageSchema,
        /** Why nothing is said of the campaign; null for a covered period. */
        coverageLine: RenderedLineSchema.nullable(),
        /** The last day the amounts cover. */
        through: Day.nullable(),
        raisedCents: Amount.nullable(),
        /** The share of what was raised that came from committees. */
        committeeShareBp: ShareBp.nullable(),
        /** The share of the money from individuals that came from donors who gave $200 or less. */
        smallDonorShareBp: ShareBp.nullable(),
        /** What the candidate gave and lent the campaign. */
        givenCents: Amount.nullable(),
        lentCents: Amount.nullable(),
        sourceUrl: HttpsUrl.nullable(),
      }),
    ),
    /** How many more people are in the race than `campaigns` holds. */
    unread: z.number().int().min(0),
  })
  .meta({ id: 'RaceCampaigns' });
export type RaceCampaigns = z.infer<typeof RaceCampaignsSchema>;

/**
 * What the campaigns of the winner and the runner-up raised and spent in the last races of a seat,
 * the newest first. The votes are the result's. No campaign is ranked over another.
 */
export const SeatCampaignsSchema = z
  .object({
    races: z.array(
      z.object({
        electionDate: Day,
        cycle: z.number().int(),
        /** The winner's lead as a share of all votes; null when the result does not give it. */
        marginBp: ShareBp.nullable(),
        campaigns: z.array(
          z.object({
            finish: z.enum(['winner', 'runner_up']),
            /** Null for a campaign whose person is not known here. */
            name: z.string().nullable(),
            slug: z.string().nullable(),
            raisedCents: Amount.nullable(),
            spentCents: Amount.nullable(),
            votes: z.number().int().min(0).nullable(),
            /** What was spent for each vote received; null with either of the two not known. */
            spentPerVoteCents: Amount.nullable(),
            through: Day.nullable(),
            sourceUrl: HttpsUrl.nullable(),
          }),
        ),
      }),
    ),
  })
  .meta({ id: 'SeatCampaigns' });
export type SeatCampaigns = z.infer<typeof SeatCampaignsSchema>;
