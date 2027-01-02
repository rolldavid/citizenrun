// Pennsylvania county municipal-official directory readers driven by
// `data/county-local-directories.yaml` (`shape: 'pa_county_directory'`).
//
// Covers eight official county directories:
// - Dauphin County Municipal Officials (table with term ends, next ballot, explicit vacancies;
//   excludes hired CPA / accounting firms listed under Auditors).
// - Somerset County Directory (boards, councils, mayors, auditors, collectors, constables, and
//   judges/inspectors of election; parses `2029-2027` as term ending 2029 / voted 2027; emits
//   nameless code-and-year lines such as `A - 2027` as explicit vacant seats).
// - Huntingdon County Municipal Officials Directory (three-line blocks, no term ends; stops at
//   `Authority` headings so water/sewer authorities never mix into council rosters).
// - Lycoming County Borough & Township Officials (one municipality per page, term ends, explicit
//   vacant seats; excludes Williamsport and County Treasurer tax-collector placeholders; feeds
//   two-paper corroboration with the statewide DCED workbook).
// - Indiana County Tax Collectors (three-column side-by-side PDF for 2026-2029 tax collectors;
//   feeds two-paper corroboration with the statewide DCED workbook).
// - Centre, Lebanon, and Beaver County directories (township auditor blocks; skips borough hired
//   firms and CPA firms; emits Beaver's explicit vacant auditor seats with paper and date).
//
// Strict privacy and retention rules:
// - Streams every PDF/HTML transiently in memory (`streamTransient`) and strips all street
//   addresses, PO boxes, phones, emails, and ZIP codes before constructing any `DirectoryRow`.
// - Never compares `termEnd` directly against `readOn`; uses `isTermEndBeyondReaderFloor` so
//   stage 9 alone governs recent term-end turnover.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  isNonPersonDirectoryPhrase,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export type PaCountyParseContext = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf: string | null;
};

const PA_FULL_ADDRESS_TO_ZIP_RE =
  /,?\s*(?:\d{1,5}\s+[A-Za-z0-9.'#-]+(?:\s+[A-Za-z0-9.'#-]+){0,6}|P\.?\s*O\.?\s*Box\s+[A-Za-z0-9-]+|R\.?\s*[DR]\.?\s*#?\d+(?:\s*,?\s*Box\s+[A-Za-z0-9-]+)?)(?:\s*,\s*[A-Za-z0-9.'# -]{1,35}){0,2}\s*,?\s*\bPA\s+\d{5}(?:-\d{4})?\b/giu;

const PA_STREET_WITH_TOWN_RE =
  /,?\s*(?:\d{1,5}\s+(?:State\s+)?(?:Route|Rt\.?|SR|US)\s+\d+[A-Za-z]?|\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Cir|Circle|Way|Blvd|Boulevard|Hwy|Highway|Pike|Terrace|Ter|Trail|Trl|Ext|Pl|Place|Alley|Run|Parkway|Pkwy|Loop|Hollow|Hill|Ridge|Creek|View|Route|Rt|SR|Turnpike|Tpke|Pass|Path|Bend|Fork|Meadow|Mountain|Mtn|Gap|Valley|Heights|Hts|Manor|Woods|Knoll|Point|Pt|Glen|Cove|Dale|Springs|Spring|Lake|Park|Square|Sq|Center|Ctr|Crossing|Xing|Trace|Spur)\b\.?|P\.?\s*O\.?\s*Box\s+[A-Za-z0-9-]+|R\.?\s*[DR]\.?\s*#?\d+(?:\s*,?\s*Box\s+[A-Za-z0-9-]+)?)(?:\s*,\s*[A-Za-z.' -]{2,30}(?:\s*,\s*(?:PA(?:\s+\d{5}(?:-\d{4})?)?|\d{5}(?:-\d{4})?)?)?)?/giu;

const PA_COMMA_TOWN_STATE_ZIP_RE =
  /,\s*[A-Za-z.' -]{2,30},\s*(?:PA(?:\s+\d{5}(?:-\d{4})?)?|\d{5}(?:-\d{4})?)\b/giu;

const PA_TRAILING_COMMA_TOWN_RE =
  /,\s*(?!(?:Jr\.?|Sr\.?|II|III|IV|V)\s*,)[A-Za-z.' -]{2,30}\s*,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV|V)\b)/giu;

const PA_CONTACT_RE =
  /(?:\S+@\S+|\S+(?:yahoo|gmail|hotmail|outlook|comcast|verizon|aol)\.com|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bPA\s+\d{5}(?:-\d{4})?\b|\bP\.?\s*O\.?\s*Box\b|\bR\.?\s*D\.?\s*#?\d|\bR\.?\s*R\.?\s*#?\d|\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Cir|Circle|Way|Blvd|Boulevard|Hwy|Highway|Pike|Terrace|Ter|Trail|Trl|Ext|Pl|Place|Alley|Run|Parkway|Pkwy)\b\.?)/giu;

const PA_FIRM_OR_CPA_RE =
  /\b(?:c\.?p\.?a\.?'?s?|l\.?l\.?p\.?|l\.?l\.?c\.?|p\.?c\.?|p\.?a\.?\s+cpa|inc\.?|corp\.?|company|co\.|associates|accountants?|accounting|auditing|auditors?\s+firm|advisors?|consultants?|partners(?:hip)?|group|services|solutions|berkheimer|keystone\s+collections|maher\s+duessel|boyer\s*(?:&|and)\s*ritter|zelenkofske|brown\s+schultz|baker\s+tilly|trout\s+cpa|rkl|sek\b|smith\s+elliott|herbein|stambaugh|hamilton\s*(?:&|and)\s*musser|weseloh|wessel|young\s+oakes|turnbull|kotzan|hermann|bdo\b|cliftonlarsonallen|marcums?|firm|elected\s+auditors?|appointed\s+auditor|hired\s+auditor|independent\s+auditor)\b|&/iu;

const PA_VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|unfilled|none(?:\s+elected|\s+listed|\s+appointed)?|no\s+(?:candidate|incumbent|nominee|winner|auditor|collector|official)|declined|tbd|tba|n\/a|---+|\*+|blank)$/iu;

const PA_COUNTY_TREASURER_RE =
  /\b(?:county\s+treasurer|dauphin\s+county\s+treasurer|lycoming\s+county\s+treasurer|indiana\s+county\s+treasurer|co\.?\s+treasurer|county\s+treas\.?|treasurer'?s?\s+office|collected\s+by\s+county|county\s+tax\s+claim|berkheimer|keystone\s+collections|jordan\s+tax|municipal\s+tax\s+bureau)\b/iu;

const PA_NON_ELECTED_OFFICE_RE =
  /\b(?:authority|water\s+authority|sewer\s+authority|municipal\s+authority|sanitary\s+authority|ambulance\s+authority|planning\s+commission|zoning(?:\s+hearing|\s+board|\s+officer)?|solicitor|engineer(?:ing\s+firm)?|secretary(?:\s*\/\s*treasurer)?|manager|administrator|clerk|police\s+chief|fire\s+chief|codes?\s+enforcement|building\s+inspector|emergency\s+management|emc\b|roadmaster|sewage\s+(?:enforcement|committee)|seo\b|recreation|parks?\s*(?:&|and)\s*rec|parks?\s+board|library\s+board|shade\s+tree|tree\s+commission|board\s+of\s+health|civil\s+service|vacancy\s+board|right[- ]to[- ]know|open\s+records|appointed\s+auditor|cpa\s+firm|voting\s+location|polling\s+place|school\s+district|school\s+directors?|school\s+secretaries|district\s+judges?|magisterial\s+district|borough\s+staff|township\s+staff|deputy\s+(?:constables?|sheriffs?|clerks?|treasurers?|auditors?|tax\s+collectors?|mayors?))\b/iu;

const PA_BOILERPLATE_NAME_RE =
  /\b(?:year\s+to\s+be(?:\s+elected)?|deputy\s+constables?|term\s+expires?|elected\s+officials?|municipal\s+officials?|borough\s+officials?|township\s+officials?|name\s+address|election\s+year)\b/iu;

function stripPaContact(raw: string): string {
  return words(
    raw
      .replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '')
      .replace(/\u00a0/gu, ' ')
      .replace(PA_FULL_ADDRESS_TO_ZIP_RE, ' ')
      .replace(PA_STREET_WITH_TOWN_RE, ' ')
      .replace(PA_COMMA_TOWN_STATE_ZIP_RE, ' ')
      .replace(PA_CONTACT_RE, ' ')
      .replace(PA_TRAILING_COMMA_TOWN_RE, ' ')
      .replace(/\b\d{5}(?:-\d{4})?\b/gu, ' '),
  );
}

function stripLeaderDots(raw: string): string {
  return words(
    raw
      .replace(/[.\u2026]{2,}/gu, ' ')
      .replace(/\u2026+/gu, ' ')
      .replace(/_{2,}/gu, ' '),
  );
}

/** Parses a PA person name while rejecting firms/CPAs, county-treasurer labels, vacancies, and PII. */
export function parsePaCountyPerson(raw: string): HolderName | null {
  let text = stripLeaderDots(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(
      /\s*\((?:[RDI]|Dem|Rep|Ind|D|R|Chair(?:man|person|woman)?|Vice[- ]?Chair|Pres(?:ident)?|VP|Sec(?:retary)?|Treas(?:urer)?|Appt\.?|Appointed)\)\s*/giu,
      ' ',
    )
    .replace(
      /\s*,\s*(?:Chair(?:man|person|woman)?|Vice[- ]?Chair(?:man|person|woman)?|President|Vice[- ]?President|Secretary|Treasurer|Member|Mayor|Supervisor|Council(?:man|woman|member)?|Auditor|Tax\s+Collector)$/iu,
      '',
    )
    .replace(/^(?:Hon\.|Honorable|Mr\.|Mrs\.|Ms\.|Dr\.|Rev\.)\s+/iu, '')
    .replace(/\s*-\s*(?:[RDI]|Dem|Rep)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || text.length < 4 || text.length > 80) return null;
  if (
    PA_VACANT_RE.test(text) ||
    PA_FIRM_OR_CPA_RE.test(text) ||
    PA_COUNTY_TREASURER_RE.test(text)
  ) {
    return null;
  }
  if (
    PA_NON_ELECTED_OFFICE_RE.test(text) ||
    PA_BOILERPLATE_NAME_RE.test(text) ||
    isNonPersonDirectoryPhrase(text)
  ) {
    return null;
  }
  if (/\d|@|https?:\/\/|www\.|\//iu.test(text) || looksPersonal(text)) return null;

  // Handle "LAST, FIRST [M.]" format when no generational suffix follows the comma.
  if (text.includes(',')) {
    const commaMatch = /^([A-Za-z][A-Za-z' -]+),\s*([A-Za-z][A-Za-z.' -]+)$/u.exec(text);
    if (
      commaMatch?.[1] &&
      commaMatch[2] &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaMatch[2].trim())
    ) {
      text = `${commaMatch[2].trim()} ${commaMatch[1].trim()}`;
    }
  }

  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const clean = cleanHolderWithNameFallback(text);
  if (clean === null || clean.first === null || clean.last === null) return null;
  if (
    PA_VACANT_RE.test(clean.full) ||
    PA_FIRM_OR_CPA_RE.test(clean.full) ||
    PA_COUNTY_TREASURER_RE.test(clean.full)
  ) {
    return null;
  }
  return clean;
}

/** Extracts canonical PA municipality name and kind (`borough` | `township` | `city`) from a heading. */
export function parsePaMunicipalityHeading(
  raw: string,
): { readonly name: string; readonly kind: DirectoryUnitKind } | null {
  const cleaned = stripLeaderDots(raw)
    .replace(/^(?:MUNICIPALITY|BOROUGH|TOWNSHIP)\s*:\s*/iu, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/\s*[-–—:]\s*$/u, '')
    .trim();
  if (cleaned === '' || cleaned.length > 70 || /\d{3,}|@|https?:/iu.test(cleaned)) return null;
  if (PA_NON_ELECTED_OFFICE_RE.test(cleaned)) return null;

  const prefixMatch = /^(Borough|Township|City)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50})$/iu.exec(
    cleaned,
  );
  if (prefixMatch?.[1] && prefixMatch[2]) {
    const kindWord = prefixMatch[1].toLowerCase();
    const kind: DirectoryUnitKind =
      kindWord === 'borough' ? 'borough' : kindWord === 'township' ? 'township' : 'city';
    const rawName = words(prefixMatch[2]);
    return { name: rawName === rawName.toUpperCase() ? normalizeCase(rawName) : rawName, kind };
  }

  const suffixMatch =
    /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(Borough|Boro\.?|Township|Twp\.?|City)$/iu.exec(cleaned);
  if (suffixMatch?.[1] && suffixMatch[2]) {
    const kindWord = suffixMatch[2].toLowerCase();
    const kind: DirectoryUnitKind = kindWord.startsWith('boro')
      ? 'borough'
      : kindWord.startsWith('twp') || kindWord.startsWith('town')
        ? 'township'
        : 'city';
    const rawName = words(suffixMatch[1]);
    if (
      /^(?:board\s+of|office\s+of|county\s+of|district|ward|precinct|municipal|authority|water|sewer)/iu.test(
        rawName,
      )
    ) {
      return null;
    }
    return { name: rawName === rawName.toUpperCase() ? normalizeCase(rawName) : rawName, kind };
  }

  return null;
}

/**
 * Normalizes a PA municipal office label into canonical title + bodyName.
 * Returns null for non-elected / appointed titles.
 */
export function normalizePaMunicipalOffice(
  raw: string,
  unitKind: DirectoryUnitKind,
): { readonly officeTitle: string; readonly bodyName: string | null } | null {
  const cleaned = stripLeaderDots(raw)
    .replace(/\s*\((?:[^)]*(?:ward|district|precinct|seat|at[- ]large|year|yr)[^)]*)\)\s*$/iu, '')
    .replace(/[:–—-]+$/u, '')
    .trim();
  if (cleaned === '' || PA_NON_ELECTED_OFFICE_RE.test(cleaned)) return null;

  if (/^mayor(?:\s*\/\s*executive)?$/iu.test(cleaned)) {
    return unitKind === 'township' ? null : { officeTitle: 'Mayor', bodyName: null };
  }
  if (
    /^(?:tax\s+collector|collector\s+of\s+taxes|borough\s+tax\s+collector|township\s+tax\s+collector)$/iu.test(
      cleaned,
    )
  ) {
    return { officeTitle: 'Tax Collector', bodyName: null };
  }
  if (
    /^(?:elected\s+)?auditors?$|^(?:board\s+of\s+|township\s+|borough\s+|chair,\s*|secretary,\s*)?auditors?$/iu.test(
      cleaned,
    )
  ) {
    return { officeTitle: 'Auditor', bodyName: 'Board of Auditors' };
  }
  if (
    /^(?:board\s+of\s+)?supervisors?$|^township\s+supervisors?$|^supervisor\s+(?:chair|member|president)/iu.test(
      cleaned,
    )
  ) {
    return { officeTitle: 'Board of Supervisors', bodyName: 'Board of Supervisors' };
  }
  if (/^(?:board\s+of\s+)?commissioners?$|^township\s+commissioners?$/iu.test(cleaned)) {
    return { officeTitle: 'Board of Commissioners', bodyName: 'Board of Commissioners' };
  }
  if (
    /^(?:borough\s+|city\s+)?council(?:\s+members?)?$|^council(?:man|woman|person|member)$/iu.test(
      cleaned,
    )
  ) {
    return { officeTitle: 'Council', bodyName: 'Council' };
  }
  if (/^constables?$/iu.test(cleaned)) {
    return { officeTitle: 'Constable', bodyName: null };
  }
  if (/^judge\s+of\s+elections?$/iu.test(cleaned)) {
    return { officeTitle: 'Judge of Election', bodyName: 'Election Board' };
  }
  if (/^(?:majority\s+|minority\s+)?inspector\s+of\s+elections?$/iu.test(cleaned)) {
    const label = /^majority/iu.test(cleaned)
      ? 'Majority Inspector of Election'
      : /^minority/iu.test(cleaned)
        ? 'Minority Inspector of Election'
        : 'Inspector of Election';
    return { officeTitle: label, bodyName: 'Election Board' };
  }
  return null;
}

/**
 * Parses Somerset's compound year notation (`2029-2027` -> term ends 2029, next ballot 2027) as
 * well as single 4-digit term-end years (`2027` -> term ends 2027-12-31).
 */
export function parseSomersetTermSpec(raw: string): {
  readonly termEnd: string;
  readonly electionYears: readonly number[];
} | null {
  const pair = /\b(20\d{2})\s*[-–/]\s*(20\d{2})\b/u.exec(raw);
  if (pair?.[1] && pair[2]) {
    const y1 = Number(pair[1]);
    const y2 = Number(pair[2]);
    // Somerset prints `TERM_END-VOTE_YEAR` (e.g. `2029-2027` = term ends 2029, voted in 2027).
    if (y1 > y2) {
      return { termEnd: `${String(y1)}-12-31`, electionYears: [y2] };
    }
    // Standard range `2025-2029`: term ends in the later year.
    return { termEnd: `${String(y2)}-12-31`, electionYears: [] };
  }
  const single = /\b(20\d{2})\b/u.exec(raw);
  if (single?.[1]) {
    return { termEnd: `${single[1]}-12-31`, electionYears: [] };
  }
  return null;
}

function normalizePartyCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase();
  if (t === 'R' || t === 'REP' || t === 'REPUBLICAN') return 'Republican';
  if (t === 'D' || t === 'DEM' || t === 'DEMOCRAT' || t === 'DEMOCRATIC') return 'Democratic';
  if (t === 'I' || t === 'IND' || t === 'INDEPENDENT') return 'Independent';
  if (t === 'L' || t === 'LIB' || t === 'LIBERTARIAN') return 'Libertarian';
  return null;
}

const ORDINAL_WARD_MAP: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
};

