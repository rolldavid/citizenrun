// County election directories use either a heading above a group of names or a bold
// role in an individual name cell. Only the latter row can inherit an inline role.
import { load } from 'cheerio';
import { iowaCountyRows, iowaTownshipRows } from './ia-county.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';

const counties = [
  ['19001', 'Adair', 'adaircounty.iowa.gov/about/'],
  ['19003', 'Adams', 'adamscounty.iowa.gov/about/'],
  ['19005', 'Allamakee', 'allamakeecountyelections.iowa.gov/'],
  ['19013', 'Black Hawk', 'blackhawkcountyelections.iowa.gov/'],
  ['19015', 'Boone', 'boonecounty.iowa.gov/about/'],
  ['19017', 'Bremer', 'bremercountyelections.iowa.gov/'],
  ['19021', 'Buena Vista', 'bvcountyelections.iowa.gov/'],
  ['19031', 'Cedar', 'elections.cedarcounty.iowa.gov/'],
  ['19033', 'Cerro Gordo', 'cerrogordo.gov/about/'],
  ['19037', 'Chickasaw', 'chickasawcountyelections.iowa.gov/'],
  ['19043', 'Clayton', 'elections.claytoncountyia.gov/'],
  ['19055', 'Delaware', 'delawarecountyelections.iowa.gov/'],
  ['19057', 'Des Moines', 'dmcountyelections.iowa.gov/'],
  ['19069', 'Franklin', 'elections.franklincountyia.gov/'],
  ['19081', 'Hancock', 'elections.hancockcountyia.gov/'],
  ['19095', 'Iowa', 'iowacounty.iowa.gov/about/'],
  ['19097', 'Jackson', 'jacksoncounty.iowa.gov/about/'],
  ['19099', 'Jasper', 'jaspercountyelections.iowa.gov/'],
  ['19105', 'Jones', 'www.jonescountyiowaelections.gov/'],
  ['19107', 'Keokuk', 'keokukcounty.iowa.gov/about/'],
  ['19115', 'Louisa', 'elections.louisacountyia.gov/'],
  ['19117', 'Lucas', 'lucascountyelections.iowa.gov/'],
  ['19119', 'Lyon', 'lyoncounty.iowa.gov/about/'],
  ['19125', 'Marion', 'www.marioncountyiowa.gov/about/'],
  ['19127', 'Marshall', 'elections.marshallcountyia.gov/'],
  ['19131', 'Mitchell', 'mitchellcountyelections.iowa.gov/'],
  ['19139', 'Muscatine', 'www.muscatinecountyiowa.gov/about/'],
  ['19155', 'Pottawattamie', 'www.pottcounty-ia.gov/about/'],
  ['19157', 'Poweshiek', 'poweshiekcounty.iowa.gov/'],
  ['19159', 'Ringgold', 'ringgoldcountyelections.iowa.gov/'],
  ['19161', 'Sac', 'www.saccountyiowa.gov/about/'],
  ['19179', 'Wapello', 'wapellocounty.iowa.gov/'],
  ['19185', 'Wayne', 'waynecountyelections.iowa.gov/'],
  ['19193', 'Woodbury', 'elections.woodburycountyiowa.gov/'],
  ['19195', 'Worth', 'elections.worthcountyiowa.gov/'],
] as const;

// Five additional Iowa county election sites that publish the same shared township template
// (cities and schools for these counties are read by ia-league.ts and ia-clarity-school-boards.ts).
const townshipOnlyCounties = [
  ['19011', 'Benton', 'elections.bentoncountyia.gov/'],
  ['19047', 'Crawford', 'www.crawfordcounty.iowa.gov/about/'],
  ['19123', 'Mahaska', 'elections.mahaskacountyia.gov/'],
  ['19165', 'Shelby', 'shelbycounty.iowa.gov/about/'],
  ['19189', 'Winnebago', 'winnebagocountyiowa.gov/about/'],
] as const;

type IowaKind = 'city' | 'school' | 'county' | 'township';

function makeDirectory(fips: string, county: string, base: string, kind: IowaKind) {
  return {
    key: 'ia-' + fips + '-' + kind + '-officials',
    county,
    fips,
    kind,
    title:
      (kind === 'city'
        ? 'City'
        : kind === 'county'
          ? 'County'
          : kind === 'township'
            ? 'Township'
            : 'School District') +
      ' Elected Officials in ' +
      county +
      ' County, Iowa',
    url:
      'https://' +
      base +
      'elected_officials/' +
      (kind === 'city'
        ? 'city/'
        : kind === 'county'
          ? 'county/'
          : kind === 'township'
            ? 'township/'
            : 'school_board/'),
  };
}

