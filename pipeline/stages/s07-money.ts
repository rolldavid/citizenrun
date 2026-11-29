// Stage 7, money (PIPE-results-money, D-324): the ending cash of incumbent members of Congress from
// the FEC all-candidates files, as facts on their current officeholder rows. Cash is the summary
// file's COH_COP, never a sum of transactions.
import { BOfficeholderSchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { loadLegislators } from '../sources/congress.ts';
import {
  WeballArchiveError,
  WeballFormatError,
  fecIdsToBioguide,
  loadWeball,
} from '../sources/fec.ts';
import type { WeballRow } from '../sources/fec.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_MONEY_FILES = Object.freeze({ facts: 'facts', coverage: 'coverage' });

/** The blocking check: both cycle files parsed. */
export const WEBALL_FORMAT_CHECK = 'weball_format';

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

/** The FEC's page of a candidate (P8-24). */
export function candidatePageUrl(candId: string): string {
  return `https://www.fec.gov/data/candidate/${encodeURIComponent(candId)}/`;
}

const BIOGUIDE_KEY = /^bioguide:([A-Z]\d{6})$/;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when `a` is the newer row: the later coverage end, or the later cycle on the same date. */
function newer(a: WeballRow, b: WeballRow): boolean {
  const aEnd = a.coverageEnd ?? '';
  const bEnd = b.coverageEnd ?? '';
  return aEnd !== bEnd ? aEnd > bEnd : a.cycle > b.cycle;
}

/**
 * The cash facts of the officeholder rows: for each current holder whose person is a member of
 * Congress, three facts from the incumbent row with the newest coverage end across both cycles.
 * Counts: `incumbents` and `matched` are distinct incumbent CAND_IDs (matched to a bioguide id or
 * not, `fec_unmatched`); `coverage_end_missing` counts incumbent rows with no readable date;
 * `cash_invalid` counts members whose newest row has no readable or a negative cash value.
 */
export function cashFacts(input: {
  rows: readonly WeballRow[];
  fecToBioguide: ReadonlyMap<string, string>;
  officeholders: readonly BOfficeholder[];
  checkedAt: string;
}): { facts: readonly Fact[]; counts: Readonly<Record<string, number>> } {
  const incumbents = new Set<string>();
  const unmatched = new Set<string>();
  let coverageEndMissing = 0;
  const newest = new Map<string, WeballRow>();
  for (const row of input.rows) {
    if (row.ici !== 'I') {
      continue;
    }
    incumbents.add(row.candId);
    const bioguide = input.fecToBioguide.get(row.candId);
    if (bioguide === undefined) {
      unmatched.add(row.candId);
      continue;
    }
    if (row.coverageEnd === null) {
      coverageEndMissing += 1;
      continue;
    }
    const known = newest.get(bioguide);
    if (known === undefined || newer(row, known)) {
      newest.set(bioguide, row);
    }
  }

  const facts: Fact[] = [];
  let cashInvalid = 0;
  const holders = [...input.officeholders].sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const holder of holders) {
    const bioguide = BIOGUIDE_KEY.exec(holder.person_key)?.[1];
    if (bioguide === undefined || holder.until !== null) {
      continue;
    }
    const row = newest.get(bioguide);
    if (row === undefined || row.coverageEnd === null) {
      continue;
    }
    if (row.cohCopCents === null || row.cohCopCents < 0) {
      cashInvalid += 1;
      continue;
    }
    const url = candidatePageUrl(row.candId);
    const quote = `${row.candId} COH_COP ${row.cohCopText} CVG_END_DT ${row.coverageEndText}`;
    const values: readonly [string, number | string][] = [
      ['cash_on_hand_cents', row.cohCopCents],
      ['cash_as_of', row.coverageEnd],
      ['cash_source_url', url],
    ];
    for (const [field, value] of values) {
      facts.push(
        FactSchema.parse({
          table: 'officeholders',
          key: holder.source_key,
          field,
          value,
          evidence: {
            kind: 'dataset',
            value,
            source_url: url,
            quote,
            rule_citation: null,
            checked_at: input.checkedAt,
          },
          origin: 's07-money',
        }),
      );
    }
  }
  return {
    facts,
    counts: {
      incumbents: incumbents.size,
      matched: incumbents.size - unmatched.size,
      fec_unmatched: unmatched.size,
      coverage_end_missing: coverageEndMissing,
      cash_invalid: cashInvalid,
      facts: facts.length,
    },
  };
}

export type S07MoneyDeps = {
  readonly loadWeball: typeof loadWeball;
  readonly loadLegislators: typeof loadLegislators;
};

const DEFAULT_DEPS: S07MoneyDeps = { loadWeball, loadLegislators };

/** Stage 7's money step. */
export function makeS07Money(deps: S07MoneyDeps = DEFAULT_DEPS): StageModule {
  return {
    id: 's07-money',
    milestone: 3,
    blockingChecks: [WEBALL_FORMAT_CHECK],
    async states(ctx) {
      return listStageStates(ctx, 's02-known');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      return runState(ctx, state, opts, deps);
    },
  };
}

async function runState(
  ctx: RunContext,
  state: string,
  opts: Parameters<StageModule['run']>[2],
  deps: S07MoneyDeps,
): Promise<StageResult> {
  let weball;
  try {
    weball = await deps.loadWeball(ctx);
  } catch (error) {
    if (error instanceof WeballFormatError) {
      const detail = `line ${String(error.lineNumber)}: ${String(error.fieldCount)} fields`;
      return {
        files: [],
        checks: [{ name: WEBALL_FORMAT_CHECK, passed: false, detail }],
        datasets: {},
      };
    }
    if (error instanceof WeballArchiveError) {
      const detail = `${String(error.members)} text members`;
      return {
        files: [],
        checks: [{ name: WEBALL_FORMAT_CHECK, passed: false, detail }],
        datasets: {},
      };
    }
    throw error;
  }
  const { map, conflicts } = fecIdsToBioguide((await deps.loadLegislators(ctx)).text);
  const officeholders =
    (await loadStageRows(ctx, 's02-known', state, 'officeholders', BOfficeholderSchema)) ?? [];
  const { facts, counts } = cashFacts({
    // A state's incumbents are the rows of its office state.
    rows: weball.rows.filter((row) => row.officeState === state),
    fecToBioguide: map,
    officeholders,
    checkedAt: ctx.now.toISOString(),
  });
  const coverage = Object.entries({ ...counts, fec_ids_conflicts: conflicts })
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));
  ctx.log.info('s07_money.state', { state, ...counts });
  const checks = [
    { name: WEBALL_FORMAT_CHECK, passed: true, detail: `rows=${String(weball.rows.length)}` },
  ];
  const files = [
    await opts.out.writeRows(S07_MONEY_FILES.facts, facts),
    await opts.out.writeRows(S07_MONEY_FILES.coverage, coverage),
  ];
  return { files, checks, datasets: weball.datasets };
}

/** Stage 7's money step with the FEC files and the legislators file. */
export const s07Money: StageModule = makeS07Money();
