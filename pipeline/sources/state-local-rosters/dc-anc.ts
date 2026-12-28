import { load } from 'cheerio';
import {
  BOfficeSchema,
  BResultSchema,
  namesShareKey,
  type BOffice,
  type BResult,
} from '@citizenrun/shared';
import { buildContactPoint, type ContactPoint } from '../../contacts/schema.ts';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  StoredDirectoriesSchema,
  readRosterSnapshot,
  readRosterState,
  rosterDue,
  type DirectoryHolder,
  type RosterRead,
  type StoredDirectories,
} from '../../stages/local/state.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { stripTrailingOfficeRole } from './straighten.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const DC_ANC: DirectorySource = {
  key: 'dc-oanc',
  state: 'DC',
  name: 'Advisory Neighborhood Commissions by ward',
  publisher: 'Office of Advisory Neighborhood Commissions',
  url: 'https://oanc.dc.gov/landing-page/ancs-ward',
  hosts: ['oanc.dc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dc.gov/page/terms-and-conditions-use',
    sentence: null,
    readOn: '2026-12-18',
  },
  fields: ['officeTitle', 'seat', 'holder'],
  notes:
    'Extract only the single-member district, commissioner name, and official @anc.dc.gov seat mailbox; never read home addresses or personal phone numbers. Gate each commission after term start on >=80% of changing seats matching certified winners.',
};

/** Start of the 2027-2028 Advisory Neighborhood Commission term (D.C. Code § 1-309.06(b)(1)). */
export const ANC_TERM_START = '2027-01-02';
/** Last day of the prior 2025-2026 Advisory Neighborhood Commission term. */
export const ANC_PRIOR_TERM_END = '2027-01-01';
/** End of the January daily turnover-check window; weekly cadence resumes afterward. */
export const ANC_DAILY_REFRESH_END = '2027-01-31';
/** Certified general election date used to verify new-term commission turnover. */
export const ANC_NOV_2026_ELECTION_DATE = '2026-11-03';
/** Washington city Census jurisdiction key. */
export const DC_CITY_JURISDICTION_KEY = 'census:124214';

// District counts from the municipal template, including its three separate tenth seats.
const counts: Readonly<Record<string, number>> = {
  '1a': 10,
  '1b': 9,
  '1c': 9,
  '1d': 7,
  '1e': 7,
  '2a': 9,
  '2b': 9,
  '2c': 4,
  '2d': 2,
  '2e': 8,
  '2f': 8,
  '2g': 6,
  '3a': 5,
  '3b': 6,
  '3c': 8,
  '3d': 7,
  '3e': 8,
  '3f': 6,
  '34g': 7,
  '4a': 7,
  '4b': 10,
  '4c': 7,
  '4d': 8,
  '4e': 6,
  '5a': 9,
  '5b': 7,
  '5c': 7,
  '5d': 9,
  '5e': 6,
  '5f': 7,
  '6a': 7,
  '6b': 9,
  '6c': 7,
  '6d': 8,
  '6e': 9,
  '68f': 5,
  '7b': 9,
  '7c': 9,
  '7d': 10,
  '7e': 7,
  '7f': 8,
  '8a': 7,
  '8b': 7,
  '8c': 8,
  '8d': 8,
  '8e': 9,
};

export type AncProfile = { readonly id: string; readonly seats: readonly string[] };

export const ancProfiles: readonly AncProfile[] = Object.entries(counts).map(([id, n]) => {
  const prefix = id === '34g' ? '3G' : id === '68f' ? '6/8F' : id.toUpperCase();
  return {
    id,
    seats: Array.from({ length: n }, (_, i) => prefix + String(i + 1).padStart(2, '0')),
  };
});
export const DC_ANC_TERM_END = '2027-01-01';

const ANC_TITLE_PREFIX = 'Advisory Neighborhood Commissioner, Single Member District ';
const profileBySeat = new Map<string, AncProfile>();
const profileByUrl = new Map<string, AncProfile>();

export const ancProfileUrl = (id: string): string => 'https://oanc.dc.gov/anc-profile/anc-' + id;
export const ancCommissionLabel = (id: string): string =>
  'ANC ' + id.toUpperCase().replace(/^(\d)(\d)/u, '$1/$2');

for (const profile of ancProfiles) {
  profileByUrl.set(ancProfileUrl(profile.id), profile);
  for (const seat of profile.seats) {
    profileBySeat.set(seat, profile);
  }
}

export const ancTitle = (seat: string): string => ANC_TITLE_PREFIX + seat;

