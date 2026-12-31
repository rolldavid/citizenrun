// Bulk county township and municipal officer directory adapters for four North Dakota counties
// (McLean, Ramsey, Dickey, and Mountrail). Each PDF is streamed transiently in memory so personal
// addresses, phone numbers, and email columns are never persisted and are discarded at parse time.
import { nameKey } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeUnitName,
  pdfPageLines,
  rangeX,
  streamTransient,
} from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import { directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'nd-mclean-townships',
  'nd-ramsey-townships',
  'nd-dickey-townships',
  'nd-mountrail-townships',
] as const;

export type NdBatch23Id = (typeof SOURCE_IDS)[number];

type NdSourceConfig = {
  readonly key: NdBatch23Id;
  readonly county: string;
  readonly url: string;
};

export const ND_BATCH23_CONFIGS: readonly NdSourceConfig[] = [
  {
    key: SOURCE_IDS[0],
    county: 'McLean',
    url: 'https://www.mcleancountynd.gov/image/cache/2026_Township_Officers_List-Accessible.pdf',
  },
  {
    key: SOURCE_IDS[1],
    county: 'Ramsey',
    url: 'https://www.ramseycountynd.gov/DocumentCenter/View/953/TOWNSHIP-OFFICERS-LIST-for-website',
  },
  {
    key: SOURCE_IDS[2],
    county: 'Dickey',
    url: 'https://dickeynd.com/ufile/f1/QuickLinks/New_Officials_2025.pdf',
  },
  {
    key: SOURCE_IDS[3],
    county: 'Mountrail',
    url: 'https://www.co.mountrail.nd.us/Documents/Uploads/2026-PDF-Township-Directory.pdf',
  },
];

/**
 * Retains township Assessor rows only when the named person serves a single township in the
 * county directory (excluding county-office contract rows and shared multi-township assessors).
 */
export function filterDedicatedTownshipAssessors(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const townsByAssessor = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.unit.kind !== 'township' || row.officeTitle !== 'Assessor' || row.holder === null) {
      continue;
    }
    const personKey = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    const towns = townsByAssessor.get(personKey) ?? new Set<string>();
    towns.add(row.unit.name.toLowerCase());
    townsByAssessor.set(personKey, towns);
  }
  return rows.filter((row) => {
    if (row.unit.kind !== 'township' || row.officeTitle !== 'Assessor' || row.holder === null) {
      return true;
    }
    if (/\bcounty\b/iu.test(row.holder.full)) return false;
    const personKey = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    return (townsByAssessor.get(personKey)?.size ?? 0) === 1;
  });
}

/**
 * Parses the McLean County accessible Township Officers PDF (bulleted outline: `Name Township`
 * headings at `x<80`, office labels at `90..125`, and officer lines `Name, Address...` at `x>=125`).
 */
