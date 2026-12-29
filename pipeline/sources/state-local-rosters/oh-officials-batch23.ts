// Bulk county Board of Elections and Auditor all-offices elected official directory adapters for
// four Ohio counties (Wood, Greene, Seneca, and Columbiana), covering townships, cities, villages,
// school boards, and county officials. Each PDF is streamed transiently in memory so personal
// addresses, phones, and emails are never persisted and are discarded at parse time. Only sitting
// local incumbents with active (unexpired) terms are emitted.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  isTermActive,
  normalizeCase,
  normalizeParty,
  normalizeUnitName,
  parseTermDate,
  pdfPageLines,
  rangeX,
  streamTransient,
} from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import { directoryRow, isExplicitVacancyText, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'oh-wood-officials',
  'oh-greene-officials',
  'oh-seneca-officials',
  'oh-columbiana-officials',
] as const;

export type OhBatch23Id = (typeof SOURCE_IDS)[number];

type OhSourceConfig = {
  readonly key: OhBatch23Id;
  readonly county: string;
  readonly url: string;
};

export const OH_BATCH23_CONFIGS: readonly OhSourceConfig[] = [
  {
    key: SOURCE_IDS[0],
    county: 'Wood',
    url: 'https://boe.woodcountyohio.gov/DocumentCenter/View/229/All-Offices-PDF',
  },
  {
    key: SOURCE_IDS[1],
    county: 'Greene',
    url: 'https://www.boe.ohio.gov/greene/c/upload/EO_ElectedOfficials.pdf',
  },
  {
    key: SOURCE_IDS[2],
    county: 'Seneca',
    url: 'https://senecacountyauditoroh.gov/api/Media?p=Regional+Planning/2025+Directory+Of+Elected+Officials+UPDATED+10-10-2025.pdf',
  },
  {
    key: SOURCE_IDS[3],
    county: 'Columbiana',
    url: 'https://columbiana.boe.ohio.gov/wp-content/uploads/2026/08/Columbiana-County-Elected-Officials-1.21.25-updated-for-2026-8.25.2026.pdf',
  },
];

const FEDERAL_OR_STATE_OFFICE =
  /\b(?:president\s+of\s+the\s+united\s+states|vice\s+president|united\s+states\s+senator|u\.?s\.?\s+senator|representative\s+to\s+congress|congressman|governor|lieutenant\s+governor|attorney\s+general|secretary\s+of\s+state|auditor\s+of\s+state|treasurer\s+of\s+state|state\s+senator|state\s+representative|state\s+board\s+of\s+education|chief\s+justice|supreme\s+court|court\s+of\s+appeals|state\s+central\s+committee|county\s+central\s+committee)\b/iu;

const APPOINTED_STAFF_OFFICE =
  /\b(?:city\s+manager|village\s+administrator|administrator|finance\s+director|director\s+of\s+finance|zoning\s+inspector|superintendent|police\s+chief|fire\s+chief|fire\s+marshall|engineer|park\s+director|public\s+works|water\s+superintendent|water\s+pollution|sewer|human\s+resources|income\s+tax|clerk\s+of\s+council|law\s+administrative|compliance|service\s*&\s*safety|board\s+of\s+election|health\s+commissioner|assistant\s+administrator|county\s+administrator)\b/iu;

function classifyWoodJurisdiction(
  raw: string,
): { readonly kind: DirectoryUnitKind; readonly name: string } | null {
  const upper = words(raw).toUpperCase();
  if (upper === '' || /STATE\s+(?:REP|SEN)|CONGRESS|APPEALS/u.test(upper)) return null;
  if (/^COUNTY\s+OF\s+WOOD$/u.test(upper)) return { kind: 'county', name: 'Wood' };
  if (/\b(?:TWP|TOWNSHIP)$/u.test(upper)) {
    return { kind: 'township', name: normalizeUnitName(upper) };
  }
  if (/\bCITY$/u.test(upper)) {
    return { kind: 'city', name: normalizeUnitName(upper) };
  }
  if (/\bVILLAGE$/u.test(upper)) {
    return { kind: 'village', name: normalizeUnitName(upper) };
  }
  if (
    /\b(?:SD|LSD|CSD|EVSD|ESC|SCHOOL\s+DISTRICT|EDUCATIONAL\s+SERVICE|JOINT\s+VOCATIONAL)$/u.test(
      upper,
    )
  ) {
    const expanded = upper
      .replace(/\bLSD$/u, 'LOCAL SCHOOL DISTRICT')
      .replace(/\bCSD$/u, 'CITY SCHOOL DISTRICT')
      .replace(/\bEVSD$/u, 'EXEMPTED VILLAGE SCHOOL DISTRICT')
      .replace(/\bSD$/u, 'SCHOOL DISTRICT');
    return { kind: 'school_district', name: normalizeCase(expanded) };
  }
  return null;
}

