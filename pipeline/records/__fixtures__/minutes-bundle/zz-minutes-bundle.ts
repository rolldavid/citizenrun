// Helpers for the minutes bodies inside `records-build`, `records-bundle` and the minutes audit
// draw: a made-up minutes body of the fixture city of ZZ (`census:999004`, whose council seats
// Fixture Members 1 to 5 hold), its bodies file, and an `s13-records-minutes` output of agreed
// meetings written through the runner as the minutes stage writes it. The rows are made by the
// stage's own row builder from scripted kept items, the printed names linked by a reviewed alias.
// Every name is `Fixture Member <n>`, the state `ZZ`, every host under `.example`.
import { createHash } from 'node:crypto';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { RecordsAliasesFile } from '../../../lib/data-files-records.ts';
import type { MinutesAuditsFile } from '../../../lib/data-files-minutes.ts';
import { MinutesAuditsFileSchema } from '../../../lib/data-files-minutes.ts';
import { runStage } from '../../../lib/runner.ts';
import type { RunContext } from '../../../lib/runner.ts';
import type { AssembledItem } from '../../minutes-assemble.ts';
import {
  MINUTES_FILES,
  MINUTES_STAGE,
  MinutesBodyStatusRowSchema,
} from '../../minutes.ts';
import type { MinutesBodyStatusRow } from '../../minutes.ts';
import { MinutesBodiesFileSchema, minutesBodiesKey } from '../../minutes-index.ts';
import type { MinutesBody } from '../../minutes-index.ts';
import { buildMinutesBodyRows } from '../../minutes-rows.ts';
import type { MinutesBodyRows } from '../../minutes-rows.ts';
import { person } from '../local/zz-local-stage.ts';

export const MINUTES_BODY = 'legistar:minutes-fixture-city-zz-city-council';
export const MINUTES_HOST = 'www.fixture-city.example';
export const MINUTES_INDEX = `https://${MINUTES_HOST}/government/council-minutes`;
export const MINUTES_JURISDICTION = 'census:999004';
/** The minutes stage's run: a day after the last fixture meeting. */
export const MINUTES_NOW = '2025-12-20T16:20:00.000Z';
export const VOTES_QUOTE =
  'Ayes: Fixture Member 1, Fixture Member 2, Fixture Member 3. Nays: Fixture Member 4.';
export const TAG_QUOTE = 'Contract for street resurfacing';

/** The body as discovery writes it. */
export function minutesBody(over: Partial<MinutesBody> = {}): MinutesBody {
  return {
    key: MINUTES_BODY,
    jurisdiction_key: MINUTES_JURISDICTION,
    name: 'Fixture City City Council',
    office_type_ids: ['city-council'],
    minutes_url: MINUTES_INDEX,
    official_hosts: [MINUTES_HOST],
    discovered_on: '2025-12-01',
    ...over,
  };
}

/** `pipeline-state/records/minutes-bodies/ZZ.json` with the given bodies. */
export async function writeMinutesBodies(
  bucket: DataBucket,
  bodies: readonly MinutesBody[] = [minutesBody()],
): Promise<void> {
  await bucket.putJson(
    minutesBodiesKey('ZZ'),
    { version: 1, state: 'ZZ', completed_on: '2025-12-01', pass: null, bodies: [...bodies] },
    MinutesBodiesFileSchema,
  );
}

/** The text hash of meeting `n`'s document unit (made up; the rows key items by it). */
export function meetingSha(n: number): string {
  return createHash('sha256').update(`fixture minutes meeting ${String(n)}`, 'utf8').digest('hex');
}

/** Meeting `n`'s one kept item: a contract approved 3-1 with four printed votes. */
export function meetingItem(n: number): AssembledItem {
  const title = `Item ${String(n)}. Contract for street resurfacing, phase ${String(n)}.`;
  const motion = 'Motion to approve the contract';
  const outcome = 'Motion carried 3-1.';
  return {
    ordinal: 1,
    itemLabel: String(n),
    title,
    titleWhole: title,
    motionQuote: motion,
    outcome: 'passed',
    outcomeQuote: outcome,
    unanimous: false,
    votes: [
      { name: 'Fixture Member 1', option: 'yes' },
      { name: 'Fixture Member 2', option: 'yes' },
      { name: 'Fixture Member 3', option: 'yes' },
      { name: 'Fixture Member 4', option: 'no' },
    ],
    sourceQuote: VOTES_QUOTE,
    meetingDate: `2025-12-${String(5 + n).padStart(2, '0')}`,
    paragraph: [title, `${motion} by Fixture Member 1.`, VOTES_QUOTE, outcome].join('\n'),
  };
}

