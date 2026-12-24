// Pennsylvania sitting elected county Prothonotaries, Clerks of Courts, and Registers of Wills
// from the Unified Judicial System of Pennsylvania (`https://www.pacourts.us/courts/courts-of-common-pleas/...`).
//
// Under 16 Pa.C.S. § 14102, Pennsylvania counties elect these court officers according to statutory
// county class:
// - 2A/3rd/4th class (18 counties): separate Prothonotary, Clerk of Courts, and Register of Wills
//   and Clerk of Orphans' Court.
// - 5th class (7 counties): combined Prothonotary and Clerk of Courts, plus Register of Wills and
//   Clerk of Orphans' Court.
// - 6th/7th class (28 counties): combined Prothonotary and Clerk of Courts, plus Register of Wills,
//   Recorder of Deeds and Clerk of Orphans' Court.
// - 8th class (6 counties): single combined Prothonotary, Clerk of Courts, Clerk of Orphans' Court,
//   Register of Wills and Recorder of Deeds.
// - Philadelphia (1st class): Philadelphia Register of Wills.
// Home-rule counties with appointed court-record directors (Allegheny, Delaware, Erie, Lackawanna,
// Lehigh, Luzerne, Northampton) are excluded. Reads only county and officer name (`<strong>`);
// addresses, phones, and faxes are discarded at parse.
import { nameKey } from '@citizenrun/shared';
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-pacourts-clerks'] as const;

export const PA_PROTHONOTARIES_URL =
  'https://www.pacourts.us/courts/courts-of-common-pleas/prothonotaries';
export const PA_CLERKS_OF_COURTS_URL =
  'https://www.pacourts.us/courts/courts-of-common-pleas/clerks-of-courts';
export const PA_REGISTERS_OF_WILLS_URL =
  'https://www.pacourts.us/courts/courts-of-common-pleas/registers-of-wills';

export const PA_PACOURTS_CLERKS_MIN_ROWS = 110;

export const PA_PACOURTS_CLERKS: DirectorySource = {
  key: 'pa-pacourts-clerks',
  state: 'PA',
  name: 'Unified Judicial System of Pennsylvania: Prothonotaries, Clerks of Courts, and Registers of Wills',
  publisher: 'Administrative Office of Pennsylvania Courts',
  url: PA_PROTHONOTARIES_URL,
  hosts: ['www.pacourts.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Unified Judicial System of Pennsylvania county court officer rosters covering Prothonotaries, Clerks of Courts, and Registers of Wills mapped to exact 16 Pa.C.S. § 14102 county-class office titles. Excludes appointed home-rule directors; discards all addresses, phones, and faxes.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const SEPARATE_OFFICE_COUNTIES: ReadonlySet<string> = new Set([
  'Beaver County',
  'Berks County',
  'Bucks County',
  'Butler County',
  'Cambria County',
  'Centre County',
  'Chester County',
  'Cumberland County',
  'Dauphin County',
  'Fayette County',
  'Franklin County',
  'Lancaster County',
  'Monroe County',
  'Montgomery County',
  'Schuylkill County',
  'Washington County',
  'Westmoreland County',
  'York County',
]);

const FIFTH_CLASS_COUNTIES: ReadonlySet<string> = new Set([
  'Adams County',
  'Blair County',
  'Lawrence County',
  'Lebanon County',
  'Lycoming County',
  'Mercer County',
  'Northumberland County',
]);

const SIXTH_SEVENTH_CLASS_COUNTIES: ReadonlySet<string> = new Set([
  'Armstrong County',
  'Bedford County',
  'Bradford County',
  'Carbon County',
  'Clarion County',
  'Clearfield County',
  'Clinton County',
  'Columbia County',
  'Crawford County',
  'Elk County',
  'Greene County',
  'Huntingdon County',
  'Indiana County',
  'Jefferson County',
  'Juniata County',
  'McKean County',
  'Mifflin County',
  'Perry County',
  'Pike County',
  'Snyder County',
  'Somerset County',
  'Susquehanna County',
  'Tioga County',
  'Union County',
  'Venango County',
  'Warren County',
  'Wayne County',
  'Wyoming County',
]);

