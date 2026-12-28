// Bulk county township and municipal officer directory adapters for three Minnesota counties
// (Meeker, Faribault, and Beltrami). Each PDF is streamed transiently in memory so contact
// columns (home addresses, phone numbers, and email addresses) are never stored and are dropped
// at parse time.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  isTermActive,
  normalizeUnitName,
  parseTermDate,
  pdfPageLines,
  pdfRotatedPageLines,
  rangeX,
  rangeY,
  streamTransient,
} from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import { directoryRow, readFailure, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['mn-meeker-townships', 'mn-beltrami-townships'] as const;

export type MnBatch23Id = (typeof SOURCE_IDS)[number];

type MnSourceConfig = {
  readonly key: MnBatch23Id;
  readonly county: string;
  readonly url: string;
};

export const MN_BATCH23_CONFIGS: readonly MnSourceConfig[] = [
  {
    key: SOURCE_IDS[0],
    county: 'Meeker',
    url: 'https://www.meekercountymn.gov/DocumentCenter/View/9240/Township--City-Officers-Listing-Dec-10-2026',
  },
  {
    key: SOURCE_IDS[1],
    county: 'Beltrami',
    url: 'https://www.beltramicountymn.gov/media/e4vfs1jr/town-officers.pdf',
  },
];

function extractTermRange(raw: string): {
  readonly start: string | null;
  readonly end: string | null;
} {
  const m = words(raw).match(/\b(20\d{2})\s*[-–]\s*(20\d{2})\b/u);
  if (m !== null && m[1] !== undefined && m[2] !== undefined) {
    return { start: m[1], end: m[2] };
  }
  const single = parseTermDate(raw);
  return { start: null, end: single };
}

/** Strips trailing street address, phone, or term tokens from a Meeker County officer cell. */
function extractMeekerPerson(raw: string): {
  readonly name: string;
  readonly role: string | null;
  readonly term: string | null;
} {
  let text = words(raw);
  const termMatch = text.match(/^(20\d{2}\s*[-–]\s*20\d{2})\s+/u);
  const term = termMatch?.[1] ?? null;
  if (termMatch !== null) text = text.slice(termMatch[0].length).trim();

  // Strip leading `#` (appointed marker) or role prefixes (`Mayor:`, `Clerk:`, `Treasurer:`)
  let role: string | null = null;
  if (/\bCh\.?\b/u.test(text)) role = 'Chair';
  text = text.replace(/^#?\s*(?:Mayor|Clerk|Treasurer|Clerk\/Treasurer)\s*:\s*/iu, '');

  // Keep only the portion before the first comma (followed by street/address/Ch.), phone, or email
  const cutComma = text.split(',')[0] ?? text;
  const cutPhone = cutComma.replace(/\s*(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}.*$/u, '');
  const cutDigits = cutPhone.replace(/\s+\d.*$/u, '');
  const cutEmail = cutDigits.replace(/\s+\S+@\S+.*$/u, '');
  return { name: words(cutEmail), role, term };
}

const MEEKER_MONTHS: Readonly<Record<string, string>> = {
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

function extractMeekerEditionIso(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
): string | null {
  const sampleText = [
    sourceUrl.replace(/[-_]+/gu, ' '),
    ...pages.flatMap((p) => p.slice(0, 6).map((line) => words(line.map((it) => it.str).join(' ')))),
  ].join(' ');
  const named =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      sampleText,
    );
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const month = MEEKER_MONTHS[named[1].toLowerCase()];
    if (month !== undefined) {
      return `${named[3]}-${month}-${named[2].padStart(2, '0')}`;
    }
  }
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(sampleText);
  return iso?.[0] ?? null;
}

/**
 * Turns an upright Meeker page (the edition of 10 December 2026) into the rotated coordinates the
 * parser reads: rows run along `x`, columns along `y`. The unit column starts at 6 instead of 30.
 * Returns null when no page carries the upright column heads on one line.
 */
export function meekerUprightPages(
  pages: readonly (readonly PdfLine[])[],
): readonly (readonly PdfLine[])[] | null {
  const upright = pages.some((page) =>
    page.some(
      (line) =>
        line.some((it) => /^(?:TOWNSHIP|CITY)$/u.test(words(it.str))) &&
        line.some((it) => /^(?:SUPERVISORS|COUNCIL MEMBERS)$/u.test(words(it.str))),
    ),
  );
  if (!upright) return null;
  return pages.map((page) =>
    page.map((line) =>
      line.map((it) => ({ ...it, x: -it.y, y: it.x < 90 ? 30 + it.x / 2 : it.x })),
    ),
  );
}

/**
 * Parses the Meeker County Township & City Officers rotated landscape PDF (2 pages: page 1 lists
 * townships with Supervisors, Clerks, and Treasurers; page 2 lists cities with Council Members
 * and Mayors). Enforces the Minnesota 2027-01-04 city handover guard (no pre-2027-01-05 edition
 * emits city seats on or after 2027-01-04) and the 2027-03-09 township election turnover hold.
 */
export function parseMeekerLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[0];
  const editionIso = extractMeekerEditionIso(pages, sourceUrl);
  const cityHoldActive =
    readOn >= '2027-01-04' && (editionIso === null || editionIso <= '2027-01-04');
  const townTurnoverHoldActive =
    readOn >= '2027-03-09' && (editionIso === null || editionIso < '2027-03-09');
  const pushSafe = (row: DirectoryRow) => {
    if (!rowCarriesContact(row)) rows.push(row);
  };

  for (const [pageIdx, page] of pages.entries()) {
    const isCityPage =
      pageIdx === 1 || page.some((line) => line.some((it) => /\bCOUNCIL MEMBERS\b/iu.test(it.str)));
    const unitKind: DirectoryUnitKind = isCityPage ? 'city' : 'township';
    const headerRow = page.find((line) => line.some((it) => /^(?:TOWNSHIP|CITY)$/u.test(it.str)));
    if (headerRow === undefined) continue;

    if (!isCityPage) {
      // Each township block consists of 3 consecutive rows centered on the row carrying the
      // township name (`01 ACTON`, `02 CEDAR MILLS**`, etc. at `y in [20..88]`):
      // row i-1 (Supervisor 1 + Clerk + Treasurer), row i (Township name + Supervisor 2), row i+1 (Supervisor 3).
      const headerIdx = page.findIndex((line) => line.some((it) => /^TOWNSHIP$/u.test(it.str)));
      const dataLines = headerIdx >= 0 ? page.slice(headerIdx + 1) : page;
      const townIndices: { idx: number; name: string }[] = [];
      for (let i = 0; i < dataLines.length; i++) {
        const unitCell = rangeY(dataLines[i] ?? [], 30, 88);
        if (
          unitCell !== '' &&
          !/^(?:TOWNSHIP|MEEKER|Prepared|If you|Last Updated|\*|#|\d)/iu.test(unitCell) &&
          !/\b(?:March|November|Mail Ballot|Appointed|Population|Elected|Meeting)\b/iu.test(
            unitCell,
          )
        ) {
          const cleanedUnit = normalizeUnitName(unitCell.replace(/\*+|&/gu, ''));
          if (cleanedUnit !== '' && /^[A-Z][A-Za-z .'-]+$/u.test(cleanedUnit)) {
            townIndices.push({ idx: i, name: cleanedUnit });
          }
        }
      }

      for (let t = 0; t < townIndices.length; t++) {
        const cur = townIndices[t];
        if (cur === undefined) continue;
        const start = Math.max(0, cur.idx - 1);
        const nextAnchor = townIndices[t + 1];
        const end =
          nextAnchor !== undefined ? Math.max(cur.idx + 1, nextAnchor.idx - 1) : dataLines.length;
        const blockLines = dataLines.slice(start, end);

        for (const line of blockLines) {
          // Supervisor: term [150..195], name/address [205..400] (excludes email at y>=400)
          const supTermRaw = rangeY(line, 150, 195);
          const supCell = rangeY(line, 205, 400);
          if (supCell !== '' && !/^SUPERVISORS$/iu.test(supCell) && !/@/u.test(supCell)) {
            const parsed = extractMeekerPerson(supCell);
            const holder = cleanHolder(parsed.name);
            const term = extractTermRange(supTermRaw);
            const survivesMarch =
              !townTurnoverHoldActive || (term.end !== null && term.end > '2027');
            if (holder !== null && survivesMarch && isTermActive(term.end, readOn, true)) {
              pushSafe(
                directoryRow({
                  directory: dirKey,
                  unit: { state: 'MN', county: 'Meeker', kind: 'township', name: cur.name },
                  officeTitle: 'Supervisor',
                  bodyName: 'Town Board',
                  holder,
                  role: parsed.role,
                  termStart: term.start,
                  termEnd: term.end,
                  selection: 'elected',
                  sourceUrl,
                  quote: `${cur.name} Township | Supervisor | ${holder.full}${term.end ? ` | ${term.start ?? ''}-${term.end}` : ''}`,
                  readOn,
                  asOf: editionIso,
                }),
              );
            }
          }

          // Clerk: `[480..660]` (`2024-2026 Richard Thorp (320)...`)
          const clerkCell = rangeY(line, 480, 660);
          if (
            clerkCell !== '' &&
            !clerkCell.startsWith('#') &&
            /^(?:20\d{2}\s*[-–]\s*20\d{2})\s+/u.test(clerkCell)
          ) {
            const parsed = extractMeekerPerson(clerkCell);
            const holder = cleanHolder(parsed.name);
            const term = extractTermRange(parsed.term ?? '');
            const survivesMarch =
              !townTurnoverHoldActive || (term.end !== null && term.end > '2027');
            if (holder !== null && survivesMarch && isTermActive(term.end, readOn, true)) {
              pushSafe(
                directoryRow({
                  directory: dirKey,
                  unit: { state: 'MN', county: 'Meeker', kind: 'township', name: cur.name },
                  officeTitle: 'Clerk',
                  holder,
                  termStart: term.start,
                  termEnd: term.end,
                  selection: 'elected',
                  sourceUrl,
                  quote: `${cur.name} Township | Clerk | ${holder.full}${term.end ? ` | ${term.start ?? ''}-${term.end}` : ''}`,
                  readOn,
                  asOf: editionIso,
                }),
              );
            }
          }

          // Treasurer: `[660..840]` (`2025-2027 Felicia Skaggs (320)...`)
          const treasCell = rangeY(line, 660, 840);
          if (
            treasCell !== '' &&
            !treasCell.startsWith('#') &&
            /^(?:20\d{2}\s*[-–]\s*20\d{2})\s+/u.test(treasCell)
          ) {
            const parsed = extractMeekerPerson(treasCell);
            const holder = cleanHolder(parsed.name);
            const term = extractTermRange(parsed.term ?? '');
            const survivesMarch =
              !townTurnoverHoldActive || (term.end !== null && term.end > '2027');
            if (holder !== null && survivesMarch && isTermActive(term.end, readOn, true)) {
              pushSafe(
                directoryRow({
                  directory: dirKey,
                  unit: { state: 'MN', county: 'Meeker', kind: 'township', name: cur.name },
                  officeTitle: 'Treasurer',
                  holder,
                  termStart: term.start,
                  termEnd: term.end,
                  selection: 'elected',
                  sourceUrl,
                  quote: `${cur.name} Township | Treasurer | ${holder.full}${term.end ? ` | ${term.start ?? ''}-${term.end}` : ''}`,
                  readOn,
                  asOf: editionIso,
                }),
              );
            }
          }
        }
      }
      continue;
    }

    // City page: hold all city rows from pre-2027-01-05 editions once the 2027-01-04 handover begins.
    if (cityHoldActive) continue;

    // City page: Council term [150..205], Council Members [205..400], email [400..515], Mayor term
    // [650..700], Mayors [695..845]. A city begins on the line that names its mayor; its own name can
    // stand one line below (Darwin), so the mayor line looks ahead for it.
    const isMayorLine = (line: PdfLine) => /^#?\s*Mayor\s*:/iu.test(rangeY(line, 695, 845));
    let currentUnit = '';
    for (const [lineIdx, line] of page.entries()) {
      let unitCell = rangeY(line, 25, 88);
      if (unitCell === '' && isMayorLine(line)) {
        for (const below of page.slice(lineIdx + 1)) {
          if (isMayorLine(below)) break;
          unitCell = rangeY(below, 25, 88);
          if (unitCell !== '') break;
        }
      }
      if (
        unitCell !== '' &&
        !/^(?:TOWNSHIP|CITY|MEEKER|Prepared|If you|Last Updated|\*|#|\d)/iu.test(unitCell) &&
        !/\b(?:March|November|Mail Ballot|Appointed|Population|Elected|Meeting)\b/iu.test(
          unitCell,
        ) &&
        !/^\d{4}$/u.test(unitCell)
      ) {
        // "GROVE CITY" is the city's whole name: the added word is the one that is taken off.
        const cleanedUnit = normalizeUnitName(`${words(unitCell.replace(/\*+|&/gu, ''))} city`);
        if (cleanedUnit !== '' && /^[A-Z][A-Za-z .'-]+$/u.test(cleanedUnit)) {
          currentUnit = cleanedUnit;
        }
      }
      if (currentUnit === '') continue;

      const councilTermRaw = rangeY(line, 150, 205);
      const councilCell = rangeY(line, 205, 400);
      if (
        councilCell !== '' &&
        !/^(?:COUNCIL MEMBERS|TERM|CLERKS)$/iu.test(councilCell) &&
        !/@/u.test(councilCell)
      ) {
        const parsed = extractMeekerPerson(councilCell);
        const holder = cleanHolder(parsed.name);
        const term = extractTermRange(councilTermRaw);
        if (holder !== null && isTermActive(term.end, readOn, true)) {
          pushSafe(
            directoryRow({
              directory: dirKey,
              unit: { state: 'MN', county: 'Meeker', kind: unitKind, name: currentUnit },
              officeTitle: 'City Council Member',
              bodyName: 'City Council',
              holder,
              termStart: term.start,
              termEnd: term.end,
              selection: 'elected',
              sourceUrl,
              quote: `City of ${currentUnit} | City Council Member | ${holder.full}${term.end ? ` | ${term.start ?? ''}-${term.end}` : ''}`,
              readOn,
              asOf: editionIso,
            }),
          );
        }
      }

      const mayorTermRaw = rangeY(line, 650, 695);
      const mayorCell = rangeY(line, 695, 845);
      if (/^Mayor\s*:/iu.test(mayorCell)) {
        const parsed = extractMeekerPerson(mayorCell);
        const holder = cleanHolder(parsed.name);
        const term = extractTermRange(mayorTermRaw);
        if (holder !== null && isTermActive(term.end, readOn, true)) {
          pushSafe(
            directoryRow({
              directory: dirKey,
              unit: { state: 'MN', county: 'Meeker', kind: unitKind, name: currentUnit },
              officeTitle: 'Mayor',
              holder,
              termStart: term.start,
              termEnd: term.end,
              selection: 'elected',
              sourceUrl,
              quote: `City of ${currentUnit} | Mayor | ${holder.full}${term.end ? ` | ${term.start ?? ''}-${term.end}` : ''}`,
              readOn,
              asOf: editionIso,
            }),
          );
        }
      }
    }
  }
  return rows;
}

/**
 * Parses the Beltrami County Township & City Officers PDF (8 pages). Each unit begins with an
 * uppercase heading (`ALASKA TOWNSHIP`, `CITY OF WILTON`), followed by rows with Title (`x<160`),
 * First Name (`160<=x<208`), and Last Name (`208<=x<268`); all address/phone/email columns are
 * excluded at parse time.
 */
export function parseBeltramiLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[1];
  let currentUnit = '';
  let currentKind: DirectoryUnitKind = 'township';
  // Detect column x-boundaries dynamically from officer rows so layout shifts across editions still parse cleanly.
  const office =
    /^(?:Clerk|Treasurer|Clerk\/Treasurer|Supervisor|Mayor|Council Member|Deputy Clerk)$/iu;
  const shaped = pages.flat().filter((l) => l.length >= 4 && office.test(words(l[0]?.str ?? '')));
  const mid = (n: number, fallback: number): number => {
    if (shaped.length === 0) return fallback;
    const xs = shaped.map((l) => l[n]?.x ?? fallback).sort((a, b) => a - b);
    return (xs[xs.length >> 1] ?? fallback) - 4;
  };
  const cTitle = mid(0, 60);
  const cFirst = mid(1, 165);
  const cLast = mid(2, 208);
  const cStreet = mid(3, 268);

  for (const page of pages) {
    for (const line of page) {
      const heading = words(rangeX(line, 0, 350).replace(/_+$/u, ''));
      if (/^[A-Z][A-Z .'-]+\s+TOWNSHIP$/u.test(heading)) {
        currentUnit = normalizeUnitName(heading);
        currentKind = 'township';
        continue;
      }
      if (/^CITY\s+OF\s+[A-Z][A-Z .'-]+$/u.test(heading)) {
        currentUnit = normalizeUnitName(heading);
        currentKind = 'city';
        continue;
      }
      if (currentUnit === '') continue;

      const titleRaw = rangeX(line, cTitle, cFirst);
      if (titleRaw === '' || /deputy|updated/iu.test(titleRaw)) continue;

      const firstRaw = rangeX(line, cFirst, cLast);
      const lastRaw = rangeX(line, cLast, cStreet);
      const fullRaw = words(`${firstRaw} ${lastRaw}`);
      const holder = cleanHolder(fullRaw);
      if (holder === null) continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      if (/^Supervisor$/iu.test(titleRaw)) {
        officeTitle = 'Supervisor';
        bodyName = 'Town Board';
      } else if (/^Clerk$/iu.test(titleRaw)) {
        officeTitle = 'Clerk';
      } else if (/^Treasurer$/iu.test(titleRaw)) {
        officeTitle = 'Treasurer';
      } else if (/^Clerk\/Treasurer$/iu.test(titleRaw)) {
        officeTitle = 'Clerk-Treasurer';
      } else if (/^Mayor$/iu.test(titleRaw)) {
        officeTitle = 'Mayor';
      } else if (/^Council\s+Member$/iu.test(titleRaw)) {
        officeTitle = 'City Council Member';
        bodyName = 'City Council';
      }
      if (officeTitle === null) continue;

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'MN', county: 'Beltrami', kind: currentKind, name: currentUnit },
          officeTitle,
          bodyName,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: `${currentKind === 'city' ? `City of ${currentUnit}` : `${currentUnit} Township`} | ${officeTitle} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

/** Reads one Minnesota county bulk township/municipal PDF adapter through transient streaming. */
export async function readMnBatch23(
  ctx: RunContext,
  config: MnSourceConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, 'MN');
  if (file.kind !== 'ok') return readFailure(config.key, file);
  if (!isPdfBytes(file.bytes)) {
    return { kind: 'format', directory: config.key, url: file.finalUrl };
  }

  let rows: DirectoryRow[];
  if (config.key === SOURCE_IDS[0]) {
    const pages =
      meekerUprightPages(await pdfPageLines(file.bytes, 2)) ??
      (await pdfRotatedPageLines(file.bytes, 3));
    rows = parseMeekerLines(pages, file.finalUrl, ctx.today);
  } else {
    const pages = await pdfPageLines(file.bytes, 2);
    rows = parseBeltramiLines(pages, file.finalUrl, ctx.today);
  }

  return finalizeDirectoryRead(config.key, file.finalUrl, rows, 1);
}

/** All 3 Minnesota batch 23 readers ready for local stage registration. */
export const MN_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = MN_BATCH23_CONFIGS.map((cfg) => [cfg.key, (ctx: RunContext) => readMnBatch23(ctx, cfg)]);
