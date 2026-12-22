// Indiana sitting judges from the official Indiana Judicial Branch (`www.in.gov/courts/`):
// - Indiana Supreme Court (`/courts/supreme/justices/`): 5 sitting justices.
// - Indiana Trial Courts (`/courts/files/court-directory.pdf`, "Directory of Courts & Clerks in
//   Indiana"): Circuit, Superior, Probate, Small Claims, City, and Town court judges across all
//   92 Indiana counties.
//
// Parses only county headings, court headings, and `Hon. <Name>, Judge` lines; Clerk's Office
// staff, Magistrates, Court Administrators, addresses, phone numbers, and fax numbers are never
// parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['in-courts-judges'] as const;

export const IN_SUPREME_URL = 'https://www.in.gov/courts/supreme/justices/';
export const IN_DIRECTORY_PDF_URL = 'https://www.in.gov/courts/files/court-directory.pdf';

export const IN_JUDGES: DirectorySource = {
  key: 'in-courts-judges',
  state: 'IN',
  name: 'Indiana Judicial Branch: Supreme Court and Trial Court Judges',
  publisher: 'Indiana Office of Judicial Administration',
  url: IN_DIRECTORY_PDF_URL,
  hosts: ['www.in.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Official Indiana Judicial Branch rosters covering the Supreme Court (5 justices) and all 92 counties Circuit, Superior, Probate, Small Claims, and City/Town courts from court-directory.pdf. Reads only court headings and Hon. <Name>, Judge lines; skips magistrates, clerks, and all contact blocks.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 8_000_000;
const MIN_EXPECTED_JUDGES = 300;
const IsoDateSchema = z.iso.date();

const UNIFIED_SUPERIOR_COUNTIES: ReadonlySet<string> = new Set([
  'Allen',
  'Marion',
  'St. Joseph',
  'Vanderburgh',
]);

/**
 * Maps an Indiana county heading + court heading from `court-directory.pdf` to the exact canonical
 * office title in `data/templates/in/courts.yaml`.
 */
export function inTrialCourtTitle(
  rawCounty: string,
  rawCourt: string,
): { readonly officeTitle: string; readonly seat: string | null } | null {
  const county = words(rawCounty).replace(/\s+County$/iu, '');
  const court = words(rawCourt).replace(/[–—]/gu, '-');
  if (county === '' || court === '') return null;

  // Dearborn and Ohio Counties share a single joint Circuit Court.
  if (/^Circuit Court(?:\s*#?1)?$/iu.test(court) && (county === 'Dearborn' || county === 'Ohio')) {
    return { officeTitle: 'Judge, Dearborn and Ohio Circuit Court', seat: null };
  }

  // Numbered Circuit Courts (Clark, Delaware, Franklin, Henry, Madison, Owen).
  const numberedCircuit = /^Circuit Court\s*(?:#|No\.?\s*)([1-9]\d?)$/iu.exec(court);
  if (numberedCircuit !== null) {
    const num = numberedCircuit[1] ?? '';
    return { officeTitle: `Judge, ${county} Circuit Court No. ${num}`, seat: `No. ${num}` };
  }
  if (/^Circuit Court\b/iu.test(court)) {
    return { officeTitle: `Judge, ${county} Circuit Court`, seat: null };
  }

  // Lake County Superior Court has per-division offices in `in/courts.yaml`.
  if (county === 'Lake') {
    const lakeDiv = /^Superior Court\s*-\s*(Civil|Criminal|County)\s+Division\s+([1-9]\d?)$/iu.exec(
      court,
    );
    if (lakeDiv !== null) {
      const div = `${lakeDiv[1] ?? ''} Division ${lakeDiv[2] ?? ''}`;
      return { officeTitle: `Judge, Lake Superior Court, ${div}`, seat: div };
    }
    if (/^Superior Court\s*-\s*Juvenile\s+Division\b/iu.test(court)) {
      return {
        officeTitle: 'Judge, Lake Superior Court, Juvenile Division',
        seat: 'Juvenile Division',
      };
    }
  }

  // Unified multi-seat Superior Courts (Allen, Marion, St. Joseph, Vanderburgh).
  if (UNIFIED_SUPERIOR_COUNTIES.has(county) && /^Superior Court\b/iu.test(court)) {
    return { officeTitle: `Judge, ${county} Superior Court`, seat: null };
  }

  // Numbered Superior Courts (`Superior Court #1` -> `Judge, <County> Superior Court No. 1`).
  const numberedSuperior = /^Superior Court\s*(?:#|No\.?\s*)([1-9]\d?)\b/iu.exec(court);
  if (numberedSuperior !== null) {
    const num = numberedSuperior[1] ?? '';
    return { officeTitle: `Judge, ${county} Superior Court No. ${num}`, seat: `No. ${num}` };
  }
  if (/^Superior Court\b/iu.test(court)) {
    return { officeTitle: `Judge, ${county} Superior Court`, seat: null };
  }

  // St. Joseph Probate Court.
  if (county === 'St. Joseph' && /^Probate Court\b/iu.test(court)) {
    return { officeTitle: 'Judge, St. Joseph Probate Court', seat: null };
  }

  // Marion County Township Small Claims Courts.
  if (county === 'Marion') {
    const scMatch =
      /^(?:Small Claims Court\s*-\s*)?([A-Za-z]+)\s+Township(?:\s+Small Claims Court)?$/iu.exec(
        court,
      );
    if (scMatch !== null) {
      const twp = scMatch[1] ?? '';
      return {
        officeTitle: `Judge, Marion County Small Claims Court, ${twp} Township`,
        seat: `${twp} Township`,
      };
    }
  }

  // Municipal City / Town Courts (`<Place> City Court` or `City Court of <Place>`).
  const muniMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+(City|Town)\s+Court$/iu.exec(court);
  if (muniMatch !== null) {
    const place = words(muniMatch[1] ?? '');
    const kind = muniMatch[2] ?? '';
    return { officeTitle: `Judge, ${place} ${kind} Court`, seat: null };
  }
  const ofMuniMatch = /^(City|Town)\s+Court\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(court);
  if (ofMuniMatch !== null) {
    const kind = ofMuniMatch[1] ?? '';
    const place = words(ofMuniMatch[2] ?? '');
    return { officeTitle: `Judge, ${place} ${kind} Court`, seat: null };
  }

  return null;
}

/** Parses the Indiana Supreme Court justices HTML page into `DirectoryRow` records. */
export function parseInSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const container = $('main').length > 0 ? $('main') : $('body');
  let inPast = false;
  container.find('h2, h3, li, p, a').each((_, el) => {
    const node = $(el);
    const text = words(node.text());
    if (node.is('h2, h3') && /\b(?:former|past|biographies of former)\b/iu.test(text)) {
      inPast = true;
      return;
    }
    if (inPast || text === '' || text.length > 140) return;

    // Live entries look like: `Chief Justice Loretta H. Rush (108) [November 7, 2012 -]`
    const match = /^(Chief Justice|Justice)\s+([^([]+?)(?:\s*\(\d+\))?(?:\s*\[[^\]]*\])?$/u.exec(
      text,
    );
    if (match === null) return;
    const role = words(match[1] ?? '');
    const rawName = words(match[2] ?? '');
    if (rawName.split(' ').length < 2 || isNonSittingJudicial(rawName)) return;

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`IN Supreme | ${text}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: IN_JUDGES.key,
        unit: { state: 'IN', name: 'Indiana', kind: null, county: null },
        officeTitle: 'Justice, Indiana Supreme Court',
        bodyName: 'Indiana Supreme Court',
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `Indiana Supreme Court | ${role} ${rawName}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Parses text items from Indiana's `court-directory.pdf` into sitting trial judge rows. */
export function parseInDirectoryPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length < 2) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentCounty: string | null = null;
  let currentCourt: string | null = null;

  // Page 1 is the Table of Contents; county directory starts on page 2.
  for (let p = 1; p < pages.length; p += 1) {
    const items = pages[p] ?? [];
    for (const [colMin, colMax] of [
      [0, 300],
      [300, 700],
    ] as const) {
      const col = items
        .filter(
          (it) =>
            it.x >= colMin && it.x < colMax && it.y > 55 && it.y < 735 && words(it.str) !== '',
        )
        .sort((a, b) => b.y - a.y || a.x - b.x);

      const lines: { y: number; text: string }[] = [];
      for (const it of col) {
        const str = words(it.str);
        const prev = lines[lines.length - 1];
        if (prev !== undefined && Math.abs(prev.y - it.y) <= 3) {
          prev.text = words(`${prev.text} ${str}`);
        } else {
          lines.push({ y: it.y, text: str });
        }
      }

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]?.text ?? '';
        if (line === '') continue;

        if (/^[A-Z][A-Za-z .'-]{1,30}\s+County$/u.test(line)) {
          currentCounty = line;
          currentCourt = null;
          continue;
        }
        if (/^Clerk[’']?s Office\b/iu.test(line)) {
          currentCourt = null;
          continue;
        }
        if (
          currentCounty !== null &&
          !/^Hon\.?\s+/iu.test(line) &&
          /\bCourt\b/iu.test(line) &&
          !/\b(?:Administrator|Executive|Reporter|Services|Staff|Office|Clerk|Probation)\b/iu.test(
            line,
          )
        ) {
          // Handle wrapped two-line headings like `Superior Court - Family Relations` + `Division`.
          const nextLine = lines[i + 1]?.text ?? '';
          if (/^(?:Division(?:\s+\d+)?|Court)$/iu.test(nextLine)) {
            currentCourt = words(`${line} ${nextLine}`);
            i += 1;
          } else {
            currentCourt = line;
          }
          continue;
        }

        const judgeMatch = /^Hon\.?\s+(.+?),\s*Judge$/iu.exec(line);
        if (judgeMatch === null || currentCounty === null || currentCourt === null) continue;

        const rawName = words(judgeMatch[1] ?? '');
        if (isNonSittingJudicial(rawName)) continue;

        const mapped = inTrialCourtTitle(currentCounty, currentCourt);
        if (mapped === null) {
          unread.push(`${currentCounty} | ${currentCourt} | ${line}`);
          continue;
        }

        const holder = parseJudicialHolder(rawName);
        if (holder === null) {
          unread.push(`${currentCounty} | ${currentCourt} | ${line}`);
          continue;
        }

        const dedup = `${mapped.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);

        rows.push(
          directoryRow({
            directory: IN_JUDGES.key,
            unit: { state: 'IN', name: currentCounty, kind: 'county', county: null },
            officeTitle: mapped.officeTitle,
            bodyName: currentCourt,
            seat: mapped.seat,
            holder,
            role: 'Judge',
            sourceUrl: source.sourceUrl,
            quote: `${currentCounty} | ${currentCourt} | ${line}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Indiana Supreme Court page and Trial Courts directory PDF. */
export async function readInJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_JUDGES.key;
  const pdfFile = await fetchBody(ctx, IN_DIRECTORY_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'IN',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await pdfItems(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const trialParsed = parseInDirectoryPdf(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (trialParsed === null) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const allRows: DirectoryRow[] = [...trialParsed.rows];
  const allUnread: string[] = [...trialParsed.unread];
  let documents = 1;
  const failed: string[] = [];

  const supremeFile = await fetchBody(ctx, IN_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IN',
  });
  if (supremeFile.kind === 'ok') {
    documents += 1;
    const supremeParsed = parseInSupremeHtml(new TextDecoder('utf-8').decode(supremeFile.bytes), {
      sourceUrl: supremeFile.finalUrl,
      readOn: ctx.today,
    });
    if (supremeParsed !== null) {
      allRows.push(...supremeParsed.rows);
      allUnread.push(...supremeParsed.unread);
    } else {
      failed.push(IN_SUPREME_URL);
    }
  } else {
    failed.push(IN_SUPREME_URL);
  }

  const clean = cleanRows(allRows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, allUnread.length),
    refused: [],
    failed,
    unreadLines: allUnread,
  };
}
