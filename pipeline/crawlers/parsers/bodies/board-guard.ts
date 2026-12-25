// Board Page Guard: verifies that a parsed board page belongs to the target government's own
// elected governing body, filters out sub-sections for other boards (e.g. Planning Commission
// listed below a City Council), distinguishes elected special/school-district Directors from staff
// department directors, and rejects appointed cemetery/library boards unless proven elected.
import type { DomSegment, SectionHeading } from './winner-key-dom.ts';
import type { NameKey } from './winner-key-names.ts';
import type { BoardGovernmentKind, ParsedBoardPage } from './winner-key.ts';

export type GovernmentUnitProfile = {
  readonly name: string;
  readonly kind: BoardGovernmentKind;
  /** Census GUS function code (e.g. '52' libraries, '50' housing, '01' airports, '81' solid waste). */
  readonly functionCode?: string | null;
  /** Optional Census GUS function name (e.g. 'Libraries', 'Cemeteries', 'Water Supply'). */
  readonly functionName?: string | null;
  /** Two-letter state postal abbreviation (e.g. 'CA', 'IL'). */
  readonly state: string;
  /** Official government website URL or hostname. */
  readonly website: string;
  /** County area name, if applicable. */
  readonly county?: string | null;
  /**
   * Independent proof that this unit's governing board is elected (e.g. certified election
   * results or verified statutory mandate). Required to admit cemetery or library boards.
   */
  readonly provenElected?: boolean;
};

export type HostGovernmentEntry = {
  /** 1 = general-purpose government, 2 = special district, 3 = school district. */
  readonly sourceKind: number;
  readonly unitType: string;
  readonly unitName: string;
};

export type HostGovernmentIndex = ReadonlyMap<string, readonly HostGovernmentEntry[]>;

export type GuardRowInput = {
  readonly name: string;
  readonly nameKey: NameKey;
  readonly segmentIndex: number;
  readonly charStart: number;
  readonly charEnd: number;
  readonly matchedWinner?: string | null;
};

export type BoardGuardRejectionReason =
  | 'page_does_not_name_board_kind'
  | 'another_board'
  | 'normally_appointed_district'
  | 'appointed_cemetery_or_library_board'
  | 'page_says_appointed'
  | 'page_does_not_name_government'
  | 'site_belongs_to_another_government'
  | 'under_three_rows_left';

export type BoardGuardRowDropReason =
  'other_board_section' | 'address_or_unit_name' | 'staff_title' | 'staff_section';

export type BoardGuardResult<T extends GuardRowInput> = {
  readonly accepted: boolean;
  readonly reason: 'ok' | BoardGuardRejectionReason;
  readonly keptRows: readonly T[];
  readonly droppedRows: readonly {
    readonly row: T;
    readonly reason: BoardGuardRowDropReason;
  }[];
};

const UNIT_NAME_STOP_WORDS: ReadonlySet<string> = new Set(
  (
    'COUNTY CITY TOWN TOWNSHIP VILLAGE BOROUGH OF THE AND NO NUMBER NUM DISTRICT DISTRICTS ' +
    'DIST DIS CHARTER SCHOOL SCHOOLS SCH UNIFIED UNIF ELEMENTARY ELEM HIGH INDEPENDENT INDEP ' +
    'ISD CONSOLIDATED CONS COMMUNITY UNIT AREA CENTRAL PUBLIC REORGANIZED JOINT SPECIAL LOCAL ' +
    'IN AT ST SAINT UNION R CO PUB'
  ).split(' '),
);

const BODY_CONTEXT_RE: Readonly<Record<BoardGovernmentKind, RegExp>> = Object.freeze({
  county:
    /commission|supervisor|commissioners.? court|county (?:board|court)|council|legislat|freeholder|police jury|quorum|elected official|county officials/i,
  city: /council|mayor|alder(?:men|man)|(?:village|town|city) board|board of trustees|commission|select ?(?:men|board)|elected official|(?:city|town|village) (?:officials|government|commission)|governing body/i,
  township:
    /(?:town|township) (?:board|council|officials|officers|contacts|committee)|council|mayor|board of (?:trustees|supervisors|selectmen|commissioners)|select ?(?:men|board)|supervisors|trustees|elected official|commissioners/i,
  school:
    /(?:school|governing) board|board of (?:education|trustees|directors|school directors)|board members|school committee|our board|school directors|board of ed/i,
  special: /board|directors|commissioners|trustees|supervisors|governance|commission members/i,
});

