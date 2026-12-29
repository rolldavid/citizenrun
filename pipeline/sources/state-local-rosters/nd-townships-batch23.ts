// Bulk county township and municipal officer directory adapters for four North Dakota counties
// (McLean, Ramsey, Dickey, and Mountrail). Each PDF is streamed transiently in memory so personal
// addresses, phone numbers, and email columns are never persisted and are discarded at parse time.
import { nameKey } from '@citizenrun/shared';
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
  return filterDedicatedTownshipAssessors(rows);
}

const DICKEY_COLS: readonly {
  readonly minX: number;
  readonly maxX: number;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
}[] = [
  { minX: 78, maxX: 164, officeTitle: 'Clerk', bodyName: null, role: null },
  { minX: 164, maxX: 246, officeTitle: 'Treasurer', bodyName: null, role: null },
  { minX: 246, maxX: 332, officeTitle: 'Assessor', bodyName: null, role: null },
  {
    minX: 332,
    maxX: 422,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: 'Chair',
  },
  {
    minX: 422,
    maxX: 512,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: null,
  },
  {
    minX: 512,
    maxX: 620,
    officeTitle: 'Supervisor',
    bodyName: 'Board of Township Supervisors',
    role: null,
  },
];

/**
 * Parses the Dickey County Township, City and County Officials PDF (2-page multi-column grid:
 * Township `[10..78]`, Clerk `[78..164]`, Treasurer `[164..246]`, Assessor `[246..332]`,
 * Chair/Supervisor `[332..422]`, Supervisor `[422..512]`, Supervisor `[512..620]`).
 */
export function parseDickeyLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[2];

  for (const page of pages) {
    // Group rows into township blocks delimited by non-empty Township column entries (`x < 78`).
    // Note: the first township (`LOVELL`) sometimes places its officers one line above its label.
    const blocks: { town: string; lines: PdfLine[] }[] = [];
    let pendingPreLines: PdfLine[] = [];

    for (const line of page) {
      const fullText = rangeX(line, 0, 650);
      if (/LIST OF TOWNSHIP|^\s*TOWNSHIP\s+CLERK|Officials\s+2025\.docx/iu.test(fullText)) {
        continue;
      }
      if (
        /^(?:CITY|COUNTY)\s+OFFICIALS|\b(?:CITY\s+PARK|WEED\s+OFFICERS|LUDDEN\s+CITY|MAYOR)\b/iu.test(
          fullText,
        )
      ) {
        break;
      }
      const townCell = rangeX(line, 10, 78);
      if (/^CITY$/iu.test(townCell)) break;
      if (townCell !== '' && /^[A-Z][A-Z .'-]+$/u.test(townCell) && townCell.length >= 3) {
        const town = normalizeUnitName(townCell);
        const existing = blocks.at(-1);
        if (existing !== undefined && existing.town === town) {
          existing.lines.push(line);
        } else {
          blocks.push({ town, lines: [...pendingPreLines, line] });
          pendingPreLines = [];
        }
      } else if (blocks.length === 0) {
        pendingPreLines.push(line);
      } else {
        blocks.at(-1)?.lines.push(line);
      }
    }

    for (const block of blocks) {
      for (const col of DICKEY_COLS) {
        // Collect non-contact text tokens in this column within the block.
        const colLines = block.lines
          .map((l) => rangeX(l, col.minX, col.maxX))
          .filter((s) => s !== '');
        const nameCandidates: string[] = [];
        for (let i = 0; i < colLines.length; i++) {
          const cur = colLines[i] ?? '';
          if (
            /\d|@|PH\s*#|\b(?:ST|AVE|RD|DR|ND|BOX|ELLENDALE|OAKES|MONANGO|LUDDEN|FORBES|FULLERTON|GUELPH|MERRICOURT|DICKEY\s+COUNTY)\b/iu.test(
              cur,
            )
          ) {
            continue;
          }
          if (cleanHolder(cur) !== null) {
            nameCandidates.push(cur);
            continue;
          }
          // Handle wrapped two-line names (`BRYAN` / `BRANDENBURGER`)
          const next = colLines[i + 1] ?? '';
          if (
            /^[A-Z][A-Za-z'-]+$/u.test(cur) &&
            /^[A-Z][A-Za-z'-]+$/u.test(next) &&
            cleanHolder(`${cur} ${next}`) !== null
          ) {
            nameCandidates.push(`${cur} ${next}`);
            i += 1;
          }
        }
        for (const cand of nameCandidates) {
          const holder = cleanHolder(cand);
          if (holder === null) continue;
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: { state: 'ND', county: 'Dickey', kind: 'township', name: block.town },
              officeTitle: col.officeTitle,
              bodyName: col.bodyName,
              holder,
              role: col.role,
              selection: 'elected',
              sourceUrl,
              quote: `${block.town} Township | ${col.role === 'Chair' ? 'Chair/Supervisor' : col.officeTitle} | ${holder.full}`,
              readOn,
            }),
          );
        }
      }
    }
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
    rows = parseDickeyLines(pages, file.finalUrl, ctx.today);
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
