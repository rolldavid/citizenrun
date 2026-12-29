import type { CheerioAPI } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { directoryRow, holderName, rowCarriesContact, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

type CountySource = {
  kind?: string;
  key: string;
  county: string;
  fips: string;
  title: string;
  url: string;
};

// Iowa Code §§39.8 and 39.17. The directories label the election year as the
// ending year. Do not make it a date or promote an incoming official in November.
// County terms begin January 2; hold January 1 before accepting the next cycle.
const officers = new Map([
  ['Auditor', { type: 'county-clerk', template: 'county-auditor', first: 1976 }],
  ['Sheriff', { type: 'sheriff', template: 'sheriff', first: 1976 }],
  ['Treasurer', { type: 'county-treasurer', template: 'county-treasurer', first: 1974 }],
  ['Recorder', { type: 'county-row-other', template: 'county-recorder', first: 1974 }],
  ['Attorney', { type: 'district-attorney', template: 'county-attorney', first: 1974 }],
]);
const countywide = 'Countywide Elected Officials';

function extension(s: CountySource, role: string) {
  // §§176A.4–5. Pottawattamie's two districts do not match a single county.
  if (s.kind === 'university') return s.fips !== '19155' && role === 'Extension Council';
  return (
    s.fips !== '19155' &&
    ['', ' Co.', ' County'].some((label) =>
      [' Agricultural Extension', ' Agricultural Extension Council', ' Extension Council'].some(
        (suffix) => role === s.county + label + suffix,
      ),
    )
  );
}

// Iowa Code §161A.5(2). The Department confirms the five-seat structure
// and split county at https://costshare.iowaagriculture.gov/swcdlocations.
// An undated list on the Department site cannot establish an individual term.
function soil(s: CountySource, role: string) {
  return (
    s.kind === 'county' &&
    s.fips !== '19155' &&
    ['', ' Co.', ' County'].some((label) =>
      [
        ' Soil and Water',
        ' Soil & Water',
        ' Soil and Water Conservation',
        ' Soil & Water Conservation',
        ' Soil and Water Conservation District',
        ' Soil & Water Conservation District',
      ].some((suffix) => role === s.county + label + suffix),
    )
  );
}

export function countyRule(s: CountySource, role: string, year: string, day: string) {
  const now = Number(day.slice(0, 4));
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day ||
    !/^\d{4}$/u.test(year)
  )
    return null;
  const cycle = now + (now % 2),
    end = Number(year);
  // Terms begin on 2 January. A page that still prints the year just past keeps its names until
  // 1 March; stage 9 marks them as past their term.
  const justEnded = now % 2 === 1 && end === now - 1 && day.slice(5) < '03-02';
  if (
    end !== cycle &&
    !justEnded &&
    (end !== cycle + 2 || (now % 2 === 1 && day.slice(5) < '01-02'))
  )
    return null;
  const single = officers.get(role);
  if (s.kind !== 'university' && single && (end - single.first) % 4 === 0)
    return { ...single, title: role, seats: 1 };
  if (soil(s, role))
    return {
      template: 'soil-and-water-conservation-district-commissioners',
      type: 'soil-water-conservation-board',
      title: 'Commissioners',
      seats: 5,
    };
  if (!extension(s, role)) return null;
  return {
    template: 'county-agricultural-extension-council',
    type: 'special-district-other',
    title: 'Agricultural Extension Council',
    seats: 9,
  };
}

export function countyQuote(s: CountySource, role: string, name: string, end: string) {
  return [
    s.title,
    ...(officers.has(role) ? [countywide] : []),
    role,
    name,
    'Term Ends: ' + end,
    'Term Length: 4 Years',
  ].join(' … ');
}

// §§161A.5 and 176A.7. Require an intact, staggered roster. A partial set of plausible
// names must not mask expired, incoming or duplicated seats.
export function countyBalance(years: readonly (string | null)[], seats = 9) {
  const groups = new Set(years);
  return (
    (seats === 9 || seats === 5) &&
    years.length === seats &&
    groups.size === 2 &&
    !groups.has(null) &&
    [Math.floor(seats / 2), Math.ceil(seats / 2)].includes(
      years.filter((y) => y === years[0]).length,
    )
  );
}