export const ancSeatFromTitle = (title: string | null | undefined): string | null => {
  if (title === null || title === undefined || !title.startsWith(ANC_TITLE_PREFIX)) return null;
  const seat = title.slice(ANC_TITLE_PREFIX.length).trim();
  return profileBySeat.has(seat) ? seat : null;
};

export const ancProfileOfSeat = (seat: string): AncProfile | undefined => profileBySeat.get(seat);
export const ancProfileOfUrl = (url: string): AncProfile | undefined => profileByUrl.get(url);

/** Active window for the DC ANC reader; post-term-start commissions are gated per commission. */
export const inAncPeriod = (day: string): boolean => day >= '2026-12-18';

/** Daily refresh during the January turnover window (2 Jan through 31 Jan); weekly thereafter. */
export function ancDailyDue(today: string, stored: RosterRead<StoredDirectories> | null): boolean {
  if (today < ANC_TERM_START || today > ANC_DAILY_REFRESH_END) return false;
  const status = stored?.payload.outcomes[DC_ANC.key];
  if (status === undefined) return true;
  if (status === 'refused' || status === 'terms_refused') return false;
  const checked = stored?.payload.attempted_at?.[DC_ANC.key] ?? stored?.read_at;
  return checked === undefined || rosterDue(checked.slice(0, 10), today, 1);
}

export function inAncScope(
  row: {
    readonly unit_kind: string | null;
    readonly seat: string | null;
    readonly office_title: string | null;
    readonly source_url: string;
    readonly read_on: string;
  },
  today: string,
  opts: { readonly held?: boolean; readonly newTermVerified?: boolean } = {},
): boolean {
  const seat = row.seat;
  const profile = seat !== null ? profileBySeat.get(seat) : undefined;
  const validShape =
    seat !== null &&
    profile !== undefined &&
    row.unit_kind === 'city' &&
    row.office_title === ancTitle(seat) &&
    row.source_url === ancProfileUrl(profile.id) &&
    inAncPeriod(row.read_on);
  if (!validShape) return false;
  if (opts.held === true) {
    return row.read_on < ANC_TERM_START && today >= row.read_on;
  }
  if (!inAncPeriod(today) || today < row.read_on) return false;
  if (today >= ANC_TERM_START) {
    return row.read_on >= ANC_TERM_START && opts.newTermVerified === true;
  }
  if (row.read_on >= ANC_TERM_START) return false;
  const age = Date.parse(today) - Date.parse(row.read_on);
  return age >= 0 && age <= 7 * 86400000;
}

// --- Cloudflare email decoding and official seat mailbox extraction ------------------------------

/** Decodes a Cloudflare `data-cfemail` XOR-encoded hex string into plain text, or null if invalid. */
export function decodeCfEmail(hex: string): string | null {
  const trimmed = hex.trim();
  if (trimmed.length < 4 || trimmed.length % 2 !== 0 || !/^[0-9a-f]+$/iu.test(trimmed)) {
    return null;
  }
  const key = Number.parseInt(trimmed.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < trimmed.length; i += 2) {
    out += String.fromCharCode(Number.parseInt(trimmed.slice(i, i + 2), 16) ^ key);
  }
  return out;
}

/**
 * Returns the canonical official `@anc.dc.gov` seat mailbox for a DC ANC single-member district.
 * Cross-ward commission 6/8F uses `8f01@anc.dc.gov` through `8f05@anc.dc.gov`.
 */
export function expectedAncMailbox(seat: string): string | null {
  const normalized = words(seat).toUpperCase();
  if (!profileBySeat.has(normalized)) return null;
  const local = normalized.startsWith('6/8F') ? '8F' + normalized.slice(4) : normalized;
  if (!/^[1-8][A-G](?:0[1-9]|10)$/u.test(local)) return null;
  return `${local.toLowerCase()}@anc.dc.gov`;
}

/**
 * Extracts the official `@anc.dc.gov` seat mailbox from column 4 (`Email`) of an ANC roster row.
 * Decodes Cloudflare `data-cfemail` attributes (and `email-protection#` fragments, `mailto:` links,
 * or plain text) and accepts ONLY an exact match to `expectedAncMailbox(seat)`. Refuses any
 * personal or mismatched email address.
 */