function extractSeatOrWard(raw: string): string | null {
  const wardAfter = /\bWard\s+(\d+|[A-Z])\b/iu.exec(raw);
  if (wardAfter?.[1]) return `Ward ${wardAfter[1].toUpperCase()}`;
  const wardOrdinal = /\b(\d+)(?:st|nd|rd|th)?\s+Ward\b/iu.exec(raw);
  if (wardOrdinal?.[1]) return `Ward ${wardOrdinal[1]}`;
  const wardWord =
    /\b(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s+Ward\b/iu.exec(raw);
  if (wardWord?.[1]) {
    const num = ORDINAL_WARD_MAP[wardWord[1].toLowerCase()];
    if (num !== undefined) return `Ward ${num}`;
  }
  const dist = /\b(?:District|Precinct|Pct\.?)\s+(\d+(?:-\d+)?|[A-Z])\b/iu.exec(raw);
  if (dist?.[1]) return `Precinct ${dist[1].toUpperCase()}`;
  const seat = /\b(?:Seat|Pos(?:ition)?)\s+#?(\d+)\b/iu.exec(raw);
  if (seat?.[1]) return `Seat ${seat[1]}`;
  return null;
}

function pushPaRow(
  rows: DirectoryRow[],
  seen: Set<string>,
  ctx: PaCountyParseContext,
  input: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly holder: HolderName | null;
    readonly vacant?: boolean;
    readonly party?: string | null;
    readonly termEnd?: string | null;
    readonly electionYears?: readonly number[];
    readonly quote: string;
  },
): void {
  const termEnd = input.termEnd ?? null;
  if (termEnd !== null && isTermEndBeyondReaderFloor(termEnd, ctx.readOn)) return;
  const safeQuote = stripPaContact(input.quote);
  if (safeQuote === '' || looksPersonal(safeQuote)) return;

  const row = directoryRow({
    directory: ctx.directory,
    unit: {
      state: 'PA',
      name: input.unitName,
      kind: input.unitKind,
      county: ctx.county,
    },
    officeTitle: input.officeTitle,
    bodyName: input.bodyName,
    seat: input.seat,
    holder: input.holder,
    party: input.party ?? null,
    termEnd,
    electionYears: input.electionYears ?? [],
    ...(input.vacant === true ? { vacant: true } : {}),
    sourceUrl: ctx.sourceUrl,
    quote: safeQuote,
    readOn: ctx.readOn,
    asOf: ctx.asOf,
  });
  if (rowCarriesContact(row)) return;

  const dedupKey = input.vacant
    ? [
        'vacant',
        row.unit.name.toLowerCase(),
        row.unit.kind ?? '',
        row.officeTitle?.toLowerCase() ?? '',
        row.seat?.toLowerCase() ?? '',
        row.termEnd ?? '',
        String(rows.length),
      ].join('|')
    : [
        'holder',
        row.unit.name.toLowerCase(),
        row.unit.kind ?? '',
        row.officeTitle?.toLowerCase() ?? '',
        row.seat?.toLowerCase() ?? '',
        row.holder
          ? (nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase())
          : '',
      ].join('|');
  if (seen.has(dedupKey)) return;
  seen.add(dedupKey);
  rows.push(row);
}

