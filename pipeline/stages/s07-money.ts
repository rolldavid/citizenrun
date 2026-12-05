// Stage 7, money (PIPE-results-money, D-324): the ending cash of incumbent members of Congress from
// the FEC all-candidates files, as facts on their current officeholder rows. Cash is the summary
// file's COH_COP, never a sum of transactions. A state with a registered finance adapter then
// adds its officeholders' ending balances (PIPE-state-finance), also never a sum.
import { BOfficeSchema, BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';
import { loadParseContext } from '../filings/context.ts';
import type { ContestOffice } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { loadLegislators } from '../sources/congress.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { FINANCE_ADAPTERS } from '../sources/finance-adapters.ts';
import type { RegisteredFinanceAdapter } from '../sources/finance-adapters.ts';
import { balanceFacts } from '../sources/finance.ts';
import type { FinanceBalance, OfficeholderRef } from '../sources/finance.ts';
import { TX_TEC_ID, ensureTxTecEdition } from '../sources/tx-tec.ts';
import type { TxTecEdition } from '../sources/tx-tec.ts';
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

/** The blocking check of a finance state: an edition of its finance dataset is stored. */
export const FINANCE_EDITION_CHECK = 'finance_edition';

/** The check of a finance state's matched balances, with its counts as JSON. */
export const FINANCE_BALANCES_CHECK = 'finance_balances';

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

/** The first letter of the CAND_ID of a campaign for an office type: S for the Senate, H for the House. */
const FEC_OFFICE_LETTER: Readonly<Record<string, string>> = Object.freeze({
  'us-senate': 'S',
  'us-house': 'H',
});

/** Missing cash sorts below every value. */
function cashOrder(row: WeballRow): number {
  return row.cohCopCents ?? Number.NEGATIVE_INFINITY;
}

/**
 * True when `a` is the better row: the later coverage end, then the later cycle on the same date,
 * then the larger cash, then the CAND_ID in byte order, so the choice never depends on file order.
 */
function better(a: WeballRow, b: WeballRow): boolean {
  const aEnd = a.coverageEnd ?? '';
  const bEnd = b.coverageEnd ?? '';
  if (aEnd !== bEnd) {
    return aEnd > bEnd;
  }
  if (a.cycle !== b.cycle) {
    return a.cycle > b.cycle;
  }
  if (cashOrder(a) !== cashOrder(b)) {
    return cashOrder(a) > cashOrder(b);
  }
  return byteOrder(a.candId, b.candId) < 0;
}

/**
 * The row of a holder's cash among their person's incumbent rows: only the campaigns for the office
 * held when one of them is listed (a senator's old House committee is never her Senate cash, D-324),
 * then the newest of those.
 */
function holderRow(
  rows: readonly WeballRow[],
  officeTypeId: string | undefined,
): WeballRow | undefined {
  const letter = officeTypeId === undefined ? undefined : FEC_OFFICE_LETTER[officeTypeId];
  const forOffice = letter === undefined ? [] : rows.filter((row) => row.candId.startsWith(letter));
  const pool = forOffice.length > 0 ? forOffice : rows;
  let best: WeballRow | undefined;
  for (const row of pool) {
    if (best === undefined || better(row, best)) {
      best = row;
    }
  }
  return best;
}

/**
 * The cash facts of the officeholder rows: for each current holder whose person is a member of
 * Congress, three facts from one incumbent row across both cycles: a campaign for the office the
 * holder holds (by `officeTypes`, the office type of each office key) when the person has one,
 * then the newest coverage end. Counts: `incumbents` and `matched` are distinct incumbent CAND_IDs
 * (matched to a bioguide id or not, `fec_unmatched`); `coverage_end_missing` counts incumbent rows
 * with no readable date; `cash_invalid` counts members whose chosen row has no readable or a
 * negative cash value.
 */
export function cashFacts(input: {
  rows: readonly WeballRow[];
  fecToBioguide: ReadonlyMap<string, string>;
  officeholders: readonly BOfficeholder[];
  officeTypes?: ReadonlyMap<string, string>;
  checkedAt: string;
}): { facts: readonly Fact[]; counts: Readonly<Record<string, number>> } {
  const incumbents = new Set<string>();
  const unmatched = new Set<string>();
  let coverageEndMissing = 0;
  const perPerson = new Map<string, WeballRow[]>();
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
    const known = perPerson.get(bioguide) ?? [];
    known.push(row);
    perPerson.set(bioguide, known);
  }

  const facts: Fact[] = [];
  let cashInvalid = 0;
  const holders = [...input.officeholders].sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const holder of holders) {
    const bioguide = BIOGUIDE_KEY.exec(holder.person_key)?.[1];
    if (bioguide === undefined || holder.until !== null) {
      continue;
    }
    const row = holderRow(perPerson.get(bioguide) ?? [], input.officeTypes?.get(holder.office_key));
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

/** A finance dataset's stored edition: the edition, the object it is read from and its URL. */
export type FinanceEdition = Pick<TxTecEdition, 'edition' | 'objectKey' | 'sourceUrl'>;

export type S07MoneyDeps = {
  readonly loadWeball: typeof loadWeball;
  readonly loadLegislators: typeof loadLegislators;
  /** The registered finance adapters; FINANCE_ADAPTERS unless a test gives others. */
  readonly financeAdapters?: readonly RegisteredFinanceAdapter[];
  /** The stored edition a finance adapter reads, or null when there is none. */
  readonly financeEdition?: (ctx: RunContext, adapterId: string) => Promise<FinanceEdition | null>;
};

/** The edition of a registered finance adapter's dataset; null for an adapter with none. */
async function financeEdition(ctx: RunContext, adapterId: string): Promise<FinanceEdition | null> {
  return adapterId === TX_TEC_ID ? ensureTxTecEdition(ctx) : null;
}

const DEFAULT_DEPS: S07MoneyDeps = { loadWeball, loadLegislators };

/** Stage 7's money step. */
export function makeS07Money(deps: S07MoneyDeps = DEFAULT_DEPS): StageModule {
  return {
    id: 's07-money',
    milestone: 3,
    blockingChecks: [WEBALL_FORMAT_CHECK, FINANCE_EDITION_CHECK],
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
  const offices = (await loadStageRows(ctx, 's02-known', state, 'offices', BOfficeSchema)) ?? [];
  const { facts, counts } = cashFacts({
    // A state's incumbents are the rows of its office state.
    rows: weball.rows.filter((row) => row.officeState === state),
    fecToBioguide: map,
    officeholders,
    officeTypes: new Map(offices.map((office) => [office.slug, office.office_type_id])),
    checkedAt: ctx.now.toISOString(),
  });
  const coverage = Object.entries({ ...counts, fec_ids_conflicts: conflicts })
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));
  ctx.log.info('s07_money.state', { state, ...counts });
  const checks = [
    { name: WEBALL_FORMAT_CHECK, passed: true, detail: `rows=${String(weball.rows.length)}` },
  ];
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> = {
    ...weball.datasets,
  };
  const registered = (deps.financeAdapters ?? FINANCE_ADAPTERS).find(
    (entry) => entry.adapter.state === state,
  );
  let financeFacts: readonly Fact[] = [];
  if (registered !== undefined) {
    const finance = await financeStep(ctx, state, registered, deps);
    checks.push(...finance.checks);
    if (finance.dataset !== null) {
      datasets[registered.adapter.id] = finance.dataset;
    }
    if (finance.facts === null) {
      // No edition: the blocking check keeps the state's last good output.
      return { files: [], checks, datasets };
    }
    financeFacts = finance.facts;
  }
  const files = [
    // The FEC facts, then the finance facts: federal and state officeholders have different keys.
    await opts.out.writeRows(S07_MONEY_FILES.facts, [...facts, ...financeFacts]),
    await opts.out.writeRows(S07_MONEY_FILES.coverage, coverage),
  ];
  return { files, checks, datasets };
}

