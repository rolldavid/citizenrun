// `records-intake`: the read-only intake a state legislature package works from. It reads the Open
// States dump by byte range, or a restore-layout folder, and writes to a git-ignored folder each
// chamber's motion census, link rate, completeness, sessions, hosts, samples and alias candidates;
// `--extract-to` writes a filtered local extract, `--save-fixtures` copies vote events from a
// restore folder into motion-rule fixtures. It never writes the bucket's stage outputs, cursor or
// queues, and never writes under `data/` except a motion-rule fixture folder.
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Logger } from '@citizenrun/shared';
import { DataFileError } from '../lib/yaml.ts';
import { loadRecordsFiles, loadRubricFilesSync } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { DumpNotFound } from '../sources/openstates-dump/locate.ts';
import { DumpFetchFailed, DumpRangeRefused } from '../sources/openstates-dump/range.ts';
import { DumpFormatChanged, DumpTableMissing } from '../sources/openstates-dump/toc.ts';
import { censusState } from './intake-census.ts';
import type { IntakeStateResult } from './intake-census.ts';
import { saveMotionRuleFixtures } from './intake-fixtures.ts';
import { INTAKE_FROM, IntakeError, ProposedAliasesFileSchema } from './intake-schemas.ts';
import type { IntakeReport, ProposedAliasesFile } from './intake-schemas.ts';
import { readDumpTables, readRestoreTables } from './intake-source.ts';
import type { IntakeRead } from './intake-source.ts';
import { writeIntakeOutputs } from './intake-write.ts';
import { createRecordsMethod } from './ingest.ts';

export type IntakeArgs = {
  /** Upper-case codes. */
  readonly states: readonly string[];
  readonly out: string | null;
  readonly fromRestore: string | null;
  readonly month: string | null;
  readonly fetchedAt: string | null;
  readonly extractTo: string | null;
  readonly withText: boolean;
  /** A proposed alias file: `{ source_name, person, evidence }[]`. */
  readonly aliases: string | null;
  readonly saveFixtures: readonly string[] | null;
  readonly body: string | null;
};

export type IntakeDeps = {
  readonly repoRoot: string;
  readonly now: Date;
  /** Needed only to read the dump; null for a restore source. */
  readonly ctx: RunContext | null;
  /** `git -C <repoRoot> check-ignore -q <path>` exits 0. */
  readonly isIgnored: (absPath: string) => Promise<boolean>;
  readonly log: Logger;
  /** A line for the person running the command (standard output); only the command line writes it. */
  readonly print: (line: string) => void;
  /** A line on standard error: a usage line, a refusal's code, a data file's problem. */
  readonly printError: (line: string) => void;
};

export const RECORDS_INTAKE_USAGE =
  'records-intake --state <ST[,ST...]> --out <dir> [--from-restore <dir> --month <YYYY-MM> [--fetched-at <instant>]] [--extract-to <dir> [--with-text]] [--aliases <file>]';
