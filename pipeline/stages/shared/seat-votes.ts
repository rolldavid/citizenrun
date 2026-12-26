// Who won each seat of the legislature at past elections, by the number its district had then. A
// result of stage 7 belongs to an office of today, so the vote of a district that new maps ended is
// in none. A member's record names the old number, and the derive stage asks who won there.
import { ElectionKindSchema, IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import type { ElectionKind } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import type { MedslRow } from '../../sources/medsl.ts';
import { ContestTally, buildResult } from '../s07-results-aggregate.ts';
import { parseDistrictCode } from '../s07-results-map.ts';
import { loadStageRows } from './stage-io.ts';

/** The stage 7 file, by its `writeRows` name. */
export const SEAT_VOTES = 'seat_votes';

export const SeatVoteRowSchema = z.strictObject({
  office_type_id: z.enum(['state-senate', 'state-house']),
  /** The district's number on the day of the vote, with no zeros before it. */
  district: z.string().regex(/^\d{1,3}$/),
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  winners: z.array(z.string().min(1).max(200)).min(1).max(20),
  source_url: SafeUrlSchema,
});
export type SeatVoteRow = z.infer<typeof SeatVoteRowSchema>;

const CHAMBERS: ReadonlySet<string> = new Set(SeatVoteRowSchema.shape.office_type_id.options);
const FILLS_SEAT: ReadonlySet<ElectionKind> = new Set(['general', 'general_runoff', 'special']);

type Contest = { type: string; district: string; sourceUrl: string; tally: ContestTally };

/** Adds up the votes for legislative seats as a file is read. */
export class SeatVotes {
  private readonly contests = new Map<string, Contest>();

  add(
    row: MedslRow,
    officeTypeId: string | undefined,
    kind: ElectionKind,
    sourceUrl: string,
  ): void {
    if (officeTypeId === undefined || !CHAMBERS.has(officeTypeId) || !FILLS_SEAT.has(kind)) return;
    const code = parseDistrictCode(row.district);
    if (code === null) return;
    const district = String(code.number);
    const slug = `${officeTypeId}-${district}-${String(code.position ?? 0)}`;
    const key = `${slug}|${row.date}|${kind}|${row.office}`;
    const contest = this.contests.get(key) ?? {
      type: officeTypeId,
      district,
      sourceUrl,
      tally: new ContestTally(slug, row.date, kind, null),
    };
    this.contests.set(key, contest);
    contest.tally.add({
      candidate: row.candidate,
      votes: row.votes,
      writein: row.writein,
      magnitude: row.magnitude,
      party: null,
    });
  }

  /** The seats whose winners the votes name; a tie, or a list that is not one of names, gives none. */
  rows(checkedAt: string): SeatVoteRow[] {
    return [...this.contests.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([, { type, district, sourceUrl, tally }]) => {
        const built = buildResult(tally.input(), {
          turnoutClass: 'midterm_general',
          sourceUrl,
          checkedAt,
          electionKeys: new Set(),
        });
        if ('skip' in built) return [];
        const winners = (built.row.candidates ?? [])
          .filter(({ winner }) => winner)
          .map(({ name }) => name);
        const row = SeatVoteRowSchema.safeParse({
          office_type_id: type,
          district,
          election_date: tally.date,
          kind: tally.kind,
          winners,
          source_url: sourceUrl,
        });
        return row.success ? [row.data] : [];
      });
  }
}

export async function loadSeatVotes(
  ctx: RunContext,
  state: string,
): Promise<readonly SeatVoteRow[]> {
  return (await loadStageRows(ctx, 's07-results', state, SEAT_VOTES, SeatVoteRowSchema)) ?? [];
}
