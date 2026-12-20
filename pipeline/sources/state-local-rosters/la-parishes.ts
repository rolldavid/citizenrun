// The Office tab of Elected Officials exports one current roster per title.
// No candidate inquiry, history, contact or demographic data are retained.
import { nameKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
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

const base = 'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=';
export const laOffices = [
  {
    key: 'la-sos-sheriff',
    url: base + '225_0',
    title: 'Sheriff',
    template: 'sheriff',
    type: 'sheriff',
    expiry: '06/30/2028',
  },
  {
    key: 'la-sos-clerk',
    url: base + '230_0',
    title: 'Clerk of Court',
    template: 'clerk-of-court',
    type: 'county-clerk',
    expiry: '06/30/2028',
  },
  {
    key: 'la-sos-assessor',
    url: base + '235_0',
    title: 'Assessor',
    template: 'assessor',
    type: 'county-assessor',
    expiry: '12/31/2028',
  },
  {
    key: 'la-sos-coroner',
    url: base + '240_0',
    title: 'Coroner',
    template: 'coroner',
    type: 'county-row-other',
    expiry: '03/26/2028',
  },
] as const;
type Source = (typeof laOffices)[number];
// FIPS order, including consolidated governments for file-integrity checks.
// The office templates cover only the regular parishes here.
export const laParishes =
  'Acadia|Allen|Ascension|Assumption|Avoyelles|Beauregard|Bienville|Bossier|Caddo|Calcasieu|Caldwell|Cameron|Catahoula|Claiborne|Concordia|De Soto|East Baton Rouge|East Carroll|East Feliciana|Evangeline|Franklin|Grant|Iberia|Iberville|Jackson|Jefferson|Jefferson Davis|Lafayette|Lafourche|LaSalle|Lincoln|Livingston|Madison|Morehouse|Natchitoches|Orleans|Ouachita|Plaquemines|Pointe Coupee|Rapides|Red River|Richland|Sabine|St. Bernard|St. Charles|St. Helena|St. James|St. John the Baptist|St. Landry|St. Martin|St. Mary|St. Tammany|Tangipahoa|Tensas|Terrebonne|Union|Vermilion|Vernon|Washington|Webster|West Baton Rouge|West Carroll|West Feliciana|Winn'.split(
    '|',
  );
const parishes = new Map(
  laParishes.map((name, i) => [name.toLowerCase(), { name, fips: String(22001 + 2 * i) }]),
);
const parishOf = (raw: string) =>
  parishes.get(raw.toLowerCase() === 'desoto' ? 'de soto' : raw.toLowerCase());
const outside = new Set(['22033', '22055', '22071', '22109']);
const header =
  'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,City,State,Zip,Phone,Party,Race,Gender,ExpDate,Parish'.split(
    ',',
  );
function termEnd(s: Source) {
  const [m, d, y] = s.expiry.split('/');
  return [y, m, d].join('-');
}
export function laPeriod(s: Source, today: string) {
  return today >= '2026-12-20' && today <= termEnd(s);
}
// Validate the expiry actually printed on this row against the reviewed
// regular cycle. No start dates or missing expirations are inferred.
export function laOfficer(s: Source, parts: readonly string[], day: string) {
  const [title, first, last] = parts;
  const suffix = parts.length === 6 ? parts[3] : '';
  const expiry = parts.at(-2),
    area = parts.at(-1);
  if (
    (parts.length !== 6 && parts.length !== 5) ||
    title !== s.title ||
    !first ||
    !last ||
    suffix === undefined ||
    !area ||
    expiry !== s.expiry ||
    !laPeriod(s, day)
  )
    return null;
  const parish = parishOf(area);
  if (!parish || outside.has(parish.fips)) return null;
  const full = [first, last, suffix].filter(Boolean).join(' ');
  if (
    !/^(?:|Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(suffix) ||
    !/^\p{Lu}[\p{L}'’.-]+$/u.test(last) ||
    /\b(?:acting|deputy|former|elect|interim|vacant|vacancy|retired|resigned|assistant|temporary|appointed|unknown|pending|sheriff|clerk|assessor|coroner|honorable|office|parish|tbd)\b/iu.test(
      full,
    )
  )
    return null;
  // The CSV encloses some nicknames in single quotes. Teach the shared
  // parser the punctuation without turning a nickname into a given name.
  // Keep the unmodified source spelling in both the display and proof.
  const parsedName = full.replace(/ '([\p{L}.-]+)' /u, ' "$1" ');
  const parsed = holderName(parsedName);
  if (
    !parsed?.first ||
    parsed.full !== parsedName ||
    parsed.last !== last ||
    !nameKey(parsed.first, parsed.last)
  )
    return null;
  const holder = { ...parsed, full };
  const row = directoryRow({
    directory: s.key,
    sourceUrl: s.url,
    readOn: day,
    unit: { kind: 'county', state: 'LA', name: parish.name, county: null },
    officeTitle: s.title,
    holder,
    termEnd: termEnd(s),
    quote: parts.filter(Boolean).join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, parish };
}
export function parseLaOfficials(s: Source, csv: string, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const bad = { kind: 'format', directory, url } as const;
  if (!laPeriod(s, day)) return bad;
  let data: string[][];
  try {
    data = parse(csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      max_record_size: 4096,
    });
  } catch {
    return bad;
  }
  const labels = data.shift();
  if (
    !labels ||
    labels.length !== header.length ||
    header.some((v, i) => v !== labels[i]) ||
    data.length < 63 ||
    data.length > 64
  )
    return bad;
  const seen = new Set<string>();
  const facts = [];
  for (const cells of data) {
    const [title, description, first, last, suffix] = cells;
    const expiry = cells[13],
      area = cells[14];
    const parish = parishOf(words(area ?? ''));
    if (!parish || seen.has(parish.fips) || title !== s.title || description !== '') return bad;
    seen.add(parish.fips);
    const fact = laOfficer(
      s,
      [title, first ?? '', last ?? '', suffix ?? '', expiry ?? '', area ?? ''].map(words),
      day,
    );
    if (fact) facts.push(fact);
  }
  const names = facts.map(({ holder: h }) => nameKey(h.first, h.last));
  const rows: DirectoryRow[] = facts
    .filter((_, i) => names.indexOf(names[i] ?? null) === names.lastIndexOf(names[i] ?? null))
    .map((f) => f.row);
  if (!rows.length) return bad;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, data.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export async function readLaOfficials(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!laOffices.includes(s) || !laPeriod(s, ctx.today))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'LA',
      maxBytes: 64_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseLaOfficials(s, Buffer.concat(chunks).toString('utf8'), ctx.today);
}
