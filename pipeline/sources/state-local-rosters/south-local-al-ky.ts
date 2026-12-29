// Alabama and Kentucky county, regional, fire-district, and municipal local directory parsers
// for `shape: 'south_local_directory'`.
import { load } from 'cheerio';
import { normalizeCase, rangeX, type PdfLine } from './batch23-shared.ts';
import {
  isSouthYearCurrent,
  joinPdfItems,
  parseSouthPerson,
  pushCleanRow,
  stripZeroWidth,
  type SouthParseContext,
} from './south-local-shared.ts';
import type { DirectoryRow, DirectoryUnitKind } from './types.ts';

// ---------------------------------------------------------------------------
// 1. Alabama — Cahaba Valley Fire District Board of Trustees (Shelby County)
// ---------------------------------------------------------------------------

export function parseAlCahabaValleyFireBoard(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('li').each((_i, el) => {
    const text = stripZeroWidth($(el).text());
    const match =
      /^(Board\s+President|Vice\s+President|Secretary\s*\/\s*Treasurer|Secretary|Treasurer|Board\s+Member)\s+(Place\s+\d+)\s+(.+)$/iu.exec(
        text,
      );
    if (!match) return;
    const rawRole = stripZeroWidth(match[1] ?? '');
    const seat = stripZeroWidth(match[2] ?? '');
    const holder = parseSouthPerson(match[3] ?? '');
    if (holder === null) return;

    const role = /^board\s+member$/iu.test(rawRole) ? null : rawRole;
    pushCleanRow(rows, seen, ctx, {
      unit: {
        state: 'AL',
        kind: 'special_district',
        name: 'Cahaba Valley Fire District',
        county: 'Shelby',
      },
      officeTitle: 'Board of Trustees',
      bodyName: 'Board of Trustees',
      seat,
      role,
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 2. Alabama — Jefferson County Constables PDF (Page 5 clean table ONLY)
// ---------------------------------------------------------------------------

export function parseAlJeffersonConstablesPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    // Only parse the clean vector-text table (Page 5), where DISTRICT is at x >= 450 and NAME is
    // at x >= 600. Never read the scanned OCR table on Page 6 (which has DISTRICT around x ~ 79
    // plus phone and email columns).
    const hasCleanHeader = page.some((line) => {
      const distHdr = rangeX(line, 450, 610);
      const nameHdr = rangeX(line, 610, 900);
      return /^DISTRICT$/iu.test(distHdr) && /^NAME$/iu.test(nameHdr);
    });
    if (!hasCleanHeader) continue;

    for (const line of page) {
      const distText = rangeX(line, 450, 610);
      if (!/^\d{1,3}$/u.test(distText)) continue;
      const nameItems = line.filter((it) => it.x >= 610 && it.x <= 920);
      const rawName = joinPdfItems(nameItems);
      const holder = parseSouthPerson(rawName);
      if (holder === null) continue;

      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'AL',
          kind: 'county',
          name: 'Jefferson County',
          county: 'Jefferson',
        },
        officeTitle: 'Constable',
        seat: `District ${distText}`,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 3. Alabama — West Alabama Regional Commission (WARC) 7-County Directory PDF
// ---------------------------------------------------------------------------

const WARC_COUNTIES = new Set([
  'bibb',
  'fayette',
  'greene',
  'hale',
  'lamar',
  'pickens',
  'tuscaloosa',
]);

const WARC_SKIP_BODY_LINE_RE =
  /(?:^\([ORCF]\)|\(FAX\)|\bP\.?\s*O\.?\s*Box\b|@|https?:\/\/|www\.|\bAL\s+\d{5}\b|\d{3}\/\d{3}-\d{4}|\(\d{3}\)\s*\d{3}|Office\s+Hours|Meetings?:|Pop\.\s*[\d,]|West\s+Alabama\s+Regional\s+Commission|The\s+(?:County\s+Commission\s+)?[Cc]hairman|Note:|No\s+update\s+available|\b\d{2,5}\s+[A-Za-z])/iu;

type WarcSectionMode =
  'none' | 'county_chair' | 'county_commission' | 'probate_judge' | 'sheriff' | 'mayor' | 'council';

export function parseAlWarcRegionalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let mode: WarcSectionMode = 'none';
  let skipUnit = false;
  let startedSections = false;

  for (const page of pages) {
    if (page.length === 0) continue;
    const pageJoined = page.map((l) => joinPdfItems(l)).join('\n');

    // Skip front matter (cover, board of directors, CEO summary, table of contents) until the
    // first actual county profile (which includes "Pop." or "County Commission" below the title).
    const firstLineText = joinPdfItems(page[0] ?? []);
    if (
      /^(?:Table\s+of\s+Contents|West\s+Alabama|WARC\s+20\d\d)/iu.test(firstLineText) ||
      page.length <= 2
    ) {
      continue;
    }

    // Detect centered county or municipal page header.
    const firstLineMinX = page[0]?.[0]?.x ?? 0;
    const countyHeader =
      firstLineMinX >= 170 ? /^([A-Z][A-Z ]+?)\s+COUNTY$/u.exec(firstLineText) : null;
    const muniHeader =
      firstLineMinX >= 170 ? /^(CITY|TOWN)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(firstLineText) : null;

    if (countyHeader !== null) {
      const cName = normalizeCase(countyHeader[1] ?? '');
      if (WARC_COUNTIES.has(cName.toLowerCase())) {
        startedSections = true;
        currentCounty = cName;
        currentUnit = { kind: 'county', name: `${cName} County` };
        mode = 'none';
        skipUnit = false;
      }
    } else if (muniHeader !== null && startedSections && currentCounty !== null) {
      const kind: DirectoryUnitKind =
        (muniHeader[1] ?? '').toUpperCase() === 'CITY' ? 'city' : 'town';
      const muniName = normalizeCase(muniHeader[2] ?? '');
      currentUnit = { kind, name: muniName };
      mode = 'none';
      // Hold municipalities with explicit "No update available" notices (e.g. McMullen, Memphis).
      skipUnit = /No\s+update\s+available/iu.test(pageJoined);
    }

    if (!startedSections || currentCounty === null || currentUnit === null || skipUnit) continue;

    for (let li = 0; li < page.length; li += 1) {
      const line = page[li];
      if (!line || line.length === 0) continue;
      if (li === 0 && (countyHeader !== null || muniHeader !== null)) continue;

      const leftText = joinPdfItems(line.filter((it) => it.x < 140));
      const rightText = joinPdfItems(line.filter((it) => it.x >= 140));

      // Detect left-column section headings (x ~ 72).
      if (
        leftText !== '' &&
        !/^(?:\d{1,2}|At[- ]?Large|Place\s+\d+|District\s+\d+)$/iu.test(leftText)
      ) {
        if (/^County\s+Commission\s+Chair(?:man|person)?$/iu.test(leftText)) {
          mode = 'county_chair';
        } else if (
          /^(?:[A-Za-z]+\s+)?County\s+Commission$/iu.test(leftText) ||
          /^Board\s+of\s+Commissioners$/iu.test(leftText)
        ) {
          mode = 'county_commission';
        } else if (/^Probate\s+Judge$/iu.test(leftText)) {
          mode = 'probate_judge';
        } else if (/^Sheriff$/iu.test(leftText)) {
          mode = 'sheriff';
        } else if (/^Mayor$/iu.test(leftText)) {
          mode = 'mayor';
        } else if (/^(?:City|Town)\s+Council$/iu.test(leftText) || /^Council$/iu.test(leftText)) {
          mode = 'council';
        } else {
          // Any other heading (County Administrator, County Engineer, Emergency Management,
          // City Clerk, Town Clerk, Police Chief, etc.) immediately closes elected capture.
          mode = 'none';
        }
        continue;
      }

      if (mode === 'none' || rightText === '') continue;
      if (WARC_SKIP_BODY_LINE_RE.test(rightText)) continue;

      // Extract role suffix if present (e.g., "Rodney Stabler, Chairman", "Daniel Sims, Mayor").
      let role: string | null = null;
      if (/,\s*Mayor\s+Pro\s+Tem(?:pore)?$/iu.test(rightText)) role = 'Mayor Pro Tem';
      else if (/,\s*Council\s+President$/iu.test(rightText)) role = 'President';
      else if (/,\s*Chair(?:man|woman|person)?$/iu.test(rightText)) role = 'Chair';
      else if (/,\s*Vice[- ]?Chair(?:man|woman|person)?$/iu.test(rightText)) role = 'Vice Chair';

      const holder = parseSouthPerson(rightText);
      if (holder === null) continue;

      if (currentUnit.kind === 'county') {
        if (mode === 'county_chair') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'AL', kind: 'county', name: currentUnit.name, county: currentCounty },
            officeTitle: 'County Commission',
            bodyName: 'County Commission',
            role: 'Chair',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          mode = 'none';
        } else if (mode === 'county_commission') {
          if (leftText === '') continue; // Commission members in WARC always carry a district number on the left.
          const seat = /^\d{1,2}$/u.test(leftText) ? `District ${leftText}` : leftText;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'AL', kind: 'county', name: currentUnit.name, county: currentCounty },
            officeTitle: 'County Commission',
            bodyName: 'County Commission',
            seat,
            role,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (mode === 'probate_judge') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'AL', kind: 'county', name: currentUnit.name, county: currentCounty },
            officeTitle: 'Probate Judge',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          mode = 'none';
        } else if (mode === 'sheriff') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'AL', kind: 'county', name: currentUnit.name, county: currentCounty },
            officeTitle: 'Sheriff',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          mode = 'none';
        }
      } else {
        if (mode === 'mayor') {
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'AL',
              kind: currentUnit.kind,
              name: currentUnit.name,
              county: currentCounty,
            },
            officeTitle: 'Mayor',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          mode = 'none';
        } else if (mode === 'council') {
          // Municipal council lines carry a district/place number in leftText (x ~ 94) or At-Large.
          if (leftText === '') continue;
          const seat = /^\d{1,2}$/u.test(leftText) ? `Place ${leftText}` : leftText;
          const bodyName = currentUnit.kind === 'city' ? 'City Council' : 'Town Council';
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'AL',
              kind: currentUnit.kind,
              name: currentUnit.name,
              county: currentCounty,
            },
            officeTitle: bodyName,
            bodyName,
            seat,
            role,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 4. Kentucky — Boone County Elected Officials PDF (with EXPIRES year filter)
// ---------------------------------------------------------------------------

const KY_BOONE_SKIP_OFFICE_RE =
  /^(?:U\.?S\.?\s+|KY\s+|KENTUCKY\s+|GOVERNOR|LT\.?\s*GOVERNOR|SECRETARY\s+OF\s+STATE|ATTORNEY\s+GENERAL|AUDITOR|STATE\s+TREASURER|COMMISSIONER\s+OF\s+AGRICULTURE|SUPREME\s+COURT|COURT\s+OF\s+APPEALS|COMMONWEALTH)/iu;

export function parseKyBooneLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const line of page) {
      const officeRaw = joinPdfItems(line.filter((it) => it.x < 190));
      const officialRaw = joinPdfItems(line.filter((it) => it.x >= 190 && it.x < 370));
      const expiresRaw = joinPdfItems(line.filter((it) => it.x >= 710));

      if (officeRaw === '' || officialRaw === '' || /^OFFICE$/iu.test(officeRaw)) continue;
      if (KY_BOONE_SKIP_OFFICE_RE.test(officeRaw)) continue;

      const yearMatch = /\b(20\d{2})\b/u.exec(expiresRaw);
      if (!yearMatch) continue;
      const expireYear = Number(yearMatch[1]);
      if (!isSouthYearCurrent(expireYear, ctx.readOn)) continue;

      const holder = parseSouthPerson(officialRaw);
      if (holder === null) continue;

      const termEnd = `${String(expireYear)}-12-31`;
      const officeClean = officeRaw.replace(/\*+$/u, '').trim();

      // Classify Boone County local units.
      const muniMatch =
        /^(FLORENCE|WALTON|UNION)\s+(MAYOR|CITY\s+COUNCIL|CITY\s+COMMISSIONER)$/iu.exec(
          officeClean,
        );
      if (muniMatch) {
        const muniName = normalizeCase(muniMatch[1] ?? '');
        const rawTitle = muniMatch[2] ?? '';
        const officeTitle = /MAYOR/iu.test(rawTitle)
          ? 'Mayor'
          : /COMMISSIONER/iu.test(rawTitle)
            ? 'City Commission'
            : 'City Council';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'KY', kind: 'city', name: muniName, county: 'Boone' },
          officeTitle,
          bodyName: officeTitle === 'Mayor' ? null : officeTitle,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      const booneSchool = /^BOONE\s+COUNTY\s+SCHOOL\s+BOARD\s+DIVISION\s+(\d+)$/iu.exec(
        officeClean,
      );
      if (booneSchool) {
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'KY',
            kind: 'school_district',
            name: 'Boone County Schools',
            county: 'Boone',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: `Division ${booneSchool[1] ?? ''}`,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      if (/^WALTON\s+VERONA\s+IND\.?\s+SCHOOL\s+DISTRICT$/iu.test(officeClean)) {
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'KY',
            kind: 'school_district',
            name: 'Walton-Verona Independent Schools',
            county: 'Boone',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      if (/^Boone\s+Co\.?\s+Conservation\s+District/iu.test(officeClean)) {
        let role: string | null = null;
        if (/\(Vice\s+Chair(?:man|person)?\)/iu.test(officialRaw)) role = 'Vice Chair';
        else if (/\(Chair(?:man|person)?\)/iu.test(officialRaw)) role = 'Chair';
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'KY',
            kind: 'special_district',
            name: 'Boone County Conservation District',
            county: 'Boone',
          },
          officeTitle: 'Conservation District Supervisor',
          bodyName: 'Conservation District Board',
          role,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      // Boone County elected offices (skip Circuit/District/Family Judges handled separately or keep county row officers).
      const countyOfficeTitle = normalizeKyCountyOffice(officeClean);
      if (countyOfficeTitle !== null) {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'KY', kind: 'county', name: 'Boone County', county: 'Boone' },
          officeTitle: countyOfficeTitle.title,
          bodyName: countyOfficeTitle.bodyName,
          seat: countyOfficeTitle.seat,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  }

  return rows;
}

function normalizeKyCountyOffice(raw: string): {
  readonly title: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
} | null {
  const t = stripZeroWidth(raw);
  if (/^County\s+Judge\s*\/\s*Executive$/iu.test(t)) {
    return { title: 'County Judge/Executive', bodyName: null, seat: null };
  }
  if (/^County\s+Attorney$/iu.test(t)) {
    return { title: 'County Attorney', bodyName: null, seat: null };
  }
  if (/^County\s+(?:Court\s+)?Clerk$/iu.test(t)) {
    return { title: 'County Clerk', bodyName: null, seat: null };
  }
  if (/^Circuit\s+(?:Court\s+)?Clerk$/iu.test(t)) {
    return { title: 'Circuit Court Clerk', bodyName: null, seat: null };
  }
  if (/^Sheriff$/iu.test(t)) {
    return { title: 'Sheriff', bodyName: null, seat: null };
  }
  if (/^Jailer$/iu.test(t)) {
    return { title: 'Jailer', bodyName: null, seat: null };
  }
  if (/^Coroner$/iu.test(t)) {
    return { title: 'Coroner', bodyName: null, seat: null };
  }
  if (/^(?:Property\s+Valuation\s+Admin(?:istrator)?|PVA)$/iu.test(t)) {
    return { title: 'Property Valuation Administrator', bodyName: null, seat: null };
  }
  if (/^(?:County\s+)?Surveyor$/iu.test(t)) {
    return { title: 'County Surveyor', bodyName: null, seat: null };
  }
  const constMatch = /^Constable(?:[\s—–-]+(?:District|Dist\.?)?\s*(\d+))?$/iu.exec(t);
  if (constMatch) {
    return {
      title: 'Constable',
      bodyName: null,
      seat: constMatch[1] ? `District ${constMatch[1]}` : null,
    };
  }
  const magMatch =
    /^(?:Magistrate|Justice\s+of\s+the\s+Peace|County\s+Commissioner|Commissioner)(?:[\s—–-]+(?:District|Dist\.?)?\s*(\d+))?$/iu.exec(
      t,
    );
  if (magMatch) {
    const isComm = /Commissioner/iu.test(t);
    return {
      title: isComm ? 'County Commission' : 'Fiscal Court',
      bodyName: isComm ? 'County Commission' : 'Fiscal Court',
      seat: magMatch[1] ? `District ${magMatch[1]}` : null,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 5. Kentucky — Pennyrile Area Development District 9-County Directory PDF
// ---------------------------------------------------------------------------

const PENNYRILE_COUNTIES = new Set([
  'caldwell',
  'christian',
  'crittenden',
  'hopkins',
  'livingston',
  'lyon',
  'muhlenberg',
  'todd',
  'trigg',
]);

const PENNYRILE_SCHOOL_COUNTY: Readonly<Record<string, string>> = {
  'caldwell county school district': 'Caldwell',
  'christian county school district': 'Christian',
  'crittenden county school district': 'Crittenden',
  'dawson springs independent schools': 'Hopkins',
  'hopkins county school district': 'Hopkins',
  'livingston county school district': 'Livingston',
  'lyon county school district': 'Lyon',
  'muhlenberg county school district': 'Muhlenberg',
  'todd county school district': 'Todd',
  'trigg county school district': 'Trigg',
};

const PENNYRILE_STOP_SECTION_RE =
  /\b(?:SENIOR\s+CITIZENS|CHAMBERS?\s+OF\s+COMMERCE|NEWSPAPERS|LIBRARIES|RADIO\s+STATIONS|FEDERAL\s+OFFICIALS|STATE\s+OFFICIALS|CONGRESSIONAL|LEGISLATIVE|GENERAL\s+ASSEMBLY|KENTUCKY\s+(?:SENATE|HOUSE|EXECUTIVE|CONSTITUTIONAL)|STATE\s+(?:SENAT(?:E|ORS?)|REPRESENTATIVES?|LEGISLAT(?:URE|ORS?)|OFFICERS?|EXECUTIVE)|GOVERNOR|LT\.?\s+GOVERNOR|LIEUTENANT\s+GOVERNOR|UNITED\s+STATES\s+(?:SENAT(?:E|ORS?)|CONGRESS|HOUSE)|U\.?S\.?\s+(?:SENAT(?:E|ORS?)|CONGRESS|REPRESENTATIVES?)|PENNYRILE\s+AREA\s+DEVELOPMENT|PADD\s+STAFF|JUDICIAL)\b/iu;

function pennyrilePdfCarriesEditionYear(
  pages: readonly (readonly PdfLine[])[],
  minYear: number,
): boolean {
  let sawExplicitEdition = false;
  let maxExplicitEdition = 0;
  let maxAnyYear = 0;

  for (const page of pages) {
    for (const line of page) {
      const text = joinPdfItems(line);
      if (text === '') continue;
      for (const m of text.matchAll(/\b(20\d{2})\s+Local\s+Officials\s+Directory\b/giu)) {
        sawExplicitEdition = true;
        maxExplicitEdition = Math.max(maxExplicitEdition, Number(m[1]));
      }
      for (const m of text.matchAll(/\b(20\d{2})\b/gu)) {
        const yr = Number(m[1]);
        if (yr <= minYear + 10) maxAnyYear = Math.max(maxAnyYear, yr);
      }
    }
  }

  if (sawExplicitEdition) return maxExplicitEdition >= minYear;
  return maxAnyYear >= minYear;
}

export function parseKyPennyrileRegionalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const readYear = Number(ctx.readOn.slice(0, 4));
  if (readYear >= 2027 && !pennyrilePdfCarriesEditionYear(pages, readYear)) {
    return [];
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let currentCity: string | null = null;
  let pageKind: 'none' | 'county' | 'city' | 'schools' = 'none';
  let subMode: 'none' | 'county_officials' | 'fiscal_court' | 'city_officials' | 'city_council' =
    'none';

  for (const page of pages) {
    if (page.length === 0) continue;
    const headerLines = page.slice(0, 4).map((l) => joinPdfItems(l));
    const headerJoined = headerLines.join('\n');
    const topTitleJoined = headerLines.slice(0, 2).join('\n');

    // Stop or skip dedicated non-elected or state/federal back-matter pages (do not skip a
    // county/city page whose lower body transitions into a General Assembly section).
    if (PENNYRILE_STOP_SECTION_RE.test(topTitleJoined)) {
      pageKind = 'none';
      subMode = 'none';
      continue;
    }

    if (/\bSCHOOL\s+DISTRICTS\b/iu.test(headerJoined)) {
      pageKind = 'schools';
      subMode = 'none';
      let currentDistrict: string | null = null;
      let districtCounty = ctx.county;

      for (const line of page) {
        const left = joinPdfItems(line.filter((it) => it.x < 195));
        const right = joinPdfItems(line.filter((it) => it.x >= 195));
        if (/(?:School\s+District|Independent\s+Schools)$/iu.test(left)) {
          currentDistrict = left;
          districtCounty = PENNYRILE_SCHOOL_COUNTY[left.toLowerCase()] ?? ctx.county;
        }
        if (currentDistrict === null || right === '' || /^Board\s+Members/iu.test(right)) continue;

        const seatMatch = /\((\d+)\)\s*$/u.exec(right);
        const namePart = right.replace(/\(\d+\)\s*$/u, '').trim();
        const holder = parseSouthPerson(namePart);
        if (holder === null) continue;

        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'KY',
            kind: 'school_district',
            name: currentDistrict,
            county: districtCounty,
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: seatMatch ? `District ${seatMatch[1] ?? ''}` : null,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
      continue;
    }

    // Detect county or city page title (allow both ALL-CAPS and mixed-case county names like "Trigg County").
    let matchedNewPage = false;
    for (const h of headerLines) {
      const cMatch = /^([A-Za-z][A-Za-z ]+?)\s+COUNTY$/iu.exec(h);
      if (cMatch && PENNYRILE_COUNTIES.has((cMatch[1] ?? '').toLowerCase())) {
        currentCounty = normalizeCase(cMatch[1] ?? '');
        currentCity = null;
        pageKind = 'county';
        subMode = 'none';
        matchedNewPage = true;
        break;
      }
      const mMatch = /^City\s+of\s+([A-Za-z .'-]+)$/iu.exec(h);
      if (mMatch && currentCounty !== null) {
        currentCity = stripZeroWidth(mMatch[1] ?? '');
        pageKind = 'city';
        subMode = 'none';
        matchedNewPage = true;
        break;
      }
    }

    // Some county fiscal court / magistrate rosters spill onto the next page without repeating the
    // county title; keep `pageKind === 'county'` when continuing.
    if (!matchedNewPage && pageKind !== 'county' && pageKind !== 'city') continue;
    if (currentCounty === null) continue;

    for (const line of page) {
      const full = joinPdfItems(line);
      if (
        full === '' ||
        /^\d{1,3}$/u.test(full) ||
        /^20\d\d\s+Local\s+Officials\s+Directory$/iu.test(full)
      ) {
        continue;
      }

      if (/^County\s+Officials$/iu.test(full)) {
        subMode = 'county_officials';
        continue;
      }
      if (/^(?:Fiscal\s+Court|Magistrates|Commissioners):?$/iu.test(full)) {
        subMode = 'fiscal_court';
        continue;
      }
      if (/^Officials\s+and\s+Department\s+Heads$/iu.test(full)) {
        subMode = 'city_officials';
        continue;
      }
      if (/^(?:City\s+Council|City\s+Commission|Council\s+Members|Commissioners):?$/iu.test(full)) {
        subMode = 'city_council';
        continue;
      }
      if (PENNYRILE_STOP_SECTION_RE.test(full)) {
        subMode = 'none';
        continue;
      }
      if (/^(?:Regular\s+Meetings|Office\s+Hours|Population|Email:)/iu.test(full)) continue;

      if (pageKind === 'county') {
        if (subMode === 'county_officials') {
          const left = joinPdfItems(line.filter((it) => it.x < 140));
          const mid = joinPdfItems(line.filter((it) => it.x >= 140 && it.x < 285));
          const normalized = normalizeKyCountyOffice(left);
          if (normalized === null || mid === '') continue;
          const holder = parseSouthPerson(mid);
          if (holder === null) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'KY',
              kind: 'county',
              name: `${currentCounty} County`,
              county: currentCounty,
            },
            officeTitle: normalized.title,
            bodyName: normalized.bodyName,
            seat: normalized.seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (subMode === 'fiscal_court') {
          // Magistrates / Commissioners: name in left column (x < 165), optionally preceded by district #.
          const left = joinPdfItems(line.filter((it) => it.x < 165));
          if (left === '' || /Meetings?:|Regular|Court/iu.test(left)) continue;
          const distLead = /^(?:District\s*|Dist\.?\s*|#)?(\d+)\s+(.+)$/iu.exec(left);
          const distTrail =
            /^(.+?)\s*(?:[-–—,]?\s*(?:District|Dist\.?)\s*(\d+)|\(#?(\d+)\))$/iu.exec(left);
          const seat = distLead
            ? `District ${distLead[1] ?? ''}`
            : distTrail
              ? `District ${distTrail[2] ?? distTrail[3] ?? ''}`
              : null;
          const rawName = distLead ? (distLead[2] ?? '') : distTrail ? (distTrail[1] ?? '') : left;
          const holder = parseSouthPerson(rawName);
          if (holder === null) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'KY',
              kind: 'county',
              name: `${currentCounty} County`,
              county: currentCounty,
            },
            officeTitle: 'Fiscal Court',
            bodyName: 'Fiscal Court',
            seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      } else if (pageKind === 'city' && currentCity !== null) {
        if (subMode === 'city_officials') {
          const left = joinPdfItems(line.filter((it) => it.x < 140));
          const mid = joinPdfItems(line.filter((it) => it.x >= 140 && it.x < 285));
          if (!/^Mayor$/iu.test(left) || mid === '') continue;
          const holder = parseSouthPerson(mid);
          if (holder === null) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'KY', kind: 'city', name: currentCity, county: currentCounty },
            officeTitle: 'Mayor',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (subMode === 'city_council') {
          // Council member name is strictly in the left column (x < 145); address & phone are >= 145.
          const left = joinPdfItems(line.filter((it) => it.x < 145));
          if (
            left === '' ||
            /^Council\s+Members/iu.test(left) ||
            /^Regular\s+Meetings/iu.test(left)
          ) {
            continue;
          }
          const wardMatch = /^(.+?)\s*\((?:Ward|Dist\.?)\s*(\d+)\)$/iu.exec(left);
          const holder = parseSouthPerson(wardMatch ? (wardMatch[1] ?? '') : left);
          if (holder === null) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'KY', kind: 'city', name: currentCity, county: currentCounty },
            officeTitle: 'City Council',
            bodyName: 'City Council',
            seat: wardMatch ? `Ward ${wardMatch[2] ?? ''}` : null,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 6. Kentucky — Hopkins County City Mayors HTML
// ---------------------------------------------------------------------------

export function parseKyHopkinsCityMayors(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h2, h3').each((_i, el) => {
    const heading = stripZeroWidth($(el).text());
    const nextP = $(el).next('p');
    const strongText = stripZeroWidth(nextP.find('strong, b').first().text());
    const isMayorHeading = /\bMayor$/iu.test(heading) || /^The\s+Honorable\b/iu.test(strongText);
    if (!isMayorHeading) return;
    const city = heading.replace(/\s+Mayor$/iu, '').trim();
    const firstLine = stripZeroWidth(
      load((nextP.html() ?? '').replace(/<br\s*\/?>/giu, '\n'))
        .text()
        .split('\n')[0] ?? '',
    );
    const holder = parseSouthPerson(strongText || firstLine);
    if (city === '' || holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'KY', kind: 'city', name: city, county: 'Hopkins' },
      officeTitle: 'Mayor',
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 7. Kentucky — Big Sandy ADD County Directories (Pike & Floyd Counties HTML)
// ---------------------------------------------------------------------------

const BIG_SANDY_CITY_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Pike: {
    'coal run village': 'Coal Run Village',
    'elkhorn city': 'Elkhorn City',
    pikeville: 'Pikeville',
  },
  Floyd: {
    allen: 'Allen',
    martin: 'Martin',
    prestonsburg: 'Prestonsburg',
    wayland: 'Wayland',
    wheelwright: 'Wheelwright',
  },
};

export function parseKyBigSandyCountyDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const cities = BIG_SANDY_CITY_NAMES[ctx.county] ?? {};

  $('table').each((_ti, table) => {
    // Identify section heading from table aria-label, Elementor tab title, or preceding heading.
    let sectionTitle = stripZeroWidth($(table).attr('aria-label') ?? '');
    if (sectionTitle === '') {
      const tabPanel = $(table).closest('.elementor-tab-content, [role="tabpanel"]');
      if (tabPanel.length > 0) {
        sectionTitle = stripZeroWidth(tabPanel.prev('.elementor-tab-title').text());
      }
    }
    if (sectionTitle === '') {
      let node = $(table).prev();
      for (let step = 0; step < 5 && node.length > 0 && sectionTitle === ''; step += 1) {
        const t = stripZeroWidth(node.text());
        if (t !== '' && t.length <= 60) sectionTitle = t;
        node = node.prev();
      }
    }
    if (sectionTitle === '') {
      const heading = $(table).closest('div, section').find('h2, h3, h4, strong').first().text();
      sectionTitle = stripZeroWidth(heading);
    }

    const sectionLower = sectionTitle.toLowerCase();
    const isCounty = sectionLower.includes(`${ctx.county.toLowerCase()} county`);
    let matchedCity: string | null = null;
    if (!isCounty) {
      for (const [key, canon] of Object.entries(cities)) {
        if (sectionLower.includes(key)) {
          matchedCity = canon;
          break;
        }
      }
    }
    if (!isCounty && matchedCity === null) return;

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('th, td')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 2) return;
        const titleCell = cells[0] ?? '';
        const nameCell = cells[1] ?? '';
        if (/^Title$/iu.test(titleCell) || nameCell === '') return;

        const holder = parseSouthPerson(nameCell);
        if (holder === null) return;

        if (isCounty) {
          const normalized = normalizeKyCountyOffice(titleCell);
          if (normalized === null) return;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'KY', kind: 'county', name: `${ctx.county} County`, county: ctx.county },
            officeTitle: normalized.title,
            bodyName: normalized.bodyName,
            seat: normalized.seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (matchedCity !== null) {
          let officeTitle: string | null = null;
          let bodyName: string | null = null;
          if (/^Mayor$/iu.test(titleCell)) {
            officeTitle = 'Mayor';
          } else if (/^City\s+Commissioner$/iu.test(titleCell)) {
            officeTitle = 'City Commission';
            bodyName = 'City Commission';
          } else if (/^(?:City\s+)?Council\s*Member$/iu.test(titleCell)) {
            officeTitle = 'City Council';
            bodyName = 'City Council';
          }
          if (officeTitle === null) return;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'KY', kind: 'city', name: matchedCity, county: ctx.county },
            officeTitle,
            bodyName,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      });
  });

  return rows;
}
