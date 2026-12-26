// Texas district judges from the live Office of Court Administration register
// (`card.txcourts.gov/ajrdata.aspx`), reconciled court by court against certified
// Texas election canvass winners, last good stored rows, and two agreeing daily reads.
import { BResultSchema, SafeUrlSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  readRosterState,
  StoredDirectoriesSchema,
  type DirectoryHolder,
} from '../../stages/local/state.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../../stages/shared/office-ref.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { txCourtFile, txCourtName, txDistrictCourtPeriod, txSurnameKey } from './tx-courts.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const TX_DISTRICT = 'tx-oca-district-judges';
export const txDistrictUrl = 'https://card.txcourts.gov/ajrdata.aspx';
export const TX_CANVASS_URL_PREFIX = 'https://results.texas-election.com/';
const TX_DISTRICT_PENDING_KEY = 'pipeline-state/local-rosters/TX/tx-district-pending.json';

// The county pages and OCA use different given names here. Leave these
// seats open until independently verified.
const review = new Set(['48', '67', '96', '236', '366', '401', '471']);

export function txDistrictOrdinal(id: string): string {
  const suffix = /1[123]$/u.test(id)
    ? 'th'
    : id.endsWith('1')
      ? 'st'
      : id.endsWith('2')
        ? 'nd'
        : id.endsWith('3')
          ? 'rd'
          : 'th';
  return id + suffix;
}

export function txDistrictSeatLabel(id: string): string {
  return `${txDistrictOrdinal(id)} District Court`;
}

export function txDistrictId(seat: string) {
  const m = /^([1-9]\d{0,2})(st|nd|rd|th) District Court$/u.exec(seat);
  const id = m?.[1];
  if (!id || review.has(id)) return null;
  return txDistrictOrdinal(id) === id + (m[2] ?? '') ? id : null;
}

export function txDistrictQuote(seat: string, county: string, name: string) {
  return ['District', seat, county, name, 'Judge'].join(' … ');
}

export function txDistrictCanvassQuote(
  seat: string,
  county: string,
  name: string,
  electionDate: string,
) {
  return ['District', seat, county, name, 'Judge', `canvass ${electionDate}`].join(' … ');
}

export function isTxDistrictCanvassUrl(url: string): boolean {
  return url.startsWith(TX_CANVASS_URL_PREFIX) && SafeUrlSchema.safeParse(url).success;
}

export function txJudgeTable(html: string) {
  const $ = load(html),
    tables = $('[id="tblSearchResults"]');
  if (tables.length !== 1) return null;
  const rows: string[][] = [];
  for (const [i, tr] of tables.find('tr').toArray().entries()) {
    const cells = $(tr).children('td');
    if (cells.length !== 8) return null;
    const fields = cells
      .slice(0, 5)
      .toArray()
      .map((cell) => words($(cell).text()));
    if (i === 0) {
      if (fields.join('|') !== 'Court Type|Court|County|Name|Title') return null;
      continue;
    }
    rows.push(fields);
  }
  return rows;
}

export type TxDistrictCanvassWinner = {
  readonly districtId: string;
  readonly electionDate: string;
  /** Date the winner takes office (`YYYY-01-01` following a November general election). */
  readonly termStart: string;
  readonly winnerName: string;
  readonly losers?: readonly string[];
  readonly sourceUrl: string;
  readonly county?: string;
};

export type TxDistrictPendingObservation = {
  readonly seat: string;
  readonly county: string;
  readonly name: string;
  readonly surname: string;
  readonly readOn: string;
};

const PendingObservationSchema = z.strictObject({
  seat: z.string().min(1).max(100),
  county: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  surname: z.string().min(1).max(100),
  readOn: z.iso.date(),
});

const PendingStateSchema = z.strictObject({
  entries: z.record(z.string(), PendingObservationSchema),
});

type LiveCourtEntry =
  | {
      readonly status: 'ok';
      readonly id: string;
      readonly seat: string;
      readonly county: string;
      readonly rawName: string;
      readonly holder: HolderName;
      readonly surname: string;
    }
  | { readonly status: 'error' };