const EIGHTH_CLASS_COUNTIES: ReadonlySet<string> = new Set([
  'Cameron County',
  'Forest County',
  'Fulton County',
  'Montour County',
  'Potter County',
  'Sullivan County',
]);

const ALLOWED_ROLES: ReadonlySet<string> = new Set([
  'Prothonotary',
  'Clerk of Courts',
  'Prothonotary and Clerk of Courts',
  "Register of Wills and Clerk of Orphans' Court",
  "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
  "Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds",
  'Register of Wills',
]);

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|director|court|clerk|prothonotary|register)\b/iu;
const HONORIFIC_RE = /^(?:Hon\.?|Honorable|The\s+Honorable)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|JD|J\.D\.|CPA|MBA|MPA|Ph\.?D\.?))+$/iu;

/** Maps a PA Unified Judicial System court-clerk row to its canonical template title. */
export function paPacourtsClerkTitle(unitName: string, role: string): string | null {
  if (!ALLOWED_ROLES.has(role)) return null;
  if (unitName === 'Philadelphia city' || unitName === 'Philadelphia') {
    return role === 'Register of Wills' ? 'Philadelphia Register of Wills' : null;
  }
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} ${role}`;
}

export type PaCourtOfficerKind = 'prothonotary' | 'clerk_of_courts' | 'register_of_wills';

export type PaRawOfficer = {
  readonly county: string;
  readonly name: string;
  readonly sourceUrl: string;
};

/** Parses one `pacourts.us` county officer HTML table into `(county, name)` pairs. */
export function parsePaCourtsTableHtml(
  html: string,
  sourceUrl: string,
): { readonly entries: readonly PaRawOfficer[]; readonly unread: readonly string[] } | null {
  const $ = load(html);
  const rows = $('tbody tr').toArray();
  if (rows.length === 0) return null;

  const entries: PaRawOfficer[] = [];
  const unread: string[] = [];

  for (const tr of rows) {
    const $tr = $(tr);
    const rawCounty = words($tr.find('td[headers="county"]').text());
    if (rawCounty === '') continue;

    const strongName = words($tr.find('td[headers="name_address"] strong').first().text());
    const cleanedName = strongName.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '').trim();

    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${rawCounty} | ${strongName}`);
      continue;
    }

    entries.push({ county: rawCounty, name: cleanedName, sourceUrl });
  }

  return entries.length > 0 ? { entries, unread } : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameOfficerName(a: PaRawOfficer, b: PaRawOfficer): boolean {
  if (a.name.toLowerCase() === b.name.toLowerCase()) return true;
  const ha = holderName(a.name);
  const hb = holderName(b.name);
  if (ha === null || hb === null) return false;
  const ka = nameKey(ha.first, ha.last);
  const kb = nameKey(hb.first, hb.last);
  return ka !== null && ka === kb;
}

/**
 * Combines the three PA court officer tables into canonical `DirectoryRow` records matching the
 * Pennsylvania statutory county-class templates.
 */
