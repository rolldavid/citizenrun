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
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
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

const PA_CONTACT_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bPA\s+\d{5}(?:-\d{4})?\b|\bP\.?\s*O\.?\s*Box\b|\bR\.?\s*D\.?\s*#?\d|\bR\.?\s*R\.?\s*#?\d|\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Cir|Circle|Way|Blvd|Boulevard|Hwy|Highway|Pike|Terrace|Ter|Trail|Trl|Ext|Pl|Place|Alley|Run|Parkway|Pkwy)\b\.?)/giu;

const PA_FIRM_OR_CPA_RE =
  /\b(?:c\.?p\.?a\.?'?s?|l\.?l\.?p\.?|l\.?l\.?c\.?|p\.?c\.?|p\.?a\.?\s+cpa|inc\.?|corp\.?|company|co\.|associates|accountants?|accounting|auditing|auditors?\s+firm|advisors?|consultants?|partners(?:hip)?|group|services|solutions|berkheimer|keystone\s+collections|maher\s+duessel|boyer\s*(?:&|and)\s*ritter|zelenkofske|brown\s+schultz|baker\s+tilly|trout\s+cpa|rkl|sek\b|smith\s+elliott|herbein|stambaugh|hamilton\s*(?:&|and)\s*musser|weseloh|wessel|young\s+oakes|turnbull|kotzan|hermann|bdo\b|cliftonlarsonallen|marcums?|firm|elected\s+auditors?|appointed\s+auditor|hired\s+auditor|independent\s+auditor)\b|&/iu;

const PA_VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|unfilled|none(?:\s+elected|\s+listed|\s+appointed)?|no\s+(?:candidate|incumbent|nominee|winner|auditor|collector|official)|declined|tbd|tba|n\/a|---+|\*+|blank)$/iu;

const PA_COUNTY_TREASURER_RE =
  /\b(?:county\s+treasurer|lycoming\s+county\s+treasurer|indiana\s+county\s+treasurer|treasurer'?s?\s+office|collected\s+by\s+county|county\s+tax\s+claim|berkheimer|keystone\s+collections|jordan\s+tax|municipal\s+tax\s+bureau)\b/iu;

const PA_NON_ELECTED_OFFICE_RE =
  /\b(?:authority|water\s+authority|sewer\s+authority|municipal\s+authority|sanitary\s+authority|planning\s+commission|zoning(?:\s+hearing|\s+board|\s+officer)?|solicitor|engineer|secretary|manager|administrator|clerk|police\s+chief|fire\s+chief|code\s+enforcement|building\s+inspector|emergency\s+management|emc\b|roadmaster|sewage\s+enforcement|seo\b|recreation|parks?\s+board|library\s+board|shade\s+tree|civil\s+service|vacancy\s+board|right[- ]to[- ]know|open\s+records|appointed\s+auditor|cpa\s+firm)\b/iu;

function stripPaContact(raw: string): string {
  return words(
    raw
      .replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '')
      .replace(/\u00a0/gu, ' ')
      .replace(PA_CONTACT_RE, ' ')
      .replace(/\b\d{5}(?:-\d{4})?\b/gu, ' '),
  );
}

