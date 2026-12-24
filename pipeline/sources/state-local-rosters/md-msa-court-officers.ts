// Maryland sitting elected Clerks of the Circuit Court and Registers of Wills across all 23
// Maryland counties and Baltimore City from the Maryland Manual On-Line published by the Maryland
// State Archives (`msa.maryland.gov/msa/mdmanual/31cc/html/cc.html`).
//
// Reads ONLY the `CLERK` ("Elected by Voters to 4-year term") and `REGISTER OF WILLS` ("Elected
// by Voters to 4-year term") lines on each county's judicial branch page; skips appointed deputy
// clerks, district court clerks, vacancies, and all street, phone, fax, and email contact lines.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { decodeManual } from './md.ts';
import { findMdJudicialBranchPages, mdJudicialUnitFromHtml } from './md-msa-circuit-judges.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-msa-court-officers'] as const;

export const MD_CIRCUIT_HOME_URL = 'https://msa.maryland.gov/msa/mdmanual/31cc/html/cc.html';
const MD_CIRCUIT_COUNTY_LIST_URL = 'https://msa.maryland.gov/msa/mdmanual/31cc/html/cccounty.html';

export const MD_MSA_COURT_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: 'Maryland Manual On-Line: Clerks of the Circuit Court and Registers of Wills',
  publisher: 'Maryland State Archives',
  url: MD_CIRCUIT_HOME_URL,
  hosts: ['msa.maryland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://msa.maryland.gov/msa/mdmanual/html/mmtoc.html',
    sentence:
      'This web site is presented for reference purposes under the doctrine of fair use. When this material is used, in whole or in part, proper citation and credit must be attributed to the Maryland State Archives.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Credit to the Maryland State Archives is required wherever the material is shown. Reads sitting elected Clerks of the Circuit Court and Registers of Wills across all 23 Maryland counties and Baltimore City; discards all staff and contact lines at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  D: 'Democratic',
  R: 'Republican',
  I: 'Independent',
});

const BLOCKED_NAME_RE = /\b(?:vacant|vacancy|unfilled|none|tbd|tba|unknown|acting|interim)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Exact title resolver for `s09-local` (`exactTitles`). */
export function mdMsaCourtOfficerTitle(unitName: string, role: string): string | null {
  const isBaltimoreCity = /^Baltimore(?:\s+city)?$/iu.test(unitName);
  const label = isBaltimoreCity ? 'Baltimore City' : unitName;
  if (role === 'Clerk of the Circuit Court') {
    return `Clerk of the Circuit Court for ${label}`;
  }
  if (role === 'Register of Wills') {
    return `Register of Wills for ${label}`;
  }
  return null;
}

function htmlToCleanLines(html: string): string[] {
  const $ = load(html);
  $('script, style').remove();
  const raw = ($('body').html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|center|blockquote|ul|ol)>/giu, '\n');
  const stripped = load(`<div>${raw}</div>`).text();
  return stripped
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
}

function parseOfficerLine(
  line: string,
  expectedKind: 'clerk' | 'register',
): {
  readonly rawName: string;
  readonly party: string | null;
  readonly termEnd: string | null;
} | null {
  const re =
    expectedKind === 'clerk'
      ? /^(.+?),\s*[*]*\s*Clerk(?: of (?:the )?Circuit Court)?(?:\s*\([^)]*\))?,\s*(20\d\d)\s*$/iu
      : /^(.+?),\s*[*]*\s*Register of Wills(?:\s*\([^)]*\))?,\s*(20\d\d)\s*$/iu;
  const m = re.exec(line);
  if (!m?.[1] || !m[2]) return null;
  let rawName = words(m[1])
    .replace(/\s*\*+\s*$/u, '')
    .replace(/,\s*$/u, '')
    .trim();
  let party: string | null = null;
  const pm = /\s*\(([DRI])\)\s*$/u.exec(rawName);
  if (pm?.[1]) {
    party = PARTY_MAP[pm[1]] ?? null;
    rawName = rawName.slice(0, pm.index).trim();
  }
  rawName = rawName
    .replace(/,\s*(?:Esq\.?|CPA|J\.D\.)$/iu, '')
    .replace(/\s*\*+\s*$/u, '')
    .replace(/,\s*$/u, '')
    .trim();
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) return null;
  return { rawName, party, termEnd: m[2] };
}