export function extractAncSeatMailbox(emailCellHtml: string, seat: string): string | null {
  const expected = expectedAncMailbox(seat);
  if (expected === null || emailCellHtml.trim() === '') return null;
  const $ = load(`<table><tr><td>${emailCellHtml}</td></tr></table>`);
  const candidates: string[] = [];

  $('[data-cfemail]').each((_, el) => {
    const encoded = $(el).attr('data-cfemail');
    if (encoded !== undefined) {
      const decoded = decodeCfEmail(encoded);
      if (decoded !== null) candidates.push(decoded);
    }
  });

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const cfMatch = /\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/iu.exec(href);
    if (cfMatch?.[1] !== undefined) {
      const decoded = decodeCfEmail(cfMatch[1]);
      if (decoded !== null) candidates.push(decoded);
    }
    const mailtoMatch = /^mailto:([^?\s]+)/iu.exec(href.trim());
    if (mailtoMatch?.[1] !== undefined) {
      try {
        candidates.push(decodeURIComponent(mailtoMatch[1]));
      } catch {
        candidates.push(mailtoMatch[1]);
      }
    }
  });

  const plainText = words($('td').text());
  for (const match of plainText.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/giu)) {
    candidates.push(match[0]);
  }

  for (const candidate of candidates) {
    if (candidate.trim().toLowerCase() === expected) {
      return expected;
    }
  }
  return null;
}

// --- Per-commission new-term turnover gate (>=80% of changing seats) -----------------------------

export type AncPersonName = {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
};

export type AncTurnoverContext = {
  /** Certified November 3, 2026 general/special election winners keyed by SMD code (`1A01`, `6/8F01`). */
  readonly certifiedWinners: ReadonlyMap<string, AncPersonName>;
  /** Pre-January 2 outgoing term holders keyed by SMD code, used to identify changing seats. */
  readonly priorHolders?: ReadonlyMap<string, AncPersonName>;
};

export type AncCommissionTurnoverReason =
  | 'no_certified_winners'
  | 'passed_changing_threshold'
  | 'below_changing_threshold'
  | 'passed_no_change_exact'
  | 'stale_open_seat'
  | 'passed_no_baseline_exact'
  | 'winner_mismatch';

export type AncCommissionTurnoverResult = {
  readonly accepted: boolean;
  readonly reason: AncCommissionTurnoverReason;
  readonly changingSeats: number;
  readonly matchedChangingSeats: number;
  readonly totalWinnerSeats: number;
  readonly matchedWinnerSeats: number;
};

const normToken = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .replace(/[^a-z0-9]/gu, '')
    .trim();

/** Strict first-and-last agreement between a commission roster entry and a certified winner. */
export function ancNamesMatch(a: AncPersonName, b: AncPersonName): boolean {
  if (a.first === null || a.last === null || b.first === null || b.last === null) {
    return false;
  }
  if (!namesShareKey(a, b)) return false;
  if (a.suffix !== null && b.suffix !== null) {
    if (normToken(a.suffix) !== normToken(b.suffix)) return false;
  }
  if (a.middle !== null && b.middle !== null) {
    const ma = normToken(a.middle);
    const mb = normToken(b.middle);
    if (ma !== '' && mb !== '' && ma !== mb) {
      const initialMatches = (ma.length === 1 || mb.length === 1) && ma[0] === mb[0];
      if (!initialMatches) return false;
    }
  }
  return true;
}

/**
 * Indexes certified November 3, 2026 DC ANC election winners by SMD code (`1A01`, `6/8F01`, etc.)
 * from Stage 7 results and office titles.
 */
export function ancCertifiedNov2026WinnersBySeat(
  results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[],
  offices:
    | ReadonlyMap<string, Pick<BOffice, 'title'>>
    | readonly Pick<BOffice, 'slug' | 'source_key' | 'title'>[],
): Map<string, AncPersonName> {
  const titleByKey = new Map<string, string>();
  if (Array.isArray(offices)) {
    for (const office of offices as readonly Pick<BOffice, 'slug' | 'source_key' | 'title'>[]) {
      titleByKey.set(office.slug, office.title);
      titleByKey.set(office.source_key, office.title);
    }
  } else {
    for (const [slug, office] of (
      offices as ReadonlyMap<string, Pick<BOffice, 'title'>>
    ).entries()) {
      titleByKey.set(slug, office.title);
    }
  }

  const bySeat = new Map<string, AncPersonName>();
  for (const result of results) {
    if (
      !result.certified ||
      result.election_date !== ANC_NOV_2026_ELECTION_DATE ||
      (result.kind !== 'general' && result.kind !== 'special') ||
      result.candidates === null
    ) {
      continue;
    }
    const seat = ancSeatFromTitle(titleByKey.get(result.office_key));
    if (seat === null) continue;
    const winners = result.candidates.filter((candidate) => candidate.winner);
    if (winners.length !== 1) continue;
    const winner = winners[0];
    if (winner === undefined) continue;
    const parsed = holderName(winner.name);
    if (parsed === null || parsed.first === null || parsed.last === null) continue;
    bySeat.set(seat, {
      first: parsed.first,
      middle: parsed.middle,
      last: parsed.last,
      suffix: parsed.suffix,
    });
  }
  return bySeat;
}

