// Parsers for five additional Ohio county local directories (Mahoning, Morrow, Ottawa, Sandusky,
// and Trumbull school boards) dispatched from `oh-county-directories.ts` (`shape: 'oh_county_book'`).
//
// Enforces all Ohio safety invariants:
// - Zero PII: street addresses, PO boxes, phones, faxes, and emails are discarded at parse time
//   and every emitted row is verified against `rowCarriesContact` and `withoutContact`.
// - Elected-only filtering: appointed village fiscal officers (`HIRED POSITION`, `Appointed (not
//   elected)`, `appointed by Council`), charter review commissions, Educational Service Centers,
//   State Board of Education, Federal/State/County/Judicial rows, and Vacant seats are excluded.
// - Per-row term expiration filtering: rows with a printed term end earlier than `readOn` are
//   dropped; statutory Ohio township seat caps (3 Trustees + 1 Fiscal Officer) are enforced.
import { load } from 'cheerio';
import {
  cleanHolderWithNameFallback,
  normalizeCase,
  normalizeParty,
  rangeX,
  type PdfLine,
} from './batch23-shared.ts';
import {
  finalizeOhioRows,
  normalizeOhioUnitName,
  parseOhioOfficerName,
} from './oh-county-directories.ts';
import {
  directoryRow,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
  isTermEndBeyondReaderFloor,
} from './types.ts';

/** Secondary PDF URL for Morrow County village officials paired with the township trustees PDF. */
export const OH_MORROW_VILLAGES_URL =
  'https://cms8.revize.com/revize/morrowcounty/2026/Officials/2026%20VILLAGE%20OFFICIALS.pdf?t=202608031602500';

const VACANT_OR_SKIP_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|pending|no\s+cand(?:idate)?|appointed\s+by\s+council|hired\s+position)/iu;

function parseFlexUsDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const full = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (full?.[1] && full[2] && full[3]) {
    return `${full[3]}-${full[1].padStart(2, '0')}-${full[2].padStart(2, '0')}`;
  }
  const short = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(\d{2})\b/u.exec(raw);
  if (short?.[1] && short[2] && short[3]) {
    return `20${short[3]}-${short[1].padStart(2, '0')}-${short[2].padStart(2, '0')}`;
  }
  return null;
}

function parseDateRange(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const pair =
    /\b(\d{1,2}\/\d{1,2}\/\d{2,4})\s*(?:to|[-–—])\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\b/iu.exec(raw);
  if (pair?.[1] && pair[2]) {
    return {
      termStart: parseFlexUsDate(pair[1]),
      termEnd: parseFlexUsDate(pair[2]),
    };
  }
  const single = parseFlexUsDate(raw);
  return { termStart: null, termEnd: single };
}

function makeOhRow(opts: {
  readonly directory: string;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly party?: string | null;
  readonly selection?: 'elected' | 'appointed';
  readonly holder: HolderName;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly asOf?: string | null;
  readonly readOn: string;
  readonly sourceUrl: string;
}): DirectoryRow | null {
  if (isTermEndBeyondReaderFloor(opts.termEnd ?? null, opts.readOn)) {
    return null;
  }
  const unitLabel =
    opts.unitKind === 'township'
      ? `${opts.unitName} Township`
      : opts.unitKind === 'village'
        ? `Village of ${opts.unitName}`
        : opts.unitKind === 'city'
          ? `City of ${opts.unitName}`
          : opts.unitName;
  const quoteParts = [unitLabel, opts.officeTitle, opts.holder.full];
  if (opts.seat) quoteParts.push(opts.seat);
  if (opts.termEnd) quoteParts.push(`Term ends ${opts.termEnd}`);
  const row = directoryRow({
    directory: opts.directory,
    unit: { state: 'OH', kind: opts.unitKind, county: opts.county, name: opts.unitName },
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName ?? null,
    seat: opts.seat ?? null,
    role: opts.role ?? null,
    party: opts.party ?? null,
    selection: opts.selection ?? 'elected',
    holder: opts.holder,
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    asOf: opts.asOf ?? null,
    readOn: opts.readOn,
    sourceUrl: opts.sourceUrl,
    quote: words(quoteParts.join(' | ')),
  });
  if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return null;
  return row;
}