export const RECORDS_INTAKE_FIXTURES_USAGE =
  'records-intake --state <ST> --from-restore <dir> --month <YYYY-MM> --save-fixtures <vote id,...> --body <key> [--fetched-at <instant>]';

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  'state',
  'out',
  'from-restore',
  'month',
  'fetched-at',
  'extract-to',
  'aliases',
  'save-fixtures',
  'body',
]);
const SWITCHES: ReadonlySet<string> = new Set(['with-text']);
const STATE_CODE = /^[A-Z]{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
/** The run-level dump failures a local download and restore answers. */
const LOCAL_FETCH_CODES: ReadonlySet<string> = new Set([
  'dump_format_changed',
  'dump_range_refused',
  'dump_table_missing',
]);

/**
 * The arguments of `records-intake`, or the code of the first usage error (exit 2). A relative
 * path is read against `base`: the command line gives the repository root, where `pnpm pipeline`
 * is run from.
 */
export function parseIntakeArgs(
  argv: readonly string[],
  base: string,
): IntakeArgs | { readonly error: string } {
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!arg.startsWith('--')) return { error: 'intake.unknown_option' };
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    const name = equals === -1 ? body : body.slice(0, equals);
    if (SWITCHES.has(name) && equals === -1) {
      if (switches.has(name)) return { error: 'intake.unknown_option' };
      switches.add(name);
      continue;
    }
    if (!VALUE_FLAGS.has(name) || values.has(name)) return { error: 'intake.unknown_option' };
    let value: string | undefined;
    if (equals === -1) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) value = '';
      else i += 1;
    } else {
      value = body.slice(equals + 1);
    }
    values.set(name, value);
  }

  const stateValue = values.get('state');
  const states = stateValue === undefined || stateValue === '' ? [] : stateValue.split(',');
  if (states.length === 0 || states.some((state) => !STATE_CODE.test(state))) {
    return { error: 'intake.bad_state' };
  }
  const path = (name: string): string | null => {
    const value = values.get(name);
    return value === undefined ? null : resolve(base, value);
  };
  const fromRestore = values.has('from-restore') ? (values.get('from-restore') ?? '') : null;
  const month = values.get('month') ?? null;
  if ((fromRestore === null) !== (month === null) || fromRestore === '' || month === '') {
    return { error: 'intake.missing_month' };
  }
  if (month !== null && !MONTH.test(month)) return { error: 'intake.missing_month' };
  const rawFetchedAt = values.get('fetched-at') ?? null;
  let fetchedAt: string | null = null;
  if (rawFetchedAt !== null) {
    const at = Date.parse(rawFetchedAt);
    if (fromRestore === null || !INSTANT.test(rawFetchedAt) || Number.isNaN(at)) {
      return { error: 'intake.bad_fetched_at' };
    }
    fetchedAt = new Date(at).toISOString();
  }
  const withText = switches.has('with-text');
  if (withText && !values.has('extract-to')) return { error: 'intake.with_text_needs_extract' };
  const fixtures = values.get('save-fixtures');
  const body = values.get('body') ?? null;
  if (fixtures !== undefined) {
    const ids = fixtures.split(',').filter((id) => id !== '');
    if (
      values.has('out') ||
      values.has('extract-to') ||
      values.has('aliases') ||
      fromRestore === null ||
      states.length !== 1 ||
      body === null ||
      body === '' ||
      ids.length === 0
    ) {
      return { error: 'intake.bad_combination' };
    }
  } else if (body !== null) {
    return { error: 'intake.bad_combination' };
  }
  if (fixtures === undefined && !values.has('out')) return { error: 'intake.out_required' };
  for (const name of ['out', 'extract-to', 'aliases']) {
    if (values.get(name) === '') return { error: 'intake.bad_combination' };
  }
  return {
    states: [...new Set(states)],
    out: path('out'),
    fromRestore: path('from-restore'),
    month,
    fetchedAt,
    extractTo: path('extract-to'),
    withText,
    aliases: path('aliases'),
    saveFixtures:
      fixtures === undefined ? null : [...new Set(fixtures.split(',').filter((id) => id !== ''))],
    body,
  };
}

/** The usage line for an error: the fixture form when `--save-fixtures` was given. */
export function intakeUsageLine(argv: readonly string[]): string {
  return argv.some((arg) => arg.startsWith('--save-fixtures'))
    ? RECORDS_INTAKE_FIXTURES_USAGE
    : RECORDS_INTAKE_USAGE;
}

/** A usage error: its code in one log line and on standard error, then one usage line; exit 2. */
export function intakeUsageExit(
  code: string,
  out: { readonly log: Logger; readonly printError: (line: string) => void },
  line: string,
): 2 {
  out.log.error('intake.usage_error', { reason: code });
  out.printError(code);
  out.printError(`usage: pnpm run pipeline ${line}`);
  return 2;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** `intake.out_not_ignored` when `--out` or `--extract-to` lies in the repository and git does not ignore it. */
export async function intakeOutRefusal(
  args: IntakeArgs,
  repoRoot: string,
  isIgnored: (absPath: string) => Promise<boolean>,
): Promise<string | null> {
  for (const dir of [args.out, args.extractTo]) {
    if (dir !== null && inside(resolve(repoRoot), dir) && !(await isIgnored(dir))) {
      return 'intake.out_not_ignored';
    }
  }
  return null;
}

/** The log code of a failure, or null for an error that is not one of the run's. */
function failureCode(error: unknown): string | null {
  if (error instanceof IntakeError) return error.code;
  if (
    error instanceof DumpFormatChanged ||
    error instanceof DumpRangeRefused ||
    error instanceof DumpTableMissing ||
    error instanceof DumpNotFound ||
    error instanceof DumpFetchFailed
  ) {
    return error.code;
  }
  if (error instanceof DataFileError) return 'intake.data_files_invalid';
  return null;
}

async function readProposed(path: string | null): Promise<ProposedAliasesFile | null> {
  if (path === null) return null;
  try {
    return await readYamlFile(path, ProposedAliasesFileSchema);
  } catch (error) {
    if (error instanceof DataFileError) throw new IntakeError('intake.aliases_invalid');
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new IntakeError('intake.aliases_missing');
    }
    throw error;
  }
}