/**
 * Indexes pre-January 2 outgoing DC ANC holders by SMD code from stored `dc-oanc` directory rows.
 */
export function ancPriorHoldersBySeat(
  rows: readonly Pick<
    DirectoryHolder,
    'directory' | 'seat' | 'first' | 'middle' | 'last' | 'suffix' | 'read_on'
  >[],
): Map<string, AncPersonName> {
  const bySeat = new Map<string, AncPersonName>();
  for (const row of rows) {
    if (
      row.directory !== DC_ANC.key ||
      row.read_on >= ANC_TERM_START ||
      row.seat === null ||
      !profileBySeat.has(row.seat) ||
      row.first === null ||
      row.last === null
    ) {
      continue;
    }
    bySeat.set(row.seat, {
      first: row.first,
      middle: row.middle,
      last: row.last,
      suffix: row.suffix,
    });
  }
  return bySeat;
}

function pageHoldersMap(
  rows:
    | readonly DirectoryRow[]
    | readonly Pick<DirectoryHolder, 'seat' | 'first' | 'middle' | 'last' | 'suffix'>[]
    | ReadonlyMap<string, AncPersonName>,
): ReadonlyMap<string, AncPersonName> {
  if (!Array.isArray(rows)) {
    return rows as ReadonlyMap<string, AncPersonName>;
  }
  const list = rows as readonly (
    DirectoryRow | Pick<DirectoryHolder, 'seat' | 'first' | 'middle' | 'last' | 'suffix'>
  )[];
  const map = new Map<string, AncPersonName>();
  for (const row of list) {
    const seat = row.seat;
    if (seat === null) continue;
    if ('holder' in row) {
      const holder = row.holder;
      if (holder !== null && holder.first !== null && holder.last !== null) {
        map.set(seat, {
          first: holder.first,
          middle: holder.middle,
          last: holder.last,
          suffix: holder.suffix,
        });
      }
    } else if (row.first !== null && row.last !== null) {
      map.set(seat, {
        first: row.first,
        middle: row.middle,
        last: row.last,
        suffix: row.suffix,
      });
    }
  }
  return map;
}

/**
 * Evaluates whether a single commission's profile page reflects the incoming 2027-2028 term:
 * - Requires certified November 2026 winners on file (fails closed otherwise).
 * - When pre-term holders are known, identifies changing seats (certified winner differs from the
 *   outgoing holder, or fills a previously vacant seat) and accepts the commission ONLY when at
 *   least 80% of those changing seats (`matched * 5 >= total * 4`) show the certified winner.
 * - When no seat with a certified winner changed hands, accepts ONLY when every certified winner
 *   matches the page AND no open seat (no certified winner) still lists its outgoing holder.
 * - When no pre-term baseline is available, requires 100% of certified winners to match.
 */