/**
 * Parses live OCA register rows strictly to `Court Type = District` and `Title = Judge`
 * (excluding Associate Judge, Visiting Judge, Senior Judge, etc.). Multi-county rows naming
 * the same judge deduplicate cleanly; conflicting names or unparseable rows error only their
 * single court rather than failing the whole state.
 */
export function txLiveDistrictJudges(html: string): {
  readonly courts: Map<string, LiveCourtEntry>;
  readonly liveCount: number;
} | null {
  const source = txJudgeTable(html);
  if (!source) return null;
  const courts = new Map<string, LiveCourtEntry>();
  for (const fields of source) {
    const [type, seat, county, value, title] = fields;
    if (type !== 'District' || title !== 'Judge' || !seat) continue;
    const id = txDistrictId(seat);
    if (!id) continue;
    const holder = value ? txCourtName(value) : null;
    const surname = holder ? txSurnameKey(holder.full) : null;
    if (!county || !holder || !surname || !value) {
      courts.set(id, { status: 'error' });
      continue;
    }
    const existing = courts.get(id);
    if (existing !== undefined) {
      if (existing.status === 'ok' && existing.surname === surname) {
        continue;
      }
      courts.set(id, { status: 'error' });
      continue;
    }
    courts.set(id, {
      status: 'ok',
      id,
      seat,
      county,
      rawName: value,
      holder,
      surname,
    });
  }
  return { courts, liveCount: courts.size };
}

function parseCanvassHolder(rawName: string): HolderName | null {
  const cleaned = words(rawName).replaceAll('’', "'");
  const strict = txCourtName(cleaned);
  if (strict) return strict;
  const parsed = holderName(cleaned);
  return parsed?.first && parsed.last ? parsed : null;
}

export function txDistrictTermStartForElection(electionDate: string): string | null {
  const match = /^(\d{4})-11-\d{2}$/u.exec(electionDate);
  if (!match?.[1]) return null;
  return `${String(Number(match[1]) + 1)}-01-01`;
}

export type ReconcileTexasDistrictInput = {
  readonly html: string;
  readonly today: string;
  readonly previous?: readonly DirectoryRow[];
  readonly pending?: ReadonlyMap<string, TxDistrictPendingObservation>;
  readonly canvass?: ReadonlyMap<string, TxDistrictCanvassWinner>;
};

export type ReconcileTexasDistrictResult = {
  readonly rows: readonly DirectoryRow[];
  readonly nextPending: Map<string, TxDistrictPendingObservation>;
  readonly courtErrors: number;
  readonly liveCount: number;
  readonly replacedFromCanvass: number;
  readonly preservedPrevious: number;
};

/**
 * Reconciles the live OCA district-court register court by court against:
 *  1) certified Texas election canvass winners (matched by court number + surname so returning
 *     judges with nicknames pass, and replacing beaten/outgoing judges on or after term start),
 *  2) last good stored rows (matched by court number + surname, and preserved per court on any
 *     single-court error or omission), and
 *  3) two agreeing daily reads (matched by court number + surname across distinct dates).
 */