/** Runs the command; returns its exit code (0 done, 1 failed, 2 usage). */
export async function runRecordsIntake(args: IntakeArgs, deps: IntakeDeps): Promise<number> {
  const { log } = deps;
  const started = Date.now();
  const fixturesForm = args.saveFixtures !== null;
  const refusal = await intakeOutRefusal(args, deps.repoRoot, deps.isIgnored);
  if (refusal !== null) {
    return intakeUsageExit(
      refusal,
      deps,
      fixturesForm ? RECORDS_INTAKE_FIXTURES_USAGE : RECORDS_INTAKE_USAGE,
    );
  }
  const transport = args.fromRestore === null ? 'fetch' : 'restore';
  try {
    const files = loadRecordsFiles(deps.repoRoot);
    const rubric = loadRubricFilesSync(join(deps.repoRoot, 'data'));
    const method = createRecordsMethod(files, rubric);
    const proposed = await readProposed(args.aliases);
    log.info('intake.started', { states: [...args.states], transport });

    let read: IntakeRead;
    if (args.fromRestore !== null && args.month !== null) {
      read = await readRestoreTables(args.fromRestore, args.month, args.states, {
        extractTo: args.extractTo,
        withText: args.withText,
        fetchedAt: args.fetchedAt,
      });
    } else {
      if (deps.ctx === null) throw new IntakeError('intake.no_fetcher');
      read = await readDumpTables(deps.ctx, args.states, {
        extractTo: args.extractTo,
        withText: args.withText,
        fetchedAt: deps.now.toISOString(),
      });
    }

    if (args.saveFixtures !== null && args.fromRestore !== null && args.body !== null) {
      const saved = await saveMotionRuleFixtures({
        repoRoot: deps.repoRoot,
        restoreDir: args.fromRestore,
        meta: read.meta,
        state: args.states[0] ?? '',
        body: args.body,
        voteIds: args.saveFixtures,
      });
      for (const item of saved) {
        deps.print(
          [
            item.file,
            item.status,
            item.date,
            item.motionText,
            `yes=${item.yes === null ? 'none' : String(item.yes)}`,
            `no=${item.no === null ? 'none' : String(item.no)}`,
          ].join('\t'),
        );
      }
      log.info('intake.done', { durationMs: Date.now() - started, fixtures: saved.length });
      return 0;
    }

    const ranAt = deps.now.toISOString();
    const results: IntakeStateResult[] = [];
    for (const state of args.states) {
      const tables = read.tables.get(state);
      if (tables === undefined) throw new IntakeError('intake.no_jurisdiction');
      const result = await censusState({
        state,
        tables,
        bodies: (files.bodies ?? []).filter((body) => body.state === state),
        files,
        method,
        aliasesCommitted: files.aliases.get(state) ?? null,
        aliasesProposed: proposed,
        checkedAt: ranAt,
      });
      results.push(result);
      const sum = (pick: (c: (typeof result.report.chambers)[number]) => number): number =>
        result.report.chambers.reduce((total, c) => total + pick(c), 0);
      log.info('intake.state_done', {
        state,
        voteEvents: sum((c) => c.vote_events.total),
        memberVoteRows: sum((c) => c.member_votes.rows),
        linked: sum((c) => c.member_votes.linked_ids),
        artefacts: sum((c) => c.member_votes.artefact_rows),
        unlinked: sum((c) => c.member_votes.unlinked_rows),
        members: sum((c) => c.members.count),
        complete: sum((c) => c.members.complete_serving),
      });
    }
    const report: IntakeReport = {
      source: {
        transport,
        month: read.meta.month,
        url: read.meta.url,
        last_modified: read.meta.last_modified,
        fetched_at: read.meta.fetched_at,
      },
      ran_at: ranAt,
      from: INTAKE_FROM,
      aliases_file: proposed !== null,
      states: results.map((result) => result.report),
    };
    if (args.out !== null) await writeIntakeOutputs(args.out, report, results);
    log.info('intake.done', { durationMs: Date.now() - started });
    return 0;
  } catch (error) {
    const code = failureCode(error);
    if (error instanceof DataFileError) {
      for (const problem of error.problems) deps.printError(problem);
    }
    log.error('intake.failed', {
      reason: code ?? 'intake.failed',
      errorClass: error instanceof Error ? error.name : 'Error',
    });
    if (code !== null) deps.printError(code);
    if (code !== null && transport === 'fetch' && LOCAL_FETCH_CODES.has(code)) {
      log.warn('intake.local_fetch_requested', {});
    }
    return 1;
  }
}

/** Parses and runs, as the command line does once it has built `deps`. */
export async function runRecordsIntakeArgv(
  argv: readonly string[],
  deps: IntakeDeps,
): Promise<number> {
  const parsed = parseIntakeArgs(argv, deps.repoRoot);
  if ('error' in parsed) return intakeUsageExit(parsed.error, deps, intakeUsageLine(argv));
  return runRecordsIntake(parsed, deps);
}
