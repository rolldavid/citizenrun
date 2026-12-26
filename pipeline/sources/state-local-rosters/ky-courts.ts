// Kentucky Court of Justice. Each county page lists judicial divisions and
// the circuit court clerk. Read only those cards, never contact blocks.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { kyCounties, kyStream } from './ky.ts';
import {
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

const root = 'https://www.kycourts.gov/Courts/County-Information/Pages/';
export const KY_COURTS = { key: 'ky-courts', url: root + 'default.aspx' };

// Kentucky Constitution §§ 97, 119: district judges serve 4-year terms (2023-2026 ended
// January 3, 2027; 2027-2030 runs through January 2031), while circuit judges (8-year terms,
// elected 2022) and circuit court clerks (6-year terms, elected 2024) also serve until January 2031.
export const KY_DISTRICT_TERM_END = '2027-01-03';
export const KY_DISTRICT_NEW_TERM_START = '2027-01-04';
export const KY_DISTRICT_HOLD_DAYS = 60;
export const KY_COURT_END = '2031-01-06';
const KY_DISTRICT_BASELINE_KEY = 'pipeline-state/local-rosters/KY/ky-district-baseline.json';

const KyDistrictBaselineSchema = z.strictObject({
  seats: z.record(z.string(), z.string().min(1).max(200)),
});

export type KyCourtKind = 'circuit' | 'district' | 'clerk';
export function kyCourtPeriod(day: string, kind?: KyCourtKind): boolean {
  if (day < '2026-12-20') return false;
  const end = kind === 'district' ? KY_COURT_END : KY_COURT_END;
  return day < end;
}

export type KyDistrictHoldStatus =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

export type KyDistrictHandoverEvidence = {
  /** True when the printed district judge name changed relative to the pre-handover sitting judge. */
  readonly nameChanged?: boolean;
  /** True when the printed district judge matches the certified November winner from KY results. */
  readonly matchesCertifiedWinner?: boolean;
};

/**
 * Evaluates a Kentucky district judge observation across the January 4, 2027 term handover.
 * Reading a page on or after January 4, 2027 does NOT prove the new term on its own because
 * county court pages often remain unedited after the election. Keep the `2027-01-03` term-ended
 * hold until the printed name changes on a post-handover read OR matches the certified November
 * winner from Kentucky election results, or until the 60-day hold expires.
 */
export function kyDistrictHoldStatus(
  readDay: string,
  nowDay: string,
  evidence?: KyDistrictHandoverEvidence,
  holdDays = KY_DISTRICT_HOLD_DAYS,
): KyDistrictHoldStatus {
  if (nowDay < KY_DISTRICT_NEW_TERM_START) {
    return { status: 'current' };
  }
  if (
    evidence?.matchesCertifiedWinner === true ||
    (readDay >= KY_DISTRICT_NEW_TERM_START && evidence?.nameChanged === true)
  ) {
    return { status: 'current' };
  }
  const elapsed =
    (Date.parse(`${nowDay}T00:00:00.000Z`) - Date.parse(`${KY_DISTRICT_TERM_END}T00:00:00.000Z`)) /
    86_400_000;
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays) {
    return { status: 'held', termEndedOn: KY_DISTRICT_TERM_END };
  }
  return { status: 'expired' };
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

/** Loads the persisted pre-handover Kentucky district judge name keys by seat label. */
export async function loadKyDistrictBaseline(ctx: RunContext): Promise<Map<string, string>> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return new Map();
  const data = await bucket
    .getJson(KY_DISTRICT_BASELINE_KEY, KyDistrictBaselineSchema)
    .catch(() => null);
  return new Map(Object.entries(data?.seats ?? {}));
}

async function saveKyDistrictBaseline(
  ctx: RunContext,
  rows: readonly DirectoryRow[],
): Promise<void> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined || ctx.today >= KY_DISTRICT_NEW_TERM_START) return;
  const seats: Record<string, string> = {};
  for (const row of rows) {
    if (!row.seat || !row.holder?.first || !row.holder.last) continue;
    const pos = kyPosition(row.seat);
    if (!pos?.area.startsWith('court-district-')) continue;
    const key = nameKey(row.holder.first, row.holder.last);
    if (key) seats[row.seat] = key;
  }
  if (Object.keys(seats).length === 0) return;
  await bucket
    .putJson(KY_DISTRICT_BASELINE_KEY, { seats }, KyDistrictBaselineSchema)
    .catch(() => undefined);
}
export const kyPages = kyCounties
  .map((n, i) => {
    const label = n === 'Larue' ? 'LaRue' : n;
    return {
      county: n + ' County',
      label,
      fips: String(21001 + 2 * i),
      url: root + label + '.aspx',
    };
  })
  .filter((p) => p.fips !== '21067' && p.fips !== '21111');
export type KyPage = (typeof kyPages)[number];