export function pdfPagesToTextLines(pages: readonly (readonly PdfLine[])[]): string[] {
  const out: string[] = [];
  for (const page of pages) {
    for (const line of page) {
      const joined = words(line.map((item) => item.str).join(' '));
      if (joined !== '') out.push(joined);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Dauphin County Municipal Officials (`pa-dauphin-local-directory`)
// ---------------------------------------------------------------------------

/** Discovers the Municipal Officials PDF link from Dauphin County's landing page, if present. */
export function discoverDauphinPdfUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  const candidates: string[] = [];
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (!/\.pdf(?:\?|$)|\/document|\/media|\/getmedia/iu.test(href)) return;
    if (!/municipal\s+officials|elected\s+officials/iu.test(`${href} ${text}`)) return;
    try {
      candidates.push(new URL(href, baseUrl).href);
    } catch {
      // ignore invalid href
    }
  });
  return candidates[0] ?? null;
}

const DAUPHIN_LEADING_UNIT_RE =
  /^((?:Borough|Township|City)\s+of\s+[A-Za-z][A-Za-z.' -]{1,40}|[A-Za-z][A-Za-z.' -]{1,40}?\s+(?:Borough|Boro\.?|Township|Twp\.?|City))\s+(.+)$/iu;

const DAUPHIN_OFFICE_CORE = String.raw`(?:(?:Borough|City|Township|Elected|Board\s+of)\s+)?(?:Tax\s+Collector|Collector\s+of\s+Taxes|Supervisors?|Commissioners?|Council(?:\s+Members?|men|women|man|woman|person|persons|member)?|Auditors?|Mayor(?:\s*\/\s*Executive)?|Constables?|Judge\s+of\s+Elections?|(?:Majority\s+|Minority\s+)?Inspector\s+of\s+Elections?)`;

const DAUPHIN_SEAT_QUALIFIER = String.raw`(?:\s*[-–—:,]?\s*(?:\((?:[^)]*(?:ward|district|precinct|seat|at[- ]large|year|yr|term)[^)]*)\)|(?:Ward|District|Precinct|Pct\.?|Seat|Pos(?:ition)?)\s+#?(?:\d+(?:-\d+)?|[A-Z])|(?:\d+(?:st|nd|rd|th)?|First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s+Ward|At[- ]Large))`;

const DAUPHIN_OFFICE_BOUNDARY_RE = new RegExp(
  `^(${DAUPHIN_OFFICE_CORE})(${DAUPHIN_SEAT_QUALIFIER}?)(?:\\s*[-–—:]\\s*|\\s+)(.+)$`,
  'iu',
);

const DAUPHIN_NON_ELECTED_LEADING_RE =
  /^(?:(?:Borough|City|Township|Municipal|Water|Sewer|Sanitary)\s+)?(?:Authority|Planning\s+Commission|Zoning(?:\s+Hearing|\s+Board|\s+Officer)?|Solicitor|Engineer|Secretary|Manager|Administrator|Clerk|Police\s+Chief|Fire\s+Chief|Code\s+Enforcement|Building\s+Inspector|Emergency\s+Management|Roadmaster|Sewage\s+Enforcement|Appointed\s+Auditor|CPA\s+Firm|Deputy\s+(?:Constables?|Sheriffs?|Clerks?|Treasurers?|Auditors?|Tax\s+Collectors?|Mayors?))\b/iu;

const DAUPHIN_TRAILING_PARTY_RE =
  /\s+\(?(R|D|I|L|Rep\.?|Dem\.?|Ind\.?|Lib\.?|Republican|Democratic|Democrat|Independent|Libertarian)\)?$/u;