function cleanAppointedPerson(raw: string): {
  readonly holder: HolderName | null;
  readonly selection: 'elected' | 'appointed';
} {
  const cleanedRaw = words(raw);
  if (cleanedRaw === '' || VACANT_OR_SKIP_RE.test(cleanedRaw)) {
    return { holder: null, selection: 'elected' };
  }
  const appointed = /(?:\[\s*appt\.?[^\]]*\]|\(\s*a(?:p?pt'?d|ppointed)[^)]*\))/iu.test(cleanedRaw);
  const stripped = words(
    cleanedRaw
      .replace(/\[\s*appt\.?[^\]]*\]/giu, ' ')
      .replace(/\(\s*a(?:p?pt'?d|ppointed)[^)]*\)/giu, ' ')
      .replace(/\s+,/gu, ','),
  );
  if (stripped === '' || VACANT_OR_SKIP_RE.test(stripped)) {
    return { holder: null, selection: appointed ? 'appointed' : 'elected' };
  }
  const parsed = parseOhioOfficerName(stripped);
  const holder = parsed.holder ?? cleanHolderWithNameFallback(stripped);
  if (holder === null || holder.first === null || holder.last === null) {
    return { holder: null, selection: appointed ? 'appointed' : 'elected' };
  }
  return { holder, selection: appointed ? 'appointed' : 'elected' };
}

// ============================================================================
// 1. MAHONING COUNTY — Current Elected Officials HTML
// ============================================================================

const MAHONING_SCHOOL_ALIASES: Readonly<Record<string, string>> = {
  'JACKSON-MILTON TOWNSHIP DISTRICT': 'Jackson-Milton Local School District',
};

/**
 * Parses Mahoning County Board of Elections `Current-Elected-Officials` HTML page.
 * Emits sitting municipal officers (11 cities/villages), township officers (14 townships), and
 * K-12 public school boards (13 populated districts), while skipping Federal, State, County,
 * Judicial, State Board of Education, Educational Service Center, and Charter Review rows.
 */
export function parseMahoningHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-mahoning-local-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|section|article|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript, iframe').remove();
  const lines = $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  let mode: 'skip' | 'city' | 'village' | 'township' | 'school' = 'skip';
  let unitName = '';
  let currentOffice = '';
  let currentBody: string | null = null;
  let currentSeat: string | null = null;

  for (const line of lines) {
    // Stop before footer/UI boilerplate
    if (/^(?:Search|Loading|Do Not Show Again|Close|Contact Us)$/iu.test(line)) {
      if (mode !== 'skip') break;
      continue;
    }

    // Explicit non-local sections to skip
    if (
      /^(?:FEDERAL OFFICES|OHIO ELECTED OFFICIALS|OHIO SUPREME COURT|MAHONING COUNTY ELECTED OFFICIALS|7th DISTRICT COURT OF APPEALS|COURT OF COMMON PLEAS|State Board of Education|Education(?:al)? Service Center)/iu.test(
        line,
      )
    ) {
      mode = 'skip';
      unitName = '';
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }

    // City heading: YOUNGSTOWN or "<NAME> CITY"
    if (line === 'YOUNGSTOWN') {
      mode = 'city';
      unitName = 'Youngstown';
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }
    const cityMatch = /^([A-Z][A-Z .'-]+?)\s+CITY$/u.exec(line);
    if (cityMatch?.[1] && !/SCHOOL/u.test(line)) {
      mode = 'city';
      unitName = normalizeOhioUnitName('Mahoning', cityMatch[1]);
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }

    // Village heading: "<NAME> VILLAGE"
    const villageMatch = /^([A-Z][A-Z .'-]+?)\s+VILLAGE$/u.exec(line);
    if (villageMatch?.[1]) {
      mode = 'village';
      unitName = normalizeOhioUnitName('Mahoning', villageMatch[1]);
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }

    // Township heading: "<NAME> TOWNSHIP"
    const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(line);
    if (twpMatch?.[1] && !/DISTRICT$/u.test(line)) {
      mode = 'township';
      unitName = normalizeOhioUnitName('Mahoning', twpMatch[1]);
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }

    // School district heading
    if (
      /^[A-Z][A-Z .'-]+?\s+(?:(?:CITY|LOCAL|EXEMPTED\s+VILLAGE)\s+SCHOOL\s+DISTRICT|TOWNSHIP\s+DISTRICT)$/u.test(
        line,
      )
    ) {
      mode = 'school';
      unitName = MAHONING_SCHOOL_ALIASES[line] ?? normalizeCase(line);
      currentOffice = 'Board Member';
      currentBody = 'Board of Education';
      currentSeat = null;
      continue;
    }

    if (mode === 'skip' || unitName === '') continue;

    // Charter Review Commission is non-council advisory/temporary; skip its lines.
    if (/Charter\s+Review/iu.test(line)) {
      currentOffice = '';
      currentBody = null;
      currentSeat = null;
      continue;
    }

    if (mode === 'township') {
      if (/^Fiscal\s+Officer$/iu.test(line)) {
        currentOffice = 'Fiscal Officer';
        currentBody = null;
        currentSeat = null;
        continue;
      }
      if (/^Trustees?$/iu.test(line)) {
        currentOffice = 'Trustee';
        currentBody = 'Board of Trustees';
        currentSeat = null;
        continue;
      }
    } else if (mode === 'city' || mode === 'village') {
      if (/^Mayor$/iu.test(line)) {
        currentOffice = 'Mayor';
        currentBody = null;
        currentSeat = null;
        continue;
      }
      if (/^(?:President\s+of\s+Council|Council\s+President)$/iu.test(line)) {
        currentOffice = 'President of Council';
        currentBody = mode === 'city' ? 'City Council' : 'Village Council';
        currentSeat = null;
        continue;
      }
      if (/^Auditor$/iu.test(line)) {
        currentOffice = 'Auditor';
        currentBody = null;
        currentSeat = null;
        continue;
      }
      if (/^Treasurer$/iu.test(line)) {
        currentOffice = 'Treasurer';
        currentBody = null;
        currentSeat = null;
        continue;
      }
      if (/^(?:Director\s+of\s+Law|Law\s+Director)$/iu.test(line)) {
        currentOffice = 'Law Director';
        currentBody = null;
        currentSeat = null;
        continue;
      }
      if (/^(?:Council[- ]at[- ]Large)$/iu.test(line)) {
        currentOffice = 'Council Member';
        currentBody = mode === 'city' ? 'City Council' : 'Village Council';
        currentSeat = 'At-Large';
        continue;
      }
      if (/^(?:Council\s+Members?|Members?\s+of\s+Council)$/iu.test(line)) {
        currentOffice = 'Council Member';
        currentBody = mode === 'city' ? 'City Council' : 'Village Council';
        currentSeat = null;
        continue;
      }
      const wardMatch = /^(\d+)(?:st|nd|rd|th)\s+Ward$/iu.exec(line);
      if (wardMatch?.[1]) {
        currentOffice = 'Council Member';
        currentBody = mode === 'city' ? 'City Council' : 'Village Council';
        currentSeat = `Ward ${wardMatch[1]}`;
        continue;
      }
      if (/^Board\s+of\s+Public\s+Affairs$/iu.test(line)) {
        currentOffice = 'Member, Board of Trustees of Public Affairs';
        currentBody = 'Board of Trustees of Public Affairs';
        currentSeat = null;
        continue;
      }
    }

    if (currentOffice === '') continue;
    const { holder, selection } = cleanAppointedPerson(line);
    if (holder === null) continue;

    const unitKind: DirectoryUnitKind = mode === 'school' ? 'school_district' : mode;
    const row = makeOhRow({
      directory,
      county: 'Mahoning',
      unitName,
      unitKind,
      officeTitle: currentOffice,
      bodyName: currentBody,
      seat: currentSeat,
      selection,
      holder,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 2. MORROW COUNTY — Township Trustees PDF + Village Officials PDF
// ============================================================================

/**
 * Parses Morrow County `REV012026 Morrow County Trustees.pdf` (16 pages, one township per page).
 * Extracts Fiscal Officer and 3 Trustees with explicit start/end term dates; ignores street
 * addresses, cities, zips, and phone numbers.
 */
export function parseMorrowTrusteesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-morrow-local-directory',
  asOf: string | null = '2026-01-01',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    let townshipName = '';
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      const twp = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(full);
      if (twp?.[1] && !/OFFICIALS/u.test(full)) {
        townshipName = normalizeOhioUnitName('Morrow', twp[1]);
        continue;
      }
      if (townshipName === '') continue;

      const titleCol = rangeX(line, 230, 390);
      if (!/^(?:FISCAL\s+OFFICER|TRUSTEE)$/iu.test(titleCol)) continue;

      const nameCol = rangeX(line, 20, 230);
      const termCol = rangeX(line, 390, 620);
      const { holder, selection } = cleanAppointedPerson(nameCol);
      if (holder === null) continue;

      const { termStart, termEnd } = parseDateRange(termCol);
      const isFo = /^FISCAL\s+OFFICER$/iu.test(titleCol);
      const row = makeOhRow({
        directory,
        county: 'Morrow',
        unitName: townshipName,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isFo ? null : 'Board of Trustees',
        selection,
        holder,
        termStart,
        termEnd,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeOhioRows(rows);
}

/**
 * Parses Morrow County `2026 VILLAGE OFFICIALS.pdf` (7 pages, one village per page).
 * Emits Mayor, Council Members, and elected Clerk/Treasurer (Sparta) with term dates; skips
 * hired/appointed village Fiscal Officers (`HIRED POSITION`) and drops all street addresses/phones.
 */
export function parseMorrowVillagesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-morrow-local-directory',
  asOf: string | null = '2026-08-03',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    let villageName = '';
    for (let i = 0; i < page.length; i += 1) {
      const line = page[i];
      if (line === undefined) continue;
      const full = words(line.map((it) => it.str).join(' '));
      // Handles typo "MT GILEAD VILLAGE OFICIALS-2026"
      const vil = /^([A-Z][A-Z .'-]+?)\s+VILLAGE\s+OF+ICIALS(?:\s*-\s*\d{4})?$/iu.exec(full);
      if (vil?.[1]) {
        const rawVil = vil[1].replace(/^MT\.?\s+/iu, 'MOUNT ').toUpperCase();
        villageName = normalizeOhioUnitName('Morrow', rawVil);
        continue;
      }
      if (villageName === '') continue;

      const titleCol = rangeX(line, 230, 390);
      if (titleCol === '' || /^TITLE$/iu.test(titleCol)) continue;

      const termCol = rangeX(line, 390, 620);
      // Skip hired / appointed village Fiscal Officers
      if (/^FISCAL\s+OFFICER$/iu.test(titleCol) || /HIRED\s+POSITION/iu.test(termCol)) continue;

      let officeTitle = '';
      let bodyName: string | null = null;
      if (/^MAYOR$/iu.test(titleCol)) {
        officeTitle = 'Mayor';
      } else if (/^COUNCIL/iu.test(titleCol)) {
        officeTitle = 'Council Member';
        bodyName = 'Village Council';
      } else if (/^CLERK\/TREASURER$/iu.test(titleCol)) {
        officeTitle = 'Clerk-Treasurer';
      } else {
        continue;
      }

      const nameCol = rangeX(line, 20, 230);
      const { holder } = cleanAppointedPerson(nameCol);
      if (holder === null) continue;

      const { termStart, termEnd } = parseDateRange(termCol);
      const nextLine = page[i + 1];
      const nextTermCol = nextLine ? rangeX(nextLine, 390, 620) : '';
      const selection: 'elected' | 'appointed' = /\bAPPOINTED\b/iu.test(nextTermCol)
        ? 'appointed'
        : 'elected';

      const row = makeOhRow({
        directory,
        county: 'Morrow',
        unitName: villageName,
        unitKind: 'village',
        officeTitle,
        bodyName,
        selection,
        holder,
        termStart,
        termEnd,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 3. OTTAWA COUNTY — Board of Elections Elected Officials PDF
// ============================================================================

const OTTAWA_TOWNSHIP_ALIASES: Readonly<Record<string, string>> = {
  catawba: 'Catawba Island',
  'put-in-bay': 'Put-in-Bay',
};

const OTTAWA_SCHOOL_NORMALIZE = (raw: string): string => {
  const cleaned = words(raw);
  if (/School\s+District$/iu.test(cleaned)) return cleaned;
  if (/School$/iu.test(cleaned)) return `${cleaned} District`;
  return cleaned;
};

/**
 * Parses Ottawa County Board of Elections Elected Officials PDF (8 pages).
 * Covers Township Elected Officials (12 townships), Village Elected Officials (7 villages),
 * City of Port Clinton, and Boards of Education (7 K-12 school districts); skips County/Judicial
 * (Page 1), Educational Service Center, Federal/State (Page 8), appointed village Fiscal Officers,
 * and Vacant seats.
 */
export function parseOttawaBoePdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-ottawa-local-directory',
  asOf: string | null = '2026-11-23',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  type Section = 'skip' | 'township' | 'village' | 'city' | 'school';
  let section: Section = 'skip';
  let currentUnit = '';
  let detectedAsOf = asOf;

  // Detect "Updated 11/23/2026" on page 1 if present
  const page1Head = (pages[0] ?? [])
    .slice(0, 4)
    .map((l) => words(l.map((it) => it.str).join(' ')))
    .join(' ');
  const updatedMatch = /Updated\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/iu.exec(page1Head);
  if (updatedMatch?.[1]) {
    detectedAsOf = parseFlexUsDate(updatedMatch[1]) ?? detectedAsOf;
  }

  for (const page of pages) {
    const pageText = page
      .slice(0, 5)
      .map((l) => words(l.map((it) => it.str).join(' ')))
      .join(' ');

    if (/County\s+Elected\s+Officials|Representatives/iu.test(pageText)) {
      section = 'skip';
      currentUnit = '';
      continue;
    }
    if (/Township\s+Elected\s+Officials/iu.test(pageText)) {
      section = 'township';
      currentUnit = '';
    } else if (/Village\s+Elected\s+Officials/iu.test(pageText)) {
      section = 'village';
      currentUnit = '';
    } else if (/City\s+of\s+Port\s+Clinton/iu.test(pageText)) {
      section = 'city';
      currentUnit = 'Port Clinton';
    } else if (/Boards\s+of\s+Education/iu.test(pageText)) {
      section = 'school';
      currentUnit = '';
    }

    if (section === 'skip') continue;

    if (section === 'township') {
      // Each township block is a 4-officer cluster (1 Fiscal Officer + 3 Trustees) where the
      // township name sits in col 0 near the middle of the block (beside the 1st/2nd Trustee).
      type PendingTwp = {
        readonly officeTitle: 'Fiscal Officer' | 'Trustee';
        readonly holder: HolderName;
        readonly selection: 'elected' | 'appointed';
        readonly termEnd: string | null;
      };
      let block: PendingTwp[] = [];
      let blockName = '';

      const flushTownship = (): void => {
        if (blockName === '' || block.length === 0) {
          block = [];
          blockName = '';
          return;
        }
        const canonical =
          OTTAWA_TOWNSHIP_ALIASES[blockName.toLowerCase()] ??
          normalizeOhioUnitName('Ottawa', blockName);
        for (const item of block) {
          const row = makeOhRow({
            directory,
            county: 'Ottawa',
            unitName: canonical,
            unitKind: 'township',
            officeTitle: item.officeTitle,
            bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
            selection: item.selection,
            holder: item.holder,
            termEnd: item.termEnd,
            asOf: detectedAsOf,
            readOn,
            sourceUrl,
          });
          if (row !== null) rows.push(row);
        }
        block = [];
        blockName = '';
      };

      for (const line of page) {
        const col0 = rangeX(line, 10, 145);
        const col1 = rangeX(line, 145, 240);
        const col2 = rangeX(line, 240, 395);
        const col4 = rangeX(line, 510, 620);

        if (/^(?:Township|Ottawa\s+County|Township\s+Elected)/iu.test(col0)) continue;
        if (/^Fiscal\s+Officer$/iu.test(col1)) {
          // New township block starts at Fiscal Officer
          flushTownship();
          const { holder, selection } = cleanAppointedPerson(col2);
          const termEnd = parseFlexUsDate(col4);
          if (holder !== null) {
            block.push({ officeTitle: 'Fiscal Officer', holder, selection, termEnd });
          }
          continue;
        }
        if (col0 !== '' && !/^(?:Island|Twp\.?)$/iu.test(col0)) {
          blockName = blockName === '' ? col0 : `${blockName} ${col0}`;
        } else if (/^Island$/iu.test(col0) && blockName !== '') {
          blockName = `${blockName} Island`;
        }
        if (col2 !== '' && col4 !== '') {
          const termEnd = parseFlexUsDate(col4);
          if (termEnd !== null) {
            const { holder, selection } = cleanAppointedPerson(col2);
            if (holder !== null) {
              block.push({ officeTitle: 'Trustee', holder, selection, termEnd });
            }
          }
        }
      }
      flushTownship();
      continue;
    }

    if (section === 'village') {
      for (const line of page) {
        const col0 = rangeX(line, 10, 120);
        const col1 = rangeX(line, 120, 255);
        const col3 = rangeX(line, 390, 560);

        if (
          /^(?:Office|Ottawa\s+County|Village\s+Elected)$/iu.test(col0) ||
          /^Official$/iu.test(col1)
        ) {
          continue;
        }
        // Village heading in col0 is ALL CAPS (CLAY CENTER, ELMORE, GENOA, MARBLEHEAD, OAK HARBOR, PUT-IN-BAY, ROCKY RIDGE)
        if (
          col0 !== '' &&
          col1 === '' &&
          /^[A-Z][A-Z .-]{2,}$/u.test(col0) &&
          !/^(?:MAYOR|COUNCIL|CLERK|FISCAL)/u.test(col0)
        ) {
          currentUnit =
            col0 === 'PUT-IN-BAY' ? 'Put-in-Bay' : normalizeOhioUnitName('Ottawa', col0);
          continue;
        }
        if (currentUnit === '') continue;

        // Skip appointed Fiscal Officers / Clerk-Treasurers
        if (
          /^(?:Fiscal\s+Officer|Clerk\/Treasurer)$/iu.test(col0) ||
          /Appointed\s*\(not\s+elected\)/iu.test(col3)
        ) {
          continue;
        }

        const termEnd = parseFlexUsDate(col3);
        if (termEnd === null) continue;

        const isMayor = /^Mayor$/iu.test(col0);
        const { holder, selection } = cleanAppointedPerson(col1);
        if (holder === null) continue;

        const row = makeOhRow({
          directory,
          county: 'Ottawa',
          unitName: currentUnit,
          unitKind: 'village',
          officeTitle: isMayor ? 'Mayor' : 'Council Member',
          bodyName: isMayor ? null : 'Village Council',
          selection,
          holder,
          termEnd,
          asOf: detectedAsOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }

    if (section === 'city') {
      let currentOffice = '';
      let currentSeat: string | null = null;
      for (const line of page) {
        const col0 = rangeX(line, 10, 150);
        const col1 = rangeX(line, 150, 245);
        const col2 = rangeX(line, 245, 420);
        const col3 = rangeX(line, 420, 560);

        if (/^(?:Office|City\s+of|Elected)/iu.test(col0) || /^Official$/iu.test(col2)) continue;
        if (col0 !== '') {
          const ward = /^Council\s*\((Ward\s+\d+)\)$/iu.exec(col0);
          if (ward?.[1]) {
            currentOffice = 'Council Member';
            currentSeat = ward[1];
          } else if (/^Council-at-Large$/iu.test(col0)) {
            currentOffice = 'Council Member';
            currentSeat = 'At-Large';
          } else {
            currentOffice = col0;
            currentSeat = null;
          }
        }
        const termEnd = parseFlexUsDate(col3);
        if (termEnd === null || col2 === '') continue;
        const { holder, selection } = cleanAppointedPerson(col2);
        if (holder === null) continue;

        // If no office label yet on this line (e.g. Council-at-Large spans 3 lines with label on middle line),
        // defer to "Council Member" / "At-Large" once Law Director has passed.
        const effectiveOffice =
          currentOffice === 'Law Director' && col0 === ''
            ? 'Council Member'
            : currentOffice || 'Council Member';
        const effectiveSeat =
          currentOffice === 'Law Director' && col0 === '' ? 'At-Large' : currentSeat;
        const bodyName =
          effectiveOffice === 'Council Member' || effectiveOffice === 'President of Council'
            ? 'City Council'
            : null;

        const row = makeOhRow({
          directory,
          county: 'Ottawa',
          unitName: 'Port Clinton',
          unitKind: 'city',
          officeTitle: effectiveOffice,
          bodyName,
          seat: effectiveSeat,
          party: normalizeParty(col1),
          selection,
          holder,
          termEnd,
          asOf: detectedAsOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }

    // School district rows have 5 members vertically centered around the district name in col 0.
    // Group consecutive dated members into chunks of 5 and match each chunk to its printed district name.
    type PendingSch = {
      readonly holder: HolderName;
      readonly selection: 'elected' | 'appointed';
      readonly termEnd: string;
    };
    let currentChunk: PendingSch[] = [];
    let currentDistrict = '';
    let skipEsc = false;

    const flushSchool = (): void => {
      if (skipEsc || currentDistrict === '' || currentChunk.length === 0) {
        currentChunk = [];
        currentDistrict = '';
        return;
      }
      const districtName = OTTAWA_SCHOOL_NORMALIZE(currentDistrict);
      for (const item of currentChunk) {
        const row = makeOhRow({
          directory,
          county: 'Ottawa',
          unitName: districtName,
          unitKind: 'school_district',
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          selection: item.selection,
          holder: item.holder,
          termEnd: item.termEnd,
          asOf: detectedAsOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      currentChunk = [];
      currentDistrict = '';
    };

    for (const line of page) {
      const col0 = rangeX(line, 10, 250);
      const col1 = rangeX(line, 250, 420);
      const col2 = rangeX(line, 420, 560);

      if (/^(?:School\s+District|Ottawa\s+County|Boards\s+of\s+Education)$/iu.test(col0)) continue;
      if (/Educational\s+Service\s+Center/iu.test(col0)) {
        flushSchool();
        skipEsc = true;
        continue;
      }
      if (skipEsc) continue;

      if (/(?:Local|City|Exempted\s+Village)\s+School/iu.test(col0)) {
        // If we already assigned a district name to a completed 5-member board, flush first
        if (currentDistrict !== '' && currentChunk.length >= 5) {
          flushSchool();
        }
        currentDistrict = col0;
      }

      const termEnd = parseFlexUsDate(col2);
      if (termEnd !== null && col1 !== '') {
        // If we already have 5 members for the current district, this starts the next district's chunk
        if (currentDistrict !== '' && currentChunk.length >= 5) {
          flushSchool();
        }
        const { holder, selection } = cleanAppointedPerson(col1);
        if (holder !== null) {
          currentChunk.push({ holder, selection, termEnd });
        }
      }
    }
    flushSchool();
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 4. SANDUSKY COUNTY — Village Officials PDF
// ============================================================================

/**
 * Parses Sandusky County Board of Elections `VILL OFFICIALS 11.25.25.pdf` (6 villages).
 * Emits Mayor, Council Members, and elected Clerk/Treasurer (Helena) with 2027/2029 term ends;
 * skips appointed village Fiscal Officers (no ON BALLOT year / `appointed by Council`), skips
 * Vacant seats, and discards street addresses and PO boxes.
 */
export function parseSanduskyVillagesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-sandusky-villages-directory',
  asOf: string | null = '2025-11-25',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentVillage = '';
  let currentOffice = '';
  let detectedAsOf = asOf;

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      const upd = /updated\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/iu.exec(full);
      if (upd?.[1]) {
        detectedAsOf = parseFlexUsDate(upd[1]) ?? detectedAsOf;
      }

      const officeCol = rangeX(line, 30, 150);
      const nameCol = rangeX(line, 150, 385);
      const partyCol = rangeX(line, 535, 590);
      const ballotCol = rangeX(line, 590, 720);

      const vilMatch = /^Village\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(full);
      if (vilMatch?.[1]) {
        currentVillage = normalizeOhioUnitName('Sandusky', vilMatch[1]);
        currentOffice = '';
        continue;
      }
      if (currentVillage === '' || /^OFFICE$/iu.test(officeCol)) continue;

      if (officeCol !== '') {
        if (/^Mayor$/iu.test(officeCol)) {
          currentOffice = 'Mayor';
        } else if (/^(?:Members?\s+of\s+Council|Council\s+Members?)$/iu.test(officeCol)) {
          currentOffice = 'Council Member';
        } else if (/^Clerk\/Treasurer$/iu.test(officeCol)) {
          currentOffice = 'Clerk-Treasurer';
        } else if (/^Fiscal\s+Officer$/iu.test(officeCol)) {
          currentOffice = 'Fiscal Officer';
        } else {
          currentOffice = '';
        }
      }

      if (currentOffice === '' || nameCol === '') continue;
      // Appointed village Fiscal Officers have no ON BALLOT year (and/or say "appointed by Council").
      const yearMatch = /\b(20\d{2})\b/u.exec(ballotCol);
      if (!yearMatch?.[1]) continue;
      if (currentOffice === 'Fiscal Officer') continue;

      const termEnd = `${yearMatch[1]}-12-31`;
      const { holder, selection } = cleanAppointedPerson(nameCol);
      if (holder === null) continue;

      const row = makeOhRow({
        directory,
        county: 'Sandusky',
        unitName: currentVillage,
        unitKind: 'village',
        officeTitle: currentOffice,
        bodyName: currentOffice === 'Council Member' ? 'Village Council' : null,
        party: /^N\/A$/iu.test(partyCol) ? null : normalizeParty(partyCol),
        selection,
        holder,
        termEnd,
        asOf: detectedAsOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 5. TRUMBULL COUNTY — Board of Elections Office Holder Details PDF (School Boards)
// ============================================================================

const TRUMBULL_SCHOOL_CODES: Readonly<Record<string, string>> = {
  WARREN: 'Warren City School District',
  NILES: 'Niles City School District',
  GIRARD: 'Girard City School District',
  'HUBBARD EX': 'Hubbard Exempted Village School District',
  'NF EX': 'Newton Falls Exempted Village School District',
  'BLOOM-MESPO': 'Bloomfield-Mespo Local School District',
  BRISTOL: 'Bristol Local School District',
  BROOKFIELD: 'Brookfield Local School District',
  CHAMPION: 'Champion Local School District',
  HOWLAND: 'Howland Local School District',
  'JOS. BADGER': 'Joseph Badger Local School District',
  LABRAE: 'LaBrae Local School District',
  LAKEVIEW: 'Lakeview Local School District',
  LIBERTY: 'Liberty Local School District',
  LORDSTOWN: 'Lordstown Local School District',
  MAPLEWOOD: 'Maplewood Local School District',
  MATHEWS: 'Mathews Local School District',
  MCDONALD: 'McDonald Local School District',
  SOUTHINGTON: 'Southington Local School District',
  WEATH: 'Weathersfield Local School District',
};

/**
 * Parses Trumbull County Board of Elections `office holder details_tr_12-22-26.pdf` strictly for
 * all 20 K-12 Public School District Boards of Education (`288`–`327`), with exact term start/end
 * dates. Excludes Trumbull County townships/cities (already covered by `oh-trumbull-townships`),
 * County/State/Federal/Judicial/Central Committee rows, Educational Service Center (`286`–`287`),
 * and all street addresses/zips.
 */
export function parseTrumbullSchoolBoardsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-trumbull-school-boards',
  asOf: string | null = '2026-12-22',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let detectedAsOf = asOf;

  for (const page of pages) {
    for (let i = 0; i < page.length; i += 1) {
      const line = page[i];
      if (line === undefined) continue;
      const col0 = rangeX(line, 20, 235);
      const runDateMatch = /^Run\s+Date:\s*(\d{1,2}\/\d{1,2}\/\d{2,4})$/iu.exec(col0);
      if (runDateMatch?.[1]) {
        detectedAsOf = parseFlexUsDate(runDateMatch[1]) ?? detectedAsOf;
        continue;
      }

      const boeMatch = /^\d{3}-BOARD\s+OF\s+EDUCATION\s*\(([^)]+)\)$/iu.exec(col0);
      if (!boeMatch?.[1]) continue;

      const code = words(boeMatch[1]).toUpperCase();
      const districtName = TRUMBULL_SCHOOL_CODES[code];
      if (districtName === undefined) continue;

      const nameCol = rangeX(line, 390, 620);
      const { holder, selection } = cleanAppointedPerson(nameCol);
      if (holder === null) continue;

      // Term range sits on the immediately following line in col0 (e.g. "1/1/2026 - 12/31/2029")
      const nextLine = page[i + 1];
      const nextCol0 = nextLine ? rangeX(nextLine, 20, 235) : '';
      const { termStart, termEnd } = parseDateRange(nextCol0);

      const row = makeOhRow({
        directory,
        county: 'Trumbull',
        unitName: districtName,
        unitKind: 'school_district',
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        selection,
        holder,
        termStart,
        termEnd,
        asOf: detectedAsOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeOhioRows(rows);
}

// ---------------------------------------------------------------------------
// 6. Medina County Board of Commissioners 2026 Directory of Public Officials
// ---------------------------------------------------------------------------

function normalizeMedinaPdfLine(line: PdfLine): string {
  const joined = line.map((item) => item.str).join(' ');
  return words(
    joined
      // Runs of 2+ replacement glyphs or 3+ ASCII dots are leaders separating name from email/phone/year.
      .replace(/(?:\uFFFD{2,}|\.{3,})/gu, ' || ')
      // Isolated replacement glyphs in this PDF font encode periods (e.g. `Jr.`, `A.`).
      .replace(/\s*\uFFFD\s*/gu, '. ')
      .replace(/\.\s*\./gu, '.'),
  );
}

function cleanMedinaNameSegment(raw: string): {
  readonly cleaned: string;
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  let left = (raw.split('||')[0] ?? raw)
    .replace(/\S+@\S+/gu, ' ')
    .replace(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/gu, ' ')
    .replace(/\b20\d{2}\b\s*$/u, '')
    .trim();
  if (left === '' || /\b(?:Clerk\s+of\s+Council|,\s*Clerk\b|Vacant\b)/iu.test(left)) {
    return null;
  }

  let seat: string | null = null;
  const seatMatch = /\((At-Large|Ward\s+\d+)\)/iu.exec(left);
  if (seatMatch?.[1] !== undefined) {
    seat = /^At-Large$/iu.test(seatMatch[1]) ? 'At-Large' : words(seatMatch[1]);
    left = left.replace(seatMatch[0], ' ');
  }

  let role: string | null = null;
  const roleMatch =
    /,\s*(Vice[- ]?Chair(?:man|person)?|Chair(?:man|person)?|President|Pres\.?)\s*$/iu.exec(left);
  if (roleMatch?.[1] !== undefined) {
    const r = roleMatch[1].toLowerCase();
    role = r.startsWith('vice')
      ? 'Vice Chairman'
      : r.startsWith('chair')
        ? 'Chairman'
        : 'President';
    left = left.slice(0, roleMatch.index);
  }

  // Strip parenthetical nicknames like `Margaret (Peggy) Russell` -> `Margaret Russell`.
  left = words(left.replace(/\([^)]*\)/gu, ' ').replace(/,\s*$/u, ''));
  if (left === '' || VACANT_OR_SKIP_RE.test(left)) return null;
  return { cleaned: left, role, seat };
}

/**
 * Parses the Medina County Board of Commissioners 2026 Directory of Public Officials PDF
 * (`2026-Public-Officials-Directory_0226C.pdf`), covering all 4 cities, 6 villages, 17 townships,
 * and 7 K-12 public school districts while excluding county/judicial rows, appointed village
 * fiscal officers, appointed staff, ESC, and Career Center boards.
 */
export function parseMedinaCountyPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-medina-local-directory',
  asOf: string | null = '2026-02',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    if (page.length === 0) continue;
    const lines = page.map(normalizeMedinaPdfLine).filter((l) => l !== '');
    if (lines.length < 3) continue;

    const header = lines[0] ?? '';
    let unitName: string | null = null;
    let unitKind: DirectoryUnitKind | null = null;

    if (
      /\bEDUCATIONAL\s+SERVICE\s+CENTER\b/iu.test(header) ||
      /\bCAREER\s+CENTER\b/iu.test(header) ||
      /\bCOURTS\b/iu.test(header) ||
      /\bBOARDS,\s*COMMISSIONS\b/iu.test(header)
    ) {
      continue;
    }

    const cityMatch = /^CITY\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(header);
    const villageMatch = /^VILLAGE\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(header);
    const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(header);
    const schoolMatch = /^([A-Z][A-Z .'-]+?\s+(?:LOCAL|CITY)\s+SCHOOL\s+DISTRICT)$/u.exec(header);

    if (cityMatch?.[1] !== undefined) {
      unitName = normalizeOhioUnitName('Medina', cityMatch[1]);
      unitKind = 'city';
    } else if (villageMatch?.[1] !== undefined) {
      unitName = normalizeOhioUnitName('Medina', villageMatch[1]);
      unitKind = 'village';
    } else if (twpMatch?.[1] !== undefined) {
      unitName = normalizeOhioUnitName('Medina', twpMatch[1]);
      unitKind = 'township';
    } else if (schoolMatch?.[1] !== undefined) {
      unitName = normalizeCase(words(schoolMatch[1]));
      unitKind = 'school_district';
    } else {
      continue;
    }

    type MedinaSection =
      'none' | 'mayor' | 'council' | 'trustees' | 'fiscal_officer' | 'school_board';
    let section: MedinaSection = 'none';
    let townshipTrustees = 0;
    let townshipFiscal = 0;

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (/^[–—-]\s*\d+\s*[–—-]$/u.test(line)) continue;
      if (/^(?:Term\s+Expires|Dec\.\s*31)$/iu.test(line)) continue;

      if (/^SCHOOL\s+BOARD\s+MEMBERS\b/iu.test(line)) {
        section = unitKind === 'school_district' ? 'school_board' : 'none';
        continue;
      }

      // Section heading lines are ALL CAPS ending with `:` (or standalone `FISCAL OFFICER`).
      const headingProbe = (line.split('||')[0] ?? line).trim();
      if (
        /^[A-Z][A-Z0-9 /&().'-]{2,55}:$/u.test(headingProbe) ||
        /^FISCAL\s+OFFICER$/u.test(headingProbe)
      ) {
        const key = headingProbe.replace(/:$/u, '').trim().toUpperCase();
        if (key === 'MAYOR' && (unitKind === 'city' || unitKind === 'village')) {
          section = 'mayor';
        } else if (key === 'COUNCIL MEMBERS' && (unitKind === 'city' || unitKind === 'village')) {
          section = 'council';
        } else if (key === 'TRUSTEES' && unitKind === 'township') {
          section = 'trustees';
        } else if (key === 'FISCAL OFFICER' && unitKind === 'township') {
          section = 'fiscal_officer';
        } else {
          section = 'none';
        }
        continue;
      }

      if (section === 'none') continue;

      if (section === 'school_board') {
        const yearMatch = /\b(202[7-9]|203\d)\s*$/u.exec(line);
        if (yearMatch?.[1] === undefined) continue;
        const termEnd = `${yearMatch[1]}-12-31`;
        if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;
        const parsed = cleanMedinaNameSegment(line);
        if (parsed === null) continue;
        const holder = cleanHolderWithNameFallback(parsed.cleaned);
        if (holder === null) continue;
        const row = makeOhRow({
          directory,
          county: 'Medina',
          unitName,
          unitKind: 'school_district',
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          role: parsed.role,
          holder,
          termEnd,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
        continue;
      }

      const parsed = cleanMedinaNameSegment(line);
      if (parsed === null) continue;
      const holder = cleanHolderWithNameFallback(parsed.cleaned);
      if (holder === null) continue;

      if (section === 'mayor') {
        const row = makeOhRow({
          directory,
          county: 'Medina',
          unitName,
          unitKind,
          officeTitle: 'Mayor',
          bodyName: null,
          holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      } else if (section === 'council') {
        const row = makeOhRow({
          directory,
          county: 'Medina',
          unitName,
          unitKind,
          officeTitle: 'Council Member',
          bodyName: unitKind === 'city' ? 'City Council' : 'Village Council',
          seat: parsed.seat,
          role: parsed.role,
          holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      } else if (section === 'trustees') {
        if (townshipTrustees >= 3) continue;
        const row = makeOhRow({
          directory,
          county: 'Medina',
          unitName,
          unitKind: 'township',
          officeTitle: 'Trustee',
          bodyName: 'Board of Trustees',
          role: parsed.role,
          holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) {
          rows.push(row);
          townshipTrustees += 1;
        }
      } else {
        if (townshipFiscal >= 1) continue;
        const row = makeOhRow({
          directory,
          county: 'Medina',
          unitName,
          unitKind: 'township',
          officeTitle: 'Fiscal Officer',
          bodyName: null,
          holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) {
          rows.push(row);
          townshipFiscal += 1;
        }
      }
    }
  }

  return finalizeOhioRows(rows);
}
