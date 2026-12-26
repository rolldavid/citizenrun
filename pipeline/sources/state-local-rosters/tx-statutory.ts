// Statutory county courts sit within a named county. A constitutional County Court,
// a multi-county court, or a combined court cannot fill these offices.
// Because statutory county courts are not in the statewide canvass, each seat is
// accepted name by name via last good stored name or two agreeing daily reads.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  readRosterState,
  StoredDirectoriesSchema,
  type DirectoryHolder,
} from '../../stages/local/state.ts';
import { txCourtFile, txCourtName, txStatutoryCourtPeriod } from './tx-courts.ts';
import { isTxVacantName, txDistrictUrl, txJudgeTable } from './tx-district.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const TX_STATUTORY = 'tx-oca-statutory-judges';
const TX_STATUTORY_PENDING_KEY = 'pipeline-state/local-rosters/TX/tx-statutory-pending.json';

export function txStatutorySeat(seat: string) {
  const m =
    /^(County Court at Law|County Civil Court at Law|Probate Court)(?: No\. ([1-9]\d?))?$/u.exec(
      seat,
    );
  if (!m?.[1]) return null;
  const type = m[1];
  const key =
    type === 'Probate Court'
      ? 'probate-court'
      : type === 'County Civil Court at Law'
        ? 'county-civil-court-at-law'
        : 'county-court-at-law';
  return { type, key, n: m[2] ? Number(m[2]) : null };
}

export function txStatutoryQuote(seat: string, county: string, holder: string) {
  return ['County', seat, county, holder, 'Judge'].join(' … ');
}

function normName(s: string): string {
  return words(s)
    .replaceAll('’', "'")
    .replace(/,?\s+(jr|sr|ii|iii|iv|v)\.?$/iu, ' $1')
    .toLowerCase();
}

export type TxStatutoryPendingObservation = {
  readonly county: string;
  readonly seat: string;
  readonly name: string;
  readonly readOn: string;
  readonly vacant?: boolean | undefined;
};

const StatutoryPendingSchema = z.strictObject({
  entries: z.record(
    z.string(),
    z.strictObject({
      county: z.string().min(1).max(100),
      seat: z.string().min(1).max(100),
      name: z.string().min(1).max(200),
      readOn: z.iso.date(),
      vacant: z.boolean().optional(),
    }),
  ),
});

type LiveStatutorySeat =
  | {
      readonly status: 'ok';
      readonly county: string;
      readonly seat: string;
      readonly rawName: string;
      readonly holder: HolderName;
    }
  | {
      readonly status: 'vacant';
      readonly county: string;
      readonly seat: string;
      readonly rawName: string;
    }
  | { readonly status: 'error' };

export type ReconcileTexasStatutoryInput = {
  readonly html: string;
  readonly today: string;
  readonly previous?: readonly DirectoryRow[] | undefined;
  readonly pending?: ReadonlyMap<string, TxStatutoryPendingObservation> | undefined;
};

export type ReconcileTexasStatutoryResult = {
  readonly rows: readonly DirectoryRow[];
  readonly nextPending: Map<string, TxStatutoryPendingObservation>;
  readonly count: number;
  readonly seatErrors: number;
  readonly vacantSeats: number;
  readonly preservedPrevious: number;
};

function seatKeyOf(county: string, seat: string): string {
  return `${county}|${seat}`;
}

/**
 * Parses the live OCA register for statutory county courts (`Court Type = County`,
 * `Title = Judge`, excluding Associate and Visiting judges) and reconciles seat by seat
 * (name by name, never all-or-nothing across a county bench) using either last good stored
 * rows or two agreeing daily reads on distinct dates.
 */
