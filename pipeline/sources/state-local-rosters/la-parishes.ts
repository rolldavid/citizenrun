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
// The district registers (056_0, 066_0) cover a different set of seats.
export const laCommittees = [
  {
    key: 'la-sos-dpec',
    url: base + '054_0',
    title: 'DPEC Member',
    marker: 'Democrat',
    party: 'democratic',
    label: 'Democratic',
    template: 'parish-executive-committee-at-large',
    type: 'party-committee',
    expiry: '04/03/2028',
  },
  {
    key: 'la-sos-rpec',
    url: base + '064_0',
    title: 'RPEC Member',
    marker: 'Republican',
    party: 'republican',
    label: 'Republican',
    template: 'parish-executive-committee-at-large',
    type: 'party-committee',
    expiry: '04/03/2028',
  },
] as const;
export const laSources = [...laOffices, ...laCommittees] as const;
type Source = (typeof laSources)[number];
// FIPS order, including consolidated governments for file-integrity checks.
// The office templates cover only the regular parishes here.
export const laParishes =
  'Acadia|Allen|Ascension|Assumption|Avoyelles|Beauregard|Bienville|Bossier|Caddo|Calcasieu|Caldwell|Cameron|Catahoula|Claiborne|Concordia|De Soto|East Baton Rouge|East Carroll|East Feliciana|Evangeline|Franklin|Grant|Iberia|Iberville|Jackson|Jefferson|Jefferson Davis|Lafayette|Lafourche|LaSalle|Lincoln|Livingston|Madison|Morehouse|Natchitoches|Orleans|Ouachita|Plaquemines|Pointe Coupee|Rapides|Red River|Richland|Sabine|St. Bernard|St. Charles|St. Helena|St. James|St. John the Baptist|St. Landry|St. Martin|St. Mary|St. Tammany|Tangipahoa|Tensas|Terrebonne|Union|Vermilion|Vernon|Washington|Webster|West Baton Rouge|West Carroll|West Feliciana|Winn'.split(
    '|',
  );
const parishKey = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/\bsaint\s+/gu, 'st ')
    .replace(/\bst\.?\s+/gu, 'st ')
    .replace(/\s+/gu, ' ')
    .trim();
const parishes = new Map(
  laParishes.map((name, i) => [parishKey(name), { name, fips: String(22001 + 2 * i) }]),
);
const parishOf = (raw: string) => {
  const key = parishKey(raw);
  return parishes.get(key === 'desoto' ? 'de soto' : key === 'la salle' ? 'lasalle' : key);
};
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
export function laOfficer(s: Source, evidence: readonly string[], day: string) {
  const committee = 'party' in s;
  if (committee && (evidence[1] !== 'at Large' || evidence.at(-3) !== s.marker)) return null;
  const laPartyRe =
    /^(?:Republican|Democrat(?:ic)?|Independent|No Party|Libertarian|Other|Green)$/iu;
  let printedParty: string | null = null;
  let parts: readonly string[];
  if (committee) {
    parts = evidence.filter((_, i) => i !== 1 && i !== evidence.length - 3);
  } else if (evidence.length >= 6 && laPartyRe.test(evidence.at(-3) ?? '')) {
    printedParty = evidence.at(-3) ?? null;
    parts = evidence.filter((_, i) => i !== evidence.length - 3);
  } else {
    parts = evidence;
  }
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
  if (!parish) return null;
  // R.S. 18:444(G)(2) sets different membership rules in these parishes.
  if (
    committee
      ? ['22051', '22055', '22071'].includes(parish.fips) ||
        (parish.fips === '22017' && s.party === 'democratic')
      : outside.has(parish.fips)
  )
    return null;
  const full = [first, last, suffix].filter(Boolean).join(' ');
  if (
    !/^(?:|Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(suffix) ||
    !/^[\p{L}][\p{L}'’.-]*(?: [\p{L}][\p{L}'’.-]*)*$/u.test(last) ||
    /\b(?:acting|deputy|former|elect|interim|vacant|vacancy|retired|resigned|assistant|temporary|appointed|unknown|pending|sheriff|clerk|assessor|coroner|honorable|office|parish|member|committee|vacancies|tbd)\b/iu.test(
      full,
    )
  )
    return null;
  // The CSV encloses some nicknames in single quotes. Teach the shared
  // parser the punctuation without turning a nickname into a given name.
  // Keep the unmodified source spelling in both the display and proof.
  const parsedName = full.replace(/ ['‘]([\p{L}.-]+)['’] /u, ' "$1" ');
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
    unit: {
      kind: committee ? null : 'county',
      state: 'LA',
      name: committee ? parish.name + ' Parish ' + s.label + ' Party' : parish.name,
      county: null,
    },
    party: committee ? s.marker : printedParty,
    officeTitle: s.title,
    holder,
    termEnd: termEnd(s),
    quote: evidence.filter(Boolean).join(' … '),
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
    ('party' in s ? data.length < 100 || data.length > 400 : data.length < 63 || data.length > 64)
  )
    return bad;
  const grouped = new Map<string, string[][]>();
  for (const cells of data) {
    const parish = parishOf(words(cells[14] ?? ''));
    if (!parish) return bad;
    const group = grouped.get(parish.fips) ?? [];
    group.push(cells);
    grouped.set(parish.fips, group);
  }
  if ('party' in s && grouped.size < 40) return bad;
  const facts = [];
  for (const group of grouped.values()) {
    // Count every raw entry before filtering vacancies or ambiguous people.
    if ('party' in s) {
      if (group.length > 5 || group.some((r) => r[0] !== s.title || r[1] !== 'at Large')) continue;
    } else if (group.length !== 1 || group[0]?.[0] !== s.title || group[0][1] !== '') return bad;
    for (const cells of group) {
      const indices = 'party' in s ? [0, 1, 2, 3, 4, 10, 13, 14] : [0, 2, 3, 4, 10, 13, 14];
      const parts = indices.map((i) => words(cells[i] ?? ''));
      const fact = laOfficer(s, parts, day);
      if (fact) facts.push(fact);
    }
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
  if (!laSources.includes(s) || !laPeriod(s, ctx.today))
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