export function evaluateAncCommissionTurnover(
  profile: AncProfile,
  pageRows:
    | readonly DirectoryRow[]
    | readonly Pick<DirectoryHolder, 'seat' | 'first' | 'middle' | 'last' | 'suffix'>[]
    | ReadonlyMap<string, AncPersonName>,
  turnover: AncTurnoverContext | null | undefined,
): AncCommissionTurnoverResult {
  if (turnover === null || turnover === undefined || turnover.certifiedWinners.size === 0) {
    return {
      accepted: false,
      reason: 'no_certified_winners',
      changingSeats: 0,
      matchedChangingSeats: 0,
      totalWinnerSeats: 0,
      matchedWinnerSeats: 0,
    };
  }

  const winnerSeats = profile.seats.filter((seat) => turnover.certifiedWinners.has(seat));
  if (winnerSeats.length === 0) {
    return {
      accepted: false,
      reason: 'no_certified_winners',
      changingSeats: 0,
      matchedChangingSeats: 0,
      totalWinnerSeats: 0,
      matchedWinnerSeats: 0,
    };
  }

  const pageMap = pageHoldersMap(pageRows);
  let matchedWinnerSeats = 0;
  for (const seat of winnerSeats) {
    const winner = turnover.certifiedWinners.get(seat);
    const onPage = pageMap.get(seat);
    if (winner !== undefined && onPage !== undefined && ancNamesMatch(onPage, winner)) {
      matchedWinnerSeats += 1;
    }
  }

  const priorMap = turnover.priorHolders;
  if (priorMap === undefined) {
    const accepted = matchedWinnerSeats === winnerSeats.length;
    return {
      accepted,
      reason: accepted ? 'passed_no_baseline_exact' : 'winner_mismatch',
      changingSeats: winnerSeats.length,
      matchedChangingSeats: matchedWinnerSeats,
      totalWinnerSeats: winnerSeats.length,
      matchedWinnerSeats,
    };
  }

  const changingSeats = winnerSeats.filter((seat) => {
    const winner = turnover.certifiedWinners.get(seat);
    if (winner === undefined) return false;
    const prior = priorMap.get(seat);
    return prior === undefined || !ancNamesMatch(prior, winner);
  });

  if (changingSeats.length > 0) {
    let matchedChangingSeats = 0;
    for (const seat of changingSeats) {
      const winner = turnover.certifiedWinners.get(seat);
      const onPage = pageMap.get(seat);
      if (winner !== undefined && onPage !== undefined && ancNamesMatch(onPage, winner)) {
        matchedChangingSeats += 1;
      }
    }
    const accepted = matchedChangingSeats * 5 >= changingSeats.length * 4;
    return {
      accepted,
      reason: accepted ? 'passed_changing_threshold' : 'below_changing_threshold',
      changingSeats: changingSeats.length,
      matchedChangingSeats,
      totalWinnerSeats: winnerSeats.length,
      matchedWinnerSeats,
    };
  }

  // Zero changing winner seats: every certified winner must match, and no open seat (without a
  // certified winner) may still list its outgoing prior-term holder.
  if (matchedWinnerSeats !== winnerSeats.length) {
    return {
      accepted: false,
      reason: 'winner_mismatch',
      changingSeats: 0,
      matchedChangingSeats: 0,
      totalWinnerSeats: winnerSeats.length,
      matchedWinnerSeats,
    };
  }

  for (const seat of profile.seats) {
    if (turnover.certifiedWinners.has(seat)) continue;
    const prior = priorMap.get(seat);
    const onPage = pageMap.get(seat);
    if (prior !== undefined && onPage !== undefined && ancNamesMatch(onPage, prior)) {
      return {
        accepted: false,
        reason: 'stale_open_seat',
        changingSeats: 0,
        matchedChangingSeats: 0,
        totalWinnerSeats: winnerSeats.length,
        matchedWinnerSeats,
      };
    }
  }

  return {
    accepted: true,
    reason: 'passed_no_change_exact',
    changingSeats: 0,
    matchedChangingSeats: 0,
    totalWinnerSeats: winnerSeats.length,
    matchedWinnerSeats,
  };
}

/**
 * Evaluates all post-term-start `dc-oanc` directory rows per commission and returns the set of
 * commission profile IDs that have passed the >=80% new-term gate.
 */
export function openAncCommissionsFromRows(
  rows: readonly Pick<
    DirectoryHolder,
    'directory' | 'seat' | 'first' | 'middle' | 'last' | 'suffix' | 'read_on'
  >[],
  turnover: AncTurnoverContext | null | undefined,
): ReadonlySet<string> {
  const open = new Set<string>();
  if (turnover === null || turnover === undefined || turnover.certifiedWinners.size === 0) {
    return open;
  }
  const byProfile = new Map<
    string,
    Pick<DirectoryHolder, 'seat' | 'first' | 'middle' | 'last' | 'suffix'>[]
  >();
  for (const row of rows) {
    if (row.directory !== DC_ANC.key || row.read_on < ANC_TERM_START || row.seat === null) {
      continue;
    }
    const profile = profileBySeat.get(row.seat);
    if (profile === undefined) continue;
    const list = byProfile.get(profile.id) ?? [];
    list.push(row);
    byProfile.set(profile.id, list);
  }
  for (const [profileId, commissionRows] of byProfile.entries()) {
    const profile = ancProfiles.find((p) => p.id === profileId);
    if (profile === undefined) continue;
    if (evaluateAncCommissionTurnover(profile, commissionRows, turnover).accepted) {
      open.add(profileId);
    }
  }
  return open;
}

/** Loads DC certified Nov 2026 ANC winners and pre-term baseline holders from stage outputs. */
export async function loadDcAncTurnoverContext(
  ctx: Partial<Pick<RunContext, 'bucket' | 'log'>>,
): Promise<AncTurnoverContext | null> {
  if (ctx.bucket === undefined || ctx.log === undefined) return null;
  const readyCtx = ctx as RunContext;
  const [results, offices, decSnapshot, currentStored] = await Promise.all([
    loadStageRows(readyCtx, 's07-results', 'DC', 'results', BResultSchema),
    loadStageRows(readyCtx, 's04-expand', 'DC', 'offices', BOfficeSchema),
    readRosterSnapshot(readyCtx, '2026-12', 'DC', 'directories', StoredDirectoriesSchema).catch(
      () => null,
    ),
    readRosterState(readyCtx, 'DC', 'directories', StoredDirectoriesSchema).catch(() => null),
  ]);
  if (results === null || offices === null) return null;
  const certifiedWinners = ancCertifiedNov2026WinnersBySeat(results, offices);
  if (certifiedWinners.size === 0) return null;

  const snapshotPrior = ancPriorHoldersBySeat(decSnapshot?.payload.rows ?? []);
  const priorHolders =
    snapshotPrior.size > 0
      ? snapshotPrior
      : ancPriorHoldersBySeat(currentStored?.payload.rows ?? []);

  return {
    certifiedWinners,
    ...(priorHolders.size > 0 ? { priorHolders } : {}),
  };
}

