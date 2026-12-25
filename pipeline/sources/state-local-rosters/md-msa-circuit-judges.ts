// Maryland sitting elected Circuit Court Judges and Orphans' Court Judges across all 23 Maryland
// counties and Baltimore City from the Maryland Manual On-Line published by the Maryland State
// Archives (`msa.maryland.gov/msa/mdmanual/31cc/html/cccounty.html`).
//
// Reads ONLY the `CIRCUIT COURT` ("Appointed by Governor &/or elected by Voters to 15-year terms")
// and `ORPHANS' COURT` ("Elected by Voters to 4-year terms") sections on each county's judicial
// branch page (`36loc/<x>/html/<x>j.html`). Skips appointed District Court judges, magistrates,
// examiners, auditors, vacancies, and all street addresses, phone numbers, and emails.
import { circuitElectionYearFromTermEnd } from '@citizenrun/rules/states/md/courts';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { decodeManual } from './md.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-msa-circuit-judges'] as const;

export const MD_CIRCUIT_BY_COUNTY_URL =
  'https://msa.maryland.gov/msa/mdmanual/31cc/html/cccounty.html';

export const MD_MSA_CIRCUIT_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: "Maryland Manual On-Line: Circuit Court and Orphans' Court Judges",
  publisher: 'Maryland State Archives',
  url: MD_CIRCUIT_BY_COUNTY_URL,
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
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'party', 'termEnd', 'selection'],
  notes:
    "Credit to the Maryland State Archives is required wherever the material is shown. Reads sitting Circuit Court Judges and Orphans' Court Judges from all 24 county/city judicial branch pages; excludes appointed District Court judges, magistrates, vacancies, and all contact lines.",
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  D: 'Democratic',
  R: 'Republican',
  I: 'Independent',
});

/** Extracts the 24 county/city judicial branch URLs (`36loc/<x>/html/<x>j.html`) from `cccounty.html`. */
export function findMdJudicialBranchPages(
  html: string,
  baseUrl: string = MD_CIRCUIT_BY_COUNTY_URL,
): string[] {
  const $ = load(html);
  const found: string[] = [];
  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    try {
      const url = new URL(href, baseUrl);
      url.protocol = 'https:';
      url.hash = '';
      if (
        url.hostname === 'msa.maryland.gov' &&
        /^\/msa\/mdmanual\/36loc\/([a-z]+)\/html\/\1j\.html$/u.test(url.pathname)
      ) {
        const s = url.toString();
        if (!found.includes(s)) found.push(s);
      }
    } catch {
      // ignore invalid URLs
    }
  });
  found.sort(byteOrder);
  return found;
}

/** Extracts the jurisdiction unit from a Maryland Manual judicial page title. */
export function mdJudicialUnitFromHtml(
  html: string,
): { readonly unit: DirectoryRow['unit']; readonly label: string } | null {
  const $ = load(html);
  const title = words($('title').text());
  const county = /^([^,]+?)\s+County,\s+Maryland\b/iu.exec(title);
  if (county?.[1]) {
    const name = `${words(county[1])} County`;
    return {
      unit: { state: 'MD', name, kind: 'county', county: null },
      label: name,
    };
  }
  if (/^Baltimore(?:\s+City)?,\s+Maryland\b/iu.test(title)) {
    return {
      unit: { state: 'MD', name: 'Baltimore city', kind: 'city', county: null },
      label: 'Baltimore City',
    };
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

function parseJudgeLine(line: string): {
  readonly rawName: string;
  readonly party: string | null;
  readonly role: string | null;
  readonly termEnd: string | null;
} | null {
  // Expected: "First [Middle] Last[, Jr.] [(R|D)], Associate Judge|Chief Judge|..., 2037"
  const termMatch = /,?\s+(20\d\d)\s*$/u.exec(line);
  if (!termMatch?.[1]) return null;
  const termEnd = termMatch[1];
  const beforeYear = line.slice(0, termMatch.index).trim().replace(/,$/u, '').trim();
  if (beforeYear === '' || isBlockedJudgeText(beforeYear)) return null;

  // Locate judicial title marker to separate name from title/role (including multi-role lines
  // such as "Circuit Administrative Judge (...), County Administrative Judge & Chief Judge").
  const roleRe =
    /,\s*((?:(?:Circuit\s+Administrative\s+Judge|County\s+Administrative\s+Judge|Administrative\s+Judge|Chief\s+Judge|Associate\s+Judge|Judge)(?:\s*\([^)]*\))?(?:\s*(?:,|&|and)\s*)?)+)\s*$/iu;
  const roleMatch = roleRe.exec(beforeYear);
  if (!roleMatch?.[1]) return null;

  const rawRole = words(roleMatch[1].replace(/\s*\([^)]*\)/gu, '').replace(/,\s*$/u, ''));
  let namePart = beforeYear
    .slice(0, roleMatch.index)
    .trim()
    .replace(/,\s*Dist\.?\s*\d+\s*$/iu, '')
    .replace(/\s*\*+\s*$/u, '')
    .replace(/,\s*$/u, '')
    .trim();
  let party: string | null = null;

  const partyMatch = /\s*\(([DRI])\)\s*$/u.exec(namePart);
  if (partyMatch?.[1]) {
    party = PARTY_MAP[partyMatch[1]] ?? null;
    namePart = namePart.slice(0, partyMatch.index).trim();
  }

  namePart = words(
    namePart
      .replace(/\s*\([^)]{1,20}\)\s*/gu, ' ')
      .replace(/\s*\*+\s*$/u, '')
      .replace(/,\s*$/u, ''),
  );

  const role = /^(?:Associate\s+Judge|Judge)$/iu.test(rawRole) ? null : rawRole;
  return { rawName: namePart, party, role, termEnd };
}