export function buildPaPacourtsClerkRows(
  pages: {
    readonly prothonotaries: readonly PaRawOfficer[];
    readonly clerksOfCourts: readonly PaRawOfficer[];
    readonly registersOfWills: readonly PaRawOfficer[];
  },
  readOn: string,
  minRows: number | null = PA_PACOURTS_CLERKS_MIN_ROWS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;

  const protoMap = new Map(pages.prothonotaries.map((e) => [e.county, e]));
  const clerkMap = new Map(pages.clerksOfCourts.map((e) => [e.county, e]));
  const regMap = new Map(pages.registersOfWills.map((e) => [e.county, e]));

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const emit = (
    unitName: string,
    unitKind: 'county' | 'city',
    officeTitle: string,
    entry: PaRawOfficer | undefined,
  ): void => {
    if (!entry) return;
    const holder = holderName(entry.name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(entry.name, holder)
    ) {
      unread.push(`${unitName} | ${officeTitle} | ${entry.name}`);
      return;
    }
    const key = `${unitName.toLowerCase()}|${officeTitle.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rawRows.push(
      directoryRow({
        directory: PA_PACOURTS_CLERKS.key,
        unit: { state: 'PA', name: unitName, kind: unitKind, county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: entry.sourceUrl,
        quote: `${unitName} | ${officeTitle} | ${holder.full}`,
        readOn,
      }),
    );
  };

  for (const county of SEPARATE_OFFICE_COUNTIES) {
    emit(county, 'county', 'Prothonotary', protoMap.get(county));
    emit(county, 'county', 'Clerk of Courts', clerkMap.get(county));
    emit(county, 'county', "Register of Wills and Clerk of Orphans' Court", regMap.get(county));
  }

  for (const county of FIFTH_CLASS_COUNTIES) {
    const p = protoMap.get(county);
    const c = clerkMap.get(county);
    // In 5th-class counties where one elected official holds both offices, emit the combined title.
    if (p && c && sameOfficerName(p, c)) {
      emit(county, 'county', 'Prothonotary and Clerk of Courts', p);
    } else {
      emit(county, 'county', 'Prothonotary', p);
      emit(county, 'county', 'Clerk of Courts', c);
    }
    emit(county, 'county', "Register of Wills and Clerk of Orphans' Court", regMap.get(county));
  }

  for (const county of SIXTH_SEVENTH_CLASS_COUNTIES) {
    const p = protoMap.get(county);
    const c = clerkMap.get(county);
    if (p && (!c || sameOfficerName(p, c))) {
      emit(county, 'county', 'Prothonotary and Clerk of Courts', p);
    } else {
      emit(county, 'county', 'Prothonotary', p);
      emit(county, 'county', 'Clerk of Courts', c);
    }
    emit(
      county,
      'county',
      "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
      regMap.get(county),
    );
  }

  for (const county of EIGHTH_CLASS_COUNTIES) {
    const p = protoMap.get(county) ?? clerkMap.get(county) ?? regMap.get(county);
    emit(
      county,
      'county',
      "Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds",
      p,
    );
  }

  const phillyReg = regMap.get('Philadelphia County');
  if (phillyReg) {
    emit('Philadelphia', 'city', 'Register of Wills', phillyReg);
  }

  if (rawRows.length === 0) return null;
  if (minRows !== null && rawRows.length < minRows) return null;

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses all three Pennsylvania Unified Judicial System county court officer pages. */
export async function readPaPacourtsClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PACOURTS_CLERKS.key;
  const protoRes = await fetchBody(ctx, PA_PROTHONOTARIES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (protoRes.kind !== 'ok') return readFailure(directory, protoRes);

  const clerkRes = await fetchBody(ctx, PA_CLERKS_OF_COURTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (clerkRes.kind !== 'ok') return readFailure(directory, clerkRes);

  const regRes = await fetchBody(ctx, PA_REGISTERS_OF_WILLS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (regRes.kind !== 'ok') return readFailure(directory, regRes);

  const protoParsed = parsePaCourtsTableHtml(
    Buffer.from(protoRes.bytes).toString('utf8'),
    protoRes.finalUrl,
  );
  const clerkParsed = parsePaCourtsTableHtml(
    Buffer.from(clerkRes.bytes).toString('utf8'),
    clerkRes.finalUrl,
  );
  const regParsed = parsePaCourtsTableHtml(
    Buffer.from(regRes.bytes).toString('utf8'),
    regRes.finalUrl,
  );
  if (!protoParsed || !clerkParsed || !regParsed) {
    return { kind: 'format', directory, url: protoRes.finalUrl };
  }

  const built = buildPaPacourtsClerkRows(
    {
      prothonotaries: protoParsed.entries,
      clerksOfCourts: clerkParsed.entries,
      registersOfWills: regParsed.entries,
    },
    ctx.today,
  );
  if (built === null || built.rows.length === 0) {
    return { kind: 'format', directory, url: protoRes.finalUrl };
  }

  const unreadLines = [
    ...protoParsed.unread,
    ...clerkParsed.unread,
    ...regParsed.unread,
    ...built.unread,
  ];
  return {
    kind: 'ok',
    directory,
    rows: built.rows,
    counts: countsOf(built.rows, 3, built.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