/**
 * Parses the Wood County BOE All-Offices PDF (66 pages). Uniform `OFFICE HOLDER DETAILS` blocks:
 * jurisdiction at `x>=490`, office title at `x<45`, holder name and party at `x in [40..160]`,
 * commences/expires at `x in [165..385]`, and status `A` (active) at `x in [635..660]`.
 */
export function parseWoodLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[0];
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let currentOffice = '';
  let pendingHolder: {
    name: string;
    party: string | null;
    termStart: string | null;
    termEnd: string | null;
    termYears: number | null;
    active: boolean;
  } | null = null;

  const flush = (): void => {
    if (pendingHolder === null || currentUnit === null || currentOffice === '') {
      pendingHolder = null;
      return;
    }
    if (
      !pendingHolder.active ||
      FEDERAL_OR_STATE_OFFICE.test(currentOffice) ||
      !isTermActive(pendingHolder.termEnd, readOn)
    ) {
      pendingHolder = null;
      return;
    }
    const holder = cleanHolder(pendingHolder.name);
    if (holder !== null) {
      let bodyName: string | null = null;
      if (/^Council/iu.test(currentOffice)) {
        bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
      } else if (/^Board of Education/iu.test(currentOffice)) {
        bodyName = 'Board of Education';
      } else if (/^Trustee$/iu.test(currentOffice)) {
        bodyName = 'Board of Township Trustees';
      } else if (/Commissioner/iu.test(currentOffice)) {
        bodyName = 'Board of County Commissioners';
      }
      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'OH', county: 'Wood', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle: currentOffice,
          bodyName,
          holder,
          party: pendingHolder.party,
          termStart: pendingHolder.termStart,
          termEnd: pendingHolder.termEnd,
          termYears: pendingHolder.termYears,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${currentOffice} | ${holder.full}${pendingHolder.termEnd ? ` | Expires ${pendingHolder.termEnd}` : ''}`,
          readOn,
        }),
      );
    }
    pendingHolder = null;
  };

  for (const page of pages) {
    for (const line of page) {
      const full = rangeX(line, 0, 800);
      if (/OFFICE HOLDER DETAILS|Run Date:|ADDRESS \/ CITY|WEB ADDRESS/iu.test(full)) {
        continue;
      }

      // Jurisdiction header sits alone at `x >= 490`
      const juris = rangeX(line, 490, 790);
      const leftAny = rangeX(line, 0, 489);
      if (juris !== '' && leftAny === '') {
        flush();
        currentUnit = classifyWoodJurisdiction(juris);
        currentOffice = '';
        continue;
      }

      // Office title line sits at `x in [30..40]` (distinct from holder name at `x >= 41`)
      const firstItem = line[0];
      if (firstItem !== undefined && firstItem.x >= 30 && firstItem.x <= 40 && line.length <= 2) {
        const titleCandidate = rangeX(line, 30, 480);
        if (titleCandidate !== '' && !/^(?:Run Date|OFFICE HOLDER)/iu.test(titleCandidate)) {
          flush();
          currentOffice = titleCandidate;
          continue;
        }
      }

      // Start of a holder record: `First Took Office:` at `x in [260..390]` and term/status at `x in [550..660]`
      if (/First Took Office:/iu.test(full)) {
        flush();
        const termLenStr = rangeX(line, 555, 620);
        const statusStr = rangeX(line, 630, 665);
        const termYears = /^\d+$/u.test(termLenStr) ? Number(termLenStr) : null;
        pendingHolder = {
          name: '',
          party: null,
          termStart: null,
          termEnd: null,
          termYears,
          active: statusStr === '' || statusStr.toUpperCase() === 'A',
        };
        continue;
      }

      if (pendingHolder === null) continue;

      const colLeft = rangeX(line, 40, 165);
      if (
        pendingHolder.name === '' &&
        colLeft !== '' &&
        !/^(?:UnExpired|Commences)/iu.test(colLeft)
      ) {
        pendingHolder.name = colLeft;
        continue;
      }
      if (
        pendingHolder.name !== '' &&
        pendingHolder.party === null &&
        colLeft !== '' &&
        !/^(?:UnExpired|Commences)/iu.test(colLeft)
      ) {
        pendingHolder.party = normalizeParty(colLeft);
      }

      const commMatch = full.match(/Commences:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu);
      if (commMatch?.[1] !== undefined) pendingHolder.termStart = parseTermDate(commMatch[1]);
      const expMatch = full.match(/Expires:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu);
      if (expMatch?.[1] !== undefined) pendingHolder.termEnd = parseTermDate(expMatch[1]);
    }
  }
  flush();
  return rows;
}

/**
 * Parses the Greene County BOE 2026 Elected Officials List PDF (16 pages: Cities, Villages,
 * Townships, School Boards, County Officers, and Municipal/Common Pleas Judges).
 */
export function parseGreeneLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[1];

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let currentCountyOffice = '';

  for (const page of pages) {
    for (const line of page) {
      const col0 = rangeX(line, 10, 145);
      const colName = rangeX(line, 145, 258);
      const colTerm = rangeX(line, 680, 790);
      const colElec = rangeX(line, 595, 680);

      // Detect unit headings at x ~ 20
      const unitHeading = rangeX(line, 15, 255);
      if (/^City of [A-Z]/u.test(unitHeading)) {
        currentUnit = { kind: 'city', name: normalizeUnitName(unitHeading) };
        currentCountyOffice = '';
        continue;
      }
      if (/^Village of [A-Z]/u.test(unitHeading)) {
        currentUnit = { kind: 'village', name: normalizeUnitName(unitHeading) };
        currentCountyOffice = '';
        continue;
      }
      if (
        /^[A-Z][A-Za-z .'-]+\s+Township$/u.test(unitHeading) &&
        !/Phone|Fax|District/iu.test(unitHeading)
      ) {
        currentUnit = { kind: 'township', name: normalizeUnitName(unitHeading) };
        currentCountyOffice = '';
        continue;
      }
      if (
        /School\s+District/iu.test(unitHeading) &&
        !/Website|Phone|Fax|Location|Address|Office/iu.test(unitHeading)
      ) {
        const cleanSchool = words(unitHeading.replace(/\s+Board\s+of\s+Education$/iu, ''));
        currentUnit = { kind: 'school_district', name: cleanSchool };
        currentCountyOffice = '';
        continue;
      }
      if (/^(?:COUNTY\s+OFFICIALS|COUNTY\s+COMMISSIONERS|GREENE\s+COUNTY)$/iu.test(unitHeading)) {
        currentUnit = { kind: 'county', name: 'Greene' };
        currentCountyOffice = '';
        continue;
      }
      if (/Municipal\s+Court$/iu.test(unitHeading)) {
        currentUnit = { kind: 'county', name: 'Greene' };
        currentCountyOffice = `${unitHeading} Judge`;
        continue;
      }

      // County office rows (pages 13-16) have office label at x~20 and "4 year term"/"6 year term"
      if (
        /\b(?:4|6)\s+year\s+term\b/iu.test(rangeX(line, 440, 780)) &&
        col0 !== '' &&
        !/Municipal\s+Court/iu.test(col0)
      ) {
        currentUnit = { kind: 'county', name: 'Greene' };
        currentCountyOffice = col0;
        continue;
      }

      if (currentUnit === null) continue;

      // Skip appointed staff rows
      if (/appointed/iu.test(colTerm) && !/20\d{2}/u.test(colTerm)) continue;
      if (APPOINTED_STAFF_OFFICE.test(col0)) continue;

      // County officer layout: name at colName (`x~151`), `Expires MM/DD/YYYY` in `colTerm` on following line, or same line
      if (currentUnit.kind === 'county') {
        if (
          colName !== '' &&
          !/Phone|Fax|@|http|Regular|Work|Website|Business|Meeting|District/iu.test(colName)
        ) {
          const holder = cleanHolder(colName);
          if (
            holder !== null &&
            currentCountyOffice !== '' &&
            !FEDERAL_OR_STATE_OFFICE.test(currentCountyOffice)
          ) {
            rows.push(
              directoryRow({
                directory: dirKey,
                unit: { state: 'OH', county: 'Greene', kind: 'county', name: 'Greene' },
                officeTitle: currentCountyOffice,
                holder,
                selection: 'elected',
                sourceUrl,
                quote: `Greene County | ${currentCountyOffice} | ${holder.full}`,
                readOn,
              }),
            );
          }
        }
        continue;
      }

      // Local municipal / township / school board table rows MUST have a term expiration date in `colTerm`
      const termEnd = parseTermDate(colTerm);
      if (termEnd === null || !isTermActive(termEnd, readOn)) continue;

      // Determine office title and holder name (sometimes `Mayor Gary W. Ellison` or `Fiscal Officer Jennifer Orr` sits together in `x=70..255`)
      let officeLabel = col0;
      let rawName = colName;
      if (rawName === '' && col0 !== '') {
        const split = col0.match(
          /^(Mayor|Vice Mayor|President|Vice President|Fiscal Officer|Council President|Clerk-Treasurer|Trustee|Council Member)\s+(.+)$/iu,
        );
        if (split?.[1] !== undefined && split[2] !== undefined) {
          officeLabel = split[1];
          rawName = split[2];
        }
      } else if (col0 !== '' && rawName !== '') {
        // Check if col0 itself carries both label and first name (`Mayor Gary W. Ellison` with x=125)
        const inline = rangeX(line, 65, 258).match(
          /^(Mayor|Vice Mayor|President|Vice President|Fiscal Officer|Council President|Clerk-Treasurer)\s+(.+)$/iu,
        );
        if (inline?.[1] !== undefined && inline[2] !== undefined) {
          officeLabel = inline[1];
          rawName = inline[2];
        }
      }

      if (APPOINTED_STAFF_OFFICE.test(officeLabel)) continue;
      const holder = cleanHolder(rawName);
      if (holder === null) continue;

      let officeTitle: string;
      let bodyName: string | null = null;
      let role: string | null = null;

      if (currentUnit.kind === 'township') {
        if (/Fiscal Officer/iu.test(officeLabel)) {
          officeTitle = 'Fiscal Officer';
        } else {
          officeTitle = 'Trustee';
          bodyName = 'Board of Township Trustees';
          if (/Chair|President/iu.test(officeLabel)) role = officeLabel;
        }
      } else if (currentUnit.kind === 'school_district') {
        officeTitle = 'Board of Education Member';
        bodyName = 'Board of Education';
        if (/^(?:President|Vice President)$/iu.test(officeLabel)) role = officeLabel;
      } else {
        // city or village
        if (/^Mayor$/iu.test(officeLabel)) {
          officeTitle = 'Mayor';
        } else if (/Fiscal Officer|Clerk-Treasurer/iu.test(officeLabel)) {
          officeTitle = 'Fiscal Officer';
        } else {
          officeTitle =
            currentUnit.kind === 'village' ? 'Village Council Member' : 'City Council Member';
          bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
          if (/Vice Mayor|President/iu.test(officeLabel)) role = officeLabel;
        }
      }

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'OH', county: 'Greene', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle,
          bodyName,
          holder,
          role,
          termEnd,
          selection: /appointed/iu.test(colElec) ? 'appointed' : 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full} | Expires ${termEnd}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

/**
 * Parses the Seneca County Directory of Elected Officials PDF (20 pages: County Commissioners,
 * County Officers, 15 Townships, Villages, and Cities). Enforces `isTermActive(termEnd, readOn)`
 * so expired 2025 terms are strictly excluded.
 */
export function parseSenecaLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[2];

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let sectionMode: 'county_comm' | 'county_table' | 'local' | 'skip' = 'skip';

  for (const page of pages) {
    for (const line of page) {
      const left = rangeX(line, 15, 224);
      const mid = rangeX(line, 180, 325);
      const termRaw = rangeX(line, 645, 760);

      if (/^Board of County Commissioners$/iu.test(left)) {
        currentUnit = { kind: 'county', name: 'Seneca' };
        sectionMode = 'county_comm';
        continue;
      }
      if (/^Offices at the (?:Justice Center|RTA Building)/iu.test(left)) {
        currentUnit = { kind: 'county', name: 'Seneca' };
        sectionMode = 'county_table';
        continue;
      }
      if (
        /^(?:Offices at the County Services|Other Offices|Ohio Congressional|National|Seneca County School Districts|Radio Stations|Local Media|Ohio Hotlines)/iu.test(
          left,
        )
      ) {
        sectionMode = 'skip';
        continue;
      }

      const twpMatch = left.match(/^Elected Officials of (.+?\s+Township)$/iu);
      if (twpMatch?.[1] !== undefined) {
        currentUnit = { kind: 'township', name: normalizeUnitName(twpMatch[1]) };
        sectionMode = 'local';
        continue;
      }
      const muniMatch = left.match(/^Elected Officials of ([A-Z][A-Za-z .'-]+)$/u);
      if (muniMatch?.[1] !== undefined) {
        currentUnit = { kind: 'village', name: normalizeUnitName(muniMatch[1]) };
        sectionMode = 'local';
        continue;
      }
      const cityMatch = left.match(/^City of ([A-Z][A-Za-z .'-]+),?\s*Ohio$/iu);
      if (cityMatch?.[1] !== undefined) {
        currentUnit = { kind: 'city', name: normalizeUnitName(cityMatch[1]) };
        sectionMode = 'local';
        continue;
      }

      if (sectionMode === 'skip' || currentUnit === null) continue;
      if (/^(?:Name|Position|Meeting Date|Meeting Place|Website|Council:?)$/iu.test(left)) continue;
      if (/appointed/iu.test(termRaw)) continue;

      const termEnd = parseTermDate(termRaw);
      if (termEnd === null || !isTermActive(termEnd, readOn)) continue;

      if (sectionMode === 'county_comm') {
        const namePart = rangeX(line, 15, 180);
        const posPart = rangeX(line, 180, 290);
        if (!/^Commissioner$/iu.test(posPart)) continue;
        const holder = cleanHolder(namePart);
        if (holder === null) continue;
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'OH', county: 'Seneca', kind: 'county', name: 'Seneca' },
            officeTitle: 'County Commissioner',
            bodyName: 'Board of County Commissioners',
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `Seneca County | County Commissioner | ${holder.full} | Expires ${termEnd}`,
            readOn,
          }),
        );
        continue;
      }

      if (sectionMode === 'county_table') {
        const posPart = rangeX(line, 15, 185);
        const namePart = rangeX(line, 185, 330)
          .replace(/\b(?:Tiffin|Fostoria)\b.*$/iu, '')
          .trim();
        if (posPart === '' || APPOINTED_STAFF_OFFICE.test(posPart)) continue;
        const holder = cleanHolder(namePart);
        if (holder === null) continue;
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'OH', county: 'Seneca', kind: 'county', name: 'Seneca' },
            officeTitle: posPart,
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `Seneca County | ${posPart} | ${holder.full} | Expires ${termEnd}`,
            readOn,
          }),
        );
        continue;
      }

      // Local township / village / city rows
      const fullLeft = words(left.replace(/\*Appointed\*/giu, ''));
      if (APPOINTED_STAFF_OFFICE.test(fullLeft)) continue;

      let label = '';
      let rawName = fullLeft;
      const colonIdx = fullLeft.indexOf(':');
      if (colonIdx !== -1) {
        label = words(fullLeft.slice(0, colonIdx));
        rawName = words(fullLeft.slice(colonIdx + 1));
      } else if (mid !== '' && cleanHolder(fullLeft) === null) {
        continue;
      }

      if (APPOINTED_STAFF_OFFICE.test(label)) continue;
      const holder = cleanHolder(rawName);
      if (holder === null) continue;

      let officeTitle: string;
      let bodyName: string | null = null;
      let seat: string | null = null;
      let role: string | null = null;

      if (currentUnit.kind === 'township') {
        if (/Fiscal Officer/iu.test(label)) {
          officeTitle = 'Fiscal Officer';
        } else if (label === '' || /Trustee/iu.test(label)) {
          officeTitle = 'Trustee';
          bodyName = 'Board of Township Trustees';
        } else {
          continue;
        }
      } else {
        if (/^Mayor$/iu.test(label)) {
          officeTitle = 'Mayor';
        } else if (/^Fiscal Officer$/iu.test(label)) {
          officeTitle = 'Fiscal Officer';
        } else if (/^Director of Law$/iu.test(label)) {
          officeTitle = 'Director of Law';
        } else if (
          /^(?:Council President|President of Council|President Pro Tempore)$/iu.test(label)
        ) {
          officeTitle =
            currentUnit.kind === 'village' ? 'Village Council Member' : 'City Council Member';
          bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
          role = label;
        } else if (label === '' || /^Council(?:member|man|woman)?/iu.test(label)) {
          officeTitle =
            currentUnit.kind === 'village' ? 'Village Council Member' : 'City Council Member';
          bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
          const seatMatch = label.match(/-(.+)$/u);
          if (seatMatch?.[1] !== undefined) seat = words(seatMatch[1]);
        } else {
          continue;
        }
      }

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'OH', county: 'Seneca', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle,
          bodyName,
          seat,
          holder,
          role,
          termEnd,
          selection: /\*Appointed\*/iu.test(left) ? 'appointed' : 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full} | Expires ${termEnd}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

function detectColumbianaListDate(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
): string | null {
  for (const page of pages.slice(0, 2)) {
    for (const line of page.slice(0, 15)) {
      const text = rangeX(line, 0, 620);
      const updatedMatch =
        /(?:updated|as\s+of|revised)\D{0,25}(\d{1,2}[./-]\d{1,2}[./-]20\d{2})/iu.exec(text);
      if (updatedMatch?.[1] !== undefined) {
        const parsed = parseTermDate(updatedMatch[1].replace(/[.-]/gu, '/'));
        if (parsed !== null && /^\d{4}-\d{2}-\d{2}$/u.test(parsed)) return parsed;
      }
    }
  }
  const urlMatch = /(\d{1,2})\.(\d{1,2})\.(20\d{2})/u.exec(sourceUrl);
  if (urlMatch?.[1] !== undefined && urlMatch[2] !== undefined && urlMatch[3] !== undefined) {
    return parseTermDate(`${urlMatch[1]}/${urlMatch[2]}/${urlMatch[3]}`);
  }
  return null;
}

/**
 * Parses the Columbiana County BOE Elected Officials PDF (19 pages, updated 2026: County Officials,
 * Cities & Villages, 18 Townships, and 11 Boards of Education). Excludes federal/state officials,
 * resigned holders without replacements, and historical narrative pages (pp 16-19). Emits explicit
 * `Vacant` lines as dated empty-seat rows (`holder: null, vacant: true, asOf`).
 */
export function parseColumbianaLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  asOfOverride?: string | null,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[3];
  const listAsOf = asOfOverride ?? detectColumbianaListDate(pages, sourceUrl) ?? readOn;

  type Section = 'county' | 'muni' | 'township' | 'school' | 'stop';
  let section: Section = 'county';
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let currentOffice = '';

  for (const page of pages) {
    for (const line of page) {
      const full = rangeX(line, 0, 620);
      const colLeft = rangeX(line, 20, 505);
      const colTerm = rangeX(line, 505, 620);

      if (
        /^TERMS$/u.test(words(full)) ||
        /^Historical Record of Office Descriptions/iu.test(full)
      ) {
        section = 'stop';
        break;
      }
      if (section === 'stop') break;

      if (/^CITIES\s+AND\s+VILLAGES$/iu.test(words(full))) {
        section = 'muni';
        currentUnit = null;
        currentOffice = '';
        continue;
      }
      if (
        /^Township\s+Office\s+Name/iu.test(full) ||
        /^TOWNSHIPS$/u.test(words(full)) ||
        (section === 'muni' &&
          rangeX(line, 20, 130) !== '' &&
          /^[A-Z][A-Z .'-]+$/u.test(rangeX(line, 20, 130)) &&
          /^(?:Trustee|Fiscal Officer)$/iu.test(rangeX(line, 130, 238)))
      ) {
        section = 'township';
        if (/^Township\s+Office\s+Name|^TOWNSHIPS$/iu.test(words(full))) {
          currentUnit = null;
          currentOffice = '';
          continue;
        }
      }
      if (/^BOARDS\s+OF\s+EDUCATION$/iu.test(words(full))) {
        section = 'school';
        currentUnit = null;
        currentOffice = 'Board of Education Member';
        continue;
      }

      if (section === 'county') {
        // County office headings sit at x ~ 27 with `(4 Year Term)` or `(6 Year Term)`
        const first = line[0];
        if (first !== undefined && first.x <= 29 && /\(\d\s+Year\s+Term/iu.test(full)) {
          const officeRaw = words(full.replace(/\(.*$/u, '').replace(/–.*$/u, ''));
          if (FEDERAL_OR_STATE_OFFICE.test(officeRaw)) {
            currentOffice = '';
          } else {
            currentUnit = { kind: 'county', name: 'Columbiana' };
            currentOffice = officeRaw;
          }
          continue;
        }
        if (currentOffice === '' || currentUnit === null) continue;
        if (!/\((?:elected|appointed)/iu.test(full)) continue;
        if (/\bResigned\b/iu.test(full)) continue;

        const namePart = words((colLeft.split(',')[0] ?? '').replace(/\(.*$/u, ''));
        const holder = cleanHolder(namePart);
        if (holder === null) continue;
        const party = normalizeParty(colTerm);
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'OH', county: 'Columbiana', kind: 'county', name: 'Columbiana' },
            officeTitle: currentOffice,
            bodyName: /Commissioner/iu.test(currentOffice) ? 'Board of County Commissioners' : null,
            holder,
            party,
            selection: /\(appointed/iu.test(full) ? 'appointed' : 'elected',
            sourceUrl,
            quote: `Columbiana County | ${currentOffice} | ${holder.full}`,
            readOn,
          }),
        );
        continue;
      }

      if (section === 'muni') {
        const first = line[0];
        if (first !== undefined && first.x <= 29) {
          const heading = words(colLeft);
          if (/\bCity$/u.test(heading)) {
            currentUnit = { kind: 'city', name: normalizeUnitName(heading) };
            currentOffice = '';
            continue;
          }
          if (/\bVillage$/u.test(heading)) {
            currentUnit = { kind: 'village', name: normalizeUnitName(heading) };
            currentOffice = '';
            continue;
          }
          if (
            /^(?:Mayor|Council|Council-At-Large|President of Council|Auditor|Treasurer|Director of Law|Clerk-Treasurer|Board of Trustees of Public Affairs|Ward\s+\d)/iu.test(
              heading,
            )
          ) {
            currentOffice = words(heading.replace(/\(.*$/u, ''));
            continue;
          }
        }
        if (currentUnit === null || currentOffice === '') continue;
        const termEnd = parseTermDate(colTerm.replace(/\s+/gu, ''));
        if (termEnd === null || !isTermActive(termEnd, readOn)) continue;

        let officeTitle = currentOffice;
        let bodyName: string | null = null;
        let seat: string | null = null;
        if (/^Council/iu.test(currentOffice) || /^Ward\s+\d/iu.test(currentOffice)) {
          officeTitle =
            currentUnit.kind === 'village' ? 'Village Council Member' : 'City Council Member';
          bodyName = currentUnit.kind === 'village' ? 'Village Council' : 'City Council';
          if (/At-Large/iu.test(currentOffice)) seat = 'At Large';
          else if (/^Ward\s+\d/iu.test(currentOffice)) seat = currentOffice;
        } else if (/Board of Trustees of Public Affairs/iu.test(currentOffice)) {
          bodyName = 'Board of Trustees of Public Affairs';
        }

        // Check for explicit Vacant line (either standalone `Vacant` or `Name (Resigned) Vacant`).
        const postResignMatch = colLeft.match(/\(Resigned\)[,\s]+(.+)$/iu);
        const leadingToken = words(
          ((postResignMatch?.[1] ?? colLeft).split(',')[0] ?? '').replace(/\(.*$/u, ''),
        );
        if (isExplicitVacancyText(leadingToken)) {
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: {
                state: 'OH',
                county: 'Columbiana',
                kind: currentUnit.kind,
                name: currentUnit.name,
              },
              officeTitle,
              bodyName,
              seat,
              holder: null,
              vacant: true,
              termEnd,
              selection: 'elected',
              asOf: listAsOf,
              sourceUrl,
              quote: `${currentUnit.name} | ${officeTitle} | Vacant | Expires ${termEnd}`,
              readOn,
            }),
          );
          continue;
        }

        if (/\bResigned\b/iu.test(colLeft) && !/\((?:Appointed|Appt\.?)/iu.test(colLeft)) continue;

        // If a resigned member was replaced inline (`Name1, (Resigned), Name2, (Appt.)` or
        // `Name1 (Resigned) Name2, ...`), take the replacement name.
        let candidateStr = colLeft;
        const replMatch = candidateStr.match(/\(Resigned\)[,\s]+([^,]+)/iu);
        if (replMatch?.[1] !== undefined) {
          candidateStr = replMatch[1];
        } else if (/\bResigned\b/iu.test(candidateStr)) {
          continue;
        }
        const namePart = words((candidateStr.split(',')[0] ?? '').replace(/\(.*$/u, ''));
        const holder = cleanHolder(namePart);
        if (holder === null) continue;

        const partyMatch = colLeft.match(/[-–]\s*(Rep\.?|Dem\.?|Ind\.?)\b/iu);
        const party = normalizeParty(partyMatch?.[1]);

        rows.push(
          directoryRow({
            directory: dirKey,
            unit: {
              state: 'OH',
              county: 'Columbiana',
              kind: currentUnit.kind,
              name: currentUnit.name,
            },
            officeTitle,
            bodyName,
            seat,
            holder,
            party,
            termEnd,
            selection: /\((?:Appt|Appointed)/iu.test(colLeft) ? 'appointed' : 'elected',
            asOf: listAsOf,
            sourceUrl,
            quote: `${currentUnit.name} | ${officeTitle} | ${holder.full} | Expires ${termEnd}`,
            readOn,
          }),
        );
        continue;
      }

      if (section === 'township') {
        const twpCol = rangeX(line, 20, 130);
        const offCol = rangeX(line, 130, 238);
        const nameCol = rangeX(line, 238, 505);
        if (twpCol !== '' && /^[A-Z][A-Z .'-]+$/u.test(twpCol)) {
          currentUnit = { kind: 'township', name: normalizeUnitName(twpCol) };
        }
        if (offCol !== '') {
          currentOffice = offCol;
        }
        if (currentUnit === null || currentOffice === '') continue;
        const termEnd = parseTermDate(colTerm.replace(/\s+/gu, ''));
        if (termEnd === null || !isTermActive(termEnd, readOn)) continue;
        if (isExplicitVacancyText(nameCol.replace(/\(.*$/u, ''))) {
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: { state: 'OH', county: 'Columbiana', kind: 'township', name: currentUnit.name },
              officeTitle: currentOffice,
              bodyName: /^Trustee$/iu.test(currentOffice) ? 'Board of Township Trustees' : null,
              holder: null,
              vacant: true,
              termEnd,
              selection: 'elected',
              asOf: listAsOf,
              sourceUrl,
              quote: `${currentUnit.name} Township | ${currentOffice} | Vacant | Expires ${termEnd}`,
              readOn,
            }),
          );
          continue;
        }
        if (/\bResigned\b/iu.test(nameCol) && !/\((?:Appointed|Appt\.?)/iu.test(nameCol)) continue;
        const twpRepl = nameCol.match(/\(Resigned\)[,\s]+([^,]+)/iu);
        const twpCandidate = twpRepl?.[1] ?? nameCol;
        const holder = cleanHolder(twpCandidate.replace(/\(.*$/u, ''));
        if (holder === null) continue;

        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'OH', county: 'Columbiana', kind: 'township', name: currentUnit.name },
            officeTitle: currentOffice,
            bodyName: /^Trustee$/iu.test(currentOffice) ? 'Board of Township Trustees' : null,
            holder,
            termEnd,
            selection: /\((?:Appt|Appointed)/iu.test(nameCol) ? 'appointed' : 'elected',
            asOf: listAsOf,
            sourceUrl,
            quote: `${currentUnit.name} Township | ${currentOffice} | ${holder.full} | Expires ${termEnd}`,
            readOn,
          }),
        );
        continue;
      }

      // section === 'school'
      {
        const heading = words(colLeft);
        if (/SCHOOL\s+DISTRICT$/u.test(heading) && !/\d/u.test(heading)) {
          currentUnit = { kind: 'school_district', name: normalizeCase(heading) };
          continue;
        }
        if (currentUnit === null) continue;
        const termEnd = parseTermDate(colTerm.replace(/\s+/gu, ''));
        if (termEnd === null || !isTermActive(termEnd, readOn)) continue;

        const schoolPostResign = colLeft.match(/\(Resigned\)[,\s]+(.+)$/iu);
        const schoolLeading = words(
          ((schoolPostResign?.[1] ?? colLeft).split(',')[0] ?? '').replace(/\(.*$/u, ''),
        );
        if (isExplicitVacancyText(schoolLeading)) {
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: {
                state: 'OH',
                county: 'Columbiana',
                kind: 'school_district',
                name: currentUnit.name,
              },
              officeTitle: 'Board of Education Member',
              bodyName: 'Board of Education',
              holder: null,
              vacant: true,
              termEnd,
              selection: 'elected',
              asOf: listAsOf,
              sourceUrl,
              quote: `${currentUnit.name} | Board of Education Member | Vacant | Expires ${termEnd}`,
              readOn,
            }),
          );
          continue;
        }

        let candidateStr = colLeft;
        const replMatch = candidateStr.match(/\(Resigned\)[,\s]+([^,]+)/iu);
        if (replMatch?.[1] !== undefined) {
          candidateStr = replMatch[1];
        } else if (/\bResigned\b/iu.test(candidateStr)) {
          continue;
        }
        // Keep generational suffix (`Frank E. Shagnot, Jr., 31107...`) while stripping street address
        const parts = candidateStr.split(',').map((p) => p.trim());
        let namePart = parts[0] ?? '';
        if (parts[1] !== undefined && /^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(parts[1])) {
          namePart = `${namePart}, ${parts[1]}`;
        }
        const holder = cleanHolder(namePart);
        if (holder === null) continue;

        rows.push(
          directoryRow({
            directory: dirKey,
            unit: {
              state: 'OH',
              county: 'Columbiana',
              kind: 'school_district',
              name: currentUnit.name,
            },
            officeTitle: 'Board of Education Member',
            bodyName: 'Board of Education',
            holder,
            termEnd,
            selection: /\((?:Appt|Appointed)/iu.test(colLeft) ? 'appointed' : 'elected',
            asOf: listAsOf,
            sourceUrl,
            quote: `${currentUnit.name} | Board of Education Member | ${holder.full} | Expires ${termEnd}`,
            readOn,
          }),
        );
      }
    }
  }
  return rows;
}

/** Reads one Ohio county BOE/Auditor bulk elected-officials PDF via transient streaming. */
export async function readOhBatch23(
  ctx: RunContext,
  config: OhSourceConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, 'OH');
  if (file.kind !== 'ok') return readFailure(config.key, file);
  if (!isPdfBytes(file.bytes)) {
    return { kind: 'format', directory: config.key, url: file.finalUrl };
  }

  const pages = await pdfPageLines(file.bytes, 2);
  let rows: DirectoryRow[];
  if (config.key === SOURCE_IDS[0]) {
    rows = parseWoodLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[1]) {
    rows = parseGreeneLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[2]) {
    rows = parseSenecaLines(pages, file.finalUrl, ctx.today);
  } else {
    rows = parseColumbianaLines(pages, file.finalUrl, ctx.today);
  }

  return finalizeDirectoryRead(config.key, file.finalUrl, rows, 1);
}

/** All 4 Ohio batch 23 readers ready for local stage registration. */
export const OH_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = OH_BATCH23_CONFIGS.map((cfg) => [cfg.key, (ctx: RunContext) => readOhBatch23(ctx, cfg)]);
