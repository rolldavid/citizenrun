// Parsers for seven additional Ohio county local directories (Butler, Gallia, Muskingum, Noble,
// Paulding, Wayne, and Wyandot) dispatched from `oh-county-directories.ts` (`shape: 'oh_county_book'`).
//
// Enforces all Ohio safety invariants:
// - Elected-only filtering (drops Zoning Officers/Inspectors, Road Supts, village appointed Fiscal
//   Officers, Educational Service Centers, Federal/State/Central Committee/County Judicial rows).
// - Per-row term expiration filtering on Wyandot (drops 26 terms expired 2025-12-31, retains 26
//   active terms expiring 2027-12-31 / 2028-03-31) and Butler (drops rows whose Next Election date
//   has already passed).
// - Statutory township seat caps (3 Trustees + 1 Fiscal Officer per township via `finalizeOhioRows`).
// - Sanitized recurring meeting schedules validated with `meetingClassesOf` and zero PII leakage.
import { addDays } from '@citizenrun/rules';
import { load } from 'cheerio';
import { normalizeParty, rangeX, type PdfLine } from './batch23-shared.ts';
import {
  finalizeOhioRows,
  normalizeOhioUnitName,
  parseOhioOfficerName,
  sanitizeOhioMeetingSchedule,
} from './oh-county-directories.ts';
import {
  directoryRow,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

function parseUsSlashDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function makeRow(opts: {
  readonly directory: string;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly party?: string | null;
  readonly holder: HolderName;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly asOf?: string | null;
  readonly readOn: string;
  readonly sourceUrl: string;
  readonly meetingSchedule?: string | null;
}): DirectoryRow | null {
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
    holder: opts.holder,
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    asOf: opts.asOf ?? null,
    readOn: opts.readOn,
    sourceUrl: opts.sourceUrl,
    quote: words(quoteParts.join(' | ')),
    meetingSchedule: opts.meetingSchedule ?? null,
  });
  if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return null;
  return row;
}

function htmlToLines(html: string): string[] {
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|section|article|header|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript, iframe').remove();
  return $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');
}

// ============================================================================
// BUTLER COUNTY — Board of Elections Elected Officials PDF
// ============================================================================

/**
 * Parses Butler County OH Board of Elections `ElectedOfficials.pdf` covering Municipal, Village,
 * Township, and District School Board offices (skips Federal/State/Judicial/County/ESC rows and
 * any row whose printed Next Election date has already passed on `readOn`).
 */
