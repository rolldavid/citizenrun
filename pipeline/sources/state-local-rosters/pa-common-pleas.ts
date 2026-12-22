// The statewide printable roster includes the judicial district number
// and reporting county together. Only the bold judge heading is evidence.
// Never read the contact column, address lines or a name in a vacancy note.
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

export const PA_PLEAS = {
  key: 'pa-common-pleas',
  url: 'https://www.pacourts.us/courts/courts-of-common-pleas/common-pleas-judges/print-view',
};
// Review before the next judicial election. No service dates inferred.
export const paPleasPeriod = (day: string) => day >= '2026-12-20' && day < '2027-11-01';

// https://www.pacourts.us/courts/courts-of-common-pleas/judicial-districts
// 42 Pa.C.S. §901. A shared district may print a judge in both counties.
const countyCodes = new Set(
  'Adams-51 Allegheny-05 Armstrong-33 Beaver-36 Bedford-57 Berks-23 Blair-24 Bradford-42 Bucks-07 Butler-50 Cambria-47 Cameron-59 Carbon-56 Centre-49 Chester-15 Clarion-18 Clearfield-46 Clinton-25 Columbia-26 Crawford-30 Cumberland-09 Dauphin-12 Delaware-32 Elk-59 Erie-06 Fayette-14 Forest-37 Franklin-39 Fulton-39 Greene-13 Huntingdon-20 Indiana-40 Jefferson-54 Juniata-41 Lackawanna-45 Lancaster-02 Lawrence-53 Lebanon-52 Lehigh-31 Luzerne-11 Lycoming-29 McKean-48 Mercer-35 Mifflin-58 Monroe-43 Montgomery-38 Montour-26 Northampton-03 Northumberland-08 Perry-41 Philadelphia-01 Pike-60 Potter-55 Schuylkill-21 Snyder-17 Somerset-16 Sullivan-44 Susquehanna-34 Tioga-04 Union-17 Venango-28 Warren-37 Washington-27 Wayne-22 Westmoreland-10 Wyoming-44 York-19'.split(
    ' ',
  ),
);
const division =
  /^(?:Administrative Judge|Court of Common Pleas|Common Pleas Court) - (?:(?:Trial|Civil|Criminal|Family|Orphans?['’]?s? Court|Orphans?['’]?s?) Division|Family Division, (?:Juvenile|Adult) Section)$/;
export function paPleasMember(county: string, district: string, heading: string, day: string) {
  if (!paPleasPeriod(day) || !countyCodes.has(county + '-' + district)) return null;
  const parts = heading.split('Honorable ');
  const role = parts[0]?.trim() ?? '',
    full = parts[1] ?? '';
  if (
    parts.length !== 2 ||
    (role !== '' && role !== 'President Judge' && !division.test(role)) ||
    (role ? role + ' ' : '') + 'Honorable ' + full !== heading ||
    !/^[\p{L} .’'"“”-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:senior|assigned|retir\w*|emeritus|vacan\w*|prior|acting|temporary|former|deceased|departed|resigned|replaced|pending|judge|counsel|administrative|court|district|president|honorable|office|staff|tbd|unknown|contact|candidate|elect)\b/iu.test(
      full,
    )
  )
    return null;
  const holder = holderName(full);
  if (!holder?.first || !holder.last || !nameKey(holder.first, holder.last) || holder.full !== full)
    return null;
  const row = directoryRow({
    directory: PA_PLEAS.key,
    unit: { state: 'PA', name: county, kind: 'county', county: null },
    officeTitle: 'Common Pleas Judges',
    seat: district,
    role: role || null,
    holder,
    sourceUrl: PA_PLEAS.url,
    readOn: day,
    quote: ['Common Pleas Judges', county + ' County ' + district, heading].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function paPleasRows(html: string, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const table = $('table');
  if (
    !paPleasPeriod(day) ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'Common Pleas Judges' ||
    table.length !== 1 ||
    !table[0]?.sourceCodeLocation?.endTag ||
    table
      .find('th')
      .map((_, el) => words($(el).text()))
      .get()
      .join('|') !== 'County|Name & Address|Contact' ||
    table.find('tbody').length !== 1
  )
    return null;
  const rows: DirectoryRow[] = [];
  const districts = new Set<string>();
  const source = table.find('tbody tr');
  for (const e of source.toArray()) {
    const cells = $(e).children('td'),
      header = cells.eq(1).children('strong');
    if (
      cells.length !== 3 ||
      !e.sourceCodeLocation?.endTag ||
      header.length !== 1 ||
      header.children().length ||
      $(e).find('[hidden],[aria-hidden=true]').length
    )
      return null;
    const text = words(cells.eq(0).text());
    const pair = /^([A-Za-z]+) County (\d{2})$/.exec(text);
    if (!pair?.[1] || !pair[2] || !countyCodes.has(pair[1] + '-' + pair[2])) continue;
    districts.add(pair[2]);
    const row = paPleasMember(pair[1], pair[2], words(header.text()), day);
    if (row) rows.push(row);
  }
  return { rows, unread: source.length - rows.length, districts: districts.size };
}

export async function readPaPleas(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = PA_PLEAS;
  if (!paPleasPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      maxBytes: 1_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return readFailure(directory, failureOf(url, res));
  if (res.status !== 200 || res.aborted || res.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const result = paPleasRows(Buffer.concat(chunks).toString('utf8'), ctx.today);
  if (!result || result.districts !== 60 || result.rows.length < 400 || result.rows.length > 500)
    return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows: result.rows,
    counts: countsOf(result.rows, 1, 0, result.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