const DAUPHIN_BARE_TREASURER_RE = /^(?:county\s+)?treasurer(?:'?s?\s+office)?$/iu;

function extractDauphinTrailingYearsAndParty(raw: string): {
  readonly name: string;
  readonly party: string | null;
  readonly years: readonly number[];
} {
  const years: number[] = [];
  for (const m of raw.matchAll(/\b(20\d{2})\b/gu)) {
    years.push(Number(m[1]));
  }
  let name = words(raw.replace(/\b20\d{2}\b/gu, '').replace(/\s*[-–—/]\s*$/u, ''));
  let party: string | null = null;
  const partyMatch = DAUPHIN_TRAILING_PARTY_RE.exec(name);
  if (partyMatch?.[1] !== undefined) {
    const token = partyMatch[1].replace(/\.$/u, '');
    const parsedParty = normalizePartyCode(token);
    if (parsedParty !== null) {
      party = parsedParty;
      name = words(name.slice(0, partyMatch.index));
    }
  }
  return { name, party, years };
}

/**
 * Parses Dauphin County's Municipal Officials table (PDF text lines or HTML rows).
 * Handles both multi-space/tab-delimited rows and single-space PDF text lines by splitting on
 * office-word boundaries. One row per seat with term end and next ballot year; excludes hired CPA /
 * accounting firms under Auditors and non-person placeholders such as "County Treasurer" in place
 * of a tax collector; emits explicit vacant seats with paper URL and edition date (`2026-02-17`).
 */
export function parsePaDauphinDirectoryLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let inExcludedSection = false;

  const emitDauphinSeat = (input: {
    readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
    readonly office: { readonly officeTitle: string; readonly bodyName: string | null };
    readonly seat: string | null;
    readonly nameCell: string;
    readonly party: string | null;
    readonly years: readonly number[];
  }): void => {
    const seat = input.seat ?? extractSeatOrWard(input.nameCell);
    const termEnd = input.years[0] !== undefined ? String(input.years[0]) : null;
    const electionYears = input.years[1] !== undefined ? [input.years[1]] : [];

    // Hired CPA / accounting firms under Auditors and County Treasurer placeholders for Tax
    // Collector are strictly excluded (neither holder nor vacant).
    if (
      PA_FIRM_OR_CPA_RE.test(input.nameCell) ||
      PA_COUNTY_TREASURER_RE.test(input.nameCell) ||
      (input.office.officeTitle === 'Tax Collector' &&
        DAUPHIN_BARE_TREASURER_RE.test(input.nameCell))
    ) {
      return;
    }

    if (input.nameCell === '' || PA_VACANT_RE.test(input.nameCell)) {
      pushPaRow(rows, seen, ctx, {
        unitName: input.unit.name,
        unitKind: input.unit.kind,
        officeTitle: input.office.officeTitle,
        bodyName: input.office.bodyName,
        seat,
        holder: null,
        vacant: true,
        termEnd,
        electionYears,
        quote: `${input.unit.name} ${input.unit.kind} | ${input.office.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
      });
      return;
    }

    const holder = parsePaCountyPerson(input.nameCell);
    if (holder === null) return;
    pushPaRow(rows, seen, ctx, {
      unitName: input.unit.name,
      unitKind: input.unit.kind,
      officeTitle: input.office.officeTitle,
      bodyName: input.office.bodyName,
      seat,
      holder,
      party: input.party,
      termEnd,
      electionYears,
      quote: `${input.unit.name} ${input.unit.kind} | ${input.office.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    });
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (
      line === '' ||
      /^(?:Page\s+\d|Dauphin\s+County|Municipal\s+Officials|Office\s+Name\s+Term)/iu.test(line)
    ) {
      continue;
    }

    // Detect tabular rows separated by tabs or 2+ spaces:
    // Format A: Municipality | Office | Name (or Vacant) | TermEnd | NextBallot
    // Format B: Office | Name (or Vacant) | Party | TermEnd | NextBallot (under municipality heading)
    const cols = rawLine
      .split(/\t|\s{2,}/u)
      .map((c) => words(c))
      .filter((c) => c !== '');

    if (cols.length === 1) {
      const unitHeading = parsePaMunicipalityHeading(line);
      if (unitHeading !== null) {
        currentUnit = unitHeading;
        currentOffice = null;
        inExcludedSection = false;
        continue;
      }
      if (PA_NON_ELECTED_OFFICE_RE.test(line)) {
        inExcludedSection = true;
        currentOffice = null;
        continue;
      }
      if (currentUnit !== null) {
        const officeHeading = normalizePaMunicipalOffice(line, currentUnit.kind);
        if (officeHeading !== null) {
          currentOffice = officeHeading;
          inExcludedSection = false;
          continue;
        }
      }

      // Single-space PDF text lines: split on municipality prefix (if present) and office-word
      // boundary (e.g. "Royalton Borough Mayor Alex Sample R 2029 2029" or
      // "Council Member Ward 1 Morgan Example D 2029").
      let working = line;
      const leadUnitMatch = DAUPHIN_LEADING_UNIT_RE.exec(working);
      if (leadUnitMatch?.[1] && leadUnitMatch[2]) {
        const parsedLeadUnit = parsePaMunicipalityHeading(leadUnitMatch[1]);
        const restAfterUnit = words(leadUnitMatch[2]);
        if (
          parsedLeadUnit !== null &&
          (DAUPHIN_OFFICE_BOUNDARY_RE.test(restAfterUnit) ||
            DAUPHIN_NON_ELECTED_LEADING_RE.test(restAfterUnit))
        ) {
          currentUnit = parsedLeadUnit;
          currentOffice = null;
          inExcludedSection = false;
          working = restAfterUnit;
        }
      }
      if (currentUnit === null) continue;

      if (DAUPHIN_NON_ELECTED_LEADING_RE.test(working)) {
        inExcludedSection = true;
        currentOffice = null;
        continue;
      }

      const officeBoundary = DAUPHIN_OFFICE_BOUNDARY_RE.exec(working);
      if (officeBoundary?.[1] && officeBoundary[3]) {
        const officeCore = words(officeBoundary[1]);
        const seatPart = words(officeBoundary[2] ?? '');
        const restPart = words(officeBoundary[3]);
        const parsedOffice = normalizePaMunicipalOffice(officeCore, currentUnit.kind);
        if (parsedOffice === null) continue;
        currentOffice = parsedOffice;
        inExcludedSection = false;
        const seat = extractSeatOrWard(`${officeCore} ${seatPart}`);
        const { name, party, years } = extractDauphinTrailingYearsAndParty(restPart);
        emitDauphinSeat({
          unit: currentUnit,
          office: currentOffice,
          seat,
          nameCell: name,
          party,
          years,
        });
        continue;
      }

      // Under an active municipality and office heading, parse a single-space person/vacant line.
      if (currentOffice !== null && !inExcludedSection) {
        const { name, party, years } = extractDauphinTrailingYearsAndParty(working);
        if (years.length > 0 || PA_VACANT_RE.test(name)) {
          emitDauphinSeat({
            unit: currentUnit,
            office: currentOffice,
            seat: extractSeatOrWard(working),
            nameCell: name,
            party,
            years,
          });
        }
      }
      continue;
    }

    if (cols.length >= 2) {
      // Check if first column is a municipality name.
      let idx = 0;
      const col0Unit = parsePaMunicipalityHeading(cols[0] ?? '');
      if (col0Unit !== null) {
        currentUnit = col0Unit;
        currentOffice = null;
        inExcludedSection = false;
        idx = 1;
      }
      if (currentUnit === null) continue;

      const officeCell = cols[idx] ?? '';
      if (PA_NON_ELECTED_OFFICE_RE.test(officeCell)) {
        inExcludedSection = true;
        continue;
      }
      const parsedOffice = normalizePaMunicipalOffice(officeCell, currentUnit.kind);
      let seat = extractSeatOrWard(officeCell);
      let nameCell = '';
      let restCols: string[] = [];

      if (parsedOffice !== null) {
        currentOffice = parsedOffice;
        inExcludedSection = false;
        nameCell = cols[idx + 1] ?? '';
        restCols = cols.slice(idx + 2);
      } else if (currentOffice !== null && !inExcludedSection) {
        nameCell = cols[idx] ?? '';
        restCols = cols.slice(idx + 1);
      } else {
        continue;
      }

      // Extract term end and next ballot years from remaining columns.
      const years: number[] = [];
      let party: string | null = null;
      for (const cell of restCols) {
        const p = normalizePartyCode(cell);
        if (p !== null) {
          party = p;
          continue;
        }
        for (const m of cell.matchAll(/\b(20\d{2})\b/gu)) {
          years.push(Number(m[1]));
        }
      }
      // Also check if a year or party sat at the end of nameCell when columns were tight.
      if (years.length === 0) {
        const extracted = extractDauphinTrailingYearsAndParty(nameCell);
        years.push(...extracted.years);
        if (party === null && extracted.party !== null) party = extracted.party;
        nameCell = extracted.name;
      }
      if (seat === null) seat = extractSeatOrWard(nameCell);

      emitDauphinSeat({
        unit: currentUnit,
        office: currentOffice,
        seat,
        nameCell,
        party,
        years,
      });
    }
  }

  return rows;
}

/** Parses Dauphin County Municipal Officials HTML table if rendered directly on the page. */
export function parsePaDauphinHtml(
  html: string,
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const lines: string[] = [];
  $('table tr').each((_i, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((_j, td) => words($(td).text()))
      .get();
    if (cells.length >= 2) lines.push(cells.join('\t'));
  });
  if (lines.length === 0) {
    $('h2, h3, h4, p, li').each((_i, el) => {
      const t = words($(el).text());
      if (t !== '') lines.push(t);
    });
  }
  return parsePaDauphinDirectoryLines(lines, ctx);
}

// ---------------------------------------------------------------------------
// 2. Somerset County Directory (`pa-somerset-local-directory`)
// ---------------------------------------------------------------------------

const SOMERSET_CODE_OFFICE: Readonly<
  Record<string, { readonly officeTitle: string; readonly bodyName: string | null }>
> = {
  A: { officeTitle: 'Auditor', bodyName: 'Board of Auditors' },
  AUD: { officeTitle: 'Auditor', bodyName: 'Board of Auditors' },
  S: { officeTitle: 'Board of Supervisors', bodyName: 'Board of Supervisors' },
  SUP: { officeTitle: 'Board of Supervisors', bodyName: 'Board of Supervisors' },
  C: { officeTitle: 'Council', bodyName: 'Council' },
  M: { officeTitle: 'Mayor', bodyName: null },
  TC: { officeTitle: 'Tax Collector', bodyName: null },
  CON: { officeTitle: 'Constable', bodyName: null },
  JE: { officeTitle: 'Judge of Election', bodyName: 'Election Board' },
  MI: { officeTitle: 'Inspector of Election', bodyName: 'Election Board' },
  MAJ: { officeTitle: 'Majority Inspector of Election', bodyName: 'Election Board' },
  MIN: { officeTitle: 'Minority Inspector of Election', bodyName: 'Election Board' },
};

/**
 * Parses Somerset County's directory lines (`2025Directory.pdf`).
 * - Handles boards, councils, mayors, auditors, collectors, constables, and election-board
 *   judges/inspectors.
 * - Interprets `2029-2027` as term ending `2029-12-31` and next ballot year `2027`.
 * - Emits Somerset's nameless vacant lines (e.g. `A - 2027`, `S - 2029-2027`, `Auditor - 2027`)
 *   explicitly with `vacant: true` and `holder: null`.
 * - Strips all home addresses, phones, and emails before row creation.
 */
export function parsePaSomersetDirectoryLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let currentPrecinct: string | null = null;
  let inExcluded = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (
      line === '' ||
      /^Page\s+\d/iu.test(line) ||
      /^(?:YEAR\s+TO\s+BE(?:\s+ELECTED)?|TERM\s+EXPIRES?|OFFICE\s+AND\s+OFFICIALS|ADDRESS\s+DEC\.?\s*31|NAME\s+ADDRESS|SOMERSET\s+COUNTY|VOTER\s+REGISTRATION|ELECTED\s+OFFICIALS?|MUNICIPAL\s+OFFICIALS?|COURTS|MISCELLANEOUS|BOARD\s+OF\s+ASSESSMENT\s+APPEALS|RECORDS\s+MANAGEMENT)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Skip pure street/city/phone contact continuation lines and officer-summary/annotation lines.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]{2,30},\s*PA\s+\d{5}(?:-\d{4})?$|per\s+|\(reappointed\b|(?:Pres(?:ident)?|V\.?\s*P\.?|Vice[- ]?Pres(?:ident)?|Chrm\.?|V\.?\s*Chrm\.?|Chair(?:man|person)?|Vice[- ]?Chair(?:man|person)?)\s*[-–—])/iu.test(
        line,
      )
    ) {
      continue;
    }

    const unitHeading = parsePaMunicipalityHeading(line);
    if (unitHeading !== null) {
      currentUnit = unitHeading;
      currentOffice = null;
      currentPrecinct = null;
      inExcluded = false;
      continue;
    }

    if (currentUnit === null) continue;

    // Detect precinct/district sub-headings for election board officers.
    const pctHeading = /^(Precinct|District|Ward)\s+([A-Za-z0-9-]+)$/iu.exec(line);
    if (pctHeading?.[1] && pctHeading[2]) {
      currentPrecinct = `${pctHeading[1]} ${pctHeading[2]}`;
      continue;
    }

    if (PA_NON_ELECTED_OFFICE_RE.test(line)) {
      inExcluded = true;
      currentOffice = null;
      continue;
    }

    // Somerset prints column headers inline with the office heading, e.g.
    // "BOROUGH COUNCIL ADDRESS DEC. 31 PARTY" or "TOWNSHIP SUPERVISOR ADDRESS DEC. 31 PARTY".
    const headingCandidate = words(
      line.replace(/\s+ADDRESS(?:\s+DEC\.?\s*31)?(?:\s+PARTY)?$/iu, ''),
    );
    const headingOffice = normalizePaMunicipalOffice(headingCandidate, currentUnit.kind);
    if (headingOffice !== null && !/\b20\d{2}\b/u.test(line)) {
      currentOffice = headingOffice;
      inExcluded = false;
      continue;
    }

    if (inExcluded) continue;

    // Skip explicitly resigned officeholders (e.g. "(res 7/23)" / "(res 5/28/2026)").
    if (/\(\s*res(?:\.|igned)?\b/iu.test(line)) continue;

    // Single-letter "A" is only read as Auditor inside the Auditors section; in other sections it
    // marks an appointed incumbent ("A - <Name> ... 2029-2027 R") or an appointed vacancy.
    const somersetCodeOffice = (code: string) => {
      if (code === 'A' && currentOffice?.officeTitle !== 'Auditor') return undefined;
      return SOMERSET_CODE_OFFICE[code];
    };

    // Check Somerset nameless vacant pattern first: "A - 2027" (only under Auditors), "S - 2029-2027"
    const codeVacant =
      /^([A-Z]{1,3})\s*[-–—]\s*((?:20\d{2})(?:\s*[-–/]\s*20\d{2})?)(?:\s+([RDI]|NP))?$/u.exec(line);
    if (codeVacant?.[1] && codeVacant[2]) {
      const mapped = somersetCodeOffice(codeVacant[1]);
      const spec = parseSomersetTermSpec(codeVacant[2]);
      if (mapped !== undefined && spec !== null) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: mapped.officeTitle,
          bodyName: mapped.bodyName,
          seat: currentPrecinct,
          holder: null,
          vacant: true,
          termEnd: spec.termEnd,
          electionYears: spec.electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${mapped.officeTitle} | ${line}`,
        });
        continue;
      }
      if (codeVacant[1] === 'A') continue;
    }

    // Label + empty/dash + year: "Auditor - 2027" or "Supervisor - 2029-2027" or "Vacant - 2027"
    const labelVacant =
      /^([A-Za-z ]+?)\s*[-–—:]\s*(?:Vacant\s*[-–—]?\s*)?((?:20\d{2})(?:\s*[-–/]\s*20\d{2})?)$/iu.exec(
        line,
      );
    if (labelVacant?.[1] && labelVacant[2]) {
      const labelOffice =
        normalizePaMunicipalOffice(labelVacant[1], currentUnit.kind) ??
        (PA_VACANT_RE.test(labelVacant[1].trim()) ? currentOffice : null);
      const spec = parseSomersetTermSpec(labelVacant[2]);
      if (labelOffice !== null && spec !== null) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: labelOffice.officeTitle,
          bodyName: labelOffice.bodyName,
          seat: currentPrecinct,
          holder: null,
          vacant: true,
          termEnd: spec.termEnd,
          electionYears: spec.electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${labelOffice.officeTitle} | ${line}`,
        });
        continue;
      }
    }

    // Inline code + person + term: "A - Jane Sample 2029-2027 R" or "S - Jane Sample 2029-2027".
    // Under non-Auditor sections (e.g. Township Supervisor / Borough Council), "A - <Name>"
    // marks a seated appointed incumbent holding the current office until the next election.
    let lineOffice = currentOffice;
    let body = line;
    const inlineCode = /^([A-Z]{1,3})\s*[-–—]\s*(.+)$/u.exec(line);
    if (inlineCode?.[1] && inlineCode[2] && somersetCodeOffice(inlineCode[1]) !== undefined) {
      lineOffice = somersetCodeOffice(inlineCode[1]) ?? null;
      body = inlineCode[2].trim();
    } else if (inlineCode?.[1] === 'A' && inlineCode[2] !== undefined) {
      if (currentOffice === null) continue;
      lineOffice = currentOffice;
      body = inlineCode[2].trim();
    } else {
      const inlineOffice = /^([A-Za-z ]+?)\s*:\s*(.+)$/u.exec(line);
      if (inlineOffice?.[1] && inlineOffice[2]) {
        const mapped = normalizePaMunicipalOffice(inlineOffice[1], currentUnit.kind);
        if (mapped !== null) {
          lineOffice = mapped;
          body = inlineOffice[2].trim();
        }
      }
    }

    if (lineOffice === null) continue;

    // Extract term spec and optional trailing party code, then strip any trailing address/town/phone.
    const spec = parseSomersetTermSpec(body);
    let party: string | null = null;
    const partyMatch = /\s+\(?([RDI]|NP|Rep|Dem|Ind)\)?\s*$/iu.exec(body);
    if (partyMatch?.[1]) {
      party = normalizePartyCode(partyMatch[1]);
      body = body.slice(0, partyMatch.index).trim();
    }
    const namePart = words(
      stripPaContact(
        body.replace(/\b20\d{2}\s*[-–/]\s*20\d{2}\b/gu, ' ').replace(/\b20\d{2}\b/gu, ' '),
      )
        .replace(/^[-–—,:;]+/u, '')
        .replace(/[-–—,:;]+$/u, ''),
    );

    if (namePart === '' || PA_VACANT_RE.test(namePart)) {
      if (spec !== null) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: lineOffice.officeTitle,
          bodyName: lineOffice.bodyName,
          seat: currentPrecinct ?? extractSeatOrWard(line),
          holder: null,
          vacant: true,
          termEnd: spec.termEnd,
          electionYears: spec.electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${lineOffice.officeTitle} | Vacant | ${spec.termEnd}`,
        });
      }
      continue;
    }

    if (PA_FIRM_OR_CPA_RE.test(namePart) || PA_COUNTY_TREASURER_RE.test(namePart)) continue;
    const holder = parsePaCountyPerson(namePart);
    if (holder === null) continue;

    pushPaRow(rows, seen, ctx, {
      unitName: currentUnit.name,
      unitKind: currentUnit.kind,
      officeTitle: lineOffice.officeTitle,
      bodyName: lineOffice.bodyName,
      seat: currentPrecinct ?? extractSeatOrWard(line),
      holder,
      party,
      termEnd: spec?.termEnd ?? null,
      electionYears: spec?.electionYears ?? [],
      quote: `${currentUnit.name} ${currentUnit.kind} | ${lineOffice.officeTitle} | ${holder.full}${spec ? ` | ${spec.termEnd}` : ''}`,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 3. Huntingdon County Municipal Officials (`pa-huntingdon-local-directory`)
// ---------------------------------------------------------------------------

/**
 * Parses Huntingdon County's Municipal Officials directory (`2026-Municipal-Officials_Contacts-9-18-2026.pdf`).
 * - Name and address span three lines; strips all street addresses, phones, emails, and ZIPs.
 * - Stops reading a municipality's elected officers immediately at any `Authority` heading (water,
 *   sewer, or municipal authority boards follow the council in Huntingdon's book).
 * - Prints no term end years (`termEnd: null`, `asOf: '2026-09-18'`).
 */
export function parsePaHuntingdonDirectoryLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let stoppedAtAuthority = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^Page\s+\d/iu.test(line)) continue;

    // A new municipality heading resets authority stop state. Huntingdon prints combined headings
    // such as "Alexandria Borough Council" or "Barree Township Supervisors" as well as bare unit
    // headings ("Alexandria Borough").
    if (!/\bAuthority\b/iu.test(line)) {
      const unitHeading = parsePaMunicipalityHeading(line);
      if (unitHeading !== null) {
        currentUnit = unitHeading;
        currentOffice = null;
        stoppedAtAuthority = false;
        continue;
      }
      const combined =
        /^([A-Za-z][A-Za-z.' -]{1,50}?\s+(?:Borough|Boro\.?|Township|Twp\.?|City))\s+(.+)$/iu.exec(
          line,
        );
      if (combined?.[1] && combined[2]) {
        const combinedUnit = parsePaMunicipalityHeading(combined[1]);
        const suffix = words(combined[2]);
        if (combinedUnit !== null && !PA_NON_ELECTED_OFFICE_RE.test(suffix)) {
          const combinedOffice = normalizePaMunicipalOffice(suffix, combinedUnit.kind);
          if (combinedOffice !== null) {
            currentUnit = combinedUnit;
            currentOffice = combinedOffice;
            stoppedAtAuthority = false;
            continue;
          }
          if (
            /^(?:Officials?|Directory|Contacts?|Government|Municipal\s+Officials?)$/iu.test(suffix)
          ) {
            currentUnit = combinedUnit;
            currentOffice = null;
            stoppedAtAuthority = false;
            continue;
          }
        }
      }
    }

    if (currentUnit === null) continue;

    // Huntingdon trap: water/sewer/municipal authorities and non-elected staff/board sections
    // follow the council — close the active office immediately so authority/staff names never mix
    // into council rows, while allowing later explicit elected headings (e.g. Auditors, Mayor) to
    // resume cleanly for their own office.
    if (/\bAuthority\b/iu.test(line) || /^(?:PHYSICAL\s+ADDRESS|MUST\s+ATTEND)/iu.test(line)) {
      stoppedAtAuthority = true;
      currentOffice = null;
      continue;
    }

    // Skip address, phone, meeting-time, and pure city/state/ZIP continuation lines (do NOT drop
    // name lines that carry an inline email, phone, or ALL-CAPS "CITY, PA ZIP" tail after the
    // person's name — those are stripped below).
    const isPureCityStateZip =
      /^[A-Za-z .'-]{2,28},\s*PA\s+\d{5}(?:-\d{4})?$/iu.test(line) &&
      !/[a-z]\s+[A-Z]{2,}/u.test(line);
    if (
      isPureCityStateZip ||
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|Phone|Fax|Email|Website|Meetings?\b|Office\s+Hours|https?:\/\/|www\.)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Check inline "Office: Name" or pure office heading.
    const colon = /^([A-Za-z /&-]+?)\s*:\s*(.+)$/u.exec(line);
    if (colon?.[1] && colon[2]) {
      const left = words(colon[1]);
      if (PA_NON_ELECTED_OFFICE_RE.test(left)) {
        currentOffice = null;
        continue;
      }
      const mapped = normalizePaMunicipalOffice(left, currentUnit.kind);
      if (mapped !== null) {
        stoppedAtAuthority = false;
        currentOffice = mapped;
        const nameClean = stripPaContact(colon[2]);
        const holder = parsePaCountyPerson(nameClean);
        if (holder !== null) {
          pushPaRow(rows, seen, ctx, {
            unitName: currentUnit.name,
            unitKind: currentUnit.kind,
            officeTitle: mapped.officeTitle,
            bodyName: mapped.bodyName,
            seat: extractSeatOrWard(left),
            holder,
            quote: `${currentUnit.name} ${currentUnit.kind} | ${mapped.officeTitle} | ${holder.full}`,
          });
        }
        continue;
      }
    }

    if (PA_NON_ELECTED_OFFICE_RE.test(line)) {
      currentOffice = null;
      continue;
    }

    const headingOffice = normalizePaMunicipalOffice(line, currentUnit.kind);
    if (headingOffice !== null) {
      stoppedAtAuthority = false;
      currentOffice = headingOffice;
      continue;
    }

    if (stoppedAtAuthority || currentOffice === null) continue;

    // Name line inside a 3-line block (e.g. "President Jane Sample email@example.org 814-555-0100",
    // "Vice Chairman John Example", "Member Casey Fiction ALEXANDRIA, PA 16611", or "Drew Example, President").
    const withoutLeadingRole = words(
      line
        .replace(
          /^(?:Vice[- ]?President|President|Vice[- ]?Chair(?:man|person|woman)?|Chair(?:man|person|woman)?|Council\s*members?|Supervisors?|Members?|Auditors?|Mayor|Tax\s+Collector)\s+/iu,
          '',
        )
        // Huntingdon prints ALL-CAPS city names directly after the person's surname without a comma,
        // e.g. "Casey Fiction ALEXANDRIA, PA 16611" or "Alex Sample HUNTINGDON, PA 16652".
        .replace(/\s+[A-Z][A-Z .'-]{1,28},\s*PA\s+\d{5}(?:-\d{4})?\b.*$/u, '')
        // Strip inline PO Box / street tail printed on the same line after the person's name.
        .replace(/\s+(?:P\.?\s*O\.?\s*Box|PO\s+BOX)\b.*$/iu, ''),
    );
    const nameClean = stripPaContact(withoutLeadingRole);
    const holder = parsePaCountyPerson(nameClean);
    if (holder === null) continue;
    pushPaRow(rows, seen, ctx, {
      unitName: currentUnit.name,
      unitKind: currentUnit.kind,
      officeTitle: currentOffice.officeTitle,
      bodyName: currentOffice.bodyName,
      seat: extractSeatOrWard(line),
      holder,
      quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | ${holder.full}`,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 4. Lycoming County Borough & Township Officials (`pa-lycoming-local-directory`)
// ---------------------------------------------------------------------------

/**
 * Parses Lycoming County's one-municipality-per-page officials PDF
 * (`BoroughTownshipOfficials.pdf`, April 22, 2026).
 * - Prints each official **name-first**: person name (or Vacant / County Treasurer), then term
 *   end year, then the office line (including warded titles like `Council (2nd Ward)`). Buffers
 *   the pending name/vacancy and closes it when its trailing office line arrives so no person is
 *   ever assigned to the previous official's office.
 * - Covers boards of supervisors, councils, mayors, auditors, and tax collectors of 51 units.
 * - Excludes Williamsport (city absent from the borough/township list).
 * - Excludes County Treasurer tax-collector placeholders (25 municipalities).
 * - Emits explicit vacant seats (58 seats) with paper URL and edition date (`2026-04-22`).
 * - Strips all home addresses and contact details.
 */
export function parsePaLycomingDirectoryLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  type PendingEntry = {
    readonly rawName: string;
    readonly vacant: boolean;
    readonly excludedName: boolean;
    termEnd: string | null;
    electionYears: readonly number[];
  };
  let pending: PendingEntry | null = null;

  const emitPendingForOffice = (
    unit: { readonly name: string; readonly kind: DirectoryUnitKind },
    entry: PendingEntry,
    office: { readonly officeTitle: string; readonly bodyName: string | null },
    officeRaw: string,
    extraYears: readonly number[] = [],
  ): void => {
    if (entry.excludedName) return;
    const termEnd = entry.termEnd ?? (extraYears[0] !== undefined ? String(extraYears[0]) : null);
    const electionYears =
      entry.electionYears.length > 0
        ? entry.electionYears
        : extraYears[1] !== undefined
          ? [extraYears[1]]
          : [];
    const seat = extractSeatOrWard(officeRaw);
    if (entry.vacant) {
      pushPaRow(rows, seen, ctx, {
        unitName: unit.name,
        unitKind: unit.kind,
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        seat,
        holder: null,
        vacant: true,
        termEnd,
        electionYears,
        quote: `${unit.name} ${unit.kind} | ${office.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
      });
      return;
    }
    const holder = parsePaCountyPerson(entry.rawName);
    if (holder === null) return;
    pushPaRow(rows, seen, ctx, {
      unitName: unit.name,
      unitKind: unit.kind,
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      seat,
      holder,
      termEnd,
      electionYears,
      quote: `${unit.name} ${unit.kind} | ${office.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    });
  };

  const buildPending = (raw: string, years: readonly number[]): PendingEntry | null => {
    const termEnd = years[0] !== undefined ? String(years[0]) : null;
    const electionYears = years[1] !== undefined ? [years[1]] : [];
    if (PA_COUNTY_TREASURER_RE.test(raw) || PA_FIRM_OR_CPA_RE.test(raw)) {
      return { rawName: '', vacant: false, excludedName: true, termEnd, electionYears };
    }
    const cleanName = stripPaContact(raw.replace(/\b20\d{2}\b/gu, '').replace(/[()]/gu, ''));
    if (PA_VACANT_RE.test(cleanName)) {
      return { rawName: '', vacant: true, excludedName: false, termEnd, electionYears };
    }
    if (cleanName === '' || parsePaCountyPerson(cleanName) === null) return null;
    return { rawName: cleanName, vacant: false, excludedName: false, termEnd, electionYears };
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (
      line === '' ||
      /^(?:Page\s+\d|Lycoming\s+County|Voter\s+Services|Borough\s*(?:&|and)\s*Township\s+Officials|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2}|As\s+of\b|Updated\b)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Skip street/city/phone lines without disturbing a buffered pending person.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5})/iu.test(
        line,
      )
    ) {
      continue;
    }

    const unitHeading = parsePaMunicipalityHeading(line);
    if (unitHeading !== null) {
      pending = null;
      // Williamsport is a city and is not part of the Lycoming borough/township roster.
      if (unitHeading.kind === 'city' || /^williamsport$/iu.test(unitHeading.name)) {
        currentUnit = null;
        continue;
      }
      currentUnit = unitHeading;
      continue;
    }

    if (currentUnit === null) continue;

    // 1. Tabular / multi-space single-line row: supports both name-first ("Name\t2029\tOffice")
    //    and explicit self-contained office-first ("Office\tName\t2029") without ever carrying an
    //    office forward onto subsequent lines.
    const cols = rawLine
      .split(/\t|\s{2,}/u)
      .map((c) => words(c))
      .filter((c) => c !== '');
    if (cols.length >= 2) {
      const lastCol = cols[cols.length - 1] ?? '';
      const lastNonElected = PA_NON_ELECTED_OFFICE_RE.test(lastCol);
      const lastOffice = lastNonElected
        ? null
        : normalizePaMunicipalOffice(lastCol, currentUnit.kind);
      if (lastNonElected) {
        pending = null;
        continue;
      }
      if (lastOffice !== null) {
        const leftText = cols.slice(0, -1).join(' ');
        const years = [...leftText.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
        const entry = buildPending(cols[0] ?? '', years);
        if (entry !== null) {
          emitPendingForOffice(currentUnit, entry, lastOffice, lastCol, years);
        } else if (pending !== null) {
          emitPendingForOffice(currentUnit, pending, lastOffice, lastCol, years);
        }
        pending = null;
        continue;
      }

      const firstCol = cols[0] ?? '';
      if (PA_NON_ELECTED_OFFICE_RE.test(firstCol)) {
        pending = null;
        continue;
      }
      const firstOffice = normalizePaMunicipalOffice(firstCol, currentUnit.kind);
      if (firstOffice !== null) {
        const rest = cols.slice(1).join(' ');
        const years = [...rest.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
        const entry = buildPending(cols[1] ?? '', years);
        if (entry !== null) {
          emitPendingForOffice(currentUnit, entry, firstOffice, firstCol, years);
        }
        pending = null;
        continue;
      }
    }

    // 2. Self-contained single-line "Name 2029 Office" (including "Council (2nd Ward)").
    const inlineNameTermOffice = /^(.+?)\s+(20\d{2})(?:\s+(20\d{2}))?\s+(.+)$/u.exec(line);
    if (inlineNameTermOffice?.[1] && inlineNameTermOffice[2] && inlineNameTermOffice[4]) {
      const rightOfficeRaw = words(inlineNameTermOffice[4]);
      if (PA_NON_ELECTED_OFFICE_RE.test(rightOfficeRaw)) {
        pending = null;
        continue;
      }
      const rightOffice = normalizePaMunicipalOffice(rightOfficeRaw, currentUnit.kind);
      if (rightOffice !== null) {
        const years = [
          Number(inlineNameTermOffice[2]),
          ...(inlineNameTermOffice[3] ? [Number(inlineNameTermOffice[3])] : []),
        ];
        const entry = buildPending(inlineNameTermOffice[1], years);
        if (entry !== null) {
          emitPendingForOffice(currentUnit, entry, rightOffice, rightOfficeRaw, years);
        }
        pending = null;
        continue;
      }
    }

    // 3. Term + office on one line closing a buffered pending person: "2029 Council (2nd Ward)".
    const termThenOffice = /^(?:Term\s+Ends?\s*:?\s*)?(20\d{2})(?:\s+(20\d{2}))?\s+(.+)$/iu.exec(
      line,
    );
    if (termThenOffice?.[1] && termThenOffice[3]) {
      const rightOfficeRaw = words(termThenOffice[3]);
      if (PA_NON_ELECTED_OFFICE_RE.test(rightOfficeRaw)) {
        pending = null;
        continue;
      }
      const rightOffice = normalizePaMunicipalOffice(rightOfficeRaw, currentUnit.kind);
      if (rightOffice !== null) {
        const years = [
          Number(termThenOffice[1]),
          ...(termThenOffice[2] ? [Number(termThenOffice[2])] : []),
        ];
        if (pending !== null) {
          emitPendingForOffice(currentUnit, pending, rightOffice, rightOfficeRaw, years);
        }
        pending = null;
        continue;
      }
    }

    // 4. Bare term-year line attached to the currently pending person (e.g. "2029" or "Term: 2029").
    const bareYear =
      /^(?:(?:Term(?:\s+Ends?)?|Expires?)\s*:?\s*)?(20\d{2})(?:\s*[-–/]\s*(20\d{2}))?$/iu.exec(
        line,
      );
    if (bareYear?.[1]) {
      if (pending !== null) {
        pending.termEnd = bareYear[1];
        if (bareYear[2] !== undefined) {
          pending.electionYears = [Number(bareYear[2])];
        }
      }
      continue;
    }

    // 5. Non-elected office line discards any pending person (e.g. Secretary, Solicitor, Manager).
    if (PA_NON_ELECTED_OFFICE_RE.test(line)) {
      pending = null;
      continue;
    }

    // 6. Elected office line closes the pending person and NEVER becomes a sticky heading.
    const officeWithoutTrailingYear = words(
      line.replace(/\s+\b20\d{2}\b(?:\s+\b20\d{2}\b)?$/u, ''),
    );
    const closingOffice = normalizePaMunicipalOffice(officeWithoutTrailingYear, currentUnit.kind);
    if (closingOffice !== null) {
      if (pending !== null) {
        const trailingYears = [...line.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
        emitPendingForOffice(
          currentUnit,
          pending,
          closingOffice,
          officeWithoutTrailingYear,
          trailingYears,
        );
      }
      pending = null;
      continue;
    }

    // 7. Single-line "Office: Name (2029)" does not bleed onto following lines.
    const colon = /^([A-Za-z0-9 ()/&-]+?)\s*:\s*(.+)$/u.exec(line);
    if (colon?.[1] && colon[2]) {
      const mapped = normalizePaMunicipalOffice(colon[1], currentUnit.kind);
      if (mapped !== null) {
        const rhs = words(colon[2]);
        const years = [...rhs.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
        const entry = buildPending(rhs, years);
        if (entry !== null) {
          emitPendingForOffice(currentUnit, entry, mapped, colon[1], years);
        }
        pending = null;
        continue;
      }
    }

    // 8. Otherwise, buffer this line as the pending person / Vacant / County Treasurer awaiting
    //    its term year and trailing office line.
    const lineYears = [...line.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
    const nextPending = buildPending(line, lineYears);
    if (nextPending !== null) {
      pending = nextPending;
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 5. Indiana County Tax Collectors (`pa-indiana-tax-collectors`)
// ---------------------------------------------------------------------------

/** Splits a 3-column Indiana County PDF page into reading-order text lines per column. */
export function extractIndianaThreeColumnLines(
  pages: readonly (readonly PdfLine[])[],
  columnStarts: readonly number[] = [0, 200, 390],
): string[] {
  const out: string[] = [];
  for (const page of pages) {
    const colLines: string[][] = columnStarts.map(() => []);
    for (const line of page) {
      const buckets: string[][] = columnStarts.map(() => []);
      for (const item of line) {
        let col = 0;
        for (let i = 0; i < columnStarts.length; i += 1) {
          const start = columnStarts[i];
          if (start !== undefined && item.x >= start) col = i;
        }
        buckets[col]?.push(item.str);
      }
      for (let c = 0; c < buckets.length; c += 1) {
        const text = words((buckets[c] ?? []).join(' '));
        if (text !== '') colLines[c]?.push(text);
      }
    }
    for (const lines of colLines) out.push(...lines);
  }
  return out;
}

/**
 * Parses Indiana County's Tax Collectors directory (`2026-Tax-Collectors-October.pdf`,
 * 2026-2029 term). Skips County Treasurer entries and strips all home addresses and phones.
 */
export function parsePaIndianaTaxCollectorLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
  defaultTermEnd = '2029',
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let capturedForUnit = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (
      line === '' ||
      /^(?:Indiana\s+County|Tax\s+Collectors|2026\s*[-–]\s*2029|October\s+2026|Page\s+\d)/iu.test(
        line,
      )
    ) {
      continue;
    }

    const unitHeading = parsePaMunicipalityHeading(line);
    if (unitHeading !== null) {
      currentUnit = unitHeading;
      capturedForUnit = false;
      continue;
    }

    if (currentUnit === null || capturedForUnit) continue;

    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5})/iu.test(
        line,
      )
    ) {
      continue;
    }

    if (PA_COUNTY_TREASURER_RE.test(line) || PA_FIRM_OR_CPA_RE.test(line)) {
      capturedForUnit = true;
      continue;
    }

    const yearMatch = /\b(20\d{2})\b/u.exec(line);
    const termEnd = yearMatch?.[1] ?? defaultTermEnd;
    const cleanName = stripPaContact(line.replace(/\b20\d{2}\b/gu, ''));
    const holder = parsePaCountyPerson(cleanName);
    if (holder === null) continue;

    pushPaRow(rows, seen, ctx, {
      unitName: currentUnit.name,
      unitKind: currentUnit.kind,
      officeTitle: 'Tax Collector',
      bodyName: null,
      seat: null,
      holder,
      termEnd,
      quote: `${currentUnit.name} ${currentUnit.kind} | Tax Collector | ${holder.full} | ${termEnd}`,
    });
    capturedForUnit = true;
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 6, 7 & 8. Township Auditor Block Readers (Centre, Lebanon, Beaver)
// ---------------------------------------------------------------------------

/**
 * Parses Centre County's municipal directory (`2026-Municipal-Directory-PDF`) for township
 * elected auditors only. Boroughs list hired CPA firms and are excluded.
 */
export function parsePaCentreAuditorsLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let inAuditors = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^Page\s+\d/iu.test(line)) continue;

    const unitHeading = parsePaMunicipalityHeading(
      line.replace(
        /\s+(?:COUNCIL|SUPERVISORS?|COMMISSIONERS?|(?:MUNICIPAL\s+)?OFFICIALS?|DIRECTORY)$/iu,
        '',
      ),
    );
    if (unitHeading !== null) {
      currentUnit = unitHeading;
      inAuditors = false;
      continue;
    }

    if (currentUnit === null || currentUnit.kind !== 'township') {
      inAuditors = false;
      continue;
    }

    const inline = /^(?:Elected\s+)?Auditors?\s*:\s*(.*)$/iu.exec(line);
    if (inline) {
      inAuditors = true;
      const rhs = words(inline[1] ?? '');
      if (rhs !== '' && !PA_FIRM_OR_CPA_RE.test(rhs)) {
        for (const piece of rhs.split(/,|;|\s+and\s+/iu)) {
          const clean = stripPaContact(piece);
          const holder = parsePaCountyPerson(clean);
          if (holder !== null) {
            pushPaRow(rows, seen, ctx, {
              unitName: currentUnit.name,
              unitKind: 'township',
              officeTitle: 'Auditor',
              bodyName: 'Board of Auditors',
              seat: null,
              holder,
              quote: `${currentUnit.name} Township | Auditor | ${holder.full}`,
            });
          }
        }
      }
      continue;
    }

    // Any other labeled section ends the Auditors block.
    if (/^[A-Za-z /&-]{2,35}:\s*/u.test(line) || PA_NON_ELECTED_OFFICE_RE.test(line)) {
      inAuditors = false;
      continue;
    }

    if (!inAuditors) continue;
    if (PA_FIRM_OR_CPA_RE.test(line)) continue;
    for (const piece of line.split(/,|;/u)) {
      const clean = stripPaContact(piece);
      const holder = parsePaCountyPerson(clean);
      if (holder !== null) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: 'township',
          officeTitle: 'Auditor',
          bodyName: 'Board of Auditors',
          seat: null,
          holder,
          quote: `${currentUnit.name} Township | Auditor | ${holder.full}`,
        });
      }
    }
  }

  return rows;
}

