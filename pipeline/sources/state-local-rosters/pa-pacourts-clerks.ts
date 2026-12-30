// Pennsylvania sitting elected county Prothonotaries, Clerks of Courts, and Registers of Wills
// from the Unified Judicial System of Pennsylvania (`https://www.pacourts.us/courts/courts-of-common-pleas/...`).
//
// Under 16 Pa.C.S. § 14102 (and preserved local-law exceptions under § 14102(e), (g), (h)),
// Pennsylvania counties elect these court officers according to statutory county class and local law:
// - Separate Prothonotary + Clerk of Courts (23 counties): 18 2A/3rd/4th-class counties plus
//   Adams, Carbon, Crawford, Greene, and Somerset.
// - Mercer County (5th class): standalone Prothonotary plus combined Clerk of Courts, Register of
//   Wills and Clerk of Orphans' Court.
// - Combined Prothonotary and Clerk of Courts (31 counties): 5 remaining 5th-class counties,
//   24 remaining 6th/7th-class counties, plus Montour and Potter (8th-class local-law splits).
// - Separate Register of Wills and Clerk of Orphans' Court (27 counties): 18 2A/3rd/4th-class
//   counties, 6 5th-class counties (all except Mercer), plus Carbon, McKean, and Somerset.
// - Combined Register of Wills, Recorder of Deeds and Clerk of Orphans' Court (27 counties):
//   25 remaining 6th/7th-class counties plus Montour and Potter.
// - 8th-class five-office combined row office (4 counties): Cameron, Forest, Fulton, Sullivan.
// - Philadelphia (1st class): Philadelphia Register of Wills.
// - Lackawanna County (home-rule charter): elected Clerk of Judicial Records (combining
//   Prothonotary and Clerk of Courts) and elected Register of Wills, verified from the certified
//   November 4, 2025 general election summary.
// Home-rule counties with appointed court-record directors (Allegheny, Delaware, Erie,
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

/** 23 PA counties electing separate Prothonotary and Clerk of Courts. */
const SEPARATE_PROTHONOTARY_CLERK_COUNTIES: ReadonlySet<string> = new Set([
  'Adams County',
  'Beaver County',
  'Berks County',
  'Bucks County',
  'Butler County',
  'Cambria County',
  'Carbon County',
  'Centre County',
  'Chester County',
  'Crawford County',
  'Cumberland County',
  'Dauphin County',
  'Fayette County',
  'Franklin County',
  'Greene County',
  'Lancaster County',
  'Monroe County',
  'Montgomery County',
  'Schuylkill County',
  'Somerset County',
  'Washington County',
  'Westmoreland County',
  'York County',
]);

/** Mercer County elects a standalone Prothonotary and a dual Clerk of Courts / Register of Wills. */
const MERCER_DUAL_CLERK_REGISTER_COUNTY = 'Mercer County';

/** Lackawanna County elects a combined Clerk of Judicial Records under its Home Rule Charter. */
const LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY = 'Lackawanna County';

/** 31 PA counties electing a combined Prothonotary and Clerk of Courts. */
const COMBINED_PROTHONOTARY_CLERK_COUNTIES: ReadonlySet<string> = new Set([
  'Armstrong County',
  'Bedford County',
  'Blair County',
  'Bradford County',
  'Clarion County',
  'Clearfield County',
  'Clinton County',
  'Columbia County',
  'Elk County',
  'Huntingdon County',
  'Indiana County',
  'Jefferson County',
  'Juniata County',
  'Lawrence County',
  'Lebanon County',
  'Lycoming County',
  'McKean County',
  'Mifflin County',
  'Montour County',
  'Northumberland County',
  'Perry County',
  'Pike County',
  'Potter County',
  'Snyder County',
  'Susquehanna County',
  'Tioga County',
  'Union County',
  'Venango County',
  'Warren County',
  'Wayne County',
  'Wyoming County',
]);

/** 28 PA counties electing Register of Wills and Clerk of Orphans' Court apart from Recorder of Deeds. */
const SEPARATE_REGISTER_OF_WILLS_COUNTIES: ReadonlySet<string> = new Set([
  'Adams County',
  'Beaver County',
  'Berks County',
  'Blair County',
  'Bucks County',
  'Butler County',
  'Cambria County',
  'Carbon County',
  'Centre County',
  'Chester County',
  'Cumberland County',
  'Dauphin County',
  'Fayette County',
  'Franklin County',
  'Lackawanna County',
  'Lancaster County',
  'Lawrence County',
  'Lebanon County',
  'Lycoming County',
  'McKean County',
  'Monroe County',
  'Montgomery County',
  'Northumberland County',
  'Schuylkill County',
  'Somerset County',
  'Washington County',
  'Westmoreland County',
  'York County',
]);