function stripLeaderDots(raw: string): string {
  return words(raw.replace(/\.{2,}/gu, ' ').replace(/_{2,}/gu, ' '));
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
  if (PA_NON_ELECTED_OFFICE_RE.test(text)) return null;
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
  const clean = cleanHolder(text) ?? holderName(text);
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

function extractSeatOrWard(raw: string): string | null {
  const ward = /\bWard\s+(\d+|[A-Z])\b/iu.exec(raw);
  if (ward?.[1]) return `Ward ${ward[1].toUpperCase()}`;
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

function pdfPagesToTextLines(pages: readonly (readonly PdfLine[])[]): string[] {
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

/**
 * Parses Dauphin County's Municipal Officials table (PDF text lines or HTML rows).
 * One row per seat with term end and next ballot year; excludes hired CPA / accounting firms
 * under Auditors; emits explicit vacant seats with paper URL and edition date (`2026-02-17`).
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
      // Also check if a year sat at the end of nameCell when columns were tight.
      if (years.length === 0) {
        for (const m of nameCell.matchAll(/\b(20\d{2})\b/gu)) {
          years.push(Number(m[1]));
        }
        nameCell = words(nameCell.replace(/\b20\d{2}\b/gu, ''));
      }
      if (seat === null) seat = extractSeatOrWard(nameCell);

      const termEnd = years[0] !== undefined ? String(years[0]) : null;
      const electionYears = years[1] !== undefined ? [years[1]] : [];

      // Hired CPA / accounting firms under Auditors are strictly excluded (neither holder nor vacant).
      if (PA_FIRM_OR_CPA_RE.test(nameCell) || PA_COUNTY_TREASURER_RE.test(nameCell)) {
        continue;
      }

      if (nameCell === '' || PA_VACANT_RE.test(nameCell)) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          seat,
          holder: null,
          vacant: true,
          termEnd,
          electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
        });
        continue;
      }

      const holder = parsePaCountyPerson(nameCell);
      if (holder === null) continue;
      pushPaRow(rows, seen, ctx, {
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle: currentOffice.officeTitle,
        bodyName: currentOffice.bodyName,
        seat,
        holder,
        party,
        termEnd,
        electionYears,
        quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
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
    if (line === '' || /^Page\s+\d/iu.test(line)) continue;

    // Skip pure street/city/phone contact continuation lines immediately.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5})/iu.test(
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

    // Check Somerset nameless vacant pattern first: "A - 2027", "S - 2029-2027", "Auditor - 2027", "- 2027"
    const codeVacant =
      /^([A-Z]{1,3})\s*[-–—]\s*((?:20\d{2})(?:\s*[-–/]\s*20\d{2})?)(?:\s+([RDI]))?$/u.exec(line);
    if (codeVacant?.[1] && codeVacant[2]) {
      const mapped = SOMERSET_CODE_OFFICE[codeVacant[1]];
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
    }

    const headingOffice = normalizePaMunicipalOffice(line, currentUnit.kind);
    if (headingOffice !== null && !/\b20\d{2}\b/u.test(line)) {
      currentOffice = headingOffice;
      inExcluded = false;
      continue;
    }

    if (inExcluded) continue;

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

    // Inline code + person + term: "A - Jane Sample 2029-2027 R" or "S Jane Sample 2029-2027"
    let lineOffice = currentOffice;
    let body = line;
    const inlineCode = /^([A-Z]{1,3})\s*[-–—]\s*(.+)$/u.exec(line);
    if (inlineCode?.[1] && inlineCode[2] && SOMERSET_CODE_OFFICE[inlineCode[1]] !== undefined) {
      lineOffice = SOMERSET_CODE_OFFICE[inlineCode[1]] ?? null;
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

    // Extract term spec and optional trailing party code, then strip any trailing address/phone.
    const spec = parseSomersetTermSpec(body);
    let party: string | null = null;
    const partyMatch = /\s+\(?([RDI]|Rep|Dem|Ind)\)?\s*$/iu.exec(body);
    if (partyMatch?.[1]) {
      party = normalizePartyCode(partyMatch[1]);
      body = body.slice(0, partyMatch.index).trim();
    }
    const namePart = stripPaContact(
      body
        .replace(/\b20\d{2}\s*[-–/]\s*20\d{2}\b/gu, ' ')
        .replace(/\b20\d{2}\b/gu, ' ')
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

    // A new municipality heading resets authority stop state.
    if (!/\bAuthority\b/iu.test(line)) {
      const unitHeading = parsePaMunicipalityHeading(line);
      if (unitHeading !== null) {
        currentUnit = unitHeading;
        currentOffice = null;
        stoppedAtAuthority = false;
        continue;
      }
    }

    if (currentUnit === null) continue;

    // Huntingdon trap: water/sewer/municipal authorities follow the council — stop at "Authority".
    if (/\bAuthority\b/iu.test(line)) {
      stoppedAtAuthority = true;
      currentOffice = null;
      continue;
    }
    if (stoppedAtAuthority) continue;

    // Skip address, phone, email, and meeting-time lines.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5}|Phone|Fax|Email|Website|Meetings?\b|Office\s+Hours)/iu.test(
        line,
      ) ||
      /@|https?:\/\/|www\./iu.test(line)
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
      currentOffice = headingOffice;
      continue;
    }

    if (currentOffice === null) continue;

    // Name line inside a 3-line block (e.g. "Jane Sample, President" or "John Example").
    const nameClean = stripPaContact(line);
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
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let inExcluded = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^(?:Page\s+\d|Lycoming\s+County|Voter\s+Services)/iu.test(line)) continue;

    // Skip street/city/phone lines.
    if (
      /^(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box\b|R\.?\s*D\.?\s*#?\d|R\.?\s*R\.?\s*#?\d|\(?\d{3}\)?[\s.-]?\d{3}|[A-Za-z .'-]+,\s*PA\s+\d{5})/iu.test(
        line,
      )
    ) {
      continue;
    }

    const unitHeading = parsePaMunicipalityHeading(line);
    if (unitHeading !== null) {
      // Williamsport is a city and is not part of the Lycoming borough/township roster.
      if (unitHeading.kind === 'city' || /^williamsport$/iu.test(unitHeading.name)) {
        currentUnit = null;
        currentOffice = null;
        continue;
      }
      currentUnit = unitHeading;
      currentOffice = null;
      inExcluded = false;
      continue;
    }

    if (currentUnit === null) continue;

    if (PA_NON_ELECTED_OFFICE_RE.test(line)) {
      inExcluded = true;
      currentOffice = null;
      continue;
    }

    // Tabular or multi-space row: "Office | Name (or Vacant) | TermEnd [| NextBallot]"
    const cols = rawLine
      .split(/\t|\s{2,}/u)
      .map((c) => words(c))
      .filter((c) => c !== '');

    if (cols.length >= 2) {
      const col0Office = normalizePaMunicipalOffice(cols[0] ?? '', currentUnit.kind);
      if (col0Office !== null) {
        currentOffice = col0Office;
        inExcluded = false;
      }
      if (inExcluded || currentOffice === null) continue;

      const startIdx = col0Office !== null ? 1 : 0;
      const nameCell = cols[startIdx] ?? '';
      const tail = cols.slice(startIdx + 1).join(' ');
      const years = [...`${nameCell} ${tail}`.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
      const termEnd = years[0] !== undefined ? String(years[0]) : null;
      const electionYears = years[1] !== undefined ? [years[1]] : [];

      if (PA_COUNTY_TREASURER_RE.test(nameCell) || PA_FIRM_OR_CPA_RE.test(nameCell)) continue;

      const cleanName = stripPaContact(nameCell.replace(/\b20\d{2}\b/gu, ''));
      if (cleanName === '' || PA_VACANT_RE.test(cleanName)) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          seat: extractSeatOrWard(cols[0] ?? ''),
          holder: null,
          vacant: true,
          termEnd,
          electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
        });
        continue;
      }

      const holder = parsePaCountyPerson(cleanName);
      if (holder === null) continue;
      pushPaRow(rows, seen, ctx, {
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle: currentOffice.officeTitle,
        bodyName: currentOffice.bodyName,
        seat: extractSeatOrWard(cols[0] ?? ''),
        holder,
        termEnd,
        electionYears,
        quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
      });
      continue;
    }

    // Single-column heading or inline "Office: Name (2029)"
    const colon = /^([A-Za-z /&-]+?)\s*:\s*(.*)$/u.exec(line);
    if (colon?.[1]) {
      const mapped = normalizePaMunicipalOffice(colon[1], currentUnit.kind);
      if (mapped !== null) {
        currentOffice = mapped;
        inExcluded = false;
        const rhs = words(colon[2] ?? '');
        if (rhs !== '') {
          if (PA_COUNTY_TREASURER_RE.test(rhs) || PA_FIRM_OR_CPA_RE.test(rhs)) continue;
          const years = [...rhs.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
          const termEnd = years[0] !== undefined ? String(years[0]) : null;
          const electionYears = years[1] !== undefined ? [years[1]] : [];
          const cleanName = stripPaContact(rhs.replace(/\b20\d{2}\b/gu, '').replace(/[()]/gu, ''));
          if (cleanName === '' || PA_VACANT_RE.test(cleanName)) {
            pushPaRow(rows, seen, ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: mapped.officeTitle,
              bodyName: mapped.bodyName,
              seat: extractSeatOrWard(colon[1]),
              holder: null,
              vacant: true,
              termEnd,
              electionYears,
              quote: `${currentUnit.name} ${currentUnit.kind} | ${mapped.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
            });
          } else {
            const holder = parsePaCountyPerson(cleanName);
            if (holder !== null) {
              pushPaRow(rows, seen, ctx, {
                unitName: currentUnit.name,
                unitKind: currentUnit.kind,
                officeTitle: mapped.officeTitle,
                bodyName: mapped.bodyName,
                seat: extractSeatOrWard(colon[1]),
                holder,
                termEnd,
                electionYears,
                quote: `${currentUnit.name} ${currentUnit.kind} | ${mapped.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
              });
            }
          }
        }
        continue;
      }
    }

    const headingOffice = normalizePaMunicipalOffice(line, currentUnit.kind);
    if (headingOffice !== null) {
      currentOffice = headingOffice;
      inExcluded = false;
      continue;
    }

    if (inExcluded || currentOffice === null) continue;
    if (PA_COUNTY_TREASURER_RE.test(line) || PA_FIRM_OR_CPA_RE.test(line)) continue;

    const years = [...line.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
    const termEnd = years[0] !== undefined ? String(years[0]) : null;
    const electionYears = years[1] !== undefined ? [years[1]] : [];
    const cleanName = stripPaContact(line.replace(/\b20\d{2}\b/gu, '').replace(/[()]/gu, ''));

    if (cleanName === '' || PA_VACANT_RE.test(cleanName)) {
      if (PA_VACANT_RE.test(cleanName) || termEnd !== null) {
        pushPaRow(rows, seen, ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          seat: null,
          holder: null,
          vacant: true,
          termEnd,
          electionYears,
          quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | Vacant${termEnd ? ` | ${termEnd}` : ''}`,
        });
      }
      continue;
    }

    const holder = parsePaCountyPerson(cleanName);
    if (holder === null) continue;
    pushPaRow(rows, seen, ctx, {
      unitName: currentUnit.name,
      unitKind: currentUnit.kind,
      officeTitle: currentOffice.officeTitle,
      bodyName: currentOffice.bodyName,
      seat: null,
      holder,
      termEnd,
      electionYears,
      quote: `${currentUnit.name} ${currentUnit.kind} | ${currentOffice.officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    });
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

    const unitHeading = parsePaMunicipalityHeading(line);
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

    const unitHeading = parsePaMunicipalityHeading(line);
    if (unitHeading !== null) {
      currentUnit = unitHeading;
      inAuditors = false;
      continue;
    }

    if (currentUnit === null || currentUnit.kind !== 'township') {
      inAuditors = false;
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

    const stripped = stripLeaderDots(line);
    if (PA_FIRM_OR_CPA_RE.test(stripped)) continue;

    const yearMatch = /\b(20\d{2})\b/u.exec(stripped);
    const termEnd = yearMatch?.[1] ?? null;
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
    default:
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  if (rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents);
}