export function parseMcLeanLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[0];
  let currentTown = '';
  let currentOffice: 'Chairman' | 'Supervisor' | 'Clerk' | 'Treasurer' | 'Assessor' | null = null;

  for (const page of pages) {
    for (const line of page) {
      const left = rangeX(line, 40, 88);
      if (/\bTownship$/iu.test(left)) {
        currentTown = normalizeUnitName(left);
        currentOffice = null;
        continue;
      }
      if (currentTown === '') continue;

      const officeCell = rangeX(line, 95, 130);
      if (officeCell !== '' && !/^•$/u.test(officeCell)) {
        if (/^Chairman$/iu.test(officeCell)) currentOffice = 'Chairman';
        else if (/^Supervisor$/iu.test(officeCell)) currentOffice = 'Supervisor';
        else if (/^Clerk$/iu.test(officeCell)) currentOffice = 'Clerk';
        else if (/^Treasurer$/iu.test(officeCell)) currentOffice = 'Treasurer';
        else if (/^Assessor$/iu.test(officeCell)) currentOffice = 'Assessor';
        else currentOffice = null;
        continue;
      }

      if (currentOffice === null) continue;
      const entry = rangeX(line, 135, 600);
      if (entry === '') continue;
      const namePart = words((entry.split(',')[0] ?? '').replace(/\s+\d.*$/u, ''));
      const holder = cleanHolder(namePart);
      if (holder === null) continue;

      const officeTitle = currentOffice === 'Chairman' ? 'Supervisor' : currentOffice;
      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'ND', county: 'McLean', kind: 'township', name: currentTown },
          officeTitle,
          bodyName: officeTitle === 'Supervisor' ? 'Board of Township Supervisors' : null,
          holder,
          role: currentOffice === 'Chairman' ? 'Chair' : null,
          selection: 'elected',
          sourceUrl,
          quote: `${currentTown} Township | ${currentOffice} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return filterDedicatedTownshipAssessors(rows);
}

/**
 * Parses the Ramsey County Township & City Officers PDF (5 pages: unit heading at `x<170` ending
 * in `TOWNSHIP` or `CITY`, office title in `x<110`, officer name in `110<=x<235`).
 */
export function parseRamseyLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[1];
  let currentUnit = '';
  let currentKind: DirectoryUnitKind = 'township';
  let dissolved = false;

  for (const page of pages) {
    for (const line of page) {
      const fullLine = rangeX(line, 30, 300);
      if (/DISSOLVED/iu.test(fullLine)) {
        dissolved = true;
        continue;
      }

      const heading = rangeX(line, 35, 210).replace(/:+$/u, '').trim();
      if (/^[A-Z][A-Z .'-]+\s+TOWNSHIP$/u.test(heading)) {
        currentUnit = normalizeUnitName(heading);
        currentKind = 'township';
        dissolved = false;
        continue;
      }
      if (/^[A-Z][A-Z .'-]+\s+CITY$/u.test(heading)) {
        currentUnit = normalizeUnitName(heading);
        currentKind = 'city';
        dissolved = false;
        continue;
      }
      if (currentUnit === '' || dissolved) continue;

      const titleRaw = rangeX(line, 35, 110);
      const nameRaw = rangeX(line, 110, 236);
      if (titleRaw === '' || nameRaw === '') continue;

      const holder = cleanHolder(nameRaw);
      if (holder === null) continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let role: string | null = null;
      if (/^Chairman$/iu.test(titleRaw)) {
        officeTitle = 'Supervisor';
        bodyName = 'Board of Township Supervisors';
        role = 'Chair';
      } else if (/^Supervisor$/iu.test(titleRaw)) {
        officeTitle = 'Supervisor';
        bodyName = 'Board of Township Supervisors';
      } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(titleRaw)) {
        officeTitle = 'Clerk-Treasurer';
      } else if (/^Clerk$/iu.test(titleRaw)) {
        officeTitle = 'Clerk';
      } else if (/^Treasurer$/iu.test(titleRaw)) {
        officeTitle = 'Treasurer';
      } else if (/^Assessor$/iu.test(titleRaw)) {
        officeTitle = 'Assessor';
      } else if (/^Mayor$/iu.test(titleRaw)) {
        officeTitle = 'Mayor';
      } else if (/^Alderman|Council/iu.test(titleRaw)) {
        officeTitle = 'City Council Member';
        bodyName = 'City Council';
      } else if (/^Auditor\s*\/\s*Treasurer$/iu.test(titleRaw)) {
        officeTitle = 'Auditor-Treasurer';
      } else if (/^Auditor$/iu.test(titleRaw)) {
        officeTitle = 'Auditor';
      }
      if (officeTitle === null) continue;

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'ND', county: 'Ramsey', kind: currentKind, name: currentUnit },
          officeTitle,
          bodyName,
          holder,
          role,
          selection: 'elected',
          sourceUrl,
          quote: `${currentKind === 'city' ? `City of ${currentUnit}` : `${currentUnit} Township`} | ${titleRaw} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return [...guardRamseyTownshipCapacity(filterDedicatedTownshipAssessors(rows)).rows];
}

export type RamseyCapacityAudit = {
  readonly rows: readonly DirectoryRow[];
  readonly heldOverflowTownships: readonly {
    readonly township: string;
    readonly supervisorCount: number;
    readonly maxSeats: number;
  }[];
  readonly combinedClerkTreasurerTownships: readonly string[];
};

