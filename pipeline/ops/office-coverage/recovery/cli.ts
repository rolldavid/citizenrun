// The local cycle recovery from local files: an edition capture traced and applied to
// `data/local-cycles/<st>.yaml`, its opportunity delta replayed through stage 4's cycle and
// election steps, and the queue of remaining gaps. Reads local files only: no network, no
// database, no bucket. The office references are a stage 4 `office_refs` file (NDJSON, or gzip).
//
//   tsx pipeline/ops/office-coverage/recovery/cli.ts trace --capture <file> --as-of YYYY-MM-DD
//     [--data-dir <dir>] [--write]
//   tsx pipeline/ops/office-coverage/recovery/cli.ts replay --capture <file> --refs <file>
//     --checks <file> [--checks-after <file>] --as-of YYYY-MM-DD [--data-dir <dir>]
//   tsx pipeline/ops/office-coverage/recovery/cli.ts queue --state <ST> --refs <file>
//     [--checks <file>] [--blocked <file>] --as-of YYYY-MM-DD [--data-dir <dir>] --out <file>
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { rulesFor } from '@citizenrun/rules';
import { dataDir } from '../../../lib/paths.ts';
import { parseYamlWith } from '../../../lib/yaml.ts';
import {
  LocalCycleChecksFileSchema,
  localCyclesPath,
  parseLocalCycles,
} from '../../../stages/expand/local-cycles.ts';
import type { LocalCycleChecksFile } from '../../../stages/expand/local-cycles.ts';
import { OfficeRefRowSchema } from '../../../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../../../stages/shared/office-ref.ts';
import { applyRows } from './apply.ts';
import { parseCapture } from './capture.ts';
import type { Capture } from './capture.ts';
import { traceCapture } from './derive.ts';
import type { CaptureTrace } from './derive.ts';
import { BlockedFileSchema, gapQueue } from './queue.ts';
import { opportunityDelta, projectCycles } from './replay.ts';
import type { OpportunityDelta } from './replay.ts';

export class RecoveryArgsError extends Error {
  override readonly name = 'RecoveryArgsError';
}

export const RECOVERY_COMMANDS = ['trace', 'replay', 'queue'] as const;
export type RecoveryCommand = (typeof RECOVERY_COMMANDS)[number];

export type RecoveryArgs = {
  readonly command: RecoveryCommand;
  readonly capture: string | null;
  readonly refs: string | null;
  readonly checks: string | null;
  readonly checksAfter: string | null;
  readonly blocked: string | null;
  readonly state: string | null;
  readonly asOf: string;
  readonly dataDir: string;
  readonly out: string | null;
  readonly write: boolean;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRecoveryArgs(argv: readonly string[]): RecoveryArgs {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      capture: { type: 'string' },
      refs: { type: 'string' },
      checks: { type: 'string' },
      'checks-after': { type: 'string' },
      blocked: { type: 'string' },
      state: { type: 'string' },
      'as-of': { type: 'string' },
      'data-dir': { type: 'string' },
      out: { type: 'string' },
      write: { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: true,
  });
  const command = positionals[0];
  if (positionals.length !== 1 || !RECOVERY_COMMANDS.some((name) => name === command)) {
    throw new RecoveryArgsError(`one command of ${RECOVERY_COMMANDS.join(', ')}`);
  }
  const asOf = values['as-of'];
  if (asOf === undefined || !DATE.test(asOf)) {
    throw new RecoveryArgsError('--as-of is YYYY-MM-DD');
  }
  const need = (name: string, value: string | undefined): void => {
    if (value === undefined) {
      throw new RecoveryArgsError(`${command ?? ''} needs --${name}`);
    }
  };
  if (command === 'trace' || command === 'replay') {
    need('capture', values.capture);
  }
  if (command === 'replay') {
    need('refs', values.refs);
    need('checks', values.checks);
  }
  if (command === 'queue') {
    need('state', values.state);
    need('refs', values.refs);
    need('out', values.out);
  }
  const state = values.state?.toUpperCase() ?? null;
  if (state !== null && !/^[A-Z]{2}$/.test(state)) {
    throw new RecoveryArgsError('--state is a state code');
  }
  return {
    command: command as RecoveryCommand, // checked against RECOVERY_COMMANDS above
    capture: values.capture ?? null,
    refs: values.refs ?? null,
    checks: values.checks ?? null,
    checksAfter: values['checks-after'] ?? null,
    blocked: values.blocked ?? null,
    state,
    asOf,
    dataDir: values['data-dir'] ?? dataDir(),
    out: values.out ?? null,
    write: values.write,
  };
}

/** The office references of a stage 4 `office_refs` file; a bad line names its number only. */
export function parseRefs(bytes: Buffer, gzip: boolean): OfficeRefRow[] {
  const text = (gzip ? gunzipSync(bytes) : bytes).toString('utf8');
  const out: OfficeRefRow[] = [];
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') {
      return;
    }
    const parsed = OfficeRefRowSchema.safeParse(JSON.parse(line));
    if (!parsed.success) {
      throw new Error(`refs line ${String(i + 1)} does not match its schema`);
    }
    out.push(parsed.data);
  });
  return out;
}

async function readRefs(path: string): Promise<OfficeRefRow[]> {
  return parseRefs(await readFile(path), path.endsWith('.gz'));
}

