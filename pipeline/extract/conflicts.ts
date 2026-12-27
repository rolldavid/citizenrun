// Stage 6's conflicts (PIPE-confidence step 6, D-944): each office field where a page value and
// the template, dataset or rule value of the same office (stages 2 to 5, the values the bundle
// merge compares) or another page disagree, listed in `reports/conflicts/s06-extract/<ST>.ndjson.gz`.
// The disagreement is never resolved here: the merge keeps it in `field_meta.conflict`.
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { ProofMissingError, canonicalJson, resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { FactSchema, factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { metaToEvidence } from '../stages/shared/evidence.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';

/** The stages whose `offices` rows own an office's values, first wins by slug (as the crawl reads them). */
const OFFICE_STAGES: readonly StageId[] = ['s02-known', 's02-coops', 's04-expand'];
/** The stages of 2 to 5 whose `facts` the bundle merge adds to an office's values. */
const FACT_STAGES: readonly StageId[] = ['s02-coops', 's05-deadlines'];
/** The longest quote a conflicts row carries. */
export const CONFLICT_QUOTE_MAX = 300;

/** An office's seat counts and type, read by stage 6 vacancy and quote guards. */
export type OfficeSeats = {
  readonly seats: number;
  readonly seats_up_next: number | null;
  readonly seats_known?: boolean | null | undefined;
  readonly office_type_id?: string | undefined;
  readonly title?: string | undefined;
};

/** An office row with the stage that wrote it and that stage's finish time. */
type OwnedOffice = {
  readonly row: BOffice;
  readonly origin: StageId;
  readonly finishedAt: string;
};

/** What stage 6's extract output reads of the earlier stages' offices. */
export type OfficeInputs = {
  /** By office slug. */
  readonly offices: ReadonlyMap<string, OwnedOffice>;
  /** The office facts of stages 2 to 5. */
  readonly facts: readonly Fact[];
};

/** The earlier stages' office rows and office facts of a state; a missing output reads as none. */
export async function readOfficeInputs(ctx: RunContext, state: string): Promise<OfficeInputs> {
  const offices = new Map<string, OwnedOffice>();
  for (const stage of OFFICE_STAGES) {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null) continue;
    for (const row of (await loadStageRows(ctx, stage, state, 'offices', BOfficeSchema)) ?? []) {
      if (!offices.has(row.slug)) {
        offices.set(row.slug, { row, origin: stage, finishedAt: meta.finished_at });
      }
    }
  }
  const facts: Fact[] = [];
  for (const stage of FACT_STAGES) {
    for (const fact of (await loadStageRows(ctx, stage, state, 'facts', FactSchema)) ?? []) {
      if (fact.table === 'offices') facts.push(fact);
    }
  }
  return { offices, facts };
}

/** The seat counts of every office, by slug. */
export function officeSeats(inputs: OfficeInputs): ReadonlyMap<string, OfficeSeats> {
  return new Map(
    [...inputs.offices].map(([slug, { row }]) => [
      slug,
      {
        seats: row.seats,
        seats_up_next: row.seats_up_next,
        seats_known: row.seats_known ?? row.seat_count_known ?? null,
        office_type_id: row.office_type_id,
        title: row.title,
      },
    ]),
  );
}

/**
 * The earlier stages' evidence for each office field stage 6's facts name, by `factKey`: the
 * owning row's value (when not null) as the merge reads it, then the facts of stages 2 to 5.
 */
export function referenceEvidence(
  inputs: OfficeInputs,
  facts: readonly Fact[],
): ReadonlyMap<string, readonly Evidence[]> {
  const wanted = new Map<string, Fact>();
  for (const fact of facts) {
    const key = factKey(fact);
    if (fact.table === 'offices' && !wanted.has(key)) wanted.set(key, fact);
  }
  const out = new Map<string, Evidence[]>();
  const add = (key: string, evidence: Evidence) => {
    const list = out.get(key);
    if (list === undefined) out.set(key, [evidence]);
    else list.push(evidence);
  };
  for (const [key, fact] of wanted) {
    const owned = inputs.offices.get(fact.key);
    if (owned === undefined || !Object.hasOwn(owned.row, fact.field)) {
      continue;
    }
    const value = (owned.row as unknown as Record<string, unknown>)[fact.field];
    if (value !== null && value !== undefined) {
      add(
        key,
        metaToEvidence(
          'offices',
          owned.origin,
          value,
          owned.row.field_meta[fact.field],
          owned.finishedAt,
        ),
      );
    }
  }
  for (const fact of inputs.facts) {
    const key = factKey(fact);
    if (wanted.has(key)) add(key, fact.evidence);
  }
  return out;
}

/** A value as a conflicts row writes it: a string as it is, anything else as its canonical JSON. */
function valueText(value: unknown): string {
  return typeof value === 'string' ? value : canonicalJson(value);
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One conflicts row per office field of stage 6's `facts` where PIPE-confidence, given the
 * reference evidence and every page value, returns a conflict: the chosen value with its source,
 * and each other value with its source, quote (at most 300 characters) and check time. Agreement
 * writes none. A row the conflicts file's schema refuses (a value that is not a date, a count or a
 * key) is counted and its disagreement stays in the field's `conflict` (D-944).
 */
export function conflictRows(
  facts: readonly Fact[],
  reference: ReadonlyMap<string, readonly Evidence[]>,
  now: Date,
): { readonly rows: ConflictRow[]; readonly refused: number } {
  const pages = new Map<string, { readonly fact: Fact; readonly evidence: Evidence[] }>();
  for (const fact of facts) {
    if (fact.table !== 'offices') continue;
    const key = factKey(fact);
    const group = pages.get(key);
    if (group === undefined) pages.set(key, { fact, evidence: [fact.evidence] });
    else group.evidence.push(fact.evidence);
  }
  const rows: ConflictRow[] = [];
  let refused = 0;
  for (const key of [...pages.keys()].sort(byString)) {
    const group = pages.get(key);
    if (group === undefined) continue;
    let result: ReturnType<typeof resolve>;
    try {
      result = resolve(group.fact.field, [...(reference.get(key) ?? []), ...group.evidence], now, {
        keepSources: true,
      });
    } catch (error) {
      // A reference value above low with no proof is the owning stage's to fix; no row here.
      if (error instanceof ProofMissingError) continue;
      throw error;
    }
    const others = result.meta?.conflict ?? [];
    if (result.conflict === null || result.meta === null || others.length === 0) continue;
    const row: ConflictRow = {
      table: 'offices',
      row_key: group.fact.key,
      field: group.fact.field,
      chosen: {
        value: valueText(result.value),
        source_url: result.meta.source_url,
        checked_at: result.meta.checked_at,
      },
      others: others.map((other) => ({
        value: other.value,
        source_url: other.source_url,
        quote: other.quote === null ? null : other.quote.slice(0, CONFLICT_QUOTE_MAX),
        checked_at: other.checked_at,
      })),
    };
    if (ConflictRowSchema.safeParse(row).success) rows.push(row);
    else refused += 1;
  }
  return { rows, refused };
}

/**
 * Replaces the state's stage 6 conflicts file with `rows`; with none and no earlier file there is
 * nothing to replace, so nothing is written. Returns whether it wrote.
 */
export async function writeExtractConflicts(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  rows: readonly ConflictRow[],
): Promise<boolean> {
  if (
    rows.length === 0 &&
    (await ctx.bucket.head(bucketKeys.conflictsReport('s06-extract', state))) === null
  ) {
    return false;
  }
  await writeConflicts(ctx, 's06-extract', state, rows);
  return true;
}