const OTHER_BOARD_CONTEXT_RE: Readonly<Record<BoardGovernmentKind, RegExp>> = Object.freeze({
  county:
    /library|planning|zoning|appeals|hospital|housing|health|advisory|township board|park(?:s)? board|authority|cemetery/i,
  city: /library|planning|zoning|appeals|hospital|housing|water|sewer|utility|park(?:s)? (?:board|commission)|recreation|school|advisory|ethics|cemetery|authority|historic/i,
  township:
    /library|planning|zoning|appeals|hospital|housing|water|sewer|utility|park(?:s)? (?:board|commission)|recreation|school|advisory|ethics|cemetery|authority|historic|landfill|village board/i,
  school:
    /community council|site council|foundation|booster|pto\b|pta\b|charter governing|eschool/i,
  special:
    /city council|town council|village board|borough council|county (?:board|commission|council)|\bmayor|board of education|school board|appointed by/i,
});

// Heading-scoped other-board patterns applied to each row's enclosing section headings so a
// secondary board listed below the primary governing body is dropped without rejecting the page.
const SECTION_OTHER_BOARD_RE: Readonly<Record<BoardGovernmentKind, RegExp>> = Object.freeze({
  county:
    /\b(?:planning|zoning|appeals|board of adjustment|board of review|library|hospital|housing|health|advisory|township board|parks?\s+(?:and\s+recreation\s+)?(?:board|commission)|historic(?:al)?\s+(?:preservation\s+)?(?:board|commission)|ethics|cemetery|conservation|civil service|authority)\b/i,
  city: /\b(?:planning|zoning|appeals|board of adjustment|board of review|library|hospital|housing|water|sewer|utility|parks?\s+(?:and\s+recreation\s+)?(?:board|commission)|recreation\s+(?:board|commission)|school\s+board|advisory|ethics|cemetery|historic(?:al)?\s+(?:preservation\s+)?(?:board|commission)|design review|civil service|authority|architectural review|tree\s+(?:board|commission))\b/i,
  township:
    /\b(?:planning|zoning|appeals|board of adjustment|board of review|library|hospital|housing|water|sewer|utility|parks?\s+(?:and\s+recreation\s+)?(?:board|commission)|recreation\s+(?:board|commission)|school\s+board|advisory|ethics|cemetery|historic(?:al)?\s+(?:preservation\s+)?(?:board|commission)|authority|landfill|village board)\b/i,
  school:
    /\b(?:community council|site council|foundation|booster|pto|pta|advisory\s+(?:board|committee|council)|parent\s+council|citizens?\s+oversight)\b/i,
  special:
    /\b(?:city council|town council|village board|borough council|county\s+(?:board|commission|council)|school board|board of education|citizens?\s+advisory|advisory\s+(?:board|committee))\b/i,
});

const NORMALLY_APPOINTED_FN_CODES: ReadonlySet<string> = new Set(['50', '01', '81']);

const NORMALLY_APPOINTED_UNIT_NAME_RE =
  /\bAUTH(?:ORITY)?\b|JOINT POWERS|\bJPA\b|\bAGENCY\b|AUTHORITY|COMMISSION\b|TAX INCREMENT|URBAN RENEWAL|INDUSTRIAL DEV/i;

const CEMETERY_OR_LIBRARY_TEXT_RE = /\b(?:cemeter(?:y|ies)|librar(?:y|ies))\b/i;

const PAGE_SAYS_APPOINTED_RE =
  /(?:\bboard|trustee|commissioner|supervisor|director|member)s?\b.{0,120}\bappoint(?:ed|s)\b|\bappointed\b.{0,60}(?:board|trustee|commissioner|supervisor|director|member)/i;

const GENERAL_GOV_HOME_RE = /\b(?:city|town|village|borough|county) of\b/i;