export function iowaCountyRows($: CheerioAPI, s: CountySource, day: string): DirectoryRow[] | null {
  const sections = $('.filterDiv')
    .toArray()
    .map((el) => $(el));
  const title = (section: (typeof sections)[number]) =>
    words(section.children('h2').clone().children().remove().end().text());
  const elected = sections.filter((section) => title(section) === countywide);
  if (elected.length !== 1) return null;
  const councils = sections.filter((section) => extension(s, title(section)));
  const soilBoards = sections.filter((section) => soil(s, title(section)));
  const grouped = new Map<string, (DirectoryRow | null)[]>();
  for (const section of [
    ...elected,
    ...(councils.length === 1 ? councils : []),
    ...(soilBoards.length === 1 ? soilBoards : []),
  ]) {
    const label = title(section),
      single = label === countywide;
    if (
      section.children('h2').length !== 1 ||
      section.find('.filterDiv').length ||
      (!single && section.find('.positionTitle').length)
    )
      continue;
    for (const el of section.find('.offRow').toArray()) {
      const tr = $(el),
        name = tr.children('.offInfo').children('.offName'),
        inline = name.children('b');
      const role = single ? words(inline.text()) : label;
      if (single && !officers.has(role)) continue;
      const group = grouped.get(role) ?? [];
      grouped.set(role, group);
      group.push(null);
      const term = tr.children('.offTerm');
      const end = /^Term Ends: (\d{4})$/u.exec(
        words(term.clone().children().remove().end().text()),
      )?.[1];
      const party = name.children('span.officialParty');
      if (
        !end ||
        !countyRule(s, role, end, day) ||
        name.length !== 1 ||
        inline.length !== (single ? 1 : 0) ||
        term.length !== 1 ||
        term.children('.termLengthDescription').length !== 1 ||
        words(term.children('.termLengthDescription').text()) !== 'Term Length: 4 Years' ||
        term.children(':not(a.termLengthInfo,div.termLengthDescription)').length ||
        name.children(':not(b,br,span.officialParty)').length ||
        party.children().length ||
        inline.children(':not(a)').length ||
        inline.children().length > 1 ||
        // Some county offices add a separate icon link after the literal role.
        inline.children().children(':not(i:empty)').length ||
        inline.children().children().length > 1 ||
        party.length > 1 ||
        (party.length &&
          (!single ||
            !/^[DR]$/u.test(words(party.text())) ||
            !party.hasClass('officialParty' + words(party.text())))) ||
        tr.closest('[hidden],[aria-hidden=true]').length ||
        tr.find('[hidden],[aria-hidden=true]').length
      )
        continue;
      const fields = name
        .contents()
        .toArray()
        .flatMap((n) => (n.nodeType === 3 && 'data' in n ? [words(n.data)] : []))
        .filter(Boolean);
      const raw = fields[0] ?? '',
        holder = holderName(raw);
      if (
        fields.length !== 1 ||
        !holder ||
        holder.full !== raw ||
        !nameKey(holder.first, holder.last) ||
        /\b(?:vacant|vacancy|open|unfilled|pending|resigned|former|deceased|interim|acting|elect|elected|appointed|appointment|unknown|none|tbd|contact|sheriff|auditor|treasurer|attorney|recorder|deputy|supervisor|district|county|board|office|extension|member|seat|township|commissioner|alternate|assistant|unexpired|term)\b/iu.test(
          raw,
        )
      )
        continue;
      const row = directoryRow({
        directory: s.key,
        unit: soil(s, role)
          ? { state: 'IA', kind: 'special_district', name: role, county: s.county }
          : { state: 'IA', kind: 'county', name: s.county + ' County', county: s.county },
        officeTitle: role,
        holder,
        termEnd: end,
        termYears: 4,
        quote: countyQuote(s, role, raw, end),
        readOn: day,
        sourceUrl: s.url,
      });
      if (!rowCarriesContact(row)) group[group.length - 1] = row;
    }
  }
  const rows: DirectoryRow[] = [];
  for (const [role, group] of grouped) {
    const valid = group.filter((r) => r !== null);
    if (
      group.length !== valid.length ||
      new Set(valid.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null))).size !==
        group.length
    )
      continue;
    if (
      officers.has(role)
        ? group.length === 1
        : countyBalance(
            valid.map((row) => row.termEnd),
            soil(s, role) ? 5 : 9,
          )
    )
      rows.push(...valid);
  }
  return rows;
}