/**
 * Enforces Ramsey County township capacity and combined-office guards:
 * - Holds the entire Supervisor board for any township exceeding 3 supervisors (e.g., Sullivan's
 *   Chairman + 3 Supervisors = 4 lines) rather than emitting an overflow or expanding seat count.
 * - Preserves single printed `Clerk-Treasurer` labels without auto-expanding them into 2 seats.
 */
export function guardRamseyTownshipCapacity(rows: readonly DirectoryRow[]): RamseyCapacityAudit {
  const supervisorCountByTown = new Map<string, number>();
  const combinedTowns = new Set<string>();
  for (const row of rows) {
    if (row.unit.kind !== 'township') continue;
    if (row.officeTitle === 'Supervisor') {
      const k = row.unit.name.toLowerCase();
      supervisorCountByTown.set(k, (supervisorCountByTown.get(k) ?? 0) + 1);
    } else if (row.officeTitle === 'Clerk-Treasurer') {
      combinedTowns.add(row.unit.name);
    }
  }

  const overflowTowns = new Set<string>();
  const heldOverflowTownships: {
    readonly township: string;
    readonly supervisorCount: number;
    readonly maxSeats: number;
  }[] = [];
  for (const [townLower, count] of supervisorCountByTown) {
    if (count > 3) {
      overflowTowns.add(townLower);
      const display =
        rows.find((r) => r.unit.kind === 'township' && r.unit.name.toLowerCase() === townLower)
          ?.unit.name ?? townLower;
      heldOverflowTownships.push({ township: display, supervisorCount: count, maxSeats: 3 });
    }
  }

  const kept = rows.filter(
    (row) =>
      !(
        row.unit.kind === 'township' &&
        row.officeTitle === 'Supervisor' &&
        overflowTowns.has(row.unit.name.toLowerCase())
      ),
  );

  return {
    rows: kept,
    heldOverflowTownships: heldOverflowTownships.sort((a, b) =>
      a.township.localeCompare(b.township),
    ),
    combinedClerkTreasurerTownships: [...combinedTowns].sort(),
  };
}

/** PDF clipping rectangle in page coordinate space (origin bottom-left). */
export type PdfClipRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type DickeyHeldConflict = {
  readonly township: string;
  readonly columnIndex: number;
  readonly officeTitle: string;
  readonly competingNames: readonly string[];
  readonly reason: 'multiple_labels_for_position';
};

export type DickeyGridAudit = {
  readonly rows: readonly DirectoryRow[];
  readonly heldConflicts: readonly DickeyHeldConflict[];
  readonly skippedAssessorCells: number;
  readonly stoppedAtCityBlock: boolean;
  readonly editionVintage: string | null;
};

const DICKEY_COLS: readonly {
  readonly columnIndex: number;
  readonly minX: number;
  readonly maxX: number;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly isAssessor?: boolean;
}[] = [
  { columnIndex: 0, minX: 78, maxX: 164, officeTitle: 'Clerk', bodyName: null, role: null },
  { columnIndex: 1, minX: 164, maxX: 246, officeTitle: 'Treasurer', bodyName: null, role: null },
  {
    columnIndex: 2,
    minX: 246,
    maxX: 332,
    officeTitle: 'Assessor',
    bodyName: null,
    role: null,
    isAssessor: true,
  },
  {
    columnIndex: 3,
    minX: 332,
    maxX: 422,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: 'Chair',
  },
  {
    columnIndex: 4,
    minX: 422,
    maxX: 512,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: null,
  },
  {
    columnIndex: 5,
    minX: 512,
    maxX: 620,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: null,
  },
];

const DICKEY_CONTACT_NOISE_RE =
  /\d|@|PH\s*#|\b(?:ST|AVE|RD|DR|ND|BOX|ELLENDALE|OAKES|MONANGO|LUDDEN|FORBES|FULLERTON|GUELPH|MERRICOURT|DICKEY\s+COUNTY)\b/iu;

const DICKEY_CITY_STOP_RE =
  /^(?:CITY|COUNTY)\s+OFFICIALS|\b(?:CITY\s+PARK|WEED\s+OFFICERS|ELLENDALE\s+CITY|OAKES\s+CITY|LUDDEN\s+CITY|FULLERTON\s+CITY|MONANGO\s+CITY|FORBES\s+CITY|MAYOR)\b/iu;

