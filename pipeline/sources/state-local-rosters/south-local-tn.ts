// Tennessee county, municipal, constable, and school-board local directory parsers
// for `shape: 'south_local_directory'`.
import { load } from 'cheerio';
import { normalizeCase, type PdfLine } from './batch23-shared.ts';
import {
  isSouthYearCurrent,
  joinPdfItems,
  lastDayOfMonth,
  parseSouthPerson,
  pushCleanRow,
  SOUTH_MONTH_INDEX,
  stripZeroWidth,
  type SouthParseContext,
} from './south-local-shared.ts';
import { isTermEndBeyondReaderFloor, type DirectoryRow, type DirectoryUnitKind } from './types.ts';

const TN_SKIP_SECTION_RE =
  /^(?:federal|state(?:\s+officials|\s+senate|\s+house|\s+executive|\s+party)?|u\.?s\.?\s+|congress|misc\.?\s+elected|party\s+(?:executive|headquarters)|election\s+commission|welcome!|pastor\s+wright|our\s+team|chambers?\s+of\s+commerce)/iu;

function normalizeTnCountyOffice(raw: string): {
  readonly kind: 'county' | 'school_district';
  readonly title: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
} | null {
  const t = stripZeroWidth(raw)
    .replace(/\bDistritct\b/giu, 'District')
    .replace(/\bDistrct\b/giu, 'District')
    .replace(/\bCommssion\b/giu, 'Commission')
    .replace(/\bPostion\b/giu, 'Position');

  if (
    /\b(?:clerk\s*(?:&|and)\s*master|administrator\s+of\s+elections|director\s+of\s+schools|superintendent\s+of\s+schools|deputy\s+trustee|archives|planning\s+commission|solid\s+waste|911|ema\b|ems\b|veterans|tourism|county\s+attorney)\b/iu.test(
      t,
    )
  ) {
    return null;
  }

  if (/^(?:county\s+)?(?:mayor|executive)$/iu.test(t)) {
    return { kind: 'county', title: 'County Mayor', bodyName: null, seat: null };
  }
  if (/^(?:property\s+assessor|assessor\s+of\s+property|assessor)$/iu.test(t)) {
    return { kind: 'county', title: 'Assessor of Property', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?trustee$/iu.test(t)) {
    return { kind: 'county', title: 'Trustee', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?sheriff$/iu.test(t)) {
    return { kind: 'county', title: 'Sheriff', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?circuit\s+(?:court\s+)?clerk$/iu.test(t)) {
    return { kind: 'county', title: 'Circuit Court Clerk', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?criminal\s+court\s+clerk$/iu.test(t)) {
    return { kind: 'county', title: 'Criminal Court Clerk', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?juvenile\s+court\s+clerk$/iu.test(t)) {
    return { kind: 'county', title: 'Juvenile Court Clerk', bodyName: null, seat: null };
  }
  if (/^(?:county\s+)?(?:court\s+)?clerk$/iu.test(t)) {
    return { kind: 'county', title: 'County Clerk', bodyName: null, seat: null };
  }
  if (/^register(?:\s+of\s+deeds)?$/iu.test(t)) {
    return { kind: 'county', title: 'Register of Deeds', bodyName: null, seat: null };
  }
  if (
    /^(?:highway\s+superintendent|road\s+superintendent|road\s+supervisor|superintendent\s+of\s+roads|chief\s+administrative\s+officer\s+of\s+highway)$/iu.test(
      t,
    )
  ) {
    return { kind: 'county', title: 'Highway Superintendent', bodyName: null, seat: null };
  }
  if (/^general\s+sessions\b.*judge\b|^juvenile\s+(?:court\s+)?judge\b/iu.test(t)) {
    const partMatch = /(?:Part|Div\.?|Division)\s*([IVX\d]+)/iu.exec(t);
    const isJuv = /juvenile/iu.test(t) && !/general\s+sessions/iu.test(t);
    return {
      kind: 'county',
      title: isJuv ? 'Juvenile Court Judge' : 'General Sessions Judge',
      bodyName: null,
      seat: partMatch ? `Part ${partMatch[1] ?? ''}` : null,
    };
  }
  if (
    /^(?:district\s+attorney\s+general|public\s+defender|circuit\s+court\s+judge|criminal\s+court\s+judge|chancellor)/iu.test(
      t,
    )
  ) {
    return null; // Multi-county judicial district offices, not county-only rows.
  }

  const roadBoard =
    /^(?:road\s+(?:board|commission(?:er)?)|supervisors?\s+of\s+roads)(?:.*?(\d+))?/iu.exec(t);
  if (roadBoard) {
    return {
      kind: 'county',
      title: 'Road Board',
      bodyName: 'Road Board',
      seat: roadBoard[1] ? `District ${roadBoard[1]}` : null,
    };
  }

  const constable =
    /^(?:county\s+)?constable(?:\s*[-,:]?\s*(?:(district|dist\.?|zone)\s*(\d+)|(\d+)(?:st|nd|rd|th)?\s*(?:district|dist\.?|zone)))?/iu.exec(
      t,
    );
  if (constable) {
    const num = constable[2] ?? constable[3];
    const kindWord = constable[1] && /zone/iu.test(constable[1]) ? 'Zone' : 'District';
    return {
      kind: 'county',
      title: 'Constable',
      bodyName: null,
      seat: num ? `${kindWord} ${num}` : null,
    };
  }

  const comm =
    /^(?:county\s+)?commission(?:er)?(?:\s*[-,:]?\s*(?:(district|dist\.?|zone)\s*(\d+)(?:\s*(?:seat|pos(?:ition)?)\s*([A-Z\d]+))?|(\d+)(?:st|nd|rd|th)?\s*(?:district|dist\.?|zone)))?/iu.exec(
      t,
    );
  if (comm) {
    const num = comm[2] ?? comm[4];
    const seatSub = comm[3] ? ` Seat ${comm[3]}` : '';
    return {
      kind: 'county',
      title: 'County Commission',
      bodyName: 'County Commission',
      seat: num ? `District ${num}${seatSub}` : null,
    };
  }

  const boe =
    /^(?:(?:county\s+)?(?:school\s+board|board\s+of\s+education)(?:\s+member)?)(?:\s*[-,:]?\s*(?:(district|dist\.?|zone|position)\s*([A-Z\d/]+)|(\d+)(?:st|nd|rd|th)?\s*(?:district|dist\.?|zone)))?/iu.exec(
      t,
    );
  if (boe) {
    const num = boe[2] ?? boe[3];
    const kindWord =
      boe[1] && /zone/iu.test(boe[1])
        ? 'Zone'
        : boe[1] && /position/iu.test(boe[1])
          ? 'Position'
          : 'District';
    return {
      kind: 'school_district',
      title: 'Board of Education',
      bodyName: 'Board of Education',
      seat: num ? `${kindWord} ${num}` : null,
    };
  }

  return null;
}

function tnSchoolName(county: string): string {
  return `${county} County Schools`;
}

function parseTnTermEndYear(raw: string): number | null {
  const t = stripZeroWidth(raw);
  // Handle typo like "8/20/30" -> 2030 or "082028" -> 2028
  const compact = /\b(?:0?[1-9]|1[0-2])(20\d{2})\b/u.exec(t);
  if (compact) return Number(compact[1]);
  const slashTypo = /\b\d{1,2}\/\d{1,2}\/(2\d|3\d)\b/u.exec(t);
  if (slashTypo) return 2000 + Number(slashTypo[1]);
  const years = [...t.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  return years.length > 0 ? (years.at(-1) ?? null) : null;
}

// ---------------------------------------------------------------------------
// 1. TN Sullivan County (`scelect.org/electedofficials.html`)
// ---------------------------------------------------------------------------

export function parseTnSullivanLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const rawText =
    $('body')
      .html()
      ?.replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ') ?? '';

  // Fix known line concatenations in Sullivan's HTML.
  const lines = rawText
    .replace(/(\(TERM\s+EXPIRES\s+\d{4}\))([A-Z])/gu, '$1\n$2')
    .replace(/(DISTRICT\s+\d+)\s+([A-Z]{2,}\s+[A-Z]\.?\s+[A-Z]{2,}\s*[-–])/gu, '$1\n$2')
    .split('\n')
    .map((l) => stripZeroWidth(l))
    .filter(Boolean);

  type SulSection =
    | 'none'
    | 'county'
    | 'county_comm'
    | 'county_boe'
    | 'constables'
    | 'bluff_city'
    | 'bristol_city'
    | 'bristol_boe'
    | 'kingsport_city'
    | 'kingsport_boe';

  let section: SulSection = 'none';
  let sectionTermYear: number | null = null;

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (/^(?:FEDERAL|STATE|STATE\s+EXECUTIVE|PARTY\s+EXECUTIVE)/u.test(upper)) {
      section = 'none';
      continue;
    }
    if (
      /^SULLIVAN\s+COUNTY\b/u.test(upper) &&
      !/COMMISSION|SCHOOL|BOARD\s+OF\s+ED|CONSTABLE/u.test(upper)
    ) {
      section = 'county';
      sectionTermYear = parseTnTermEndYear(line) ?? 2030;
      continue;
    }
    if (/COUNTY\s+COMMISSION/u.test(upper) && !/[-–]/u.test(line)) {
      section = 'county_comm';
      sectionTermYear = parseTnTermEndYear(line) ?? 2030;
      continue;
    }
    if (/SULLIVAN\s+COUNTY\s+(?:SCHOOL\s+BOARD|BOARD\s+OF\s+EDUCATION)/u.test(upper)) {
      section = 'county_boe';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }
    if (/^CONSTABLES\b|SULLIVAN\s+COUNTY\s+CONSTABLES/u.test(upper)) {
      section = 'constables';
      sectionTermYear = parseTnTermEndYear(line) ?? 2030;
      continue;
    }
    if (/^BLUFF\s+CITY\b/u.test(upper)) {
      section = 'bluff_city';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }
    if (/^BRISTOL\b.*(?:SCHOOL\s+BOARD|BOARD\s+OF\s+EDUCATION)/u.test(upper)) {
      section = 'bristol_boe';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }
    if (/^BRISTOL\b/u.test(upper) && !/[-–]/u.test(line)) {
      section = 'bristol_city';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }
    if (/^KINGSPORT\b.*(?:SCHOOL\s+BOARD|BOARD\s+OF\s+EDUCATION)/u.test(upper)) {
      section = 'kingsport_boe';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }
    if (/^KINGSPORT\b/u.test(upper) && !/[-–]/u.test(line)) {
      section = 'kingsport_city';
      sectionTermYear = parseTnTermEndYear(line);
      continue;
    }

    if (section === 'none') continue;
    const dashMatch = /^(.+?)\s*[-–—]\s*(.+)$/u.exec(line);
    if (!dashMatch) continue;

    const rawName = dashMatch[1] ?? '';
    const rawRole = dashMatch[2] ?? '';
    const lineYear = parseTnTermEndYear(rawRole) ?? sectionTermYear;
    if (lineYear !== null && !isSouthYearCurrent(lineYear, ctx.readOn)) continue;
    const termEnd = lineYear !== null ? `${String(lineYear)}-08-31` : null;

    const holder = parseSouthPerson(rawName);
    if (holder === null) continue;
    const cleanRole = rawRole.replace(/\(TERM\s+EXPIRES[^)]*\)/giu, '').trim();
    const distMatch = /DISTRICT\s+(\d+)/iu.exec(cleanRole);

    if (section === 'county') {
      const norm = normalizeTnCountyOffice(cleanRole);
      if (norm === null) continue;
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'county', name: 'Sullivan County', county: 'Sullivan' },
        officeTitle: norm.title,
        bodyName: norm.bodyName,
        seat: norm.seat,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else if (section === 'county_comm') {
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'county', name: 'Sullivan County', county: 'Sullivan' },
        officeTitle: 'County Commission',
        bodyName: 'County Commission',
        seat: distMatch ? `District ${distMatch[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else if (section === 'county_boe') {
      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'TN',
          kind: 'school_district',
          name: tnSchoolName('Sullivan'),
          county: 'Sullivan',
        },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: distMatch ? `District ${distMatch[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else if (section === 'constables') {
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'county', name: 'Sullivan County', county: 'Sullivan' },
        officeTitle: 'Constable',
        seat: distMatch ? `District ${distMatch[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else if (
      section === 'bluff_city' ||
      section === 'bristol_city' ||
      section === 'kingsport_city'
    ) {
      const cityName =
        section === 'bluff_city'
          ? 'Bluff City'
          : section === 'bristol_city'
            ? 'Bristol'
            : 'Kingsport';
      const isMayor = /^MAYOR\b/iu.test(cleanRole);
      const isJudge = /JUDGE/iu.test(cleanRole);
      const title = isMayor
        ? 'Mayor'
        : isJudge
          ? 'Juvenile Court Judge'
          : section === 'bristol_city'
            ? 'City Council'
            : 'Board of Mayor and Aldermen';
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'city', name: cityName, county: 'Sullivan' },
        officeTitle: title,
        bodyName: isMayor || isJudge ? null : title,
        seat: distMatch
          ? `District ${distMatch[1] ?? ''}`
          : /AT[- ]?LARGE/iu.test(cleanRole)
            ? 'At-Large'
            : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else {
      const sdName =
        section === 'bristol_boe' ? 'Bristol Tennessee City Schools' : 'Kingsport City Schools';
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'school_district', name: sdName, county: 'Sullivan' },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: distMatch
          ? `District ${distMatch[1] ?? ''}`
          : /AT[- ]?LARGE/iu.test(cleanRole)
            ? 'At-Large'
            : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 2. TN Dyer County (`dyercounty.com/elected-officials`)
// ---------------------------------------------------------------------------

export function parseTnDyerLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let stop = false;
  $('table').each((_ti, table) => {
    if (stop) return;
    const prevHeading = stripZeroWidth(
      $(table)
        .closest('.flex-element, .dmRespCol')
        .prevAll()
        .find('p, h1, h2, h3, h4')
        .last()
        .text() || $(table).prevAll('h1, h2, h3, h4, p, strong').first().text(),
    );
    const tableText = stripZeroWidth($(table).text());
    if (
      /Pastor\s+Wright|Welcome!|Our\s+Team/iu.test(prevHeading) ||
      /Pastor\s+Wright/iu.test(tableText)
    ) {
      stop = true;
      return;
    }
    if (TN_SKIP_SECTION_RE.test(prevHeading) || /U\.S\.\s+Senator|Governor/iu.test(tableText))
      return;

    const isDyersburgSchool = /Dyersburg\s+(?:City\s+)?School/iu.test(prevHeading);
    const isDyerSchool =
      /Dyer\s+County\s+School|Board\s+of\s+Education/iu.test(prevHeading) && !isDyersburgSchool;
    const isCommission = /County\s+Commission/iu.test(prevHeading);
    const isConstable = /Constable/iu.test(prevHeading);
    const cityMatch = /\b(Dyersburg|Newbern|Trimble)\b/iu.exec(prevHeading);

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 3) return;
        const col0 = cells[0] ?? '';
        const col1 = cells[1] ?? '';
        const termCell =
          cells.find((c, idx) => idx >= 2 && /\d{4}|20\/30|appointed/iu.test(c)) ?? cells[2] ?? '';
        if (/^(?:Office|Position|District|Name)$/iu.test(col0)) return;
        if (/appointed/iu.test(termCell) || /appointed/iu.test(col1)) return;

        const year = parseTnTermEndYear(termCell);
        if (year === null || !isSouthYearCurrent(year, ctx.readOn)) return;
        const termEnd = `${String(year)}-08-31`;

        const holder = parseSouthPerson(col1);
        if (holder === null) return;

        if (isDyersburgSchool) {
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'TN',
              kind: 'school_district',
              name: 'Dyersburg City Schools',
              county: 'Dyer',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat: col0,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (isDyerSchool) {
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'TN',
              kind: 'school_district',
              name: tnSchoolName('Dyer'),
              county: 'Dyer',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat: col0,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (isCommission) {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: 'county', name: 'Dyer County', county: 'Dyer' },
            officeTitle: 'County Commission',
            bodyName: 'County Commission',
            seat: col0,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (isConstable) {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: 'county', name: 'Dyer County', county: 'Dyer' },
            officeTitle: 'Constable',
            seat: col0,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (cityMatch) {
          const city = cityMatch[1] ?? '';
          const isMayor = /Mayor/iu.test(col0);
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'TN',
              kind: city.toLowerCase() === 'trimble' ? 'town' : 'city',
              name: city,
              county: 'Dyer',
            },
            officeTitle: isMayor ? 'Mayor' : 'Board of Mayor and Aldermen',
            bodyName: isMayor ? null : 'Board of Mayor and Aldermen',
            seat: isMayor ? null : col0,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else {
          const norm = normalizeTnCountyOffice(col0);
          if (norm !== null) {
            pushCleanRow(rows, seen, ctx, {
              unit:
                norm.kind === 'school_district'
                  ? {
                      state: 'TN',
                      kind: 'school_district',
                      name: tnSchoolName('Dyer'),
                      county: 'Dyer',
                    }
                  : { state: 'TN', kind: 'county', name: 'Dyer County', county: 'Dyer' },
              officeTitle: norm.title,
              bodyName: norm.bodyName,
              seat: norm.seat,
              holder,
              termEnd,
              sourceUrl: ctx.sourceUrl,
              readOn: ctx.readOn,
            });
          }
        }
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 3. TN Wilson & DeKalb Counties (shared WP `<h3>Name - Office</h3>` + `Term: YYYY-YYYY`)
// ---------------------------------------------------------------------------

export function parseTnWpCardDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const countyCanon = ctx.county;
  let section = '';

  $('h2, h3').each((_i, el) => {
    const heading = stripZeroWidth($(el).text());
    if (heading === '') return;

    // Section headers have no dash separating a person name from an office.
    if (!/\s*[-–—]\s*/u.test(heading)) {
      section = heading;
      return;
    }

    if (
      /Federal|State\s+Officials|State\s+Executive|Party\s+Executive|15th\s+Judicial/iu.test(
        section,
      )
    ) {
      return;
    }

    // Collect sibling detail divs/paragraphs up to the next heading.
    let detail = '';
    let sib = $(el).next();
    for (let step = 0; step < 6 && sib.length > 0; step += 1) {
      const tag = sib[0]?.tagName.toLowerCase() ?? '';
      if (tag === 'h2' || tag === 'h3' || tag === 'h4') break;
      detail += ` ${stripZeroWidth(sib.text())}`;
      sib = sib.next();
    }

    if (/Term:\s*Appointed/iu.test(detail)) return;
    const termMatch = /Term:\s*(?:(\d{4})\s*[-–—]\s*)?(20\d{2})/iu.exec(detail);
    let termEnd: string | null = null;
    if (termMatch) {
      const endYear = Number(termMatch[2]);
      if (!isSouthYearCurrent(endYear, ctx.readOn)) return;
      termEnd = `${String(endYear)}-08-31`;
    }

    const dashIdx = heading.search(/\s*[-–—]\s*/u);
    const rawName = stripZeroWidth(heading.slice(0, dashIdx));
    const rawOffice = stripZeroWidth(heading.slice(dashIdx).replace(/^\s*[-–—]\s*/u, ''));
    if (
      /U\.?S\.?\s+|Governor|Tennessee\s+State\s+|TN\s+Senate|TN\s+House|State\s+Executive|Circuit\s+Court\s+Judge|Criminal\s+Court\s+Judge|Chancellor|District\s+Attorney|Public\s+Defender/iu.test(
        rawOffice,
      )
    ) {
      return;
    }

    const holder = parseSouthPerson(rawName);
    if (holder === null) return;

    // Special school district (e.g. Lebanon Special School District in Wilson County)
    if (
      /Lebanon\s+Special\s+School\s+District/iu.test(section) ||
      /Lebanon\s+Special\s+School/iu.test(rawOffice)
    ) {
      const zm = /Zone\s+(\d+)/iu.exec(rawOffice);
      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'TN',
          kind: 'school_district',
          name: 'Lebanon Special School District',
          county: countyCanon,
        },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: zm ? `Zone ${zm[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    // Municipalities in Wilson (Lebanon, Mt. Juliet, Watertown) & DeKalb (Alexandria, Dowelltown, Liberty, Smithville)
    const muniMatch =
      /(?:City|Town)\s+of\s+(Lebanon|Mt\.?\s*Juliet|Watertown|Alexandria|Dowelltown|Liberty|Smithville)\b/iu.exec(
        `${section} ${rawOffice}`,
      ) ??
      /\b(Lebanon|Mt\.?\s*Juliet|Watertown|Alexandria|Dowelltown|Liberty|Smithville)\b/iu.exec(
        section,
      );

    if (muniMatch) {
      const muniRaw = stripZeroWidth(muniMatch[1] ?? '');
      const muniName = /^mt\.?\s*juliet$/iu.test(muniRaw) ? 'Mount Juliet' : muniRaw;
      const isTown = /^(?:Alexandria|Dowelltown|Liberty)$/iu.test(muniName);
      const isMayor = /^Mayor\b/iu.test(rawOffice) && !/Vice/iu.test(rawOffice);
      const isComm = /Commission/iu.test(rawOffice);
      const wm = /(?:Ward|District)\s+(\d+)/iu.exec(rawOffice);
      const title = isMayor ? 'Mayor' : isComm ? 'City Commission' : 'City Council';
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: isTown ? 'town' : 'city', name: muniName, county: countyCanon },
        officeTitle: title,
        bodyName: isMayor ? null : title,
        seat: wm ? `${/Ward/iu.test(wm[0]) ? 'Ward' : 'District'} ${wm[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    // County offices (Commission, School Board, Constables, Row Officers)
    const combinedOffice =
      /Commission/iu.test(section) && !/Commission/iu.test(rawOffice)
        ? `County Commission ${rawOffice}`
        : /School\s+Board/iu.test(section) && !/School|Board/iu.test(rawOffice)
          ? `School Board ${rawOffice}`
          : /Constable/iu.test(section) && !/Constable/iu.test(rawOffice)
            ? `Constable ${rawOffice}`
            : rawOffice;

    const norm = normalizeTnCountyOffice(combinedOffice);
    if (norm === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit:
        norm.kind === 'school_district'
          ? {
              state: 'TN',
              kind: 'school_district',
              name: tnSchoolName(countyCanon),
              county: countyCanon,
            }
          : { state: 'TN', kind: 'county', name: `${countyCanon} County`, county: countyCanon },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 4. TN Tipton County Elected & Appointed Officials PDF
// ---------------------------------------------------------------------------

export function parseTnTiptonLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let section: 'county' | 'commission' | 'school' | 'constables' | 'city' | 'skip' = 'county';
  let currentCity: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let currentOffice = '';
  let pendingName: string | null = null;
  let pendingOffice = '';
  let pendingAppointed = false;

  const flushPending = (termYear: number | null): void => {
    if (pendingName === null || pendingAppointed || section === 'skip') {
      pendingName = null;
      pendingAppointed = false;
      return;
    }
    if (termYear !== null && !isSouthYearCurrent(termYear, ctx.readOn)) {
      pendingName = null;
      return;
    }
    const holder = parseSouthPerson(pendingName);
    pendingName = null;
    if (holder === null) return;
    const termEnd = termYear !== null ? `${String(termYear)}-08-31` : null;

    if (section === 'city' && currentCity !== null) {
      const o = pendingOffice;
      if (/\b(?:RECORDER|CLERK|ATTORNEY|SUPERINTENDENT)\b/iu.test(o)) return;
      const isMayor = /\bMAYOR\b/iu.test(o) && !/\bVICE\b/iu.test(o);
      const dm = /(?:DISTRICT|WARD)\s+(\d+)/iu.exec(o);
      const title = isMayor ? 'Mayor' : 'Board of Mayor and Aldermen';
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: currentCity.kind, name: currentCity.name, county: 'Tipton' },
        officeTitle: title,
        bodyName: isMayor ? null : title,
        seat: dm ? `District ${dm[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    const combined =
      section === 'commission'
        ? `County Commission ${pendingOffice}`
        : section === 'school'
          ? `School Board ${pendingOffice}`
          : section === 'constables'
            ? `Constable ${pendingOffice}`
            : pendingOffice;
    const norm = normalizeTnCountyOffice(combined);
    if (norm === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit:
        norm.kind === 'school_district'
          ? { state: 'TN', kind: 'school_district', name: tnSchoolName('Tipton'), county: 'Tipton' }
          : { state: 'TN', kind: 'county', name: 'Tipton County', county: 'Tipton' },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  };

  for (const page of pages) {
    for (const line of page) {
      const full = joinPdfItems(line);
      const col0 = joinPdfItems(line.filter((it) => it.x < 190));
      const col1 = joinPdfItems(line.filter((it) => it.x >= 190 && it.x < 400));
      const col2 = joinPdfItems(line.filter((it) => it.x >= 400));

      if (
        /FEDERAL|STATE\s+OFFICIALS|CONGRESS|SENATE|HOUSE\s+OF\s+REP|EXECUTIVE\s+COMMITTEE/iu.test(
          full,
        )
      ) {
        flushPending(null);
        section = 'skip';
        continue;
      }
      if (/TIPTON\s+COUNTY\s+LEGISLATIVE\s+BODY/iu.test(full)) {
        flushPending(null);
        section = 'commission';
        currentOffice = '';
        continue;
      }
      if (/TIPTON\s+COUNTY\s+(?:SCHOOL\s+BOARD|BOARD\s+OF\s+EDUCATION)/iu.test(full)) {
        flushPending(null);
        section = 'school';
        currentOffice = '';
        continue;
      }
      if (/TIPTON\s+COUNTY\s+CONSTABLES/iu.test(full)) {
        flushPending(null);
        section = 'constables';
        currentOffice = '';
        continue;
      }
      const muniHdr = /^(?:CITY|TOWN)\s+OF\s+([A-Z][A-Z .'-]+)$/iu.exec(full);
      if (muniHdr) {
        flushPending(null);
        section = 'city';
        const kind: DirectoryUnitKind = /^TOWN/iu.test(full) ? 'town' : 'city';
        currentCity = { kind, name: normalizeCase(muniHdr[1] ?? '') };
        currentOffice = '';
        continue;
      }

      if (section === 'skip') continue;

      if (col0 !== '') currentOffice = col0;

      // A new holder starts when col2 contains "YEAR TERM" or "APPOINTED" alongside col1.
      if (col1 !== '' && /(?:YEAR\s+TERM|APPOINTED)/iu.test(col2)) {
        flushPending(null);
        pendingName = col1;
        pendingOffice = currentOffice;
        pendingAppointed = /\bAPPOINTED\b/iu.test(col2);
        const yrSame = /RUNS\s+AGAIN\s+(20\d{2})/iu.exec(col2);
        if (yrSame) {
          flushPending(Number(yrSame[1]));
        }
        continue;
      }

      const runsAgain = /RUNS\s+AGAIN\s+(20\d{2})/iu.exec(col2);
      if (runsAgain && pendingName !== null) {
        flushPending(Number(runsAgain[1]));
      }
    }
  }
  flushPending(null);

  return rows;
}

// ---------------------------------------------------------------------------
// 5. TN Monroe County Office Holders 2026 PDF
// ---------------------------------------------------------------------------

export function parseTnMonroeLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  type MonroeSection =
    'skip' | 'county' | 'commission' | 'monroe_boe' | 'sweetwater_boe' | 'mayors' | 'constables';

  let section: MonroeSection = 'skip';
  let currentDist: string | null = null;

  for (const page of pages) {
    for (const line of page) {
      const full = joinPdfItems(line.filter((it) => it.x < 355));
      if (full === '' || /^(?:st|nd|rd|th)$/iu.test(full)) continue;
      if (/@|\d{3}-\d{3}-\d{4}|https?:\/\/|www\./iu.test(full)) continue;

      if (/^(?:Federal|State):?$/iu.test(full)) {
        section = 'skip';
        continue;
      }
      if (/^County:?$/iu.test(full)) {
        section = 'county';
        continue;
      }
      if (/County\s+Commission(?:ers)?/iu.test(full)) {
        section = 'commission';
        currentDist = null;
        continue;
      }
      if (/Sweetwater.*School\s+Board/iu.test(full)) {
        section = 'sweetwater_boe';
        currentDist = null;
        continue;
      }
      if (/Monroe\s+County\s+School\s+Board|Board\s+of\s+Education/iu.test(full)) {
        section = 'monroe_boe';
        currentDist = null;
        continue;
      }
      if (/City\s+Mayors/iu.test(full)) {
        section = 'mayors';
        continue;
      }
      if (/^Constables:?$/iu.test(full)) {
        section = 'constables';
        currentDist = null;
        continue;
      }
      if (
        /^(?:Archives|Planning\s+Commission|Solid\s+Waste|911|EMA|EMS|Veterans|Tourism)/iu.test(
          full,
        )
      ) {
        section = 'skip';
        continue;
      }

      if (section === 'skip') continue;

      const distHdr = /^(?:District\s*|(\d+)(?:st|nd|rd|th)?\s*District)(\d*):?$/iu.exec(full);
      if (distHdr) {
        currentDist = `District ${distHdr[1] || distHdr[2] || ''}`.trim();
        continue;
      }

      if (section === 'county') {
        const m = /^([A-Za-z .&/]+?)\s*[-–—]\s*(.+)$/u.exec(full);
        if (!m) continue;
        const norm = normalizeTnCountyOffice(m[1] ?? '');
        if (norm === null) continue;
        const holder = parseSouthPerson(m[2] ?? '');
        if (holder === null) continue;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'county', name: 'Monroe County', county: 'Monroe' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (section === 'mayors') {
        const m = /^([A-Za-z .]+?)\s*[-–—:]\s*(.+)$/u.exec(full);
        if (!m) continue;
        const city = stripZeroWidth(m[1] ?? '').replace(/^(?:City|Town)\s+of\s+/iu, '');
        const holder = parseSouthPerson(m[2] ?? '');
        if (city === '' || holder === null) continue;
        const isTown = /^(?:Tellico\s+Plains|Vonore)$/iu.test(city);
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: isTown ? 'town' : 'city', name: city, county: 'Monroe' },
          officeTitle: 'Mayor',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        if (/Director\s+of\s+Schools/iu.test(full)) continue;
        const inlineDist =
          /^(?:District\s*|Dist\.?\s*)?(\d+)(?:st|nd|rd|th)?(?:\s+District)?\s*[-–—:]\s*(.+)$/iu.exec(
            full,
          );
        const seat = inlineDist ? `District ${inlineDist[1] ?? ''}` : currentDist;
        const rawName = inlineDist ? (inlineDist[2] ?? '') : full;
        const holder = parseSouthPerson(rawName);
        if (holder === null) continue;

        if (section === 'commission') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: 'county', name: 'Monroe County', county: 'Monroe' },
            officeTitle: 'County Commission',
            bodyName: 'County Commission',
            seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (section === 'constables') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: 'county', name: 'Monroe County', county: 'Monroe' },
            officeTitle: 'Constable',
            seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else {
          const sdName =
            section === 'sweetwater_boe' ? 'Sweetwater City Schools' : tnSchoolName('Monroe');
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: 'school_district', name: sdName, county: 'Monroe' },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat,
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
// 6. TN Hamilton County (`elect.hamiltontn.gov/CurrentElected.aspx`)
// ---------------------------------------------------------------------------

const HAMILTON_CITIES: Readonly<
  Record<string, { readonly name: string; readonly kind: DirectoryUnitKind }>
> = {
  chattanooga: { name: 'Chattanooga', kind: 'city' },
  collegedale: { name: 'Collegedale', kind: 'city' },
  'east ridge': { name: 'East Ridge', kind: 'city' },
  lakesite: { name: 'Lakesite', kind: 'city' },
  'lookout mtn': { name: 'Lookout Mountain', kind: 'town' },
  'lookout mountain': { name: 'Lookout Mountain', kind: 'town' },
  'red bank': { name: 'Red Bank', kind: 'city' },
  ridgeside: { name: 'Ridgeside', kind: 'city' },
  'signal mtn': { name: 'Signal Mountain', kind: 'town' },
  'signal mountain': { name: 'Signal Mountain', kind: 'town' },
  'soddy daisy': { name: 'Soddy-Daisy', kind: 'city' },
  'soddy-daisy': { name: 'Soddy-Daisy', kind: 'city' },
  walden: { name: 'Walden', kind: 'town' },
};

export function parseTnHamiltonLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table tr').each((_i, tr) => {
    const cells = $(tr)
      .find('td, th')
      .toArray()
      .map((td) => stripZeroWidth($(td).text()));
    if (cells.length < 5) return;
    const officeRaw = cells[0] ?? '';
    const officialRaw = cells[1] ?? '';
    const ptyDist = cells[2] ?? '';
    const nextElec = cells[4] ?? '';

    if (/^Office$/iu.test(officeRaw)) return;
    if (
      /^(?:President|Vice\s+President|U\.?S\.?\s+|Governor|State\s+Senate|State\s+House|Circuit\s+Court\s+Judge|Criminal\s+Court\s+Judge|Chancellor|District\s+Attorney|Public\s+Defender)/iu.test(
        officeRaw,
      )
    ) {
      return;
    }

    const nextYear = parseTnTermEndYear(nextElec);
    if (nextYear !== null && !isSouthYearCurrent(nextYear, ctx.readOn)) return;
    const termEnd = nextYear !== null ? `${String(nextYear)}-08-31` : null;

    const holder = parseSouthPerson(officialRaw);
    if (holder === null) return;

    const distNum = /(?:^|[-/\s])(\d{1,2})$/u.exec(ptyDist)?.[1] ?? null;

    // Municipal offices prefixed by city name (e.g., "Chattanooga Mayor", "Lookout Mtn School Board")
    const lowerOffice = officeRaw.toLowerCase();
    for (const [prefix, citySpec] of Object.entries(HAMILTON_CITIES)) {
      if (!lowerOffice.startsWith(prefix)) continue;
      const rest = stripZeroWidth(officeRaw.slice(prefix.length));
      if (/School\s+Board/iu.test(rest)) {
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'TN',
            kind: 'school_district',
            name: `${citySpec.name} School Board`,
            county: 'Hamilton',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: distNum ? `District ${distNum}` : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        const isMayor = /^Mayor\b/iu.test(rest);
        const isJudge = /Judge/iu.test(rest);
        const body =
          isMayor || isJudge
            ? null
            : /Commission/iu.test(rest)
              ? 'City Commission'
              : 'City Council';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: citySpec.kind, name: citySpec.name, county: 'Hamilton' },
          officeTitle: isMayor ? 'Mayor' : isJudge ? 'City Judge' : (body ?? 'City Council'),
          bodyName: body,
          seat: distNum ? `District ${distNum}` : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
      return;
    }

    // Hamilton County offices
    const withDist =
      distNum !== null && /Commission|School\s+Board|Board\s+of\s+Education/iu.test(officeRaw)
        ? `${officeRaw} District ${distNum}`
        : officeRaw;
    const norm = normalizeTnCountyOffice(withDist);
    if (norm === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit:
        norm.kind === 'school_district'
          ? {
              state: 'TN',
              kind: 'school_district',
              name: tnSchoolName('Hamilton'),
              county: 'Hamilton',
            }
          : { state: 'TN', kind: 'county', name: 'Hamilton County', county: 'Hamilton' },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 7. TN Hardin County (`hardincoelections.com/elected-officials/`)
// ---------------------------------------------------------------------------

export function parseTnHardinLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const headerCells = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((td) => stripZeroWidth($(td).text()));
    const hasMuniCol = headerCells.some((c) => /^Municipality$/iu.test(c));
    const tableText = stripZeroWidth($(table).text());
    if (
      !hasMuniCol &&
      /Circuit\s+Court\s+24th|U\.?S\.?\s+Senator|State\s+Representative/iu.test(tableText)
    ) {
      return;
    }

    $(table)
      .find('tr')
      .each((ri, tr) => {
        if (ri === 0) return;
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 2) return;
        const officeRaw = cells[0] ?? '';
        const nameRaw = cells[1] ?? '';
        const muniRaw = hasMuniCol ? (cells[2] ?? '') : '';
        if (/^(?:Office|Title|Position|Name)$/iu.test(officeRaw)) return;
        const holder = parseSouthPerson(nameRaw);
        if (holder === null) return;

        if (hasMuniCol && muniRaw !== '') {
          const isTown = /^(?:Adamsville|Saltillo|Milledgeville)$/iu.test(muniRaw);
          const isMayor = /^Mayor\b/iu.test(officeRaw) && !/Vice/iu.test(officeRaw);
          const title = isMayor
            ? 'Mayor'
            : /Commission/iu.test(officeRaw)
              ? 'City Commission'
              : 'Board of Mayor and Aldermen';
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind: isTown ? 'town' : 'city', name: muniRaw, county: 'Hardin' },
            officeTitle: title,
            bodyName: isMayor ? null : title,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else {
          const norm = normalizeTnCountyOffice(officeRaw);
          if (norm === null) return;
          pushCleanRow(rows, seen, ctx, {
            unit:
              norm.kind === 'school_district'
                ? {
                    state: 'TN',
                    kind: 'school_district',
                    name: tnSchoolName('Hardin'),
                    county: 'Hardin',
                  }
                : { state: 'TN', kind: 'county', name: 'Hardin County', county: 'Hardin' },
            officeTitle: norm.title,
            bodyName: norm.bodyName,
            seat: norm.seat,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 8. TN Hardeman County (`hardemanvotes.com/p/your-elected-officials.html`)
// ---------------------------------------------------------------------------

const HARDEMAN_TOWNS = new Set([
  'grand junction',
  'hickory valley',
  'hornsby',
  'saulsbury',
  'silerton',
  'toone',
  'whiteville',
]);

export function parseTnHardemanLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table tr').each((_i, tr) => {
    const cells = $(tr)
      .find('td, th')
      .toArray()
      .map((td) => stripZeroWidth($(td).text()));
    // Strictly read ONLY columns 0, 1, 2 (Office name, Office level, Official name); ignore address/email!
    if (cells.length < 3) return;
    const officeRaw = cells[0] ?? '';
    const levelRaw = cells[1] ?? '';
    const nameRaw = cells[2] ?? '';
    if (/^Office\s+name$/iu.test(officeRaw) || nameRaw === '') return;
    if (/^(?:Federal|State|Judicial)/iu.test(levelRaw)) return;

    const holder = parseSouthPerson(nameRaw);
    if (holder === null) return;

    if (/^Hardeman\s+County$|^County$/iu.test(levelRaw)) {
      const norm = normalizeTnCountyOffice(officeRaw);
      if (norm === null) return;
      pushCleanRow(rows, seen, ctx, {
        unit:
          norm.kind === 'school_district'
            ? {
                state: 'TN',
                kind: 'school_district',
                name: tnSchoolName('Hardeman'),
                county: 'Hardeman',
              }
            : { state: 'TN', kind: 'county', name: 'Hardeman County', county: 'Hardeman' },
        officeTitle: norm.title,
        bodyName: norm.bodyName,
        seat: norm.seat,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else {
      const muni = levelRaw.replace(/^(?:City|Town)\s+of\s+/iu, '').trim();
      if (muni === '') return;
      const kind: DirectoryUnitKind = HARDEMAN_TOWNS.has(muni.toLowerCase()) ? 'town' : 'city';
      const isMayor = /^Mayor\b/iu.test(officeRaw) && !/Vice/iu.test(officeRaw);
      const title = isMayor ? 'Mayor' : 'City Council';
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind, name: muni, county: 'Hardeman' },
        officeTitle: title,
        bodyName: isMayor ? null : title,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 9. TN Johnson County (`jctnvote.com/county-and-city-officials`)
// ---------------------------------------------------------------------------

export function parseTnJohnsonLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let section = '';
  $('h2, h3, h4, p, li').each((_i, el) => {
    const tag = el.tagName.toLowerCase();
    const text = stripZeroWidth($(el).text());
    if (text === '') return;
    if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
      section = text;
      return;
    }

    const lines = ($(el).html() ?? '')
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .split('\n')
      .map((s) => stripZeroWidth(s))
      .filter(Boolean);

    for (const line of lines) {
      const m = /^(.+?)\s*[-–—:]\s*(.+)$/u.exec(line);
      if (!m) continue;
      const left = stripZeroWidth(m[1] ?? '');
      const right = stripZeroWidth(m[2] ?? '');
      const holder = parseSouthPerson(right);
      if (holder === null) continue;

      if (/Mountain\s+City/iu.test(section)) {
        const isMayor = /^Mayor\b/iu.test(left);
        const title = isMayor ? 'Mayor' : 'Board of Mayor and Aldermen';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'town', name: 'Mountain City', county: 'Johnson' },
          officeTitle: title,
          bodyName: isMayor ? null : title,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        const combined =
          /Commission/iu.test(section) && !/Commission/iu.test(left)
            ? `County Commission ${left}`
            : /School\s+Board/iu.test(section) && !/School|Board/iu.test(left)
              ? `School Board ${left}`
              : /Constable/iu.test(section) && !/Constable/iu.test(left)
                ? `Constable ${left}`
                : left;
        const norm = normalizeTnCountyOffice(combined);
        if (norm === null) continue;
        pushCleanRow(rows, seen, ctx, {
          unit:
            norm.kind === 'school_district'
              ? {
                  state: 'TN',
                  kind: 'school_district',
                  name: tnSchoolName('Johnson'),
                  county: 'Johnson',
                }
              : { state: 'TN', kind: 'county', name: 'Johnson County', county: 'Johnson' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 10 & 11. TN Crockett County Cities & School Boards (`crockettvote.com`)
// ---------------------------------------------------------------------------

const CROCKETT_CITIES = new Set(['alamo', 'maury city', 'friendship', 'bells', 'gadsden']);

export function parseTnCrockettCities(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  // Walk `h2` and `table` in document order; consume ONLY the first `table` after each valid city
  // `h2` so the stray stale Bells table (which lacks an `h2` heading) is strictly ignored.
  let pendingCity: string | null = null;
  $('h2, table').each((_i, el) => {
    if (el.tagName.toLowerCase() === 'h2') {
      const city = stripZeroWidth($(el).text());
      pendingCity = CROCKETT_CITIES.has(city.toLowerCase()) ? city : null;
      return;
    }
    if (pendingCity === null) return;
    const city = pendingCity;
    pendingCity = null; // Consume only the immediate table for this heading.

    const kind: DirectoryUnitKind = city.toLowerCase() === 'bells' ? 'city' : 'town';

    $(el)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 2) return;
        const pos = cells[0] ?? '';
        const name = cells[1] ?? '';
        if (/^Position$/iu.test(pos)) return;
        const holder = parseSouthPerson(name);
        if (holder === null) return;

        if (/School\s+Board/iu.test(pos)) {
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'TN',
              kind: 'school_district',
              name: `${city} City School District`,
              county: 'Crockett',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else {
          const isMayor = /^Mayor\b/iu.test(pos);
          const title = isMayor ? 'Mayor' : 'Board of Mayor and Aldermen';
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'TN', kind, name: city, county: 'Crockett' },
            officeTitle: title,
            bodyName: isMayor ? null : title,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      });
  });

  return rows;
}

export function parseTnCrockettSchoolBoards(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  // Main table: Crockett County School Board
  $('table').each((_ti, table) => {
    const prevH2 = stripZeroWidth($(table).prevAll('h2').first().text());
    const isCitySchool = /^(?:Bells|Alamo)$/iu.test(prevH2);
    const sdName = isCitySchool ? `${prevH2} City School District` : tnSchoolName('Crockett');

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 2) return;
        const col0 = cells[0] ?? '';
        const col1 = cells[1] ?? '';
        if (
          /^(?:District|Position|Name|Board\s+Members?(?:\s+Name)?)$/iu.test(col0) ||
          /^(?:Name|District\s*#?)$/iu.test(col1)
        ) {
          return;
        }

        // Main table is [Name, District #]; fallback supports [District, Name].
        let seat: string | null = null;
        let holder = parseSouthPerson(col0);
        if (holder !== null && /^(?:At[- ]?Large|District\b)/iu.test(col1)) {
          seat = col1;
        } else {
          holder = parseSouthPerson(col1);
          if (holder !== null) seat = col0;
        }
        if (holder === null) return;

        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'school_district', name: sdName, county: 'Crockett' },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      });
  });

  // Also check `<h2>Bells</h2>` and `<h2>Alamo</h2>` lists rendered as `<p>` or `<li>`.
  $('h2').each((_i, h2) => {
    const city = stripZeroWidth($(h2).text());
    if (!/^(?:Bells|Alamo)$/iu.test(city)) return;
    let sib = $(h2).next();
    while (sib.length > 0 && sib[0]?.tagName.toLowerCase() !== 'h2') {
      if (sib[0]?.tagName.toLowerCase() !== 'table') {
        const lines = (sib.html() ?? '')
          .replace(/<br\s*\/?>/giu, '\n')
          .replace(/<\/(?:p|li|div)>/giu, '\n')
          .replace(/<[^>]+>/gu, ' ')
          .split('\n')
          .map((s) => stripZeroWidth(s))
          .filter(Boolean);
        for (const line of lines) {
          const holder = parseSouthPerson(line);
          if (holder === null) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'TN',
              kind: 'school_district',
              name: `${city} City School District`,
              county: 'Crockett',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      }
      sib = sib.next();
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 12. TN Montgomery County Elected Officials PDF
// ---------------------------------------------------------------------------

export function parseTnMontgomeryLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let section: 'skip' | 'judges' | 'county' | 'commission' | 'boe' | 'clarksville' = 'skip';

  for (const page of pages) {
    const headerJoined = page
      .slice(0, 4)
      .map((l) => joinPdfItems(l))
      .join(' ');
    if (
      /FEDERAL|STATE\s+OFFICIALS|CONGRESS|ELECTION\s+COMMISSION|PARTY\s+HEADQUARTERS|EXECUTIVE\s+COMMITTEE/iu.test(
        headerJoined,
      )
    ) {
      section = 'skip';
      continue;
    }
    if (/GENERAL\s+SESSIONS\s+JUDGES/iu.test(headerJoined)) section = 'judges';
    else if (/MONTGOMERY\s+COUNTY\s+OFFICIALS/iu.test(headerJoined)) section = 'county';
    else if (/MONTGOMERY\s+COUNTY\s+COMMISSIONERS/iu.test(headerJoined)) section = 'commission';
    else if (/BOARD\s+OF\s+EDUCATION/iu.test(headerJoined)) section = 'boe';
    else if (/CITY\s+OF\s+CLARKSVILLE/iu.test(headerJoined)) section = 'clarksville';

    if (section === 'skip') continue;

    for (const line of page) {
      const col0 = joinPdfItems(line.filter((it) => it.x < 175));
      const col1 = joinPdfItems(line.filter((it) => it.x >= 175 && it.x < 395));
      const endCol = joinPdfItems(line.filter((it) => it.x >= 525));

      if (col0 === '' || col1 === '' || endCol === '') continue;
      const yearMatch = /\b(20\d{2})\b/u.exec(endCol);
      if (!yearMatch) continue;
      const endYear = Number(yearMatch[1]);
      if (!isSouthYearCurrent(endYear, ctx.readOn)) continue;
      const termEnd = `${String(endYear)}-08-31`;

      if (/Director\s+of\s+Schools|Appointed/iu.test(col0) || /Appointed/iu.test(col1)) continue;
      const holder = parseSouthPerson(col1);
      if (holder === null) continue;

      if (section === 'clarksville') {
        const isMayor = /^MAYOR$/iu.test(col0);
        const isJudge = /CITY\s+JUDGE/iu.test(col0);
        const wm = /WARD\s+(\d+)/iu.exec(col0);
        const title = isMayor ? 'Mayor' : isJudge ? 'City Judge' : 'City Council';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'city', name: 'Clarksville', county: 'Montgomery' },
          officeTitle: title,
          bodyName: isMayor || isJudge ? null : 'City Council',
          seat: wm ? `Ward ${wm[1] ?? ''}` : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (section === 'boe') {
        const dm = /DISTRICT\s+(\d+)/iu.exec(col0);
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'TN',
            kind: 'school_district',
            name: 'Clarksville-Montgomery County School System',
            county: 'Montgomery',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: dm ? `District ${dm[1] ?? ''}` : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (section === 'commission') {
        const dm = /DISTRICT\s+(\d+)/iu.exec(col0);
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'county', name: 'Montgomery County', county: 'Montgomery' },
          officeTitle: 'County Commission',
          bodyName: 'County Commission',
          seat: dm ? `District ${dm[1] ?? ''}` : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (section === 'judges') {
        const norm = normalizeTnCountyOffice(col0);
        if (norm === null) continue;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'county', name: 'Montgomery County', county: 'Montgomery' },
          officeTitle: norm.title,
          seat: norm.seat,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        const norm = normalizeTnCountyOffice(col0);
        if (norm === null) continue;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'county', name: 'Montgomery County', county: 'Montgomery' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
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

// ---------------------------------------------------------------------------
// 13. TN Humphreys County School Board (`humphreyscountytn.gov/board_of_ed.html`)
// ---------------------------------------------------------------------------

export function parseTnHumphreysSchoolBoard(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const prevHeading = stripZeroWidth($(table).prevAll('h1, h2, h3').first().text());
    const tText = stripZeroWidth($(table).text());
    if (
      !/Board\s+of\s+Education\s+Members/iu.test(prevHeading) &&
      !/Board\s+of\s+Education\s+Members/iu.test(tText)
    ) {
      return;
    }

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length === 0) return;
        const col0 = cells[0] ?? '';
        const col1 = cells[1] ?? '';
        if (/^(?:Board\s+of\s+Education|Name|District)$/iu.test(col0)) return;

        const d0 = /District\s+(\d+)/iu.exec(col0);
        const d1 = /District\s+(\d+)/iu.exec(col1);
        const seat = d0 ? `District ${d0[1] ?? ''}` : d1 ? `District ${d1[1] ?? ''}` : null;
        const nameCandidate = cells.length === 1 ? col0 : d0 ? col1 : col0;
        const holder = parseSouthPerson(nameCandidate);
        if (holder === null) return;

        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'TN',
            kind: 'school_district',
            name: tnSchoolName('Humphreys'),
            county: 'Humphreys',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 14 & 15. TN Scott County Constitutional & School Board (`votescotttn.gov`)
// ---------------------------------------------------------------------------

export function parseTnScottLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const blocks: string[] = [];
  $('p, h2, h3, h4, li, div').each((_i, el) => {
    if ($(el).children('p, div, h2, h3, h4').length > 0) return;
    const t = stripZeroWidth($(el).text());
    if (t !== '') blocks.push(t);
  });

  let currentOffice = '';
  let currentTermEnd: string | null = null;
  let currentValid = false;

  for (const line of blocks) {
    // Office header with embedded "(4 year term; next election: August 2030)"
    const hdrMatch = /^(.+?)\s*\([^)]*next\s+election:\s*([A-Za-z]+)\s+(20\d{2})[^)]*\)$/iu.exec(
      line,
    );
    if (hdrMatch) {
      currentOffice = stripZeroWidth(hdrMatch[1] ?? '');
      const yr = Number(hdrMatch[3]);
      const mon = SOUTH_MONTH_INDEX[(hdrMatch[2] ?? '').toLowerCase()] ?? 8;
      currentValid = isSouthYearCurrent(yr, ctx.readOn);
      currentTermEnd = lastDayOfMonth(yr, mon);
      continue;
    }

    const nextElecOnly = /next\s+election:\s*([A-Za-z]+)\s+(20\d{2})/iu.exec(line);
    if (nextElecOnly) {
      const yr = Number(nextElecOnly[2]);
      const mon = SOUTH_MONTH_INDEX[(nextElecOnly[1] ?? '').toLowerCase()] ?? 8;
      currentValid = isSouthYearCurrent(yr, ctx.readOn);
      currentTermEnd = lastDayOfMonth(yr, mon);
      continue;
    }

    if (
      /^(?:County\s+Mayor|Board\s+of\s+Commissioners|County\s+Clerk|Trustee|Register\s+of\s+Deeds|Property\s+Assessor|Assessor\s+of\s+Property|Sheriff|Circuit\s+Court\s+Clerk|General\s+Sessions\s+Judge|Constables|Road\s+Superintendent|Highway\s+Superintendent|Board\s+of\s+Education)$/iu.test(
        line,
      )
    ) {
      currentOffice = line;
      continue;
    }

    if (!currentValid || currentOffice === '') continue;
    if (
      /\(\d{3}\)\s*\d{3}|\bTN\s+\d{5}\b|Courthouse|Highway|Street|Road|Drive|Office\s+Building/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Member lines with district: "Daiv (Blue) Day - 1st District" or "1st District - Name"
    const trailDist = /^(.+?)\s*[-–—]\s*(\d+)(?:st|nd|rd|th)?\s+Distr?i?ct$/iu.exec(line);
    const leadDist = /^(\d+)(?:st|nd|rd|th)?\s+Distr?i?ct\s*[-–—:]\s*(.+)$/iu.exec(line);

    if (/Board\s+of\s+Commissioners|Constables/iu.test(currentOffice)) {
      if (!trailDist && !leadDist) continue;
      const distNum = trailDist ? (trailDist[2] ?? '') : (leadDist?.[1] ?? '');
      const rawName = trailDist ? (trailDist[1] ?? '') : (leadDist?.[2] ?? '');
      const holder = parseSouthPerson(rawName);
      if (holder === null) continue;
      const isConst = /Constables/iu.test(currentOffice);
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'county', name: 'Scott County', county: 'Scott' },
        officeTitle: isConst ? 'Constable' : 'County Commission',
        bodyName: isConst ? null : 'County Commission',
        seat: `District ${distNum}`,
        holder,
        termEnd: currentTermEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else {
      const norm = normalizeTnCountyOffice(currentOffice);
      if (norm === null) continue;
      const holder = parseSouthPerson(line);
      if (holder === null) continue;
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'TN', kind: 'county', name: 'Scott County', county: 'Scott' },
        officeTitle: norm.title,
        bodyName: norm.bodyName,
        seat: norm.seat,
        holder,
        termEnd: currentTermEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      currentOffice = ''; // Single-seat county office captured.
    }
  }

  return rows;
}

export function parseTnScottSchoolBoard(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let inBoe = false;
  let currentTermEnd: string | null = null;
  let currentValid = false;

  $('p, h2, h3, h4, li').each((_i, el) => {
    const text = stripZeroWidth($(el).text());
    if (text === '') return;
    if (/^Board\s+of\s+Education$/iu.test(text)) {
      inBoe = true;
      return;
    }
    if (!inBoe) return;

    const nextElec = /next\s+election:\s*([A-Za-z]+)\s+(20\d{2})/iu.exec(text);
    if (nextElec) {
      const yr = Number(nextElec[2]);
      const mon = SOUTH_MONTH_INDEX[(nextElec[1] ?? '').toLowerCase()] ?? 8;
      currentValid = isSouthYearCurrent(yr, ctx.readOn);
      currentTermEnd = lastDayOfMonth(yr, mon);
      return;
    }

    if (!currentValid) return;
    // Matches "Rhonda Marlow Davis, 1st District (Fairview Elementary)" or "Llew Stanley, 6th District"
    const m = /^(.+?),\s*(\d+)(?:st|nd|rd|th)?\s+Distr?i?ct\b/iu.exec(text);
    if (!m) return;
    const holder = parseSouthPerson(m[1] ?? '');
    if (holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'TN', kind: 'school_district', name: tnSchoolName('Scott'), county: 'Scott' },
      officeTitle: 'Board of Education',
      bodyName: 'Board of Education',
      seat: `District ${m[2] ?? ''}`,
      holder,
      termEnd: currentTermEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

const SCOTT_TOWN_STOP_RE =
  /^(?:town\s+(?:recorder|clerk|attorney|hall|administrator|manager)|city\s+(?:recorder|clerk|attorney|manager)|recorder|clerk|police\s+chief|fire\s+chief|public\s+works|utilities|meeting\s+schedule|contact|office\s+hours|municipal\s+court|judge|director\s+of\s+schools|superintendent|google\s+sites|report\s+abuse|page\s+(?:details|updated)|search\s+this\s+site|skip\s+to\s+(?:main\s+content|navigation)|embedded\s+files)/iu;

const SCOTT_BOILERPLATE_OR_BUILDING_RE =
  /\b(?:google\s+sites?|report\s+abuse|page\s+(?:details|updated)|search\s+this\s+site|municipal\s+(?:building|bldg|center|complex)|office\s+(?:building|bldg|complex)|town\s+hall|city\s+hall|civic\s+center|community\s+center|justice\s+center|courthouse|annex|building|bldg\.?)\b/iu;

const SCOTT_CONTACT_LINE_RE =
  /(?:\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4}|\bTN\s+\d{5}\b|@|https?:\/\/|www\.|\bP\.?\s*O\.?\s*Box\b|\b(?:Highway|Hwy|Street|St\.|Road|Rd\.|Drive|Dr\.|Avenue|Ave\.|Courthouse|Plaza|Main\s+St)\b)/iu;

const SCOTT_TRAILING_CONTACT_RE =
  /(?:\s*(?:[-–—,:]\s*)?(?:\S+@\S+|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}))+\s*$/gu;

const SCOTT_SEAT_HEADING_RE = /^(?:(Seat|Ward|District)\s*#?\s*(\d{1,2}))\s*:?$/iu;

/**
 * Parses Scott County TN municipal official pages on `votescotttn.gov`
 * (`town-of-huntsville`, `town-of-oneida`, `town-of-winfield`).
 * Town pages carry no publication or term date, so undated Mayor and Alderman rows are emitted
 * cleanly with `termEnd: null`; any optional explicit next-election date is retained unless more
 * than one year past the reader floor.
 */
export function parseTnScottTownDirectory(
  html: string,
  ctx: SouthParseContext,
  townName: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  // Drop Google Sites navigation/footer chrome so menus and site footers never leak into officials.
  $('nav, footer, script, style, noscript, [role="navigation"], [role="contentinfo"]').remove();
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const blocks: string[] = [];
  $('p, h1, h2, h3, h4, li, div').each((_i, el) => {
    if ($(el).children('p, div, h1, h2, h3, h4, ul, ol').length > 0) return;
    const rawHtml = $(el).html() ?? '';
    const pieces = rawHtml.includes('<br')
      ? rawHtml
          .replace(/<br\s*\/?>/giu, '\n')
          .replace(/<[^>]+>/gu, ' ')
          .split('\n')
      : [$(el).text()];
    for (const piece of pieces) {
      const cleaned = stripZeroWidth(load(`<span>${piece}</span>`).text());
      if (cleaned !== '') blocks.push(cleaned);
    }
  });

  let section: 'mayor' | 'aldermen' | 'skip' | '' = '';
  let currentTermEnd: string | null = null;
  let beyondFloor = false;
  let pendingSeat: string | null = null;

  const pushTownRow = (
    officeTitle: 'Mayor' | 'Board of Aldermen',
    rawName: string,
    role: string | null,
    seat: string | null,
  ): void => {
    if (beyondFloor) return;
    const cleanedName = stripZeroWidth(rawName.replace(SCOTT_TRAILING_CONTACT_RE, ''));
    if (cleanedName === '' || SCOTT_BOILERPLATE_OR_BUILDING_RE.test(cleanedName)) return;
    const holder = parseSouthPerson(cleanedName);
    if (holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'TN', kind: 'town', name: townName, county: 'Scott' },
      officeTitle,
      bodyName: officeTitle === 'Board of Aldermen' ? 'Board of Mayor and Aldermen' : null,
      seat,
      holder,
      role,
      termEnd: currentTermEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  };

  for (const line of blocks) {
    if (/^(?:Town\s+of\s+(?:Huntsville|Oneida|Winfield)|Elected\s+Officials)$/iu.test(line)) {
      continue;
    }

    const nextElec = /next\s+election:\s*([A-Za-z]+)\s+(20\d{2})/iu.exec(line);
    if (nextElec) {
      const yr = Number(nextElec[2]);
      const mon = SOUTH_MONTH_INDEX[(nextElec[1] ?? '').toLowerCase()] ?? 8;
      currentTermEnd = lastDayOfMonth(yr, mon);
      beyondFloor = isTermEndBeyondReaderFloor(currentTermEnd, ctx.readOn);
      if (/^Mayor\b/iu.test(line)) {
        section = 'mayor';
        pendingSeat = null;
      } else if (/^(?:Board\s+of\s+(?:Mayor\s+and\s+)?)?Alderm[ae]n\b/iu.test(line)) {
        section = 'aldermen';
        pendingSeat = null;
      }
      continue;
    }

    if (SCOTT_TOWN_STOP_RE.test(line)) {
      section = 'skip';
      pendingSeat = null;
      continue;
    }

    if (/^(?:Town\s+)?Mayor:?$/iu.test(line)) {
      section = 'mayor';
      pendingSeat = null;
      continue;
    }
    if (/^(?:Board\s+of\s+(?:Mayor\s+and\s+)?)?Alderm[ae]n:?$/iu.test(line)) {
      section = 'aldermen';
      pendingSeat = null;
      continue;
    }

    // Inline labeled forms: "Mayor: Name" / "Mayor - Name" / "Mayor Name[, Jr]" / "Alderman: Name" / "Vice Mayor: Name"
    const lineNoTrailingContact = stripZeroWidth(line.replace(SCOTT_TRAILING_CONTACT_RE, ''));
    const inlineMayor = /^(?:Town\s+)?Mayor\s*[:–—-]\s*(.+)$/iu.exec(lineNoTrailingContact);
    if (inlineMayor?.[1]) {
      if (!SCOTT_BOILERPLATE_OR_BUILDING_RE.test(inlineMayor[1])) {
        pushTownRow('Mayor', inlineMayor[1], 'Mayor', null);
      }
      continue;
    }
    const barePrefixedMayor =
      /^(?:Town\s+)?Mayor\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s*(?:Jr\.?|Sr\.?|II|III|IV))?)$/u.exec(
        lineNoTrailingContact,
      );
    if (barePrefixedMayor?.[1] && !SCOTT_BOILERPLATE_OR_BUILDING_RE.test(barePrefixedMayor[1])) {
      pushTownRow('Mayor', barePrefixedMayor[1], 'Mayor', null);
      continue;
    }
    const inlineAlderman =
      /^(Vice\s+Mayor|Alderman|Alderwoman|Board\s+Member)\s*[:–—-]\s*(.+)$/iu.exec(
        lineNoTrailingContact,
      );
    if (inlineAlderman?.[2]) {
      if (!SCOTT_BOILERPLATE_OR_BUILDING_RE.test(inlineAlderman[2])) {
        const rawRole = stripZeroWidth(inlineAlderman[1] ?? '');
        pushTownRow(
          'Board of Aldermen',
          inlineAlderman[2],
          /^Vice\s+Mayor$/iu.test(rawRole) ? 'Vice Mayor' : null,
          pendingSeat,
        );
        pendingSeat = null;
      }
      continue;
    }
    const barePrefixedAlderman =
      /^(Vice\s+Mayor|Alderman|Alderwoman)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s*(?:Jr\.?|Sr\.?|II|III|IV))?)$/u.exec(
        lineNoTrailingContact,
      );
    if (
      barePrefixedAlderman?.[1] &&
      barePrefixedAlderman[2] &&
      !SCOTT_BOILERPLATE_OR_BUILDING_RE.test(barePrefixedAlderman[2])
    ) {
      const rawRole = stripZeroWidth(barePrefixedAlderman[1]);
      pushTownRow(
        'Board of Aldermen',
        barePrefixedAlderman[2],
        /^Vice\s+Mayor$/iu.test(rawRole) ? 'Vice Mayor' : null,
        pendingSeat,
      );
      pendingSeat = null;
      continue;
    }

    if (section === '' || section === 'skip') continue;

    // Standalone seat/ward heading inside the aldermen section (e.g. "Seat #1" on Town of Winfield).
    if (section === 'aldermen') {
      const seatHeading = SCOTT_SEAT_HEADING_RE.exec(line);
      if (seatHeading?.[1] && seatHeading[2]) {
        const label =
          seatHeading[1].charAt(0).toUpperCase() + seatHeading[1].slice(1).toLowerCase();
        pendingSeat = `${label} ${seatHeading[2]}`;
        continue;
      }
    }

    if (lineNoTrailingContact === '') continue;
    if (
      SCOTT_CONTACT_LINE_RE.test(lineNoTrailingContact) ||
      SCOTT_BOILERPLATE_OR_BUILDING_RE.test(lineNoTrailingContact)
    ) {
      continue;
    }
    if (
      /\b(?:recorder|clerk|attorney|superintendent|chief|manager|treasurer)\b/iu.test(
        lineNoTrailingContact,
      )
    ) {
      continue;
    }

    // Trailing role forms: "Jane Sample - Vice Mayor" / "Jane Sample, Vice Mayor" / "Jane Sample (Vice Mayor)"
    const roleSuffix =
      /^(.+?)(?:\s*[-–—,]\s*|\s*\()(Vice\s+Mayor|Mayor|Alderman|Alderwoman|Ward\s+\d+)\)?$/iu.exec(
        lineNoTrailingContact,
      );
    if (roleSuffix?.[1] && roleSuffix[2]) {
      const tag = stripZeroWidth(roleSuffix[2]);
      if (/^Mayor$/iu.test(tag)) {
        pushTownRow('Mayor', roleSuffix[1], 'Mayor', null);
      } else if (/^Ward\s+(\d+)$/iu.test(tag)) {
        pushTownRow('Board of Aldermen', roleSuffix[1], null, tag);
        pendingSeat = null;
      } else {
        pushTownRow(
          'Board of Aldermen',
          roleSuffix[1],
          /^Vice\s+Mayor$/iu.test(tag) ? 'Vice Mayor' : null,
          pendingSeat,
        );
        pendingSeat = null;
      }
      continue;
    }

    if (section === 'mayor') {
      pushTownRow('Mayor', lineNoTrailingContact, 'Mayor', null);
      section = '';
    } else {
      pushTownRow('Board of Aldermen', lineNoTrailingContact, null, pendingSeat);
      pendingSeat = null;
    }
  }

  return rows;
}

/**
 * Parses Scott County TN Oneida Special School District Board of Education page on `votescotttn.gov`.
 * Strictly ignores the appointed Superintendent / Director of Schools standing above the school
 * board section and reads only elected Board of Education members.
 */
export function parseTnScottOneidaSchoolBoard(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const blocks: string[] = [];
  $('p, h2, h3, h4, li, div').each((_i, el) => {
    if ($(el).children('p, div, h2, h3, h4, ul, ol').length > 0) return;
    const rawHtml = $(el).html() ?? '';
    const pieces = rawHtml.includes('<br')
      ? rawHtml
          .replace(/<br\s*\/?>/giu, '\n')
          .replace(/<[^>]+>/gu, ' ')
          .split('\n')
      : [$(el).text()];
    for (const piece of pieces) {
      const cleaned = stripZeroWidth(load(`<span>${piece}</span>`).text());
      if (cleaned !== '') blocks.push(cleaned);
    }
  });

  let inBoard = false;
  let currentTermEnd: string | null = null;
  let beyondFloor = false;

  for (const line of blocks) {
    if (/^(?:Superintendent|Director\s+of\s+Schools)\b/iu.test(line)) {
      inBoard = false;
      continue;
    }
    if (
      /^(?:Oneida\s+Special\s+School\s+District\s+)?(?:Board\s+of\s+Education|School\s+Board(?:\s+Members)?|Board\s+Members)(?:\s*\([^)]*\))?:?$/iu.test(
        line,
      )
    ) {
      inBoard = true;
      const inlineElec = /next\s+election:\s*([A-Za-z]+)\s+(20\d{2})/iu.exec(line);
      if (inlineElec) {
        const yr = Number(inlineElec[2]);
        const mon = SOUTH_MONTH_INDEX[(inlineElec[1] ?? '').toLowerCase()] ?? 8;
        currentTermEnd = lastDayOfMonth(yr, mon);
        beyondFloor = isTermEndBeyondReaderFloor(currentTermEnd, ctx.readOn);
      }
      continue;
    }

    if (!inBoard) continue;

    const nextElec = /next\s+election:\s*([A-Za-z]+)\s+(20\d{2})/iu.exec(line);
    if (nextElec) {
      const yr = Number(nextElec[2]);
      const mon = SOUTH_MONTH_INDEX[(nextElec[1] ?? '').toLowerCase()] ?? 8;
      currentTermEnd = lastDayOfMonth(yr, mon);
      beyondFloor = isTermEndBeyondReaderFloor(currentTermEnd, ctx.readOn);
      continue;
    }

    if (beyondFloor) continue;
    if (SCOTT_CONTACT_LINE_RE.test(line)) continue;
    if (
      /\b(?:superintendent|director\s+of\s+schools|principal|central\s+office|meeting|secretary)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Optional district or role suffix: "Name, Chairman" / "Name - Vice Chair" / "Name, 1st District"
    let rawName = line;
    let role: string | null = null;
    let seat: string | null = null;

    const distMatch = /^(.+?)(?:,|\s*[-–—]\s*)\s*(\d+)(?:st|nd|rd|th)?\s+Distr?i?ct\b/iu.exec(line);
    if (distMatch?.[1] && distMatch[2]) {
      rawName = distMatch[1];
      seat = `District ${distMatch[2]}`;
    } else {
      const roleMatch =
        /^(.+?)(?:\s*[-–—,]\s*|\s*\()(Chair(?:man|person|woman)?|Vice[- ]?Chair(?:man|person|woman)?|Board\s+Member|Member|Trustee)\)?$/iu.exec(
          line,
        );
      if (roleMatch?.[1] && roleMatch[2]) {
        rawName = roleMatch[1];
        const r = stripZeroWidth(roleMatch[2]);
        if (!/^(?:Board\s+)?(?:Member|Trustee)$/iu.test(r)) {
          role = r;
        }
      }
    }

    const holder = parseSouthPerson(rawName);
    if (holder === null) continue;
    pushCleanRow(rows, seen, ctx, {
      unit: {
        state: 'TN',
        kind: 'school_district',
        name: 'Oneida Special School District',
        county: 'Scott',
      },
      officeTitle: 'Board of Education',
      bodyName: 'Board of Education',
      seat,
      holder,
      role,
      termEnd: currentTermEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 16. TN Van Buren County (`vanburencountytn.com/elected_officials/index.html`)
// ---------------------------------------------------------------------------

export function parseTnVanBurenLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let countyMayorFullName = '';

  // 1. Parse single-seat county offices from text lines.
  const lines = load(
    ($('body').html() ?? '')
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|tr|td|li|h[1-6])>/giu, '\n'),
  )
    .text()
    .split('\n')
    .map((l) => stripZeroWidth(l))
    .filter(Boolean);

  let section = '';
  for (const line of lines) {
    if (
      /^(?:County\s+Mayor|Assessor\s+of\s+Property|Circuit\s+Court\s+Clerk|County\s+Clerk|Register\s+of\s+Deeds|Road\s+Supervisor|Sheriff|Trustee)$/iu.test(
        line,
      )
    ) {
      section = line;
      continue;
    }
    if (/^(?:County\s+Commissioners|School\s+Board)$/iu.test(line)) {
      section = '';
      continue;
    }
    if (section === '') continue;
    if (
      /Office:|Cell:|Email|Spencer,\s*TN|Taft\s+Drive|Deputy\s+Trustee|The\s+County\s+Mayor/iu.test(
        line,
      )
    ) {
      continue;
    }
    const nameBeforeComma = line.split(',')[0] ?? '';
    const holder = parseSouthPerson(nameBeforeComma);
    if (holder === null) continue;
    const norm = normalizeTnCountyOffice(section);
    if (norm === null) continue;
    if (norm.title === 'County Mayor') countyMayorFullName = holder.full;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'TN', kind: 'county', name: 'Van Buren County', county: 'Van Buren' },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
    section = '';
  }

  // 2. Parse 5-column District tables (County Commissioners + School Board).
  let distTableIndex = 0;
  $('table').each((_ti, table) => {
    const trs =
      $(table).children('tbody').children('tr').length > 0
        ? $(table).children('tbody').children('tr')
        : $(table).children('tr');
    if (trs.length < 2) return;
    const headerCells = $(trs[0])
      .children('td, th')
      .toArray()
      .map((td) => stripZeroWidth($(td).text()));
    if (
      headerCells.length !== 5 ||
      !headerCells.every((c, idx) => new RegExp(`^District\\s+${String(idx + 1)}$`, 'iu').test(c))
    ) {
      return;
    }

    const isSchool = distTableIndex >= 1;
    distTableIndex += 1;

    const bodyCells = $(trs[1]).children('td').toArray();
    bodyCells.forEach((td, idx) => {
      const seat = `District ${String(idx + 1)}`;
      const boldNames = $(td)
        .find('b, strong')
        .toArray()
        .map((b) => stripZeroWidth($(b).text()))
        .filter(Boolean);
      for (const rawName of boldNames) {
        const holder = parseSouthPerson(rawName);
        if (holder === null) continue;
        // Skip duplicate school-board listing for sitting County Mayor (Barry Austin moved from Dist 3 School Board to County Mayor).
        if (
          isSchool &&
          countyMayorFullName !== '' &&
          holder.full.toLowerCase() === countyMayorFullName.toLowerCase()
        ) {
          continue;
        }
        pushCleanRow(rows, seen, ctx, {
          unit: isSchool
            ? {
                state: 'TN',
                kind: 'school_district',
                name: tnSchoolName('Van Buren'),
                county: 'Van Buren',
              }
            : { state: 'TN', kind: 'county', name: 'Van Buren County', county: 'Van Buren' },
          officeTitle: isSchool ? 'Board of Education' : 'County Commission',
          bodyName: isSchool ? 'Board of Education' : 'County Commission',
          seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    });
  });

  // 3. Parse School Board row cells (`<td><p><strong>District N</strong></p><p>Name</p></td>`).
  $('td').each((_i, td) => {
    const ps = $(td)
      .find('p')
      .toArray()
      .map((p) => stripZeroWidth($(p).text()))
      .filter(Boolean);
    if (ps.length < 2) return;
    const dm = /^District\s+(\d+)$/iu.exec(ps[0] ?? '');
    if (!dm) return;
    const holder = parseSouthPerson(ps[1] ?? '');
    if (holder === null) return;
    if (
      countyMayorFullName !== '' &&
      holder.full.toLowerCase() === countyMayorFullName.toLowerCase()
    ) {
      return;
    }
    pushCleanRow(rows, seen, ctx, {
      unit: {
        state: 'TN',
        kind: 'school_district',
        name: tnSchoolName('Van Buren'),
        county: 'Van Buren',
      },
      officeTitle: 'Board of Education',
      bodyName: 'Board of Education',
      seat: `District ${dm[1] ?? ''}`,
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 17. TN Unicoi County Officeholders PDF (`2026-COUNTY-OFFICEHOLDERS.pdf`)
// ---------------------------------------------------------------------------

export function parseTnUnicoiLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const line of page) {
      const first = joinPdfItems(line.filter((it) => it.x < 160));
      const last = joinPdfItems(line.filter((it) => it.x >= 160 && it.x < 255));
      const office = joinPdfItems(line.filter((it) => it.x >= 255 && it.x < 495));
      const term = joinPdfItems(line.filter((it) => it.x >= 495));

      if (first === '' || last === '' || office === '' || /^FIRST\s+NAME$/iu.test(first)) continue;
      const endYear = parseTnTermEndYear(term);
      if (endYear === null || !isSouthYearCurrent(endYear, ctx.readOn)) continue;

      const norm = normalizeTnCountyOffice(office);
      if (norm === null) continue;
      const holder = parseSouthPerson(`${first} ${last}`);
      if (holder === null) continue;

      pushCleanRow(rows, seen, ctx, {
        unit:
          norm.kind === 'school_district'
            ? {
                state: 'TN',
                kind: 'school_district',
                name: tnSchoolName('Unicoi'),
                county: 'Unicoi',
              }
            : { state: 'TN', kind: 'county', name: 'Unicoi County', county: 'Unicoi' },
        officeTitle: norm.title,
        bodyName: norm.bodyName,
        seat: norm.seat,
        holder,
        termEnd: `${String(endYear)}-08-31`,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 18. TN Pickett County Officeholders PDF (`pickettelection.info/OfficeHolders.pdf`, undated)
// ---------------------------------------------------------------------------

/**
 * Parses Pickett County Election Commission's undated `OfficeHolders.pdf` (30 local seats across
 * county constitutional officers, county commissioners, school board, and Byrdstown officials).
 * Strictly emits `asOf: null` because the official PDF prints no issue date, and strips any
 * contact text before constructing `DirectoryRow` records.
 */
export function parseTnPickettLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  type PickettSection = 'county' | 'commission' | 'school' | 'byrdstown' | 'skip';
  let section: PickettSection = 'county';

  for (const page of pages) {
    for (const line of page) {
      const fullLine = stripZeroWidth(joinPdfItems(line));
      if (fullLine === '') continue;
      if (
        TN_SKIP_SECTION_RE.test(fullLine) ||
        /\b(?:federal|state\s+senator|state\s+representative|u\.?s\.?\s+senator|governor)\b/iu.test(
          fullLine,
        )
      ) {
        section = 'skip';
        continue;
      }
      if (
        /^pickett\s+county\s+(?:office\s*holders?|elected\s+officials?|officials?)\b/iu.test(
          fullLine,
        )
      ) {
        section = 'county';
        continue;
      }
      if (/^(?:pickett\s+)?county\s+commission(?:ers?)?$/iu.test(fullLine)) {
        section = 'commission';
        continue;
      }
      if (/^(?:pickett\s+county\s+)?(?:school\s+board|board\s+of\s+education)$/iu.test(fullLine)) {
        section = 'school';
        continue;
      }
      if (/^(?:town\s+of\s+)?byrdstown\b/iu.test(fullLine) && !/[-–—:]/u.test(fullLine)) {
        section = 'byrdstown';
        continue;
      }
      if (section === 'skip') continue;

      // Strip phone numbers (7- or 10-digit), emails, PO boxes, and street addresses before parsing name/office.
      const scrubPickettContact = (value: string): string =>
        value
          .replace(/\S+@\S+/gu, ' ')
          .replace(/(?:\(?\d{3}\)?[\s.-]?)?\b\d{3}[\s.-]\d{4}\b/gu, ' ')
          .replace(/\bP\.?\s*O\.?\s*Box\b.*$/iu, ' ')
          .replace(
            /\b\d{1,5}\s+[A-Za-z0-9 .]+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Hwy|Highway)\b.*$/iu,
            ' ',
          )
          .replace(/\s+/gu, ' ')
          .trim();

      const sanitized = scrubPickettContact(fullLine);
      if (sanitized === '') continue;

      // Support both two-column (`x < 250` office, `x >= 250` name) and delimiter (`Office - Name` / `Office: Name`) rows.
      const leftCol = stripZeroWidth(joinPdfItems(line.filter((it) => it.x < 250)));
      const rightCol = scrubPickettContact(
        stripZeroWidth(joinPdfItems(line.filter((it) => it.x >= 250))),
      );

      let rawOffice = '';
      let rawName = '';
      if (leftCol !== '' && rightCol !== '' && !/^(?:office|position|title)$/iu.test(leftCol)) {
        rawOffice = leftCol;
        rawName = rightCol;
      } else {
        const delim = /^(.+?)\s*(?:[-–—:]|\t)\s*(.+)$/u.exec(sanitized);
        if (delim?.[1] !== undefined && delim[2] !== undefined) {
          rawOffice = delim[1].trim();
          rawName = delim[2].trim();
        }
      }
      if (rawOffice === '' || rawName === '') continue;

      const holder = parseSouthPerson(rawName);
      if (holder === null) continue;

      if (section === 'byrdstown' || /\bbyrdstown\b/iu.test(rawOffice)) {
        const isMayor = /\bmayor\b/iu.test(rawOffice) && !/\balderm/iu.test(rawOffice);
        const isAlderman = /\balderm(?:an|en)\b/iu.test(rawOffice);
        if (!isMayor && !isAlderman) continue;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'city', name: 'Byrdstown', county: 'Pickett' },
          officeTitle: isMayor ? 'Mayor' : 'Board of Aldermen',
          bodyName: isMayor ? null : 'Board of Aldermen',
          seat: null,
          holder,
          asOf: null,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      if (
        section === 'commission' &&
        !/\b(?:mayor|sheriff|trustee|clerk|register|assessor|school|road|highway)\b/iu.test(
          rawOffice,
        )
      ) {
        const distMatch = /(?:district|dist\.?)\s*(\d{1,2})/iu.exec(rawOffice);
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'TN', kind: 'county', name: 'Pickett County', county: 'Pickett' },
          officeTitle: 'County Commission',
          bodyName: 'County Commission',
          seat: distMatch?.[1] ? `District ${distMatch[1]}` : null,
          holder,
          asOf: null,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      if (
        section === 'school' &&
        !/\b(?:mayor|sheriff|trustee|clerk|register|assessor|commission|road|highway)\b/iu.test(
          rawOffice,
        )
      ) {
        const distMatch = /(?:district|dist\.?|zone)\s*(\d{1,2})/iu.exec(rawOffice);
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'TN',
            kind: 'school_district',
            name: tnSchoolName('Pickett'),
            county: 'Pickett',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: distMatch?.[1] ? `District ${distMatch[1]}` : null,
          holder,
          asOf: null,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        continue;
      }

      const norm = normalizeTnCountyOffice(rawOffice);
      if (norm === null) continue;
      pushCleanRow(rows, seen, ctx, {
        unit:
          norm.kind === 'school_district'
            ? {
                state: 'TN',
                kind: 'school_district',
                name: tnSchoolName('Pickett'),
                county: 'Pickett',
              }
            : { state: 'TN', kind: 'county', name: 'Pickett County', county: 'Pickett' },
        officeTitle: norm.title,
        bodyName: norm.bodyName,
        seat: norm.seat,
        holder,
        asOf: null,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
  }

  return rows;
}
