// Indiana sitting elected Circuit Court, Superior Court, and Probate Court judges across all 92
// counties from the official Indiana Judicial Branch Directory of Courts & Clerks PDF
// (`https://www.in.gov/courts/files/court-directory.pdf`).
//
// Under Ind. Const. art. VII, § 7 and Ind. Code title 33, Indiana Circuit, Superior, and Probate
// Court judges are elected (or retained in Allen, Lake, Marion, and St. Joseph counties) to
// six-year terms. Reads only county headings, court headings (`Circuit Court`, `Superior Court`,
// `Probate Court`), and `Hon. <Name>, Judge` lines. Clerks, appointed Magistrates, Commissioners,
// Referees, Court Administrators, addresses, phone numbers, and fax numbers are never retained.
import { getDocumentProxy, extractText } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['in-courts-judges'] as const;

export const IN_COURTS_PDF_URL = 'https://www.in.gov/courts/files/court-directory.pdf';

export const IN_COURTS_JUDGES: DirectorySource = {
  key: 'in-courts-judges',
  state: 'IN',
  name: 'Indiana Judicial Branch Directory of Courts & Clerks (Trial Judges)',
  publisher: 'Indiana Judicial Branch',
  url: IN_COURTS_PDF_URL,
  hosts: ['www.in.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Indiana Judicial Branch statewide court directory PDF covering all 92 counties. Retains only sitting Circuit Court, Superior Court, and Probate Court judges (Hon. ..., Judge); excludes Clerks, appointed Magistrates, Court Administrators, addresses, phone numbers, and fax numbers.',
};

const MAX_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.\s]+?)\s+County$/u;
const STOP_SECTION_RE =
  /^(?:Clerk['’]s\s+Office|Small\s+Claims|City\s+Court|Town\s+Court|Probation|Court\s+Administration)|\b(?:City|Town)\s+Court$/iu;
const COURT_HEADING_RE =
  /^(Circuit\s+Court|Superior\s+Court|Probate\s+Court)(?:\s*(?:(?:#|No\.?\s*)(\d+)|(II|III|IV|V|VI)))?(?:\s*[-–—]\s*(.+?))?(?:\s*\([^)]+\))?$/iu;
const ROMAN_TO_ARABIC: Readonly<Record<string, string>> = {
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
};
const JUDGE_LINE_RE =
  /^Hon\.\s+(.+?)(?:(?:,\s*|(?<=\w{2})\.\s+)(?:Chief\s+|Senior\s+|Presiding\s+)?Judge(?:\s*[-–—(].*)?)?$/iu;
const JOINT_CIRCUIT_TITLE: Readonly<Record<string, string>> = {
  Dearborn: 'Judge, Dearborn and Ohio Circuit Court',
  Ohio: 'Judge, Dearborn and Ohio Circuit Court',
};

/** Maps a parsed Indiana county and court heading to the canonical template title in `in/courts.yaml`. */
export function inCourtOfficeTitle(
  countyBase: string,
  courtKind: 'Circuit Court' | 'Superior Court' | 'Probate Court',
  courtNumber: string | null,
  divisionSuffix: string | null,
): string {
  if (courtKind === 'Probate Court') {
    return `Judge, ${countyBase} Probate Court`;
  }
  if (courtKind === 'Circuit Court') {
    if (courtNumber === null || (courtNumber === '1' && JOINT_CIRCUIT_TITLE[countyBase])) {
      return JOINT_CIRCUIT_TITLE[countyBase] ?? `Judge, ${countyBase} Circuit Court`;
    }
    return `Judge, ${countyBase} Circuit Court No. ${courtNumber}`;
  }
  if (countyBase === 'Lake' && divisionSuffix !== null) {
    const divNorm = words(
      divisionSuffix
        .replace(/\bDiv\.(?=\s|\d|$)/iu, 'Division ')
        .replace(/\bDiv(?=\s|$)/iu, 'Division ')
        .replace(/\s*(?:#|No\.?\s*)(\d+)/iu, ' $1'),
    );
    const divMatch = /^(Civil|Criminal|County)\s+Division(?:\s+(\d+))?$/iu.exec(divNorm);
    if (divMatch?.[1] && divMatch[2]) {
      const kind = divMatch[1].charAt(0).toUpperCase() + divMatch[1].slice(1).toLowerCase();
      return `Judge, Lake Superior Court, ${kind} Division ${divMatch[2]}`;
    }
    if (/^Juvenile\s+Division$/iu.test(divNorm)) {
      return 'Judge, Lake Superior Court, Juvenile Division';
    }
  }
  if (courtNumber !== null) {
    return `Judge, ${countyBase} Superior Court No. ${courtNumber}`;
  }
  return `Judge, ${countyBase} Superior Court`;
}

/** Parses extracted page texts of the Indiana Court Directory PDF into `DirectoryRow` entries. */
export function parseInCourtsPages(
  pages: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let currentOfficeTitle: string | null = null;

  // Page 0 is the Table of Contents when present; start from page 0 if single-page test fixture.
  const startIndex =
    pages.length > 1 && /Table\s+of\s+Contents|Adams\s+County\s+2/i.test(pages[0] ?? '') ? 1 : 0;

  for (let p = startIndex; p < pages.length; p += 1) {
    const rawLines = (pages[p] ?? '').split(/\r?\n/u).map((l) => words(l));
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i] ?? '';
      if (
        line === '' ||
        /^D\s+I\s+R\s+E\s+C\s+T\s+O\s+R\s+Y/u.test(line) ||
        /^courts\.in\.gov/iu.test(line)
      ) {
        continue;
      }

      const nextLine = rawLines[i + 1] ?? '';
      const countyMatch = COUNTY_HEADING_RE.exec(line);
      const bareCounty =
        countyMatch === null &&
        /^Clerk['’]s\s+Office$/iu.test(nextLine) &&
        /^[A-Z][A-Za-z.\s]+$/u.test(line)
          ? line
          : null;
      const countyName = countyMatch?.[1] ?? bareCounty;
      if (
        countyName &&
        !/\d/.test(line) &&
        !/Courthouse|Building|Annex|Center|Justice/i.test(line)
      ) {
        currentCounty = words(countyName);
        currentOfficeTitle = null;
        continue;
      }

      if (STOP_SECTION_RE.test(line)) {
        currentOfficeTitle = null;
        continue;
      }

      if (currentCounty !== null && /^Circuit\s+Court\s*\/$/iu.test(line)) {
        const pairedSuperior = /^Superior\s+Court\s*(?:#|No\.?\s*)(\d+)$/iu.exec(nextLine);
        if (pairedSuperior?.[1]) {
          currentOfficeTitle = `Judge, ${currentCounty} Circuit Court and ${currentCounty} Superior Court No. ${pairedSuperior[1]}`;
          i += 1;
          continue;
        }
      }

      const courtMatch = COURT_HEADING_RE.exec(line);
      if (courtMatch?.[1] && currentCounty !== null) {
        const rawKind = courtMatch[1].toLowerCase();
        const kind: 'Circuit Court' | 'Superior Court' | 'Probate Court' = rawKind.startsWith(
          'circuit',
        )
          ? 'Circuit Court'
          : rawKind.startsWith('probate')
            ? 'Probate Court'
            : 'Superior Court';
        const num =
          courtMatch[2] ??
          (courtMatch[3] ? (ROMAN_TO_ARABIC[courtMatch[3].toUpperCase()] ?? null) : null);
        let suffix = courtMatch[4] ? words(courtMatch[4]) : null;
        // Handle wrapped "Division" line right after "Superior Court - Family Relations".
        if (suffix !== null && /^(?:Division(?:\s*#?\d+)?|\d+)$/iu.test(nextLine)) {
          suffix = words(`${suffix} ${nextLine}`);
          i += 1;
        }
        currentOfficeTitle = inCourtOfficeTitle(currentCounty, kind, num, suffix);
        continue;
      }

      if (currentCounty === null || currentOfficeTitle === null) continue;
      if (!/^Hon\.\s+/iu.test(line)) continue;

      if (/\b(?:Senior\s+Judge|Pro\s+Tem|Magistrate|Commissioner|Referee)\b/iu.test(line)) continue;
      const judgeMatch = JUDGE_LINE_RE.exec(line);
      if (judgeMatch === null || !judgeMatch[1]) {
        unread.push(`${currentOfficeTitle} | ${line}`);
        continue;
      }

      const holder = parseJudgeName(judgeMatch[1]);
      if (holder === null) {
        unread.push(`${currentOfficeTitle} | ${line}`);
        continue;
      }

      const dedupeKey = `${currentOfficeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const role = /\bChief\s+Judge\b/iu.test(line)
        ? 'Chief Judge'
        : /\bPresiding\s+Judge\b/iu.test(line)
          ? 'Presiding Judge'
          : 'Judge';

      rows.push(
        directoryRow({
          directory: IN_COURTS_JUDGES.key,
          unit: { state: 'IN', name: 'Indiana', kind: null, county: null },
          officeTitle: currentOfficeTitle,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${currentOfficeTitle} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Indiana Judicial Branch statewide court directory PDF through the fetcher. */
export async function readInCourtsJudges(
  ctx: RunContext,
  extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>,
): Promise<DirectoryRead> {
  const directory = IN_COURTS_JUDGES.key;
  const file = await fetchBody(ctx, IN_COURTS_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: readonly string[];
  try {
    if (extractPages) {
      pages = await extractPages(file.bytes);
    } else {
      const doc = await getDocumentProxy(new Uint8Array(file.bytes));
      const extracted = await extractText(doc, { mergePages: false });
      pages = extracted.text;
    }
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseInCourtsPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 250 || parsed.rows.length > 500) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