function inferDickeyEditionVintage(
  sourceUrl: string,
  pages: readonly (readonly PdfLine[])[],
): string | null {
  const fromUrl = /(?:^|[^0-9])(20\d{2})(?:[^0-9]|$)/u.exec(sourceUrl)?.[1];
  if (fromUrl) return fromUrl;
  for (const page of pages) {
    for (const line of page.slice(0, 6)) {
      const text = rangeX(line, 0, 650);
      const fromText = /(?:Officials\s+|[^0-9])(20\d{2})(?:\s+Township|\.docx|[^0-9]|$)/iu.exec(
        text,
      );
      if (fromText?.[1]) return fromText[1];
    }
  }
  return null;
}

function firstEligibleDickeyCellName(colLines: readonly string[]): string | null {
  for (let i = 0; i < colLines.length; i += 1) {
    const cur = colLines[i] ?? '';
    if (cur === '' || DICKEY_CONTACT_NOISE_RE.test(cur)) continue;
    if (cleanHolder(cur) !== null) return cur;
    // Allow wrapped two-line name inside the same cell (`BRYAN` / `BRANDENBURGER`)
    const next = colLines[i + 1] ?? '';
    if (
      /^[A-Z][A-Za-z'-]+$/u.test(cur) &&
      /^[A-Z][A-Za-z'-]+$/u.test(next) &&
      !DICKEY_CONTACT_NOISE_RE.test(next) &&
      cleanHolder(`${cur} ${next}`) !== null
    ) {
      return `${cur} ${next}`;
    }
  }
  return null;
}

function dedupeClipRects(rects: readonly PdfClipRect[]): PdfClipRect[] {
  const seen = new Set<string>();
  const out: PdfClipRect[] = [];
  for (const r of rects) {
    const key = [
      Math.round(r.x * 10),
      Math.round(r.y * 10),
      Math.round(r.width * 10),
      Math.round(r.height * 10),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/**
 * Extracts PDF rectangle operators (`re`) per page from raw PDF bytes so Dickey County grid
 * parsers can split cells by exact clipping rectangles instead of fragile line heuristics.
 */
export async function extractPdfClipRects(
  bytes: Uint8Array,
): Promise<readonly (readonly PdfClipRect[])[]> {
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    const pages: PdfClipRect[][] = [];
    // PDF.js OPS.rectangle = 19, OPS.constructPath = 91
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const opList = await page.getOperatorList();
      const rects: PdfClipRect[] = [];
      for (let i = 0; i < opList.fnArray.length; i += 1) {
        const fn = opList.fnArray[i];
        const args: unknown = opList.argsArray[i];
        if (fn === 19 && Array.isArray(args) && args.length >= 4) {
          const [x, y, width, height] = args as number[];
          if (
            typeof x === 'number' &&
            typeof y === 'number' &&
            typeof width === 'number' &&
            typeof height === 'number'
          ) {
            rects.push({ x, y, width, height });
          }
        } else if (
          fn === 91 &&
          Array.isArray(args) &&
          Array.isArray(args[0]) &&
          Array.isArray(args[1])
        ) {
          const ops = args[0] as number[];
          const coords = args[1] as number[];
          let idx = 0;
          for (const subOp of ops) {
            if (subOp === 19 && idx + 3 < coords.length) {
              const x = coords[idx] ?? 0;
              const y = coords[idx + 1] ?? 0;
              const width = coords[idx + 2] ?? 0;
              const height = coords[idx + 3] ?? 0;
              rects.push({ x, y, width, height });
              idx += 4;
            } else if (subOp === 13 || subOp === 14) {
              idx += 2;
            } else if (subOp === 15) {
              idx += 6;
            } else if (subOp === 16 || subOp === 17) {
              idx += 4;
            }
          }
        }
      }
      pages.push(dedupeClipRects(rects));
    }
    return pages;
  } catch {
    return [];
  }
}

/**
 * Parses Dickey County Township Officials PDF using exact PDF clipping-rectangle row boundaries:
 * - Groups left-hand label rectangles (`x` around 14.28, `width` 55..70, `height` 10..99)
 *   sorted top-to-bottom per page.
 * - Joins ALL township words inside each left box top-to-bottom (`Grand Valley`, `Spring Valley`,
 *   `James River Valley`, `Elm`, `Albertha`, `Valley`, `Ellendale`).
 * - Recognizes the entire `Ellendale City` (or any `* City`) block before emitting any city cells
 *   and stops the township channel there.
 * - Skips Column 2 (Assessor) by default so ND assessor method checks remain separate.
 * - Reads only the first eligible public name per cell (allowing a wrapped name in the same cell).
 * - Holds repeated-township conflicting positions (e.g., Ada, Ellendale, Elden, Bear Creek,
 *   Hamburg) instead of emitting competing labels for the same `(township, column)`.
 * - Preserves historical edition vintage (e.g., `2025`) in `asOf` so 2025 grids are never
 *   promoted as current without later-service confirmation.
 */
export function parseDickeyGrid(
  pages: readonly (readonly PdfLine[])[],
  rectsByPage: readonly (readonly PdfClipRect[])[],
  sourceUrl: string,
  readOn: string,
  opts: { readonly includeAssessor?: boolean } = {},
): DickeyGridAudit {
  const dirKey = SOURCE_IDS[2];
  const editionVintage = inferDickeyEditionVintage(sourceUrl, pages);
  let stoppedAtCityBlock = false;
  let skippedAssessorCells = 0;

  type CellObs = {
    readonly township: string;
    readonly columnIndex: number;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly role: string | null;
    readonly name: string;
  };
  const cellObservations: CellObs[] = [];

  for (let p = 0; p < pages.length && !stoppedAtCityBlock; p += 1) {
    const page = pages[p] ?? [];
    const pageRects = dedupeClipRects(rectsByPage[p] ?? []);
    const leftBoxes = pageRects
      .filter(
        (r) =>
          r.x >= 8 &&
          r.x <= 25 &&
          r.width >= 55 &&
          r.width <= 70 &&
          r.height >= 10 &&
          r.height <= 99,
      )
      .sort((a, b) => b.y + b.height - (a.y + a.height));

    for (const box of leftBoxes) {
      const yMin = box.y - 1.5;
      const yMax = box.y + box.height + 1.5;
      const boxLines = page
        .filter((ln) => {
          const ly = ln[0]?.y;
          return ly !== undefined && ly >= yMin && ly <= yMax;
        })
        .sort((a, b) => (b[0]?.y ?? 0) - (a[0]?.y ?? 0));

      const leftWords = boxLines
        .map((ln) => rangeX(ln, box.x - 4, box.x + box.width + 4))
        .filter((s) => s !== '');
      const rawTown = words(leftWords.join(' '));
      if (rawTown === '' || /^TOWNSHIP$/iu.test(rawTown)) continue;

      const fullBoxText = boxLines.map((ln) => rangeX(ln, 0, 650)).join(' ');
      if (
        /\bCITY$/iu.test(rawTown) ||
        DICKEY_CITY_STOP_RE.test(rawTown) ||
        DICKEY_CITY_STOP_RE.test(fullBoxText)
      ) {
        stoppedAtCityBlock = true;
        break;
      }

      const town = normalizeUnitName(rawTown);
      if (town === '' || town.length < 3) continue;

      for (const col of DICKEY_COLS) {
        const colLines = boxLines
          .map((ln) => rangeX(ln, col.minX, col.maxX))
          .filter((s) => s !== '');
        if (colLines.length === 0) continue;
        if (col.isAssessor && !opts.includeAssessor) {
          skippedAssessorCells += 1;
          continue;
        }
        const cand = firstEligibleDickeyCellName(colLines);
        if (cand === null) continue;
        cellObservations.push({
          township: town,
          columnIndex: col.columnIndex,
          officeTitle: col.officeTitle,
          bodyName: col.bodyName,
          role: col.role,
          name: cand,
        });
      }
    }
  }

  // Group by (township, columnIndex) to detect repeated-township conflicts (e.g., 16 cells across 8 slots in 5 towns).
  const bySlot = new Map<string, CellObs[]>();
  for (const obs of cellObservations) {
    const key = `${obs.township.toLowerCase()}|${String(obs.columnIndex)}`;
    const list = bySlot.get(key) ?? [];
    list.push(obs);
    bySlot.set(key, list);
  }

  const rows: DirectoryRow[] = [];
  const heldConflicts: DickeyHeldConflict[] = [];

  for (const list of bySlot.values()) {
    const uniqueByPerson = new Map<string, CellObs>();
    for (const obs of list) {
      const holder = cleanHolder(obs.name);
      if (holder === null) continue;
      const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (!uniqueByPerson.has(pk)) uniqueByPerson.set(pk, obs);
    }
    if (uniqueByPerson.size === 0) continue;
    if (uniqueByPerson.size > 1) {
      const first = list[0];
      if (first) {
        heldConflicts.push({
          township: first.township,
          columnIndex: first.columnIndex,
          officeTitle: first.officeTitle,
          competingNames: [...uniqueByPerson.values()].map(
            (o) => cleanHolder(o.name)?.full ?? o.name,
          ),
          reason: 'multiple_labels_for_position',
        });
      }
      continue;
    }
    const only = [...uniqueByPerson.values()][0];
    if (!only) continue;
    const holder = cleanHolder(only.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: dirKey,
        unit: { state: 'ND', county: 'Dickey', kind: 'township', name: only.township },
        officeTitle: only.officeTitle,
        bodyName: only.bodyName,
        holder,
        role: only.role,
        selection: 'elected',
        sourceUrl,
        quote: `${only.township} Township | ${only.role === 'Chair' ? 'Chair/Supervisor' : only.officeTitle} | ${holder.full}`,
        readOn,
        asOf: editionVintage,
      }),
    );
  }

  return {
    rows: filterDedicatedTownshipAssessors(rows),
    heldConflicts,
    skippedAssessorCells,
    stoppedAtCityBlock,
    editionVintage,
  };
}

/**
 * Parses the Dickey County Township, City and County Officials PDF from text lines alone
 * (fallback when PDF clipping rectangles are unavailable). Joins adjacent multi-line township
 * labels (`GRAND` / `VALLEY`, `SPRING` / `VALLEY`, `JAMES RIVER` / `VALLEY`), stops cleanly
 * before `ELLENDALE CITY` / city / county sections, skips Assessor column 2, and holds
 * conflicting repeated-township positions.
 */
export function parseDickeyLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const dirKey = SOURCE_IDS[2];
  const editionVintage = inferDickeyEditionVintage(sourceUrl, pages);
  type Block = { town: string; lines: PdfLine[]; lastLabelY: number };
  const allBlocks: Block[] = [];
  let stoppedAtCity = false;

  for (const page of pages) {
    if (stoppedAtCity) break;
    const blocks: Block[] = [];
    let pendingPreLines: PdfLine[] = [];

    for (const line of page) {
      const fullText = rangeX(line, 0, 650);
      if (/LIST OF TOWNSHIP|^\s*TOWNSHIP\s+CLERK|Officials\s+2025\.docx/iu.test(fullText)) {
        continue;
      }
      if (DICKEY_CITY_STOP_RE.test(fullText)) {
        stoppedAtCity = true;
        break;
      }
      const townCell = rangeX(line, 10, 78);
      if (/^CITY$/iu.test(townCell)) {
        // If immediately following a township word like `ELLENDALE`, remove that partial city block too.
        const prev = blocks.at(-1);
        if (prev && Math.abs(prev.lastLabelY - (line[0]?.y ?? 0)) <= 16) {
          blocks.pop();
        }
        stoppedAtCity = true;
        break;
      }
      const lineY = line[0]?.y ?? 0;
      if (townCell !== '' && /^[A-Z][A-Z .'-]+$/u.test(townCell) && townCell.length >= 3) {
        if (/\bCITY$/iu.test(townCell)) {
          stoppedAtCity = true;
          break;
        }
        const prev = blocks.at(-1);
        // Merge wrapped two-line township labels (e.g. `GRAND` + `VALLEY`, `SPRING` + `VALLEY`, `JAMES RIVER` + `VALLEY`)
        // when the second line sits immediately below the first (`dy <= 14pt`) and the previous block has <= 2 lines.
        if (
          prev !== undefined &&
          Math.abs(prev.lastLabelY - lineY) <= 14 &&
          prev.lines.length <= 2 &&
          !/^(?:VALLEY|ELM)$/iu.test(prev.town) &&
          /^(?:VALLEY|CREEK|EMMA|METER)$/iu.test(townCell)
        ) {
          prev.town = normalizeUnitName(`${prev.town} ${townCell}`);
          prev.lines.push(line);
          prev.lastLabelY = lineY;
        } else {
          const town = normalizeUnitName(townCell);
          blocks.push({ town, lines: [...pendingPreLines, line], lastLabelY: lineY });
          pendingPreLines = [];
        }
      } else if (blocks.length === 0) {
        pendingPreLines.push(line);
      } else {
        blocks.at(-1)?.lines.push(line);
      }
    }
    allBlocks.push(...blocks);
  }

  // Group extracted non-assessor cells by (township, columnIndex) to hold repeated-row conflicts.
  type CellObs = {
    readonly township: string;
    readonly columnIndex: number;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly role: string | null;
    readonly name: string;
  };
  const bySlot = new Map<string, CellObs[]>();

  for (const block of allBlocks) {
    for (const col of DICKEY_COLS) {
      if (col.isAssessor) continue;
      const colLines = block.lines
        .map((l) => rangeX(l, col.minX, col.maxX))
        .filter((s) => s !== '');
      const cand = firstEligibleDickeyCellName(colLines);
      if (cand === null) continue;
      const key = `${block.town.toLowerCase()}|${String(col.columnIndex)}`;
      const list = bySlot.get(key) ?? [];
      list.push({
        township: block.town,
        columnIndex: col.columnIndex,
        officeTitle: col.officeTitle,
        bodyName: col.bodyName,
        role: col.role,
        name: cand,
      });
      bySlot.set(key, list);
    }
  }

  const rows: DirectoryRow[] = [];
  for (const list of bySlot.values()) {
    const uniqueByPerson = new Map<string, CellObs>();
    for (const obs of list) {
      const holder = cleanHolder(obs.name);
      if (holder === null) continue;
      const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (!uniqueByPerson.has(pk)) uniqueByPerson.set(pk, obs);
    }
    if (uniqueByPerson.size !== 1) continue;
    const only = [...uniqueByPerson.values()][0];
    if (!only) continue;
    const holder = cleanHolder(only.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: dirKey,
        unit: { state: 'ND', county: 'Dickey', kind: 'township', name: only.township },
        officeTitle: only.officeTitle,
        bodyName: only.bodyName,
        holder,
        role: only.role,
        selection: 'elected',
        sourceUrl,
        quote: `${only.township} Township | ${only.role === 'Chair' ? 'Chair/Supervisor' : only.officeTitle} | ${holder.full}`,
        readOn,
        asOf: editionVintage,
      }),
    );
  }
  return filterDedicatedTownshipAssessors(rows);
}