// Explicit staff director titles that are NEVER elected board seats, even on special/school boards.
const EXPLICIT_STAFF_DIRECTOR_RE =
  /\b(?:(?:finance|financial|executive|assistant|deputy|associate|managing|human\s+resources|hr|public\s+works|planning|zoning|parks?|recreation|utilities|utility|communications?|marketing|technology|it|information|operations?|facilities|athletic|curriculum|instruction|special\s+education|transportation|food\s+services?|nutrition|maintenance|engineering|development|community\s+development|economic\s+development|program|project|budget|administrative|admin|personnel|safety|security|library|art|music|band|choral|student\s+services?|guidance|enrollment|admissions|fiscal|accounting|legal|media|public\s+relations|clinical|medical|nursing|water\s+operations|wastewater)\s+director|director\s+of\b(?!\s+(?:(?:the\s+)?board\b|(?:district|dist\.?|division|div\.?|ward|precinct|zone|area|seat|sub-?district|region)\b)))\b/i;

const NON_DIRECTOR_STAFF_RE =
  /\b(?:administrat(?:or|ion|ive)|assistant|manager|librarian|superintendent|attorney|solicitor|counsel|engineer|foreman|operator|maintenance|bookkeeper|accountant|inspector|principal|deputy(?!\s+mayor)|staff|chief|coordinator|planner|specialist|technician|consultant|cfo|ceo)\b/i;

const BARE_DIRECTOR_RE =
  /\bdirector(?!\s+(?:position|seat|district|division|ward|zone|area|sub-?district|place|\d))\b/i;

const BASE_BOARD_TITLE_RE =
  /\b(?:mayor|council|alder|trustee|commissioner|supervisor|select(?:man|men|woman|person|board)|president|chair|member|ward|district|precinct|place|seat|term|vice)\b/i;

