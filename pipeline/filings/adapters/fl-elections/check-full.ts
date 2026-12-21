// Parses one full local copy of Florida's candidate list (a tab-delimited copy the owner saved) with the live parse context of the
// pipeline's home and prints counts only: never a name, an office text or any other value of a row.
// It reads the stage outputs `loadParseContext` reads and the file it is given, and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/fl-elections/check-full.ts --in <local copy> --context FL
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { mergeFacts } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import type { ContestElection, ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { flElections } from './adapter.ts';

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly placed: number;
  readonly unplaced: number;
  /** Counts of filings, including unplaced filings in unresolvedElections. */
  readonly resolvedElections: number;
  readonly unresolvedElections: number;
  readonly missingElections: number;
  readonly ambiguousElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
  readonly facts: Readonly<Record<string, number>>;
  readonly factConflicts: number;
};

type ContestOutcome = 'unplaced' | 'missing' | 'ambiguous' | 'resolved';

/** Count only usable office hints. A later worker fallback or a person match is outside this check. */
function contestCheck(parse: ParseContext): (filing: ParsedFiling) => ContestOutcome {
  const offices = new Set<string>();
  const excluded = new Set<string>();
  const elections = new Map<string, ContestElection[]>();
  for (const office of parse.offices) {
    if (office.placeholder || offices.has(office.slug)) {
      excluded.add(office.slug);
    }
    offices.add(office.slug);
  }
  for (const election of parse.elections) {
    const own = elections.get(election.officeSlug) ?? [];
    own.push(election);
    elections.set(election.officeSlug, own);
  }
  return ({ officeHint, electionKind, row }: ParsedFiling) => {
    if (
      parse.state !== 'FL' ||
      officeHint === null ||
      !offices.has(officeHint) ||
      excluded.has(officeHint)
    ) {
      return 'unplaced';
    }
    const candidates = (elections.get(officeHint) ?? []).filter(
      (e) => e.date === row.election_date && e.kind === electionKind,
    );
    // The worker prefers the filing's party to a null-party contest on the same office and date.
    const same = candidates.filter((e) => e.party === row.party);
    const eligible = same.length > 0 ? same : candidates.filter((e) => e.party === null);
    if (eligible.length === 0) {
      return 'missing';
    }
    return eligible.length === 1 ? 'resolved' : 'ambiguous';
  };
}

/** The counts of one parse result against its context. */
export function fullCheck(result: ParseResult, parse: ParseContext): FullCheck {
  const contest = contestCheck(parse);
  const outcomes = { unplaced: 0, missing: 0, ambiguous: 0, resolved: 0 };
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: 'FL',
      source: 'fl-elections',
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: 'fl-elections',
      state: 'FL',
      election_kind: filing.electionKind,
      office_hint: filing.officeHint,
      raw: filing.row,
    });
    if (!parsed.success) {
      invalidRows += 1;
      outcomes.unplaced += 1;
    } else if (filingRowLooksPersonal(parsed.data)) {
      personalRows += 1;
      outcomes.unplaced += 1;
    } else {
      outcomes[contest(filing)] += 1;
    }
  }
  const merged = mergeFacts(result.rows.flatMap((filing) => filing.facts));
  const facts: Record<string, number> = {};
  for (const fact of merged.facts) {
    facts[fact.field] = (facts[fact.field] ?? 0) + 1;
  }
  return {
    rows: result.rows.length,
    errors: result.errors,
    placed: result.rows.length - outcomes.unplaced,
    unplaced: outcomes.unplaced,
    resolvedElections: outcomes.resolved,
    unresolvedElections: result.rows.length - outcomes.resolved,
    missingElections: outcomes.missing,
    ambiguousElections: outcomes.ambiguous,
    statusLabels: result.statusLabels.length,
    partyLabels: result.partyLabels.length,
    invalidRows,
    personalRows,
    facts,
    factConflicts: merged.conflicts,
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { in: { type: 'string' }, context: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.context !== 'FL') {
    process.stderr.write('usage: check-full.ts --in <local copy> --context FL\n');
    return 2;
  }
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  const parse = await loadParseContext(run, 'FL', run.today);
  const result = flElections.parse(readFileSync(values.in), parse);
  const check = fullCheck(result, parse);
  process.stdout.write(
    `${JSON.stringify({ ...check, placedShare: check.rows === 0 ? 0 : check.placed / check.rows, errorShare: check.rows + check.errors === 0 ? 0 : check.errors / (check.rows + check.errors), contextOffices: parse.offices.length }, null, 2)}\n`,
  );
  return check.personalRows === 0 && check.invalidRows === 0 && check.errors === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
