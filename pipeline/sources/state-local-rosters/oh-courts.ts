// Ohio Judicial Conference's current directory and its 2026 change bulletin.
// Read public role fields only. Keep the two reviewed projections together
// during the election transition, and require review of any changed edition.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const OH_COURTS = {
  key: 'oh-judicial-conference',
  url: 'https://www.ohiojudges.org/directory/ojc-directory/',
  updates: 'https://www.ohiojudges.org/directory/2026-directory-updates/',
};
// Statutory judicial election cycles and term starts matching data/templates/oh/courts.yaml:
// - County courts (CC): 2022/2028 and 2024/2030 cycles (R.C. 1907.13(C)), next turnover 2029-01-01.
// - Municipal courts (MC): odd-year elections only (R.C. 1901.07(A), 1901.08), next turnover 2028-01-01.
// - Probate divisions (P1, R.C. 2101.02): 2026 cycle statewide, terms start February 9, 2027.
// - Courts of Appeals (CA, R.C. 2501.02(B)) and other Common Pleas divisions (CP1-CP5, DR1, J1,
//   R.C. 2301.02/.03): election cycles and term-start dates vary by office (many are mid-term or
//   mixed across staggered seats), so the directory stays open through 2028-12-31 and per-office
//   2027 handovers are evaluated during placement.
function ohCodeStop(code: string): string | null {
  if (code === 'CC') return '2029-01-01';
  if (code === 'MC') return '2028-01-01';
  if (code === 'P1') return '2027-02-09';
  if (/^(?:CA|CP[1-5]|DR1|J1)$/.test(code)) return '2029-01-01';
  return null;
}

export function ohCodeTermEnd(code: string): string | null {
  if (code === 'CC') return '2028-12-31';
  if (code === 'MC') return '2027-12-31';
  if (code === 'P1') return '2027-02-08';
  return null;
}

export function ohCourtPeriod(day: string, code?: string): boolean {
  if (day < '2026-12-21') return false;
  if (code === undefined) return day < '2029-01-01';
  const stop = ohCodeStop(code);
  return stop !== null && day < stop;
}

/** Active judicial term window plus the 60-day post-term-end hold window. */
export function ohCourtHoldPeriod(day: string, code?: string, holdDays = 60): boolean {
  if (ohCourtPeriod(day, code)) return true;
  if (day < '2026-12-21') return false;
  const stop = code === undefined ? '2029-01-01' : ohCodeStop(code);
  if (stop === null) return false;
  const termEnd = code === undefined ? '2028-12-31' : (ohCodeTermEnd(code) ?? '2028-12-31');
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const reviewed = {
  directory: '9f1824e0e796bda88eec4e4817c0c45839e68f7f6032c6375d34dd1cf60bc3d9',
  changes: 'b3a79926e1015e3d3c872fc9df59731740d37a7b027ebd349591247eefcbfd28',
};
function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// The December 9 and 15 updates describe transfers to other courts,
// retirements and future terms. Hold every involved court as a unit.
const transition = new Set([
  'Warren County Court',
  'Warren Co. Common Pleas Court',
  'Vinton County Court',
  'Vinton Co. Probate/Juvenile Court',
]);

export function ohJudge(county: string, court: string, code: string, full: string, day: string) {
  if (
    !ohCourtHoldPeriod(day, code) ||
    transition.has(court) ||
    !/^[A-Za-z]+(?: [A-Za-z]+)* County$/.test(county) ||
    !/^[A-Za-z .-]+(?:Court|Court of Appeals)$/.test(court) ||
    !/^(?:CA|MC|CC|CP[1-5]|J1|DR1|P1)$/.test(code)
  )
    return null;
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:elect|vacan\w*|senior|retir\w*|deceased|assigned|temporary|interim|acting|former|magistrate|appointed|resigned|judge|chief|honorable|court|unknown|pending|contact|office|assistant|staff|tbd)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: OH_COURTS.key,
    unit: { state: 'OH', kind: 'county', name: county, county: null },
    officeTitle: court,
    role: code,
    holder: p,
    readOn: day,
    sourceUrl: OH_COURTS.url,
    quote: 'Hon. ' + full + ' … ' + court + ' … ' + county + ' … ' + code,
  });
  return rowCarriesContact(row) ? null : row;
}