export function kyPosition(place: string) {
  const match =
    /^([1-9]\d?)(st|nd|rd|th) Judicial (Circuit|District)(?: Division ([1-9]\d?))?$/.exec(place);
  if (!match) return null;
  const n = Number(match[1]);
  const suffix = n >= 11 && n <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  if (suffix !== match[2]) return null;
  const kind = match[3] === 'Circuit' ? 'circuit' : 'district';
  return { area: 'court-' + kind + '-' + String(n), division: match[4] ? Number(match[4]) : null };
}

export function kyCourtFact(
  page: KyPage,
  full: string,
  title: string,
  court: string,
  place: string,
  day: string,
) {
  const clerk = place === 'Circuit Court Clerk';
  let kind: KyCourtKind;
  if (clerk) {
    kind = 'clerk';
    if (!kyCourtPeriod(day, kind) || court !== '' || title !== 'Circuit Court Clerk') return null;
  } else {
    const match = kyPosition(place);
    if (!match) return null;
    const circuit = match.area.startsWith('court-circuit-');
    kind = circuit ? 'circuit' : 'district';
    if (!kyCourtPeriod(day, kind)) return null;
    if (circuit ? !['Family Court', 'Circuit Court'].includes(court) : court !== 'District Court')
      return null;
    if (
      title !== 'Judge' &&
      !(title === 'Chief Judge' && court === 'Family Court') &&
      !(
        circuit
          ? /^(?:Vice[- ])?Chief (?:Regional )?Circuit Judge$/
          : /^(?:Vice[- ])?Chief (?:Regional )?District Judge$/
      ).test(title)
    )
      return null;
  }
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:elect|vacan\w*|deputy|clerk|judge|chief|justice|staff|acting|interim|retir\w*|resigned|deceased|former|pending|office|unknown|unfilled|not|available|tbd|unavailable|contact|open|or|and|senior|assigned|court|temporary|appointed|honorable)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: KY_COURTS.key,
    unit: { kind: 'county', state: 'KY', name: page.county, county: null },
    officeTitle: title,
    bodyName: court || null,
    seat: clerk ? null : place,
    holder: p,
    sourceUrl: page.url,
    readOn: day,
    quote: [page.label, full, title, ...(clerk ? [] : [court, place])].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function kyCourtRows(html: string, page: KyPage, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true }),
    list = $('.card-row');
  if (
    !kyCourtPeriod(day) ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== page.label ||
    list.length !== 1 ||
    !list[0]?.sourceCodeLocation?.endTag ||
    list.find('[hidden],[aria-hidden=true]').length
  )
    return null;
  const rows: DirectoryRow[] = [],
    bad = new Set<string>();
  for (const card of list.find('.media-body').toArray()) {
    const el = $(card),
      h = el.children('h4'),
      name = el.children('h3'),
      location = el.children('p');
    const place = words(location.text()),
      court = words(h.children('.court-name').text()),
      clerk = place === 'Circuit Court Clerk';
    if (court === 'Court of Appeals' || court === 'Supreme Court') continue;
    const area = clerk ? 'clerk' : kyPosition(place)?.area;
    if (
      !area ||
      name.length !== 1 ||
      location.length !== 1 ||
      (clerk ? h.length !== 0 : h.length !== 1) ||
      h.children('.court-name').length !== (clerk ? 0 : 1)
    )
      return null;
    const kind: KyCourtKind = clerk
      ? 'clerk'
      : area.startsWith('court-circuit-')
        ? 'circuit'
        : 'district';
    if (!kyCourtPeriod(day, kind)) continue;
    const title = clerk ? place : words(h.clone().children().remove().end().text());
    const row = kyCourtFact(page, words(name.text()), title, court, place, day);
    if (row) rows.push(row);
    else bad.add(area);
  }
  // A vacancy or ambiguous service on one card invalidates its whole bench.
  return rows.filter((r) => !bad.has(r.seat ? (kyPosition(r.seat)?.area ?? '') : 'clerk'));
}

function published(html: string) {
  const $ = load(html);
  const values = $('select#ddCounty option')
    .toArray()
    .filter((el) => words($(el).text()) === $(el).attr('value'))
    .map((el) => $(el).attr('value'));
  return kyPages.every((p) => values.filter((s) => s === p.label).length === 1);
}

export async function readKyCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = KY_COURTS;
  if (!kyCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const rows: DirectoryRow[] = [],
    failed: string[] = [];
  const stop = Date.now() + 10 * 60 * 1000;
  let errors = 0;
  for (const [i, page] of kyPages.entries()) {
    if (Date.now() >= stop) return { kind: 'deferred', directory };
    const b = await kyStream(ctx, page.url, 650000);
    if (!Buffer.isBuffer(b)) {
      if (!i || b.kind !== 'fetch_error' || ++errors > 2) return readFailure(directory, b);
      failed.push(page.url);
      continue;
    }
    const html = b.toString('utf8');
    if (!i && !published(html)) return { kind: 'format', directory, url };
    const found = kyCourtRows(html, page, ctx.today);
    if (!found?.length) failed.push(page.url);
    else rows.push(...found);
  }
  if (rows.length < 150) return { kind: 'format', directory, url };
  await saveKyDistrictBaseline(ctx, rows);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, kyPages.length, 0, failed.length),
    failed,
    refused: [],
    unreadLines: [],
  };
}
