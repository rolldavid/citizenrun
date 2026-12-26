// The Judiciary repeats each circuit division in every county it serves.
// Keep the county evidence separate until S09 validates the complete circuit.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { arCounties, arOfficer } from './ar.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const AR_CIRCUITS = {
  key: 'ar-court-circuit-judges',
  url: 'https://arcourts.gov/directories/circuit-judges',
};
// Most circuit judge divisions (105 of 122 seats across all 28 circuits) were on
// the 2026 nonpartisan judicial ballot for six-year terms beginning January 1, 2027
// (Ark. Const. amend. 80, § 16; data/templates/ar/courts.yaml). The three divisions
// modeled separately from the 2024 ballot serve six-year terms through December 31, 2030.
const AR_2024_CIRCUIT_DIVISIONS = new Set([
  'Fourth Judicial Circuit|Division 6',
  'Sixth Judicial Circuit|Division 16',
  'Sixth Judicial Circuit|Division 17',
]);

export function circuitTermEnd(circuit?: string, division?: string): string {
  if (circuit === undefined || division === undefined) return '2030-12-31';
  return AR_2024_CIRCUIT_DIVISIONS.has(circuit + '|' + division) ? '2030-12-31' : '2026-12-31';
}

export function circuitPeriod(day: string, circuit?: string, division?: string) {
  if (day < '2026-12-21') return false;
  if (circuit === undefined || division === undefined) return day < '2031-01-01';
  const stop = AR_2024_CIRCUIT_DIVISIONS.has(circuit + '|' + division)
    ? '2031-01-01'
    : '2027-01-01';
  return day < stop;
}

/** Active circuit term window plus the 60-day post-term-end hold window for saved rows. */
export function circuitHoldPeriod(
  day: string,
  circuit?: string,
  division?: string,
  holdDays = 60,
): boolean {
  if (circuitPeriod(day, circuit, division)) return true;
  if (day < '2026-12-21') return false;
  const termEnd = circuitTermEnd(circuit, division);
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
export function circuitJudge(
  county: string,
  circuit: string,
  division: string,
  full: string,
  day: string,
) {
  if (
    !circuitPeriod(day, circuit, division) ||
    !arCounties.some((c) => c.name === county) ||
    !/^[A-Z][A-Za-z-]+(?: North| East| South| West)? Judicial Circuit$/.test(circuit) ||
    !/^Division (?:[1-9]|1[0-7])$/.test(division) ||
    !/^[\p{L} .’'"-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    // A leading honorific belongs to the label, never to a person's name.
    /^(?:the )?hon(?:orable)?\b/i.test(full) ||
    /\b(?:pro tem|senior|magistrate|special|assigned|emeritus|administrative|alternate|retir\w*|deceased|tbd|staff|candidate|assistant|nominee|bailiff|counsel)\b/iu.test(
      full,
    )
  )
    return null;
  const holder = arOfficer(full);
  if (
    !holder ||
    (full.includes('"') && (!holder.nickname || !/^[^"]+ "[\p{L}.'’-]+" [^"]+$/u.test(full)))
  )
    return null;
  const row = directoryRow({
    directory: AR_CIRCUITS.key,
    unit: { state: 'AR', kind: 'county', name: county, county: null },
    officeTitle: 'Circuit Judge',
    bodyName: circuit,
    seat: division,
    holder,
    readOn: day,
    sourceUrl: AR_CIRCUITS.url,
    quote: ['Circuit Judges', county, 'Hon. ' + full, circuit, division].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}
export function circuitRows(html: string, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const tables = $('table'),
    seen = new Set<string>(),
    rows: DirectoryRow[] = [];
  if (
    !circuitPeriod(day) ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'Circuit Judges' ||
    /\b(?:archiv\w*|former|election|candidate\w*|past|historical|retired|20\d\d)\b/i.test(
      $('title').text(),
    ) ||
    tables.length !== arCounties.length ||
    $('a[href*="page="]').length
  )
    return null;
  for (const table of tables.toArray()) {
    const el = $(table),
      header = el.children('caption'),
      county = words(header.text());
    if (
      !table.sourceCodeLocation?.endTag ||
      header.length !== 1 ||
      seen.has(county) ||
      !arCounties.some((c) => c.name === county) ||
      el.closest('[hidden],[aria-hidden=true]').length ||
      el.children('tbody').length !== 1 ||
      el
        .find('th')
        .toArray()
        .map((h) => words($(h).text()))
        .join('|') !== 'Name|Address|City|Zip Code|Phone|Fax Number|Judicial Circuit|Division'
    )
      return null;
    seen.add(county);
    const entries = el.children('tbody').children('tr').toArray();
    for (const tr of entries) {
      const cells = $(tr).children('td');
      if (
        cells.length !== 8 ||
        !cells.eq(0).hasClass('views-field-title') ||
        !cells.eq(6).hasClass('views-field-field-judicial-circuit') ||
        !cells.eq(7).hasClass('views-field-field-judicial-division')
      )
        return null;
      const name = words(cells.eq(0).text());
      if (
        !name.startsWith('Hon. ') ||
        $(tr).is('[hidden],[aria-hidden=true],.hidden') ||
        $(tr).find('s,del,strike,[hidden],[aria-hidden=true],.hidden').length
      )
        return null;
      const circuit = words(cells.eq(6).text());
      const division = words(cells.eq(7).text());
      const row = circuitJudge(county, circuit, division, name.slice(5), day);
      if (!row) {
        if (!circuitPeriod(day, circuit, division)) continue;
        return null;
      }
      rows.push(row);
    }
    if (!entries.length) return null;
  }
  return rows.length ? rows : null;
}
export async function readCircuitJudges(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = AR_CIRCUITS;
  if (!circuitPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      state: 'AR',
      class: 'adapter',
      transientStream: true,
      maxBytes: 1_500_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const rows = circuitRows(Buffer.concat(chunks).toString('utf8'), ctx.today);
  if (!rows) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