/** 27 PA counties electing a combined Register of Wills, Recorder of Deeds and Clerk of Orphans' Court. */
const COMBINED_REGISTER_RECORDER_COUNTIES: ReadonlySet<string> = new Set([
  'Armstrong County',
  'Bedford County',
  'Bradford County',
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
  'Mifflin County',
  'Montour County',
  'Perry County',
  'Pike County',
  'Potter County',
  'Snyder County',
  'Susquehanna County',
  'Tioga County',
  'Union County',
  'Venango County',
  'Warren County',
  'Wayne County',
  'Wyoming County',
]);

/** 4 eighth-class PA counties electing one five-part combined court and records officer. */
const EIGHTH_CLASS_COUNTIES: ReadonlySet<string> = new Set([
  'Cameron County',
  'Forest County',
  'Fulton County',
  'Sullivan County',
]);

const ALLOWED_ROLES: ReadonlySet<string> = new Set([
  'Prothonotary',
  'Clerk of Courts',
  'Prothonotary and Clerk of Courts',
  'Clerk of Judicial Records',
  "Clerk of Courts, Register of Wills and Clerk of Orphans' Court",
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

  for (const county of SEPARATE_PROTHONOTARY_CLERK_COUNTIES) {
    emit(county, 'county', 'Prothonotary', protoMap.get(county));
    emit(county, 'county', 'Clerk of Courts', clerkMap.get(county));
  }

  // Mercer County elects a standalone Prothonotary and one dual Clerk of Courts, Register of
  // Wills and Clerk of Orphans' Court.
  emit(
    MERCER_DUAL_CLERK_REGISTER_COUNTY,
    'county',
    'Prothonotary',
    protoMap.get(MERCER_DUAL_CLERK_REGISTER_COUNTY),
  );
  const mercerClerk = clerkMap.get(MERCER_DUAL_CLERK_REGISTER_COUNTY);
  const mercerReg = regMap.get(MERCER_DUAL_CLERK_REGISTER_COUNTY);
  if (mercerReg && (!mercerClerk || sameOfficerName(mercerClerk, mercerReg))) {
    emit(
      MERCER_DUAL_CLERK_REGISTER_COUNTY,
      'county',
      "Clerk of Courts, Register of Wills and Clerk of Orphans' Court",
      mercerReg,
    );
  } else if (!mercerReg && mercerClerk) {
    emit(
      MERCER_DUAL_CLERK_REGISTER_COUNTY,
      'county',
      "Clerk of Courts, Register of Wills and Clerk of Orphans' Court",
      mercerClerk,
    );
  } else if (mercerClerk && mercerReg) {
    unread.push(
      `${MERCER_DUAL_CLERK_REGISTER_COUNTY} | Clerk of Courts, Register of Wills and Clerk of Orphans' Court | disagree:${mercerClerk.name}/${mercerReg.name}`,
    );
  }

  // Lackawanna County elects a combined Clerk of Judicial Records (Prothonotary + Clerk of Courts).
  const lackawannaProto = protoMap.get(LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY);
  const lackawannaClerk = clerkMap.get(LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY);
  if (lackawannaProto && (!lackawannaClerk || sameOfficerName(lackawannaProto, lackawannaClerk))) {
    emit(
      LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY,
      'county',
      'Clerk of Judicial Records',
      lackawannaProto,
    );
  } else if (!lackawannaProto && lackawannaClerk) {
    emit(
      LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY,
      'county',
      'Clerk of Judicial Records',
      lackawannaClerk,
    );
  } else if (lackawannaProto && lackawannaClerk) {
    unread.push(
      `${LACKAWANNA_CLERK_OF_JUDICIAL_RECORDS_COUNTY} | Clerk of Judicial Records | disagree:${lackawannaProto.name}/${lackawannaClerk.name}`,
    );
  }

  for (const county of COMBINED_PROTHONOTARY_CLERK_COUNTIES) {
    const p = protoMap.get(county);
    const c = clerkMap.get(county);
    if (p && (!c || sameOfficerName(p, c))) {
      emit(county, 'county', 'Prothonotary and Clerk of Courts', p);
    } else if (!p && c) {
      emit(county, 'county', 'Prothonotary and Clerk of Courts', c);
    } else {
      emit(county, 'county', 'Prothonotary', p);
      emit(county, 'county', 'Clerk of Courts', c);
    }
  }

  for (const county of SEPARATE_REGISTER_OF_WILLS_COUNTIES) {
    emit(county, 'county', "Register of Wills and Clerk of Orphans' Court", regMap.get(county));
  }

  for (const county of COMBINED_REGISTER_RECORDER_COUNTIES) {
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
