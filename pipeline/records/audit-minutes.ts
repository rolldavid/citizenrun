// PIPE-records-audit, draw `minutes` (D-942 O-Q, D-579's pattern): `records-audit --draw minutes
// --state <ST>` draws 20 member-vote rows across the state's minutes bodies from its newest
// `s13-records-minutes` output, in the order of sha256(<draw date>|<member-vote key>), and writes
// each with its body, meeting date, document URL, printed name, option and vote sentence to
// `reports/records/audit/minutes-<ST>/<draw date>/` (`run.json` last); the agent then records what
// it reads on each cited page in `data/records/audits/minutes-<ST>.yaml`. `--check --state <ST>`
// reads that file: it fails when its latest finished draw has a wrong row. Logs carry the state
// and counts only, never a name or a quote.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, newId } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { MinutesAuditsFileSchema, minutesAuditFileName } from '../lib/data-files-minutes.ts';
import type { MinutesAuditsFile } from '../lib/data-files-minutes.ts';
import { dataFileLabel } from '../lib/data-files-yaml.ts';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import { minutesAuditState } from './bodies.ts';
import { readMinutesOutput } from './minutes.ts';
import type { MinutesOutput } from './minutes.ts';

/** The member-vote rows one minutes draw takes. */
export const MINUTES_DRAW_SIZE = 20;

const STATE = /^[A-Z]{2}$/;
const ROWS_FILE = 'rows.csv';
const RUN_FILE = 'run.json';

/** One drawn row: what the agent checks against the cited page. */
export type MinutesDrawRow = {
  /** `<roll call key>|<person key>`. */
  readonly member_vote: string;
  readonly body_key: string;
  readonly meeting_date: string;
  readonly document_url: string;
  /** The name as the minutes print it (the rule P1 or alias link's name). */
  readonly printed_name: string;
  readonly option: string;
  /** The roll call's grounded vote sentence. */
  readonly quote: string;
  /** sha256(<draw date>|<member-vote key>), hex: the draw order. */
  readonly rank: string;
};

export const MinutesDrawMetaSchema = z.strictObject({
  draw: z.literal('minutes'),
  state: z.string().regex(STATE),
  run_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  drawn_on: IsoDateSchema,
  /** The newest minutes output the rows were drawn from. */
  output_finished_at: z.string().max(40),
  candidates: z.int().min(0),
  rows: z.int().min(0).max(MINUTES_DRAW_SIZE),
});
export type MinutesDrawMeta = z.infer<typeof MinutesDrawMetaSchema>;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** sha256(<draw date>|<row key>) as hex. */
export function minutesDrawRank(drawDate: string, rowKey: string): string {
  return createHash('sha256').update(`${drawDate}|${rowKey}`, 'utf8').digest('hex');
}

/**
 * Every member-vote row of the output that can be checked on its page: its roll call read from
 * the minutes, with the printed name its person was linked from (the first in byte order when a
 * body links several names to one person).
 */
export function minutesDrawCandidates(output: MinutesOutput): Omit<MinutesDrawRow, 'rank'>[] {
  const rollCalls = new Map(output.rollCalls.map((row) => [row.source_key, row]));
  const names = new Map<string, string>();
  for (const link of [...output.personLinks].sort((a, b) =>
    byteOrder(a.source_name, b.source_name),
  )) {
    const key = `${link.body_key}|${link.person_key}`;
    if (!names.has(key)) names.set(key, link.source_name);
  }
  const out: Omit<MinutesDrawRow, 'rank'>[] = [];
  for (const vote of output.memberVotes) {
    const rollCall = rollCalls.get(vote.roll_call_key);
    if (rollCall === undefined) continue;
    const printed = names.get(`${rollCall.body_key}|${vote.person_key}`);
    if (printed === undefined) continue;
    out.push({
      member_vote: vote.source_key,
      body_key: rollCall.body_key,
      meeting_date: rollCall.vote_date,
      document_url: rollCall.source_url,
      printed_name: printed,
      option: vote.option,
      quote: rollCall.source_quote,
    });
  }
  return out;
}

/** The draw: the candidates in the order of their rank, the first MINUTES_DRAW_SIZE. Pure. */
export function drawMinutesRows(
  candidates: readonly Omit<MinutesDrawRow, 'rank'>[],
  drawDate: string,
): MinutesDrawRow[] {
  return candidates
    .map((row) => ({ ...row, rank: minutesDrawRank(drawDate, row.member_vote) }))
    .sort((a, b) => byteOrder(a.rank, b.rank) || byteOrder(a.member_vote, b.member_vote))
    .slice(0, MINUTES_DRAW_SIZE);
}