// --- HTML profile parsing (zero-PII: columns 2 Address and 3 Phone are never read) ---------------

type ParsedAncRowCells = {
  readonly seat: string;
  readonly nameCellHtml: string;
  readonly emailCellHtml: string;
};

/**
 * Validates an OANC commission profile page and extracts ONLY column 0 (`SMD`), column 1 (`Name`),
 * and column 4 (`Email`). Columns 2 (`Address`) and 3 (`Phone`) are never read or retained.
 */
function parseAncProfileTable(
  html: string,
  profile: AncProfile,
): readonly ParsedAncRowCells[] | null {
  const $ = load(html);
  const heading = ancCommissionLabel(profile.id);
  const headings = $('h1,h2')
    .toArray()
    .map((e) => words($(e).text()))
    .filter((t) => /^ANC [1-8](?:\/[1-8])?[A-G]$/u.test(t));
  if (!headings.includes(heading) || headings.some((t) => t !== heading)) return null;
  const table = $('table').filter(
    (_, t) => words($(t).find('tr').first().children().first().text()) === 'SMD',
  );
  const [header, ...entries] = table.find('tr').toArray();
  if (table.length !== 1 || !header || entries.length !== profile.seats.length) return null;
  // ANC 5F uses ordinary cells for the same two labelled columns.
  const fields = $(header).children('th,td');
  if (fields.length !== 5 || words(fields.eq(1).text()) !== 'Name') return null;

  const seats = new Set(profile.seats);
  const parsed: ParsedAncRowCells[] = [];
  for (const entry of entries) {
    const cells = $(entry).children('td');
    const seat = words(cells.eq(0).text());
    if (cells.length !== 5 || !seats.delete(seat)) return null;
    parsed.push({
      seat,
      nameCellHtml: cells.eq(1).html() ?? '',
      emailCellHtml: cells.eq(4).html() ?? '',
    });
  }
  return parsed;
}

const ANC_EM_ROLE_RE =
  /^(?:(?:vice|co|assistant|deputy|recording|corresponding|financial|acting|interim)[\s-]+)?(?:chair(?:person|man|woman)?|secretary(?:\s*[/&-]\s*treasurer)?|treasurer|parliamentarian)$/iu;

/**
 * Extracts text and any emphasized officer role (`<em>Chairperson</em>`, `<em>Vice-Chairperson</em>`)
 * from a Name cell while keeping spaces across block/line-break tags so roles are never glued to surnames.
 */
function extractAncNameAndRole(nameCellHtml: string): {
  readonly rawName: string;
  readonly nameText: string;
  readonly emRole: string | null;
} {
  const spaced = nameCellHtml.replace(/<\/?(?:br|div|p|em|i)\b[^>]*>/giu, ' ');
  const rawName = words(load(`<div>${spaced}</div>`)('div').first().text());

  const $ = load(`<div>${nameCellHtml}</div>`);
  const roles: string[] = [];
  $('em,i').each((_, el) => {
    const text = words($(el).text());
    if (ANC_EM_ROLE_RE.test(text)) {
      roles.push(text);
      $(el).remove();
    }
  });
  const withoutEmHtml = ($('div').first().html() ?? '').replace(/<\/?(?:br|div|p)\b[^>]*>/giu, ' ');
  const nameText = words(load(`<div>${withoutEmHtml}</div>`)('div').first().text());
  return {
    rawName,
    nameText: nameText !== '' ? nameText : rawName,
    emRole: roles.length > 0 ? roles.join(', ') : null,
  };
}

function uniqueNames(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const key = (r: DirectoryRow) => r.holder?.full.toLowerCase() ?? '';
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const r of rows) {
    const name = key(r);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return rows.filter((r) => !repeated.has(key(r)));
}