export function reconcileTexasStatutoryJudges(
  input: ReconcileTexasStatutoryInput,
): ReconcileTexasStatutoryResult | null {
  const cells = txJudgeTable(input.html);
  if (!cells) return null;

  const liveBySeat = new Map<string, LiveStatutorySeat>();
  for (const [type, seat, county, name, title] of cells) {
    if (type !== 'County' || title !== 'Judge' || !seat || !txStatutorySeat(seat)) continue;
    if (!county) continue;
    const key = seatKeyOf(county, seat);
    if (name && isTxVacantName(name)) {
      const existing = liveBySeat.get(key);
      if (existing !== undefined) {
        if (existing.status === 'vacant') continue;
        liveBySeat.set(key, { status: 'error' });
        continue;
      }
      liveBySeat.set(key, { status: 'vacant', county, seat, rawName: name });
      continue;
    }
    const holder = name ? txCourtName(name) : null;
    if (!holder || !name) {
      liveBySeat.set(key, { status: 'error' });
      continue;
    }
    const existing = liveBySeat.get(key);
    if (existing !== undefined) {
      if (existing.status === 'ok' && normName(existing.rawName) === normName(name)) {
        continue;
      }
      liveBySeat.set(key, { status: 'error' });
      continue;
    }
    liveBySeat.set(key, { status: 'ok', county, seat, rawName: name, holder });
  }

  const prevBySeat = new Map<string, DirectoryRow>();
  for (const row of input.previous ?? []) {
    if (!row.seat || !txStatutorySeat(row.seat)) continue;
    const key = seatKeyOf(row.unit.name, row.seat);
    if (!prevBySeat.has(key)) prevBySeat.set(key, row);
  }

  const allKeys = new Set<string>([...liveBySeat.keys(), ...prevBySeat.keys()]);
  const rows: DirectoryRow[] = [];
  const nextPending = new Map<string, TxStatutoryPendingObservation>();
  let seatErrors = 0;
  let vacantSeats = 0;
  let preservedPrevious = 0;

  for (const key of [...allKeys].sort()) {
    const live = liveBySeat.get(key);
    const prev = prevBySeat.get(key);

    if (live?.status === 'vacant') {
      vacantSeats += 1;
      const priorPending = input.pending?.get(key);
      if (priorPending?.vacant === true && priorPending.readOn < input.today) {
        // Confirmed vacant on a second equal daily read: drop any stored judge cleanly.
        continue;
      }
      nextPending.set(key, {
        county: live.county,
        seat: live.seat,
        name: live.rawName,
        readOn: priorPending?.vacant === true ? priorPending.readOn : input.today,
        vacant: true,
      });
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    if (live?.status === 'error') {
      seatErrors += 1;
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      const priorPending = input.pending?.get(key);
      if (priorPending !== undefined) nextPending.set(key, priorPending);
      continue;
    }

    if (live === undefined) {
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    const matchesPrevious =
      prev?.holder !== null &&
      prev?.holder !== undefined &&
      normName(prev.holder.full) === normName(live.rawName);
    const priorPending = input.pending?.get(key);
    const matchesTwoDailyReads =
      priorPending !== undefined &&
      priorPending.vacant !== true &&
      priorPending.readOn < input.today &&
      normName(priorPending.name) === normName(live.rawName);

    if (matchesPrevious || matchesTwoDailyReads) {
      rows.push(
        directoryRow({
          directory: TX_STATUTORY,
          unit: { state: 'TX', name: live.county, kind: 'county', county: null },
          holder: live.holder,
          seat: live.seat,
          officeTitle: 'Judge',
          sourceUrl: txDistrictUrl,
          readOn: input.today,
          quote: txStatutoryQuote(live.seat, live.county, live.holder.full),
        }),
      );
      continue;
    }

    // Record first sighting for tomorrow's agreeing daily read and keep any prior stored row.
    nextPending.set(key, {
      county: live.county,
      seat: live.seat,
      name: live.rawName,
      readOn: input.today,
    });
    if (prev !== undefined) {
      rows.push(prev);
      preservedPrevious += 1;
    }
  }

  return {
    rows,
    nextPending,
    count: liveBySeat.size,
    seatErrors,
    vacantSeats,
    preservedPrevious,
  };
}

function holderToDirectoryRow(row: DirectoryHolder): DirectoryRow | null {
  if (!row.name || !row.seat) return null;
  const holder = txCourtName(row.name);
  if (!holder) return null;
  return directoryRow({
    directory: row.directory,
    unit: {
      state: 'TX',
      kind: row.unit_kind ?? 'county',
      name: row.unit_name,
      county: row.unit_county ?? null,
    },
    officeTitle: row.office_title,
    seat: row.seat,
    holder,
    sourceUrl: row.source_url,
    readOn: row.read_on,
    quote: row.quote,
  });
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

async function loadStoredStatutoryRows(ctx: RunContext): Promise<readonly DirectoryRow[]> {
  if (bucketOf(ctx) === undefined) return [];
  const stored = await readRosterState(ctx, 'TX', 'directories', StoredDirectoriesSchema).catch(
    () => null,
  );
  if (!stored) return [];
  return stored.payload.rows
    .filter((r) => r.directory === TX_STATUTORY)
    .map(holderToDirectoryRow)
    .filter((r): r is DirectoryRow => r !== null);
}

async function loadStatutoryPending(
  ctx: RunContext,
): Promise<Map<string, TxStatutoryPendingObservation>> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return new Map();
  const data = await bucket
    .getJson(TX_STATUTORY_PENDING_KEY, StatutoryPendingSchema)
    .catch(() => null);
  return new Map(Object.entries(data?.entries ?? {}));
}

async function saveStatutoryPending(
  ctx: RunContext,
  pending: ReadonlyMap<string, TxStatutoryPendingObservation>,
): Promise<void> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return;
  await bucket
    .putJson(
      TX_STATUTORY_PENDING_KEY,
      { entries: Object.fromEntries(pending.entries()) },
      StatutoryPendingSchema,
    )
    .catch(() => undefined);
}

export type ReadTexasStatutoryOptions = {
  readonly previous?: readonly DirectoryRow[];
  readonly pending?: ReadonlyMap<string, TxStatutoryPendingObservation>;
};

export async function readTexasStatutoryJudges(
  ctx: RunContext,
  options?: ReadTexasStatutoryOptions,
): Promise<DirectoryRead> {
  const directory = TX_STATUTORY,
    url = txDistrictUrl;
  if (!txStatutoryCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const live = await txCourtFile(ctx, url, directory);
  if (live.kind !== 'body') return live;

  const previous = options?.previous ?? (await loadStoredStatutoryRows(ctx));
  const pending = options?.pending ?? (await loadStatutoryPending(ctx));

  const data = reconcileTexasStatutoryJudges({
    html: live.bytes.toString('utf8'),
    today: ctx.today,
    previous,
    pending,
  });
  if (!data || (data.count === 0 && data.rows.length === 0)) {
    return { kind: 'format', directory, url };
  }

  await saveStatutoryPending(ctx, data.nextPending);

  const { rows, droppedContact } = cleanRows(data.rows);
  if (rows.length === 0 && data.nextPending.size === 0) {
    return { kind: 'format', directory, url };
  }
  const totalObserved = Math.max(data.count, rows.length);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalObserved - rows.length)),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
