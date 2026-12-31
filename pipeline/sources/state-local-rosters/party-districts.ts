// New York and New Jersey county/municipal party district committee readers and transition
// reconciliation (CR-27).
//
// Covers 5 source families:
//   1. Wayne County NY Republicans (town pages with ED headings, Macedon dual county/town role,
//      Savannah explicit no-active-committee, single printed open token leaving capacity unresolved).
//   2. Chenango County NY Democrats (<br>-split county representatives, numeric vacancy expansion,
//      Norwich city wards vs town districts, single-town rows without invented ED 1, footer year guard).
//   3. Westchester County NY Democrats (North Castle map labels + openings, New Castle leaders-only
//      table excluding polling column, Ossining strict 1..30 district range + 9 blanks as unknown,
//      Pelham town vs village headings + officer vacancy separation).
//   4. Saratoga County NY Democrats & Queens 28B (HTTP/2 direct-fetch hold, missing districts !=
//      vacancies, time-qualified aggregate counts without phantom seat IDs).
//   5. Warren County NJ Republicans (Allamuchy & Alpha only, NJ P.L. 2021 c. 108 & P.L. 2023 c. 124
//      county/municipal equivalence guard).
//
// Strictly party offices only: NEVER assigns civic party affiliation or creates a municipal office.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['ny-nj-party-districts'] as const;

export const NY_NJ_PARTY_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'New York & New Jersey County Party District Committees',
  publisher: 'County and Municipal Party Committees (NY & NJ)',
  url: 'https://www.waynecountynygop.org/town-committees/lyons',
  hosts: [
    'www.waynecountynygop.org',
    'www.macedonrepublicans.org',
    'chenangoconydems.com',
    'northcastledems.com',
    'newcastledems.com',
    'www.ossiningdems.org',
    'www.pelhamnydemocrats.org',
    'www.saratogadems.org',
    'www.saratogacountydems.org',
    'www.qns28b.org',
    'www.warrencountygop.com',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party'],
  notes:
    'Party-office precinct/district committee rosters across Wayne, Chenango, Westchester, and Saratoga counties (NY) and Warren County (NJ). Preserves named, explicit_open, and unknown_blank separately, holds indexed-only snapshots pending direct fetch, and never assigns civic affiliation or creates municipal offices.',
};

const MAX_HTML_BYTES = 2_000_000;
const SEP = ' … ';

export type PartyDistrictState = 'NY' | 'NJ';
export type PartyKey = 'democratic' | 'republican';
export type PartySlotState = 'named' | 'explicit_open' | 'unknown_blank';

export type PartyDistrictGroupKeyInput = {
  readonly state: PartyDistrictState;
  readonly county: string;
  readonly party: PartyKey;
  readonly municipality: string;
  /** Optional municipal sub-unit such as a nested village (`Village of Pelham`). */
  readonly subLocality?: string | null;
  /** Explicit printed ED/ward label; null when single-town row prints no ED (never invent `ED 1`). */
  readonly electionDistrict: string | null;
  readonly cycle: string;
  readonly representationTrack?: string | null;
};

function slug(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Builds the exact local representation group key:
 * `(state, county, party, municipality, electionDistrict, cycle, representationTrack)`.
 *
 * - Never invents `ED 1` for single-town rows (`electionDistrict: null` -> `no-ed`).
 * - Preserves city wards vs town EDs (e.g. Norwich City Ward 1 vs Norwich Town ED 1).
 * - Preserves New Castle vs North Castle distinctly.
 * - Preserves nested village headings separately from town headings (e.g. Pelham).
 */
export function partyDistrictGroupKey(input: PartyDistrictGroupKeyInput): string {
  const muni = slug(input.municipality);
  const sub = input.subLocality ? `/${slug(input.subLocality)}` : '';
  const ed =
    input.electionDistrict !== null && words(input.electionDistrict) !== ''
      ? slug(input.electionDistrict)
      : 'no-ed';
  const track = input.representationTrack ? slug(input.representationTrack) : 'default';
  return [
    input.state,
    slug(input.county),
    input.party,
    `${muni}${sub}`,
    ed,
    slug(input.cycle),
    track,
  ].join('|');
}

export type PartyDistrictRecord = {
  readonly groupKey: string;
  readonly state: PartyDistrictState;
  readonly county: string;
  readonly party: PartyKey;
  readonly municipality: string;
  readonly subLocality: string | null;
  readonly electionDistrict: string | null;
  readonly cycle: string;
  readonly representationTrack: string;
  readonly slotState: PartySlotState;
  readonly holder: HolderName | null;
  readonly rowOrdinal: number;
  readonly dualCountyTownRole?: boolean;
  readonly remainingCapacityUnresolved?: boolean;
  readonly countyMunicipalEquivalenceHeld?: boolean;
  /** Strictly party offices — never municipal offices or civic party affiliation evidence. */
  readonly partyOfficeOnly: true;
  readonly canAssignCivicPartyAffiliation: false;
  readonly createsMunicipalOffice: false;
};

export type PartyDistrictParseMeta = {
  readonly state: PartyDistrictState;
  readonly county: string;
  readonly party: PartyKey;
  readonly municipality: string;
  readonly cycle: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly representationTrack?: string;
};

const OPEN_TOKEN_RE = /^(?:vacant|open(?:\s+seat)?|unfilled|vacancy|available)$/iu;
const NUMERIC_VACANCY_RE = /^(?:vacant|open|vacancy)\s*\(\s*(\d{1,2})\s*\)$/iu;
const BLANK_TOKEN_RE = /^(?:[-–—_.*]+|\s*)$/u;
const OFFICER_ROLE_STRIP_RE =
  /^(?:chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|secretary|treasurer|district\s+leader|county\s+committee\s+member)\s*[:–—-]\s*/iu;
const TRAILING_ROLE_STRIP_RE =
  /\s*[,–—(-]\s*(?:chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|secretary|treasurer|co-chair|district\s+leader)\)?$/iu;
const DELEGATE_OR_CANDIDATE_RE =
  /\b(?:judicial\s+delegate|alternate\s+delegate|convention\s+delegate|candidate\s+for|running\s+for)\b/iu;

function cleanPersonToken(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(OFFICER_ROLE_STRIP_RE, '')
      .replace(TRAILING_ROLE_STRIP_RE, '')
      .replace(/\([^)]*\)/gu, ' '),
  );
  if (cleaned === '' || OPEN_TOKEN_RE.test(cleaned) || NUMERIC_VACANCY_RE.test(cleaned)) {
    return null;
  }
  if (DELEGATE_OR_CANDIDATE_RE.test(cleaned)) return null;
  return holderName(cleaned);
}

