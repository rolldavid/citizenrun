// Bulk county municipal, township, school-board, and county-board directory adapters for
// Wisconsin (Waupaca, Walworth, Marquette, Manitowoc), Michigan (Clinton, Gladwin), and
// Illinois (Ogle). Every source is streamed transiently in memory so personal contact columns
// are never stored and are dropped at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  isTermActive,
  normalizeCase,
  normalizeParty,
  normalizeUnitName,
  pdfPageLines,
  rangeX,
  streamTransient,
} from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import { directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'wi-waupaca-officials',
  'wi-marquette-officials',
  'wi-manitowoc-officials',
  'mi-clinton-officials',
  'il-ogle-officials',
] as const;

export type WiMiIlBatch23Id = (typeof SOURCE_IDS)[number];

type SourceConfig = {
  readonly key: WiMiIlBatch23Id;
  readonly state: 'WI' | 'MI' | 'IL';
  readonly county: string;
  readonly url: string;
  readonly form: 'html' | 'pdf';
};

export const WI_MI_IL_BATCH23_CONFIGS: readonly SourceConfig[] = [
  {
    key: SOURCE_IDS[0],
    state: 'WI',
    county: 'Waupaca',
    url: 'https://public4.co.waupaca.wi.us/CountyDirectory',
    form: 'html',
  },
  {
    key: SOURCE_IDS[1],
    state: 'WI',
    county: 'Marquette',
    url: 'https://www.marquettecountywi.gov/wp-content/uploads/2026/12/2026-2027-County-Directory-in-Publisher-12.14.2026.pdf',
    form: 'pdf',
  },
  {
    key: SOURCE_IDS[2],
    state: 'WI',
    county: 'Manitowoc',
    url: 'https://manitowoccountywi.gov/wp-content/uploads/2025/10/2025-2026-Directory.pdf',
    form: 'pdf',
  },
  {
    key: SOURCE_IDS[3],
    state: 'MI',
    county: 'Clinton',
    url: 'https://www.clinton-county.org/DocumentCenter/View/1021/County-Directory-PDF?bidId=',
    form: 'pdf',
  },
  {
    key: SOURCE_IDS[4],
    state: 'IL',
    county: 'Ogle',
    url: 'https://www.oglecountyil.gov/document_center/County%20Clerk/Yearbook/2025-%202027%20Yearbook.pdf',
    form: 'pdf',
  },
];

const STAFF_SKIP =
  /\b(?:assessor|building\s+inspector|zoning|administrator|city\s+manager|manager|police\s+chief|fire\s+chief|attorney|engineer|director|superintendent|public\s+works|deputy|interim|roads|road\s+superintendent|water|sewer|electrical|plumbing|housing|constable|inspector|library|fire\s+department)\b/iu;

/**
 * Parses Waupaca County's semantic HTML Directory of Public Officials (`<article class="card">`
 * elements containing `.card__title` and `.card__name` under `County Board Supervisors`,
 * `Town Officials`, `Village Officials`, `City Officials`, and `School Districts`). Never reads
 * `.card__rows` contact blocks.
 */