export const iowaDirectories = [
  ...counties.flatMap(([fips, county, base]) =>
    // Hancock lists districts but no school office rows; Delaware has no township page.
    (['city', 'school', 'county', 'township'] as const)
      .filter(
        (kind) =>
          (kind !== 'school' || fips !== '19081') && (kind !== 'township' || fips !== '19055'),
      )
      .map((kind) => makeDirectory(fips, county, base, kind)),
  ),
  ...townshipOnlyCounties.map(([fips, county, base]) =>
    makeDirectory(fips, county, base, 'township'),
  ),
];
type Directory = (typeof iowaDirectories)[number];

// The register states an end year, not an exact expiration day or a start day.
// Iowa Code 376.1, 376.2, 277.1 and 279.1. Stop at the start of the regular election
// month and resume in the new year using only terms from the new cycle.
export function iowaTerm(year: string | null, day: string) {
  const current = Number(day.slice(0, 4));
  const next = current % 2 === 0 ? current + 1 : current;
  return (
    year !== null &&
    /^\d{4}$/.test(year) &&
    day < String(next) + '-11-01' &&
    (Number(year) === next || Number(year) === next + 2)
  );
}

const vacancy =
  /\b(?:student|ex[ -]?officio|nonvoting|non-voting|vacant|vacancy|open|unfilled|pending|resigned|former|deceased|interim|elect|appointed|acting|unknown|none|tbd|contact|mayor|city|council|district|board|trustee|clerk|office|mayoral|ward|seat|director)\b/iu;

const vacancyFillNoteRe = /^(?:Elected|Appointed) to Fill Vacancy\b/iu;
const inlineVacancyNoteRe = /\s*\((?:Elected|Appointed)\s+to\s+Fill\s+Vacancy[^)]*\)\s*$/iu;