/**
 * Parses Lebanon County (`2026-Public-Officials-Directory`) and Beaver County
 * (`2026-Final-Beaver-County-Government-Directory`) township auditor blocks where names are
 * formatted with leader dots (`Name .......... TermEnd/Phone`).
 * - Strictly skips hired CPA / accounting firms standing under the Auditors heading.
 * - When `emitVacancies` is true (Beaver County), emits explicit empty auditor seats with paper
 *   URL and edition date (`2026-03-31`).
 */
export function parsePaDottedAuditorsLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
  options: { readonly emitVacancies: boolean },
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let inAuditors = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^Page\s+\d/iu.test(line)) continue;

    const unitHeading = parsePaMunicipalityHeading(
      line.replace(
        /\s+(?:COUNCIL|SUPERVISORS?|COMMISSIONERS?|(?:MUNICIPAL\s+)?OFFICIALS?|DIRECTORY)$/iu,
        '',
      ),
    );
    if (unitHeading !== null) {
      currentUnit = unitHeading;
      inAuditors = false;
      continue;
    }

    if (currentUnit === null || currentUnit.kind !== 'township') {
      inAuditors = false;
      continue;
    }

    const inlineAuditors = /^(?:Board\s+of\s+|Elected\s+|Township\s+)?Auditors?\s*:\s*(.+)$/iu.exec(
      line,
    );
    if (inlineAuditors?.[1] !== undefined) {
      inAuditors = true;
      const rhs = words(inlineAuditors[1]);
      if (rhs !== '' && !PA_FIRM_OR_CPA_RE.test(rhs)) {
        const lineWithoutZip = rhs.replace(/\bPA\s+\d{5}(?:-\d{4})?\b/giu, ' ');
        const yearMatch = /\b(20\d{2})\b/u.exec(lineWithoutZip);
        const termEnd = yearMatch?.[1] ?? null;
        const beforeDots = words(
          lineWithoutZip.replace(/[.\u2026]{2,}.*$/u, '').replace(/\u2026+.*$/u, ''),
        );
        const stripped = beforeDots !== '' ? beforeDots : stripLeaderDots(lineWithoutZip);
        const withoutYear = stripPaContact(
          stripped
            .replace(/\b(?:Term\s+Ends?|Exp(?:ires?)?)\b[:\s]*/giu, '')
            .replace(/\b20\d{2}\b/gu, ''),
        );
        const holder = parsePaCountyPerson(withoutYear);
        if (holder !== null) {
          pushPaRow(rows, seen, ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle: 'Auditor',
            bodyName: 'Board of Auditors',
            seat: null,
            holder,
            termEnd,
            quote: `${currentUnit.name} Township | Auditor | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
          });
        }
      }
      continue;
    }

    if (/^(?:Board\s+of\s+|Elected\s+|Township\s+)?Auditors?:?$/iu.test(line)) {
      inAuditors = true;
      continue;
    }

    // Stop the auditor block when another office heading begins.
    if (
      PA_NON_ELECTED_OFFICE_RE.test(line) ||
      /^(?:Supervisors?|Board\s+of\s+Supervisors|Tax\s+Collector|Constables?|Mayor|Council|Commissioners?|Meetings?|Address|Office\s+Hours|Phone)/iu.test(
        line,
      )
    ) {
      inAuditors = false;
      continue;
    }

    if (!inAuditors) continue;

    // Skip address/contact continuation lines.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5})/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Extract any term year before cutting everything after dot/ellipsis leaders (where Lebanon
    // and Beaver place private addresses and phone numbers).
    const lineWithoutZip = line.replace(/\bPA\s+\d{5}(?:-\d{4})?\b/giu, ' ');
    const yearMatch = /\b(20\d{2})\b/u.exec(lineWithoutZip);
    const termEnd = yearMatch?.[1] ?? null;
    const beforeDots = words(
      lineWithoutZip.replace(/[.\u2026]{2,}.*$/u, '').replace(/\u2026+.*$/u, ''),
    );
    const stripped = beforeDots !== '' ? beforeDots : stripLeaderDots(lineWithoutZip);
    if (PA_FIRM_OR_CPA_RE.test(stripped) || PA_FIRM_OR_CPA_RE.test(line)) continue;

    const withoutYear = stripPaContact(
      stripped
        .replace(/\b(?:Term\s+Ends?|Exp(?:ires?)?)\b[:\s]*/giu, '')
        .replace(/\b20\d{2}\b/gu, '')
        .replace(/^(?:Auditor|Chair(?:man|person|woman)?|Secretary)\s*[-–—:]\s*/iu, ''),
    );

    if (withoutYear === '' || PA_VACANT_RE.test(withoutYear)) {
      if (options.emitVacancies && (PA_VACANT_RE.test(withoutYear) || termEnd !== null)) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: 'township',
          officeTitle: 'Auditor',
          bodyName: 'Board of Auditors',
          seat: null,
          holder: null,
          vacant: true,
          termEnd,
          quote: `${currentUnit.name} Township | Auditor | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
        });
      }
      continue;
    }

    const holder = parsePaCountyPerson(withoutYear);
    if (holder === null) continue;
    pushPaRow(rows, seen, ctx, {
      unitName: currentUnit.name,
      unitKind: 'township',
      officeTitle: 'Auditor',
      bodyName: 'Board of Auditors',
      seat: null,
      holder,
      termEnd,
      quote: `${currentUnit.name} Township | Auditor | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Networked dispatcher (`shape: 'pa_county_directory'`)
// ---------------------------------------------------------------------------

/** Reads any registered Pennsylvania county directory (`shape: 'pa_county_directory'`). */
// ---------------------------------------------------------------------------
// 7. Butler County Legislative & Elected Officials Reference Guide
//    (`pa-butler-local-directory`)
// ---------------------------------------------------------------------------

const PA_BUTLER_ROW_OFFICERS: readonly (readonly [RegExp, string])[] = [
  [/^Clerk\s+of\s+Courts\s+(.+)$/iu, 'Clerk of Courts'],
  [/^Controller\s+(.+)$/iu, 'County Controller'],
  [/^County\s+Coroner\s+(.+)$/iu, 'County Coroner'],
  [/^County\s+Sheriff\s+(.+)$/iu, 'County Sheriff'],
  [/^District\s+Attorney\s+(.+)$/iu, 'District Attorney'],
  [/^County\s+Treasurer\s+(.+)$/iu, 'County Treasurer'],
  [/^Prothonotary\s+(.+)$/iu, 'Prothonotary'],
  [/^Recorder\s+of\s+Deeds\s+(.+)$/iu, 'Recorder of Deeds'],
  [
    /^Register\s+of\s+Wills\s*\/\s*(?:Clerk\s+of\s+the\s+Orphans\s+Court\s+)?(.+)$/iu,
    'Register of Wills / Clerk of Orphans Court',
  ],
];

/**
 * Parses Butler County's 4-page 2026 Legislative & Elected Officials Reference Guide PDF.
 * Emits only Butler County's continuing elected countywide officers (Commissioners and row
 * officers) and elected local judicial benches (Court of Common Pleas Judges and Magisterial
 * District Judges), skipping federal/state sections and all appointed staff on the cover page.
 */
export function parsePaButlerReferenceGuideLines(
  lines: readonly string[],
  ctx: PaCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let section: 'none' | 'common_pleas' | 'district_judges' | 'commissioners' | 'row_officers' =
    'none';

  const pushButler = (params: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
    readonly rawName: string;
    readonly party: string | null;
    readonly termEnd: string;
  }): void => {
    if (isTermEndBeyondReaderFloor(params.termEnd, ctx.readOn)) return;
    const cleaned = words(
      params.rawName
        .replace(/^(?:President|Judge|Chairman|Chairwoman|Chair|Dr\.?|Hon\.?)\s+/giu, '')
        .replace(/^(?:President|Judge|Dr\.?|Hon\.?)\s+/giu, ''),
    );
    const holder = cleanHolderWithNameFallback(cleaned);
    if (holder === null) return;
    const quoteParts = [
      'Butler',
      params.officeTitle,
      params.seat,
      holder.full,
      params.termEnd,
    ].filter((p): p is string => p !== null && p !== '');
    const row = directoryRow({
      directory: ctx.directory,
      unit: { state: 'PA', name: 'Butler', kind: 'county', county: 'Butler' },
      officeTitle: params.officeTitle,
      bodyName: params.bodyName,
      seat: params.seat,
      role: params.role,
      holder,
      party: params.party,
      termStart: null,
      termEnd: params.termEnd,
      asOf: ctx.asOf,
      readOn: ctx.readOn,
      sourceUrl: ctx.sourceUrl,
      quote: words(quoteParts.join(' — ')),
    });
    if (rowCarriesContact(row)) return;
    const dedup = `${params.officeTitle.toLowerCase()}|${(params.seat ?? '').toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    rows.push(row);
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (/^COURT\s+OF\s+COMMON\s+PLEAS\s+JUDGE/iu.test(line)) {
      section = 'common_pleas';
      continue;
    }
    if (/^DISTRICT\s+JUDGES$/iu.test(line)) {
      section = 'district_judges';
      continue;
    }
    if (/^BUTLER\s+COUNTY\s+COMMISSIONERS$/iu.test(line)) {
      section = 'commissioners';
      continue;
    }
    if (/^OTHER\s+BUTLER\s+COUNTY\s+ELECTED\s+OFFICIALS$/iu.test(line)) {
      section = 'row_officers';
      continue;
    }
    if (/^ADDRESS\s+FOR\s+ABOVE\s+OFFICES/iu.test(line)) {
      section = 'none';
      continue;
    }
    if (section === 'none') continue;

    const termMatch = /\bTerm\s+Expires\s+Jan\.?\s+(\d{4})\b/iu.exec(line);
    if (termMatch?.[1] === undefined) continue;
    const termYear = Number(termMatch[1]);
    if (termYear < 2027) continue;
    const termEnd = `${String(termYear)}-01-03`;

    // Strip phone and term suffix before extracting office/name/party.
    const beforePhone = words(
      line.slice(0, termMatch.index).replace(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/gu, ' '),
    );
    let party: string | null = null;
    const partyMatch = /\((REP|DEM)\)\s*$/iu.exec(beforePhone);
    if (partyMatch?.[1] !== undefined) {
      party = partyMatch[1].toUpperCase() === 'REP' ? 'Republican' : 'Democratic';
    }
    const body = words(beforePhone.replace(/\s*\((?:REP|DEM)\)\s*$/iu, ''));

    if (section === 'common_pleas') {
      const isPresident = /^President\b/iu.test(body);
      pushButler({
        officeTitle: 'Judge',
        bodyName: 'Court of Common Pleas',
        seat: null,
        role: isPresident ? 'President Judge' : null,
        rawName: body,
        party,
        termEnd,
      });
    } else if (section === 'district_judges') {
      const dm = /^District\s+(\d+-\d+)\s+(.+)$/iu.exec(body);
      if (dm?.[1] === undefined || dm[2] === undefined) continue;
      pushButler({
        officeTitle: 'Magisterial District Judge',
        bodyName: 'Magisterial District Court',
        seat: `District ${dm[1]}`,
        role: null,
        rawName: dm[2],
        party,
        termEnd,
      });
    } else if (section === 'commissioners') {
      const isChair = /^Chair(?:man|woman|person)?\b/iu.test(body);
      pushButler({
        officeTitle: 'County Commissioner',
        bodyName: 'Board of Commissioners',
        seat: null,
        role: isChair ? 'Chairman' : null,
        rawName: body,
        party,
        termEnd,
      });
    } else {
      for (const [re, title] of PA_BUTLER_ROW_OFFICERS) {
        const rm = re.exec(body);
        if (rm?.[1] !== undefined) {
          pushButler({
            officeTitle: title,
            bodyName: null,
            seat: null,
            role: null,
            rawName: rm[1],
            party,
            termEnd,
          });
          break;
        }
      }
    }
  }

  return rows;
}

export async function readPaCountyDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const maxBytes = entry.max_bytes ?? 20_000_000;
  const targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  if (entry.directory === 'pa-dauphin-local-directory' && entry.format === 'html') {
    const landing = await streamTransient(ctx, entry.landing_url, 'PA', maxBytes);
    if (landing.kind !== 'ok') return readFailure(entry.directory, landing);
    documents += 1;
    const html = landing.bytes.toString('utf8');
    const pdfUrl = discoverDauphinPdfUrl(html, landing.finalUrl);
    const parseCtx: PaCountyParseContext = {
      directory: entry.directory,
      county: entry.county,
      sourceUrl: landing.finalUrl,
      readOn: ctx.today,
      asOf: entry.edition_date,
    };
    if (pdfUrl !== null) {
      const pdfRes = await streamTransient(ctx, pdfUrl, 'PA', maxBytes);
      if (pdfRes.kind === 'ok' && isPdfBytes(pdfRes.bytes)) {
        documents += 1;
        const pages = await pdfPageLines(new Uint8Array(pdfRes.bytes));
        const rows = parsePaDauphinDirectoryLines(pdfPagesToTextLines(pages), {
          ...parseCtx,
          sourceUrl: pdfRes.finalUrl,
        });
        if (rows.length === 0) {
          return { kind: 'format', directory: entry.directory, url: pdfRes.finalUrl };
        }
        return finalizeDirectoryRead(entry.directory, pdfRes.finalUrl, rows, documents);
      }
    }
    const rows = parsePaDauphinHtml(html, parseCtx);
    if (rows.length === 0) {
      return { kind: 'format', directory: entry.directory, url: landing.finalUrl };
    }
    return finalizeDirectoryRead(entry.directory, landing.finalUrl, rows, documents);
  }

  const fetched = await streamTransient(ctx, targetUrl, 'PA', maxBytes);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
  const lines = pdfPagesToTextLines(pages);
  const parseCtx: PaCountyParseContext = {
    directory: entry.directory,
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    asOf: entry.edition_date,
  };

  let rows: readonly DirectoryRow[];
  switch (entry.directory) {
    case 'pa-dauphin-local-directory':
      rows = parsePaDauphinDirectoryLines(lines, parseCtx);
      break;
    case 'pa-somerset-local-directory':
      rows = parsePaSomersetDirectoryLines(lines, parseCtx);
      break;
    case 'pa-huntingdon-local-directory':
      rows = parsePaHuntingdonDirectoryLines(lines, parseCtx);
      break;
    case 'pa-lycoming-local-directory':
      rows = parsePaLycomingDirectoryLines(lines, parseCtx);
      break;
    case 'pa-indiana-tax-collectors':
      rows = parsePaIndianaTaxCollectorLines(extractIndianaThreeColumnLines(pages), parseCtx);
      break;
    case 'pa-centre-local-directory':
      rows = parsePaCentreAuditorsLines(lines, parseCtx);
      break;
    case 'pa-lebanon-local-directory':
      rows = parsePaDottedAuditorsLines(lines, parseCtx, { emitVacancies: false });
      break;
    case 'pa-beaver-local-directory':
      rows = parsePaDottedAuditorsLines(lines, parseCtx, { emitVacancies: true });
      break;
    case 'pa-butler-local-directory':
      rows = parsePaButlerReferenceGuideLines(lines, parseCtx);
      break;
    default:
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  if (rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  if (lines.length >= 20 && rows.length * 10 < lines.length) {
    ctx.log.warn('pa_county_directory_low_yield', {
      directory: entry.directory,
      rows: rows.length,
      lines: lines.length,
    });
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents);
}