/**
 * Parses the sitting elected Clerk of the Circuit Court and Register of Wills from one Maryland
 * Manual county judicial branch page (`36loc/<x>/html/<x>j.html`).
 */
export function parseMdCourtOfficersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const target = mdJudicialUnitFromHtml(html);
  if (target === null) return null;

  const lines = htmlToCleanLines(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let section: 'clerk' | 'register' | null = null;
  let waitingForElected = false;

  for (const line of lines) {
    if (/^CLERK$/u.test(line) || /^CLERK OF CIRCUIT COURT$/u.test(line)) {
      section = 'clerk';
      waitingForElected = true;
      continue;
    }
    if (/^REGISTER OF WILLS$/u.test(line)) {
      section = 'register';
      waitingForElected = true;
      continue;
    }
    if (
      /^(?:CIRCUIT COURT|DISTRICT COURT|ORPHANS['’] COURT|COUNTY CLERK|COURT ADMINISTRATION)/u.test(
        line,
      )
    ) {
      section = null;
      waitingForElected = false;
      continue;
    }

    if (section !== null && /^Elected by Voters to 4-year term:?$/iu.test(line)) {
      waitingForElected = true;
      continue;
    }

    if (!waitingForElected || section === null) continue;

    if (/^(?:Appointed by|\(\d{3}\)|web:|e-mail:|fax:|Vacancy\b)/iu.test(line)) {
      waitingForElected = false;
      continue;
    }

    const parsedLine = parseOfficerLine(line, section);
    if (parsedLine === null) continue;

    const cleanName = parsedLine.rawName
      .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
      .replace(/,?\s+(II|III|IV|V|VI)\s*$/u, ', $1')
      .replace(/\s+,/gu, ',');
    const holder = holderName(cleanName);
    const officeTitle = section === 'clerk' ? 'Clerk of the Circuit Court' : 'Register of Wills';
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`${target.label} | ${officeTitle} | ${cleanName}`);
      waitingForElected = false;
      continue;
    }

    const dedupKey = `${target.unit.name}|${officeTitle}|${holder.full.toLowerCase()}`;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      rows.push(
        directoryRow({
          directory: MD_MSA_COURT_OFFICERS.key,
          unit: target.unit,
          officeTitle,
          holder,
          party: parsedLine.party,
          termEnd: parsedLine.termEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} for ${target.label}: ${holder.full}${parsedLine.party ? ` (${parsedLine.party})` : ''}${parsedLine.termEnd ? ` (${parsedLine.termEnd})` : ''}`,
          readOn: source.readOn,
        }),
      );
    }
    waitingForElected = false;
  }

  return { rows, unread };
}

/** Fetches all 24 Maryland county/city judicial branch pages for elected Clerks and Registers. */
export async function readMdMsaCourtOfficers(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? MD_CIRCUIT_COUNTY_LIST_URL;
  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (indexBody.kind !== 'ok') {
    return readFailure(MD_MSA_COURT_OFFICERS.key, indexBody);
  }

  const urls = findMdJudicialBranchPages(decodeManual(indexBody.bytes), indexBody.finalUrl);
  if (urls.length === 0) {
    return { kind: 'format', directory: MD_MSA_COURT_OFFICERS.key, url: indexUrl };
  }

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const pageUrl of urls) {
    const body = await fetchBody(ctx, pageUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MD',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(pageUrl);
      else failed.push(pageUrl);
      continue;
    }
    documents += 1;
    const parsed = parseMdCourtOfficersHtml(decodeManual(body.bytes), {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(pageUrl);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: MD_MSA_COURT_OFFICERS.key, url: indexUrl };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: MD_MSA_COURT_OFFICERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
