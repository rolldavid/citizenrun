// Parses one full local copy of Oklahoma's Candidate List Book (the combined body the adapter
// stores, or the book's PDF, whose text layer it reads first) with the live parse context of the
// pipeline's home and prints counts only: never a name, an office text or any other value of a
// row. It reads the stage outputs `loadParseContext` reads and the file it is given, and writes
// nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/ok-sbe/check-full.ts --in <local copy> --context OK [--url <book url>]
//   [--context-file <ParseContext JSON>]
//
// `--context-file` reads the parse context from a JSON file in place of the home's stage outputs,
// for a state whose expand and deadlines stages have not yet written them (the file is built by an
// in-memory run of those stages and kept outside the repository).
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ParseContext, ParseResult } from '../../types.ts';
import { okSbe } from './adapter.ts';
import { OK_SBE_SOURCE_ID, OK_SBE_STATE, combineOkSbeParts, okSbeTextLayer } from './layout.ts';

/** The 2026 book as the Candidate Filing page linked it; the part URL of a local PDF unless `--url` names another. */
export const OK_SBE_2026_BOOK = {
  url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf',
  label: '2026 Candidate List Book',
} as const;

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
};

/** The counts of one parse result against its context. */
export function fullCheck(result: ParseResult, parse: ParseContext): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: OK_SBE_STATE,
      source: OK_SBE_SOURCE_ID,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: OK_SBE_SOURCE_ID,
      state: OK_SBE_STATE,
      election_kind: filing.electionKind,
      office_hint: filing.officeHint,
      raw: filing.row,
    });
    if (!parsed.success) {
      invalidRows += 1;
    } else if (filingRowLooksPersonal(parsed.data)) {
      personalRows += 1;
    }
  }
  const dates = new Set(parse.elections.map((election) => election.date));
  const placed = result.rows.filter((filing) => filing.officeHint !== null).length;
  return {
    rows: result.rows.length,
    errors: result.errors,
    placed,
    unplaced: result.rows.length - placed,
    unresolvedElections: result.rows.filter((filing) => !dates.has(filing.row.election_date))
      .length,
    statusLabels: result.statusLabels.length,
    partyLabels: result.partyLabels.length,
    invalidRows,
    personalRows,
  };
}

/** The body of a local copy: the combined body as stored, or a PDF's text layer combined as the fetch does. */
export async function localBody(
  path: string,
  book: { readonly url: string; readonly label: string },
): Promise<Uint8Array> {
  const bytes = new Uint8Array(readFileSync(path));
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== '%PDF') {
    return bytes;
  }
  const text = await okSbeTextLayer(bytes);
  return new Uint8Array(
    Buffer.from(combineOkSbeParts([{ url: book.url, label: book.label, text }]), 'utf8'),
  );
}

/** The live parse context of the pipeline's home, read through a dry-run bucket. */
async function homeContext(): Promise<ParseContext> {
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  return loadParseContext(run, OK_SBE_STATE, run.today);
}

/** A parse context saved as JSON; its state must be Oklahoma. */
export function contextFromFile(path: string): ParseContext {
  const value = JSON.parse(readFileSync(path, 'utf8')) as ParseContext;
  if (
    value.state !== OK_SBE_STATE ||
    !Array.isArray(value.offices) ||
    !Array.isArray(value.tracks)
  ) {
    throw new TypeError('the context file is not an Oklahoma parse context');
  }
  return value;
}

/** Runs the check from the command line; the exit code is 0 only with no personal-data row. */
export async function checkFullMain(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      url: { type: 'string' },
      'context-file': { type: 'string' },
    },
    strict: true,
  });
  if (values.in === undefined || values.context !== OK_SBE_STATE) {
    process.stderr.write(
      `usage: check-full.ts --in <local copy> --context ${OK_SBE_STATE} [--url <book url>] [--context-file <path>]\n`,
    );
    return 2;
  }
  const contextFile = values['context-file'];
  const parse = contextFile === undefined ? await homeContext() : contextFromFile(contextFile);
  const book =
    values.url === undefined
      ? OK_SBE_2026_BOOK
      : { url: values.url, label: OK_SBE_2026_BOOK.label };
  const result = okSbe.parse(await localBody(values.in, book), parse);
  const check = fullCheck(result, parse);
  process.stdout.write(
    `${JSON.stringify(
      {
        ...check,
        placedShare: check.rows === 0 ? 0 : check.placed / check.rows,
        errorShare:
          check.rows + check.errors === 0 ? 0 : check.errors / (check.rows + check.errors),
        contextOffices: parse.offices.length,
      },
      null,
      2,
    )}\n`,
  );
  return check.personalRows === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  checkFullMain(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