function makeRecord(params: {
  readonly meta: PartyDistrictParseMeta;
  readonly municipality?: string;
  readonly subLocality?: string | null;
  readonly electionDistrict: string | null;
  readonly representationTrack?: string;
  readonly slotState: PartySlotState;
  readonly holder: HolderName | null;
  readonly rowOrdinal: number;
  readonly dualCountyTownRole?: boolean;
  readonly remainingCapacityUnresolved?: boolean;
  readonly countyMunicipalEquivalenceHeld?: boolean;
}): PartyDistrictRecord {
  const municipality = params.municipality ?? params.meta.municipality;
  const subLocality = params.subLocality ?? null;
  const representationTrack =
    params.representationTrack ?? params.meta.representationTrack ?? 'default';
  const groupKey = partyDistrictGroupKey({
    state: params.meta.state,
    county: params.meta.county,
    party: params.meta.party,
    municipality,
    subLocality,
    electionDistrict: params.electionDistrict,
    cycle: params.meta.cycle,
    representationTrack,
  });
  return {
    groupKey,
    state: params.meta.state,
    county: params.meta.county,
    party: params.meta.party,
    municipality,
    subLocality,
    electionDistrict: params.electionDistrict,
    cycle: params.meta.cycle,
    representationTrack,
    slotState: params.slotState,
    holder: params.holder,
    rowOrdinal: params.rowOrdinal,
    ...(params.dualCountyTownRole ? { dualCountyTownRole: true } : {}),
    ...(params.remainingCapacityUnresolved ? { remainingCapacityUnresolved: true } : {}),
    ...(params.countyMunicipalEquivalenceHeld ? { countyMunicipalEquivalenceHeld: true } : {}),
    partyOfficeOnly: true,
    canAssignCivicPartyAffiliation: false,
    createsMunicipalOffice: false,
  };
}

function recordsToDirectoryRows(
  records: readonly PartyDistrictRecord[],
  meta: Pick<PartyDistrictParseMeta, 'sourceUrl' | 'readOn'>,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const raw: DirectoryRow[] = [];
  for (const rec of records) {
    if (rec.slotState === 'unknown_blank') continue;
    const partyLabel = rec.party === 'democratic' ? 'Democratic' : 'Republican';
    const seatParts = [rec.municipality, rec.subLocality, rec.electionDistrict].filter(
      (p): p is string => p !== null && p !== '',
    );
    raw.push(
      directoryRow({
        directory: NY_NJ_PARTY_DISTRICTS.key,
        unit: {
          state: rec.state,
          kind: 'county',
          name: `${rec.county} County ${partyLabel} Committee`,
          county: rec.county,
        },
        officeTitle: 'Party County Committee Member',
        bodyName: `${rec.county} County ${partyLabel} Committee`,
        seat: seatParts.join(' - '),
        holder: rec.holder,
        party: rec.party,
        vacant: rec.slotState === 'explicit_open',
        sourceUrl: meta.sourceUrl,
        quote: [
          rec.county,
          partyLabel,
          seatParts.join(' '),
          rec.holder !== null ? rec.holder.full : 'Explicitly Open',
        ].join(SEP),
        readOn: meta.readOn,
      }),
    );
  }
  return cleanRows(raw);
}

// ---------------------------------------------------------------------------
// 1. Wayne County NY Republicans
// ---------------------------------------------------------------------------