function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** The worksheet: one line per drawn row, with the two columns the agent fills. */
export function minutesDrawCsv(rows: readonly MinutesDrawRow[]): string {
  const header = [
    'member_vote',
    'body_key',
    'meeting_date',
    'document_url',
    'printed_name',
    'option',
    'quote',
    'read_name',
    'read_option',
    'verdict',
  ];
  const lines = rows.map((row) =>
    [
      row.member_vote,
      row.body_key,
      row.meeting_date,
      row.document_url,
      row.printed_name,
      row.option,
      row.quote,
      '',
      '',
      '',
    ]
      .map(csvField)
      .join(','),
  );
  return `${[header.join(','), ...lines].join('\n')}\n`;
}

/** `reports/records/audit/minutes-<ST>/<draw date>/`. */
export function minutesDrawPrefix(state: string, drawDate: string): string {
  if (!STATE.test(state)) throw new RangeError('not a state code');
  if (!IsoDateSchema.safeParse(drawDate).success) throw new RangeError('not a date');
  return `${RECORDS_PREFIXES.audit}minutes-${state}/${drawDate}/`;
}

/**
 * `records-audit --draw minutes --state <ST>`: 0 with the run folder written, or with nothing to
 * draw (no minutes output of the state, logged); the worksheet first, `run.json` last.
 */
export async function runMinutesDraw(
  ctx: RunContext,
  state: string,
  print: (line: string) => void,
): Promise<number> {
  const output = await readMinutesOutput(ctx, state);
  if (output === null) {
    ctx.log.info('records.audit.minutes_nothing', { state });
    print(`state ${state}: no minutes output, nothing drawn`);
    return 0;
  }
  const candidates = minutesDrawCandidates(output);
  const rows = drawMinutesRows(candidates, ctx.today);
  const prefix = minutesDrawPrefix(state, ctx.today);
  const meta = MinutesDrawMetaSchema.parse({
    draw: 'minutes',
    state,
    run_id: newId(),
    drawn_on: ctx.today,
    output_finished_at: output.finishedAt,
    candidates: candidates.length,
    rows: rows.length,
  });
  await ctx.bucket.putBytes(
    `${prefix}${ROWS_FILE}`,
    Buffer.from(minutesDrawCsv(rows), 'utf8'),
    'text/csv',
  );
  await ctx.bucket.putJson(`${prefix}${RUN_FILE}`, meta, MinutesDrawMetaSchema);
  ctx.log.info('records.audit.minutes_drawn', {
    state,
    candidates: candidates.length,
    rows: rows.length,
  });
  print(
    `state ${state}: run ${meta.run_id} drew ${String(rows.length)} of ${String(candidates.length)} rows`,
  );
  return 0;
}

/**
 * The check of a state's minutes audit file: one line per run; it fails only when the latest
 * finished draw has a wrong row (a file with no finished draw passes: its bodies stay off).
 */
export function checkMinutesAudits(
  file: MinutesAuditsFile,
  today: string,
): { readonly lines: string[]; readonly passed: boolean } {
  const lines = file.runs.map((run) => {
    const wrong = run.rows.filter((row) => row.verdict === 'wrong').length;
    return `run ${run.run_id} drawn_on ${run.drawn_on} rows ${String(run.rows.length)} wrong ${String(wrong)} result ${run.result}`;
  });
  const latest = minutesAuditState(file, today);
  return { lines, passed: latest.kind === 'none' || latest.passed };
}

/**
 * `records-audit --check --state <ST>`: reads `data/records/audits/minutes-<ST>.yaml` from the
 * repository only. `no runs` and 0 with no file; 1 for a file the schema refuses (its findings
 * printed: file and path, never a value) or whose latest finished draw has a wrong row.
 */
export function runMinutesAuditCheck(
  state: string,
  dataDirPath: string,
  today: string,
  print: (line: string) => void,
  printError: (line: string) => void,
): number {
  const path = join(dataDirPath, 'records', 'audits', minutesAuditFileName(state));
  if (!existsSync(path)) {
    print('no runs');
    return 0;
  }
  const label = dataFileLabel(path);
  let file: MinutesAuditsFile;
  try {
    file = parseYamlWith(readFileSync(path, 'utf8'), label, MinutesAuditsFileSchema);
  } catch (error) {
    if (!(error instanceof DataFileError)) throw error;
    for (const problem of error.problems) printError(problem);
    return 1;
  }
  if (file.state !== state) {
    printError(`${label}: state: the file is not named after its state`);
    return 1;
  }
  const check = checkMinutesAudits(file, today);
  if (check.lines.length === 0) print('no runs');
  for (const line of check.lines) print(line);
  return check.passed ? 0 : 1;
}