export function parseButlerPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  type Section = 'skip' | 'city' | 'village' | 'township' | 'school_district';
  let section: Section = 'skip';
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 760));
      if (full === '' || /^\d+\s+of\s+\d+/u.test(full) || /^Office Title\s+District/iu.test(full)) {
        continue;
      }
      if (
        /^Federal\s*&\s*State\s+Offices$/iu.test(full) ||
        /^State\s+Judicial\s+Offices$/iu.test(full)
      ) {
        section = 'skip';
        continue;
      }
      if (
        /^State\s+Central\s+Committee$/iu.test(full) ||
        /^County\s+(?:Judicial\s+)?Offices$/iu.test(full)
      ) {
        section = 'skip';
        continue;
      }
      if (/^Municipal\s+Offices$/iu.test(full)) {
        section = 'city';
        continue;
      }
      if (/^Village\s+Offices$/iu.test(full)) {
        section = 'village';
        continue;
      }
      if (/^Township\s+Offices$/iu.test(full)) {
        section = 'township';
        continue;
      }
      if (/^District\s+School\s+Board\s+Members$/iu.test(full)) {
        section = 'school_district';
        continue;
      }
      if (section === 'skip') continue;

      const officeRaw = words(rangeX(line, 0, 178));
      const districtRaw = words(rangeX(line, 178, 342));
      const nameRaw = words(rangeX(line, 342, 508));
      const partyRaw = words(rangeX(line, 508, 580));
      const electedRaw = words(rangeX(line, 615, 690));
      const nextElecRaw = words(rangeX(line, 690, 760));

      if (officeRaw === '' || districtRaw === '' || nameRaw === '') continue;
      // Skip non-local / multi-county ESC & Municipal Court Judges & appointed staff
      if (
        /Educational\s+Services?\s+Center|Judge\s+of\s+Municipal\s+Court|Clerk\s+of\s+Municipal\s+Court/iu.test(
          officeRaw,
        )
      ) {
        continue;
      }
      if (/All\s+Local\s+School\s+Districts/iu.test(districtRaw)) continue;

      const nextElecIso = parseUsSlashDate(nextElecRaw);
      if (nextElecIso !== null && nextElecIso <= readOn) continue;

      const parsed = parseOhioOfficerName(nameRaw);
      if (parsed.holder === null) continue;

      // Determine officeTitle, bodyName, seat
      let officeTitle = '';
      let bodyName: string | null = null;
      let seat: string | null = null;

      if (section === 'township') {
        if (/Fiscal\s+Officer/iu.test(officeRaw)) {
          officeTitle = 'Fiscal Officer';
        } else if (/Trustee/iu.test(officeRaw)) {
          officeTitle = 'Trustee';
          bodyName = 'Board of Trustees';
        } else {
          continue;
        }
      } else if (section === 'school_district') {
        if (/Board\s+of\s+Education/iu.test(officeRaw)) {
          officeTitle = 'Board Member';
          bodyName = 'Board of Education';
        } else {
          continue;
        }
      } else {
        // city or village
        if (/^Mayor\b/iu.test(officeRaw)) {
          officeTitle = 'Mayor';
        } else if (/Council|Commissioner/iu.test(officeRaw)) {
          officeTitle = 'Councilmember';
          bodyName = section === 'village' ? 'Village Council' : 'City Council';
          const wardMatch = /\b(Ward\s+\d+|\d+(?:st|nd|rd|th)\s+Ward|At\s+Large)\b/iu.exec(
            officeRaw,
          );
          if (wardMatch?.[1]) seat = words(wardMatch[1]);
        } else if (/Board\s+of\s+(?:Trustees\s+of\s+)?Public\s+Affairs/iu.test(officeRaw)) {
          officeTitle = 'Board Member';
          bodyName = 'Board of Public Affairs';
        } else if (/Clerk-?Treasurer/iu.test(officeRaw)) {
          officeTitle = 'Clerk-Treasurer';
        } else {
          continue;
        }
      }

      let cleanDistrictRaw = districtRaw;
      if (section === 'city' || section === 'village') {
        const districtWard = /\s+(Ward\s+\d+|\d+(?:st|nd|rd|th)\s+Ward)\s*$/iu.exec(
          cleanDistrictRaw,
        );
        if (districtWard?.[1]) {
          cleanDistrictRaw = cleanDistrictRaw.slice(0, districtWard.index).trim();
          seat ??= words(districtWard[1]);
        }
      }

      const unitName =
        section === 'school_district'
          ? words(cleanDistrictRaw)
          : normalizeOhioUnitName('Butler', cleanDistrictRaw);
      if (unitName === '') continue;

      // Ohio local terms starting in January end December 31 of the Next Election year
      // (Fiscal Officers end March 31 of the year following their November odd-year election).
      let termEnd: string | null = null;
      if (nextElecIso !== null) {
        const nextYear = Number(nextElecIso.slice(0, 4));
        termEnd =
          section === 'township' && officeTitle === 'Fiscal Officer'
            ? `${String(nextYear + 1)}-03-31`
            : `${String(nextYear)}-12-31`;
      }
      const termStart = parseUsSlashDate(electedRaw);
      const party = /Non-?Partisan/iu.test(partyRaw) ? null : normalizeParty(partyRaw);

      const row = makeRow({
        directory,
        county: 'Butler',
        unitName,
        unitKind: section,
        officeTitle,
        bodyName,
        seat,
        role: parsed.role,
        party,
        holder: parsed.holder,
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
// GALLIA COUNTY — Townships & Villages HTML
// ============================================================================

/**
 * Parses Gallia County OH Trustees & Villages HTML (15 townships + 5 villages + sanitized
 * meeting schedules; drops village appointed Fiscal Officers while keeping township Fiscal Officers).
 */
export function parseGalliaHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const $ = load(html);
  const out: DirectoryRow[] = [];
  let section: 'none' | 'township' | 'village' = 'none';
  let currentUnit = '';
  let currentRole: 'none' | 'fiscal_officer' | 'trustee' | 'mayor' | 'council' = 'none';
  let pendingRows: DirectoryRow[] = [];
  let currentMeeting: string | null = null;

  const flushUnit = (): void => {
    if (pendingRows.length === 0) return;
    for (const r of pendingRows) {
      out.push(
        currentMeeting !== null &&
          (r.officeTitle === 'Trustee' ||
            r.officeTitle === 'Councilmember' ||
            r.officeTitle === 'Mayor')
          ? { ...r, meetingSchedule: currentMeeting }
          : r,
      );
    }
    pendingRows = [];
    currentMeeting = null;
  };

  // Extract lines from main article body
  const root = $('main, article, .entry-content, body').first();
  const rawHtml = (root.html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|h[1-6]|section|article|dt|dd|tr)>)/giu, '\n$1');
  const $clean = load(rawHtml);
  $clean('script, style, nav, footer, header').remove();
  const lines = $clean('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  for (const line of lines) {
    if (/^Townships$/iu.test(line)) {
      flushUnit();
      section = 'township';
      currentUnit = '';
      currentRole = 'none';
      continue;
    }
    if (/^Villages$/iu.test(line)) {
      flushUnit();
      section = 'village';
      currentUnit = '';
      currentRole = 'none';
      continue;
    }
    if (section === 'none') continue;
    if (/^Townships:|^Villages:/iu.test(line)) continue;

    if (section === 'township' && /^[A-Za-z][A-Za-z .'-]+?\s+Twp\.?$/iu.test(line)) {
      flushUnit();
      currentUnit = normalizeOhioUnitName('Gallia', line);
      currentRole = 'none';
      continue;
    }
    if (section === 'village' && /^[A-Za-z][A-Za-z .'-]+?\s+Village$/iu.test(line)) {
      flushUnit();
      currentUnit = normalizeOhioUnitName('Gallia', line);
      currentRole = 'none';
      continue;
    }
    if (currentUnit === '') continue;

    if (/^Fiscal\s+Officer$/iu.test(line)) {
      // Village Fiscal Officers in Ohio are appointed under R.C. 733.262; skip for villages.
      currentRole = section === 'township' ? 'fiscal_officer' : 'none';
      continue;
    }
    if (/^Trustees?$/iu.test(line)) {
      currentRole = 'trustee';
      continue;
    }
    if (/^Mayor$/iu.test(line)) {
      currentRole = 'mayor';
      continue;
    }
    if (/^(?:Village\s+)?Council$/iu.test(line)) {
      currentRole = 'council';
      continue;
    }

    const whenMatch = /^When:\s*(.+?)(?:Where:|$)/iu.exec(line);
    if (whenMatch?.[1]) {
      const cleanedSched = whenMatch[1].replace(/Time:\s*/iu, ' at ');
      const sanitized = sanitizeOhioMeetingSchedule(cleanedSched);
      if (sanitized !== null) currentMeeting = sanitized;
      continue;
    }

    if (currentRole === 'none') continue;

    // Name sits before the street address digits, "PO Box", or "Home:"/"Cell:"
    const namePart = words(
      line
        .replace(/(?:PO\s+Box|P\.?\s*O\.?\s*Box|Home:|Cell:|Work:|Fax:|\d+).*$/iu, '')
        .replace(/,\s*$/u, ''),
    );
    if (namePart === '' || /Vacant/iu.test(namePart)) continue;
    const parsed = parseOhioOfficerName(namePart);
    if (parsed.holder === null) continue;

    const officeTitle =
      currentRole === 'fiscal_officer'
        ? 'Fiscal Officer'
        : currentRole === 'trustee'
          ? 'Trustee'
          : currentRole === 'mayor'
            ? 'Mayor'
            : 'Councilmember';
    const bodyName =
      currentRole === 'trustee'
        ? 'Board of Trustees'
        : currentRole === 'council'
          ? 'Village Council'
          : null;

    const row = makeRow({
      directory,
      county: 'Gallia',
      unitName: currentUnit,
      unitKind: section,
      officeTitle,
      bodyName,
      role: parsed.role,
      holder: parsed.holder,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) pendingRows.push(row);
  }
  flushUnit();
  return finalizeOhioRows(out);
}

// ============================================================================
// MUSKINGUM COUNTY — Village Contacts HTML
// ============================================================================

/** Parses Muskingum County OH Village Contacts HTML (10 villages with explicit Term Expires years). */
export function parseMuskingumVillagesHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const lines = htmlToLines(html);
  const rows: DirectoryRow[] = [];
  let currentVillage = '';
  let role: 'none' | 'mayor' | 'clerk_treasurer' | 'council' | 'bpa' = 'none';

  for (const line of lines) {
    const villageMatch = /^Village\s+of\s+([A-Za-z][A-Za-z .'-]+?)(?:\s*\(.*)?$/iu.exec(line);
    if (villageMatch?.[1]) {
      currentVillage = normalizeOhioUnitName('Muskingum', villageMatch[1]);
      role = 'none';
      continue;
    }
    if (currentVillage === '') continue;

    if (/^Mayor:?$/iu.test(line)) {
      role = 'mayor';
      continue;
    }
    if (/^Clerk-?Treasurer:?$/iu.test(line)) {
      role = 'clerk_treasurer';
      continue;
    }
    if (/^Council:?/iu.test(line)) {
      role = 'council';
      continue;
    }
    if (/^Board\s+of\s+Public\s+Affairs:?$/iu.test(line)) {
      role = 'bpa';
      continue;
    }
    if (role === 'none') continue;
    if (!line.startsWith('-')) continue;

    const body = words(line.slice(1));
    if (/\bVacant\b/iu.test(body)) continue;

    const termMatch = /(?:[:–—-]\s*)?Term\s+Expires?\s+(20\d{2})\b/iu.exec(body);
    const termYear = termMatch?.[1] ?? null;
    if (termYear !== null && `${termYear}-12-31` < readOn) continue;
    const nameRaw = words(
      body.replace(/(?:[:–—-]\s*)?Term\s+Expires?\s+20\d{2}.*$/iu, '').replace(/[-–—:]+$/u, ''),
    );
    const parsed = parseOhioOfficerName(nameRaw);
    if (parsed.holder === null) continue;

    const officeTitle =
      role === 'mayor'
        ? 'Mayor'
        : role === 'clerk_treasurer'
          ? 'Clerk-Treasurer'
          : role === 'council'
            ? 'Councilmember'
            : 'Board Member';
    const bodyName =
      role === 'council' ? 'Village Council' : role === 'bpa' ? 'Board of Public Affairs' : null;

    const row = makeRow({
      directory,
      county: 'Muskingum',
      unitName: currentVillage,
      unitKind: 'village',
      officeTitle,
      bodyName,
      role: parsed.role,
      holder: parsed.holder,
      termEnd: termYear !== null ? `${termYear}-12-31` : null,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
  }
  return finalizeOhioRows(rows);
}

/** One-year reader floor: only drop rows whose term ended more than 365 days before `readOn`. */
function isTermEndBeyondReaderFloor(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return true;
  const iso = /^\d{4}-\d{2}-\d{2}$/u.test(termEnd)
    ? termEnd
    : /^\d{4}-\d{2}$/u.test(termEnd)
      ? `${termEnd}-28`
      : /^\d{4}$/u.test(termEnd)
        ? `${termEnd}-12-31`
        : null;
  if (iso === null) return true;
  return iso >= addDays(readOn, -365);
}

const OH_MONTHS: Readonly<Record<string, string>> = {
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

function parseMuskingumTermEnd(raw: string): string | null {
  const cleaned = words(raw);
  // "2028-Mar", "2027-Dec"
  const ym = /\b(20\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b/iu.exec(cleaned);
  if (ym?.[1] && ym[2]) {
    const mm = OH_MONTHS[ym[2].toLowerCase()];
    if (mm)
      return mm === '03' ? `${ym[1]}-03-31` : mm === '12' ? `${ym[1]}-12-31` : `${ym[1]}-${mm}`;
  }
  // "Feb-Dec 2029", "Jan-Dec 2029", "March 2028"
  const monthYear =
    /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s*[-–—]?\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(20\d{2})\b/iu.exec(
      cleaned,
    ) ??
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const mm = OH_MONTHS[monthYear[1].slice(0, 3).toLowerCase()];
    if (mm) {
      return mm === '03'
        ? `${monthYear[2]}-03-31`
        : mm === '12'
          ? `${monthYear[2]}-12-31`
          : `${monthYear[2]}-${mm}`;
    }
  }
  const bareYear = /\b(20\d{2})\b/u.exec(cleaned);
  if (bareYear?.[1]) return `${bareYear[1]}-12-31`;
  return null;
}

/**
 * Parses Muskingum County OH Township Contacts HTML (`https://www.muskingumcountyoh.gov/Contacts/Townships`)
 * covering all 25 townships (3 Trustees + 1 Fiscal Officer each = 100 seats).
 * Normalizes `"Falls (ZONED) Township"` to `"Falls"`, parses explicit Term Expires values
 * (`2029`, `2028-Mar`, `2027-Dec`, `Feb-Dec 2029`), and drops all home addresses, phones, and emails.
 */
export function parseMuskingumTownshipsHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-muskingum-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  const lines = htmlToLines(html);
  const rows: DirectoryRow[] = [];
  let currentTwp = '';
  let pending: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly bodyName: string | null;
    readonly holder: HolderName;
    readonly role: string | null;
  } | null = null;

  const flushPending = (termEnd: string | null): void => {
    if (pending === null || currentTwp === '') {
      pending = null;
      return;
    }
    const finalTermEnd =
      termEnd !== null && !isTermEndBeyondReaderFloor(termEnd, readOn) ? null : termEnd;
    if (termEnd !== null && !isTermEndBeyondReaderFloor(termEnd, readOn)) {
      pending = null;
      return;
    }
    const row = makeRow({
      directory,
      county: 'Muskingum',
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: pending.officeTitle,
      bodyName: pending.bodyName,
      role: pending.role,
      holder: pending.holder,
      termEnd: finalTermEnd,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
    pending = null;
  };

  for (const line of lines) {
    // Strip parenthetical zoning notes such as "Falls (ZONED) Township" -> "Falls Township"
    const normalizedHeading = words(line.replace(/\s*\([^)]*zoned[^)]*\)/giu, ' '));
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,30}?)\s+Township$/iu.exec(normalizedHeading);
    if (twpMatch?.[1] && !/^(?:County|Contact|Ohio)$/iu.test(twpMatch[1])) {
      flushPending(null);
      currentTwp = normalizeOhioUnitName('Muskingum', twpMatch[1]);
      continue;
    }
    if (currentTwp === '') continue;

    // Term Expires line belonging to the preceding officer card
    const termLine = /^Term\s+Expires?\s*[:–—-]?\s*(.+)$/iu.exec(line);
    if (termLine?.[1]) {
      flushPending(parseMuskingumTermEnd(termLine[1]));
      continue;
    }

    // Skip home addresses, phone numbers, email addresses, and zoning/road staff lines
    if (
      /@/u.test(line) ||
      /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/u.test(line) ||
      /^(?:Zoning|Road|Fire|Cemetery|Meeting|Phone|Fax|Email|Address|P\.?\s*O\.?\s*Box|\d+\s+[A-Za-z])/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Card header: "Name (Trustee)" or "Name (Fiscal Officer)" (with optional inline Term Expires)
    const parenCard =
      /^[-•*]?\s*([^(]+?)\s*\(\s*(Trustee|Fiscal\s+Officer|Fiscal\s+Ofc\.?)\s*\)(.*)$/iu.exec(line);
    if (parenCard?.[1] && parenCard[2]) {
      flushPending(null);
      if (/\bVacant\b/iu.test(parenCard[1])) continue;
      const parsed = parseOhioOfficerName(words(parenCard[1]));
      if (parsed.holder === null) continue;
      const isFo = /^Fiscal/iu.test(parenCard[2]);
      pending = {
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isFo ? null : 'Board of Trustees',
        holder: parsed.holder,
        role: parsed.role,
      };
      const inlineTerm = /Term\s+Expires?\s*[:–—-]?\s*(.+)$/iu.exec(parenCard[3] ?? '');
      if (inlineTerm?.[1]) {
        flushPending(parseMuskingumTermEnd(inlineTerm[1]));
      }
      continue;
    }
  }
  flushPending(null);
  return finalizeOhioRows(rows);
}

// ============================================================================
// NOBLE COUNTY — Township & Village Officials 2026 HTML
// ============================================================================

const NOBLE_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

/**
 * Splits a comma-separated Noble County village council list into individual candidate names,
 * recovering missing-comma pairs such as two consecutive "First Last First Last" names
 * (Summerfield) while skipping staff titles such as Village Administrator.
 */
function splitNobleCouncilNames(rawList: string): string[] {
  const cleaned = words(
    rawList
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/gu, ' ')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' '),
  );
  const out: string[] = [];
  for (const part of cleaned.split(/[,;]+/u)) {
    const token = words(part.replace(/\s*&\s*/gu, ', '));
    if (token === '' || /\b(?:Vacant|Administrator|Solicitor|Zoning)\b/iu.test(token)) continue;
    if (token.includes(',')) {
      for (const sub of token.split(',')) {
        const w = words(sub);
        if (w !== '') out.push(w);
      }
      continue;
    }
    const parts = token.split(/\s+/u);
    const [p0, p1, p2, p3] = parts;
    if (
      parts.length === 4 &&
      p0 !== undefined &&
      p1 !== undefined &&
      p2 !== undefined &&
      p3 !== undefined &&
      parts.every((p) => /^[A-Z][A-Za-z'.-]+$/u.test(p) && !NOBLE_SUFFIX_RE.test(p))
    ) {
      out.push(`${p0} ${p1}`, `${p2} ${p3}`);
      continue;
    }
    out.push(token);
  }
  return out;
}

/**
 * Parses Noble County OH Township and Village Officials 2026 HTML
 * (`https://noblecountyohio.gov/noble-county-township-trustees/`):
 * reads all 15 townships (trustees, fiscal officer, recurring meeting schedules) and continues
 * past `"Noble County Village Officials"` to read all 6 villages (Mayor, Clerk-Treasurer, Council).
 */
export function parseNobleHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const lines = htmlToLines(html);
  const out: DirectoryRow[] = [];
  let section: 'none' | 'township' | 'village' = 'none';
  let currentTwp = '';
  let currentVillage = '';
  let pending: DirectoryRow[] = [];
  let meeting: string | null = null;

  const flush = (): void => {
    for (const r of pending) {
      out.push(
        meeting !== null && r.officeTitle === 'Trustee' ? { ...r, meetingSchedule: meeting } : r,
      );
    }
    pending = [];
    meeting = null;
  };

  for (const line of lines) {
    if (/Noble\s+County\s+Township\s+Officials/iu.test(line)) {
      flush();
      section = 'township';
      currentTwp = '';
      currentVillage = '';
      continue;
    }
    if (/Noble\s+County\s+Village\s+Officials/iu.test(line)) {
      flush();
      section = 'village';
      currentTwp = '';
      currentVillage = '';
      continue;
    }
    if (section === 'none') continue;

    if (
      /^(?:Zoning\s+Officer|Road\s+|Cemetery|Village\s+Administrator|Administrator\s*:|Solicitor\s*:|Police\s+Chief\s*:|Marshal\s*:)/iu.test(
        line,
      )
    ) {
      continue;
    }

    if (section === 'township') {
      if (/^Meet\b/iu.test(line)) {
        // Strip "@ location" venue while preserving day & time
        const strippedVenue = line.replace(
          /@\s*.*?(?=\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))/iu,
          ' at ',
        );
        const sanitized = sanitizeOhioMeetingSchedule(strippedVenue);
        if (sanitized !== null) meeting = sanitized;
        continue;
      }

      const officerMatch = /^(Trustee|Fiscal\s+Ofc\.?|Fiscal\s+Officer)\s*:\s*(.+)$/iu.exec(line);
      if (officerMatch?.[1] && officerMatch[2] && currentTwp !== '') {
        const nameClean = words(
          officerMatch[2].replace(/(?:\(\d{3}\)\s*|\b\d{3}[-.\s])?\b\d{3}[-.\s]\d{4}.*$/u, ''),
        );
        const parsed = parseOhioOfficerName(nameClean);
        if (parsed.holder === null) continue;
        const isFo = /^Fiscal/iu.test(officerMatch[1]);
        const row = makeRow({
          directory,
          county: 'Noble',
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
          bodyName: isFo ? null : 'Board of Trustees',
          role: parsed.role,
          holder: parsed.holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) pending.push(row);
        continue;
      }

      if (/^[A-Z][A-Z .'-]{2,22}$/u.test(line) && !/^HOME$/u.test(line)) {
        flush();
        currentTwp = normalizeOhioUnitName('Noble', line);
      }
      continue;
    }

    // Village section after "Noble County Village Officials"
    const villageHeading = /^Village\s+of\s+([A-Za-z][A-Za-z .'-]+?)(?:\s*\(.*)?$/iu.exec(line);
    if (villageHeading?.[1]) {
      currentVillage = normalizeOhioUnitName('Noble', villageHeading[1]);
      continue;
    }

    const mayorMatch = /^Mayor\s*:\s*(.+)$/iu.exec(line);
    if (mayorMatch?.[1] && currentVillage !== '') {
      const nameClean = words(
        mayorMatch[1].replace(/(?:\(\d{3}\)\s*|\b\d{3}[-.\s])?\b\d{3}[-.\s]\d{4}.*$/u, ''),
      );
      const parsed = parseOhioOfficerName(nameClean);
      if (parsed.holder !== null) {
        const row = makeRow({
          directory,
          county: 'Noble',
          unitName: currentVillage,
          unitKind: 'village',
          officeTitle: 'Mayor',
          bodyName: null,
          role: parsed.role,
          holder: parsed.holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) out.push(row);
      }
      continue;
    }

    const clerkTreasMatch =
      /^(?:Clerk\s*[/&-]\s*Treasurer|Fiscal\s+Officer|Clerk|Treasurer)\s*:\s*(.+)$/iu.exec(line);
    if (clerkTreasMatch?.[1] && currentVillage !== '') {
      const nameClean = words(
        clerkTreasMatch[1].replace(/(?:\(\d{3}\)\s*|\b\d{3}[-.\s])?\b\d{3}[-.\s]\d{4}.*$/u, ''),
      );
      const parsed = parseOhioOfficerName(nameClean);
      if (parsed.holder !== null) {
        const row = makeRow({
          directory,
          county: 'Noble',
          unitName: currentVillage,
          unitKind: 'village',
          officeTitle: 'Clerk-Treasurer',
          bodyName: null,
          role: parsed.role,
          holder: parsed.holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) out.push(row);
      }
      continue;
    }

    const councilMatch = /^(?:Village\s+)?Council(?:\s+Members?)?\s*:\s*(.+)$/iu.exec(line);
    if (councilMatch?.[1] && currentVillage !== '') {
      for (const candidateName of splitNobleCouncilNames(councilMatch[1])) {
        const parsed = parseOhioOfficerName(candidateName);
        if (parsed.holder === null) continue;
        const row = makeRow({
          directory,
          county: 'Noble',
          unitName: currentVillage,
          unitKind: 'village',
          officeTitle: 'Councilmember',
          bodyName: 'Village Council',
          role: parsed.role,
          holder: parsed.holder,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) out.push(row);
      }
      continue;
    }

    if (
      /^[A-Z][A-Z .'-]{2,26}$/u.test(line) &&
      !/^(?:HOME|VILLAGE|OFFICIALS|MAYOR|COUNCIL|CLERK)$/u.test(line)
    ) {
      currentVillage = normalizeOhioUnitName('Noble', line);
    }
  }
  flush();
  return finalizeOhioRows(out);
}

// ============================================================================
// PAULDING COUNTY — Township Officials HTML
// ============================================================================

/** Parses Paulding County Engineer Townships HTML (12 townships + meeting schedules). */
export function parsePauldingHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const lines = htmlToLines(html);
  const out: DirectoryRow[] = [];
  let currentTwp = '';
  let role: 'none' | 'trustee' | 'fiscal_officer' | 'skip' = 'none';
  let pending: DirectoryRow[] = [];
  let meeting: string | null = null;

  const flush = (): void => {
    for (const r of pending) {
      out.push(
        meeting !== null && r.officeTitle === 'Trustee' ? { ...r, meetingSchedule: meeting } : r,
      );
    }
    pending = [];
    meeting = null;
  };

  for (const line of lines) {
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,28}?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1] && !/County/iu.test(twpMatch[1])) {
      flush();
      currentTwp = normalizeOhioUnitName('Paulding', twpMatch[1]);
      role = 'none';
      continue;
    }
    if (currentTwp === '') continue;

    if (/^Meetings?:/iu.test(line)) {
      const sanitized = sanitizeOhioMeetingSchedule(line);
      if (sanitized !== null) meeting = sanitized;
      continue;
    }
    if (/^Trustees?:?$/iu.test(line)) {
      role = 'trustee';
      continue;
    }
    if (/^Fiscal\s+Officer:?$/iu.test(line)) {
      role = 'fiscal_officer';
      continue;
    }
    if (/^(?:Zoning\s+Inspector|Road\s+|Cemetery|Fire\s+|Not\s+Zoned)/iu.test(line)) {
      role = 'skip';
      continue;
    }
    if (role === 'none' || role === 'skip') continue;

    if (/\d|@|\[email|Web:|Area:|Population:|PO\s+Box|Road\s+\d/iu.test(line)) continue;
    const parsed = parseOhioOfficerName(line);
    if (parsed.holder === null) continue;

    const row = makeRow({
      directory,
      county: 'Paulding',
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: role === 'fiscal_officer' ? 'Fiscal Officer' : 'Trustee',
      bodyName: role === 'fiscal_officer' ? null : 'Board of Trustees',
      role: parsed.role,
      holder: parsed.holder,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) pending.push(row);
  }
  flush();
  return finalizeOhioRows(out);
}

// ============================================================================
// WAYNE COUNTY — Townships HTML (16 tables)
// ============================================================================

/** Parses Wayne County OH Townships HTML (16 township tables + meeting schedules). */
export function parseWayneHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const $ = load(html);
  const out: DirectoryRow[] = [];

  $('table').each((_, tbl) => {
    const container = $(tbl).closest('.et_pb_promo_description');
    let twpName = '';
    let meeting: string | null = null;
    if (container.length > 0) {
      const heading = words(container.find('h2, h3, h4').first().text());
      const hm = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(heading);
      if (hm?.[1]) twpName = normalizeOhioUnitName('Wayne', hm[1]);
      container.find('p').each((__, p) => {
        if (meeting !== null) return;
        const txt = words($(p).text());
        if (/^MEETINGS?:/iu.test(txt)) meeting = sanitizeOhioMeetingSchedule(txt);
      });
    }
    if (twpName === '') {
      const prevNodes = $(tbl).prevAll('h2, h3, h4, p').toArray().slice(0, 4);
      for (const node of prevNodes) {
        const txt = words($(node).text());
        if (meeting === null && /^MEETINGS?:/iu.test(txt)) {
          meeting = sanitizeOhioMeetingSchedule(txt);
        }
        if (twpName === '') {
          const m = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(txt);
          if (m?.[1]) twpName = normalizeOhioUnitName('Wayne', m[1]);
        }
      }
    }
    if (twpName === '') return;

    $(tbl)
      .find('tr')
      .each((__, tr) => {
        const tds = $(tr).find('td, th');
        if (tds.length < 2) return;
        const nameRaw = words(tds.eq(0).text());
        const posRaw = words(tds.eq(1).text());
        if (/^NAME$/iu.test(nameRaw) || /^POSITION$/iu.test(posRaw)) return;
        if (!/^(?:Trustee|Fiscal\s+Officer)$/iu.test(posRaw)) return;

        const parsed = parseOhioOfficerName(nameRaw);
        if (parsed.holder === null) return;
        const isFo = /^Fiscal/iu.test(posRaw);
        const row = makeRow({
          directory,
          county: 'Wayne',
          unitName: twpName,
          unitKind: 'township',
          officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
          bodyName: isFo ? null : 'Board of Trustees',
          role: parsed.role,
          holder: parsed.holder,
          asOf,
          readOn,
          sourceUrl,
          meetingSchedule: isFo ? null : meeting,
        });
        if (row !== null) out.push(row);
      });
  });
  return finalizeOhioRows(out);
}

// ============================================================================
// WYANDOT COUNTY — Township Trustees PDF (with per-row Term Expires filtering)
// ============================================================================

/**
 * Parses Wyandot County OH Township Trustees PDF (13 townships).
 * Enforces per-row expiration filtering: rows whose printed `Term Expires` date is on or before
 * `readOn` (the 26 trustees expiring `12/31/2025`) are dropped, while active rows (`12/31/2027`
 * trustees and `3/31/2028` fiscal officers) are retained with sanitized meeting schedules.
 */
export function parseWyandotPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory: string,
  asOf: string | null,
): DirectoryRow[] {
  const out: DirectoryRow[] = [];
  let currentTwp = '';
  let currentRole: 'none' | 'fiscal_officer' | 'trustee' = 'none';
  let currentMeeting: string | null = null;

  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 700));
      if (full === '' || /^Office Held:/iu.test(full)) continue;

      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(full);
      if (twpMatch?.[1]) {
        currentTwp = normalizeOhioUnitName('Wyandot', twpMatch[1]);
        currentRole = 'none';
        currentMeeting = null;
        continue;
      }
      if (currentTwp === '') continue;

      const leftText = words(rangeX(line, 0, 195));
      if (/^Meet\b/iu.test(leftText)) {
        const sanitized = sanitizeOhioMeetingSchedule(leftText);
        if (sanitized !== null) currentMeeting = sanitized;
        continue;
      }

      const roleCell = words(rangeX(line, 10, 122));
      const nameCell = words(rangeX(line, 122, 198));
      const termCell = words(rangeX(line, 535, 650));

      if (/^Fiscal\s+Officer$/iu.test(roleCell)) {
        currentRole = 'fiscal_officer';
      } else if (/^(?:Township\s+)?Trustees?$/iu.test(roleCell)) {
        currentRole = 'trustee';
      }
      if (currentRole === 'none' || nameCell === '') continue;

      const termEndIso = parseUsSlashDate(termCell);
      // Drop expired terms (e.g., 2025-12-31) cleanly.
      if (termEndIso !== null && termEndIso < readOn) continue;

      const parsed = parseOhioOfficerName(nameCell);
      if (parsed.holder === null) continue;

      const isFo = currentRole === 'fiscal_officer';
      const row = makeRow({
        directory,
        county: 'Wyandot',
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isFo ? null : 'Board of Trustees',
        role: parsed.role,
        holder: parsed.holder,
        termEnd: termEndIso,
        asOf,
        readOn,
        sourceUrl,
        meetingSchedule: isFo ? null : currentMeeting,
      });
      if (row !== null) out.push(row);
    }
  }
  return finalizeOhioRows(out);
}