export type WayneGopParseResult = {
  readonly municipality: string;
  readonly committeeStatus: 'active' | 'no_active_committee';
  readonly dualCountyTownRole: boolean;
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly explicitOpenCount: number;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses a Wayne County NY Republican town-committee HTML page:
 * - Reads ED headings and continuation paragraphs.
 * - Preserves Macedon dual county/town committee role without double-counting.
 * - Detects Savannah explicit "no active committee" without manufacturing vacancies.
 * - When an ED heading has 1 printed open token without a continuation, emits 1 `explicit_open`
 *   record with `remainingCapacityUnresolved: true`.
 */
export function parseWayneGopTownHtml(
  html: string,
  meta: PartyDistrictParseMeta,
): WayneGopParseResult {
  const $ = load(html);
  $('script, style, nav, footer, header').remove();

  const bodyText = words($('body').text().replaceAll('\u00a0', ' '));
  if (
    /\b(?:no\s+active\s+(?:town\s+)?committee|currently\s+(?:has\s+)?no\s+active\s+committee|committee\s+is\s+currently\s+inactive)\b/iu.test(
      bodyText,
    )
  ) {
    return {
      municipality: meta.municipality,
      committeeStatus: 'no_active_committee',
      dualCountyTownRole: false,
      entries: [],
      namedCount: 0,
      explicitOpenCount: 0,
      rows: [],
      droppedContact: 0,
    };
  }

  const dualCountyTownRole =
    /\b(?:both\s+(?:county|town)\s+and\s+(?:town|county)|simultaneous(?:ly)?\s+(?:serve|county\s+and\s+town)|serve\s+on\s+both\s+the\s+county\s+and\s+town)\b/iu.test(
      bodyText,
    );

  const entries: PartyDistrictRecord[] = [];
  const seenNamesByEd = new Set<string>();
  const edSlotCounts = new Map<string, number>();
  let currentEd: string | null = null;
  let inExcludedSection = false;

  const elements = $('h1, h2, h3, h4, p, li').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li').length > 0) continue;
    if (tag === 'li' && $(el).find('li').length > 0) continue;

    const rawHtml = $(el).html() ?? '';
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') continue;

    if (/^h[1-4]$/u.test(tag)) {
      if (/\b(?:delegates?|candidates?\s+for\s+(?:public|elective)\s+office)\b/iu.test(text)) {
        inExcludedSection = true;
        continue;
      }
      const edMatch = /\b(?:election\s+district|district|ed)\s*#?\s*(\d{1,2})\b/iu.exec(text);
      if (edMatch?.[1]) {
        inExcludedSection = false;
        currentEd = `ED ${edMatch[1]}`;
      }
      continue;
    }

    if (inExcludedSection || DELEGATE_OR_CANDIDATE_RE.test(text)) continue;

    // Check inline ED heading inside <p>/<li> (e.g. "ED 3: Vacant" or "District 1 — Jane Doe").
    const inlineEd =
      /^(?:election\s+district|district|ed)\s*#?\s*(\d{1,2})\b\s*[:–—-]?\s*(.*)$/iu.exec(text);
    if (inlineEd?.[1]) {
      currentEd = `ED ${inlineEd[1]}`;
      const rest = words(inlineEd[2] ?? '');
      if (rest === '') continue;
      if (OPEN_TOKEN_RE.test(rest)) {
        const ordinal = (edSlotCounts.get(currentEd) ?? 0) + 1;
        edSlotCounts.set(currentEd, ordinal);
        entries.push(
          makeRecord({
            meta,
            electionDistrict: currentEd,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
            dualCountyTownRole,
            remainingCapacityUnresolved: true,
          }),
        );
        continue;
      }
      const parts = rest.split(/\s*(?:,|;|•|\band\b)\s*/iu).map((p) => words(p));
      for (const part of parts) {
        if (OPEN_TOKEN_RE.test(part)) {
          const ordinal = (edSlotCounts.get(currentEd) ?? 0) + 1;
          edSlotCounts.set(currentEd, ordinal);
          entries.push(
            makeRecord({
              meta,
              electionDistrict: currentEd,
              slotState: 'explicit_open',
              holder: null,
              rowOrdinal: ordinal,
              dualCountyTownRole,
              remainingCapacityUnresolved: parts.length === 1,
            }),
          );
          continue;
        }
        const person = cleanPersonToken(part);
        if (person !== null) {
          const dedupe = `${currentEd}:${person.full.toLowerCase()}`;
          if (!seenNamesByEd.has(dedupe)) {
            seenNamesByEd.add(dedupe);
            const ordinal = (edSlotCounts.get(currentEd) ?? 0) + 1;
            edSlotCounts.set(currentEd, ordinal);
            entries.push(
              makeRecord({
                meta,
                electionDistrict: currentEd,
                slotState: 'named',
                holder: person,
                rowOrdinal: ordinal,
                dualCountyTownRole,
              }),
            );
          }
        }
      }
      continue;
    }

    if (currentEd === null) continue;

    // Continuation paragraph or list item under active ED heading.
    const lines = rawHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&nbsp;/giu, ' ')
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter((l) => l !== '');

    for (const line of lines) {
      if (DELEGATE_OR_CANDIDATE_RE.test(line)) continue;
      if (OPEN_TOKEN_RE.test(line)) {
        const ordinal = (edSlotCounts.get(currentEd) ?? 0) + 1;
        edSlotCounts.set(currentEd, ordinal);
        entries.push(
          makeRecord({
            meta,
            electionDistrict: currentEd,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
            dualCountyTownRole,
            remainingCapacityUnresolved: true,
          }),
        );
        continue;
      }
      const person = cleanPersonToken(line);
      if (person !== null) {
        const dedupe = `${currentEd}:${person.full.toLowerCase()}`;
        if (!seenNamesByEd.has(dedupe)) {
          seenNamesByEd.add(dedupe);
          const ordinal = (edSlotCounts.get(currentEd) ?? 0) + 1;
          edSlotCounts.set(currentEd, ordinal);
          entries.push(
            makeRecord({
              meta,
              electionDistrict: currentEd,
              slotState: 'named',
              holder: person,
              rowOrdinal: ordinal,
              dualCountyTownRole,
            }),
          );
        }
      }
    }
  }

  // If an ED ended up with a single explicit_open and a named continuation, clear unresolved on it.
  const countsByEd = new Map<string, number>();
  for (const e of entries) {
    if (e.electionDistrict !== null) {
      countsByEd.set(e.electionDistrict, (countsByEd.get(e.electionDistrict) ?? 0) + 1);
    }
  }
  const finalized = entries.map((e) =>
    e.slotState === 'explicit_open' &&
    e.electionDistrict !== null &&
    (countsByEd.get(e.electionDistrict) ?? 0) === 1
      ? { ...e, remainingCapacityUnresolved: true }
      : { ...e, remainingCapacityUnresolved: false },
  );

  const cleaned = recordsToDirectoryRows(finalized, meta);
  return {
    municipality: meta.municipality,
    committeeStatus: 'active',
    dualCountyTownRole,
    entries: finalized,
    namedCount: finalized.filter((e) => e.slotState === 'named').length,
    explicitOpenCount: finalized.filter((e) => e.slotState === 'explicit_open').length,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// 2. Chenango County NY Democrats
// ---------------------------------------------------------------------------

export type ChenangoDemsParseResult = {
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly explicitOpenCount: number;
  /** Footer copyright year never proves current roster service. */
  readonly rosterAsOf: string | null;
  readonly footerYearIgnored: boolean;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses the Chenango County NY Democrats page:
 * - Splits `<br>` lines inside paragraphs under the "County Representatives" heading.
 * - Expands numeric vacancies (`Vacant (2)`) into distinct `explicit_open` records.
 * - Keeps Norwich's 6 city wards separate from Norwich's 2 town districts.
 * - Single-town rows without a printed ED keep `electionDistrict: null` (never invent `ED 1`).
 * - Ignores copyright/footer years so footer year never proves current service.
 */
export function parseChenangoDemsHtml(
  html: string,
  meta: Omit<PartyDistrictParseMeta, 'municipality'>,
): ChenangoDemsParseResult {
  const $ = load(html);
  const footerText = words($('footer').text());
  const footerYearIgnored = /\b20\d{2}\b/u.test(footerText) || /©\s*20\d{2}/u.test(html);
  $('script, style, nav, footer, header').remove();

  const entries: PartyDistrictRecord[] = [];
  let inCountyReps = false;

  const elements = $('h1, h2, h3, h4, p, li').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li').length > 0) continue;

    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (/^h[1-4]$/u.test(tag)) {
      if (/\bcounty\s+(?:committee\s+)?representatives?\b/iu.test(text)) {
        inCountyReps = true;
      } else if (inCountyReps) {
        inCountyReps = false;
      }
      continue;
    }

    if (!inCountyReps) continue;

    const rawHtml = $(el).html() ?? '';
    const lines = rawHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&nbsp;/giu, ' ')
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter((l) => l !== '');

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const lhs = words(line.slice(0, colonIdx));
      const rhs = words(line.slice(colonIdx + 1));
      if (lhs === '' || rhs === '') continue;

      let municipality = lhs;
      let electionDistrict: string | null = null;
      let representationTrack = meta.representationTrack ?? 'county-representative';

      // Preserve Norwich city wards separately from Norwich town districts.
      const cityWardMatch = /^(.+?)\s+City\s+Ward\s+(\d{1,2})$/iu.exec(lhs);
      const townDistMatch = /^(.+?)\s+Town\s+(?:District|Dist\.?|ED)\s*(\d{1,2})$/iu.exec(lhs);
      const genericDistMatch = /^(.+?)\s+(?:District|Dist\.?|ED)\s*(\d{1,2})$/iu.exec(lhs);
      const wardOnlyMatch = /^(.+?)\s+Ward\s+(\d{1,2})$/iu.exec(lhs);

      if (cityWardMatch?.[1] && cityWardMatch[2]) {
        municipality = `${words(cityWardMatch[1])} City`;
        electionDistrict = `Ward ${cityWardMatch[2]}`;
        representationTrack = 'city-ward';
      } else if (townDistMatch?.[1] && townDistMatch[2]) {
        municipality = `${words(townDistMatch[1])} Town`;
        electionDistrict = `ED ${townDistMatch[2]}`;
        representationTrack = 'town-ed';
      } else if (genericDistMatch?.[1] && genericDistMatch[2]) {
        municipality = words(genericDistMatch[1]);
        electionDistrict = `ED ${genericDistMatch[2]}`;
      } else if (wardOnlyMatch?.[1] && wardOnlyMatch[2]) {
        municipality = words(wardOnlyMatch[1]);
        electionDistrict = `Ward ${wardOnlyMatch[2]}`;
      } else {
        // Single-town row without printed ED: keep electionDistrict strictly null!
        municipality = lhs;
        electionDistrict = null;
      }

      const tokens = rhs
        .split(/\s*(?:,|;|\/|\band\b)\s*/iu)
        .map((t) => words(t))
        .filter((t) => t !== '');
      let ordinal = 0;
      const fullMeta: PartyDistrictParseMeta = { ...meta, municipality };

      for (const token of tokens) {
        const numVac = NUMERIC_VACANCY_RE.exec(token);
        if (numVac?.[1]) {
          const count = Number(numVac[1]);
          for (let i = 0; i < count; i += 1) {
            ordinal += 1;
            entries.push(
              makeRecord({
                meta: fullMeta,
                municipality,
                electionDistrict,
                representationTrack,
                slotState: 'explicit_open',
                holder: null,
                rowOrdinal: ordinal,
              }),
            );
          }
          continue;
        }
        if (OPEN_TOKEN_RE.test(token)) {
          ordinal += 1;
          entries.push(
            makeRecord({
              meta: fullMeta,
              municipality,
              electionDistrict,
              representationTrack,
              slotState: 'explicit_open',
              holder: null,
              rowOrdinal: ordinal,
            }),
          );
          continue;
        }
        const person = cleanPersonToken(token);
        if (person !== null) {
          ordinal += 1;
          entries.push(
            makeRecord({
              meta: fullMeta,
              municipality,
              electionDistrict,
              representationTrack,
              slotState: 'named',
              holder: person,
              rowOrdinal: ordinal,
            }),
          );
        }
      }
    }
  }

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    explicitOpenCount: entries.filter((e) => e.slotState === 'explicit_open').length,
    rosterAsOf: null,
    footerYearIgnored,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// 3. Westchester County NY Democrats (North Castle, New Castle, Ossining, Pelham)
