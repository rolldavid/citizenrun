// Kentucky Court of Justice. Each county page lists judicial divisions and
// the circuit court clerk. Read only those cards, never contact blocks.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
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

/**
 * Evaluates a Kentucky district judge observation across the January 4, 2027 term handover.
 * Fresh reads taken on or after January 4, 2027 reflect the new 4-year term (through Jan 2031).
 * Pre-handover reads stay seated in a 60-day handover hold (`termEndedOn: '2027-01-03'`) until
 * refreshed from the live directory or until the 60-day hold expires.
 */
export function kyDistrictHoldStatus(
  readDay: string,
  nowDay: string,
  holdDays = KY_DISTRICT_HOLD_DAYS,
): KyDistrictHoldStatus {
  if (nowDay < KY_DISTRICT_NEW_TERM_START || readDay >= KY_DISTRICT_NEW_TERM_START) {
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
