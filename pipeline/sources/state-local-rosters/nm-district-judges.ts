// New Mexico sitting elected District Court Judges across New Mexico's Judicial Districts from
// the official New Mexico Judicial Branch district websites (`*.nmcourts.gov`, indexed at
// `nmcourts.gov/courts-by-district/`).
//
// Reads ONLY District Court judge names, leadership roles (Chief Judge / Presiding Judge), and
// judicial division labels; skips Magistrate Court judges, Hearing Officers, Special Commissioners,
// vacant seats, and all addresses, phone numbers, and emails.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nm-district-judges'] as const;

export const NM_DISTRICTS_INDEX_URL = 'https://nmcourts.gov/courts-by-district/';

export type NmDistrictSpec = {
  readonly number: number;
  readonly ordinalWord: string;
  readonly host: string;
  readonly urls: readonly string[];
  readonly countyUnit: string | null; // non-null for single-county District 2 (Bernalillo) and District 3 (Doña Ana)
};

export const NM_DISTRICT_SPECS: readonly NmDistrictSpec[] = [
  {
    number: 1,
    ordinalWord: 'First',
    host: 'firstdistrict.nmcourts.gov',
    urls: ['https://firstdistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: null,
  },
  {
    number: 2,
    ordinalWord: 'Second',
    host: 'seconddistrict.nmcourts.gov',
    urls: [
      'https://seconddistrict.nmcourts.gov/about-this-district/judges/civil-court-judges/',
      'https://seconddistrict.nmcourts.gov/about-this-district/judges/criminal-court-judges/',
      'https://seconddistrict.nmcourts.gov/about-this-district/judges/family-court-judges/',
      'https://seconddistrict.nmcourts.gov/about-this-district/judges/childrens-court-judges/',
    ],
    countyUnit: 'Bernalillo County',
  },
  {
    number: 3,
    ordinalWord: 'Third',
    host: 'thirddistrict.nmcourts.gov',
    urls: ['https://thirddistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: 'Doña Ana County',
  },
  {
    number: 4,
    ordinalWord: 'Fourth',
    host: 'fourthdistrict.nmcourts.gov',
    urls: ['https://fourthdistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: null,
  },
  {
    number: 5,
    ordinalWord: 'Fifth',
    host: 'fifthdistrict.nmcourts.gov',
    urls: ['https://fifthdistrict.nmcourts.gov/about-this-district/judges/district-judges/'],
    countyUnit: null,
  },
  {
    number: 6,
    ordinalWord: 'Sixth',
    host: 'sixthdistrict.nmcourts.gov',
    urls: ['https://sixthdistrict.nmcourts.gov/about-this-district/district-judges/'],
    countyUnit: null,
  },
  {
    number: 7,
    ordinalWord: 'Seventh',
    host: 'seventhdistrict.nmcourts.gov',
    urls: ['https://seventhdistrict.nmcourts.gov/about-this-district/district-court-judges/'],
    countyUnit: null,
  },
  {
    number: 8,
    ordinalWord: 'Eighth',
    host: 'eighthdistrict.nmcourts.gov',
    urls: ['https://eighthdistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: null,
  },
  {
    number: 9,
    ordinalWord: 'Ninth',
    host: 'ninthdistrict.nmcourts.gov',
    urls: ['https://ninthdistrict.nmcourts.gov/about-this-district/district-court-judges/'],
    countyUnit: null,
  },
  {
    number: 10,
    ordinalWord: 'Tenth',
    host: 'tenthdistrict.nmcourts.gov',
    urls: ['https://tenthdistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: null,
  },
  {
    number: 12,
    ordinalWord: 'Twelfth',
    host: 'twelfthdistrict.nmcourts.gov',
    urls: ['https://twelfthdistrict.nmcourts.gov/about-this-district/judges/'],
    countyUnit: null,
  },
  {
    number: 13,
    ordinalWord: 'Thirteenth',
    host: 'thirteenthdistrict.nmcourts.gov',
    urls: ['https://thirteenthdistrict.nmcourts.gov/about-this-district/district-court-judges/'],
    countyUnit: null,
  },
] as const;

export const NM_DISTRICT_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NM',
  name: 'New Mexico Judicial Branch District Court Judges Directory',
  publisher: 'New Mexico Judicial Branch',
  url: NM_DISTRICTS_INDEX_URL,
  hosts: ['nmcourts.gov', ...NM_DISTRICT_SPECS.map((d) => d.host)],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Reads sitting elected New Mexico District Court Judges across official New Mexico Judicial Branch district websites (*.nmcourts.gov). Skips Magistrate Court judges, hearing officers, vacancies, and all contact information.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const NON_NAME_LINE_RE =
  /\b(?:district|court|judges?|chief|presiding|directory|division|courtroom|address|phone|email|fax|docket|schedule|report|procedure|search|home|about|menu|click|county|magistrate|hearing|commissioner|clerk|staff|welcome|notification|closure|office|location|proposed|orders|calendar|zoom|google|meet)\b/iu;

function cleanStr(raw: string): string {
  return words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
}

function htmlToMainLines(html: string): string[] {
  const $ = load(html);
  $('script, style, header, nav, footer').remove();
  const root =
    $('article.main-content').length > 0
      ? $('article.main-content').first()
      : $('main').length > 0
        ? $('main').first()
        : $('body');
  const raw = (root.html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|td|th|button|span|section|article)>/giu, '\n');
  return load(`<div>${raw}</div>`)
    .text()
    .split(/\r?\n/u)
    .map((line) => cleanStr(line))
    .filter((line) => line !== '');
}

function extractNameAndRole(raw: string): { readonly name: string; readonly role: string | null } {
  const cleaned = cleanStr(raw);
  let role: string | null = null;
  let name = cleaned;

  const trailRole =
    /,\s*((?:Chief|Presiding)(?:\s+(?:District\s+Court|Civil|Criminal|Family|Children['’]s))?\s+Judge)\s*$/iu.exec(
      name,
    );
  if (trailRole?.[1]) {
    role = cleanStr(trailRole[1]);
    name = name.slice(0, trailRole.index).trim();
  }

  const leadRole =
    /^((?:Chief|Presiding)(?:\s+(?:District\s+Court|Civil|Criminal|Family|Children['’]s))?\s+Judge)\s+(.+)$/iu.exec(
      name,
    );
  if (leadRole?.[1] && leadRole[2]) {
    role = role ?? cleanStr(leadRole[1]);
    name = cleanStr(leadRole[2]);
  }

  name = cleanStr(
    name
      .replace(/^(?:The\s+)?Hon(?:orable)?\.?\s+/iu, '')
      .replace(/^District\s+Court\s+Judge\s+/iu, '')
      .replace(/^Judge\s+/iu, ''),
  );
  return { name, role };
}

/** Parses one New Mexico Judicial District judges page into `DirectoryRow` records. */
export function parseNmDistrictJudgesHtml(
  html: string,
  spec: NmDistrictSpec,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const lines = htmlToMainLines(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const officeTitle = `Judge of the ${spec.ordinalWord} Judicial District Court`;
  const bodyName = `New Mexico ${spec.ordinalWord} Judicial District Court`;
  const unit: DirectoryRow['unit'] =
    spec.countyUnit !== null
      ? { state: 'NM', name: spec.countyUnit, kind: 'county', county: null }
      : { state: 'NM', name: 'New Mexico', kind: null, county: null };

  const emitJudge = (
    rawCandidate: string,
    seat: string | null,
    roleOverride?: string | null,
  ): void => {
    const cleanedCandidate = cleanStr(rawCandidate).replace(/\s*\|\s*Under Construction.*$/iu, '');
    if (cleanedCandidate === '' || isBlockedJudgeText(cleanedCandidate)) return;
    if (/\bMagistrate\b/iu.test(cleanedCandidate)) return;
    const { name, role } = extractNameAndRole(cleanedCandidate);
    if (name === '' || NON_NAME_LINE_RE.test(name) || isBlockedJudgeText(name)) return;
    if (/\d{4}/u.test(name)) return;

    const holder = parseJudgeName(name);
    if (holder === null) {
      unread.push(`${spec.ordinalWord} | ${name}`);
      return;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const finalRole = roleOverride ?? role;
    rows.push(
      directoryRow({
        directory: NM_DISTRICT_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        seat,
        holder,
        role: finalRole,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}${finalRole ? `, ${finalRole}` : ''}`,
        readOn: source.readOn,
      }),
    );
  };

  let inMagistrateSection = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    if (/^Magistrate\s+(?:Court\s+)?Judges?$/iu.test(line) || /^Magistrate\s+Court$/iu.test(line)) {
      inMagistrateSection = true;
      continue;
    }
    if (/^District\s+(?:Court\s+)?Judges?$/iu.test(line) || /^District\s+Court$/iu.test(line)) {
      inMagistrateSection = false;
      continue;
    }
    if (inMagistrateSection) continue;

    // Pattern 1: "Division I – Stephen P. Ochoa" (District 12 accordion titles)
    const divDash = /^Division\s+([IVXLCDM]+|\d+[A-Z]?)\s*[-–—:]\s*(.+)$/iu.exec(line);
    if (divDash?.[1] && divDash[2]) {
      emitJudge(divDash[2], `Division ${divDash[1].toUpperCase()}`);
      continue;
    }

    // Pattern 2: "Honorable Timothy Rose, Chief Judge" or "Chief Judge Cindy M. Mercer"
    if (
      /^(?:(?:The\s+)?Hon(?:orable)?\.?\s+|(?:Chief|Presiding)\s+(?:District\s+Court\s+)?Judge\s+|Judge\s+)/iu.test(
        line,
      ) &&
      line.length <= 80 &&
      !/\b(?:Magistrate|Directory|Program|Report|Assignment|Compensation|Court)\b/iu.test(line)
    ) {
      const nextLine = lines[i + 1] ?? '';
      const nextDiv = /^Division\s*:?\s*([IVXLCDM]+|\d+[A-Z]?)\b/iu.exec(nextLine);
      const nextNext = lines[i + 2] ?? '';
      const splitDiv =
        /^Division\s*:?$/iu.test(nextLine) && /^([IVXLCDM]+|\d+[A-Z]?)$/u.test(nextNext)
          ? nextNext
          : null;
      const seatVal = nextDiv?.[1] ?? splitDiv;
      emitJudge(line, seatVal ? `Division ${seatVal.toUpperCase()}` : null);
      continue;
    }

    // Pattern 3: "<Full Name>" immediately followed by "Division:" or "Division: <N>" or "Division: Division <N>" or "Chief District Court Judge"
    const nextLine = lines[i + 1] ?? '';
    const nextNext = lines[i + 2] ?? '';

    if (/^Division\s*:?\s*(?:Division\s+)?([IVXLCDM]+|\d+[A-Z]?)?(?:\s+Judge)?$/iu.test(nextLine)) {
      const m = /^Division\s*:?\s*(?:Division\s+)?([IVXLCDM]+|\d+[A-Z]?)(?:\s+Judge)?$/iu.exec(
        nextLine,
      );
      const nextNextDiv = /^(?:Division\s+)?([IVXLCDM]+|\d+[A-Z]?)(?:\s+Judge)?$/iu.exec(nextNext);
      const seatVal = m?.[1] ?? nextNextDiv?.[1] ?? null;
      emitJudge(line, seatVal ? `Division ${seatVal.toUpperCase()}` : null);
      continue;
    }

    if (
      /^(?:Chief\s+)?District\s+Court\s+Judge$/iu.test(nextLine) ||
      /^Chief\s+Judge$/iu.test(nextLine)
    ) {
      const roleOverride = /^Chief\b/iu.test(nextLine) ? 'Chief Judge' : null;
      const divAfterRole =
        /^Division\s*:?\s*(?:Division\s+)?([IVXLCDM]+|\d+[A-Z]?)(?:\s+Judge)?$/iu.exec(nextNext);
      emitJudge(
        line,
        divAfterRole?.[1] ? `Division ${divAfterRole[1].toUpperCase()}` : null,
        roleOverride,
      );
    }
  }

  return { rows, unread };
}

/** Fetches and parses all New Mexico Judicial District judges pages. */
export async function readNmDistrictJudges(
  ctx: RunContext,
  opts?: { readonly specs?: readonly NmDistrictSpec[] },
): Promise<DirectoryRead> {
  const specs = opts?.specs ?? NM_DISTRICT_SPECS;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const globalSeen = new Set<string>();
  let documents = 0;

  for (const spec of specs) {
    for (const pageUrl of spec.urls) {
      const body = await fetchBody(ctx, pageUrl, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'NM',
      });
      if (body.kind !== 'ok') {
        if (body.kind === 'refused') refused.push(pageUrl);
        else failed.push(pageUrl);
        continue;
      }
      documents += 1;
      const parsed = parseNmDistrictJudgesHtml(new TextDecoder().decode(body.bytes), spec, {
        sourceUrl: body.finalUrl,
        readOn: ctx.today,
      });
      if (parsed === null) continue;
      for (const row of parsed.rows) {
        const key = `${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
        if (globalSeen.has(key)) continue;
        globalSeen.add(key);
        allRows.push(row);
      }
      allUnread.push(...parsed.unread);
    }
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: NM_DISTRICT_JUDGES.key, url: NM_DISTRICTS_INDEX_URL };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: NM_DISTRICT_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
