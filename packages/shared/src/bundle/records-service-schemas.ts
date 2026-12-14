import { z } from 'zod';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema, SourceKeySchema, text } from './common.ts';
import { BodyKeySchema, PersonKeySchema, RecordScopeSchema } from './kinds-common.ts';

// The row schemas of a member's committee seats and attendance (B-legislative_committees,
// B-committee_seats, B-member_attendance). Each refines, after its fields, every check constraint
// of its table that reads only the row; the issue message is the constraint's name. A key is
// compared here by plain string composition; the loader checks it with the key builders.

type Ctx = z.RefinementCtx;
function check(ctx: Ctx, ok: boolean, name: string): void {
  if (!ok) {
    ctx.addIssue({ code: 'custom', message: name });
  }
}

const COMMITTEE_SOURCE_KEY =
  /^(congress-committee:[A-Z]{4}([0-9]{2})?|openstates:ocd-organization\/[0-9a-f-]{36})$/; // legislative_committees_source_key_check
const PERIOD_KEY = /^(c[0-9]{1,3}|s[A-Za-z0-9._-]{1,60}|term)$/; // member_attendance_key_check
const SMALLINT_MAX = 32767;
const INT_MAX = 2147483647;

export const COMMITTEE_CHAMBERS = [
  'house',
  'senate',
  'joint',
  'lower',
  'upper',
  'legislature',
] as const;
export const COMMITTEE_CLASSIFICATIONS = ['committee', 'subcommittee'] as const;
export const COMMITTEE_ROLES = [
  'chair',
  'vice_chair',
  'ranking_member',
  'member',
  'ex_officio',
  'other',
] as const;
export const COMMITTEE_SIDES = ['majority', 'minority'] as const;
export const ATTENDANCE_PERIOD_KINDS = ['congress', 'session', 'term'] as const;

/** A source id of data/sources.yaml that lists a committee seat. */
export const SeatSourceIdSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const count = z.int().min(0).max(INT_MAX);

/** B-legislative_committees (T-legislative_committees): a committee or subcommittee as its source writes it. */
export const BLegislativeCommitteeSchema = z
  .strictObject({
    source_key: SourceKeySchema, // L-record-keys committee key
    scope: RecordScopeSchema,
    chamber: z.enum(COMMITTEE_CHAMBERS),
    parent_key: SourceKeySchema.nullable(),
    classification: z.enum(COMMITTEE_CLASSIFICATIONS),
    name: text(300),
    url: SafeUrlSchema.nullable(),
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .superRefine((c, ctx) => {
    check(ctx, COMMITTEE_SOURCE_KEY.test(c.source_key), 'legislative_committees_source_key_check');
    check(
      ctx,
      (c.classification === 'subcommittee') === (c.parent_key !== null),
      'legislative_committees_parent_check',
    );
  });

/** B-committee_seats (T-committee_seats): one member's seat on one committee. */
export const BCommitteeSeatSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <committee key>|<person key>
    committee_key: SourceKeySchema,
    person_key: PersonKeySchema,
    role: z.enum(COMMITTEE_ROLES),
    role_as_written: text(120).nullable(),
    side: z.enum(COMMITTEE_SIDES).nullable(),
    rank: z.int().min(1).max(SMALLINT_MAX).nullable(), // committee_seats_rank_check
    sources: z.array(SeatSourceIdSchema).min(1), // committee_seats_sources_check
    conflict: z.boolean(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((s, ctx) => {
    check(
      ctx,
      s.source_key === `${s.committee_key}|${s.person_key}`,
      'source_key must be the committee seat key',
    );
    check(ctx, COMMITTEE_SOURCE_KEY.test(s.committee_key), 'committee_key must be a committee key');
  });

/** B-member_attendance (T-member_attendance): a member's roll calls held, recorded and missed in one period. */
export const BMemberAttendanceSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <body key>|<person key>|<period key>
    body_key: BodyKeySchema,
    person_key: PersonKeySchema,
    period_key: z.string().max(61),
    period_kind: z.enum(ATTENDANCE_PERIOD_KINDS),
    period_from: IsoDateSchema,
    period_to: IsoDateSchema,
    roll_calls_held: count,
    recorded: count,
    present: count,
    missed: count,
    excused: count.nullable(), // null: the source does not record it
    complete: z.boolean(),
    source_url: SafeUrlSchema,
    as_of: IsoDateSchema,
  })
  .superRefine((a, ctx) => {
    check(
      ctx,
      a.source_key === `${a.body_key}|${a.person_key}|${a.period_key}`,
      'source_key must be the attendance key',
    );
    check(
      ctx,
      PERIOD_KEY.test(a.period_key) &&
        (a.period_kind === 'congress') === a.period_key.startsWith('c') &&
        (a.period_kind === 'term') === (a.period_key === 'term'),
      'member_attendance_key_check',
    );
    check(ctx, a.period_from <= a.period_to, 'member_attendance_dates_check');
    check(
      ctx,
      a.roll_calls_held >= 1 &&
        a.recorded <= a.roll_calls_held &&
        a.present + a.missed + (a.excused ?? 0) === a.recorded,
      'member_attendance_counts_check',
    );
    check(
      ctx,
      a.complete === a.recorded * 20 >= a.roll_calls_held * 19,
      'member_attendance_complete_check',
    );
  });

export type BLegislativeCommittee = z.infer<typeof BLegislativeCommitteeSchema>;
export type BCommitteeSeat = z.infer<typeof BCommitteeSeatSchema>;
export type BMemberAttendance = z.infer<typeof BMemberAttendanceSchema>;