function rowsFromParsedCells(
  cells: readonly ParsedAncRowCells[],
  profile: AncProfile,
  today: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  for (const entry of cells) {
    const { rawName, nameText, emRole } = extractAncNameAndRole(entry.nameCellHtml);
    const stripped = stripTrailingOfficeRole(nameText);
    const name = stripped.name;
    const role = stripped.role ?? emRole;
    if (
      /\b(vacant|vacancy|unknown|office|interim|acting|commissioner|pending|unfilled|appointment|unavailable|election|and|street|avenue|road|resigned|deceased)\b/iu.test(
        name,
      )
    )
      continue;
    const holder = holderName(name);
    if (!holder?.first || !holder.last || holder.full !== name) continue;
    rows.push(
      directoryRow({
        directory: DC_ANC.key,
        unit: { state: 'DC', kind: 'city', name: 'Washington city', county: null },
        officeTitle: ancTitle(entry.seat),
        seat: entry.seat,
        holder,
        ...(role !== null ? { role } : {}),
        sourceUrl: ancProfileUrl(profile.id),
        quote: entry.seat + ' ' + rawName,
        readOn: today,
      }),
    );
  }
  return uniqueNames(cleanRows(rows).rows);
}

/**
 * Parses one OANC commission profile page into PII-free `DirectoryRow` holders.
 * On or after `2027-01-02`, requires `turnover` proof that the commission page passes the
 * per-commission >=80% changing-seats gate; returns `null` when unverified or below threshold.
 */
export function readAncProfile(
  html: string,
  profile: AncProfile,
  today: string,
  turnover?: AncTurnoverContext | null,
): readonly DirectoryRow[] | null {
  if (!inAncPeriod(today)) return null;
  const cells = parseAncProfileTable(html, profile);
  if (cells === null) return null;
  const rows = rowsFromParsedCells(cells, profile, today);
  if (today >= ANC_TERM_START) {
    if (!evaluateAncCommissionTurnover(profile, rows, turnover).accepted) {
      return null;
    }
  }
  return rows;
}

export type AncSeatMailbox = {
  readonly seat: string;
  readonly profileId: string;
  readonly commission: string;
  readonly mailbox: string;
  readonly sourceUrl: string;
  readonly readOn: string;
};

/**
 * Extracts verified official `@anc.dc.gov` seat mailboxes from one OANC commission profile page.
 * Reads ONLY column 0 (`SMD`) and column 4 (`Email`), covering both filled and vacant seats;
 * home addresses, personal phone numbers, and non-`@anc.dc.gov` addresses are never read or emitted.
 */
export function readAncProfileMailboxes(
  html: string,
  profile: AncProfile,
  today: string,
): readonly AncSeatMailbox[] | null {
  if (!inAncPeriod(today)) return null;
  const cells = parseAncProfileTable(html, profile);
  if (cells === null) return null;
  const commission = ancCommissionLabel(profile.id);
  const sourceUrl = ancProfileUrl(profile.id);
  const out: AncSeatMailbox[] = [];
  for (const entry of cells) {
    const mailbox = extractAncSeatMailbox(entry.emailCellHtml, entry.seat);
    if (mailbox === null) continue;
    out.push({
      seat: entry.seat,
      profileId: profile.id,
      commission,
      mailbox,
      sourceUrl,
      readOn: today,
    });
  }
  return out;
}

type AncStreamResult =
  | {
      readonly kind: 'ok';
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
      readonly finalUrl: string;
    }
  | FetchFailure;

const MAX_ANC_PAGE_BYTES = 2_000_000;

/**
 * Streams an OANC commission profile page strictly in memory (`transientStream: true`) so raw
 * HTML containing commissioners' residential addresses and personal phone numbers is never
 * written to the data bucket.
 */
async function streamAncProfilePage(ctx: RunContext, url: string): Promise<AncStreamResult> {
  const parts: Uint8Array[] = [];
  let total = 0;
  let contentType: string | null = null;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'DC',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_ANC_PAGE_BYTES,
    },
    async (body, meta) => {
      contentType = meta.contentType;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_ANC_PAGE_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200 || total > MAX_ANC_PAGE_BYTES) {
    return { kind: 'fetch_error', url };
  }
  return {
    kind: 'ok',
    bytes: Buffer.concat(parts),
    contentType,
    finalUrl: result.finalUrl,
  };
}

/**
 * Fetches all 46 OANC commission pages as transient streams and extracts official `@anc.dc.gov`
 * seat mailboxes without persisting raw HTML to the bucket.
 * Seat mailboxes belong permanently to each single-member district and do not change across terms.
 */
