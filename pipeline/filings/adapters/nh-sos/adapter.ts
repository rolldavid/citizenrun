// The New Hampshire Secretary of State's candidate lists (see `layout.ts`): each part is one list's
// text layer without the address columns, labelled with its election and which list it is
// (`General Election November 3, 2026: candidate list`, `State Primary September 8, 2026:
// cumulative filings`, `State Primary September 8, 2026: winners`). Offices, counties and districts
// are headings above the candidates; a candidate's row has a name and a party. Only the name, the
// party and the headings are read; the domicile is never read into a variable that leaves `parse`.
//
// The general election's winners list and the officeholder rosters are results, not filings, and
// are not read here. The hosts refuse the pipeline, so the adapter makes no request.
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError } from '../../types.ts';
import type {
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';
import { resolveOffice } from './contest-map.ts';
import { COLUMN_SLACK, combineNhParts, nhBodyParts } from './layout.ts';
import type { BodyRow } from './layout.ts';
import { NH_LIST_STATUS } from './status-map.ts';
import type { NhList } from './status-map.ts';

export { NH_LIST_STATUS };
export type { NhList };

export const NH_SOS_SOURCE_ID = 'nh-sos';
export const NH_STATE = 'NH';

/** The ten counties, as the lists' county headings name them. */
export const NH_COUNTIES: readonly string[] = [
  'Belknap',
  'Carroll',
  'Cheshire',
  'Coos',
  'Grafton',
  'Hillsborough',
  'Merrimack',
  'Rockingham',
  'Strafford',
  'Sullivan',
];

/** How an office's rows are scoped: the state, a numbered state district, a county's district, or a county. */
type Scope = 'state' | 'state_district' | 'county_district' | 'county';

type Office = { readonly text: string; readonly scope: Scope };

/** The offices the lists head, by their heading in lower case. */
const OFFICES: ReadonlyMap<string, Office> = new Map<string, Office>([
  ['governor', { text: 'Governor', scope: 'state' }],
  ['united states senator', { text: 'United States Senator', scope: 'state' }],
  ['representative in congress', { text: 'Representative in Congress', scope: 'state_district' }],
  ['executive councilor', { text: 'Executive Councilor', scope: 'state_district' }],
  ['state senator', { text: 'State Senator', scope: 'state_district' }],
  ['state representative', { text: 'State Representative', scope: 'county_district' }],
  [
    'delegate to the state convention',
    { text: 'Delegate to the State Convention', scope: 'county_district' },
  ],
  ['sheriff', { text: 'Sheriff', scope: 'county' }],
  ['county attorney', { text: 'County Attorney', scope: 'county' }],
  ['county treasurer', { text: 'County Treasurer', scope: 'county' }],
  ['register of deeds', { text: 'Register of Deeds', scope: 'county' }],
  ['register of probate', { text: 'Register of Probate', scope: 'county' }],
]);

const COMMISSIONER: Office = { text: 'County Commissioner', scope: 'county' };

const COUNTY_HEADING = new RegExp(`^(${NH_COUNTIES.join('|')})(?: county)?$`, 'iu');
const DISTRICT_HEADING = /^district (\d{1,2})(?:(?:st|nd|rd|th) ([a-z]+))?$/iu;
const COMMISSIONER_HEADING =
  /^county commissioner(?:,? (\d{1,2})(?:st|nd|rd|th) district| district (\d{1,2}))?$/iu;
const RUNNING = /^(printed on\b|page \d+ of \d+$)/iu;
const LABEL = /^(.*\S)\s*:\s*(candidate list|cumulative filings|winners)$/iu;

type Heading =
  | { readonly kind: 'county'; readonly county: string }
  | { readonly kind: 'district'; readonly district: string }
  | { readonly kind: 'office'; readonly office: Office; readonly district: string | null };

/** A heading row's meaning; null when the text is no heading the lists use. */
export function nhHeading(text: string): Heading | null {
  const county = COUNTY_HEADING.exec(text);
  if (county !== null) {
    const name = (county[1] ?? '').toLowerCase();
    return { kind: 'county', county: name.charAt(0).toUpperCase() + name.slice(1) };
  }
  const district = DISTRICT_HEADING.exec(text);
  if (district !== null) {
    return { kind: 'district', district: `District ${String(Number(district[1]))}` };
  }
  const commissioner = COMMISSIONER_HEADING.exec(text);
  if (commissioner !== null) {
    const number = commissioner[1] ?? commissioner[2];
    return {
      kind: 'office',
      office: COMMISSIONER,
      district: number === undefined ? null : `District ${String(Number(number))}`,
    };
  }
  const office = OFFICES.get(text.toLowerCase());
  return office === undefined ? null : { kind: 'office', office, district: null };
}

/** The list and election a part's label names; null when it names no list or election, or the general's winners. */
export function nhListOfLabel(
  label: string,
): { list: NhList; date: string; kind: ElectionKind } | null {
  const match = LABEL.exec(label.trim());
  if (match === null) {
    return null;
  }
  const election = electionOfLabel(match[1] ?? '');
  const list = (match[2] ?? '').toLowerCase() as NhList;
  if (election === null || (list === 'winners' && election.kind !== 'primary')) {
    return null;
  }
  return { list, date: election.date, kind: election.kind };
}

/** The office, county and district text of a candidate under these headings; null when they do not place one. */
export function nhOfficeText(
  office: Office,
  county: string | null,
  district: string | null,
): { office: string; district: string | null; jurisdiction: string | null } | null {
  switch (office.scope) {
    case 'state':
      return { office: office.text, district: null, jurisdiction: null };
    case 'state_district':
      return district === null
        ? null
        : { office: `${office.text} ${district}`, district, jurisdiction: null };
    case 'county_district':
      return county === null || district === null
        ? null
        : {
            office: `${office.text}, ${county} County ${district}`,
            district: `${county} County ${district}`,
            jurisdiction: null,
          };
    case 'county':
      return county === null
        ? null
        : {
            office: `${office.text}, ${county} County${district === null ? '' : ` ${district}`}`,
            district,
            jurisdiction: `${county} County`,
          };
  }
}

/** A row's name, domicile and party texts by its page's columns. */
function rowTexts(row: BodyRow): { name: string; domicile: boolean; party: string } {
  const { columns, cells } = row;
  const join = (test: (x: number) => boolean): string =>
    cells
      .filter((cell) => test(cell.x))
      .map((cell) => cell.text)
      .join(' ')
      .trim();
  return {
    name: join((x) => x < columns.domicile - COLUMN_SLACK),
    domicile: join((x) => x >= columns.domicile - COLUMN_SLACK && x < columns.party) !== '',
    party: join((x) => x >= columns.party - COLUMN_SLACK),
  };
}

/** A wrapped name's second line: a few words, no digit. */
function continuesName(text: string): boolean {
  return !/\d/u.test(text) && text.split(' ').length <= 4;
}

type Pending = {
  name: string;
  readonly party: string;
  readonly office: Office | null;
  readonly county: string | null;
  readonly district: string | null;
};

/** The order of the statuses the lists give: a winner had filed; a later list's status stands. */
const STATUS_RANK: Readonly<Partial<Record<CandidacyStatusFromFiling, number>>> = {
  filed: 0,
  on_ballot: 1,
  advanced: 2,
};

function allCapitals(name: string): boolean {
  return name === name.toUpperCase();
}

/**
 * One candidacy from two rows of one office, election and name (without case); null when they
 * differ in anything but the name's case, the status or the party. The name keeps its case where a
 * list wrote it so; the higher status stands, with its list's address; two parties' nominations of
 * one candidate become one row with both labels, as the state's rosters write it (`REP/DEM`).
 */
export function mergeCandidacy(
  earlier: ParsedFiling,
  earlierLabel: string,
  later: ParsedFiling,
  laterLabel: string,
): { filing: ParsedFiling; label: string } | null {
  const a = earlier.row;
  const b = later.row;
  const rankA = STATUS_RANK[a.status];
  const rankB = STATUS_RANK[b.status];
  if (
    rankA === undefined ||
    rankB === undefined ||
    earlier.electionKind !== later.electionKind ||
    a.office_text !== b.office_text ||
    a.district_text !== b.district_text ||
    a.jurisdiction_text !== b.jurisdiction_text ||
    a.election_date !== b.election_date
  ) {
    return null;
  }
  const labels = earlierLabel.split('/');
  let label = earlierLabel;
  if (!labels.includes(laterLabel)) {
    // Another party's nomination is a second label only on one list (the same status).
    if (rankA !== rankB) {
      return null;
    }
    label = `${earlierLabel}/${laterLabel}`;
  }
  const named = allCapitals(a.name) && !allCapitals(b.name) ? b : a;
  const stands = rankB > rankA ? b : a;
  const row: AllowedFilingRow = {
    ...a,
    name: named.name,
    first_name: named.first_name,
    middle_name: named.middle_name,
    last_name: named.last_name,
    suffix: named.suffix,
    party: label === earlierLabel ? a.party : filingParty(label),
    status: stands.status,
    source_url: stands.source_url,
  };
  return { filing: { ...earlier, row }, label };
}

/** Pure: the combined body of the lists' text layers to allow-listed rows. */
export function parseNhLists(raw: Uint8Array, ctx?: ParseContext): ParseResult {
  const parts = nhBodyParts(raw);
  let errors = 0;
  const partyLabels = new Set<string>();
  const seen = new Map<string, { index: number; label: string }>();
  const rows: ParsedFiling[] = [];
  const unverified = new Set<number>();

  for (const part of parts) {
    const list = nhListOfLabel(part.label);
    let sourceUrl: string | null;
    try {
      sourceUrl = new URL(part.url).href;
    } catch {
      sourceUrl = null;
    }
    let office: Office | null = null;
    let county: string | null = null;
    let district: string | null = null;
    let pending: Pending | null = null;
    let houseCounty = false;
    let verified = true;

    const flush = (): void => {
      const candidate = pending;
      pending = null;
      if (candidate === null) {
        return;
      }
      partyLabels.add(candidate.party);
      const placed =
        candidate.office === null
          ? null
          : nhOfficeText(candidate.office, candidate.county, candidate.district);
      if (list === null || sourceUrl === null || placed === null) {
        errors += 1;
        return;
      }
      const row: AllowedFilingRow = {
        name: candidate.name,
        ...nameParts(candidate.name, 'first_last'),
        office_text: placed.office,
        district_text: placed.district,
        jurisdiction_text: placed.jurisdiction,
        party: filingParty(candidate.party),
        filed_on: null,
        status: NH_LIST_STATUS[list.list],
        election_date: list.date,
        source_url: sourceUrl,
      };
      const read: ParsedFiling = { row, electionKind: list.kind, officeHint: null, facts: [] };
      // One candidacy per office and election: the winners list writes names in capitals, so the
      // lists are matched on the name without case.
      const key = filingKey({
        state: NH_STATE,
        source: NH_SOS_SOURCE_ID,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name.toLowerCase(),
      });
      const before = seen.get(key);
      // Keep the original fields, but withhold the hint if any list has conflicting headings.
      if (!verified) unverified.add(before?.index ?? rows.length);
      const earlier = before === undefined ? undefined : rows[before.index];
      if (before === undefined || earlier === undefined) {
        seen.set(key, { index: rows.length, label: candidate.party });
        rows.push(read);
        return;
      }
      const merged = mergeCandidacy(earlier, before.label, read, candidate.party);
      if (merged === null) {
        errors += 1;
        return;
      }
      partyLabels.add(merged.label);
      rows[before.index] = merged.filing;
      seen.set(key, { index: before.index, label: merged.label });
    };

    for (const row of part.rows) {
      const { name, domicile, party } = rowTexts(row);
      if (RUNNING.test(name) || RUNNING.test(party)) {
        continue;
      }
      if (name !== '' && party !== '') {
        flush();
        pending = { name, party, office, county, district };
        continue;
      }
      if (name === '' || domicile) {
        // A party or domicile without a name, or a candidate without a party.
        flush();
        errors += 1;
        continue;
      }
      const heading = nhHeading(name);
      if (heading === null) {
        if (pending !== null && continuesName(name)) {
          pending.name = `${pending.name} ${name}`;
        } else {
          flush();
          errors += 1;
          office = null;
        }
        continue;
      }
      flush();
      switch (heading.kind) {
        case 'county':
          county = heading.county;
          houseCounty = office?.text === 'State Representative';
          verified = office?.scope !== 'state' && office?.scope !== 'state_district';
          district = null;
          if (office?.scope === 'county') {
            office = null;
          }
          break;
        case 'district': {
          district = heading.district;
          // A commissioner district can repeat the county, sometimes abbreviated.
          // A different or unrecognised qualifier cannot confirm the preceding county.
          const qualifier = DISTRICT_HEADING.exec(name)?.[2]?.toLowerCase();
          if (qualifier !== undefined) {
            verified =
              office === COMMISSIONER &&
              (qualifier === county?.toLowerCase() ||
                (qualifier === 'hillsbrgh' && county === 'Hillsborough'));
          } else {
            verified =
              office?.scope === 'county' ||
              houseCounty ||
              (office?.scope === 'state_district' && county === null);
          }
          break;
        }
        case 'office':
          office = heading.office;
          houseCounty = false;
          verified = true;
          district = heading.district;
          if (office.scope === 'state' || office.scope === 'state_district') {
            county = null;
          }
          break;
      }
    }
    flush();
  }
  // Merge nominations first so a dual-party primary never inherits one party's contest.
  return {
    rows:
      ctx === undefined
        ? rows
        : rows.map((filing, index) => ({
            ...filing,
            officeHint: unverified.has(index)
              ? null
              : resolveOffice(filing.row, ctx, filing.electionKind),
          })),
    errors,
    partyLabels: [...partyLabels].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
    statusLabels: [],
  };
}

/** The adapter's fetch: no request. The Secretary of State's hosts refuse the pipeline. */
export function fetchNhLists(): Promise<RawSnapshot> {
  return Promise.reject(
    new FilingFetchError('disallowed', 'the lists are read only from owner-saved copies'),
  );
}

/** The New Hampshire adapter: owner-saved lists only, stored with `filings seed`. */
export const nhSos: FilingAdapter & MultiPartSource = {
  id: NH_SOS_SOURCE_ID,
  state: NH_STATE,
  class: 'fragmented',
  conditional: false,
  // The lists hold the county offices; town and city offices file with the town clerks.
  coversLocalOffices: true,
  fetch: fetchNhLists,
  parse: parseNhLists,
  combineParts: combineNhParts,
};
