// California County Central Committee winners from five verified public ElectionStats / Civera v2
// county election archives (Contra Costa, San Joaquin, Sonoma, Marin, and Yolo; Cal. Elec. Code
// § 7200 / § 7400, 4-year terms elected at the March 5, 2024 Presidential Primary).
//
// Core guards:
// - Never reads `is_winner` from Civera CSV rows (it is flagged per voting channel and marks
//   losing candidates in multi-channel contests). Always ranks by summed vote totals via
//   `parseCiveraV2Csv` (which selects canonical vote channels without double-counting totals)
//   and takes the deterministic top `number_seats` (`magnitude`) winners strictly outvoting
//   cutoff ties and unresolved aggregate write-ins.
// - Restricts downloads via office IDs parsed from `/search` `__NEXT_DATA__` so each county
//   downloads only central committee contests.
// - Zero personal contact fields; party committee posts only.
import type { RunContext } from '../../lib/runner.ts';
import {
  CIVERA_PUBLIC_ARCHIVES,
  buildCiveraV2DownloadUrl,
  buildCiveraV2SearchUrl,
  parseCiveraV2Csv,
  parseCiveraV2Events,
  parseCiveraV2OfficeIds,
} from '../state-results/civera-archives.ts';
import type { CiveraArchiveConfig } from '../state-results/civera-archives.ts';
import {
  cleanPartyHolder,
  partyPersonId,
  pickDeterministicWinners,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'ca-contra-costa-civera-central-committee',
  'ca-san-joaquin-civera-central-committee',
  'ca-sonoma-civera-central-committee',
  'ca-marin-civera-central-committee',
  'ca-yolo-civera-central-committee',
] as const;

export type CaCiveraPartyKey = (typeof SOURCE_IDS)[number];

type CaCiveraCountySpec = {
  readonly key: CaCiveraPartyKey;
  readonly tenant: string;
  readonly county: string;
  readonly archive: CiveraArchiveConfig;
};

function requireArchive(tenant: string): CiveraArchiveConfig {
  const found = CIVERA_PUBLIC_ARCHIVES.find((a) => a.tenant === tenant && a.state === 'CA');
  if (!found) {
    throw new Error(`Missing CA Civera archive configuration for tenant ${tenant}`);
  }
  return found;
}

const CONTRA_COSTA_SPEC: CaCiveraCountySpec = {
  key: SOURCE_IDS[0],
  tenant: 'contracostaca',
  county: 'Contra Costa',
  archive: requireArchive('contracostaca'),
};

const SAN_JOAQUIN_SPEC: CaCiveraCountySpec = {
  key: SOURCE_IDS[1],
  tenant: 'sanjoaquinca',
  county: 'San Joaquin',
  archive: requireArchive('sanjoaquinca'),
};

const SONOMA_SPEC: CaCiveraCountySpec = {
  key: SOURCE_IDS[2],
  tenant: 'sonomaca',
  county: 'Sonoma',
  archive: requireArchive('sonomaca'),
};

const MARIN_SPEC: CaCiveraCountySpec = {
  key: SOURCE_IDS[3],
  tenant: 'marinca',
  county: 'Marin',
  archive: requireArchive('marinca'),
};

const YOLO_SPEC: CaCiveraCountySpec = {
  key: SOURCE_IDS[4],
  tenant: 'yoloca',
  county: 'Yolo',
  archive: requireArchive('yoloca'),
};

export const CA_CIVERA_PARTY_SPECS: readonly CaCiveraCountySpec[] = [
  CONTRA_COSTA_SPEC,
  SAN_JOAQUIN_SPEC,
  SONOMA_SPEC,
  MARIN_SPEC,
  YOLO_SPEC,
] as const;

const CENTRAL_COMMITTEE_OFFICE_RE = /\bcentral\s+committee\b/iu;
const PRESIDENTIAL_PRIMARY_DATE = '2024-03-05';
const TERM_START = '2024-03-05';
const TERM_END = '2028-03-07';
const MAX_HTML_BYTES = 2_000_000;
const MAX_CSV_BYTES = 10_000_000;
const SEP = ' … ';

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