/**
 * Parses sitting Circuit Court Judges and Orphans' Court Judges from one Maryland Manual county
 * judicial branch page (`36loc/<x>/html/<x>j.html`).
 */
export function parseMdJudicialJudgesHtml(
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

  let mode: 'circuit' | 'orphans' | null = null;
  let readingList = false;

  for (const line of lines) {
    if (/^CIRCUIT COURT$/u.test(line)) {
      mode = 'circuit';
      readingList = false;
      continue;
    }
    if (/^ORPHANS['’] COURT$/u.test(line)) {
      mode = 'orphans';
      readingList = false;
      continue;
    }
    if (
      /^(?:DISTRICT COURT|CLERK|REGISTER OF WILLS|COURT ADMINISTRATION|JUVENILE|FAMILY|MASTER|MAGISTRATE|PROBATION|SHERIFF|STATE['’]S ATTORNEY|PUBLIC DEFENDER)/u.test(
        line,
      )
    ) {
      mode = null;
      readingList = false;
      continue;
    }

    if (
      mode === 'circuit' &&
      /^Appointed by Governor\s*(?:&|and)\/or\s*elected by Voters/iu.test(line)
    ) {
      readingList = true;
      continue;
    }
    if (mode === 'orphans' && /^Elected by Voters to 4-year terms?:?/iu.test(line)) {
      readingList = true;
      continue;
    }

    if (!readingList || mode === null) continue;

    // End of the elected bench list when appointed staff/courthouse address/contact lines begin.
    if (
      /^(?:Appointed by|Ex officio|Courthouse|Justice Center|Judicial Center|\d{1,5}\s+[A-Z]|\(\d{3}\)|web:|e-mail:|fax:|tdd:)/iu.test(
        line,
      )
    ) {
      readingList = false;
      continue;
    }

    if (/^Vacancy\b/iu.test(line)) continue;

    const parsedLine = parseJudgeLine(line);
    if (parsedLine === null) continue;

    const holder = parseJudgeName(parsedLine.rawName);
    if (holder === null) {
      unread.push(`${target.label} | ${mode} | ${parsedLine.rawName}`);
      continue;
    }

    const officeTitle =
      mode === 'circuit'
        ? `Judge of the Circuit Court for ${target.label}`
        : `Judge of the Orphans' Court for ${target.label}`;
    const bodyName =
      mode === 'circuit'
        ? `Circuit Court for ${target.label}`
        : `Orphans' Court for ${target.label}`;

    const dedupKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: MD_MSA_CIRCUIT_JUDGES.key,
        unit: target.unit,
        officeTitle,
        bodyName,
        holder,
        role: parsedLine.role,
        party: parsedLine.party,
        termEnd: parsedLine.termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}${parsedLine.party ? ` (${parsedLine.party})` : ''}${parsedLine.role ? `, ${parsedLine.role}` : ''}${parsedLine.termEnd ? ` (${parsedLine.termEnd})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

export type MdCircuitJudgeScheduleSummary = {
  readonly dated: number;
  readonly held: number;
  readonly byUnit: ReadonlyMap<string, ReadonlyMap<number, number>>;
  readonly heldRows: readonly DirectoryRow[];
};

/**
 * Derives next even-year general election years for Maryland Circuit Court judge roster rows from
 * their stored term-end years (Md. Const. art. IV, §§ 3 and 5), holding rows with even, past, or
 * missing term-end years.
 */
export function deriveMdCircuitJudgeSchedules(
  rows: readonly DirectoryRow[],
  minTermEndYear: number = 2027,
): MdCircuitJudgeScheduleSummary {
  const byUnit = new Map<string, Map<number, number>>();
  const heldRows: DirectoryRow[] = [];
  let dated = 0;

  for (const row of rows) {
    if (!row.officeTitle?.startsWith('Judge of the Circuit Court for ')) {
      continue;
    }
    const yearMatch = /^(\d{4})\b/u.exec(row.termEnd ?? '');
    const termEndYear = yearMatch ? Number(yearMatch[1]) : Number.NaN;
    const electionYear = circuitElectionYearFromTermEnd(termEndYear, minTermEndYear);
    if (electionYear === null) {
      heldRows.push(row);
      continue;
    }
    dated += 1;
    const counts = byUnit.get(row.unit.name) ?? new Map<number, number>();
    counts.set(electionYear, (counts.get(electionYear) ?? 0) + 1);
    byUnit.set(row.unit.name, counts);
  }

  return { dated, held: heldRows.length, byUnit, heldRows };
}

/** Fetches the Maryland Circuit Courts county index and all 24 county/city judicial branch pages. */
export async function readMdMsaCircuitJudges(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? MD_CIRCUIT_BY_COUNTY_URL;
  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (indexBody.kind !== 'ok') {
    return readFailure(MD_MSA_CIRCUIT_JUDGES.key, indexBody);
  }

  const urls = findMdJudicialBranchPages(decodeManual(indexBody.bytes), indexBody.finalUrl);
  if (urls.length === 0) {
    return { kind: 'format', directory: MD_MSA_CIRCUIT_JUDGES.key, url: indexUrl };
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
    const parsed = parseMdJudicialJudgesHtml(decodeManual(body.bytes), {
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
    return { kind: 'format', directory: MD_MSA_CIRCUIT_JUDGES.key, url: indexUrl };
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
    directory: MD_MSA_CIRCUIT_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