export function reconcileTexasDistrictJudges(
  input: ReconcileTexasDistrictInput,
): ReconcileTexasDistrictResult | null {
  const parsed = txLiveDistrictJudges(input.html);
  if (parsed === null) return null;

  const prevByCourt = new Map<string, DirectoryRow>();
  for (const row of input.previous ?? []) {
    const id = row.seat ? txDistrictId(row.seat) : null;
    if (id !== null && !prevByCourt.has(id)) {
      prevByCourt.set(id, row);
    }
  }

  const allIds = new Set<string>([
    ...parsed.courts.keys(),
    ...prevByCourt.keys(),
    ...(input.canvass?.keys() ?? []),
  ]);

  const rows: DirectoryRow[] = [];
  const nextPending = new Map<string, TxDistrictPendingObservation>();
  let courtErrors = 0;
  let replacedFromCanvass = 0;
  let preservedPrevious = 0;

  for (const id of [...allIds].sort((a, b) => Number(a) - Number(b))) {
    const live = parsed.courts.get(id);
    const prev = prevByCourt.get(id);
    const prevSurname = prev?.holder ? txSurnameKey(prev.holder.full) : null;
    const contest = input.canvass?.get(id);
    const winnerSurname = contest ? txSurnameKey(contest.winnerName) : null;

    if (contest !== undefined && winnerSurname !== null && input.today >= contest.termStart) {
      if (live?.status === 'ok' && live.surname === winnerSurname) {
        rows.push(
          directoryRow({
            directory: TX_DISTRICT,
            unit: { state: 'TX', kind: 'county', name: live.county, county: null },
            officeTitle: 'Judge',
            seat: live.seat,
            holder: live.holder,
            sourceUrl: txDistrictUrl,
            readOn: input.today,
            quote: txDistrictQuote(live.seat, live.county, live.rawName),
          }),
        );
        continue;
      }

      // Live register is late (still listing the beaten/outgoing judge), omitted, or errored:
      // seat the certified canvass winner on or after January 1.
      const winnerHolder = parseCanvassHolder(contest.winnerName);
      const seat = live?.status === 'ok' ? live.seat : (prev?.seat ?? txDistrictSeatLabel(id));
      const county =
        live?.status === 'ok' ? live.county : (prev?.unit.name ?? contest.county ?? null);
      if (winnerHolder && county && isTxDistrictCanvassUrl(contest.sourceUrl)) {
        rows.push(
          directoryRow({
            directory: TX_DISTRICT,
            unit: { state: 'TX', kind: 'county', name: county, county: null },
            officeTitle: 'Judge',
            seat,
            holder: winnerHolder,
            sourceUrl: contest.sourceUrl,
            readOn: input.today,
            quote: txDistrictCanvassQuote(seat, county, winnerHolder.full, contest.electionDate),
          }),
        );
        replacedFromCanvass += 1;
        continue;
      }
      if (prev !== undefined && prevSurname === winnerSurname) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    if (live?.status === 'error') {
      courtErrors += 1;
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      const priorPending = input.pending?.get(id);
      if (priorPending !== undefined) nextPending.set(id, priorPending);
      continue;
    }

    if (live === undefined) {
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    const matchesCanvassWinner = winnerSurname !== null && live.surname === winnerSurname;
    const matchesPrevious = prevSurname !== null && live.surname === prevSurname;
    const priorPending = input.pending?.get(id);
    const matchesTwoDailyReads =
      priorPending !== undefined &&
      priorPending.readOn < input.today &&
      priorPending.surname === live.surname;

    if (matchesCanvassWinner || matchesPrevious || matchesTwoDailyReads) {
      rows.push(
        directoryRow({
          directory: TX_DISTRICT,
          unit: { state: 'TX', kind: 'county', name: live.county, county: null },
          officeTitle: 'Judge',
          seat: live.seat,
          holder: live.holder,
          sourceUrl: txDistrictUrl,
          readOn: input.today,
          quote: txDistrictQuote(live.seat, live.county, live.rawName),
        }),
      );
      continue;
    }

    // First sighting of a new name without canvass or prior confirmation: record for tomorrow's
    // second daily read and keep any last good stored row in the meantime.
    nextPending.set(id, {
      seat: live.seat,
      county: live.county,
      name: live.rawName,
      surname: live.surname,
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
    courtErrors,
    liveCount: parsed.liveCount,
    replacedFromCanvass,
    preservedPrevious,
  };
}

function holderToDirectoryRow(row: DirectoryHolder): DirectoryRow | null {
  if (!row.name || !row.seat) return null;
  const parsed = parseCanvassHolder(row.name);
  if (!parsed) return null;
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
    holder: {
      ...parsed,
      first: row.first,
      middle: row.middle,
      last: row.last,
      suffix: row.suffix,
    },
    sourceUrl: row.source_url,
    readOn: row.read_on,
    quote: row.quote,
  });
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

async function loadStoredDistrictRows(ctx: RunContext): Promise<readonly DirectoryRow[]> {
  if (bucketOf(ctx) === undefined) return [];
  const stored = await readRosterState(ctx, 'TX', 'directories', StoredDirectoriesSchema).catch(
    () => null,
  );
  if (!stored) return [];
  return stored.payload.rows
    .filter((r) => r.directory === TX_DISTRICT)
    .map(holderToDirectoryRow)
    .filter((r): r is DirectoryRow => r !== null);
}

async function loadDistrictPending(
  ctx: RunContext,
): Promise<Map<string, TxDistrictPendingObservation>> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return new Map();
  const data = await bucket.getJson(TX_DISTRICT_PENDING_KEY, PendingStateSchema).catch(() => null);
  return new Map(Object.entries(data?.entries ?? {}));
}

async function saveDistrictPending(
  ctx: RunContext,
  pending: ReadonlyMap<string, TxDistrictPendingObservation>,
): Promise<void> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return;
  await bucket
    .putJson(
      TX_DISTRICT_PENDING_KEY,
      { entries: Object.fromEntries(pending.entries()) },
      PendingStateSchema,
    )
    .catch(() => undefined);
}

async function loadDistrictCanvass(ctx: RunContext): Promise<Map<string, TxDistrictCanvassWinner>> {
  const out = new Map<string, TxDistrictCanvassWinner>();
  if (bucketOf(ctx) === undefined) return out;
  const [refs, results] = await Promise.all([
    loadStageRows(ctx, 's04-expand', 'TX', OFFICE_REFS_FILE, OfficeRefRowSchema).catch(() => null),
    loadStageRows(ctx, 's07-results', 'TX', 'results', BResultSchema).catch(() => null),
  ]);
  if (!refs || !results) return out;

  const districtBySlug = new Map<string, string>();
  for (const ref of refs) {
    const m = /^district-judge-([1-9]\d{0,2})$/u.exec(ref.template_key ?? '');
    if (m?.[1] && !review.has(m[1])) {
      districtBySlug.set(ref.slug, m[1]);
    }
  }

  for (const r of results) {
    if (!r.certified || r.kind !== 'general' || !r.candidates || !r.source_url) continue;
    const districtId = districtBySlug.get(r.office_key);
    if (!districtId) continue;
    const termStart = txDistrictTermStartForElection(r.election_date);
    if (!termStart) continue;
    const winners = r.candidates.filter((c) => c.winner && c.name);
    if (winners.length !== 1 || !winners[0]?.name) continue;
    const existing = out.get(districtId);
    if (existing !== undefined && existing.electionDate >= r.election_date) continue;
    out.set(districtId, {
      districtId,
      electionDate: r.election_date,
      termStart,
      winnerName: winners[0].name,
      losers: r.candidates.filter((c) => !c.winner && c.name).map((c) => c.name),
      sourceUrl: r.source_url,
    });
  }
  return out;
}

export type ReadTexasDistrictOptions = {
  readonly previous?: readonly DirectoryRow[];
  readonly pending?: ReadonlyMap<string, TxDistrictPendingObservation>;
  readonly canvass?: ReadonlyMap<string, TxDistrictCanvassWinner>;
};

export async function readTexasDistrictJudges(
  ctx: RunContext,
  options?: ReadTexasDistrictOptions,
): Promise<DirectoryRead> {
  const directory = TX_DISTRICT,
    url = txDistrictUrl;
  if (!txDistrictCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const live = await txCourtFile(ctx, url, directory);
  if (live.kind !== 'body') return live;

  const previous = options?.previous ?? (await loadStoredDistrictRows(ctx));
  const pending = options?.pending ?? (await loadDistrictPending(ctx));
  const canvass = options?.canvass ?? (await loadDistrictCanvass(ctx));

  const reconciled = reconcileTexasDistrictJudges({
    html: live.bytes.toString('utf8'),
    today: ctx.today,
    previous,
    pending,
    canvass,
  });
  if (!reconciled) return { kind: 'format', directory, url };
  if (reconciled.liveCount === 0 && reconciled.rows.length === 0) {
    return { kind: 'format', directory, url };
  }

  await saveDistrictPending(ctx, reconciled.nextPending);

  const { rows, droppedContact } = cleanRows(reconciled.rows);
  if (rows.length === 0 && reconciled.nextPending.size === 0) {
    return { kind: 'format', directory, url };
  }
  const totalObserved = Math.max(reconciled.liveCount, rows.length);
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