function buildSource(spec: CaCiveraCountySpec): DirectorySource {
  const searchUrl = buildCiveraV2SearchUrl(spec.archive);
  return {
    key: spec.key,
    state: 'CA',
    name: `${spec.county} County Central Committee Winners (March 2024 Primary Archive)`,
    publisher: `${spec.county} County Elections`,
    url: searchUrl,
    hosts: [spec.archive.host],
    form: 'csv',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
    fields: [...FIELDS],
    notes: `Official ${spec.county} County ElectionStats v2 archive CSV for March 5, 2024 Presidential Primary County Central Committee contests. Ranks candidates strictly by summed vote totals and number_seats (never using per-channel is_winner), deduplicates total vote channels, and carries zero personal contact fields.`,
  };
}

export const CA_CONTRA_COSTA_CIVERA_CENTRAL_COMMITTEE = buildSource(CONTRA_COSTA_SPEC);
export const CA_SAN_JOAQUIN_CIVERA_CENTRAL_COMMITTEE = buildSource(SAN_JOAQUIN_SPEC);
export const CA_SONOMA_CIVERA_CENTRAL_COMMITTEE = buildSource(SONOMA_SPEC);
export const CA_MARIN_CIVERA_CENTRAL_COMMITTEE = buildSource(MARIN_SPEC);
export const CA_YOLO_CIVERA_CENTRAL_COMMITTEE = buildSource(YOLO_SPEC);

export const CA_CIVERA_PARTY_SOURCES: readonly DirectorySource[] = [
  CA_CONTRA_COSTA_CIVERA_CENTRAL_COMMITTEE,
  CA_SAN_JOAQUIN_CIVERA_CENTRAL_COMMITTEE,
  CA_SONOMA_CIVERA_CENTRAL_COMMITTEE,
  CA_MARIN_CIVERA_CENTRAL_COMMITTEE,
  CA_YOLO_CIVERA_CENTRAL_COMMITTEE,
] as const;

export function caCiveraPartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2024-04-01' && day < '2028-04-01';
}

function normalizeParty(raw: string | null): 'democratic' | 'republican' | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'democratic' || lower === 'democrat') return 'democratic';
  if (lower === 'republican') return 'republican';
  return null;
}

