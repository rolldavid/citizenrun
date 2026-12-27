import { z } from 'zod';
import { ConfidenceSchema, IsoDateSchema, LevelSchema } from '../bundle/common.ts';
import { PartyLabelSchema } from '../party/label.ts';
import { LIMITS } from '../policy/limits.ts';
import { OfficeSummarySchema, ResultViewSchema } from './civic.ts';
import { InstantSchema, MediaSchema } from './common.ts';
import { MemberVoteOptionSchema } from './record-line.ts';
import { optionalText } from './text-input.ts';

// A thing of the app shared to one's followers (D-1160): a reference the server checks and draws
// live. The wire carries a kind, a statement as a template id with its values, and the facts a card
// needs. No sentence travels, and no client sends a number.

/** The kinds that can be shared. An open seat is an `office` whose filing deadline lies ahead. */
export const SHARE_TYPES = ['office', 'person', 'vote', 'money', 'result'] as const;
export const ShareTypeSchema = z.enum(SHARE_TYPES).meta({ id: 'ShareType' });
export type ShareType = z.infer<typeof ShareTypeSchema>;

/**
 * `ok`: as shared. `changed`: a vote or a result that was corrected since; the card shows the new
 * value. `under_review`: the fact is held, and no part of it is sent. `gone`: no longer in the public
 * record we hold; only its author still sees the share.
 */
export const SHARE_STATES = ['ok', 'changed', 'under_review', 'gone'] as const;
export const ShareStateSchema = z.enum(SHARE_STATES).meta({ id: 'ShareState' });
export type ShareState = z.infer<typeof ShareStateSchema>;

export const SHARE_KEY_MAX = 300; // as a report's target key

/**
 * What a share names: an office's, a person's or a result's id; a vote's `member_vote` target key; a
 * period's `<person id>|<scope>|<cycle>` (moneyShareKey).
 */
export const ShareKeySchema = z
  .string()
  .min(1)
  .max(SHARE_KEY_MAX)
  .refine((key) => !key.includes('\u0000'), {
    params: { code: 'invalid_format' },
    message: 'The key holds a character no key has.',
  });

/** The key of a period's money, for a share of `money`. */
export function moneyShareKey(period: { personId: string; scope: string; cycle: number }): string {
  return `${period.personId}|${period.scope}|${String(period.cycle)}`;
}

const MONEY_KEY =
  /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\|(federal|[A-Z]{2}(?:-[A-Z0-9]{2,8})?)\|(\d{4})$/;

/** The parts of a `money` key; null for anything moneyShareKey does not make. */
export function parseMoneyShareKey(
  key: string,
): { personId: string; scope: string; cycle: number } | null {
  const [, personId, scope, cycle] = MONEY_KEY.exec(key) ?? [];
  return personId === undefined || scope === undefined || cycle === undefined
    ? null
    : { personId, scope, cycle: Number(cycle) };
}

const Count = z.number().int().min(0);
const Cents = z.number().int().min(0);

const statement = <T extends string, V extends z.ZodRawShape>(template: T, values: V) =>
  z.object({ template: z.literal(template), values: z.object(values) });

const MoneyLevelSchema = z.enum(['federal', 'state', 'local']);

const PLACE = { office: z.string(), place: z.string(), state: z.string() };
const ON_PERSON = { name: z.string(), office: z.string(), place: z.string() };
const VOTE = { name: z.string(), option: MemberVoteOptionSchema, identifier: z.string() };
const RESULT = {
  office: z.string(),
  place: z.string(),
  electionDate: IsoDateSchema,
  /** False reads "unofficial". */
  certified: z.boolean(),
};

/**
 * The large sentence of a card, as a template id and its values. A date travels as `YYYY-MM-DD`,
 * money in cents and a vote as its code; `count` is the plural variable.
 */