async function readChecks(path: string | null): Promise<LocalCycleChecksFile | null> {
  if (path === null) {
    return null;
  }
  return LocalCycleChecksFileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

async function readStateFile(dir: string, state: string): Promise<string> {
  try {
    return await readFile(localCyclesPath(state, dir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return '';
    }
    throw error;
  }
}

function label(state: string): string {
  return `data/local-cycles/${state.toLowerCase()}.yaml`;
}

export type TraceResult = {
  readonly trace: CaptureTrace;
  readonly before: string;
  readonly after: string;
  readonly outcomes: readonly { readonly key: string; readonly outcome: string }[];
};

/** The capture traced and its rows applied to the state's file text (written with --write). */
export async function runTrace(args: RecoveryArgs, capture: Capture): Promise<TraceResult> {
  const trace = traceCapture(capture, args.asOf);
  const before = await readStateFile(args.dataDir, capture.state);
  const applied = applyRows({
    text: before,
    state: capture.state,
    unitName: capture.unit_name,
    rows: trace.rows,
  });
  if (args.write && applied.text !== before) {
    await writeFile(localCyclesPath(capture.state, args.dataDir), applied.text);
  }
  return { trace, before, after: applied.text, outcomes: applied.outcomes };
}

export type ReplayResult = {
  readonly delta: OpportunityDelta;
  /** True when the same capture replayed a second time changes neither the file nor the elections. */
  readonly stable: boolean;
};

/**
 * The opportunity delta of applying the capture: before is the state's file with `--checks`,
 * after is the file with the capture's rows applied and `--checks-after` (else `--checks`).
 */
export async function runReplay(args: RecoveryArgs, capture: Capture): Promise<ReplayResult> {
  const { before, after } = await runTrace({ ...args, write: false }, capture);
  const refs = await readRefs(args.refs ?? '');
  const checksBefore = await readChecks(args.checks);
  const checksAfter = (await readChecks(args.checksAfter)) ?? checksBefore;
  const frame = {
    state: capture.state,
    refs,
    rules: rulesFor(capture.state),
    today: args.asOf,
    now: new Date(`${args.asOf}T00:00:00.000Z`),
  };
  const rowsBefore =
    before === '' ? [] : parseLocalCycles(before, capture.state, label(capture.state));
  const rowsAfter = parseLocalCycles(after, capture.state, label(capture.state));
  const projectedBefore = projectCycles({ ...frame, rows: rowsBefore, checks: checksBefore });
  const projectedAfter = projectCycles({ ...frame, rows: rowsAfter, checks: checksAfter });
  const again = applyRows({
    text: after,
    state: capture.state,
    unitName: capture.unit_name,
    rows: traceCapture(capture, args.asOf).rows,
  });
  const replayed = projectCycles({
    ...frame,
    rows: parseLocalCycles(again.text, capture.state, label(capture.state)),
    checks: checksAfter,
  });
  const second = opportunityDelta(projectedAfter, replayed);
  const stable =
    again.text === after &&
    second.offices_added.length === 0 &&
    second.offices_removed.length === 0 &&
    second.offices_gaining.length === 0 &&
    second.offices_changed.length === 0;
  return { delta: opportunityDelta(projectedBefore, projectedAfter), stable };
}

/** The gap queue of the state, as NDJSON at --out; returns its counts. */
export async function runQueue(args: RecoveryArgs): Promise<Record<string, unknown>> {
  const state = args.state ?? '';
  const text = await readStateFile(args.dataDir, state);
  const rows = text === '' ? [] : parseLocalCycles(text, state, label(state));
  const refs = await readRefs(args.refs ?? '');
  const checks = await readChecks(args.checks);
  const blocked =
    args.blocked === null
      ? []
      : parseYamlWith(await readFile(args.blocked, 'utf8'), 'blocked sources', BlockedFileSchema)
          .sources;
  const projection = projectCycles({
    state,
    refs,
    rows,
    checks,
    rules: rulesFor(state),
    today: args.asOf,
    now: new Date(`${args.asOf}T00:00:00.000Z`),
  });
  const queue = gapQueue({ state, refs, rows, checks, projection, blocked });
  await writeFile(args.out ?? '', queue.map((row) => `${JSON.stringify(row)}\n`).join(''));
  const ready = queue.filter((row) => row.status === 'ready');
  return {
    state,
    groups: queue.length,
    seats: queue.reduce((n, row) => n + row.seats.length, 0),
    ready: ready.length,
    blocked: queue.length - ready.length,
    first_ready: ready[0] === undefined ? null : `${ready[0].unit_key}|${ready[0].office_type_id}`,
  };
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: RecoveryArgs;
  try {
    args = parseRecoveryArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (args.command === 'queue') {
    process.stdout.write(`${JSON.stringify(await runQueue(args))}\n`);
    return 0;
  }
  const capture = parseCapture(await readFile(args.capture ?? '', 'utf8'), 'capture');
  if (args.command === 'trace') {
    const result = await runTrace(args, capture);
    process.stdout.write(
      `${JSON.stringify({ vintage_from: result.trace.vintage_from, editions: result.trace.editions, seats: result.trace.seats, outcomes: result.outcomes, written: args.write && result.after !== result.before })}\n`,
    );
    return result.trace.seats.some((seat) => seat.status === 'conflict') ? 1 : 0;
  }
  const result = await runReplay(args, capture);
  process.stdout.write(`${JSON.stringify({ ...result.delta, replay_stable: result.stable })}\n`);
  return result.stable ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await main(process.argv.slice(2));
}
