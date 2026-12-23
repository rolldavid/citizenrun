// Delaware sitting elected public school board members from the State of Delaware Open Data
// Portal (`data.delaware.gov`, dataset `gg3c-fpf3`, School Board Nominating Districts).
//
// Covers all 16 reorganized Delaware public school districts (45 at-large members across 9
// five-member boards, 28 single-member nominating district members across 4 seven-member boards,
// 14 members across 2 hybrid boards with 4 nominating districts and 3 at-large seats, and 10
// members across Indian River's 5 two-member districts). The SoQL projection requests only the
// district name, nominating district code, and board member name columns; no geometry or contact
// fields are requested or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['de-school-boards'] as const;

export const DE_SCHOOL_BOARDS_URL =
  'https://data.delaware.gov/resource/gg3c-fpf3.json?$select=objectid,name,nom_dist,district_board_member_1,district_board_member_2,at_large_board_member_1,at_large_board_member_2,at_large_board_member_3,at_large_board_member_4,at_large_board_member_5&$limit=500';
export const DE_SCHOOL_DISTRICT_COUNT = 16;

export const DE_SCHOOL_BOARDS: DirectorySource = {
  key: 'de-school-boards',
  state: 'DE',
  name: 'Delaware Open Data Portal — School Board Nominating Districts',
  publisher: 'State of Delaware',
  url: DE_SCHOOL_BOARDS_URL,
  hosts: ['data.delaware.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://delaware.gov/privacy-policy/',
    sentence:
      'Official State of Delaware Open Data Portal public dataset listing sitting school board members across all 16 reorganized school districts with no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Socrata open-data endpoint covering all 16 reorganized Delaware school districts and their sitting elected Board of Education members. Deduplicates repeated at-large members on multi-district hybrid boards and carries zero contact fields.',
};

const MAX_BYTES = 1_000_000;

const RowSchema = z.object({
  objectid: z.string().optional(),
  name: z.string(),
  nom_dist: z.string().optional(),
  district_board_member_1: z.string().optional(),
  district_board_member_2: z.string().optional(),
  at_large_board_member_1: z.string().optional(),
  at_large_board_member_2: z.string().optional(),
  at_large_board_member_3: z.string().optional(),
  at_large_board_member_4: z.string().optional(),
  at_large_board_member_5: z.string().optional(),
});

const PayloadSchema = z.array(RowSchema);
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|board|district)\b/iu;

/** Maps the dataset's short school district label to its canonical Delaware unit name. */
export function canonicalDeSchoolDistrict(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  if (/^Red Clay$/iu.test(cleaned)) return 'Red Clay Consolidated School District';
  if (/\bSchool District$/iu.test(cleaned)) return cleaned;
  return `${cleaned} School District`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Delaware Open Data `gg3c-fpf3` JSON array into `DirectoryRow` entries.
 * Returns null if the JSON is malformed or covers fewer than `expectedDistricts` school districts.
 */
export function parseDeSchoolBoardsJson(
  rawJson: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedDistricts: number | null = DE_SCHOOL_DISTRICT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const validated = PayloadSchema.safeParse(parsedJson);
  if (!validated.success || validated.data.length === 0) return null;

  const districts = new Set<string>();
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const emitMember = (districtName: string, seat: string, rawMember: string) => {
    const cleaned = words(rawMember).replace(HONORIFIC_RE, '').trim();
    if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) {
      unread.push(`${districtName} | ${seat} | ${rawMember}`);
      return;
    }
    const holder = holderName(cleaned);
    if (holder === null || hasUnsafeComma(cleaned, holder)) {
      unread.push(`${districtName} | ${seat} | ${rawMember}`);
      return;
    }
    const dedupeKey = `${districtName.toLowerCase()}|${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: DE_SCHOOL_BOARDS.key,
        unit: { state: 'DE', name: districtName, kind: 'school_district', county: null },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${districtName} | ${seat} | ${rawMember}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const record of validated.data) {
    const districtName = canonicalDeSchoolDistrict(record.name);
    if (districtName === null) {
      unread.push(`invalid_district:${record.name}`);
      continue;
    }
    districts.add(districtName);

    const nomDist = words(record.nom_dist ?? '');
    const distSeat = nomDist !== '' ? `District ${nomDist}` : 'District';
    for (const member of [record.district_board_member_1, record.district_board_member_2]) {
      if (member !== undefined && words(member) !== '') {
        emitMember(districtName, distSeat, member);
      }
    }
    for (const member of [
      record.at_large_board_member_1,
      record.at_large_board_member_2,
      record.at_large_board_member_3,
      record.at_large_board_member_4,
      record.at_large_board_member_5,
    ]) {
      if (member !== undefined && words(member) !== '') {
        emitMember(districtName, 'At-Large', member);
      }
    }
  }

  if (expectedDistricts !== null && districts.size !== expectedDistricts) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the Delaware Open Data Portal school board nominating districts dataset through the fetcher. */
export async function readDeSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DE_SCHOOL_BOARDS.key;
  const file = await fetchBody(ctx, DE_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const json = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseDeSchoolBoardsJson(json, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