export const ShareStatementSchema = z
  .discriminatedUnion('template', [
    statement('share.office', PLACE),
    /** Filing is open or opens later: the deadline lies ahead. */
    statement('share.office_filing', {
      ...PLACE,
      closesOn: IsoDateSchema,
      /** `low`: the day is an estimate and reads "about" (isAbout). Null where no confidence is stored. */
      confidence: ConfidenceSchema.nullable(),
    }),
    /** The office's government has ended. */
    statement('share.office_ended', { ...PLACE, endedOn: IsoDateSchema }),
    /** The office is not in the current edition of the data. */
    statement('share.office_retired', PLACE),
    statement('share.person_holds', { ...ON_PERSON, since: IsoDateSchema.nullable() }),
    /** The term ended and nobody is confirmed for the seat since. */
    statement('share.person_term_ended', { ...ON_PERSON, endedOn: IsoDateSchema }),
    statement('share.person_candidate', { ...ON_PERSON, electionDate: IsoDateSchema.nullable() }),
    statement('share.person_held', ON_PERSON),
    /** No office is known for the person. */
    statement('share.person', { name: z.string() }),
    /** "Voted yes on SB 12": the vote decided the measure, or the record does not say what it was on. */
    statement('share.vote', VOTE),
    /** The vote is known to have been on a motion or an amendment, so a yes is no yes on the measure. */
    statement('share.vote_motion', VOTE),
    statement('share.money', {
      name: z.string(),
      raisedCents: Cents,
      cycle: z.number().int(),
      /** With `cycle`, the period: two years of a federal campaign, else the election year. */
      level: MoneyLevelSchema,
      through: IsoDateSchema,
    }),
    /** One winner by `count` votes. */
    statement('share.result_won', { ...RESULT, winner: z.string().nullable(), count: Count }),
    /** Decided by `count` votes, with several seats or their number not known: no single winner. */
    statement('share.result_decided', { ...RESULT, count: Count }),
    statement('share.result_unopposed', { ...RESULT, winner: z.string().nullable() }),
    /** A yes or no vote on keeping the holder. */
    statement('share.result_retention', {
      ...RESULT,
      retained: z.boolean().nullable(),
      yesPct: z.number().nullable(),
    }),
    /** The result is in and its margin is not known. */
    statement('share.result_in', RESULT),
  ])
  .meta({ id: 'ShareStatement' });
export type ShareStatement = z.infer<typeof ShareStatementSchema>;
export type ShareTemplateId = ShareStatement['template'];

/** The office a person is shown with; `officeTypeId` names its drawing. */
export const ShareOfficeRefSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    officeTypeId: z.string(),
    level: LevelSchema,
    place: z.string(),
    state: z.string(),
  })
  .meta({ id: 'ShareOfficeRef' });
export type ShareOfficeRef = z.infer<typeof ShareOfficeRefSchema>;

/** The person a card is about, for the small round picture and the line beside it. */
export const SharePersonSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    /** Never a photo under a share-alike licence (D-1111). */
    avatar: MediaSchema.nullable(),
    /** The credit of `avatar`; null with it. */
    avatarCredit: z.string().nullable(),
    /** The party as a word; never a color. */
    party: PartyLabelSchema,
    /**
     * `holds`: in the seat now. `term_ended`: the term ended on `until` and nobody is confirmed since.
     * `candidate`: on file for `electionDate`. `held`: an earlier office, until `until` where the day
     * is known. `none`: no office is known. `office` is never written without it: a candidate and a
     * former holder do not hold the office.
     */
    standing: z.enum(['holds', 'term_ended', 'candidate', 'held', 'none']),
    /** Null exactly with `none`. */
    office: ShareOfficeRefSchema.nullable(),
    since: IsoDateSchema.nullable(),
    until: IsoDateSchema.nullable(),
    electionDate: IsoDateSchema.nullable(),
  })
  .meta({ id: 'SharePerson' });
export type SharePerson = z.infer<typeof SharePersonSchema>;

const ShareVoteSchema = z.object({
  /** Always a vote the record names; one worked out from a result is never sent. */
  option: MemberVoteOptionSchema,
  date: IsoDateSchema,
  /** The body that voted, as its page names it; null when it is not known. */
  body: z.string().nullable(),
  measure: z.object({
    slug: z.string(),
    /** The number as the source writes it. */
    identifier: z.string().nullable(),
    /** The short name as the source writes it; null where the source gives none. */
    title: z.string().nullable(),
  }),
  /** The topic the vote is listed under among all votes of the person (E-REC-16); null where it has none. */
  issueId: z.string().nullable(),
  /** The motion as the record prints it. */
  motion: z.string(),
  /**
   * What the card must say where a yes is not plain. `stopped_measure`: a yes stopped the measure
   * (the words of `record.yes_stopped_measure`). `procedure`: a vote on procedure
   * (`record.procedural_vote`). Null otherwise.
   */
  yesMeant: z.enum(['stopped_measure', 'procedure']).nullable(),
  /** The result as the record prints it. */
  result: z.string().nullable(),
});

const ShareMoneySchema = z.object({
  scope: z.string(),
  level: MoneyLevelSchema,
  /** The place of a local campaign; null for a federal or a state one, which `scope` names. */
  scopeName: z.string().nullable(),
  /** The office the money was raised for, which may not be the one the person holds; null when no filing says it. */
  campaign: z
    .object({ office: z.string(), place: z.string().nullable(), state: z.string() })
    .nullable(),
  /** The even year of a federal period; the election year of a state's or a place's. */
  cycle: z.number().int(),
  from: IsoDateSchema.nullable(),
  /** The last day the reports cover. A total never stands without it. */
  through: IsoDateSchema,
  raisedCents: Cents,
  /**
   * Of the money from individuals, the share from people who gave $200 or less, in basis points; null
   * when it is not known or would rest on fewer than five people.
   */
  smallDonorShareBp: z.number().int().min(0).max(10_000).nullable(),
});