/**
 * Parses the Mountrail County 2026 Township Directory PDF (10 pages, columns:
 * Township `[20..120]`, Board of Supervisors `[120..345]` with `*` marking Chair,
 * Clerks `[345..485]`, Treasurers `[485..620]`, Assessors `[620..760]`).
 */
export function parseMountrailLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[3];

  for (const page of pages) {
    // Split each page into township blocks: each block begins with a Chair line starting with `*`
    // in the Supervisors column (`x in [120..345]`).
    const blocks: PdfLine[][] = [];
    for (const line of page) {
      const full = rangeX(line, 0, 800);
      if (
        /TOWNSHIP DIRECTORY|MOUNTRAIL COUNTY, NORTH DAKOTA|\(UPDATED|BOARD OF SUPERVISORS/iu.test(
          full,
        )
      ) {
        continue;
      }
      const supCell = rangeX(line, 120, 345);
      if (supCell.startsWith('*')) {
        blocks.push([line]);
      } else if (blocks.length > 0) {
        blocks.at(-1)?.push(line);
      }
    }

    for (const block of blocks) {
      // Find the township name in column [20..120] (ignoring township-range codes like `155-92`)
      let town = '';
      for (const line of block) {
        const cell = rangeX(line, 20, 120);
        if (cell !== '' && !/^\d{3}-\d{2}$/u.test(cell) && /^[A-Z][A-Z .'-]+$/u.test(cell)) {
          town = normalizeUnitName(cell);
          break;
        }
      }
      if (town === '') continue;

      // Supervisors column (`[120..345]`): officer lines have `Name, phone` (no leading street digits)
      for (const line of block) {
        const sup = rangeX(line, 120, 345);
        if (sup !== '' && !/^\d|^PO\s+BOX/iu.test(sup)) {
          const isChair = sup.startsWith('*');
          const namePart = words((sup.split(',')[0] ?? '').replace(/^\*+\s*/u, ''));
          const holder = cleanHolder(namePart);
          if (holder !== null) {
            rows.push(
              directoryRow({
                directory: dirKey,
                unit: { state: 'ND', county: 'Mountrail', kind: 'township', name: town },
                officeTitle: 'Supervisor',
                bodyName: 'Board of Township Supervisors',
                holder,
                role: isChair ? 'Chair' : null,
                selection: 'elected',
                sourceUrl,
                quote: `${town} Township | ${isChair ? 'Chairman' : 'Supervisor'} | ${holder.full}`,
                readOn,
              }),
            );
          }
        }
      }

      // Clerk (`[345..485]`), Treasurer (`[485..620]`), Assessor (`[620..760]`)
      const colDefs: readonly {
        readonly minX: number;
        readonly maxX: number;
        readonly title: string;
      }[] = [
        { minX: 345, maxX: 485, title: 'Clerk' },
        { minX: 485, maxX: 620, title: 'Treasurer' },
        { minX: 620, maxX: 780, title: 'Assessor' },
      ];
      for (const col of colDefs) {
        for (const line of block) {
          const raw = rangeX(line, col.minX, col.maxX);
          if (raw === '' || /\d|MOUNTRAIL|MOINTRAIL|COUNTY|PO\s+BOX|ND\s+\d{5}/iu.test(raw))
            continue;
          const holder = cleanHolder(raw);
          if (holder === null) continue;
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: { state: 'ND', county: 'Mountrail', kind: 'township', name: town },
              officeTitle: col.title,
              holder,
              selection: 'elected',
              sourceUrl,
              quote: `${town} Township | ${col.title} | ${holder.full}`,
              readOn,
            }),
          );
          break;
        }
      }
    }
  }
  return filterDedicatedTownshipAssessors(rows);
}