// ---------------------------------------------------------------------------

export type NorthCastleParseResult = {
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly explicitOpenCount: number;
  readonly declaredOpenings: number;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses North Castle NY Democrats accessible map labels (two semicolon-separated tokens per
 * district across 11 districts) plus separately stated openings (e.g. "5 openings").
 */
export function parseNorthCastleMapLabels(
  html: string,
  meta: PartyDistrictParseMeta,
): NorthCastleParseResult {
  const $ = load(html);
  $('script, style').remove();

  const entries: PartyDistrictRecord[] = [];
  const labelTexts: string[] = [];

  $('[aria-label], [data-label], area[title], area[alt]').each((_, el) => {
    const label = words(
      $(el).attr('aria-label') ??
        $(el).attr('data-label') ??
        $(el).attr('title') ??
        $(el).attr('alt') ??
        '',
    );
    if (label !== '' && /;/.test(label)) {
      labelTexts.push(label);
    }
  });

  for (const label of labelTexts) {
    const match = /^(?:(?:election\s+)?district|ed)\s*#?\s*(\d{1,2})\s*[:–—-]\s*(.+)$/iu.exec(
      label,
    );
    if (!match?.[1] || !match[2]) continue;
    const ed = `ED ${match[1]}`;
    const tokens = match[2].split(';').map((t) => words(t));
    let ordinal = 0;
    for (const token of tokens) {
      ordinal += 1;
      if (OPEN_TOKEN_RE.test(token)) {
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
      } else if (BLANK_TOKEN_RE.test(token)) {
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'unknown_blank',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
      } else {
        const person = cleanPersonToken(token);
        if (person !== null) {
          entries.push(
            makeRecord({
              meta,
              electionDistrict: ed,
              slotState: 'named',
              holder: person,
              rowOrdinal: ordinal,
            }),
          );
        }
      }
    }
  }

  // Parse separately stated openings count (e.g. "5 openings" or "five openings").
  const bodyText = words($('body').text());
  const openCountMatch = /\b(\d{1,2})\s+(?:current\s+|district\s+leader\s+)?openings?\b/iu.exec(
    bodyText,
  );
  const declaredOpenings = openCountMatch?.[1] ? Number(openCountMatch[1]) : 0;
  const inlineOpens = entries.filter((e) => e.slotState === 'explicit_open').length;
  const unplacedOpens = Math.max(0, declaredOpenings - inlineOpens);
  for (let i = 0; i < unplacedOpens; i += 1) {
    entries.push(
      makeRecord({
        meta,
        electionDistrict: null,
        representationTrack: 'declared-unplaced-opening',
        slotState: 'explicit_open',
        holder: null,
        rowOrdinal: i + 1,
      }),
    );
  }

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    explicitOpenCount: entries.filter((e) => e.slotState === 'explicit_open').length,
    declaredOpenings,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type NewCastleParseResult = {
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly unknownBlankCount: number;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses New Castle NY Democrats election district table:
 * - Reads ONLY the district leaders column (splitting on `<br>` / newlines), strictly EXCLUDING
 *   the polling location column so building/school names never become people.
 * - Treats a missing second slot in a two-slot district row as `unknown_blank` (NOT vacant).
 */
export function parseNewCastleTableHtml(
  html: string,
  meta: PartyDistrictParseMeta,
): NewCastleParseResult {
  const $ = load(html);
  $('script, style').remove();

  const entries: PartyDistrictRecord[] = [];

  $('table').each((_, table) => {
    const trs = $(table).find('tr').toArray();
    if (trs.length < 2) return;
    const headers = $(trs[0])
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());

    const edCol = headers.findIndex((h) => /\b(?:district|ed)\b/iu.test(h));
    const leadersCol = headers.findIndex(
      (h) =>
        /\b(?:leaders?|district\s+leaders?|committee\s+members?|representatives?)\b/iu.test(h) &&
        !/poll/iu.test(h),
    );
    if (edCol < 0 || leadersCol < 0) return;

    for (const tr of trs.slice(1)) {
      const cells = $(tr).find('td, th').toArray();
      const edCell = cells[edCol];
      const leaderCell = cells[leadersCol];
      if (edCell === undefined || leaderCell === undefined) continue;

      const edText = words($(edCell).text());
      const edMatch = /\b(?:ed|district)?\s*(\d{1,2})\b/iu.exec(edText);
      if (!edMatch?.[1]) continue;
      const ed = `ED ${edMatch[1]}`;

      const rawLeaderHtml = $(leaderCell).html() ?? '';
      const leaderLines = rawLeaderHtml
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<[^>]+>/gu, ' ')
        .replace(/&nbsp;/giu, ' ')
        .split(/\r?\n/u)
        .map((l) => words(l))
        .filter((l) => l !== '');

      let ordinal = 0;
      for (const line of leaderLines) {
        if (OPEN_TOKEN_RE.test(line)) {
          ordinal += 1;
          entries.push(
            makeRecord({
              meta,
              electionDistrict: ed,
              slotState: 'explicit_open',
              holder: null,
              rowOrdinal: ordinal,
            }),
          );
          continue;
        }
        const person = cleanPersonToken(line);
        if (person !== null) {
          ordinal += 1;
          entries.push(
            makeRecord({
              meta,
              electionDistrict: ed,
              slotState: 'named',
              holder: person,
              rowOrdinal: ordinal,
            }),
          );
        }
      }

      // Missing second slot in a two-representative district is `unknown_blank`, NOT `explicit_open`.
      while (ordinal < 2) {
        ordinal += 1;
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'unknown_blank',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
      }
    }
  });

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    unknownBlankCount: entries.filter((e) => e.slotState === 'unknown_blank').length,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type OssiningParseResult = {
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly unknownBlankCount: number;
  readonly rejectedOutOfRangeCount: number;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses Ossining NY Democrats district leaders page:
 * - Restricts district numbers strictly to the printed range `1..30` so year navigation links
 *   (e.g. `2026`) never become people or districts.
 * - Preserves blank lines as `unknown_blank` (NOT `explicit_open` / NOT vacant).
 */
export function parseOssiningDistrictLeadersHtml(
  html: string,
  meta: PartyDistrictParseMeta,
  options?: { readonly minDistrict?: number; readonly maxDistrict?: number },
): OssiningParseResult {
  const minDistrict = options?.minDistrict ?? 1;
  const maxDistrict = options?.maxDistrict ?? 30;
  const $ = load(html);
  $('script, style, nav, footer, header').remove();

  const entries: PartyDistrictRecord[] = [];
  let rejectedOutOfRangeCount = 0;

  const inspectRow = (rawDistrict: string, rawSlots: readonly string[]): void => {
    const numMatch = /\b(\d{1,4})\b/u.exec(rawDistrict);
    if (!numMatch?.[1]) return;
    const distNum = Number(numMatch[1]);
    if (!Number.isInteger(distNum) || distNum < minDistrict || distNum > maxDistrict) {
      rejectedOutOfRangeCount += 1;
      return;
    }
    const ed = `ED ${String(distNum)}`;
    let ordinal = 0;
    for (const slot of rawSlots) {
      ordinal += 1;
      const trimmed = words(slot.replaceAll('\u00a0', ' '));
      if (trimmed === '' || BLANK_TOKEN_RE.test(trimmed)) {
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'unknown_blank',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
      } else if (OPEN_TOKEN_RE.test(trimmed)) {
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
      } else {
        const person = cleanPersonToken(trimmed);
        if (person !== null) {
          entries.push(
            makeRecord({
              meta,
              electionDistrict: ed,
              slotState: 'named',
              holder: person,
              rowOrdinal: ordinal,
            }),
          );
        } else {
          entries.push(
            makeRecord({
              meta,
              electionDistrict: ed,
              slotState: 'unknown_blank',
              holder: null,
              rowOrdinal: ordinal,
            }),
          );
        }
      }
    }
  };

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td, th')
      .toArray()
      .map((c) => words($(c).text().replaceAll('\u00a0', ' ')));
    if (cells.length < 2) return;
    if ($(tr).find('th').length > 0 && !/\d/u.test(cells[0] ?? '')) return;
    inspectRow(cells[0] ?? '', cells.slice(1));
  });

  if (entries.length === 0) {
    $('li, p').each((_, el) => {
      if (el.tagName.toLowerCase() === 'p' && $(el).closest('li').length > 0) return;
      const text = words($(el).text().replaceAll('\u00a0', ' '));
      const m = /^(?:(?:election\s+)?district|ed)?\s*(\d{1,4})\s*[:–—-]\s*(.*)$/iu.exec(text);
      if (!m?.[1]) return;
      const rawSlots = (m[2] ?? '').split(/\s*[;|]\s*/u);
      inspectRow(m[1], rawSlots.length > 0 ? rawSlots : ['']);
    });
  }

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    unknownBlankCount: entries.filter((e) => e.slotState === 'unknown_blank').length,
    rejectedOutOfRangeCount,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type PelhamParseResult = {
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly vacantOfficerTitles: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

const OFFICER_TITLE_LINE_RE =
  /^(chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|secretary|treasurer|corresponding\s+secretary|recording\s+secretary)\s*[:–—-]\s*(.+)$/iu;

/**
 * Parses Pelham NY Democrats committee HTML:
 * - Keeps town and nested village headings (`Village of Pelham`, `Pelham Manor`) separate.
 * - Separates vacant officer titles (e.g. `Treasurer: Vacant`) into `vacantOfficerTitles` so a
 *   vacant officer title NEVER becomes a vacant district committee seat.
 */
export function parsePelhamCommitteeHtml(
  html: string,
  meta: PartyDistrictParseMeta,
): PelhamParseResult {
  const $ = load(html);
  $('script, style, nav, footer, header').remove();

  const entries: PartyDistrictRecord[] = [];
  const vacantOfficerTitles: string[] = [];
  let currentVillage: string | null = null;
  let inOfficersSection = false;

  const elements = $('h1, h2, h3, h4, li, p, tr').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li, tr').length > 0) continue;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') continue;

    if (/^h[1-4]$/u.test(tag)) {
      if (/\b(?:officers?|executive\s+(?:board|committee))\b/iu.test(text)) {
        inOfficersSection = true;
        continue;
      }
      inOfficersSection = false;
      if (/\bvillage\s+of\s+pelham\s+manor\b|\bpelham\s+manor\b/iu.test(text)) {
        currentVillage = 'Pelham Manor';
      } else if (/\bvillage\s+of\s+pelham\b/iu.test(text)) {
        currentVillage = 'Village of Pelham';
      } else if (/\btown\s+of\s+pelham\b/iu.test(text)) {
        currentVillage = null;
      }
      continue;
    }

    const officerMatch = OFFICER_TITLE_LINE_RE.exec(text);
    if (officerMatch?.[1] && officerMatch[2]) {
      if (OPEN_TOKEN_RE.test(words(officerMatch[2]))) {
        vacantOfficerTitles.push(words(officerMatch[1]));
      }
      continue;
    }
    if (inOfficersSection) continue;

    const distMatch = /^(?:(?:election\s+)?district|ed)\s*#?\s*(\d{1,2})\s*[:–—-]\s*(.+)$/iu.exec(
      text,
    );
    if (!distMatch?.[1] || !distMatch[2]) continue;
    const ed = `ED ${distMatch[1]}`;
    const names = distMatch[2].split(/\s*(?:,|;|\/|\band\b)\s*/iu).map((n) => words(n));
    let ordinal = 0;
    for (const part of names) {
      if (OPEN_TOKEN_RE.test(part)) {
        ordinal += 1;
        entries.push(
          makeRecord({
            meta,
            subLocality: currentVillage,
            electionDistrict: ed,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
        continue;
      }
      const person = cleanPersonToken(part);
      if (person !== null) {
        ordinal += 1;
        entries.push(
          makeRecord({
            meta,
            subLocality: currentVillage,
            electionDistrict: ed,
            slotState: 'named',
            holder: person,
            rowOrdinal: ordinal,
          }),
        );
      }
    }
  }

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    vacantOfficerTitles,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// 4. Saratoga County NY Democrats & Queens 28B aggregate count
// ---------------------------------------------------------------------------

export type SaratogaDemsParseResult = {
  readonly publicationStatus: 'published_direct' | 'held_pending_direct_fetch';
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly explicitOpenCount: number;
  readonly missingDistrictsTreatedAsVacancies: false;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Parses Saratoga Springs / Wilton NY Democrats pages:
 * - Holds indexed-only snapshots with `publicationStatus: 'held_pending_direct_fetch'` when direct
 *   HTTP/2 fetch failed (emitting zero live rows until direct fetch succeeds).
 * - Never turns missing district numbers into vacancies.
 */
export function parseSaratogaDemsHtml(
  html: string,
  meta: PartyDistrictParseMeta & { readonly directFetchFailed?: boolean },
): SaratogaDemsParseResult {
  const $ = load(html);
  $('script, style, nav, footer, header').remove();

  const entries: PartyDistrictRecord[] = [];
  const edCounts = new Map<string, number>();

  $('tr, li, p').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li, tr').length > 0) return;
    if (tag === 'li' && $(el).find('li').length > 0) return;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') return;

    const m = /^(?:(?:election\s+)?district|ed)\s*#?\s*(\d{1,2})\s*[:–—-]\s*(.+)$/iu.exec(text);
    if (!m?.[1] || !m[2]) return;
    const ed = `ED ${m[1]}`;
    const parts = m[2].split(/\s*(?:,|;|\/|\band\b)\s*/iu).map((p) => words(p));
    for (const part of parts) {
      if (OPEN_TOKEN_RE.test(part)) {
        const ordinal = (edCounts.get(ed) ?? 0) + 1;
        edCounts.set(ed, ordinal);
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
          }),
        );
        continue;
      }
      const person = cleanPersonToken(part);
      if (person !== null) {
        const ordinal = (edCounts.get(ed) ?? 0) + 1;
        edCounts.set(ed, ordinal);
        entries.push(
          makeRecord({
            meta,
            electionDistrict: ed,
            slotState: 'named',
            holder: person,
            rowOrdinal: ordinal,
          }),
        );
      }
    }
  });

  const directFailed = meta.directFetchFailed === true;
  const cleaned = directFailed
    ? { rows: [] as readonly DirectoryRow[], droppedContact: 0 }
    : recordsToDirectoryRows(entries, meta);

  return {
    publicationStatus: directFailed ? 'held_pending_direct_fetch' : 'published_direct',
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    explicitOpenCount: entries.filter((e) => e.slotState === 'explicit_open').length,
    missingDistrictsTreatedAsVacancies: false,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type AggregateCommitteeCount = {
  readonly committeeLabel: string;
  readonly cycle: string;
  readonly asOf: string | null;
  readonly occupied: number;
  readonly totalPositions: number;
  readonly unoccupiedAggregate: number;
  readonly phantomSeatIdsCreated: false;
  readonly entries: readonly [];
};

/**
 * Parses a time-qualified aggregate committee count (such as Queens 28B `"26 of 72"` positions
 * occupied in 2026) without creating phantom seat IDs or adding the aggregate to individual
 * named/open slot totals.
 */
export function parseAggregateCommitteeCount(
  text: string,
  meta: {
    readonly committeeLabel: string;
    readonly cycle: string;
    readonly asOf?: string | null;
  },
): AggregateCommitteeCount | null {
  const m = /\b(\d{1,4})\s+(?:occupied\s+)?(?:of|out\s+of|\/)\s+(\d{1,4})\b/iu.exec(words(text));
  if (!m?.[1] || !m[2]) return null;
  const occupied = Number(m[1]);
  const totalPositions = Number(m[2]);
  if (
    !Number.isInteger(occupied) ||
    !Number.isInteger(totalPositions) ||
    occupied > totalPositions
  ) {
    return null;
  }
  return {
    committeeLabel: words(meta.committeeLabel),
    cycle: meta.cycle,
    asOf: meta.asOf ?? null,
    occupied,
    totalPositions,
    unoccupiedAggregate: totalPositions - occupied,
    phantomSeatIdsCreated: false,
    entries: [],
  };
}

// ---------------------------------------------------------------------------
// 5. Warren County NJ Republicans (NJ P.L. 2021 c. 108 & P.L. 2023 c. 124)
// ---------------------------------------------------------------------------

export type WarrenNjGopParseResult = {
  readonly municipalitiesObserved: readonly string[];
  readonly entries: readonly PartyDistrictRecord[];
  readonly namedCount: number;
  readonly explicitOpenCount: number;
  readonly countyMunicipalEquivalenceHeld: true;
  readonly doubleCountPrevented: true;
  readonly statuteCitations: readonly ['NJ P.L. 2021, c. 108', 'NJ P.L. 2023, c. 124'];
  readonly clerkConfirmationRequired: true;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

const APPLICATION_LEAD_RE =
  /\b(?:application|apply\s+to\s+join|interest\s+form|volunteer\s+form)\b/iu;

/**
 * Parses Warren County NJ Republican municipal committee listings:
 * - Emits rows strictly for explicitly rendered municipalities (Allamuchy & Alpha) — never
 *   projects rows to unrendered Warren County municipalities.
 * - Holds county/municipal committee equivalence separately per NJ P.L. 2021 c. 108 and P.L. 2023
 *   c. 124 without double-counting and never infers a member from an application.
 */
export function parseWarrenNjGopHtml(
  html: string,
  meta: Omit<PartyDistrictParseMeta, 'municipality'>,
): WarrenNjGopParseResult {
  const $ = load(html);
  $('script, style, nav, footer, header, form').remove();

  const entries: PartyDistrictRecord[] = [];
  const municipalitiesObserved = new Set<string>();
  const seenKey = new Set<string>();
  let currentMuni: string | null = null;
  const edCounts = new Map<string, number>();

  const elements = $('h1, h2, h3, h4, li, p, tr').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li, tr').length > 0) continue;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '' || APPLICATION_LEAD_RE.test(text)) continue;

    if (/^h[1-4]$/u.test(tag)) {
      if (/\ballamuchy\b/iu.test(text)) {
        currentMuni = 'Allamuchy';
        municipalitiesObserved.add(currentMuni);
      } else if (/\balpha\b/iu.test(text)) {
        currentMuni = 'Alpha';
        municipalitiesObserved.add(currentMuni);
      } else if (/\b(?:municipalities|warren\s+county)\b/iu.test(text)) {
        // Page title heading, keep currentMuni unchanged.
      } else {
        currentMuni = null;
      }
      continue;
    }

    if (currentMuni === null) continue;
    const distMatch =
      /^(?:(?:election\s+)?district|ed|ward)\s*#?\s*(\d{1,2})\s*[:–—-]\s*(.+)$/iu.exec(text);
    if (!distMatch?.[1] || !distMatch[2]) continue;
    const ed = `District ${distMatch[1]}`;
    const fullMeta: PartyDistrictParseMeta = { ...meta, municipality: currentMuni };

    const parts = distMatch[2].split(/\s*(?:,|;|\/|\band\b)\s*/iu).map((p) => words(p));
    for (const part of parts) {
      if (OPEN_TOKEN_RE.test(part)) {
        const key = `${currentMuni}|${ed}`;
        const ordinal = (edCounts.get(key) ?? 0) + 1;
        edCounts.set(key, ordinal);
        entries.push(
          makeRecord({
            meta: fullMeta,
            municipality: currentMuni,
            electionDistrict: ed,
            slotState: 'explicit_open',
            holder: null,
            rowOrdinal: ordinal,
            countyMunicipalEquivalenceHeld: true,
          }),
        );
        continue;
      }
      const person = cleanPersonToken(part);
      if (person !== null) {
        // Deduplicate county/municipal dual listing so one person is never double-counted.
        const dedupe = `${currentMuni}|${ed}|${person.full.toLowerCase()}`;
        if (seenKey.has(dedupe)) continue;
        seenKey.add(dedupe);
        const key = `${currentMuni}|${ed}`;
        const ordinal = (edCounts.get(key) ?? 0) + 1;
        edCounts.set(key, ordinal);
        entries.push(
          makeRecord({
            meta: fullMeta,
            municipality: currentMuni,
            electionDistrict: ed,
            slotState: 'named',
            holder: person,
            rowOrdinal: ordinal,
            countyMunicipalEquivalenceHeld: true,
          }),
        );
      }
    }
  }

  const cleaned = recordsToDirectoryRows(entries, meta);
  return {
    municipalitiesObserved: [...municipalitiesObserved].sort(),
    entries,
    namedCount: entries.filter((e) => e.slotState === 'named').length,
    explicitOpenCount: entries.filter((e) => e.slotState === 'explicit_open').length,
    countyMunicipalEquivalenceHeld: true,
    doubleCountPrevented: true,
    statuteCitations: ['NJ P.L. 2021, c. 108', 'NJ P.L. 2023, c. 124'],
    clerkConfirmationRequired: true,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// NY § 2-120 / § 6-160 / § 9-200 + organizational roster transition joiner
// ---------------------------------------------------------------------------

export type NyStatementOfPositions = {
  readonly groupKey: string;
  readonly positionsCount: number;
  readonly filedOn: string | null;
};

export type NyOfficialCompilationEntry = {
  readonly groupKey: string;
  readonly candidateName: string;
  readonly uncontested: boolean;
  readonly determinationDate: string | null;
};

export type ReconciledPartyDistrictGroup = {
  readonly groupKey: string;
  readonly statedPositions: number | null;
  readonly named: readonly PartyDistrictRecord[];
  readonly explicitOpen: readonly PartyDistrictRecord[];
  readonly unknownBlank: readonly PartyDistrictRecord[];
  readonly officialCompiled: readonly NyOfficialCompilationEntry[];
  readonly status: 'confirmed' | 'needs_official_confirmation';
  readonly conflictReasons: readonly string[];
  /** Strictly party offices — never assigns civic party affiliation or creates a municipal office. */
  readonly partyOfficeOnly: true;
  readonly civicPartyAffiliationAssigned: false;
  readonly municipalOfficesCreated: 0;
};

export type PartyDistrictTransitionResult = {
  readonly groups: readonly ReconciledPartyDistrictGroup[];
  readonly confirmedGroups: number;
  readonly needsOfficialConfirmationCount: number;
  readonly civicPartyAffiliationAssigned: false;
  readonly municipalOfficesCreated: 0;
};

/**
 * Joins NY Election Law § 2-120 Statement of Positions, § 6-160 / § 9-200 official determinations
 * and compilations (including uncontested candidates), and organizational committee rosters
 * strictly by exact local representation group key.
 *
 * - Preserves `named`, `explicit_open`, and `unknown_blank` separately.
 * - Routes stale or conflicting groups to `needs_official_confirmation`.
 * - Never assigns civic party affiliation or creates a municipal office.
 */
export function reconcilePartyDistrictTransitions(input: {
  readonly statementsOfPositions: readonly NyStatementOfPositions[];
  readonly officialCompilations: readonly NyOfficialCompilationEntry[];
  readonly organizationalRoster: readonly PartyDistrictRecord[];
}): PartyDistrictTransitionResult {
  const allKeys = new Set<string>();
  const stmtByKey = new Map<string, NyStatementOfPositions>();
  const compByKey = new Map<string, NyOfficialCompilationEntry[]>();
  const rosterByKey = new Map<string, PartyDistrictRecord[]>();

  for (const s of input.statementsOfPositions) {
    allKeys.add(s.groupKey);
    stmtByKey.set(s.groupKey, s);
  }
  for (const c of input.officialCompilations) {
    allKeys.add(c.groupKey);
    const list = compByKey.get(c.groupKey) ?? [];
    list.push(c);
    compByKey.set(c.groupKey, list);
  }
  for (const r of input.organizationalRoster) {
    allKeys.add(r.groupKey);
    const list = rosterByKey.get(r.groupKey) ?? [];
    list.push(r);
    rosterByKey.set(r.groupKey, list);
  }

  const groups: ReconciledPartyDistrictGroup[] = [];

  for (const groupKey of [...allKeys].sort()) {
    const stmt = stmtByKey.get(groupKey);
    const officialCompiled = compByKey.get(groupKey) ?? [];
    const roster = rosterByKey.get(groupKey) ?? [];

    const named = roster.filter((r) => r.slotState === 'named');
    const explicitOpen = roster.filter((r) => r.slotState === 'explicit_open');
    const unknownBlank = roster.filter((r) => r.slotState === 'unknown_blank');

    const conflictReasons: string[] = [];
    if (unknownBlank.length > 0) {
      conflictReasons.push('unknown_blank_slots_present');
    }
    if (stmt !== undefined && named.length > stmt.positionsCount) {
      conflictReasons.push('roster_exceeds_section_2_120_positions');
    }
    if (officialCompiled.length > 0 && named.length > 0) {
      const rosterNames = new Set(
        named.map((r) => (r.holder?.full ?? '').toLowerCase()).filter((s) => s !== ''),
      );
      const compiledMissingFromRoster = officialCompiled.some(
        (c) => !rosterNames.has(words(c.candidateName).toLowerCase()),
      );
      if (compiledMissingFromRoster) {
        conflictReasons.push('compilation_roster_mismatch');
      }
    }
    if (officialCompiled.length === 0 && stmt === undefined && named.length > 0) {
      conflictReasons.push('roster_only_without_official_compilation');
    }

    groups.push({
      groupKey,
      statedPositions: stmt?.positionsCount ?? null,
      named,
      explicitOpen,
      unknownBlank,
      officialCompiled,
      status: conflictReasons.length === 0 ? 'confirmed' : 'needs_official_confirmation',
      conflictReasons,
      partyOfficeOnly: true,
      civicPartyAffiliationAssigned: false,
      municipalOfficesCreated: 0,
    });
  }

  return {
    groups,
    confirmedGroups: groups.filter((g) => g.status === 'confirmed').length,
    needsOfficialConfirmationCount: groups.filter((g) => g.status === 'needs_official_confirmation')
      .length,
    civicPartyAffiliationAssigned: false,
    municipalOfficesCreated: 0,
  };
}

// ---------------------------------------------------------------------------
// Live directory reader
// ---------------------------------------------------------------------------

export type PartyDistrictSourceTarget = {
  readonly family:
    | 'wayne_gop'
    | 'chenango_dems'
    | 'north_castle'
    | 'new_castle'
    | 'ossining'
    | 'pelham'
    | 'saratoga'
    | 'warren_nj';
  readonly state: PartyDistrictState;
  readonly county: string;
  readonly party: PartyKey;
  readonly municipality: string;
  readonly cycle: string;
  readonly url: string;
  readonly allowedHost: string;
};

export const DEFAULT_PARTY_DISTRICT_TARGETS: readonly PartyDistrictSourceTarget[] = [
  {
    family: 'wayne_gop',
    state: 'NY',
    county: 'Wayne',
    party: 'republican',
    municipality: 'Lyons',
    cycle: '2026',
    url: 'https://www.waynecountynygop.org/town-committees/lyons',
    allowedHost: 'www.waynecountynygop.org',
  },
  {
    family: 'chenango_dems',
    state: 'NY',
    county: 'Chenango',
    party: 'democratic',
    municipality: 'Chenango County',
    cycle: '2026',
    url: 'https://chenangoconydems.com/about.html',
    allowedHost: 'chenangoconydems.com',
  },
  {
    family: 'warren_nj',
    state: 'NJ',
    county: 'Warren',
    party: 'republican',
    municipality: 'Warren County',
    cycle: '2026',
    url: 'https://www.warrencountygop.com/municipalities',
    allowedHost: 'www.warrencountygop.com',
  },
] as const;

async function fetchTargetHtml(
  ctx: RunContext,
  target: PartyDistrictSourceTarget,
): Promise<
  { readonly kind: 'html'; readonly html: string; readonly finalUrl: string } | DirectoryRead
> {
  const directory = NY_NJ_PARTY_DISTRICTS.key;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: target.url,
      state: target.state,
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === target.allowedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(target.url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url: target.url };
  }
  return {
    kind: 'html',
    html: new TextDecoder().decode(Buffer.concat(parts)),
    finalUrl: result.finalUrl,
  };
}

/**
 * Live reader for NY & NJ county/municipal party district committees.
 */
export async function readNyNjPartyDistricts(
  ctx: RunContext,
  state?: PartyDistrictState,
  options?: {
    readonly targets?: readonly PartyDistrictSourceTarget[];
  },
): Promise<DirectoryRead> {
  const directory = NY_NJ_PARTY_DISTRICTS.key;
  const allTargets = options?.targets ?? DEFAULT_PARTY_DISTRICT_TARGETS;
  const targets = state !== undefined ? allTargets.filter((t) => t.state === state) : allTargets;
  if (targets.length === 0) {
    return { kind: 'not_found', directory, url: NY_NJ_PARTY_DISTRICTS.url };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const target of targets) {
    const fetched = await fetchTargetHtml(ctx, target);
    if (fetched.kind !== 'html') {
      if (fetched.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const meta: PartyDistrictParseMeta = {
      state: target.state,
      county: target.county,
      party: target.party,
      municipality: target.municipality,
      cycle: target.cycle,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    };

    let parsed: { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number };
    switch (target.family) {
      case 'wayne_gop':
        parsed = parseWayneGopTownHtml(fetched.html, meta);
        break;
      case 'chenango_dems':
        parsed = parseChenangoDemsHtml(fetched.html, meta);
        break;
      case 'north_castle':
        parsed = parseNorthCastleMapLabels(fetched.html, meta);
        break;
      case 'new_castle':
        parsed = parseNewCastleTableHtml(fetched.html, meta);
        break;
      case 'ossining':
        parsed = parseOssiningDistrictLeadersHtml(fetched.html, meta);
        break;
      case 'pelham':
        parsed = parsePelhamCommitteeHtml(fetched.html, meta);
        break;
      case 'saratoga':
        parsed = parseSaratogaDemsHtml(fetched.html, meta);
        break;
      case 'warren_nj':
        parsed = parseWarrenNjGopHtml(fetched.html, meta);
        break;
    }

    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? NY_NJ_PARTY_DISTRICTS.url,
        status: 403,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? NY_NJ_PARTY_DISTRICTS.url };
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