/** Where the fact of the statement was read. */
export const ShareSourceSchema = z
  .object({
    url: z.url().startsWith('https://').nullable(),
    /** The host of `url` without `www.`; null with it. */
    domain: z.string().nullable(),
    checkedAt: InstantSchema.nullable(),
    /** `low`: an estimate, shown with "about" and never as certain. Null where no confidence is stored. */
    confidence: ConfidenceSchema.nullable(),
  })
  .meta({ id: 'ShareSource' });
export type ShareSource = z.infer<typeof ShareSourceSchema>;

const COMMON = {
  /** The key as it stands now: after two people are merged it names the one who stays. */
  key: ShareKeySchema,
  state: ShareStateSchema,
  /** The page in the app that holds the fact with its source; null when `gone`. */
  href: z.string().startsWith('/').nullable(),
  /** Whom or what the share is about, for a card with nothing else to say; null when `gone`. */
  subject: z.object({ name: z.string(), place: z.string().nullable() }).nullable(),
  /** Null, with `details` and `source`, while `under_review` and when `gone`. */
  statement: ShareStatementSchema.nullable(),
  /** Null also where a fact is known and its page's address is not. */
  source: ShareSourceSchema.nullable(),
};

/** What a share is about, read live for each request. */
export const SharedThingSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('office'),
      ...COMMON,
      details: z.object({ office: OfficeSummarySchema }).nullable(),
    }),
    z.object({
      type: z.literal('person'),
      ...COMMON,
      details: z.object({ person: SharePersonSchema }).nullable(),
    }),
    z.object({
      type: z.literal('vote'),
      ...COMMON,
      details: z.object({ person: SharePersonSchema, vote: ShareVoteSchema }).nullable(),
    }),
    z.object({
      type: z.literal('money'),
      ...COMMON,
      details: z.object({ person: SharePersonSchema, money: ShareMoneySchema }).nullable(),
    }),
    z.object({
      type: z.literal('result'),
      ...COMMON,
      details: z.object({ office: OfficeSummarySchema, result: ResultViewSchema }).nullable(),
    }),
  ])
  .superRefine((shared, ctx) => {
    const shown = shared.state === 'ok' || shared.state === 'changed';
    if ((shared.statement !== null) !== shown || (shared.details !== null) !== shown) {
      ctx.addIssue({
        code: 'custom',
        path: ['details'],
        message: 'A shown share carries its statement and details, and no other state does.',
      });
    }
    if (!shown && shared.source !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'A share that is not shown names no source.',
      });
    }
  })
  .meta({ id: 'SharedThing' });
export type SharedThing = z.infer<typeof SharedThingSchema>;

/** The body of `POST /v1/shares`. The client sends no number and no sentence of the card. */
export const CreateShareBodySchema = z
  .object({
    id: z.uuidv7(),
    type: ShareTypeSchema,
    key: ShareKeySchema,
    note: optionalText(LIMITS.repostNoteChars),
    /**
     * The `postId` of the `earlier` share the person was shown, which this one replaces. Without it
     * no earlier share is taken away.
     */
    replaces: z.uuid().nullable().optional(),
  })
  .meta({ id: 'CreateShareBody' });
export type CreateShareBody = z.infer<typeof CreateShareBodySchema>;

/** The query of `GET /v1/shares/preview`. */
export const SharePreviewQuerySchema = z
  .object({ type: ShareTypeSchema, key: ShareKeySchema })
  .meta({ id: 'SharePreviewQuery' });
export type SharePreviewQuery = z.infer<typeof SharePreviewQuerySchema>;

/** The answer of `GET /v1/shares/preview`: the card as followers will see it. */
export const SharePreviewSchema = z
  .object({
    /**
     * Null with `not_recorded`, and with `not_shareable` where the figure has no day. An office out of
     * use is sent with its card, which says so.
     */
    shared: SharedThingSchema.nullable(),
    /**
     * Why it cannot be shared now. `under_review`: the fact is being checked. `not_recorded`: the vote
     * is worked out from a result. `not_shareable`: an ended or a retired office, or a figure with no
     * day it runs through. Null when it can be.
     */
    refusal: z.enum(['under_review', 'not_recorded', 'not_shareable']).nullable(),
    /** The viewer's earlier share of the same thing; null for a visitor. */
    earlier: z
      .object({
        postId: z.uuid(),
        createdAt: InstantSchema,
        note: z.string().nullable(),
        /** False within 7 days: the sheet leads to it. True later: a new share replaces it. */
        replaceable: z.boolean(),
      })
      .nullable(),
    /** False while sharing is switched off: the sheet offers no button to share to followers. */
    open: z.boolean(),
  })
  .meta({ id: 'SharePreview' });
export type SharePreview = z.infer<typeof SharePreviewSchema>;