export function ohCourtRows(html: string, updates: string, day: string, expected = reviewed) {
  const $ = load(html),
    u = load(updates);
  const table = $('table'),
    tr = table.find('tr').toArray();
  const changes = u('p')
    .toArray()
    .map((e) => words(u(e).text()))
    .filter(Boolean);
  if (
    !ohCourtHoldPeriod(day) ||
    table.length !== 1 ||
    !tr.length ||
    table.find('[hidden],[aria-hidden=true]').length ||
    !changes.length
  )
    return null;
  const noticeChanged = digest(changes) !== expected.changes;
  // Any updated notice text holds only the counties, districts and courts it names; the rest go on.
  const notice = changes.join(' ').toLowerCase();
  const named = (county: string, court: string) => {
    if (!noticeChanged) return false;
    const countyLow = county.toLowerCase();
    const countyAbbr = county.replace(/ County$/u, ' Co.').toLowerCase();
    const courtLow = court.toLowerCase();
    const districtLow = court.replace(/ Court of Appeals$/u, '').toLowerCase();
    return (
      notice.includes(courtLow) ||
      notice.includes(countyLow) ||
      (countyAbbr !== countyLow && notice.includes(countyAbbr)) ||
      (districtLow !== courtLow && notice.includes(districtLow))
    );
  };
  const [heading, ...body] = tr.map((e) => $(e).children('th,td').toArray());
  if (
    !heading ||
    heading.map((h) => words($(h).text())).join('|') !==
      'Judge Name|Court|Address|Phone & Fax|County|Jurisdiction'
  )
    return null;
  const facts: string[][] = [];
  for (const cells of body) {
    if (cells.length !== 6) return null;
    facts.push([0, 1, 4, 5].map((i) => words($(cells[i]).text())));
  }
  const whole = facts.length >= 600 && new Set(facts.map((f) => f[2])).size === 88;
  if ((digest(facts) !== expected.directory || noticeChanged) && !whole) return null;

  // First pass across the entire table: hold every court sharing a same-name judge,
  // even when one of those rows is held by a notice, transition rule, or term cutoff.
  const excluded = new Set<string>();
  const seen = new Map<string, string>();
  for (const [name = '', court = ''] of facts) {
    if (!name.startsWith('Hon. ')) continue;
    const p = holderName(name.slice(5));
    const id = p && nameKey(p.first, p.last);
    if (!id) continue;
    const prior = seen.get(id);
    if (prior) {
      excluded.add(prior);
      excluded.add(court);
    }
    seen.set(id, court);
  }

  const rows: DirectoryRow[] = [];
  for (const [name = '', court = '', county = '', code = ''] of facts) {
    if (!ohCourtHoldPeriod(day, code)) continue;
    if (named(county, court)) {
      excluded.add(court);
      continue;
    }
    const row = name.startsWith('Hon. ') ? ohJudge(county, court, code, name.slice(5), day) : null;
    const id = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !id) {
      excluded.add(court);
      continue;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.officeTitle && !excluded.has(r.officeTitle));
}

async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'OH',
      maxBytes: 2_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return failureOf(url, response);
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', url } as const;
  return Buffer.concat(chunks).toString('utf8');
}

export async function readOhCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url, updates } = OH_COURTS;
  if (!ohCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const html = await get(ctx, url);
  if (typeof html !== 'string') return readFailure(directory, html);
  const changes = await get(ctx, updates);
  if (typeof changes !== 'string') return readFailure(directory, changes);
  const rows = ohCourtRows(html, changes, ctx.today);
  if (!rows?.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