/** Each printed name to its fixture person, reviewed (rule P1's alias path). */
const ALIASES: RecordsAliasesFile = [1, 2, 3, 4].map((n) => ({
  source_name: `Fixture Member ${String(n)}`,
  person: person(n),
}));

/** The body's rows of `meetings` agreed meetings, as the stage's row builder makes them. */
export function minutesRows(meetings: number, checkedAt: string = MINUTES_NOW): MinutesBodyRows {
  return buildMinutesBodyRows({
    bodyKey: MINUTES_BODY,
    scope: 'ZZ',
    units: Array.from({ length: meetings }, (_, i) => ({
      textSha256: meetingSha(i + 1),
      documentUrl: `https://${MINUTES_HOST}/minutes/2025-12-${String(6 + i).padStart(2, '0')}.html`,
      items: [meetingItem(i + 1)],
    })),
    holders: [1, 2, 3, 4, 5].map((n) => ({
      person: person(n),
      office: `fixture-city-council-${String(n)}`,
      name: `Fixture Member ${String(n)}`,
      lastName: 'Member',
      since: '2024-01-02',
    })),
    aliases: ALIASES,
    salience: [],
    checkedAt,
    today: checkedAt.slice(0, 10),
  });
}

/** The body's status row: `ok` with its agreed meetings, or failed (`adapter_failed`). */
export function statusRow(
  over: { readonly failed?: boolean; readonly meetingsAgreed?: number } = {},
): MinutesBodyStatusRow {
  const failed = over.failed ?? false;
  return MinutesBodyStatusRowSchema.parse({
    body_key: MINUTES_BODY,
    status: failed ? 'failed' : 'ok',
    reason: failed ? 'adapter_failed' : null,
    cause: failed ? 'failed_checks' : null,
    index_url: MINUTES_INDEX,
    last_checked_on: '2025-12-20',
    last_ok_on: failed ? '2025-12-17' : '2025-12-20',
    failures: failed ? 3 : 0,
    last_agenda_on: null,
    documents: over.meetingsAgreed ?? 0,
    meetings_agreed: failed ? 0 : (over.meetingsAgreed ?? 0),
    units_pending: 0,
    counts: {},
  });
}

/**
 * The state's minutes output, written through the runner with `_meta.json` last: the rows of
 * `meetings` agreed meetings (none for a failed body) and the body's status. Returns the rows.
 */
export async function writeMinutesOutput(
  ctx: RunContext,
  opts: { readonly meetings: number; readonly failed?: boolean } = { meetings: 2 },
): Promise<MinutesBodyRows> {
  const failed = opts.failed ?? false;
  const rows = minutesRows(failed ? 0 : opts.meetings, ctx.now.toISOString());
  const status = statusRow({ failed, meetingsAgreed: opts.meetings });
  const f = MINUTES_FILES;
  const files: [string, readonly unknown[]][] = [
    [f.rollCalls, rows.rollCalls],
    [f.memberVotes, rows.memberVotes],
    [f.measures, rows.measures],
    [f.versions, rows.versions],
    [f.selection, rows.selection],
    [f.bodyStatus, [status]],
    [f.personLinks, rows.personLinks],
    [f.personMatches, rows.personMatches],
  ];
  await runStage(
    {
      id: MINUTES_STAGE,
      milestone: 16,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      async run(_ctx, _state, out) {
        const written = [];
        for (const [name, list] of files) {
          written.push(
            await out.out.writeRows(name, list as readonly Readonly<Record<string, unknown>>[]),
          );
        }
        return { files: written, checks: [], datasets: {} };
      },
    },
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
  return rows;
}

/** A minutes audit file of ZZ with one finished draw on `drawnOn`, wrong rows as given. */
export function minutesAudits(drawnOn: string, wrong = 0): MinutesAuditsFile {
  return MinutesAuditsFileSchema.parse({
    draw: 'minutes',
    state: 'ZZ',
    runs: [
      {
        run_id: '00000000-0000-4000-8000-000000000070',
        drawn_on: drawnOn,
        recall_by: 'agent',
        rows: [1, 2, 3, 4].map((n) => ({
          member_vote: `legistar:minutes-fixture-city-zz-city-council:${String(n)}|${person(n)}`,
          read_name: `Fixture Member ${String(n)}`,
          read_option: n === 4 ? 'no' : 'yes',
          verdict: n <= wrong ? 'wrong' : 'correct',
        })),
        result: wrong > 0 ? 'failed' : 'passed',
      },
    ],
  });
}
