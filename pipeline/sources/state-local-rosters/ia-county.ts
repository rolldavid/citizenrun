import type { CheerioAPI } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import {
  isIowaAppointedTownship,
  normalizeIowaTownshipName,
} from '../../lib/ia-appointed-townships.ts';
import {
  cleanRows,
  directoryRow,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  words,
} from './types.ts';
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

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function validIsoDate(day: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

function parseTownshipEndDate(raw: string): string | null {
  const cleaned = words(raw);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(cleaned)) {
    return validIsoDate(cleaned) ? cleaned : null;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (slash !== null) {
    const [, month, day, year] = slash;
    if (month === undefined || day === undefined || year === undefined) return null;
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return validIsoDate(iso) ? iso : null;
  }
  const named = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/u.exec(cleaned);
  if (named !== null) {
    const [, monthWord, day, year] = named;
    if (monthWord === undefined || day === undefined || year === undefined) return null;
    const month = MONTHS[monthWord.toLowerCase()];
    if (month === undefined) return null;
    const iso = `${year}-${month}-${day.padStart(2, '0')}`;
    return validIsoDate(iso) ? iso : null;
  }
  return null;
}

/**
 * Validates and normalizes an Iowa township officer term end against `day` (Iowa Code §§ 39.8, 39.22).
 * Regular terms run in 4-year even-year cycles ending at the January 2 odd-year turnover
 * (`2027-01-01` / `2026` expires on `2027-01-02`; `2030` / `2031-01-01` begins on `2027-01-02`).
 * Returns the normalized `YYYY` or `YYYY-MM-DD` term end when current on `day`, or `null` otherwise.
 */
export function iowaTownshipTerm(raw: string | null, day: string): string | null {
  if (raw === null || !validIsoDate(day)) return null;
  const cleaned = words(raw);
  if (cleaned === '') return null;
  const nowYear = Number(day.slice(0, 4));
  const md = day.slice(5);
  const [minCycle, maxCycle] =
    nowYear % 2 === 0
      ? [nowYear, nowYear + 2]
      : md <= '01-01'
        ? [nowYear - 1, nowYear + 1]
        : [nowYear + 1, nowYear + 3];
  if (/^\d{4}$/u.test(cleaned)) {
    const endYear = Number(cleaned);
    return endYear === minCycle || endYear === maxCycle ? cleaned : null;
  }
  const iso = parseTownshipEndDate(cleaned);
  if (iso === null || iso < day) return null;
  const endYear = Number(iso.slice(0, 4));
  const endMonth = Number(iso.slice(5, 7));
  const endDay = Number(iso.slice(8, 10));
  let cycleYear: number;
  if (endMonth === 12) {
    cycleYear = endYear;
  } else if (endMonth === 1 && endDay <= 3) {
    cycleYear = endYear - 1;
  } else {
    return null;
  }
  return cycleYear === minCycle || cycleYear === maxCycle ? iso : null;
}

export function iowaTownshipQuote(
  s: Pick<CountySource, 'title'>,
  townshipName: string,
  role: 'Township Trustee' | 'Township Clerk',
  name: string,
  termEnd: string,
): string {
  return [s.title, townshipName + ' Township', role, name, 'Term Ends: ' + termEnd].join(' … ');
}

const PAGE_APPOINTED =
  /(?:\ball\b[^.\n]{0,80}\btownships?\b[^.\n]{0,80}\bappointed\b|\btownship\s+(?:officers?|officials?|trustees?(?:\s+and\s+clerks?)?)\b[^.\n]{0,80}\bare\s+appointed\b)/iu;
const VACANCY_APPOINTED =
  /\bappointed\s+to\s+fill\b|\bto\s+fill\s+(?:a\s+|an\s+)?(?:vacanc|unexpired)|\bvacancies\s+are\s+filled\s+by\s+appointment\b|\(tfv\)/iu;
const SECTION_APPOINTED =
  /(?:^|\b(?:officers?|officials?|trustees?|clerks?|board|township)\b[^.\n]{0,60})\bappointed\b/iu;
const NON_TOWNSHIP_SECTION =
  /\b(?:fire\s+district|benefited|drainage|sanitary|hospital|library|cemetery|water\s+district|school|city\s+of|countywide)\b/iu;
const TOWNSHIP_NON_PERSON =
  /\b(?:vacant|vacancy|open|unfilled|pending|resigned|former|deceased|interim|acting|elect|elected|appointed|appointment|unknown|none|tbd|contact|trustee|clerk|township|board|office|district|supervisor|member|seat|unexpired|term|benefited|fire)\b/iu;

function cleanTownshipHeading(raw: string): string {
  return words(
    raw
      .replace(/\s*[-–—]?\s*\((?:elected|appointed)\)\s*$/iu, '')
      .replace(/\s*[-–—]\s*(?:elected|appointed)\s*$/iu, '')
      .replace(/\s+(?:township|twp\.?)\s*$/iu, ''),
  );
}

function normalizeTownshipRole(raw: string): 'Township Trustee' | 'Township Clerk' | null {
  const cleaned = words(raw);
  if (/^(?:township\s+)?trustees?$/iu.test(cleaned)) return 'Township Trustee';
  if (/^(?:township\s+)?clerk$/iu.test(cleaned)) return 'Township Clerk';
  return null;
}

function pageMarksAllAppointed($: CheerioAPI): boolean {
  const outside = $('body').clone().find('.filterDiv, script, style').remove().end().text();
  for (const sentence of outside.split(/[.\n]+/u)) {
    const text = words(sentence);
    if (!text || VACANCY_APPOINTED.test(text)) continue;
    if (PAGE_APPOINTED.test(text)) return true;
  }
  return false;
}

function sectionMarksAppointed(rawHeading: string, sectionNote: string): boolean {
  if (/\bappointed\b/iu.test(rawHeading) && !VACANCY_APPOINTED.test(rawHeading)) {
    return true;
  }
  for (const sentence of sectionNote.split(/[.\n]+/u)) {
    const text = words(sentence);
    if (!text || VACANCY_APPOINTED.test(text)) continue;
    if (SECTION_APPOINTED.test(text)) return true;
  }
  return false;
}

function hasBareAppointedNote(notes: readonly string[]): boolean {
  return notes.some((note) => /\bappointed\b/iu.test(note) && !VACANCY_APPOINTED.test(note));
}

export function iowaTownshipRows(
  $: CheerioAPI,
  s: CountySource,
  day: string,
): { readonly rows: DirectoryRow[]; readonly droppedContact: number } | null {
  if (!validIsoDate(day)) return null;
  if (pageMarksAllAppointed($)) {
    return { rows: [], droppedContact: 0 };
  }
  const sections = $('.filterDiv').toArray();
  const seenUnits = new Set<string>();
  const rawRows: DirectoryRow[] = [];

  for (const el of sections) {
    const section = $(el);
    const title = section.children('h2');
    const rawHeading = words(title.clone().children().remove().end().text());
    if (title.length !== 1 || !rawHeading || section.find('.filterDiv').length) {
      return null;
    }
    // Skip non-township bodies published inside the township directory (e.g. Chickasaw benefited fire district).
    if (NON_TOWNSHIP_SECTION.test(rawHeading)) continue;

    const unitName = cleanTownshipHeading(rawHeading);
    if (!unitName) return null;
    const normUnit = normalizeIowaTownshipName(unitName);
    if (seenUnits.has(normUnit)) return null;
    seenUnits.add(normUnit);

    const sectionNote = words(
      section.clone().find('h2, .offRow, .positionTitle, script, style').remove().end().text(),
    );
    // Appointed-officer townships (Iowa Code § 39.22(1)) carry zero elected seats and zero holders.
    if (
      isIowaAppointedTownship(s.fips, unitName) ||
      sectionMarksAppointed(rawHeading, sectionNote)
    ) {
      continue;
    }

    const trustees: DirectoryRow[] = [];
    const clerks: DirectoryRow[] = [];
    let bareAppointedRows = 0;
    let totalRoleRows = 0;
    let trusteeOverCapacity = false;
    let clerkOverCapacity = false;

    for (const r of section.find('.offRow').toArray()) {
      const tr = $(r);
      if (
        tr.closest('[hidden],[aria-hidden=true]').length ||
        tr.find('[hidden],[aria-hidden=true]').length
      ) {
        continue;
      }
      // County township pages use both `.offInfo` and `.offInfo4x`; never touch `.offContact`.
      const info = tr.children('.offInfo, .offInfo4x');
      const name = info.children('.offName');
      if (info.length !== 1 || name.length !== 1) continue;

      const inline = name.children('b');
      if (inline.length > 1) continue;
      if (
        !inline.length &&
        (tr.prevUntil('.positionTitle').not('.offRow').length > 0 ||
          tr.prevUntil('.positionTitle').find('.offName b').length > 0)
      ) {
        continue;
      }
      const heading = tr.prevAll('.positionTitle').first();
      const role = normalizeTownshipRole(inline.length ? inline.text() : heading.text());
      if (role === null) continue;
      totalRoleRows += 1;

      const lines: string[] = [];
      for (const node of name.contents().toArray()) {
        if (node.nodeType === 3 && 'data' in node) {
          const text = words(node.data);
          if (text) lines.push(text);
        } else if (
          node.nodeType === 1 &&
          'name' in node &&
          node.name !== 'b' &&
          node.name !== 'br'
        ) {
          const child = $(node);
          if (
            child.is('a[href^="mailto:"], a[href^="tel:"], .offContact') ||
            child.find('a[href^="mailto:"], a[href^="tel:"]').length > 0
          ) {
            continue;
          }
          const text = words(child.text());
          if (text) lines.push(text);
        }
      }
      const rawName = lines[0] ?? '';
      const nameNotes = lines.slice(1);

      const term = tr.children('.offTerm');
      if (term.length !== 1) continue;
      const termText = words(
        term.clone().children('.termLengthInfo, .termLengthDescription').remove().end().text(),
      );
      const termMatch = /^Term\s+Ends:\s*(.+)$/iu.exec(termText);
      const afterLabel = words(termMatch?.[1] ?? '');
      // Separate a trailing appointment note on the term line from the date/year itself.
      const dateMatch =
        /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4}|\d{4})\b(.*)$/u.exec(
          afterLabel,
        );
      const rawDate = dateMatch?.[1] ?? null;
      const termTrail = words(dateMatch?.[2] ?? (termMatch === null ? termText : ''));
      const allNotes = [...nameNotes, ...(termTrail ? [termTrail] : [])];

      if (hasBareAppointedNote(allNotes)) {
        bareAppointedRows += 1;
        continue;
      }

      const holder = holderName(rawName);
      if (
        !holder ||
        holder.full !== rawName ||
        hasUnsafeComma(rawName, holder) ||
        !nameKey(holder.first, holder.last) ||
        TOWNSHIP_NON_PERSON.test(rawName)
      ) {
        continue;
      }

      const termEnd = iowaTownshipTerm(rawDate, day);
      if (termEnd === null) continue;

      const row = directoryRow({
        directory: s.key,
        unit: {
          state: 'IA',
          kind: 'township',
          name: unitName,
          county: s.county,
        },
        officeTitle: role,
        holder,
        termEnd,
        termYears: 4,
        quote: iowaTownshipQuote(s, unitName, role, holder.full, termEnd),
        readOn: day,
        sourceUrl: s.url,
      });

      if (role === 'Township Trustee') {
        trustees.push(row);
        if (trustees.length > 3) trusteeOverCapacity = true;
      } else {
        clerks.push(row);
        if (clerks.length > 1) clerkOverCapacity = true;
      }
    }

    if (totalRoleRows > 0 && bareAppointedRows === totalRoleRows) {
      continue;
    }
    if (
      !trusteeOverCapacity &&
      trustees.length > 0 &&
      new Set(trustees.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null)))
        .size === trustees.length
    ) {
      rawRows.push(...trustees);
    }
    if (!clerkOverCapacity && clerks.length === 1 && clerks[0] !== undefined) {
      rawRows.push(clerks[0]);
    }
  }

  return cleanRows(rawRows);
}