export function parseWaupacaHtml(html: string, sourceUrl: string, readOn: string): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[0];

  const allowedSections = new Map<string, DirectoryUnitKind>([
    ['county board supervisors', 'county'],
    ['town officials', 'town'],
    ['village officials', 'village'],
    ['city officials', 'city'],
    ['school districts', 'school_district'],
  ]);

  $('h2').each((_, h2El) => {
    const secTitle = words($(h2El).text()).toLowerCase();
    const sectionKind = allowedSections.get(secTitle);
    if (sectionKind === undefined) return;

    const sectionRoot = $(h2El).closest('section, .section').length
      ? $(h2El).closest('section, .section')
      : $(h2El).parent().parent();

    let currentUnit = sectionKind === 'county' ? 'Waupaca' : '';

    sectionRoot.find('h3, article.card').each((__, node) => {
      const tag = node.tagName.toLowerCase();
      if (tag === 'h3') {
        const heading = words($(node).text());
        if (sectionKind === 'county') {
          currentUnit = 'Waupaca';
        } else if (sectionKind === 'school_district') {
          currentUnit = normalizeCase(heading);
        } else {
          currentUnit = normalizeUnitName(heading);
        }
        return;
      }

      if (currentUnit === '') return;
      const rawTitle = words($(node).find('.card__title').first().text());
      const rawName = words($(node).find('.card__name').first().text());
      if (rawName === '' || rawTitle === '') return;
      if (STAFF_SKIP.test(rawTitle)) return;

      const holder = cleanHolder(rawName);
      if (holder === null) return;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let seat: string | null = null;
      let role: string | null = null;

      if (sectionKind === 'county') {
        officeTitle = 'County Board Supervisor';
        bodyName = 'County Board of Supervisors';
        const dist = rawTitle.match(/District\s+#?\s*(\d+)/iu);
        if (dist?.[1] !== undefined) seat = `District ${dist[1]}`;
        if (/Chair/iu.test(rawTitle)) role = /Vice/iu.test(rawTitle) ? 'Vice Chair' : 'Chair';
      } else if (sectionKind === 'town') {
        if (/^Chair(?:person|man)?$/iu.test(rawTitle)) {
          officeTitle = 'Town Chairperson';
          bodyName = 'Town Board';
          role = 'Chair';
        } else if (/^Supervisor/iu.test(rawTitle)) {
          officeTitle = 'Town Supervisor';
          bodyName = 'Town Board';
          const s = rawTitle.match(/Supervisor\s+(\d+)/iu);
          if (s?.[1] !== undefined) seat = `Seat ${s[1]}`;
        } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Clerk-Treasurer';
        } else if (/^Clerk$/iu.test(rawTitle)) {
          officeTitle = 'Clerk';
        } else if (/^Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Treasurer';
        }
      } else if (sectionKind === 'village') {
        if (/^President$/iu.test(rawTitle)) {
          officeTitle = 'Village President';
          bodyName = 'Village Board';
          role = 'President';
        } else if (/^Trustee/iu.test(rawTitle)) {
          officeTitle = 'Village Trustee';
          bodyName = 'Village Board';
        } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Clerk-Treasurer';
        } else if (/^Clerk$/iu.test(rawTitle)) {
          officeTitle = 'Clerk';
        } else if (/^Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Treasurer';
        }
      } else if (sectionKind === 'city') {
        if (/^Mayor$/iu.test(rawTitle)) {
          officeTitle = 'Mayor';
        } else if (/^Alder|Council/iu.test(rawTitle)) {
          officeTitle = 'Alderperson';
          bodyName = 'Common Council';
          const d = rawTitle.match(/(?:District|Dist\.?|Ward)\s*#?\s*(\d+)/iu);
          if (d?.[1] !== undefined) seat = `District ${d[1]}`;
        } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Clerk-Treasurer';
        } else if (/^Clerk$/iu.test(rawTitle)) {
          officeTitle = 'Clerk';
        } else if (/^Treasurer$/iu.test(rawTitle)) {
          officeTitle = 'Treasurer';
        }
      } else {
        // school_district
        if (
          /^(?:President|Vice\s+President|Clerk|Treasurer|Member|Director|Board\s+Member)/iu.test(
            rawTitle,
          )
        ) {
          officeTitle = 'School Board Member';
          bodyName = 'School Board';
          if (/^(?:President|Vice\s+President|Clerk|Treasurer)$/iu.test(rawTitle)) {
            role = rawTitle;
          }
        }
      }

      if (officeTitle === null) return;
      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'WI', county: 'Waupaca', kind: sectionKind, name: currentUnit },
          officeTitle,
          bodyName,
          seat,
          holder,
          role,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit} | ${rawTitle} | ${holder.full}`,
          readOn,
        }),
      );
    });
  });

  return rows;
}

/**
 * Parses Marquette County WI's 2025-2026 Directory PDF (Town, Village, and City Officers
 * two-column pages + Municipal Clerks & Municipal Treasurers tables). Excludes expired 2026 terms
 * when `readOn` is after April 2026.
 */
export function parseMarquetteWiLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[1];

  const parseOfficerEntry = (
    raw: string,
    unit: { readonly kind: DirectoryUnitKind; readonly name: string },
  ): void => {
    const m = words(raw).match(
      /^(Chairperson|Supervisor(?:\s+\d+)?|President|Trustee|Mayor|Alder\s+Ward\s+\d+)\s*[-–]\s*(.+)$/iu,
    );
    if (m?.[1] === undefined || m[2] === undefined) return;
    const label = words(m[1]);
    const val = words(m[2]);
    // Only record an explicit term year printed in the directory; never fabricate one.
    const yrMatch = val.match(/\((20\d{2})\)/u);
    const termEnd = yrMatch?.[1] !== undefined ? `${yrMatch[1]}-04` : null;
    if (!isTermActive(termEnd, readOn)) return;

    const holder = cleanHolder(val);
    if (holder === null) return;

    let officeTitle: string;
    let bodyName: string | null = null;
    let seat: string | null = null;
    let role: string | null = null;

    if (/^Chairperson$/iu.test(label)) {
      officeTitle = 'Town Chairperson';
      bodyName = 'Town Board';
      role = 'Chair';
    } else if (/^Supervisor/iu.test(label)) {
      officeTitle = 'Town Supervisor';
      bodyName = 'Town Board';
      const s = label.match(/Supervisor\s+(\d+)/iu);
      if (s?.[1] !== undefined) seat = `Seat ${s[1]}`;
    } else if (/^President$/iu.test(label)) {
      officeTitle = 'Village President';
      bodyName = 'Village Board';
      role = 'President';
    } else if (/^Trustee$/iu.test(label)) {
      officeTitle = 'Village Trustee';
      bodyName = 'Village Board';
    } else if (/^Mayor$/iu.test(label)) {
      officeTitle = 'Mayor';
    } else {
      officeTitle = 'Alderperson';
      bodyName = 'Common Council';
      const w = label.match(/Ward\s+(\d+)/iu);
      if (w?.[1] !== undefined) seat = `Ward ${w[1]}`;
    }

    rows.push(
      directoryRow({
        directory: dirKey,
        unit: { state: 'WI', county: 'Marquette', kind: unit.kind, name: unit.name },
        officeTitle,
        bodyName,
        seat,
        holder,
        role,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote:
          termEnd !== null
            ? `${unit.name} | ${label} | ${holder.full} | Term ${termEnd}`
            : `${unit.name} | ${label} | ${holder.full}`,
        readOn,
      }),
    );
  };

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;

  for (const page of pages) {
    const pageText = page.map((l) => rangeX(l, 0, 600)).join(' ');
    if (/Town, Village, and City Officers/iu.test(pageText)) {
      for (const line of page) {
        const full = rangeX(line, 140, 500);
        const unitMatch = full.match(
          /^(Town|Village|City)\s+of\s+([A-Z][A-Za-z .'-]+?)(?:\s*[-–]|$)/u,
        );
        if (unitMatch?.[1] !== undefined && unitMatch[2] !== undefined) {
          const kind: DirectoryUnitKind =
            unitMatch[1].toLowerCase() === 'town'
              ? 'town'
              : unitMatch[1].toLowerCase() === 'village'
                ? 'village'
                : 'city';
          currentUnit = { kind, name: words(unitMatch[2]) };
          continue;
        }
        if (currentUnit === null) continue;
        const leftCol = rangeX(line, 140, 304);
        const rightCol = rangeX(line, 304, 520);
        if (leftCol !== '') parseOfficerEntry(leftCol, currentUnit);
        if (rightCol !== '') parseOfficerEntry(rightCol, currentUnit);
      }
      continue;
    }

    const isClerkPage = /Municipal Clerks/iu.test(pageText);
    const isTreasPage = /Municipal Treasurers/iu.test(pageText);
    if (isClerkPage || isTreasPage) {
      const officeTitle = isClerkPage ? 'Clerk' : 'Treasurer';
      for (const line of page) {
        const left = rangeX(line, 140, 285);
        const mid = rangeX(line, 285, 398);
        const m = left.match(/^(Town|Village|City)\s+of\s+([A-Z][A-Za-z .'-]+)$/u);
        if (m?.[1] === undefined || m[2] === undefined) continue;
        const holder = cleanHolder(mid);
        if (holder === null) continue;
        const kind: DirectoryUnitKind =
          m[1].toLowerCase() === 'town'
            ? 'town'
            : m[1].toLowerCase() === 'village'
              ? 'village'
              : 'city';
        const unitName = words(m[2]);
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'WI', county: 'Marquette', kind, name: unitName },
            officeTitle,
            holder,
            selection: 'elected',
            sourceUrl,
            quote: `${left} | ${officeTitle} | ${holder.full}`,
            readOn,
          }),
        );
      }
    }
  }
  return rows;
}

/**
 * Parses Manitowoc County WI's 2025-2026 Official Directory PDF. Because this edition predates
 * the April 7, 2026 spring election, County Board Supervisors, Village, and City offices are held
 * back; only odd-year Town Board officers (elected April 2025 for two-year terms through
 * April 2027) are emitted while their term remains active.
 */
export function parseManitowocLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  if (!isTermActive('2027-04-20', readOn)) return [];
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[2];

  let inMuniDir = false;
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;

  for (const page of pages) {
    const pageJoined = page.map((l) => rangeX(l, 0, 750)).join(' ');

    if (/MUNICIPAL GOVERNMENT DIRECTORY/iu.test(pageJoined)) {
      inMuniDir = true;
    }
    if (/was incorporated as/iu.test(pageJoined)) {
      inMuniDir = false;
      continue;
    }
    if (!inMuniDir) continue;

    for (const line of page) {
      const full = rangeX(line, 60, 500);
      const headingMatch = full.match(/^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u);
      if (headingMatch?.[1] !== undefined && headingMatch[2] !== undefined) {
        const kind: DirectoryUnitKind =
          headingMatch[1] === 'TOWN' ? 'town' : headingMatch[1] === 'VILLAGE' ? 'village' : 'city';
        currentUnit = { kind, name: normalizeUnitName(headingMatch[2]) };
        continue;
      }
      if (currentUnit === null || currentUnit.kind !== 'town') continue;

      const firstX = line[0]?.x ?? 0;

      // Main town officer rows sit at x ~ 72..82
      if (firstX >= 68 && firstX <= 85) {
        if (STAFF_SKIP.test(full)) {
          continue;
        }
        const m = full.match(/^(Chairperson|Supervisor)\s*[-–]?\s+([^.…]+?)(?:\.{2,}|…|$)/iu);
        if (m?.[1] !== undefined && m[2] !== undefined) {
          const lbl = words(m[1]);
          const holder = cleanHolder(m[2]);
          if (holder === null) continue;

          const officeTitle = /^Chairperson$/iu.test(lbl) ? 'Town Chairperson' : 'Town Supervisor';
          const role = /^Chairperson$/iu.test(lbl) ? 'Chair' : null;

          rows.push(
            directoryRow({
              directory: dirKey,
              unit: {
                state: 'WI',
                county: 'Manitowoc',
                kind: 'town',
                name: currentUnit.name,
              },
              officeTitle,
              bodyName: 'Town Board',
              holder,
              role,
              termEnd: '2027-04',
              selection: 'elected',
              sourceUrl,
              quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
              readOn,
            }),
          );
        }
      }
    }
  }
  return rows;
}

/**
 * Parses Clinton County MI's 2025-2026 County Directory PDF (43 pages: County Board of
 * Commissioners, Townships, Cities, and Villages). Enforces unexpired term filtering on
 * dated city/village lines.
 */
export function parseClintonMiLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[3];

  type Section = 'none' | 'commissioners' | 'townships' | 'cities' | 'villages';
  let section: Section = 'none';
  let currentDistrict = '';
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let pendingMultiList: { officeTitle: string; bodyName: string; names: string[] } | null = null;

  const flushMulti = (termEnd: string | null): void => {
    if (pendingMultiList === null || currentUnit === null) {
      pendingMultiList = null;
      return;
    }
    if (isTermActive(termEnd, readOn)) {
      for (const rawName of pendingMultiList.names) {
        const holder = cleanHolder(rawName);
        if (holder === null) continue;
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: {
              state: 'MI',
              county: 'Clinton',
              kind: currentUnit.kind,
              name: currentUnit.name,
            },
            officeTitle: pendingMultiList.officeTitle,
            bodyName: pendingMultiList.bodyName,
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `${currentUnit.name} | ${pendingMultiList.officeTitle} | ${holder.full}${termEnd ? ` | Term ${termEnd}` : ''}`,
            readOn,
          }),
        );
      }
    }
    pendingMultiList = null;
  };

  for (const page of pages) {
    for (const line of page) {
      const full = rangeX(line, 0, 420);
      if (/^CLINTON COUNTY BOARD OF COMMISSIONERS$/iu.test(full)) {
        flushMulti(null);
        section = 'commissioners';
        currentUnit = { kind: 'county', name: 'Clinton' };
        continue;
      }
      if (/^TOWNSHIPS$/u.test(full)) {
        flushMulti(null);
        section = 'townships';
        currentUnit = null;
        continue;
      }
      if (/^CITIES$/u.test(full)) {
        flushMulti(null);
        section = 'cities';
        currentUnit = null;
        continue;
      }
      if (/^VILLAGES$/u.test(full)) {
        flushMulti(null);
        section = 'villages';
        currentUnit = null;
        continue;
      }
      if (
        /^(?:REPRESENTATIVES IN CONGRESS|STATE|FEDERAL|COUNTY PARKS|COMMITTEES & APPOINTMENTS|COUNTY OFFICES)/iu.test(
          full,
        )
      ) {
        flushMulti(null);
        if (section !== 'none') section = 'none';
        continue;
      }

      if (section === 'commissioners') {
        const distMatch = full.match(/^DISTRICT\s+NO\.\s*(\d+)/iu);
        if (distMatch?.[1] !== undefined) {
          currentDistrict = `District ${distMatch[1]}`;
          continue;
        }
        if (currentDistrict !== '' && /\([RD]\)/u.test(full) && !/Email|PH:/iu.test(full)) {
          const partyMatch = full.match(/\(([RD])\)/u);
          const holder = cleanHolder(full);
          if (holder !== null) {
            rows.push(
              directoryRow({
                directory: dirKey,
                unit: { state: 'MI', county: 'Clinton', kind: 'county', name: 'Clinton' },
                officeTitle: 'County Commissioner',
                bodyName: 'Board of Commissioners',
                seat: currentDistrict,
                holder,
                party: normalizeParty(partyMatch?.[1]),
                termEnd: '2028-12-31',
                selection: 'elected',
                sourceUrl,
                quote: `Clinton County | County Commissioner ${currentDistrict} | ${holder.full}`,
                readOn,
              }),
            );
          }
          currentDistrict = '';
        }
        continue;
      }

      if (section === 'none') continue;

      // Unit headings
      if (section === 'townships' && /^[A-Z][A-Z .'-]+(?:CHARTER\s+)?TOWNSHIP$/u.test(full)) {
        flushMulti(null);
        currentUnit = {
          kind: 'township',
          name: normalizeUnitName(full.replace(/\bCHARTER\b/iu, '')),
        };
        continue;
      }
      if (section === 'cities' && /^CITY\s+OF\s+[A-Z][A-Z .'-]+$/u.test(full)) {
        flushMulti(null);
        currentUnit = { kind: 'city', name: normalizeUnitName(full) };
        continue;
      }
      if (section === 'villages' && /^[A-Z][A-Z .'-]+\s+VILLAGE$/u.test(full)) {
        flushMulti(null);
        currentUnit = { kind: 'village', name: normalizeUnitName(full) };
        continue;
      }

      if (currentUnit === null) continue;

      // Handle continuation lines for multi-name Council Members / Trustees lists
      if (pendingMultiList !== null) {
        const onlyTerm = full.match(/^\(\s*(?:\d\s*Yr\.?\s*Term\s*Exp\.?\s*)?(20\d{2})\s*\)$/iu);
        if (onlyTerm?.[1] !== undefined) {
          flushMulti(`${onlyTerm[1]}-11-20`);
          continue;
        }
        if ((line[0]?.x ?? 0) > 60 && !/Email|PH:|FAX:|Website|Meetings/iu.test(full)) {
          const termM = full.match(/\((?:\d\s*Yr\.?\s*Term\s*Exp\.?\s*)?(20\d{2})\)/iu);
          const cleaned = words(full.replace(/\([^)]*\)/gu, ''));
          pendingMultiList.names.push(
            ...cleaned
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          );
          if (termM?.[1] !== undefined) {
            flushMulti(`${termM[1]}-11-20`);
          }
          continue;
        }
        flushMulti(null);
      }

      // Dot-leader officer lines starting at x ~ 18
      if ((line[0]?.x ?? 999) > 30) continue;
      const dotMatch = full.match(
        /^(Supervisor|Clerk\/Treasurer|City Clerk\/Treasurer|Clerk|City Clerk|Treasurer|City Treasurer|Trustee|Mayor|President|Council Members|City Council Members|Trustees)\s*\.{2,}\s*(.+)$/iu,
      );
      if (dotMatch?.[1] === undefined || dotMatch[2] === undefined) continue;
      const rawLabel = words(dotMatch[1]);
      const rawVal = words(dotMatch[2]);
      if (/\(Appointed\)/iu.test(rawVal)) continue;

      // Multi-name lines (`Council Members`, `Trustees`)
      if (/^(?:Council Members|City Council Members|Trustees)$/iu.test(rawLabel)) {
        const termM = rawVal.match(/\((?:\d\s*Yr\.?\s*Term\s*Exp\.?\s*)?(20\d{2})\)/iu);
        const cleaned = words(rawVal.replace(/\([^)]*\)/gu, ''));
        const names = cleaned
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const officeTitle =
          currentUnit.kind === 'village' ? 'Village Trustee' : 'City Council Member';
        const bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
        if (termM?.[1] !== undefined) {
          pendingMultiList = { officeTitle, bodyName, names };
          flushMulti(`${termM[1]}-11-20`);
        } else {
          pendingMultiList = { officeTitle, bodyName, names };
        }
        continue;
      }

      // Single-officer line (`Supervisor ... Name (Party), Address` or `Mayor ... Name, Email:... (2026)`)
      const termM = rawVal.match(/\((?:\d\s*Yr\.?\s*Term\s*Exp\.?\s*)?(20\d{2})\)/iu);
      const termEnd =
        termM?.[1] !== undefined
          ? `${termM[1]}-11-20`
          : section === 'townships'
            ? '2028-11-20'
            : null;
      if (termEnd !== null && !isTermActive(termEnd, readOn)) continue;

      const partyM = rawVal.match(/\(([RD])\)/u);
      const nameChunk = words(
        (rawVal.split(',')[0] ?? rawVal)
          .replace(/\b(?:Email|PH|Phone)\s*:.*$/iu, '')
          .replace(/(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
          .replace(/\([^)]*\)/gu, ''),
      );
      const holder = cleanHolder(nameChunk);
      if (holder === null) continue;

      let officeTitle: string;
      let bodyName: string | null = null;
      if (/^Supervisor$/iu.test(rawLabel)) {
        officeTitle = 'Supervisor';
        bodyName = 'Township Board';
      } else if (/^Trustee$/iu.test(rawLabel)) {
        officeTitle = 'Trustee';
        bodyName = 'Township Board';
      } else if (/Clerk\/Treasurer/iu.test(rawLabel)) {
        officeTitle = 'Clerk-Treasurer';
      } else if (/Clerk/iu.test(rawLabel)) {
        officeTitle = 'Clerk';
      } else if (/Treasurer/iu.test(rawLabel)) {
        officeTitle = 'Treasurer';
      } else if (/^President$/iu.test(rawLabel)) {
        officeTitle = 'Village President';
        bodyName = 'Village Council';
      } else {
        officeTitle = 'Mayor';
      }

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'MI', county: 'Clinton', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle,
          bodyName,
          holder,
          party: normalizeParty(partyM?.[1]),
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  flushMulti(null);
  return rows;
}

const SURNAME_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);

/** Repairs lowercase-continuation font kerning splits (`Ter ry` -> `Terry`, `J ennifer` -> `Jennifer`). */
function repairOgleKerning(raw: string): string {
  return words(raw).replace(/\b([A-Za-z]+) ([a-z]+)\b/gu, (match, left: string, right: string) => {
    if (SURNAME_PARTICLES.has(right.toLowerCase())) return match;
    return `${left}${right}`;
  });
}

/**
 * Parses Ogle County IL's 2025-2027 Yearbook PDF (County Board Members with active terms,
 * all 24 Townships, and all Cities & Villages).
 */
export function parseOgleLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[4];

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let inTrustees = false;
  let inCountyBoard = false;
  let countyBoardTermEnd: string | null = null;
  let leftDist = '';
  let rightDist = '';

  for (const page of pages) {
    const pageText = page.map((l) => rangeX(l, 0, 420)).join(' ');

    // County Board Members pages (pp 26-27)
    if (/OGLE COUNTY BOARD MEMBERS/iu.test(pageText)) {
      inCountyBoard = true;
      currentUnit = null;
      inTrustees = false;
      const expM = pageText.match(/TERMS EXPIRE\s+(20\d{2})/iu);
      countyBoardTermEnd = expM?.[1] !== undefined ? `${expM[1]}-12-01` : null;
      leftDist = '';
      rightDist = '';

      if (isTermActive(countyBoardTermEnd, readOn)) {
        for (const line of page) {
          const left = rangeX(line, 60, 195);
          const right = rangeX(line, 195, 360);
          const ld = left.match(/^District\s*#?\s*(\d+)/iu);
          const rd = right.match(/^District\s*#?\s*(\d+)/iu);
          if (ld?.[1] !== undefined || rd?.[1] !== undefined) {
            if (ld?.[1] !== undefined) leftDist = `District ${ld[1]}`;
            if (rd?.[1] !== undefined) rightDist = `District ${rd[1]}`;
            continue;
          }
          for (const [cell, dist] of [
            [left, leftDist],
            [right, rightDist],
          ] as const) {
            if (dist === '' || !/\([RD]\)/u.test(cell)) continue;
            const partyM = cell.match(/\(([RD])\)/u);
            const holder = cleanHolder(repairOgleKerning(cell));
            if (holder === null) continue;
            rows.push(
              directoryRow({
                directory: dirKey,
                unit: { state: 'IL', county: 'Ogle', kind: 'county', name: 'Ogle' },
                officeTitle: 'County Board Member',
                bodyName: 'County Board',
                seat: dist,
                holder,
                party: normalizeParty(partyM?.[1]),
                termEnd: countyBoardTermEnd,
                selection: 'elected',
                sourceUrl,
                quote: `Ogle County | County Board Member ${dist} | ${holder.full}`,
                readOn,
              }),
            );
          }
        }
      }
      continue;
    }

    if (
      inCountyBoard &&
      /DATES OF COUNTY BOARD MEETINGS|PRECINCT COMMITTEEPEOPLE|POLLING PLACES/iu.test(pageText)
    ) {
      inCountyBoard = false;
    }
    if (/PRECINCT COMMITTEEPEOPLE|POLLING PLACES|DEPUTY REGISTRARS/iu.test(pageText)) {
      currentUnit = null;
      inTrustees = false;
      continue;
    }

    for (const line of page) {
      const full = rangeX(line, 60, 360);
      const firstX = line[0]?.x ?? 0;

      // Centered unit headings (x > 110): `<Name> Township`, `Village of <Name>`, `City of <Name>`
      if (firstX >= 105 && !/Phone|Fax|E-?mail|Website|Meeting|Address|@|\d/iu.test(full)) {
        if (/^[A-Z][A-Za-z .'-]+\s+Township$/u.test(full)) {
          currentUnit = { kind: 'township', name: normalizeUnitName(full) };
          inTrustees = false;
          continue;
        }
        if (/^Village of [A-Z][A-Za-z .'-]+$/u.test(full)) {
          currentUnit = { kind: 'village', name: normalizeUnitName(full) };
          inTrustees = false;
          continue;
        }
        if (/^City of [A-Z][A-Za-z .'-]+$/u.test(full)) {
          currentUnit = { kind: 'city', name: normalizeUnitName(full) };
          inTrustees = false;
          continue;
        }
      }

      if (currentUnit === null) continue;
      if (firstX < 68 || firstX > 85) continue;

      if (/^(?:Trustees|Aldermen|Alderpersons|Council\s+Members)$/iu.test(full)) {
        inTrustees = true;
        continue;
      }

      if (inTrustees) {
        // End trustee block if a labeled office appears
        if (/^(?:Supervisor|Clerk|Assessor|Highway|Mayor|Pres|President|Treasurer)/iu.test(full)) {
          inTrustees = false;
        } else {
          const holder = cleanHolder(repairOgleKerning(full));
          if (holder !== null) {
            const officeTitle =
              currentUnit.kind === 'township'
                ? 'Trustee'
                : currentUnit.kind === 'village'
                  ? 'Village Trustee'
                  : 'Alderperson';
            const bodyName =
              currentUnit.kind === 'township'
                ? 'Township Board'
                : currentUnit.kind === 'village'
                  ? 'Village Board'
                  : 'City Council';
            rows.push(
              directoryRow({
                directory: dirKey,
                unit: {
                  state: 'IL',
                  county: 'Ogle',
                  kind: currentUnit.kind,
                  name: currentUnit.name,
                },
                officeTitle,
                bodyName,
                holder,
                selection: 'elected',
                sourceUrl,
                quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
                readOn,
              }),
            );
          }
          continue;
        }
      }

      const m = full.match(
        /^(Supervisor|Clerk|Assessor|Highway\s+Comm\.?|Mayor|President|Pres\.?|Treasurer)\s+(.+)$/iu,
      );
      if (m?.[1] === undefined || m[2] === undefined) continue;
      const lbl = words(m[1]);
      const holder = cleanHolder(repairOgleKerning(m[2]));
      if (holder === null) continue;

      let officeTitle: string;
      let bodyName: string | null = null;
      if (/^Highway/iu.test(lbl)) {
        officeTitle = 'Highway Commissioner';
      } else if (/^Pres/iu.test(lbl)) {
        officeTitle = 'Village President';
        bodyName = 'Village Board';
      } else if (/^Supervisor$/iu.test(lbl)) {
        officeTitle = 'Supervisor';
        bodyName = 'Township Board';
      } else {
        officeTitle = lbl;
      }

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'IL', county: 'Ogle', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle,
          bodyName,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

/** Reads one WI/MI/IL bulk county directory adapter via transient streaming. */
export async function readWiMiIlBatch23(
  ctx: RunContext,
  config: SourceConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, config.state);
  if (file.kind !== 'ok') return readFailure(config.key, file);

  let rows: DirectoryRow[];
  if (config.form === 'html') {
    const html = new TextDecoder('utf-8').decode(file.bytes);
    rows = parseWaupacaHtml(html, file.finalUrl, ctx.today);
  } else {
    if (!isPdfBytes(file.bytes)) {
      return { kind: 'format', directory: config.key, url: file.finalUrl };
    }
    const pages = await pdfPageLines(file.bytes, 2);
    if (config.key === SOURCE_IDS[1]) {
      rows = parseMarquetteWiLines(pages, file.finalUrl, ctx.today);
    } else if (config.key === SOURCE_IDS[2]) {
      rows = parseManitowocLines(pages, file.finalUrl, ctx.today);
    } else if (config.key === SOURCE_IDS[3]) {
      rows = parseClintonMiLines(pages, file.finalUrl, ctx.today);
    } else {
      rows = parseOgleLines(pages, file.finalUrl, ctx.today);
    }
  }

  return finalizeDirectoryRead(config.key, file.finalUrl, rows, 1);
}

/** Wisconsin batch 23 readers (Waupaca, Walworth, Marquette, Manitowoc). */
export const WI_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = WI_MI_IL_BATCH23_CONFIGS.filter((c) => c.state === 'WI').map((cfg) => [
  cfg.key,
  (ctx: RunContext) => readWiMiIlBatch23(ctx, cfg),
]);

/** Michigan batch 23 reader (Clinton). */
export const MI_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = WI_MI_IL_BATCH23_CONFIGS.filter((c) => c.state === 'MI').map((cfg) => [
  cfg.key,
  (ctx: RunContext) => readWiMiIlBatch23(ctx, cfg),
]);

/** Illinois batch 23 reader (Ogle). */
export const IL_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = WI_MI_IL_BATCH23_CONFIGS.filter((c) => c.state === 'IL').map((cfg) => [
  cfg.key,
  (ctx: RunContext) => readWiMiIlBatch23(ctx, cfg),
]);