const ELECTED_DIRECTOR_TITLE_RE =
  /\b(?:board\s+director|district\s+director|elected\s+director|director\s*(?:,|\s|-)*(?:division|div\.?|district|dist\.?|ward|zone|area|seat|position|place|sub-?district|at[- ]large|\d)|(?:division|div\.?|district|dist\.?|ward|zone|area|seat|position|place|sub-?district)\s*#?\w*\s+director|director)\b/i;

const ADDRESS_OR_ORG_TAIL_RE =
  /\b(?:way|street|str|ave|avenue|road|rd|drive|lane|blvd|court|plaza|hall|county|city|township|village|borough|district|board|council|commissioners|members|contact|office|authority)\b/i;

const STAFF_HEADING_RE =
  /^\s*(?:staff|office|administration|contact|management|leadership\s+team|department\s+heads?)\b/i;

function normalizeUpper(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ');
}

function normalizeHost(rawUrl: string): string {
  const stripped = rawUrl.trim().replace(/^https?[:/]*/i, '');
  const host = (stripped.split('/')[0] ?? '').toLowerCase();
  return host.startsWith('www.') ? host.slice(4) : host;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripUrlOrigin(url: string): string {
  return url
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[-_/%+.=?&]/g, ' ')
    .toLowerCase();
}

/**
 * Builds a hostname -> government units index from active Census GUS unit records so the guard
 * can detect when a special or school district shares a domain with a city or county.
 */
export function buildHostGovernmentIndex(
  records: readonly {
    readonly active: boolean;
    readonly webAddress: string;
    readonly sourceKind: number;
    readonly unitType: string;
    readonly unitName: string;
  }[],
): HostGovernmentIndex {
  const index = new Map<string, HostGovernmentEntry[]>();
  for (const record of records) {
    if (!record.active || record.webAddress.trim().length === 0) continue;
    const host = normalizeHost(record.webAddress);
    if (host.length === 0) continue;
    let bucket = index.get(host);
    if (bucket === undefined) {
      bucket = [];
      index.set(host, bucket);
    }
    bucket.push({
      sourceKind: record.sourceKind,
      unitType: record.unitType,
      unitName: record.unitName,
    });
  }
  return index;
}

function isCemeteryOrLibraryUnit(unit: GovernmentUnitProfile, contextText: string): boolean {
  const fnPrefix = (unit.functionCode ?? '').slice(0, 2);
  if (fnPrefix === '52' || fnPrefix === '03') return true;
  if (CEMETERY_OR_LIBRARY_TEXT_RE.test(unit.name)) return true;
  if (unit.functionName && CEMETERY_OR_LIBRARY_TEXT_RE.test(unit.functionName)) return true;
  if (unit.kind === 'special' && CEMETERY_OR_LIBRARY_TEXT_RE.test(contextText)) return true;
  return false;
}

function enclosingNonSelfHeadings(segment: DomSegment, rowName: string): readonly string[] {
  const surname = rowName.trim().split(/\s+/).at(-1) ?? '';
  const surnameRe = surname.length >= 2 ? new RegExp(escapeRegExp(surname), 'i') : null;
  const candidates: string[] = [];

  for (const sh of segment.sectionHeadings) {
    if (sh.text.length > 0) candidates.push(sh.text);
  }
  if (segment.heading.length > 0 && !candidates.includes(segment.heading)) {
    candidates.push(segment.heading);
  }

  return candidates.filter((heading) => surnameRe === null || !surnameRe.test(heading));
}

// Strict primary-body patterns used only when checking whether an other-board heading also
// explicitly names the primary governing body (so "Planning Commission" never matches bare "commission").
const EXPLICIT_PRIMARY_BODY_RE: Readonly<Record<BoardGovernmentKind, RegExp>> = Object.freeze({
  county:
    /\b(?:county\s+(?:board|commission|commissioners|council|court|legislature)|board\s+of\s+(?:county\s+)?(?:commissioners|supervisors|freeholders)|commissioners'?\s+court|police\s+jury|quorum\s+court)\b/i,
  city: /\b(?:(?:city|town|village|borough|common|municipal)\s+(?:council|board|commission)|board\s+of\s+(?:trustees|alder(?:men|man|persons?)|select(?:men|board))|select\s?board|mayor\s*(?:&|and)\s*council)\b/i,
  township:
    /\b(?:(?:town|township)\s+(?:board|council|committee)|board\s+of\s+(?:trustees|supervisors|selectmen|commissioners)|select\s?board)\b/i,
  school:
    /\b(?:school\s+board|board\s+of\s+(?:education|school\s+directors|trustees)|school\s+committee)\b/i,
  special: /\b(?:board\s+of\s+(?:directors|commissioners|trustees|supervisors))\b/i,
});

function isOtherBoardHeading(heading: string, kind: BoardGovernmentKind): boolean {
  const otherRe = SECTION_OTHER_BOARD_RE[kind];
  if (!otherRe.test(heading)) return false;
  return !EXPLICIT_PRIMARY_BODY_RE[kind].test(heading);
}

function rowSectionIsOtherBoard(
  segment: DomSegment,
  rowName: string,
  kind: BoardGovernmentKind,
): boolean {
  const headings = enclosingNonSelfHeadings(segment, rowName);
  // Check innermost to outermost: if the nearest non-self section heading names the target board
  // explicitly (e.g., `<h2>City Council</h2>`), do not reject; if it names another board (e.g.,
  // `<h2>Planning Commission</h2>`), drop this row.
  for (let idx = headings.length - 1; idx >= 0; idx -= 1) {
    const heading = headings[idx];
    if (heading === undefined) continue;
    if (isOtherBoardHeading(heading, kind)) return true;
    if (BODY_CONTEXT_RE[kind].test(heading)) return false;
  }
  return false;
}

function isStaffTitleText(text: string, kind: BoardGovernmentKind): boolean {
  if (EXPLICIT_STAFF_DIRECTOR_RE.test(text)) return true;
  if (NON_DIRECTOR_STAFF_RE.test(text)) return true;
  if (kind === 'special' || kind === 'school') {
    return false;
  }
  return BARE_DIRECTOR_RE.test(text);
}

function isBoardTitleText(text: string, kind: BoardGovernmentKind): boolean {
  // Strip explicit staff director phrases first so "Finance Director" never matches "Director".
  const cleaned = text.replace(new RegExp(EXPLICIT_STAFF_DIRECTOR_RE.source, 'gi'), ' ');
  if (BASE_BOARD_TITLE_RE.test(cleaned)) return true;
  if (kind === 'special' || kind === 'school') {
    return ELECTED_DIRECTOR_TITLE_RE.test(cleaned);
  }
  return false;
}

function dominantHeading(rows: readonly GuardRowInput[], segments: readonly DomSegment[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const seg = segments[row.segmentIndex];
    if (seg === undefined) continue;
    const headings = enclosingNonSelfHeadings(seg, row.name);
    const chosen = (headings.at(-1) ?? '').slice(0, 120);
    if (chosen.length === 0) continue;
    counts.set(chosen, (counts.get(chosen) ?? 0) + 1);
  }
  let bestHeading = '';
  let bestCount = 0;
  for (const [heading, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestHeading = heading;
    }
  }
  return bestHeading;
}

/**
 * Evaluates whether a parsed page and extracted candidate rows belong to the target government's
 * own elected governing body. Filters out sub-section rows belonging to other boards and staff.
 */
export function guardBoardPage<T extends GuardRowInput>(input: {
  readonly unit: GovernmentUnitProfile;
  readonly page: ParsedBoardPage;
  readonly homePage?: ParsedBoardPage | null;
  readonly rows: readonly T[];
  readonly hostIndex?: HostGovernmentIndex;
  readonly minRows?: number;
}): BoardGuardResult<T> {
  const { unit, page, rows } = input;
  const homePage = input.homePage ?? page;
  const minRows = input.minRows ?? 3;
  const segments = page.segments;
  const kind = unit.kind;

  // Step 1: Heading-scoped filtering so rows under a sub-section like "Planning Commission"
  // below a City Council are dropped cleanly without contaminating the council rows.
  const sectionKept: T[] = [];
  const droppedRows: { readonly row: T; readonly reason: BoardGuardRowDropReason }[] = [];

  for (const row of rows) {
    const seg = segments[row.segmentIndex];
    if (seg !== undefined && rowSectionIsOtherBoard(seg, row.name, kind)) {
      droppedRows.push({ row, reason: 'other_board_section' });
      continue;
    }
    sectionKept.push(row);
  }

  const slug = stripUrlOrigin(page.url);
  const headingBasis = sectionKept.length > 0 ? sectionKept : rows;
  const topHeading = dominantHeading(headingBasis, segments);
  const pageContext = [page.title, slug, topHeading].join(' | ');

  if (!BODY_CONTEXT_RE[kind].test(pageContext)) {
    return {
      accepted: false,
      reason: 'page_does_not_name_board_kind',
      keptRows: [],
      droppedRows,
    };
  }

  // Reject cemetery & library boards unless independently proven elected.
  const provenElected = unit.provenElected === true;
  if (isCemeteryOrLibraryUnit(unit, pageContext) && !provenElected) {
    return {
      accepted: false,
      reason: 'appointed_cemetery_or_library_board',
      keptRows: [],
      droppedRows,
    };
  }

  // For city/county/township/school/special pages whose overall context names another board.
  // Note: when provenElected is true for a special library/cemetery district, OTHER_BOARD_CONTEXT_RE
  // for 'special' does not list library/cemetery anyway.
  if (OTHER_BOARD_CONTEXT_RE[kind].test(pageContext)) {
    return {
      accepted: false,
      reason: 'another_board',
      keptRows: [],
      droppedRows,
    };
  }

  if (kind === 'special' && !provenElected) {
    const fnPrefix = (unit.functionCode ?? '').slice(0, 2);
    if (
      NORMALLY_APPOINTED_FN_CODES.has(fnPrefix) ||
      NORMALLY_APPOINTED_UNIT_NAME_RE.test(unit.name)
    ) {
      return {
        accepted: false,
        reason: 'normally_appointed_district',
        keptRows: [],
        droppedRows,
      };
    }
  }

  if (
    (kind === 'special' || kind === 'school') &&
    segments.some((seg) => seg.text.length < 900 && PAGE_SAYS_APPOINTED_RE.test(seg.text))
  ) {
    return {
      accepted: false,
      reason: 'page_says_appointed',
      keptRows: [],
      droppedRows,
    };
  }

  const host = normalizeHost(unit.website);
  const unitTokens = normalizeUpper(unit.name)
    .split(/\s+/)
    .filter((token) => token.length > 2 && !UNIT_NAME_STOP_WORDS.has(token));

  const pageEvidenceText = normalizeUpper(
    [
      page.title,
      homePage.title,
      host.replace(/\./g, ' '),
      slug,
      ...segments.slice(0, 40).map((seg) => seg.text),
      ...segments
        .filter((seg) => seg.headingTag !== null || seg.region === 'foot')
        .map((seg) => seg.text),
      ...homePage.segments
        .filter((seg) => seg.headingTag !== null || seg.region === 'foot')
        .map((seg) => seg.text),
    ].join(' '),
  );
  const joinedEvidence = pageEvidenceText.replace(/\s+/g, '');
  const missingTokens = unitTokens.filter((token) => !joinedEvidence.includes(token));
  const allowedMissing = kind === 'special' ? Math.floor(unitTokens.length / 4) : 0;
  if (missingTokens.length > allowedMissing) {
    return {
      accepted: false,
      reason: 'page_does_not_name_government',
      keptRows: [],
      droppedRows,
    };
  }

  const hostOthers = (input.hostIndex?.get(host) ?? []).filter(
    (entry) => entry.unitName !== unit.name,
  );
  if (
    (kind === 'special' || kind === 'school') &&
    (hostOthers.some((entry) => entry.sourceKind === 1) || GENERAL_GOV_HOME_RE.test(homePage.title))
  ) {
    const joinedContext = normalizeUpper(pageContext).replace(/\s+/g, '');
    if (!unitTokens.every((token) => joinedContext.includes(token))) {
      return {
        accepted: false,
        reason: 'site_belongs_to_another_government',
        keptRows: [],
        droppedRows,
      };
    }
  }

  // Step 2: Per-row staff, street/unit-name, and staff-section filtering.
  const unitWordSet = new Set(
    normalizeUpper(`${unit.name} ${unit.county ?? ''}`)
      .split(/\s+/)
      .filter((word) => word.length > 0),
  );

  const keptRows: T[] = [];
  for (const row of sectionKept) {
    const seg = segments[row.segmentIndex];
    if (seg === undefined) continue;

    const text = seg.text;
    const before = text.slice(Math.max(0, row.charStart - 30), row.charStart);
    const after = text.slice(row.charEnd, row.charEnd + 50);
    const near = `${before} ~ ${after}`;
    const nextSeg = segments[row.segmentIndex + 1];
    const prevSeg = segments[row.segmentIndex - 1];
    // Respect table-row boundaries and card headings so adjacent members do not bleed titles.
    const nextSameRow = seg.tableRow === 0 || nextSeg?.tableRow === seg.tableRow;
    const prevSameRow =
      seg.headingTag === null && (seg.tableRow === 0 || prevSeg?.tableRow === seg.tableRow);
    const nextText = nextSameRow ? (nextSeg?.text.slice(0, 60) ?? '') : '';
    const prevText = prevSameRow ? (prevSeg?.text.slice(-40) ?? '') : '';

    const nameWords = normalizeUpper(row.name)
      .split(/\s+/)
      .filter((w) => w.length > 0);
    const tailWord = row.name.trim().split(/\s+/).at(-1) ?? '';
    let unitWordOverlap = 0;
    for (const word of nameWords) {
      if (unitWordSet.has(word)) unitWordOverlap += 1;
    }

    if (
      ADDRESS_OR_ORG_TAIL_RE.test(tailWord) ||
      unitWordOverlap >= 2 ||
      /\d+\s*$/.test(text.slice(0, row.charStart))
    ) {
      droppedRows.push({ row, reason: 'address_or_unit_name' });
      continue;
    }

    if (isStaffTitleText(near, kind) && !isBoardTitleText(near, kind)) {
      droppedRows.push({ row, reason: 'staff_title' });
      continue;
    }

    const nearBare = near.replace(/[\s~]+/g, '');
    if (
      nearBare.length === 0 &&
      isStaffTitleText(nextText, kind) &&
      !isBoardTitleText(nextText, kind) &&
      !isBoardTitleText(prevText, kind) &&
      !/\d/.test(nextText)
    ) {
      droppedRows.push({ row, reason: 'staff_title' });
      continue;
    }

    const sectionHeadings: readonly SectionHeading[] = seg.sectionHeadings;
    const isStaffSection =
      STAFF_HEADING_RE.test(seg.heading) ||
      sectionHeadings.some((sh) => STAFF_HEADING_RE.test(sh.text));
    if (isStaffSection && !isBoardTitleText(`${near} ${nextText} ${prevText}`, kind)) {
      droppedRows.push({ row, reason: 'staff_section' });
      continue;
    }

    keptRows.push(row);
  }

  if (keptRows.length < minRows) {
    return {
      accepted: false,
      reason: 'under_three_rows_left',
      keptRows: [],
      droppedRows,
    };
  }

  return {
    accepted: true,
    reason: 'ok',
    keptRows,
    droppedRows,
  };
}