const PersonNameFields = z.object({
  source_key: BPersonSchema.shape.source_key,
  first_name: BPersonSchema.shape.first_name,
  last_name: BPersonSchema.shape.last_name,
});
const OfficeholderFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  person_key: z.string(),
  until: z.string().nullable(),
});
const OfficeFields = z.object({
  slug: z.string(),
  title: z.string(),
  jurisdiction_key: z.string(),
  district_key: z.string(),
  office_type_id: z.string(),
  seats: z.int().nullable(),
  placeholder: z.boolean(),
});

/** The edition record's download date, or the edition itself when the record is unreadable. */
async function downloadedOn(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await ctx.bucket.readIndexFile(
    bucketKeys.dataset(dataset, edition, EDITION_RECORD_FILE),
    EditionRecordSchema,
  );
  return record?.downloaded_on ?? edition;
}

/**
 * A finance state's step (PIPE-state-finance): the adapter's balances matched to the state's current
 * officeholders by name key and office. `facts` is null when the dataset has no edition, with the
 * blocking `finance_edition:<ST>` check failed. Logs counts only, never a name or an amount.
 */
async function financeStep(
  ctx: RunContext,
  state: string,
  registered: RegisteredFinanceAdapter,
  deps: S07MoneyDeps,
): Promise<{
  facts: readonly Fact[] | null;
  checks: { name: string; passed: boolean; detail: string }[];
  dataset: { edition: string; downloaded_on: string; source_url: string } | null;
}> {
  const { adapter } = registered;
  const edition = await (deps.financeEdition ?? financeEdition)(ctx, adapter.id);
  if (edition === null) {
    ctx.log.warn('finance.no_edition', { adapter: adapter.id, state });
    return {
      facts: null,
      checks: [{ name: `${FINANCE_EDITION_CHECK}:${state}`, passed: false, detail: 'no edition' }],
      dataset: null,
    };
  }
  const dataset = {
    edition: edition.edition,
    downloaded_on: await downloadedOn(ctx, adapter.id, edition.edition),
    source_url: edition.sourceUrl,
  };

  // The state's offices and current holders: stage 9's and the expanded offices, and the known
  // offices and holders of stage 2 (legislators among them), the first row of each key kept.
  const parse = await loadParseContext(ctx, state, ctx.today);
  const offices = new Map<string, ContestOffice>(parse.offices.map((o) => [o.slug, o]));
  for (const row of (await loadStageRows(ctx, 's02-known', state, 'offices', OfficeFields)) ?? []) {
    if (!offices.has(row.slug)) {
      offices.set(row.slug, {
        slug: row.slug,
        title: row.title,
        jurisdictionKey: row.jurisdiction_key,
        districtKey: row.district_key,
        officeTypeId: row.office_type_id,
        seats: row.seats,
        placeholder: row.placeholder,
      });
    }
  }
  const holders = new Map<string, { officeSlug: string; personKey: string; until: string | null }>(
    parse.officeholders.map((h) => [
      h.key,
      { officeSlug: h.officeSlug, personKey: h.personKey, until: h.until },
    ]),
  );
  const knownHolders =
    (await loadStageRows(ctx, 's02-known', state, 'officeholders', OfficeholderFields)) ?? [];
  for (const row of knownHolders) {
    if (!holders.has(row.source_key)) {
      holders.set(row.source_key, {
        officeSlug: row.office_key,
        personKey: row.person_key,
        until: row.until,
      });
    }
  }
  const names = new Map<string, { first: string | null; last: string | null }>();
  for (const stage of ['s09-people', 's02-known'] as const) {
    for (const person of (await loadStageRows(ctx, stage, state, 'people', PersonNameFields)) ??
      []) {
      if (!names.has(person.source_key)) {
        names.set(person.source_key, { first: person.first_name, last: person.last_name });
      }
    }
  }
  const refs: OfficeholderRef[] = [...holders.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([key, holder]) => ({
      sourceKey: key,
      officeSlug: holder.officeSlug,
      firstName: names.get(holder.personKey)?.first ?? null,
      lastName: names.get(holder.personKey)?.last ?? null,
      current: holder.until === null,
    }));

  const balances: FinanceBalance[] = [];
  for await (const balance of adapter.balances(ctx)) {
    balances.push(balance);
  }
  const officeList = [...offices.values()];
  const result = balanceFacts({
    balances,
    officeholders: refs,
    resolveOffice: (text) => registered.resolveOffice(text, officeList),
    checkedAt: ctx.now.toISOString(),
  });
  const counts = {
    matched: result.matched,
    unmatchedOffice: result.unmatchedOffice,
    unmatchedName: result.unmatchedName,
    ambiguous: result.ambiguous,
  };
  ctx.log.info('finance.done', {
    adapter: adapter.id,
    state,
    balances: balances.length,
    ...counts,
  });
  return {
    facts: result.facts,
    checks: [
      {
        name: `${FINANCE_EDITION_CHECK}:${state}`,
        passed: true,
        detail: `edition ${edition.edition}`,
      },
      { name: `${FINANCE_BALANCES_CHECK}:${state}`, passed: true, detail: JSON.stringify(counts) },
    ],
    dataset,
  };
}

/** Stage 7's money step with the FEC files and the legislators file. */
export const s07Money: StageModule = makeS07Money();