function normalizeSeatLabel(rawDistrict: string | null): string | null {
  if (!rawDistrict) return null;
  const cleaned = words(rawDistrict);
  if (!cleaned) return null;
  if (/^\d{1,2}$/u.test(cleaned)) return `Supervisorial District ${cleaned}`;
  const ord = /^(\d{1,2})(?:st|nd|rd|th)$/iu.exec(cleaned);
  if (ord?.[1]) return `Supervisorial District ${ord[1]}`;
  return cleaned;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses a California county Civera v2 CSV export into County Central Committee `DirectoryRow`
 * records using summed vote totals and `number_seats` (`magnitude`), never `is_winner`.
 */
export function parseCaCiveraCentralCommitteeCsv(
  spec: CaCiveraCountySpec,
  csvText: string,
  sourceUrl: string,
  day: string,
  electionDate: string = PRESIDENTIAL_PRIMARY_DATE,
): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: sourceUrl } as const;
  if (!caCiveraPartyPeriod(day)) return invalid;

  let tallies;
  try {
    tallies = parseCiveraV2Csv(spec.archive, csvText, { date: electionDate });
  } catch {
    return invalid;
  }

  const partyTallies = tallies.filter((t) => CENTRAL_COMMITTEE_OFFICE_RE.test(t.contestName));
  if (partyTallies.length === 0) return invalid;

  type WonSeat = {
    readonly party: 'democratic' | 'republican';
    readonly seat: string;
    readonly contestTitle: string;
    readonly winner: CandidateTally;
  };
  const won: WonSeat[] = [];
  const unreadLines: string[] = [];

  for (const tally of partyTallies) {
    const party =
      normalizeParty(tally.partyText) ??
      (/\bdemocratic\b/iu.test(tally.contestName)
        ? 'democratic'
        : /\brepublican\b/iu.test(tally.contestName)
          ? 'republican'
          : null);
    if (!party) continue;

    const magnitude = tally.magnitude;
    if (magnitude === null || magnitude < 1) continue;

    const seat = normalizeSeatLabel(tally.districtText);
    if (!seat) continue;

    const cands: CandidateTally[] = [];
    for (const c of tally.candidates) {
      const holder = cleanPartyHolder(c.name);
      if (!holder) {
        unreadLines.push(`${tally.contestName} (${seat}) | ${c.name}`);
        continue;
      }
      cands.push({ holder, votes: c.votes, rawName: c.name });
    }

    const picked = pickDeterministicWinners(cands, magnitude, tally.writeInTotal);
    for (const winner of picked) {
      won.push({ party, seat, contestTitle: tally.contestName, winner });
    }
  }

  if (won.length === 0) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of won) {
    const pk = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (seenPeople.has(pk)) duplicatePeople.add(pk);
    seenPeople.add(pk);
  }

  const searchUrl = buildCiveraV2SearchUrl(spec.archive);
  const candidates: DirectoryRow[] = [];
  for (const item of won) {
    if (duplicatePeople.has(`${item.party}|${partyPersonId(item.winner.holder)}`)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'CA',
        kind: null,
        name: `${spec.county} County ${partyLabel} Party`,
        county: `${spec.county} County`,
      },
      officeTitle: 'County Central Committee Member',
      bodyName: `${spec.county} County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: TERM_START,
      termEnd: TERM_END,
      asOf: electionDate,
      bodyPage: searchUrl,
      sourceUrl,
      quote: [
        `${spec.county} County Elections (${electionDate})`,
        `${item.contestTitle} — ${item.seat}`,
        `${item.winner.holder.full} (${String(item.winner.votes)} votes)`,
      ].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.party ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: spec.key,
    rows,
    counts: countsOf(rows, 2, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** Fetches the county's Civera `/search` page and filtered March 2024 Central Committee CSV. */
export async function readCaCiveraCentralCommittee(
  ctx: RunContext,
  spec: CaCiveraCountySpec,
): Promise<DirectoryRead> {
  const searchUrl = buildCiveraV2SearchUrl(spec.archive);
  if (!caCiveraPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: spec.key, url: searchUrl };
  }
  const searchRes = await fetchBody(ctx, searchUrl, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'CA',
  });
  if (searchRes.kind !== 'ok') return readFailure(spec.key, searchRes);

  const html = new TextDecoder('utf-8').decode(searchRes.bytes);
  let eventIds: number[];
  let officeIds: readonly number[];
  try {
    const events = parseCiveraV2Events(spec.key, html);
    eventIds = events.filter((e) => e.date === PRESIDENTIAL_PRIMARY_DATE).map((e) => e.id);
    officeIds = parseCiveraV2OfficeIds(spec.key, html, CENTRAL_COMMITTEE_OFFICE_RE);
  } catch {
    return { kind: 'format', directory: spec.key, url: searchRes.finalUrl };
  }
  if (eventIds.length === 0 || officeIds.length === 0) {
    return { kind: 'not_found', directory: spec.key, url: searchRes.finalUrl };
  }

  const downloadUrl = buildCiveraV2DownloadUrl(spec.archive, { eventIds, officeIds });
  const csvRes = await fetchBody(ctx, downloadUrl, {
    class: 'adapter',
    maxBytes: MAX_CSV_BYTES,
    state: 'CA',
  });
  if (csvRes.kind !== 'ok') return readFailure(spec.key, csvRes);
  const csvText = new TextDecoder('utf-8').decode(csvRes.bytes);
  return parseCaCiveraCentralCommitteeCsv(
    spec,
    csvText,
    csvRes.finalUrl,
    ctx.today,
    PRESIDENTIAL_PRIMARY_DATE,
  );
}
