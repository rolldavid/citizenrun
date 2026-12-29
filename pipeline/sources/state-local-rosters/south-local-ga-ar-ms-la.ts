// Georgia, Arkansas, Mississippi, and Louisiana county, regional, school-board, and municipal
// local directory parsers for `shape: 'south_local_directory'`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  extractDocxTables,
  isSouthTermCurrent,
  isSouthYearCurrent,
  joinPdfItems,
  lastDayOfMonth,
  parseSouthPerson,
  pushCleanRow,
  SOUTH_MONTH_INDEX,
  SOUTH_REJECT_STAFF_RE,
  stripZeroWidth,
  type SouthParseContext,
} from './south-local-shared.ts';
import {
  readFailure,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from './types.ts';

export const SOURCE_IDS = ['ga-cancelled-election-notices'] as const;

function normalizeGaCountyOffice(raw: string): {
  readonly kind: 'county' | 'school_district' | 'special_district';
  readonly title: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  const t = stripZeroWidth(raw);
  if (/^(?:chief\s+executive\s+officer|ceo)$/iu.test(t)) {
    return {
      kind: 'county',
      title: 'Chief Executive Officer',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (
    /^clerk\s+of\s+(?:superior|the\s+superior)\s+court$/iu.test(t) ||
    /^clerk\s+superior\s+ct\.?$/iu.test(t)
  ) {
    return {
      kind: 'county',
      title: 'Clerk of Superior Court',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (/^sheriff$/iu.test(t)) {
    return { kind: 'county', title: 'Sheriff', bodyName: null, seat: null, role: null };
  }
  if (/^tax\s+commissioner$/iu.test(t)) {
    return { kind: 'county', title: 'Tax Commissioner', bodyName: null, seat: null, role: null };
  }
  if (/^coroner$/iu.test(t)) {
    return { kind: 'county', title: 'Coroner', bodyName: null, seat: null, role: null };
  }
  if (
    /^(?:judge\s+of\s+probate\s+court|probate\s+(?:court\s+)?judge|judge\s+probate|probate\s*\/\s*magistrate\s+judge)$/iu.test(
      t,
    )
  ) {
    return { kind: 'county', title: 'Probate Judge', bodyName: null, seat: null, role: null };
  }
  if (/^(?:chief\s+)?magistrate(?:\s+(?:court\s+)?judge)?$/iu.test(t)) {
    return { kind: 'county', title: 'Chief Magistrate', bodyName: null, seat: null, role: null };
  }
  if (
    /^(?:sr\.?\s+|chief\s+|associate\s+)?(?:judge\s+of\s+)?state\s+court(?:\s+judges?)?$/iu.test(t)
  ) {
    return { kind: 'county', title: 'State Court Judge', bodyName: null, seat: null, role: null };
  }
  if (/^solicitor[\s-]*general$/iu.test(t)) {
    return { kind: 'county', title: 'Solicitor-General', bodyName: null, seat: null, role: null };
  }
  if (/^district\s+attorney$/iu.test(t)) {
    return { kind: 'county', title: 'District Attorney', bodyName: null, seat: null, role: null };
  }
  if (/^county\s+surveyor$|^surveyor$/iu.test(t)) {
    return { kind: 'county', title: 'County Surveyor', bodyName: null, seat: null, role: null };
  }
  if (/soil\s*(?:&|and)\s*water\s+conservation/iu.test(t)) {
    return {
      kind: 'special_district',
      title: 'Soil and Water Conservation District Supervisor',
      bodyName: 'Soil and Water Conservation District',
      seat: null,
      role: null,
    };
  }
  const boeMatch =
    /^(?:board\s+of\s+education|school\s+board|boe)(?:\s*[-,:]?\s*(?:(chair(?:man|person)?)|(?:(district|dist\.?|post)\s*(\d+))))?$/iu.exec(
      t,
    );
  if (boeMatch) {
    const isChair = Boolean(boeMatch[1]);
    const seat = boeMatch[3]
      ? `${/^post$/iu.test(boeMatch[2] ?? '') ? 'Post' : 'District'} ${boeMatch[3]}`
      : isChair
        ? 'Chair'
        : null;
    return {
      kind: 'school_district',
      title: 'Board of Education',
      bodyName: 'Board of Education',
      seat,
      role: isChair ? 'Chair' : null,
    };
  }
  const commMatch =
    /^(?:county\s+)?commission(?:er)?(?:\s*[-,:]?\s*(?:(chair(?:man|person)?)|\((?:at[- ]large\s+)?(district|post)\s*(\d+)\)|(post|district|dist\.?)\s*(\d+)(?:\s+(chair(?:man|person)?))?))$/iu.exec(
      t,
    );
  if (commMatch) {
    const isChair = Boolean(commMatch[1] || commMatch[6]);
    const kindWord = commMatch[2] ?? commMatch[4] ?? '';
    const num = commMatch[3] ?? commMatch[5] ?? '';
    const seat = num
      ? `${/^post$/iu.test(kindWord) ? 'Post' : 'District'} ${num}`
      : isChair
        ? 'Chair'
        : null;
    return {
      kind: 'county',
      title: 'Board of Commissioners',
      bodyName: 'Board of Commissioners',
      seat,
      role: isChair ? 'Chair' : null,
    };
  }
  return null;
}

function parseExplicitTermIso(raw: string): string | null {
  const text = stripZeroWidth(raw);
  // MM/DD/YYYY
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (mdy) {
    return `${mdy[3] ?? ''}-${String(Number(mdy[1])).padStart(2, '0')}-${String(Number(mdy[2])).padStart(2, '0')}`;
  }
  // Month DD, YYYY (e.g., Dec. 31, 2028 or December 31, 2028)
  const monDayYr = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(text);
  if (monDayYr) {
    const m = SOUTH_MONTH_INDEX[(monDayYr[1] ?? '').toLowerCase()];
    if (m !== undefined) {
      return `${monDayYr[3] ?? ''}-${String(m).padStart(2, '0')}-${String(Number(monDayYr[2])).padStart(2, '0')}`;
    }
  }
  // Month YYYY (e.g., December 2028)
  const monYr = /\b([A-Za-z]{3,9})\.?\s+(20\d{2})\b/u.exec(text);
  if (monYr) {
    const m = SOUTH_MONTH_INDEX[(monYr[1] ?? '').toLowerCase()];
    if (m !== undefined) {
      return lastDayOfMonth(Number(monYr[2]), m);
    }
  }
  return null;
}

function gaSchoolUnitName(county: string): string {
  return `${county} County School District`;
}

// ---------------------------------------------------------------------------
// 1. Georgia — DeKalb County Elected Officials PDF (2-column cards, pages 5-11)
// ---------------------------------------------------------------------------

type DeKalbSection = 'none' | 'commission' | 'countywide' | 'probate' | 'boe' | 'swcd';

export function parseGaDeKalbLocalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let section: DeKalbSection = 'none';

  const processColumn = (colLines: readonly string[], currentSection: DeKalbSection): void => {
    if (currentSection === 'none') return;
    let pendingLabel: string | null = null;
    let pendingName: string | null = null;

    for (const line of colLines) {
      if (line === '' || /^ELECTED\s+OFFICIALS$/iu.test(line)) continue;
      const termMatch = /\(Term\s+Ends[^)]*?\b(20\d{2})\b[^)]*\)/iu.exec(line);
      if (termMatch && pendingLabel !== null && pendingName !== null) {
        const termIso = parseExplicitTermIso(termMatch[0]) ?? `${termMatch[1] ?? ''}-12-31`;
        if (isSouthTermCurrent(termIso, ctx.readOn)) {
          const holder = parseSouthPerson(pendingName);
          if (holder !== null) {
            emitDeKalbCard(rows, seen, currentSection, pendingLabel, holder, termIso, ctx);
          }
        }
        pendingLabel = null;
        pendingName = null;
        continue;
      }

      // Skip address, phone, email, and boilerplate lines.
      if (
        /@|\d{3}-\d{3}-\d{4}|\bGA\s+\d{5}\b|\b\d{2,5}\s+[A-Za-z]|DeKalb\s+County\s+Board\s+of\s+Education|Judicial\s+Tower|Suite\s+\d|Ste\s+\d/iu.test(
          line,
        )
      ) {
        continue;
      }

      // Label lines are uppercase titles or DISTRICT N.
      const isLabel =
        /^(?:CHIEF\s+EXECUTIVE\s+OFFICER|DISTRICT\s+\d+|DISTRICT\s+ATTORNEY|CLERK\s+OF\s+SUPERIOR\s+COURT|SOLICITOR-GENERAL|SHERIFF|TAX\s+COMMISSIONER|CHIEF\s+MAGISTRATE|PROBATE\s+JUDGE|JUDGE\s+OF\s+PROBATE|SOIL\s+&\s+WATER|SUPERVISOR|GROUP\s+\d+|POST\s+\d+)$/iu.test(
          line,
        ) ||
        (line === line.toUpperCase() && /[A-Z]{3}/u.test(line) && line.length <= 45);

      if (isLabel) {
        pendingLabel = line;
        pendingName = null;
      } else if (pendingLabel !== null && pendingName === null) {
        pendingName = line;
      }
    }
  };

  for (const page of pages) {
    // Split page vertically into segments separated by centered section headers.
    let leftCol: string[] = [];
    let rightCol: string[] = [];

    const flush = () => {
      processColumn(leftCol, section);
      processColumn(rightCol, section);
      leftCol = [];
      rightCol = [];
    };

    for (const line of page) {
      const full = joinPdfItems(line);
      const minX = line[0]?.x ?? 0;

      if (minX >= 110 && /CEO\s*&\s*BOARD\s+OF\s+COMMISSIONERS/iu.test(full)) {
        flush();
        section = 'commission';
        continue;
      }
      if (minX >= 110 && /COUNTYWIDE\s+OFFICIALS/iu.test(full)) {
        flush();
        section = 'countywide';
        continue;
      }
      if (minX >= 110 && /PROBATE\s+COURT/iu.test(full)) {
        flush();
        section = 'probate';
        continue;
      }
      if (minX >= 110 && /BOARD\s+OF\s+EDUCATION/iu.test(full)) {
        flush();
        section = 'boe';
        continue;
      }
      if (minX >= 110 && /SOIL\s*(?:&|AND)\s*WATER\s+CONSERVATION/iu.test(full)) {
        flush();
        section = 'swcd';
        continue;
      }
      if (
        minX >= 110 &&
        /(?:SUPERIOR\s+COURT|STATE\s+COURT|U\.?S\.?\s+|CONGRESS|GENERAL\s+ASSEMBLY|STATE\s+SENATE|STATE\s+HOUSE|MUNICIPAL)/iu.test(
          full,
        )
      ) {
        flush();
        section = 'none';
        continue;
      }

      if (section === 'none') continue;
      const left = joinPdfItems(line.filter((it) => it.x < 280));
      const right = joinPdfItems(line.filter((it) => it.x >= 280));
      if (left !== '') leftCol.push(left);
      if (right !== '') rightCol.push(right);
    }
    flush();
  }

  return rows;
}

function emitDeKalbCard(
  rows: DirectoryRow[],
  seen: Set<string>,
  section: DeKalbSection,
  label: string,
  holder: NonNullable<ReturnType<typeof parseSouthPerson>>,
  termEnd: string,
  ctx: SouthParseContext,
): void {
  if (section === 'commission') {
    if (/CHIEF\s+EXECUTIVE\s+OFFICER/iu.test(label)) {
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'GA', kind: 'county', name: 'DeKalb County', county: 'DeKalb' },
        officeTitle: 'Chief Executive Officer',
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else {
      const dm = /DISTRICT\s+(\d+)/iu.exec(label);
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'GA', kind: 'county', name: 'DeKalb County', county: 'DeKalb' },
        officeTitle: 'Board of Commissioners',
        bodyName: 'Board of Commissioners',
        seat: dm ? `District ${dm[1] ?? ''}` : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    }
    return;
  }
  if (section === 'boe') {
    const dm = /DISTRICT\s+(\d+)/iu.exec(label);
    pushCleanRow(rows, seen, ctx, {
      unit: {
        state: 'GA',
        kind: 'school_district',
        name: 'DeKalb County School District',
        county: 'DeKalb',
      },
      officeTitle: 'Board of Education',
      bodyName: 'Board of Education',
      seat: dm ? `District ${dm[1] ?? ''}` : null,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
    return;
  }
  if (section === 'probate') {
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind: 'county', name: 'DeKalb County', county: 'DeKalb' },
      officeTitle: 'Probate Judge',
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
    return;
  }
  if (section === 'swcd') {
    pushCleanRow(rows, seen, ctx, {
      unit: {
        state: 'GA',
        kind: 'special_district',
        name: 'DeKalb County Soil and Water Conservation District',
        county: 'DeKalb',
      },
      officeTitle: 'Soil and Water Conservation District Supervisor',
      bodyName: 'Soil and Water Conservation District',
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
    return;
  }
  if (section === 'countywide') {
    const norm = normalizeGaCountyOffice(label);
    if (norm === null || norm.kind !== 'county') return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind: 'county', name: 'DeKalb County', county: 'DeKalb' },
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

// ---------------------------------------------------------------------------
// 2. Georgia — Houston County Elected Officials HTML
// ---------------------------------------------------------------------------

export function parseGaHoustonLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const header = stripZeroWidth($(table).prevAll('h2, h3, h4, p, strong').first().text());
    const tableText = stripZeroWidth($(table).text());
    if (
      /US\s*&\s*State|Congressional|General\s+Assembly/iu.test(header) ||
      /\bGovernor\b/u.test(tableText)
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
        if (cells.length < 3) return;
        const officeRaw = cells[0] ?? '';
        const termRaw = cells[1] ?? '';
        const nameRaw = cells[2] ?? '';
        if (/^OFFICE$/iu.test(officeRaw) || /appointed/iu.test(termRaw)) return;

        const years = [...termRaw.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
        const runYear = years.at(-1);
        if (runYear === undefined || !isSouthYearCurrent(runYear, ctx.readOn)) return;

        const norm = normalizeGaCountyOffice(officeRaw);
        if (norm === null) return;
        const holder = parseSouthPerson(nameRaw);
        if (holder === null) return;

        pushCleanRow(rows, seen, ctx, {
          unit:
            norm.kind === 'school_district'
              ? {
                  state: 'GA',
                  kind: 'school_district',
                  name: gaSchoolUnitName('Houston'),
                  county: 'Houston',
                }
              : { state: 'GA', kind: 'county', name: 'Houston County', county: 'Houston' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
          role: norm.role,
          holder,
          termEnd: `${String(runYear)}-12-31`,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 3. Georgia — Effingham County Current Local Officials HTML
// ---------------------------------------------------------------------------

export function parseGaEffinghamLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const sectionText = stripZeroWidth(
      $(table).closest('li, div, section').find('h2, h3, h4').first().text() ||
        $(table).prevAll('h2, h3, h4, p').first().text(),
    );
    const fullTable = stripZeroWidth($(table).text());
    const isBoe =
      /Board\s+of\s+Education/iu.test(sectionText) || /Board\s+of\s+Education/iu.test(fullTable);
    const isComm =
      /Board\s+of\s+Commissioners/iu.test(sectionText) || /\bChairman\b/iu.test(fullTable);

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
        const termCell = cells.at(-1) ?? '';
        if (/^(?:Office|District|Seat)$/iu.test(col0)) return;

        const yrMatch = /\b(20\d{2})\b/u.exec(termCell);
        if (!yrMatch || !isSouthYearCurrent(Number(yrMatch[1]), ctx.readOn)) return;
        const termEnd = `${yrMatch[1] ?? ''}-12-31`;

        const holder = parseSouthPerson(col1);
        if (holder === null) return;

        if (isBoe) {
          const dm = /District\s+(\d+)/iu.exec(col0);
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'GA',
              kind: 'school_district',
              name: gaSchoolUnitName('Effingham'),
              county: 'Effingham',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat: dm ? `District ${dm[1] ?? ''}` : /Chair/iu.test(col0) ? 'Chair' : col0,
            role: /Chair/iu.test(col0) ? 'Chair' : null,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          return;
        }

        const norm = normalizeGaCountyOffice(col0);
        if (norm !== null) {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'GA', kind: 'county', name: 'Effingham County', county: 'Effingham' },
            officeTitle: norm.title,
            bodyName: norm.bodyName,
            seat: norm.seat,
            role: norm.role,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else if (isComm && /^(?:Chairman|Chair|District\s+\d+)$/iu.test(col0)) {
          const dm = /District\s+(\d+)/iu.exec(col0);
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'GA', kind: 'county', name: 'Effingham County', county: 'Effingham' },
            officeTitle: 'Board of Commissioners',
            bodyName: 'Board of Commissioners',
            seat: dm ? `District ${dm[1] ?? ''}` : 'Chair',
            role: /Chair/iu.test(col0) ? 'Chair' : null,
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 4. Georgia — Fayette County Elected Officials HTML cards
// ---------------------------------------------------------------------------

export function parseGaFayetteLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('span.rz-business-desc').each((_i, el) => {
    const officeRaw = stripZeroWidth($(el).prevAll('h2, h3').first().text());
    const descHtml = $(el).html() ?? '';
    const descLines = load(descHtml.replace(/<br\s*\/?>/giu, '\n'))
      .text()
      .split('\n')
      .map((s) => stripZeroWidth(s))
      .filter(Boolean);
    const fullDesc = descLines.join(' ');
    const termMatch = /Term\s+expires?:\s*([A-Za-z0-9/., -]+)/iu.exec(fullDesc);
    if (!termMatch) return;
    const termIso = parseExplicitTermIso(termMatch[1] ?? '');
    if (termIso === null || !isSouthTermCurrent(termIso, ctx.readOn)) return;

    const nameRaw = descLines[0] ?? '';
    const holder = parseSouthPerson(nameRaw);
    if (holder === null) return;

    const role = /\bChairman\b/iu.test(nameRaw)
      ? 'Chair'
      : /\bVice\s+Chairman\b/iu.test(nameRaw)
        ? 'Vice Chair'
        : null;

    const boeMatch =
      /^Board\s+of\s+Education(?:\s*\(?(?:District|Dist\.?|Post)\s*(\d+)\)?)?/iu.exec(officeRaw);
    if (boeMatch) {
      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'GA',
          kind: 'school_district',
          name: gaSchoolUnitName('Fayette'),
          county: 'Fayette',
        },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: boeMatch[1] ? `District ${boeMatch[1]}` : null,
        role,
        holder,
        termEnd: termIso,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    const norm = normalizeGaCountyOffice(officeRaw);
    if (norm === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit:
        norm.kind === 'school_district'
          ? {
              state: 'GA',
              kind: 'school_district',
              name: gaSchoolUnitName('Fayette'),
              county: 'Fayette',
            }
          : { state: 'GA', kind: 'county', name: 'Fayette County', county: 'Fayette' },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      role: role ?? norm.role,
      holder,
      termEnd: termIso,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 5. Georgia — Forsyth County Contact Elected Officials HTML
// ---------------------------------------------------------------------------

export function parseGaForsythLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let section = '';
  let subOffice = '';
  $('h2, h3, h4').each((_i, el) => {
    const tag = el.tagName.toLowerCase();
    const text = stripZeroWidth($(el).text());
    if (tag === 'h2') {
      section = text;
      subOffice = '';
      return;
    }
    if (/^(?:Term\s+length|Position\s+is)$/iu.test(text)) return;
    if (
      /Federal|State\s+Senate|State\s+House|Congress|General\s+Assembly|Municipal|Cumming/iu.test(
        section,
      )
    ) {
      return;
    }
    // In countywide sections, h3 is the office heading (e.g., "Sheriff") and h4 is the official's name.
    if (tag === 'h3' && normalizeGaCountyOffice(text) !== null) {
      subOffice = text;
      return;
    }

    const nextText = stripZeroWidth($(el).next('p').text() || $(el).parent().text());
    if (/\b(?:appointment\s+ends|appointed|interim)\b/iu.test(nextText)) return;
    const termMatch = /Term\s+expires?:\s*([A-Za-z]+\.?\s+\d{1,2},?\s+20\d{2})/iu.exec(nextText);
    if (!termMatch) return;
    const termIso = parseExplicitTermIso(termMatch[1] ?? '');
    if (termIso === null || !isSouthTermCurrent(termIso, ctx.readOn)) return;

    const holder = parseSouthPerson(text);
    if (holder === null) return;

    if (/County\s+Commissioners/iu.test(section)) {
      const dm = /District\s+(\d+)/iu.exec(nextText);
      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'GA', kind: 'county', name: 'Forsyth County', county: 'Forsyth' },
        officeTitle: 'Board of Commissioners',
        bodyName: 'Board of Commissioners',
        seat: dm ? `District ${dm[1] ?? ''}` : null,
        holder,
        termEnd: termIso,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else if (/County\s+School\s+Board|Board\s+of\s+Education/iu.test(section)) {
      const dm = /District\s+(\d+)/iu.exec(nextText);
      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'GA',
          kind: 'school_district',
          name: gaSchoolUnitName('Forsyth'),
          county: 'Forsyth',
        },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: dm ? `District ${dm[1] ?? ''}` : null,
        holder,
        termEnd: termIso,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
    } else {
      const norm = normalizeGaCountyOffice(subOffice || section);
      if (norm !== null && norm.kind === 'county') {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'county', name: 'Forsyth County', county: 'Forsyth' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
          holder,
          termEnd: termIso,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 6. Georgia — Henry County Elected Officials HTML
// ---------------------------------------------------------------------------

export function parseGaHenryLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const heading = stripZeroWidth($(table).prevAll('h2, h3, h4').first().text());
    if (/Executive\s+Leadership|Federal|State\s+|Congress|General\s+Assembly/iu.test(heading))
      return;

    const isComm = /Board\s+of\s+Commissioners/iu.test(heading);
    const isBoe = /Board\s+of\s+Education/iu.test(heading);
    const isCountyElected = /Henry\s+County\s+Elected\s+Officials/iu.test(heading);
    if (!isComm && !isBoe && !isCountyElected) return;

    let currentCountyOffice: ReturnType<typeof normalizeGaCountyOffice> = null;

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length === 0) return;
        const first = cells[0] ?? '';
        if (/^(?:District|Office|Seat)$/iu.test(first)) return;

        if (isComm || isBoe) {
          if (cells.length < 3) return;
          const seatRaw = cells[0] ?? '';
          const nameRaw = cells[1] ?? '';
          const termRaw = cells[2] ?? '';
          const yr = /\b(20\d{2})\b/u.exec(termRaw);
          if (!yr || !isSouthYearCurrent(Number(yr[1]), ctx.readOn)) return;
          const holder = parseSouthPerson(nameRaw);
          if (holder === null) return;
          const dm = /District\s+(\d+)/iu.exec(seatRaw);
          const isChair = /Chair/iu.test(seatRaw);
          pushCleanRow(rows, seen, ctx, {
            unit: isBoe
              ? {
                  state: 'GA',
                  kind: 'school_district',
                  name: gaSchoolUnitName('Henry'),
                  county: 'Henry',
                }
              : { state: 'GA', kind: 'county', name: 'Henry County', county: 'Henry' },
            officeTitle: isBoe ? 'Board of Education' : 'Board of Commissioners',
            bodyName: isBoe ? 'Board of Education' : 'Board of Commissioners',
            seat: dm ? `District ${dm[1] ?? ''}` : isChair ? 'Chair' : null,
            role: isChair ? 'Chair' : null,
            holder,
            termEnd: `${yr[1] ?? ''}-12-31`,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          return;
        }

        // Henry County Elected Officials table puts office title in col 0 on one row, and
        // official name (with optional <br> address) in col 1 alongside Term End in col 2.
        const tdEls = $(tr).find('td, th').toArray();
        const col0FirstLine = stripZeroWidth(
          load(($(tdEls[0]).html() ?? '').replace(/<br\s*\/?>/giu, '\n'))
            .text()
            .split('\n')[0] ?? '',
        )
          .replace(/\(.*$/u, '')
          .trim();
        const col1FirstLine = stripZeroWidth(
          load(($(tdEls[1]).html() ?? '').replace(/<br\s*\/?>/giu, '\n'))
            .text()
            .split('\n')[0] ?? '',
        )
          .replace(/\d{3}-\d{3}-\d{4}.*$/u, '')
          .trim();

        const lastCell = cells.at(-1) ?? '';
        const yr = /\b(20\d{2})\b/u.exec(lastCell);

        if (col0FirstLine !== '') {
          const norm = normalizeGaCountyOffice(col0FirstLine);
          if (norm !== null) currentCountyOffice = norm;
        }

        if (
          yr !== null &&
          currentCountyOffice !== null &&
          isSouthYearCurrent(Number(yr[1]), ctx.readOn)
        ) {
          const nameCandidate = col1FirstLine !== '' ? col1FirstLine : col0FirstLine;
          const holder = parseSouthPerson(nameCandidate);
          if (holder !== null) {
            pushCleanRow(rows, seen, ctx, {
              unit: { state: 'GA', kind: 'county', name: 'Henry County', county: 'Henry' },
              officeTitle: currentCountyOffice.title,
              bodyName: currentCountyOffice.bodyName,
              seat: currentCountyOffice.seat,
              holder,
              termEnd: `${yr[1] ?? ''}-12-31`,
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
// 7. Georgia — Oconee County Elected Officials HTML (`<h2>Office: Name</h2>`)
// ---------------------------------------------------------------------------

export function parseGaOconeeLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h2').each((_i, el) => {
    const heading = stripZeroWidth($(el).text());
    const colonIdx = heading.indexOf(':');
    if (colonIdx === -1) return;
    const officeRaw = stripZeroWidth(heading.slice(0, colonIdx));
    const nameRaw = stripZeroWidth(heading.slice(colonIdx + 1));

    const detail = stripZeroWidth($(el).next('p').text());
    const termMatch = /Term:\s*[^0-9]*\d{4}\s*[-–—]\s*(?:([A-Za-z]+)\s+)?(20\d{2})/iu.exec(detail);
    if (!termMatch) return;
    const endYear = Number(termMatch[2]);
    if (!isSouthYearCurrent(endYear, ctx.readOn)) return;
    const month = termMatch[1] ? (SOUTH_MONTH_INDEX[termMatch[1].toLowerCase()] ?? 12) : 12;
    const termEnd = lastDayOfMonth(endYear, month);

    const holder = parseSouthPerson(nameRaw);
    if (holder === null) return;

    const boeMatch = /^Board\s+of\s+Education\s+(?:(Chair(?:man|person)?)|Post\s+(\d+))$/iu.exec(
      officeRaw,
    );
    if (boeMatch) {
      pushCleanRow(rows, seen, ctx, {
        unit: {
          state: 'GA',
          kind: 'school_district',
          name: gaSchoolUnitName('Oconee'),
          county: 'Oconee',
        },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: boeMatch[2] ? `Post ${boeMatch[2]}` : 'Chair',
        role: boeMatch[1] ? 'Chair' : null,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    const norm = normalizeGaCountyOffice(officeRaw);
    if (norm === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit:
        norm.kind === 'school_district'
          ? {
              state: 'GA',
              kind: 'school_district',
              name: gaSchoolUnitName('Oconee'),
              county: 'Oconee',
            }
          : { state: 'GA', kind: 'county', name: 'Oconee County', county: 'Oconee' },
      officeTitle: norm.title,
      bodyName: norm.bodyName,
      seat: norm.seat,
      role: norm.role,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 8. Georgia — Talbot County Elected Officials HTML
// ---------------------------------------------------------------------------

export function parseGaTalbotLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const captionOrPrev = stripZeroWidth(
      $(table).find('caption').text() || $(table).prevAll('h2, h3, h4, p, strong').first().text(),
    );
    const tableText = stripZeroWidth($(table).text());
    const isBoe =
      /Board\s+of\s+Education/iu.test(captionOrPrev) || /Board\s+of\s+Education/iu.test(tableText);
    const isComm =
      /County\s+Commissioners/iu.test(captionOrPrev) ||
      /CommissionerTerm\s+Expires/iu.test(tableText);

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
        const col2 = cells[2] ?? '';
        if (/^(?:District|Board\s+of\s+Education|Office|Position)$/iu.test(col0)) return;

        const termIso = parseExplicitTermIso(col2);
        if (termIso === null || !isSouthTermCurrent(termIso, ctx.readOn)) return;
        const holder = parseSouthPerson(col1);
        if (holder === null) return;
        const role = /\(Chair(?:man|person)?\)/iu.test(col1) ? 'Chair' : null;

        if (isBoe) {
          const dm = /District\s+(\d+)/iu.exec(col0);
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'GA',
              kind: 'school_district',
              name: gaSchoolUnitName('Talbot'),
              county: 'Talbot',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat: dm ? `District ${dm[1] ?? ''}` : col0,
            role,
            holder,
            termEnd: termIso,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          return;
        }
        if (isComm) {
          const dm = /District\s+(\d+)/iu.exec(col0);
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'GA', kind: 'county', name: 'Talbot County', county: 'Talbot' },
            officeTitle: 'Board of Commissioners',
            bodyName: 'Board of Commissioners',
            seat: dm ? `District ${dm[1] ?? ''}` : col0,
            role,
            holder,
            termEnd: termIso,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
          return;
        }
        const norm = normalizeGaCountyOffice(col0);
        if (norm !== null) {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'GA', kind: 'county', name: 'Talbot County', county: 'Talbot' },
            officeTitle: norm.title,
            bodyName: norm.bodyName,
            seat: norm.seat,
            role: role ?? norm.role,
            holder,
            termEnd: termIso,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 9. Georgia — Walker County Elected Officials DOCX
// ---------------------------------------------------------------------------

export function parseGaWalkerLocalDirectoryDocx(
  bytes: Uint8Array,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const tables = extractDocxTables(bytes);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const table of tables) {
    // Identify whether this table belongs to Walker County Constitutional Officers, Commission,
    // or Board of Education by inspecting its office labels.
    const joined = table.map((r) => r.join(' ')).join('\n');
    if (
      /\b(?:President|U\.?S\.?\s+Senator|Governor|State\s+Senate|Supreme\s+Court|Court\s+of\s+Appeals|Public\s+Service)\b/iu.test(
        joined,
      )
    ) {
      continue;
    }

    const isBoe =
      /\bPost\s+[1-5]\b/iu.test(joined) &&
      !/\bJudge\s+Probate\b/iu.test(joined) &&
      !/\bChairman\b/iu.test(joined);
    const isComm = /\bChairman\b/iu.test(joined) && /\bDistrict\s+[1-4]\b/iu.test(joined);
    const isCountyConst = /\bJudge\s+Probate\b|\bSheriff\b|\bClerk\s+Superior\b/iu.test(joined);
    if (!isBoe && !isComm && !isCountyConst) continue;

    for (const cells of table) {
      if (cells.length < 6) continue;
      const officeRaw = cells[0] ?? '';
      const elecYearRaw = cells[2] ?? '';
      const nameRaw = cells[5] ?? '';
      if (officeRaw === '' || nameRaw === '') continue;

      const yrMatch = /\b(20\d{2})\b/u.exec(elecYearRaw);
      if (!yrMatch || !isSouthYearCurrent(Number(yrMatch[1]), ctx.readOn)) continue;
      const termEnd = `${yrMatch[1] ?? ''}-12-31`;

      const holder = parseSouthPerson(nameRaw);
      if (holder === null) continue;

      if (isBoe) {
        const pm = /Post\s+(\d+)/iu.exec(officeRaw);
        pushCleanRow(rows, seen, ctx, {
          unit: {
            state: 'GA',
            kind: 'school_district',
            name: gaSchoolUnitName('Walker'),
            county: 'Walker',
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          seat: pm ? `Post ${pm[1] ?? ''}` : officeRaw,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (isComm) {
        const dm = /District\s+(\d+)/iu.exec(officeRaw);
        const isChair = /Chair/iu.test(officeRaw);
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'county', name: 'Walker County', county: 'Walker' },
          officeTitle: 'Board of Commissioners',
          bodyName: 'Board of Commissioners',
          seat: dm ? `District ${dm[1] ?? ''}` : isChair ? 'Chair' : officeRaw,
          role: isChair ? 'Chair' : null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        const norm = normalizeGaCountyOffice(officeRaw);
        if (norm !== null && norm.kind === 'county') {
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'GA', kind: 'county', name: 'Walker County', county: 'Walker' },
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
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 10. Georgia — Coastal Regional Commission 10-County City/County Directory PDF
// ---------------------------------------------------------------------------

const COASTAL_STOP_HEADING_RE =
  /^(?:County\s+(?:Manager|Administrator|Attorney|Clerk|Engineer)|Asst\.?\s+(?:County|City)\s+Manager|City\s+(?:Manager|Administrator|Clerk|Attorney|Treasurer|Engineer)|Town\s+(?:Manager|Administrator|Clerk|Attorney)|Clerk\s+of\s+(?:the\s+)?Board|Clerk|Finance|Chief\s+Financial\s+Officer|In\s+House\s+County\s+Attorney|Building\s+Inspector|Police\s+Chief|Fire\s+Chief|Public\s+Works|Planning|Zoning|Downtown\s+Development|Industrial\s+Development|Chamber\s+of\s+Commerce|Frequently\s+Used\s+Numbers|Human\s+Resources|Code\s+Enforcement|Municipal\s+Court)/iu;

export function parseGaCoastalRegionalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    if (page.length < 5) continue;
    const pageLines = page.map((l) => joinPdfItems(l));

    // Locate NEXT ELECTION line and enforce per-page election freshness.
    // The October 2026 edition carries three cities that must NOT be dropped:
    // - Rocky Ford prints `NEXT ELECTION: N/A` (no 4-digit year);
    // - Midway and Port Wentworth still print `November 2025` (a vote that occurred nearly a full
    //   year before the October 2026 edition was published).
    // Only hold pages whose printed next-election year is in the edition's own cycle year (e.g.
    // 2026: Kingsland, St. Marys, and 2026 county cohorts) once that election has passed.
    const nextElecLine = pageLines.find((l) => /NEXT\s+ELECTION/iu.test(l));
    if (nextElecLine) {
      const afterLabel = nextElecLine.slice(nextElecLine.search(/NEXT\s+ELECTION/iu));
      const years = [...afterLabel.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
      if (years.length > 0) {
        const minYear = Math.min(...years);
        const editionYear = 2026;
        if (minYear >= editionYear && !isSouthYearCurrent(minYear, ctx.readOn)) continue;
      }
    }

    // Determine unit name and kind from top two lines.
    const topLine = stripZeroWidth(pageLines[0] ?? '');
    const subLine = stripZeroWidth(pageLines[1] ?? '');
    if (
      topLine === '' ||
      /^Coastal\s+Regional/iu.test(topLine) ||
      /^Table\s+of\s+Contents/iu.test(topLine)
    ) {
      continue;
    }

    let unitKind: DirectoryUnitKind;
    let unitName: string;
    let countyName: string;

    const countyHeader = /^([A-Za-z .'-]+?)\s+County$/iu.exec(topLine);
    const parentCounty = /^\(([A-Za-z .'-]+?)\s+County\)$/iu.exec(subLine);
    if (countyHeader) {
      unitKind = 'county';
      countyName = stripZeroWidth(countyHeader[1] ?? '');
      unitName = `${countyName} County`;
    } else if (parentCounty) {
      unitKind = 'city';
      unitName = topLine.replace(/^(?:City|Town)\s+of\s+/iu, '').trim();
      countyName = stripZeroWidth(parentCounty[1] ?? '');
    } else {
      continue;
    }

    // Detect the x-coordinate of the Business Mailing Address column so P.O. Box / street tokens
    // never bleed into the left-column official name cell.
    let leftMaxX = 215;
    for (const line of page) {
      const addrItem = line.find((it) => /Business\s+Mailing|Mailing\s+Address/iu.test(it.str));
      if (addrItem && addrItem.x >= 160 && addrItem.x <= 320) {
        leftMaxX = addrItem.x - 10;
        break;
      }
    }

    let inElectedBlock = false;
    for (const line of page) {
      const left = joinPdfItems(line.filter((it) => it.x < leftMaxX));
      if (left === '') continue;

      if (
        /^(?:Commissioners|Board\s+of\s+Commissioners|Council|Mayor\s*(?:&|and)\s*Council|City\s+Council|Town\s+Council)$/iu.test(
          left,
        )
      ) {
        inElectedBlock = true;
        continue;
      }
      if (!inElectedBlock) continue;

      if (COASTAL_STOP_HEADING_RE.test(left)) break;
      if (/^Email\s*:|^Ph(?:one)?\s*:|^Fax\s*:|^Website\s*:|^”$|^"$|^\d{1,3}$/iu.test(left))
        continue;

      const isMayor =
        /^(?:Mayor|Intendant)\b(?!\s+Pro\s+Tem)/iu.test(left) || /,\s*Mayor$/iu.test(left);
      const isMayorProTem = /Mayor\s+Pro[- ]?Tem/iu.test(left);
      const isChair = /\bChair(?:man|woman|person)?\b/iu.test(left) && !/\bVice/iu.test(left);
      const isViceChair = /\bVice[- ]?Chair(?:man|woman|person)?\b/iu.test(left);

      const cleaned = left
        .replace(/\s+(?:P\.?\s*O\.?\s*Box\b|#?\d{1,5}\s+[A-Za-z]).*$/iu, '')
        .replace(
          /^(?:Chairman|Chairwoman|Chairperson|Chair|Vice[- ]?Chairman|Vice[- ]?Chair|Mayor\s+Pro[- ]?Tem|Mayor|Intendant|Commissioner|Council(?:man|woman|member)?|Alderman|Alderwoman)\s+/iu,
          '',
        )
        .replace(
          /,\s*(?:Mayor\s+Pro[- ]?Tem|Mayor|Chairman|Chairwoman|Chairperson|Chair|Vice[- ]?Chairman|Vice[- ]?Chair|District\s+\d+|Post\s+\d+|At[- ]?Large).*$/iu,
          '',
        )
        .trim();

      const holder = parseSouthPerson(cleaned);
      if (holder === null) continue;

      if (unitKind === 'county') {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'county', name: unitName, county: countyName },
          officeTitle: 'Board of Commissioners',
          bodyName: 'Board of Commissioners',
          role: isChair ? 'Chair' : isViceChair ? 'Vice Chair' : null,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'city', name: unitName, county: countyName },
          officeTitle: isMayor ? 'Mayor' : 'City Council',
          bodyName: isMayor ? null : 'City Council',
          role: isMayorProTem ? 'Mayor Pro Tem' : null,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 11. Georgia — Walton County Elected Officials HTML (undated, effective_from 2027-01-01)
// ---------------------------------------------------------------------------

export function parseGaWaltonLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let inFederalState = false;
  let currentOffice = '';

  $('h2, h3, p').each((_i, el) => {
    const tag = el.tagName.toLowerCase();
    const text = stripZeroWidth($(el).text());
    if (text === '') return;

    if (tag === 'h2') {
      if (/Federal|Statewide/iu.test(text)) inFederalState = true;
      return;
    }
    if (inFederalState) return;

    if (tag === 'h3') {
      if (
        /Republican\s+Party|Democratic\s+Party|Contact\s+Us|Helpful\s+Links|Site\s+Links|Social\s+Media/iu.test(
          text,
        )
      ) {
        currentOffice = '';
      } else {
        currentOffice = text;
      }
      return;
    }

    if (currentOffice === '') return;
    const pLines = load(($(el).html() ?? '').replace(/<br\s*\/?>/giu, '\n'))
      .text()
      .split('\n')
      .map((s) => stripZeroWidth(s))
      .filter(Boolean);
    if (pLines.length === 0) return;

    if (/^County\s+Commissioners$|^Board\s+of\s+Education$/iu.test(currentOffice)) {
      const isBoe = /^Board\s+of\s+Education$/iu.test(currentOffice);
      const firstLine = pLines[0] ?? '';
      const dm = /^District\s+(\d+)$/iu.exec(firstLine);
      const seat = dm ? `District ${dm[1] ?? ''}` : null;
      const rawName = (dm ? (pLines[1] ?? '') : firstLine)
        .replace(/\b(?:Email:|Phone:|FAX:|Physical\s+Address:).*$/iu, '')
        .replace(/\d{3}-\d{3}-\d{4}.*$/u, '')
        .trim();
      if (/Superintendent/iu.test(firstLine) || /Superintendent/iu.test(rawName)) return;
      const holder = parseSouthPerson(rawName);
      if (holder === null) return;
      pushCleanRow(rows, seen, ctx, {
        unit: isBoe
          ? {
              state: 'GA',
              kind: 'school_district',
              name: gaSchoolUnitName('Walton'),
              county: 'Walton',
            }
          : { state: 'GA', kind: 'county', name: 'Walton County', county: 'Walton' },
        officeTitle: isBoe ? 'Board of Education' : 'Board of Commissioners',
        bodyName: isBoe ? 'Board of Education' : 'Board of Commissioners',
        seat,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    if (/^Chairman,\s*County\s+Commission$/iu.test(currentOffice)) {
      const rawName = (pLines[0] ?? '')
        .replace(/\b(?:Physical\s+Address|Email|Phone|FAX).*$/iu, '')
        .trim();
      const holder = parseSouthPerson(rawName);
      if (holder !== null) {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'county', name: 'Walton County', county: 'Walton' },
          officeTitle: 'Board of Commissioners',
          bodyName: 'Board of Commissioners',
          seat: 'Chair',
          role: 'Chair',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        currentOffice = '';
      }
      return;
    }

    const norm = normalizeGaCountyOffice(currentOffice);
    if (norm !== null && norm.kind === 'county') {
      const rawName = (pLines[0] ?? '')
        .replace(/\d{2,5}\s+[A-Za-z].*$/u, '')
        .replace(/\d{3}-\d{3}-\d{4}.*$/u, '')
        .trim();
      const holder = parseSouthPerson(rawName);
      if (holder !== null) {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'county', name: 'Walton County', county: 'Walton' },
          officeTitle: norm.title,
          bodyName: norm.bodyName,
          seat: norm.seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
        currentOffice = '';
      }
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 12. Georgia — Washington County & Madison County Municipalities HTML
// ---------------------------------------------------------------------------

export function parseGaWashingtonMunicipalities(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('div.listItemsRow').each((_i, rowEl) => {
    const rawHtml = $(rowEl).html() ?? '';
    const lines = load(rawHtml.replace(/<br\s*\/?>/giu, '\n'))
      .text()
      .split('\n')
      .map((s) => stripZeroWidth(s))
      .filter(Boolean);
    if (lines.length < 2) return;
    const unitMatch = /^(City|Town)\s+of\s+([A-Z][A-Za-z .'-]+)$/iu.exec(lines[0] ?? '');
    const mayorMatch = /^(.+?),\s*Mayor$/iu.exec(lines[1] ?? '');
    if (!unitMatch || !mayorMatch) return;
    const kind: DirectoryUnitKind = (unitMatch[1] ?? '').toLowerCase() === 'town' ? 'town' : 'city';
    const city = stripZeroWidth(unitMatch[2] ?? '');
    const holder = parseSouthPerson(mayorMatch[1] ?? '');
    if (city === '' || holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind, name: city, county: 'Washington' },
      officeTitle: 'Mayor',
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

export function parseGaMadisonMunicipalities(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h2, h3, h4, p').each((_i, el) => {
    const text = stripZeroWidth($(el).text());
    const match = /^([A-Z][A-Za-z .'-]{1,25}?)\s+City\s+Hall\s+Mayor:\s*(.+)$/iu.exec(text);
    if (!match) return;
    const city = stripZeroWidth(match[1] ?? '');
    const holder = parseSouthPerson(match[2] ?? '');
    if (city === '' || holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind: 'city', name: city, county: 'Madison' },
      officeTitle: 'Mayor',
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 13. Arkansas — Crawford County Elected Officials HTML (explicit Next Election)
// ---------------------------------------------------------------------------

const AR_CRAWFORD_COUNTY_OFFICES = new Set([
  'county judge',
  'county clerk',
  'circuit clerk',
  'sheriff',
  'assessor',
  'tax collector',
  'collector',
  'treasurer',
  'coroner',
  'surveyor',
]);

export function parseArCrawfordLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let section = '';
  let subHeading = '';
  let sectionNextYear: number | null = null;
  let mayorNextYear: number | null = null;
  let clerkNextYear: number | null = null;
  let councilNextYear: number | null = null;
  let subUnitKind: DirectoryUnitKind = 'city';

  $('h2, h3, h4, h6, p').each((_i, el) => {
    const tag = el.tagName.toLowerCase();
    const text = stripZeroWidth($(el).text());
    if (text === '' || /^VIEW\s+INFO$/iu.test(text) || /^Current\s+Millage/iu.test(text)) return;

    if (tag === 'h2') {
      section = text;
      subHeading = '';
      sectionNextYear = null;
      return;
    }
    if (tag === 'h6' || tag === 'h3' || tag === 'h4') {
      subHeading = text;
      subUnitKind = 'city';
      return;
    }

    // Track explicit election years stated at section level.
    if (/^Next\s+Election:\s*/iu.test(text)) {
      const ym = /\b(20\d{2})\b/u.exec(text);
      if (ym) sectionNextYear = Number(ym[1]);
      return;
    }
    if (/Mayors\s+Serve.*Next\s+Election\s+Year\s+Is\s+(20\d{2})/iu.test(text)) {
      const ym = /\b(20\d{2})\b/u.exec(text);
      if (ym) mayorNextYear = Number(ym[1]);
      return;
    }
    if (
      /City\s+Clerks,\s*Recorders,\s*and\s+Treasurers.*Next\s+Election\s+Year\s+Is\s+(20\d{2})/iu.test(
        text,
      )
    ) {
      const ym = /\b(20\d{2})\b/u.exec(text);
      if (ym) clerkNextYear = Number(ym[1]);
      return;
    }
    if (/City\s+Council\s+Members\s+Serve\s+2-Year\s+Terms/iu.test(text)) {
      // Elected every even year; determine the current/last even cycle year.
      const yr = Number(ctx.readOn.slice(0, 4));
      councilNextYear = yr % 2 === 0 ? yr : yr + 1;
      return;
    }
    if (/^Visit\s+Town\s+of\b/iu.test(text)) {
      subUnitKind = 'town';
      return;
    }
    if (/^Visit\s+/iu.test(text)) return;

    if (/^Municipalities$/iu.test(section) && subHeading !== '') {
      const colonIdx = text.indexOf(':');
      if (colonIdx === -1) return;
      const rolePart = stripZeroWidth(text.slice(0, colonIdx));
      const namePart = stripZeroWidth(text.slice(colonIdx + 1));
      const holder = parseSouthPerson(namePart);
      if (holder === null) return;

      if (/^Mayor$/iu.test(rolePart)) {
        if (mayorNextYear === null || !isSouthYearCurrent(mayorNextYear, ctx.readOn)) return;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: subUnitKind, name: subHeading, county: 'Crawford' },
          officeTitle: 'Mayor',
          holder,
          termEnd: `${String(mayorNextYear)}-12-31`,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (
        /^(?:City\s+Clerk(?:\/Treasurer)?|Recorder(?:\/Treasurer)?|Treasurer)$/iu.test(rolePart)
      ) {
        if (clerkNextYear === null || !isSouthYearCurrent(clerkNextYear, ctx.readOn)) return;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: subUnitKind, name: subHeading, county: 'Crawford' },
          officeTitle: rolePart,
          holder,
          termEnd: `${String(clerkNextYear)}-12-31`,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (/^(?:Ward\s+\d+,\s*)?Position\s+\d+$/iu.test(rolePart)) {
        if (councilNextYear === null || !isSouthYearCurrent(councilNextYear, ctx.readOn)) return;
        const body = subUnitKind === 'town' ? 'Town Council' : 'City Council';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: subUnitKind, name: subHeading, county: 'Crawford' },
          officeTitle: body,
          bodyName: body,
          seat: rolePart,
          holder,
          termEnd: `${String(councilNextYear)}-12-31`,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
      return;
    }

    if (/^School\s+Districts$/iu.test(section) && subHeading !== '') {
      const seatMatch = /^([^:]+):\s*(.+?)\s*\((20\d{2})\)\s*$/u.exec(text);
      if (!seatMatch) return;
      const seat = stripZeroWidth(seatMatch[1] ?? '');
      const year = Number(seatMatch[3]);
      if (!isSouthYearCurrent(year, ctx.readOn)) return;
      const holder = parseSouthPerson(seatMatch[2] ?? '');
      if (holder === null) return;

      pushCleanRow(rows, seen, ctx, {
        unit: { state: 'AR', kind: 'school_district', name: subHeading, county: 'Crawford' },
        officeTitle: 'School Board',
        bodyName: 'School Board',
        seat,
        holder,
        termEnd: `${String(year)}-12-31`,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
      });
      return;
    }

    if (/County\s+Offices|Quorum\s+Court/iu.test(section) && subHeading !== '') {
      if (sectionNextYear === null || !isSouthYearCurrent(sectionNextYear, ctx.readOn)) return;
      const termEnd = `${String(sectionNextYear)}-12-31`;

      if (/^Justices?\s+of\s+the\s+Peace$|^Quorum\s+Court$/iu.test(subHeading)) {
        const dm = /^(District\s+\d+):\s*(.+)$/iu.exec(text);
        if (!dm) return;
        const holder = parseSouthPerson(dm[2] ?? '');
        if (holder === null) return;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: 'county', name: 'Crawford County', county: 'Crawford' },
          officeTitle: 'Justice of the Peace',
          bodyName: 'Quorum Court',
          seat: dm[1] ?? null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (/^Constables?$/iu.test(subHeading)) {
        const dm = /^(District\s+\d+):\s*(.+)$/iu.exec(text);
        if (!dm) return;
        const holder = parseSouthPerson(dm[2] ?? '');
        if (holder === null) return;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: 'county', name: 'Crawford County', county: 'Crawford' },
          officeTitle: 'Constable',
          seat: dm[1] ?? null,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else if (AR_CRAWFORD_COUNTY_OFFICES.has(subHeading.toLowerCase())) {
        const holder = parseSouthPerson(text);
        if (holder === null) return;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind: 'county', name: 'Crawford County', county: 'Crawford' },
          officeTitle: subHeading,
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 14. Arkansas — Ashley County Cities & Towns HTML (effective_from 2027-01-01)
// ---------------------------------------------------------------------------

const AR_ASHLEY_TOWNS = new Set(['fountain hill', 'montrose', 'parkdale']);

export function parseArAshleyMunicipalities(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const municipalities = [
    'Crossett',
    'Hamburg',
    'Fountain Hill',
    'Montrose',
    'Parkdale',
    'Portland',
    'Wilmot',
  ];

  const mainText = stripZeroWidth($('main, .entry-content, article, body').first().text());
  for (let i = 0; i < municipalities.length; i += 1) {
    const city = municipalities[i] ?? '';
    const startRe = new RegExp(`\\b${city}\\s+Mayor\\b`, 'iu');
    const startMatch = startRe.exec(mainText);
    if (!startMatch) continue;
    const startIdx = startMatch.index;

    let endIdx = mainText.length;
    for (let j = i + 1; j < municipalities.length; j += 1) {
      const nextCity = municipalities[j] ?? '';
      const nextRe = new RegExp(`\\b${nextCity}\\s+Mayor\\b`, 'iu');
      const nextMatch = nextRe.exec(mainText.slice(startIdx + city.length));
      if (nextMatch) {
        endIdx = startIdx + city.length + nextMatch.index;
        break;
      }
    }

    const block = mainText.slice(startIdx, endIdx);
    const kind: DirectoryUnitKind = AR_ASHLEY_TOWNS.has(city.toLowerCase()) ? 'town' : 'city';

    // Mayor
    const mayorMatch = new RegExp(
      `^${city}\\s+Mayor\\s+([A-Z][A-Za-z.' -]{2,40}?)(?=\\s+(?:${city}\\s+City\\s+Hall|City\\s+Hall|Town\\s+Hall|PO\\s+Box|P\\.O\\.\\s+Box|\\d{2,5}\\s|Phone:))`,
      'iu',
    ).exec(block);
    if (mayorMatch) {
      const holder = parseSouthPerson(mayorMatch[1] ?? '');
      if (holder !== null) {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind, name: city, county: 'Ashley' },
          officeTitle: 'Mayor',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }

    // Aldermen / Council seats: "Ward 1 Position 1 – Name" or "Position 1 – Name"
    const alderRe = new RegExp(
      `((?:Ward\\s+\\d+\\s+)?Position\\s+\\d+)\\s*[–—:-]\\s*([A-Z][A-Za-z.' -]{2,45}?)(?=\\s+(?:Ward\\s+\\d+|Position\\s+\\d+|Clerk\\/Treasurer|Recorder\\/Treasurer|City\\s+Attorney|Town\\s+Attorney|${city}\\s+History|History:|Visitor|Municipal|$))`,
      'gu',
    );
    let am: RegExpExecArray | null = alderRe.exec(block);
    while (am !== null) {
      const seat = stripZeroWidth(am[1] ?? '');
      const holder = parseSouthPerson(am[2] ?? '');
      if (holder !== null) {
        const body = kind === 'town' ? 'Town Council' : 'City Council';
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind, name: city, county: 'Ashley' },
          officeTitle: body,
          bodyName: body,
          seat,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
      am = alderRe.exec(block);
    }

    // Clerk/Treasurer or Recorder/Treasurer (elected in AR)
    const ctMatch = new RegExp(
      `(Clerk\\/Treasurer|Recorder\\/Treasurer)\\s*[–—:-]\\s*([A-Z][A-Za-z.' -]{2,45}?)(?=\\s+(?:City\\s+Attorney|Town\\s+Attorney|${city}\\s+History|History:|Visitor|Municipal|$))`,
      'iu',
    ).exec(block);
    if (ctMatch) {
      const holder = parseSouthPerson(ctMatch[2] ?? '');
      if (holder !== null) {
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'AR', kind, name: city, county: 'Ashley' },
          officeTitle: stripZeroWidth(ctMatch[1] ?? ''),
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 15. Mississippi — Rankin County Elected Officials Listing HTML
// ---------------------------------------------------------------------------

export function parseMsRankinLocalDirectory(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const extractCellLines = (td: Parameters<typeof $>[0]): string[] => {
    const rawHtml = $(td).html() ?? '';
    return load(rawHtml.replace(/<br\s*\/?>/giu, '\n').replace(/<\/(?:p|div|li|tr)>/giu, '\n'))
      .text()
      .split('\n')
      .map((s) => stripZeroWidth(s))
      .filter(Boolean);
  };

  $('td').each((_i, td) => {
    const lines = extractCellLines(td);
    if (lines.length === 0) return;

    let mode:
      | 'none'
      | 'countywide'
      | 'supervisors'
      | 'justice_court'
      | 'election_comm'
      | 'constables'
      | 'school_board' = 'none';

    for (const line of lines) {
      if (/^Countywide\s+Offices$/iu.test(line)) {
        mode = 'countywide';
        continue;
      }
      if (/^(?:Board\s+of\s+)?Supervisors$/iu.test(line)) {
        mode = 'supervisors';
        continue;
      }
      if (/^Justice\s+Court\s+Judges$/iu.test(line)) {
        mode = 'justice_court';
        continue;
      }
      if (/^Election\s+Commissioners$/iu.test(line)) {
        mode = 'election_comm';
        continue;
      }
      if (/^Constables$/iu.test(line)) {
        mode = 'constables';
        continue;
      }
      if (/^(?:Rankin\s+County\s+)?School\s+Board(?:\s+Members)?$/iu.test(line)) {
        mode = 'school_board';
        continue;
      }
      if (
        /^(?:Ms\.?\s+State\s+Senate|Mississippi\s+State\s+House|United\s+States|Circuit\s+Court|Chancery\s+Court|County\s+Court|Superintendent)/iu.test(
          line,
        )
      ) {
        mode = 'none';
        continue;
      }

      if (mode === 'none') continue;
      if (/Special\s+Election/iu.test(line) || /Pearl\s+School\s+District/iu.test(line)) continue;

      if (mode === 'countywide') {
        const m = /^([A-Za-z .]+?)\s*[-–—]\s*(.+)$/u.exec(line);
        if (!m) continue;
        const officeRaw = stripZeroWidth(m[1] ?? '');
        const holder = parseSouthPerson(m[2] ?? '');
        if (holder === null) continue;
        const canonMap: Readonly<Record<string, string>> = {
          sheriff: 'Sheriff',
          'district atty': 'District Attorney',
          'chancery clerk': 'Chancery Clerk',
          'circuit clerk': 'Circuit Clerk',
          coroner: 'Coroner',
          'county prosecutor': 'County Prosecuting Attorney',
          'tax assessor': 'Tax Assessor',
          'tax collector': 'Tax Collector',
          surveyor: 'County Surveyor',
        };
        const title = canonMap[officeRaw.toLowerCase()];
        if (!title) continue;
        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'MS', kind: 'county', name: 'Rankin County', county: 'Rankin' },
          officeTitle: title,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
        });
      } else {
        const dm = /^(?:District\s*|Dist\.?\s*)?(\d+)\s*[-–—:]\s*(.+)$/iu.exec(line);
        if (!dm) continue;
        const distNum = dm[1] ?? '';
        if (distNum === '0') continue; // District 0 is Pearl Municipal Separate School District placeholder.
        const holder = parseSouthPerson(dm[2] ?? '');
        if (holder === null) continue;

        if (mode === 'school_board') {
          pushCleanRow(rows, seen, ctx, {
            unit: {
              state: 'MS',
              kind: 'school_district',
              name: 'Rankin County School District',
              county: 'Rankin',
            },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat: `District ${distNum}`,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        } else {
          const officeMap: Readonly<Record<string, { title: string; body: string | null }>> = {
            supervisors: { title: 'Board of Supervisors', body: 'Board of Supervisors' },
            justice_court: { title: 'Justice Court Judge', body: null },
            election_comm: { title: 'Election Commissioner', body: 'Election Commission' },
            constables: { title: 'Constable', body: null },
          };
          const spec = officeMap[mode];
          if (!spec) continue;
          pushCleanRow(rows, seen, ctx, {
            unit: { state: 'MS', kind: 'county', name: 'Rankin County', county: 'Rankin' },
            officeTitle: spec.title,
            bodyName: spec.body,
            seat: `District ${distNum}`,
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
          });
        }
      }
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 16. Louisiana — Jackson Parish Municipalities HTML (effective_from 2027-01-01)
// ---------------------------------------------------------------------------

export function parseLaJacksonMunicipalities(
  html: string,
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('p, li, div').each((_i, el) => {
    if ($(el).children('p, div').length > 0) return;
    const text = stripZeroWidth($(el).text());
    const match =
      /^([A-Z][A-Za-z .'-]+?),\s*(Town|Village|City)\s+of(?:\s*\([^)]*\))?\s+Mayor:\s*(.+)$/iu.exec(
        text,
      );
    if (!match) return;
    const muniName = stripZeroWidth(match[1] ?? '');
    const rawKind = (match[2] ?? '').toLowerCase();
    const kind: DirectoryUnitKind =
      rawKind === 'village' ? 'village' : rawKind === 'town' ? 'town' : 'city';
    const holder = parseSouthPerson(match[3] ?? '');
    if (muniName === '' || holder === null) return;

    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'LA', kind, name: muniName, county: 'Jackson' },
      officeTitle: 'Mayor',
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  });

  return rows;
}

export { normalizeCase };

// ---------------------------------------------------------------------------
// 17. Georgia — Southwest Georgia Regional Commission Digital Directory PDF
//     (43 cities across 14 counties; always start from https://qrco.de/digitaldirectory)
// ---------------------------------------------------------------------------

export const GA_SWGA_SHORT_URL = 'https://qrco.de/digitaldirectory';

export type SwgaMunicipalitySpec = {
  readonly city: string;
  readonly county: string;
  readonly hasMayor: boolean;
};

/**
 * Authoritative 43 municipalities in the Southwest Georgia Regional Commission directory
 * with their exact parent county (disambiguating Colquitt city in Miller County vs Colquitt
 * County, and Calhoun / Decatur / Mitchell counties vs their cities). Climax has no mayor.
 */
export const GA_SWGA_MUNICIPALITIES: readonly SwgaMunicipalitySpec[] = Object.freeze([
  { city: 'Newton', county: 'Baker', hasMayor: true },
  { city: 'Arlington', county: 'Calhoun', hasMayor: true },
  { city: 'Edison', county: 'Calhoun', hasMayor: true },
  { city: 'Leary', county: 'Calhoun', hasMayor: true },
  { city: 'Morgan', county: 'Calhoun', hasMayor: true },
  { city: 'Berlin', county: 'Colquitt', hasMayor: true },
  { city: 'Doerun', county: 'Colquitt', hasMayor: true },
  { city: 'Ellenton', county: 'Colquitt', hasMayor: true },
  { city: 'Funston', county: 'Colquitt', hasMayor: true },
  { city: 'Moultrie', county: 'Colquitt', hasMayor: true },
  { city: 'Norman Park', county: 'Colquitt', hasMayor: true },
  { city: 'Attapulgus', county: 'Decatur', hasMayor: true },
  { city: 'Bainbridge', county: 'Decatur', hasMayor: true },
  { city: 'Brinson', county: 'Decatur', hasMayor: true },
  { city: 'Climax', county: 'Decatur', hasMayor: false },
  { city: 'Albany', county: 'Dougherty', hasMayor: true },
  { city: 'Blakely', county: 'Early', hasMayor: true },
  { city: 'Damascus', county: 'Early', hasMayor: true },
  { city: 'Jakin', county: 'Early', hasMayor: true },
  { city: 'Cairo', county: 'Grady', hasMayor: true },
  { city: 'Whigham', county: 'Grady', hasMayor: true },
  { city: 'Leesburg', county: 'Lee', hasMayor: true },
  { city: 'Smithville', county: 'Lee', hasMayor: true },
  { city: 'Colquitt', county: 'Miller', hasMayor: true },
  { city: 'Baconton', county: 'Mitchell', hasMayor: true },
  { city: 'Camilla', county: 'Mitchell', hasMayor: true },
  { city: 'Pelham', county: 'Mitchell', hasMayor: true },
  { city: 'Sale City', county: 'Mitchell', hasMayor: true },
  { city: 'Donalsonville', county: 'Seminole', hasMayor: true },
  { city: 'Iron City', county: 'Seminole', hasMayor: true },
  { city: 'Bronwood', county: 'Terrell', hasMayor: true },
  { city: 'Dawson', county: 'Terrell', hasMayor: true },
  { city: 'Parrott', county: 'Terrell', hasMayor: true },
  { city: 'Sasser', county: 'Terrell', hasMayor: true },
  { city: 'Boston', county: 'Thomas', hasMayor: true },
  { city: 'Coolidge', county: 'Thomas', hasMayor: true },
  { city: 'Meigs', county: 'Thomas', hasMayor: true },
  { city: 'Ochlocknee', county: 'Thomas', hasMayor: true },
  { city: 'Thomasville', county: 'Thomas', hasMayor: true },
  { city: 'Poulan', county: 'Worth', hasMayor: true },
  { city: 'Sumner', county: 'Worth', hasMayor: true },
  { city: 'Sylvester', county: 'Worth', hasMayor: true },
  { city: 'Warwick', county: 'Worth', hasMayor: true },
]);

const SWGA_CITY_BY_KEY: ReadonlyMap<string, SwgaMunicipalitySpec> = new Map(
  GA_SWGA_MUNICIPALITIES.map((spec) => [spec.city.toLowerCase(), spec]),
);

const SWGA_STAFF_CELL_RE =
  /\b(?:city\s+(?:manager|clerk|attorney|administrator|engineer|superintendent|treasurer)|town\s+(?:manager|clerk|attorney|administrator)|clerk\s*\/?\s*treasurer|assistant\s+clerk|deputy\s+clerk|finance\s+director|chief\s+financial|police(?:\s+(?:department|dept\.?|chief))?|chief\s+of\s+police|fire(?:\s+(?:department|dept\.?|chief))?|public\s+works|utilities?\s+(?:director|department|dept\.?)|building\s+inspector|code\s+enforcement|zoning|planning\s+(?:director|department)|municipal\s+court|judge|solicitor|receptionist|secretary|water\s+(?:superintendent|department|dept\.?)|gas\s+superintendent|parks?\s+(?:director|department)|recreation\s+(?:director|department)|human\s+resources|payroll|staff|department|dept\.?|chief|captain|lieutenant|sergeant|marshal|sheriff|coroner|attorney|engineer|superintendent|director|inspector|maintenance|sanitation|street\s+dept|animal\s+control|emergency|ems|911|library|chamber|housing\s+authority|development\s+authority|airport)\b/iu;

const SWGA_SEAT_RE = /\b((?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+|At[- ]Large)\b/iu;

function identifySwgaCityHeader(pageLines: readonly string[]): SwgaMunicipalitySpec | null {
  // Inspect top 6 lines to handle both standard order ("City of X" / "(County)") and reversed
  // order on pages 48-49 ("Seminole County" / "City of Donalsonville" or "Iron City").
  const topLines = pageLines
    .slice(0, 6)
    .map((l) => stripZeroWidth(l))
    .filter(Boolean);
  if (topLines.length === 0) return null;

  // Reject county commission pages (e.g. "Colquitt County", "Calhoun County", "Decatur County",
  // "Mitchell County" where NO member city name appears on the header lines).
  let matchedCity: SwgaMunicipalitySpec | null = null;
  let declaredCounty: string | null = null;

  for (const line of topLines) {
    const countyOnly =
      /^(?:\()?([A-Za-z .'-]+?)\s+County(?:\s+Board\s+of\s+Commissioners)?(?:\))?$/iu.exec(line);
    if (countyOnly?.[1]) {
      declaredCounty = stripZeroWidth(countyOnly[1]);
      continue;
    }
    const cityCandidate = line
      .replace(/^(?:City|Town)\s+of\s+/iu, '')
      .replace(/,\s*(?:GA|Georgia)(?:\s+\d{5})?$/iu, '')
      .replace(/\s*\([^)]*County[^)]*\)\s*$/iu, '')
      .trim();
    const spec = SWGA_CITY_BY_KEY.get(cityCandidate.toLowerCase());
    if (spec !== undefined) {
      // Guard: if the line literally says "Colquitt County", that was caught above as countyOnly.
      // For "City of Colquitt" or "Colquitt" (Miller County), confirm county isn't conflicting.
      matchedCity = spec;
    }
  }

  if (matchedCity === null) return null;
  if (
    declaredCounty !== null &&
    declaredCounty.toLowerCase() !== matchedCity.county.toLowerCase()
  ) {
    // Disambiguation guard: e.g., a Colquitt County page must never be misread as Colquitt city (Miller County).
    return null;
  }
  return matchedCity;
}

/**
 * Parses the Southwest Georgia Regional Commission Digital Directory PDF across all 43 member
 * cities (203 council members + 42 mayors; Climax has no mayor). Excludes appointed staff standing
 * in the same cell type, handles reversed header order on pages 48–49 (Donalsonville / Iron City),
 * disambiguates Calhoun/Decatur/Mitchell/Colquitt cities vs counties, and strips all PII.
 */
export function parseGaSwgaRegionalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    if (page.length < 3) continue;
    const pageLines = page.map((l) => joinPdfItems(l));
    const citySpec = identifySwgaCityHeader(pageLines);
    if (citySpec === null) continue;

    // Extract candidate cells per PDF line (supporting side-by-side 2-column cards on a page).
    const cells: string[] = [];
    let splitX = 290;
    const rightColStarts = page
      .flatMap((line) => line)
      .filter(
        (it) =>
          it.x >= 240 &&
          it.x <= 340 &&
          /^(?:Mayor|Council|Alderman|Commissioner|Post|District|Ward|City\s+(?:Manager|Clerk))/iu.test(
            it.str,
          ),
      );
    if (rightColStarts.length >= 2) {
      splitX = Math.min(...rightColStarts.map((it) => it.x)) - 8;
    }

    const leftLines: string[] = [];
    const rightLines: string[] = [];
    for (const line of page) {
      const left = joinPdfItems(line.filter((it) => it.x < splitX));
      const right = joinPdfItems(line.filter((it) => it.x >= splitX));
      if (left !== '') leftLines.push(left);
      if (right !== '') rightLines.push(right);
    }
    cells.push(...leftLines, ...rightLines);

    let activeRoleKind: 'none' | 'mayor' | 'council' | 'staff' = 'none';
    let activeSeat: string | null = null;
    let activeRoleLabel: string | null = null;

    for (const rawCell of cells) {
      const line = stripZeroWidth(rawCell);
      if (line === '') continue;
      if (
        /^(?:City|Town)\s+of\s+/iu.test(line) ||
        /^[A-Za-z .'-]+\s+County$/iu.test(line) ||
        /^(?:Phone|Fax|Email|Website|Office\s+Hours|Meeting|Population|Mailing|Physical|Address|P\.?O\.?\s*Box)\b/iu.test(
          line,
        )
      ) {
        continue;
      }

      // Check inline "Title: Name" / "Title - Name" or "Name, Title"
      const inlinePair =
        /^([^:–—-]+?)\s*[:–—-]\s*(.+)$/u.exec(line) ??
        (/^([^,]{3,55}),\s*((?:Mayor(?:\s+Pro\s+Tem)?|Vice\s+Mayor|Council(?:member|man|woman)?|Commissioner|Alderman|District\s+\S+|Ward\s+\S+|Post\s+\S+).*)$/iu.exec(
          line,
        )
          ? ([line, '', ''] as unknown as RegExpExecArray)
          : null);

      let titlePart: string | null = null;
      let namePart: string | null = null;

      const commaRole =
        /^([^,]{3,55}),\s*((?:Mayor(?:\s+Pro\s+Tem)?|Vice\s+Mayor|Council(?:member|man|woman)?|Commissioner|Alderman|District\s+\S+|Ward\s+\S+|Post\s+\S+).*)$/iu.exec(
          line,
        );
      if (commaRole?.[1] && commaRole[2]) {
        namePart = stripZeroWidth(commaRole[1]);
        titlePart = stripZeroWidth(commaRole[2]);
      } else if (inlinePair?.[1] && inlinePair[2]) {
        const left = stripZeroWidth(inlinePair[1]);
        const right = stripZeroWidth(inlinePair[2]);
        if (
          SWGA_STAFF_CELL_RE.test(left) ||
          SOUTH_REJECT_STAFF_RE.test(left) ||
          /\b(?:mayor|council|commissioner|alderman|ward|district|post|seat|at[- ]large)\b/iu.test(
            left,
          )
        ) {
          titlePart = left;
          namePart = right;
        } else if (
          SWGA_STAFF_CELL_RE.test(right) ||
          SOUTH_REJECT_STAFF_RE.test(right) ||
          /\b(?:mayor|council|commissioner|alderman|ward|district|post|seat|at[- ]large)\b/iu.test(
            right,
          )
        ) {
          namePart = left;
          titlePart = right;
        }
      }

      if (titlePart !== null && namePart !== null) {
        if (SWGA_STAFF_CELL_RE.test(titlePart) || SOUTH_REJECT_STAFF_RE.test(titlePart)) {
          activeRoleKind = 'staff';
          continue;
        }
        const isMayorProTem = /\b(?:mayor\s+pro[\s-]*tem(?:pore)?|vice[\s-]*mayor)\b/iu.test(
          titlePart,
        );
        const isMayor = !isMayorProTem && /\bmayor\b/iu.test(titlePart);
        const isCouncil =
          isMayorProTem ||
          /\b(?:council|commissioner|alderman|ward|district|post|seat|at[- ]large)\b/iu.test(
            titlePart,
          );
        if (isMayor && !citySpec.hasMayor) continue;
        if (!isMayor && !isCouncil) continue;

        const holder = parseSouthPerson(namePart);
        if (holder === null) continue;
        const seatMatch = SWGA_SEAT_RE.exec(titlePart);
        const seat = seatMatch?.[1] ? stripZeroWidth(seatMatch[1]) : null;
        const role = isMayorProTem
          ? /\bvice[\s-]*mayor\b/iu.test(titlePart)
            ? 'Vice Mayor'
            : 'Mayor Pro Tem'
          : null;

        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'city', name: citySpec.city, county: citySpec.county },
          officeTitle: isMayor ? 'Mayor' : 'City Council',
          bodyName: isMayor ? null : 'City Council',
          seat: isMayor ? null : seat,
          role,
          holder,
          asOf: '2026-10',
          sourceUrl: GA_SWGA_SHORT_URL,
          readOn: ctx.readOn,
        });
        continue;
      }

      // Standalone heading cell (e.g. "Mayor", "City Council", "Council Members", "City Clerk").
      if (SWGA_STAFF_CELL_RE.test(line) || SOUTH_REJECT_STAFF_RE.test(line)) {
        activeRoleKind = 'staff';
        activeSeat = null;
        activeRoleLabel = null;
        continue;
      }
      if (/^(?:Mayor\s+Pro[\s-]*Tem(?:pore)?|Vice[\s-]*Mayor)$/iu.test(line)) {
        activeRoleKind = 'council';
        activeSeat = null;
        activeRoleLabel = /vice/iu.test(line) ? 'Vice Mayor' : 'Mayor Pro Tem';
        continue;
      }
      if (/^Mayor$/iu.test(line)) {
        activeRoleKind = citySpec.hasMayor ? 'mayor' : 'none';
        activeSeat = null;
        activeRoleLabel = null;
        continue;
      }
      if (
        /^(?:City\s+Council|Town\s+Council|Council(?:\s+Members?)?|Board\s+of\s+Commissioners|City\s+Commission(?:ers)?|Aldermen|Mayor\s*(?:&|and)\s*Council)$/iu.test(
          line,
        )
      ) {
        activeRoleKind = 'council';
        activeSeat = null;
        activeRoleLabel = null;
        continue;
      }
      if (/^(?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+$/iu.test(line)) {
        activeRoleKind = 'council';
        activeSeat = line;
        activeRoleLabel = null;
        continue;
      }

      if (activeRoleKind === 'mayor' || activeRoleKind === 'council') {
        const inlineMayor = /^(?:Mayor\s+)(.+)$/iu.exec(line);
        const inlineProTem = /^(?:Mayor\s+Pro[\s-]*Tem(?:pore)?\s+)(.+)$/iu.exec(line);
        const inlineCouncil =
          /^(?:(?:Council(?:member|man|woman)?|Commissioner|Alderman)\s+)(.+)$/iu.exec(line);

        let kindForRow: 'mayor' | 'council' = activeRoleKind;
        let roleForRow = activeRoleLabel;
        let candidateName = line;
        if (inlineProTem?.[1]) {
          kindForRow = 'council';
          roleForRow = 'Mayor Pro Tem';
          candidateName = inlineProTem[1];
        } else if (inlineMayor?.[1]) {
          if (!citySpec.hasMayor) continue;
          kindForRow = 'mayor';
          roleForRow = null;
          candidateName = inlineMayor[1];
        } else if (inlineCouncil?.[1]) {
          kindForRow = 'council';
          candidateName = inlineCouncil[1];
        }

        const seatInLine = SWGA_SEAT_RE.exec(candidateName);
        const seat = seatInLine?.[1] ? stripZeroWidth(seatInLine[1]) : activeSeat;
        const cleanedName = candidateName
          .replace(/\s*\((?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+\)\s*/giu, ' ')
          .replace(/\s*[-–—]\s*(?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+$/iu, '')
          .trim();

        const holder = parseSouthPerson(cleanedName);
        if (holder === null) continue;

        pushCleanRow(rows, seen, ctx, {
          unit: { state: 'GA', kind: 'city', name: citySpec.city, county: citySpec.county },
          officeTitle: kindForRow === 'mayor' ? 'Mayor' : 'City Council',
          bodyName: kindForRow === 'mayor' ? null : 'City Council',
          seat: kindForRow === 'mayor' ? null : seat,
          role: roleForRow,
          holder,
          asOf: '2026-10',
          sourceUrl: GA_SWGA_SHORT_URL,
          readOn: ctx.readOn,
        });
        if (kindForRow === 'mayor') {
          activeRoleKind = 'none';
        }
        activeSeat = null;
        activeRoleLabel = null;
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 18. Georgia — Carroll County 2025 Unopposed Qualified Municipal Candidates PDF
//     (13 single-candidate unopposed seats across Bowdon, Carrollton + City Schools,
//      Mt. Zion, Temple, Villa Rica, Whitesburg)
// ---------------------------------------------------------------------------

const CARROLL_CITIES: ReadonlySet<string> = new Set([
  'bowdon',
  'carrollton',
  'mt. zion',
  'mount zion',
  'temple',
  'villa rica',
  'whitesburg',
  'roopville',
]);

function normalizeCarrollCity(raw: string): string | null {
  const cleaned = stripZeroWidth(raw)
    .replace(/^(?:City|Town)\s+of\s+/iu, '')
    .replace(/\s+(?:Municipal\s+)?Election.*$/iu, '')
    .trim();
  const low = cleaned.toLowerCase();
  if (low === 'mount zion' || low === 'mt zion' || low === 'mt. zion') return 'Mt. Zion';
  if (CARROLL_CITIES.has(low)) return normalizeCase(cleaned);
  return null;
}

/**
 * Parses Carroll County GA's 2025 qualified municipal candidates PDF and emits strictly
 * single-candidate unopposed seats (no rival candidate and no write-in filer noted).
 * Contested races with two or more candidates are never emitted.
 */
export function parseGaCarrollQualifiedCandidatesPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: SouthParseContext,
): readonly DirectoryRow[] {
  type QualifiedSlot = {
    readonly unitKind: DirectoryUnitKind;
    readonly unitName: string;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly candidates: NonNullable<ReturnType<typeof parseSouthPerson>>[];
    hasWriteInFiler: boolean;
  };

  const slots = new Map<string, QualifiedSlot>();
  let currentCity: string | null = null;
  let currentSlotKey: string | null = null;

  const ensureSlot = (
    unitKind: DirectoryUnitKind,
    unitName: string,
    officeTitle: string,
    bodyName: string | null,
    seat: string | null,
  ): QualifiedSlot => {
    const key = `${unitKind}|${unitName.toLowerCase()}|${officeTitle.toLowerCase()}|${(seat ?? '').toLowerCase()}`;
    let slot = slots.get(key);
    if (slot === undefined) {
      slot = {
        unitKind,
        unitName,
        officeTitle,
        bodyName,
        seat,
        candidates: [],
        hasWriteInFiler: false,
      };
      slots.set(key, slot);
    }
    return slot;
  };

  const parseCarrollOffice = (
    rawOffice: string,
    city: string,
  ): {
    readonly unitKind: DirectoryUnitKind;
    readonly unitName: string;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
  } | null => {
    const t = stripZeroWidth(rawOffice);
    if (/\b(?:school\s+board|board\s+of\s+education|city\s+schools?)\b/iu.test(t)) {
      const sm = /\b((?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+|At[- ]Large)\b/iu.exec(t);
      return {
        unitKind: 'school_district',
        unitName: `${city} City School District`,
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat: sm?.[1] ? stripZeroWidth(sm[1]) : null,
      };
    }
    if (/\bmayor\b/iu.test(t) && !/\bpro[\s-]*tem\b/iu.test(t)) {
      return {
        unitKind: 'city',
        unitName: city,
        officeTitle: 'Mayor',
        bodyName: null,
        seat: null,
      };
    }
    const seatMatch =
      /\b((?:Ward|District|Dist\.?|Post|Seat)\s+[A-Za-z0-9-]+|At[- ]Large)\b/iu.exec(t);
    if (/\b(?:council|alderman|commissioner|city\s+council)\b/iu.test(t) || seatMatch !== null) {
      return {
        unitKind: 'city',
        unitName: city,
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: seatMatch?.[1] ? stripZeroWidth(seatMatch[1]) : null,
      };
    }
    return null;
  };

  for (const page of pages) {
    for (const pdfLine of page) {
      const line = joinPdfItems(pdfLine);
      if (line === '') continue;
      if (
        /^(?:Carroll\s+County|Qualified\s+Candidates|Municipal\s+General|November\s+4,\s*2025|Office\s+Candidate|Page\s+\d+|Election\s+Cancelled|Vote\s+Cancelled)/iu.test(
          line,
        )
      ) {
        continue;
      }

      // Check city section heading (e.g. "City of Bowdon", "Carrollton", "Mt. Zion")
      const cityHeading = normalizeCarrollCity(line);
      if (cityHeading !== null) {
        currentCity = cityHeading;
        currentSlotKey = null;
        continue;
      }

      if (currentCity === null) continue;

      if (/\bwrite[-\s]?in\b/iu.test(line) && currentSlotKey !== null) {
        const slot = slots.get(currentSlotKey);
        if (slot !== undefined) slot.hasWriteInFiler = true;
        continue;
      }

      // Inline "Office: Candidate Name" or "Office - Candidate Name"
      const pair = /^([^:–—-]+?)\s*[:–—-]\s*(.+)$/u.exec(line);
      if (pair?.[1] && pair[2]) {
        const office = parseCarrollOffice(pair[1], currentCity);
        if (office !== null) {
          const slot = ensureSlot(
            office.unitKind,
            office.unitName,
            office.officeTitle,
            office.bodyName,
            office.seat,
          );
          currentSlotKey = `${slot.unitKind}|${slot.unitName.toLowerCase()}|${slot.officeTitle.toLowerCase()}|${(slot.seat ?? '').toLowerCase()}`;
          const holder = parseSouthPerson(pair[2]);
          if (holder !== null && !slot.candidates.some((c) => c.full === holder.full)) {
            slot.candidates.push(holder);
          }
          continue;
        }
      }

      // Standalone office heading (candidates follow on lines beneath)
      const standaloneOffice = parseCarrollOffice(line, currentCity);
      if (standaloneOffice !== null && parseSouthPerson(line) === null) {
        const slot = ensureSlot(
          standaloneOffice.unitKind,
          standaloneOffice.unitName,
          standaloneOffice.officeTitle,
          standaloneOffice.bodyName,
          standaloneOffice.seat,
        );
        currentSlotKey = `${slot.unitKind}|${slot.unitName.toLowerCase()}|${slot.officeTitle.toLowerCase()}|${(slot.seat ?? '').toLowerCase()}`;
        continue;
      }

      // Candidate line under active office slot
      if (currentSlotKey !== null) {
        const slot = slots.get(currentSlotKey);
        if (slot === undefined) continue;
        const cleaned = line
          .replace(/\s*\((?:Incumbent|I|NP|Nonpartisan|Unopposed)\)\s*/giu, ' ')
          .replace(/\s+\d{1,2}\/\d{1,2}\/20\d{2}.*$/u, '')
          .trim();
        const holder = parseSouthPerson(cleaned);
        if (holder !== null && !slot.candidates.some((c) => c.full === holder.full)) {
          slot.candidates.push(holder);
        }
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const slot of slots.values()) {
    // Strictly emit ONLY single-candidate unopposed seats with zero write-in filers!
    if (slot.hasWriteInFiler || slot.candidates.length !== 1) continue;
    const winner = slot.candidates[0];
    if (winner === undefined) continue;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind: slot.unitKind, name: slot.unitName, county: 'Carroll' },
      officeTitle: slot.officeTitle,
      bodyName: slot.bodyName,
      seat: slot.seat,
      holder: winner,
      selection: 'elected',
      asOf: '2025-11-04',
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 19. Georgia — Official O.C.G.A. § 21-2-291 Cancelled-Election Notices
//     (16 unopposed winners across 6 county/city notices; strictly excludes
//      signing clerks, qualifying officers, and election superintendents)
// ---------------------------------------------------------------------------

export type GaCancelledNoticeSpec = {
  readonly id: string;
  readonly city: string;
  readonly county: string;
  readonly electionDate: string;
  readonly format: 'html' | 'pdf' | 'docx';
  readonly url: string;
};

export const GA_CANCELLED_ELECTION_NOTICES: readonly GaCancelledNoticeSpec[] = Object.freeze([
  {
    id: 'ga-butts-flovilla-2025',
    city: 'Flovilla',
    county: 'Butts',
    electionDate: '2025-11-04',
    format: 'html',
    url: 'https://buttscountyga.com/2025/08/25/notice-election-cancellation-city-of-flovilla/',
  },
  {
    id: 'ga-houston-centerville-2025',
    city: 'Centerville',
    county: 'Houston',
    electionDate: '2025-11-04',
    format: 'pdf',
    url: 'https://www.houstoncountyga.gov/skins/userfiles/files/NOTICE%20OF%20ELECTION%20CANCELLATION.pdf',
  },
  {
    id: 'ga-crawford-roberta-2025',
    city: 'Roberta',
    county: 'Crawford',
    electionDate: '2025-11-04',
    format: 'html',
    url: 'https://www.crawfordcountyga.org/notice-election-cancellation/',
  },
  {
    id: 'ga-bulloch-brooklet-2025',
    city: 'Brooklet',
    county: 'Bulloch',
    electionDate: '2025-11-04',
    format: 'pdf',
    url: 'https://cityofbrooklet.org/documents/482/2025_Notice_of_Cancellation.pdf',
  },
  {
    id: 'ga-decatur-bainbridge-2023',
    city: 'Bainbridge',
    county: 'Decatur',
    electionDate: '2023-11-07',
    format: 'docx',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/08/City-of-Bainbridge-Cancellation-of-General-Election-Nov-7th-2023.docx',
  },
  {
    id: 'ga-houston-perry-2024',
    city: 'Perry',
    county: 'Houston',
    electionDate: '2024-05-21',
    format: 'html',
    url: 'https://perry-ga.gov/news/notice-of-election-cancellation',
  },
]);

const GA_CANCELLED_DEFAULT_URL =
  'https://buttscountyga.com/2025/08/25/notice-election-cancellation-city-of-flovilla/';

export const GA_CANCELLED_ELECTION_NOTICES_SOURCE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Georgia County and Municipal Notices of Election Cancellation',
  publisher: 'Georgia County and Municipal Election Superintendents',
  url: GA_CANCELLED_ELECTION_NOTICES[0]?.url ?? GA_CANCELLED_DEFAULT_URL,
  hosts: [
    'buttscountyga.com',
    'www.houstoncountyga.gov',
    'www.crawfordcountyga.org',
    'cityofbrooklet.org',
    'www.decaturcountyga.gov',
    'perry-ga.gov',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Streams official O.C.G.A. § 21-2-291 municipal election cancellation notices (HTML, PDF, DOCX) in memory to extract deemed-elected unopposed winners while strictly excluding any signing clerk, qualifying officer, or election superintendent.',
};

const GA_NOTICE_SIGNATURE_STOP_RE =
  /^(?:witness\s+my\s+hand|so\s+ordered|respectfully\s+submitted|submitted\s+by|signed\s*:|by\s*:|attest\s*:|sincerely|this\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of|dated\s+this|posted\s+this|for\s+(?:more|additional|further)\s+information)/iu;

const GA_NOTICE_SIGNER_ROLE_RE =
  /\b(?:election\s+superintendent|elections?\s+superintendent|superintendent\s+of\s+elections|municipal\s+election\s+superintendent|elections?\s+(?:director|supervisor)|qualifying\s+officer|city\s+clerk|municipal\s+clerk|town\s+clerk|county\s+clerk|board\s+of\s+elections|registration\s+and\s+elections|registrar|city\s+manager|notary\s+public)\b/iu;

function classifyGaNoticeOffice(rawOffice: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
} | null {
  const cleaned = stripZeroWidth(rawOffice);
  if (GA_NOTICE_SIGNER_ROLE_RE.test(cleaned) || SOUTH_REJECT_STAFF_RE.test(cleaned)) {
    return null;
  }
  if (/\bmayor\b/iu.test(cleaned) && !/\bpro[\s-]*tem\b/iu.test(cleaned)) {
    return { officeTitle: 'Mayor', bodyName: null, seat: null };
  }
  const distPost = /\b(District\s+\d+\s*,?\s*Post\s+\d+)\b/iu.exec(cleaned);
  const singleSeat = /\b((?:District|Dist\.?|Ward|Post|Seat)\s+[A-Za-z0-9-]+|At[- ]Large)\b/iu.exec(
    cleaned,
  );
  const seat = distPost?.[1]
    ? stripZeroWidth(distPost[1].replace(/\s*,\s*/u, ' '))
    : singleSeat?.[1]
      ? stripZeroWidth(singleSeat[1])
      : null;
  if (/\b(?:council|alderman|commissioner|member)\b/iu.test(cleaned) || seat !== null) {
    return { officeTitle: 'City Council', bodyName: 'City Council', seat };
  }
  return null;
}

/**
 * Parses the visible text lines of an official Georgia O.C.G.A. § 21-2-291 notice of election
 * cancellation into deemed-elected `DirectoryRow` records, stopping before any signature block
 * and rejecting any signing clerk, qualifying officer, or election superintendent.
 */
export function parseGaCancelledElectionNoticeText(
  text: string,
  spec: Pick<GaCancelledNoticeSpec, 'city' | 'county' | 'electionDate' | 'url'>,
  readOn: string,
): readonly DirectoryRow[] {
  const rawLines = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => stripZeroWidth(l))
    .filter(Boolean);

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const ctx: SouthParseContext = {
    directory: GA_CANCELLED_ELECTION_NOTICES_SOURCE.key,
    state: 'GA',
    county: spec.county,
    sourceUrl: spec.url,
    readOn,
  };

  // Truncate strictly at signature / closing block so signing officers are NEVER read as winners.
  const bodyLines: string[] = [];
  for (const line of rawLines) {
    if (GA_NOTICE_SIGNATURE_STOP_RE.test(line)) break;
    bodyLines.push(line);
  }

  const emitWinner = (rawName: string, rawOffice: string): void => {
    if (GA_NOTICE_SIGNER_ROLE_RE.test(rawName) || GA_NOTICE_SIGNER_ROLE_RE.test(rawOffice)) return;
    const office = classifyGaNoticeOffice(rawOffice);
    if (office === null) return;
    const cleanedName = stripZeroWidth(rawName)
      .replace(/\s*\((?:Incumbent|Unopposed)\)\s*/giu, ' ')
      .replace(/^(?:Candidate|Name)\s*:\s*/iu, '')
      .trim();
    const holder = parseSouthPerson(cleanedName);
    if (holder === null) return;
    pushCleanRow(rows, seen, ctx, {
      unit: { state: 'GA', kind: 'city', name: spec.city, county: spec.county },
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      seat: office.seat,
      holder,
      selection: 'elected',
      asOf: spec.electionDate,
      sourceUrl: spec.url,
      readOn,
    });
  };

  // 1. Line-by-line structured list / table / delimited entries (most common across GA notices).
  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i] ?? '';
    if (GA_NOTICE_SIGNER_ROLE_RE.test(line)) continue;
    // Skip next line if it immediately labels the previous line as a signing officer.
    const nextLine = bodyLines[i + 1] ?? '';
    if (GA_NOTICE_SIGNER_ROLE_RE.test(nextLine)) continue;

    // Prose single-sentence declaration: "Jane Doe ... is deemed elected to the office of Council Member, District 2, Post 2"
    const proseDeemed =
      /\b([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})\s+(?:has\s+qualified\s+unopposed\s+and\s+)?(?:is|has\s+been)\s+(?:hereby\s+)?(?:declared|deemed)\s+(?:to\s+have\s+voted\s+for\s+(?:him|her|them)self\s+and\s+)?elected\s+(?:to\s+(?:the\s+office\s+of\s+)?|as\s+|for\s+)([^.;\n]+)/iu.exec(
        line,
      );
    if (proseDeemed?.[1] && proseDeemed[2]) {
      emitWinner(proseDeemed[1], proseDeemed[2]);
      continue;
    }

    // Delimited "Office: Name" / "Office - Name" / "Name - Office"
    const pair = /^([^:–—-]+?)\s*[:–—-]\s*(.+)$/u.exec(line);
    if (pair?.[1] && pair[2]) {
      const left = stripZeroWidth(pair[1]);
      const right = stripZeroWidth(pair[2]);
      if (classifyGaNoticeOffice(left) !== null && parseSouthPerson(right) !== null) {
        emitWinner(right, left);
        continue;
      }
      if (classifyGaNoticeOffice(right) !== null && parseSouthPerson(left) !== null) {
        emitWinner(left, right);
        continue;
      }
    }

    // Comma form: "Jane Doe, Mayor" or "John Smith, Council Post 1"
    const commaPair = /^([^,]{3,55}),\s*(.+)$/u.exec(line);
    if (commaPair?.[1] && commaPair[2]) {
      const left = stripZeroWidth(commaPair[1]);
      const right = stripZeroWidth(commaPair[2]);
      if (classifyGaNoticeOffice(right) !== null && parseSouthPerson(left) !== null) {
        emitWinner(left, right);
        continue;
      }
    }

    // Two-line office-above-name block inside a notice
    if (
      classifyGaNoticeOffice(line) !== null &&
      parseSouthPerson(line) === null &&
      nextLine !== '' &&
      !GA_NOTICE_SIGNER_ROLE_RE.test(nextLine) &&
      parseSouthPerson(nextLine) !== null
    ) {
      const afterNext = bodyLines[i + 2] ?? '';
      if (!GA_NOTICE_SIGNER_ROLE_RE.test(afterNext)) {
        emitWinner(nextLine, line);
        i += 1;
      }
    }
  }

  return rows;
}

/** Reads all 6 registered Georgia O.C.G.A. § 21-2-291 municipal election cancellation notices. */
export async function readGaCancelledElectionNotices(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_CANCELLED_ELECTION_NOTICES_SOURCE.key;
  const allRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let documents = 0;

  for (const spec of GA_CANCELLED_ELECTION_NOTICES) {
    const fetched = await streamTransient(ctx, spec.url, 'GA', 5_000_000);
    if (fetched.kind !== 'ok') {
      unreadLines.push(`GA cancellation notice ${spec.city}: fetch ${fetched.kind}`);
      continue;
    }
    documents += 1;
    let text = '';
    if (spec.format === 'pdf') {
      if (!isPdfBytes(fetched.bytes)) continue;
      const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
      text = pages.flatMap((p) => p.map((l) => joinPdfItems(l))).join('\n');
    } else if (spec.format === 'docx') {
      const tables = extractDocxTables(new Uint8Array(fetched.bytes));
      text = tables.flatMap((t) => t.map((r) => r.join(' — '))).join('\n');
    } else {
      const $ = load(fetched.bytes.toString('utf8'));
      $('script, style, nav, header, footer').remove();
      const rawHtml = ($('main, article, .entry-content, body').first().html() ?? '').replace(
        /<(?:br\s*\/?|\/(?:p|div|li|tr|h[1-6]))>/giu,
        '\n',
      );
      text = load(rawHtml).text();
    }
    allRows.push(...parseGaCancelledElectionNoticeText(text, spec, ctx.today));
  }

  if (documents === 0) {
    return readFailure(directory, {
      kind: 'fetch_error',
      url: GA_CANCELLED_ELECTION_NOTICES[0]?.url ?? GA_CANCELLED_DEFAULT_URL,
    });
  }

  return finalizeDirectoryRead(
    directory,
    GA_CANCELLED_ELECTION_NOTICES[0]?.url ?? GA_CANCELLED_DEFAULT_URL,
    allRows,
    documents,
    unreadLines,
  );
}