export function parseIowaOfficials(html: string, s: Directory, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const $ = load(html);
  const invalid = { kind: 'format', directory, url } as const;
  const city = s.kind === 'city';
  if (
    $('title').length !== 1 ||
    words($('title').text()) !== s.title ||
    $('h1').length !== 1 ||
    !(
      city
        ? /^(?:Elected Officials )?City$/u
        : s.kind === 'county'
          ? /^(?:Elected Officials )?County$/u
          : s.kind === 'township'
            ? /^(?:Elected Officials )?Townships?$/u
            : /^(?:Elected Officials School Board|School District)$/u
    ).test(words($('h1').text())) ||
    !$('.filterDiv').length ||
    !$('.offRow').length
  )
    return invalid;
  if (
    $('a')
      .toArray()
      .some(
        (a) =>
          /\b(?:terms|conditions|use policy)\b/iu.test(words($(a).text())) ||
          /terms|conditions|use.policy/iu.test($(a).attr('href') ?? ''),
      )
  )
    return {
      kind: 'terms_refused',
      directory,
      sentence: 'A published use policy requires review.',
    };
  if (s.kind === 'county') {
    const rows = iowaCountyRows($, s, day);
    return rows
      ? {
          kind: 'ok',
          directory,
          rows,
          counts: countsOf(rows, 1, 0, $('.offRow').length - rows.length),
          refused: [],
          failed: [],
          unreadLines: [],
        }
      : invalid;
  }
  if (s.kind === 'township') {
    const result = iowaTownshipRows($, s, day);
    return result
      ? {
          kind: 'ok',
          directory,
          rows: result.rows,
          counts: countsOf(
            result.rows,
            1,
            result.droppedContact,
            Math.max(0, $('.offRow').length - result.rows.length - result.droppedContact),
          ),
          refused: [],
          failed: [],
          unreadLines: [],
        }
      : invalid;
  }
  const rows: DirectoryRow[] = [];
  const units = new Set<string>();
  for (const el of $('.filterDiv').toArray()) {
    const section = $(el);
    const title = section.children('h2');
    const unitName = words(title.clone().children().remove().end().text());
    if (
      title.length !== 1 ||
      !unitName ||
      units.has(unitName.toLowerCase()) ||
      section.find('.filterDiv').length
    )
      return invalid;
    units.add(unitName.toLowerCase());
    const groups = new Map<string, (DirectoryRow | null)[]>();
    // A separate ward or director-district heading can make a group of five
    // at-large seats only part of a larger governing body.
    const divided = section
      .find('.positionTitle, .offName > b')
      .toArray()
      .some((el) => /\b(?:ward|district|precinct|position|seat)\b/iu.test(words($(el).text())));
    for (const r of section.find('.offRow').toArray()) {
      const tr = $(r),
        name = tr.children('.offInfo').children('.offName');
      const inline = name.children('b');
      const heading = tr.prevAll('.positionTitle').first();
      const role = words((inline.length ? inline : heading).text());
      if (!(city ? role === 'Mayor' || role === 'City Council' : role === 'Board of Directors'))
        continue;
      const group = groups.get(role) ?? [];
      groups.set(role, group);
      const term = tr.children('.offTerm');
      const termText = words(term.clone().children().remove().end().text());
      const year = /^Term Ends: (\d{4})$/u.exec(termText)?.[1] ?? null;
      const fields = name
        .contents()
        .toArray()
        .flatMap((node) => (node.nodeType === 3 && 'data' in node ? [words(node.data)] : []))
        .filter(Boolean);
      const raw = words((fields[0] ?? '').replace(inlineVacancyNoteRe, ''));
      const holder = holderName(raw);
      const atLarge = fields.length === 2 && fields[1] === 'At Large' && role !== 'Mayor';
      const unexpectedNameChildren = name
        .children(':not(b,br)')
        .toArray()
        .some((child) => {
          const el = $(child);
          if (child.tagName === 'a' && el.hasClass('officialInfoDescriptionInfo')) {
            return words(el.text()) !== '';
          }
          if (child.tagName === 'div' && el.hasClass('officialInfoDescription')) {
            return !vacancyFillNoteRe.test(words(el.text()));
          }
          return true;
        });
      if (
        name.length !== 1 ||
        inline.length > 1 ||
        (!inline.length && tr.prevUntil('.positionTitle').not('.offRow').length > 0) ||
        (!inline.length && tr.prevUntil('.positionTitle').find('.offName b').length > 0) ||
        term.children(':not(.termLengthInfo,.termLengthDescription)').length ||
        unexpectedNameChildren ||
        term.length !== 1 ||
        (fields.length !== 1 && !atLarge) ||
        tr.closest('[hidden],[aria-hidden=true]').length ||
        tr.find('[hidden]').length ||
        !iowaTerm(year, day) ||
        !holder ||
        holder.full !== raw ||
        vacancy.test(raw)
      ) {
        group.push(null);
        continue;
      }
      const row = directoryRow({
        directory,
        unit: {
          state: 'IA',
          kind: city ? 'city' : 'school_district',
          name: unitName,
          county: s.county,
        },
        officeTitle: role,
        seat: atLarge ? 'At Large' : null,
        holder,
        termEnd: year,
        quote: [unitName, role, raw, ...(atLarge ? ['At Large'] : []), termText].join(' … '),
        readOn: day,
        sourceUrl: url,
      });
      group.push(rowCarriesContact(row) ? null : row);
    }
    for (const [role, group] of groups) {
      // A ward, director district, mixed term status or oversized pool cannot substantiate
      // an undivided five-seat office. Keep a separately stated mayor independent.
      // Allow mixed At Large and blank seat labels within one group, and restrict short
      // (< 5 card) groups strictly to school boards so partial county council lists never
      // shut out the fuller municipal league directory.
      if (role !== 'Mayor' && divided) continue;
      const size = role === 'Mayor' ? 1 : 5;
      const valid = group.filter((row) => row !== null);
      const allowShort = role === 'Board of Directors';
      const countOk = allowShort
        ? group.length >= 1 && group.length <= size && valid.length === group.length
        : group.length === size && valid.length === size;
      if (countOk && new Set(valid.map((r) => r.holder?.full.toLowerCase())).size === valid.length)
        rows.push(...valid);
    }
  }
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, $('.offRow').length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Stream public records to avoid storing the directory's contact columns. */
export async function readIowaOfficials(ctx: RunContext, s: Directory): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!iowaDirectories.includes(s)) return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IA',
      maxBytes: 2_000_000,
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.finalUrl !== url || result.aborted)
    return { kind: 'fetch_error', directory, url };
  return parseIowaOfficials(new TextDecoder().decode(Buffer.concat(chunks)), s, ctx.today);
}
