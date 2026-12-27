// Council of the District of Columbia sitting elected Councilmembers from the official
// Councilmembers directory (`dccouncil.gov/councilmembers/`). Under D.C. Code § 1-204.01, the
// Council consists of 13 elected members: a Chairman elected at-large, four At-Large
// Councilmembers (one of whom serves as Chairperson Pro Tempore), and eight Ward Councilmembers
// (Wards 1–8), each serving a four-year term.
//
// Reads only the `.menu-list__item a.button-text-link` text and profile URL; no personal contact
// fields appear on the directory page.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['dc-council-members'] as const;

export const DC_COUNCIL_MEMBERS_URL = 'https://dccouncil.gov/councilmembers/';
export const DC_COUNCIL_MIN = 11;

export const DC_COUNCIL_MEMBERS: DirectorySource = {
  key: 'dc-council-members',
  state: 'DC',
  name: 'Council of the District of Columbia Councilmembers Directory',
  publisher: 'Council of the District of Columbia',
  url: DC_COUNCIL_MEMBERS_URL,
  hosts: ['dccouncil.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dccouncil.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'termYears'],
  notes:
    'Single-page official directory of all 13 sitting Council of the District of Columbia members (Chairman, 4 At-Large, and Wards 1–8). Deduplicates Chairperson Pro Tempore listed under both leadership and At-Large sections; contains zero contact fields.',
};

const DC_UNIT: DirectoryUnit = {
  state: 'DC',
  name: 'District of Columbia',
  kind: 'municipality',
  county: null,
};

const MAX_BYTES = 1_000_000;
const CHAIRMAN_RE = /^Chairman\s+(.+)$/iu;
const AT_LARGE_RE = /^At-Large\s+Councilmember\s+(.+)$/iu;
const WARD_RE = /^Ward\s+([1-8])\s+Councilmember\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Verified interim At-Large appointees under D.C. Code § 1-204.01(d)(2) whose Council directory
 * card does not label their selection method. Active only until the special election certification
 * date window ends.
 */
const VERIFIED_INTERIM_APPOINTEES: readonly {
  readonly seat: string;
  readonly nameKey: string;
  readonly from: string;
  readonly until: string;
}[] = [
  {
    seat: 'At-Large',
    nameKey: 'jamal holtz',
    from: '2026-11-09',
    until: '2027-05-04',
  },
];

/**
 * Verified ward resignations whose outgoing holder may remain listed on the Council directory for
 * several days after leaving office while the seat sits empty pending a special election under
 * D.C. Code § 1-204.01(d)(1).
 */
const VERIFIED_WARD_VACANCIES: readonly {
  readonly seat: string;
  readonly outgoingNameKey: string;
  readonly effectiveOn: string;
  readonly until: string;
}[] = [
  {
    seat: 'Ward 4',
    outgoingNameKey: 'janeese lewis george',
    effectiveOn: '2027-01-02',
    until: '2027-05-04',
  },
];

function isVerifiedInterimAppointee(seat: string, fullName: string, readOn: string): boolean {
  const key = fullName.trim().toLowerCase();
  return VERIFIED_INTERIM_APPOINTEES.some(
    (entry) =>
      entry.seat === seat && entry.nameKey === key && readOn >= entry.from && readOn < entry.until,
  );
}

function isDepartedWardMember(seat: string, fullName: string, readOn: string): boolean {
  const key = fullName.trim().toLowerCase();
  return VERIFIED_WARD_VACANCIES.some(
    (entry) =>
      entry.seat === seat &&
      entry.outgoingNameKey === key &&
      readOn >= entry.effectiveOn &&
      readOn < entry.until,
  );
}

function seatOrder(row: DirectoryRow): number {
  if (row.officeTitle === 'Chairman') return 0;
  if (row.seat === 'At-Large') return 1;
  const m = /^Ward\s+(\d+)$/u.exec(row.seat ?? '');
  return m !== null ? 10 + Number(m[1]) : 99;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Council of the District of Columbia Councilmembers page into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` sitting councilmembers are found.
 */
export function parseDcCouncilMembersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = DC_COUNCIL_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const links = $('.menu-list__item a.button-text-link').toArray();
  if (links.length === 0) return null;

  const byKey = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  for (const el of links) {
    const a = $(el);
    const label = words(a.text());
    if (label === '') continue;

    const sectionHeading = words(a.closest('li, .menu-section').find('h3').first().text());
    const isProTempore = /Chairperson\s+Pro\s+Tempore/iu.test(sectionHeading);
    const profileUrl = officialUrl(a.attr('href'));

    let officeTitle: string;
    let seat: string;
    let role: string | null = null;
    let rawName: string;

    const chairMatch = CHAIRMAN_RE.exec(label);
    const atLargeMatch = AT_LARGE_RE.exec(label);
    const wardMatch = WARD_RE.exec(label);

    if (chairMatch !== null) {
      officeTitle = 'Chairman';
      seat = 'At-Large';
      role = 'Chairman';
      rawName = words(chairMatch[1] ?? '');
    } else if (atLargeMatch !== null) {
      officeTitle = 'Councilmember';
      seat = 'At-Large';
      role = isProTempore ? 'Chairperson Pro Tempore' : null;
      rawName = words(atLargeMatch[1] ?? '');
    } else if (wardMatch !== null) {
      officeTitle = 'Councilmember';
      seat = `Ward ${wardMatch[1] ?? ''}`;
      rawName = words(wardMatch[2] ?? '');
    } else {
      unread.push(`unrecognized:${label}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    if (isDepartedWardMember(seat, holder.full, source.readOn)) {
      unread.push(`vacant:${seat} | ${label}`);
      continue;
    }

    const selection = isVerifiedInterimAppointee(seat, holder.full, source.readOn)
      ? 'appointed'
      : 'elected';

    const dedupeKey = `${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    const existing = byKey.get(dedupeKey);
    if (existing !== undefined) {
      // Preserve Chairperson Pro Tempore role if seen in either leadership or At-Large section.
      if (existing.role === null && role !== null) {
        byKey.set(dedupeKey, { ...existing, role });
      }
      continue;
    }

    byKey.set(
      dedupeKey,
      directoryRow({
        directory: DC_COUNCIL_MEMBERS.key,
        unit: DC_UNIT,
        officeTitle,
        bodyName: 'Council of the District of Columbia',
        seat,
        holder,
        role,
        selection,
        termYears: 4,
        officePage: profileUrl,
        sourceUrl: source.sourceUrl,
        quote: label,
        readOn: source.readOn,
      }),
    );
  }

  const rows = [...byKey.values()];
  if (rows.length < minExpected) return null;
  rows.sort(
    (a, b) =>
      seatOrder(a) - seatOrder(b) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the Council of the District of Columbia Councilmembers page through the fetcher. */
export async function readDcCouncilMembers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DC_COUNCIL_MEMBERS.key;
  const file = await fetchBody(ctx, DC_COUNCIL_MEMBERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseDcCouncilMembersHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