export async function fetchDcAncSeatMailboxes(ctx: RunContext): Promise<readonly AncSeatMailbox[]> {
  if (!inAncPeriod(ctx.today)) return [];
  const mailboxes: AncSeatMailbox[] = [];
  for (const profile of ancProfiles) {
    const page = ancProfileUrl(profile.id);
    const body = await streamAncProfilePage(ctx, page);
    if (body.kind !== 'ok' || body.finalUrl !== page) continue;
    const read = readAncProfileMailboxes(
      decodeHtml(body.bytes, body.contentType),
      profile,
      ctx.today,
    );
    if (read !== null) {
      mailboxes.push(...read);
    }
  }
  return mailboxes;
}

/**
 * Matches extracted DC ANC official seat mailboxes to Washington city single-member district
 * offices and builds validated `office_mailbox` contact points with zero PII in quotes.
 */
export function matchDcAncSeatMailboxes(
  mailboxes: readonly AncSeatMailbox[],
  offices: readonly Pick<
    BOffice,
    'slug' | 'jurisdiction_key' | 'office_type_id' | 'title' | 'placeholder'
  >[],
  opts: { readonly checkedAt: string },
): { readonly contacts: readonly ContactPoint[]; readonly unmatched: number } {
  const officeBySeat = new Map<string, string>();
  for (const office of offices) {
    if (
      office.placeholder ||
      office.jurisdiction_key !== DC_CITY_JURISDICTION_KEY ||
      office.office_type_id !== 'city-council'
    ) {
      continue;
    }
    const seat = ancSeatFromTitle(office.title);
    if (seat !== null && !officeBySeat.has(seat)) {
      officeBySeat.set(seat, office.slug);
    }
  }

  const contacts: ContactPoint[] = [];
  let unmatched = 0;
  for (const entry of mailboxes) {
    const expected = expectedAncMailbox(entry.seat);
    if (expected === null || entry.mailbox.toLowerCase() !== expected) {
      unmatched += 1;
      continue;
    }
    const officeSlug = officeBySeat.get(entry.seat);
    if (officeSlug === undefined) {
      unmatched += 1;
      continue;
    }
    contacts.push(
      buildContactPoint({
        owner_kind: 'office',
        owner_key: officeSlug,
        official_role: null,
        kind: 'office_mailbox',
        value: expected,
        label: 'commission office',
        source_id: DC_ANC.key,
        source_url: entry.sourceUrl,
        quote: `${entry.commission} Single Member District ${entry.seat} office mailbox ${expected}`,
        checked_at: opts.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [DC_ANC.key],
        recipient_title: null,
      }),
    );
  }
  return { contacts, unmatched };
}

export async function readAncDirectoryWithTurnover(
  ctx: RunContext,
  turnoverOverride?: AncTurnoverContext | null,
): Promise<DirectoryRead> {
  const { key: directory, url } = DC_ANC;
  if (!inAncPeriod(ctx.today)) return { kind: 'deferred', directory };

  let turnover: AncTurnoverContext | null = null;
  if (ctx.today >= ANC_TERM_START) {
    turnover =
      turnoverOverride !== undefined ? turnoverOverride : await loadDcAncTurnoverContext(ctx);
    // Fail closed when certified winners are unavailable so stale pages never overwrite winners.
    if (turnover === null || turnover.certifiedWinners.size === 0) {
      return { kind: 'deferred', directory };
    }
  }

  const all: DirectoryRow[] = [],
    failed: string[] = [];
  let parsedPages = 0,
    acceptedDocuments = 0,
    expected = 0;
  for (const profile of ancProfiles) {
    const page = ancProfileUrl(profile.id);
    const body = await streamAncProfilePage(ctx, page);
    if (body.kind !== 'ok') {
      if (body.kind !== 'fetch_error') return readFailure(directory, body);
      failed.push(page);
      continue;
    }
    const cells =
      body.finalUrl === page
        ? parseAncProfileTable(decodeHtml(body.bytes, body.contentType), profile)
        : null;
    if (cells === null) {
      failed.push(page);
      continue;
    }
    parsedPages++;
    const pageRows = rowsFromParsedCells(cells, profile, ctx.today);
    if (ctx.today >= ANC_TERM_START) {
      if (!evaluateAncCommissionTurnover(profile, pageRows, turnover).accepted) {
        continue;
      }
    }
    acceptedDocuments++;
    expected += profile.seats.length;
    for (const row of pageRows) all.push(row);
  }
  if (!parsedPages) return { kind: 'format', directory, url };
  if (ctx.today >= ANC_TERM_START && acceptedDocuments === 0) {
    return { kind: 'deferred', directory };
  }
  const rows = uniqueNames(all);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, acceptedDocuments, 0, Math.max(0, expected - rows.length)),
    refused: [],
    failed,
    unreadLines: [],
  };
}

export async function readAncDirectory(ctx: RunContext): Promise<DirectoryRead> {
  return readAncDirectoryWithTurnover(ctx);
}