/** Reads one North Dakota county bulk township PDF adapter via transient streaming. */
export async function readNdBatch23(
  ctx: RunContext,
  config: NdSourceConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, 'ND');
  if (file.kind !== 'ok') return readFailure(config.key, file);
  if (!isPdfBytes(file.bytes)) {
    return { kind: 'format', directory: config.key, url: file.finalUrl };
  }

  const pages = await pdfPageLines(file.bytes, 2);
  let rows: DirectoryRow[];
  if (config.key === SOURCE_IDS[0]) {
    rows = parseMcLeanLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[1]) {
    rows = parseRamseyLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[2]) {
    const rects = await extractPdfClipRects(file.bytes);
    const hasLeftBoxes = rects.some((pageRects) =>
      pageRects.some((r) => r.x >= 8 && r.x <= 25 && r.width >= 55 && r.width <= 70),
    );
    rows = hasLeftBoxes
      ? [...parseDickeyGrid(pages, rects, file.finalUrl, ctx.today).rows]
      : parseDickeyLines(pages, file.finalUrl, ctx.today);
  } else {
    rows = parseMountrailLines(pages, file.finalUrl, ctx.today);
  }

  return finalizeDirectoryRead(config.key, file.finalUrl, rows, 1);
}

/** All 4 North Dakota batch 23 readers ready for local stage registration. */
export const ND_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = ND_BATCH23_CONFIGS.map((cfg) => [cfg.key, (ctx: RunContext) => readNdBatch23(ctx, cfg)]);
