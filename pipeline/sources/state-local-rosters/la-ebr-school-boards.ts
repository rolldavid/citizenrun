// Sitting school board members for East Baton Rouge Parish School System, City of Baker School
// System, Central Community School System, and Zachary Community School District from Open Data
// BR (`data.brla.gov`, dataset `xsvu-n9w3`, "School District", published under Public Domain).
//
// Requests only `school_system`, `district_no`, and `school_board_mem` via SoQL `$select` so
// polygon geometries are never fetched, and verifies `licenseId: PUBLIC_DOMAIN` from dataset
// metadata. Zero contact data exists in the dataset and every row passes `cleanRows`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { fetchLaRegisterUnitTermEnds } from './la-officials.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
  isTermEndBeyondReaderFloor,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['la-ebr-school-boards'] as const;

export const LA_EBR_SCHOOL_BOARDS_DATASET = 'xsvu-n9w3';
export const LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE = `https://data.brla.gov/d/${LA_EBR_SCHOOL_BOARDS_DATASET}`;
export const LA_EBR_SCHOOL_BOARDS_URL =
  `https://data.brla.gov/resource/${LA_EBR_SCHOOL_BOARDS_DATASET}.json` +
  '?$select=school_system,district_no,school_board_mem&$order=district_no&$limit=100';

export const LA_EBR_SCHOOL_BOARDS: DirectorySource = {
  key: 'la-ebr-school-boards',
  state: 'LA',
  name: 'East Baton Rouge Parish School Boards Directory',
  publisher: 'City of Baton Rouge / Parish of East Baton Rouge',
  url: LA_EBR_SCHOOL_BOARDS_URL,
  hosts: ['data.brla.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.brla.gov/174/Website-Disclaimer',
    sentence: 'The dataset metadata specifies licenseId PUBLIC_DOMAIN.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Public Domain Socrata dataset listing all sitting school board members across East Baton Rouge Parish, Baker, Central, and Zachary school systems. Requests only school_system, district_no, and school_board_mem with zero contact data.',
};

const MAX_BYTES = 500_000;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const DISTRICT_NUM_RE = /(\d+)$/u;

const SYSTEM_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'EAST BATON ROUGE PARISH': 'East Baton Rouge Parish School System',
  BAKER: 'City of Baker School System',
  CENTRAL: 'Central Community School District',
  ZACHARY: 'Zachary Community School District',
});

const RawRowSchema = z.object({
  school_system: z.string().optional(),
  district_no: z.string().optional(),
  school_board_mem: z.string().optional(),
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes an Open Data BR school system label into its canonical school district unit name. */
export function normalizeEbrSchoolSystem(raw: string): string | null {
  const cleaned = words(raw).toUpperCase();
  if (cleaned === '') return null;
  const mapped = SYSTEM_NAMES[cleaned];
  if (mapped !== undefined) return mapped;
  return cleaned.toLowerCase().replace(/\b[a-z]/gu, (c) => c.toUpperCase());
}

/** Parses Open Data BR `xsvu-n9w3` JSON rows into `DirectoryRow` school board entries. */
export function parseLaEbrSchoolBoards(
  jsonText: string,
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly termEndsByUnit?: ReadonlyMap<string, string>;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!/^20\d\d-\d\d-\d\d$/u.test(source.readOn)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const seenSlots = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed) {
    const check = RawRowSchema.safeParse(item);
    if (!check.success) return null;

    const unitName = normalizeEbrSchoolSystem(check.data.school_system ?? '');
    const rawDistrict = words(check.data.district_no ?? '');
    const rawMember = words(check.data.school_board_mem ?? '');
    if (unitName === null || rawDistrict === '' || rawMember === '') continue;

    const distMatch = DISTRICT_NUM_RE.exec(rawDistrict);
    if (distMatch === null || !distMatch[1]) {
      unread.push(`${unitName} | ${rawDistrict}`);
      continue;
    }
    const seat = `District ${distMatch[1]}`;
    const slotKey = `${unitName.toLowerCase()}|${seat.toLowerCase()}`;
    if (seenSlots.has(slotKey)) return null;
    seenSlots.add(slotKey);

    if (BLOCKED_NAME.test(rawMember)) {
      unread.push(`${unitName} ${seat} | ${rawMember}`);
      continue;
    }

    const holder = holderName(rawMember);
    if (holder === null || hasUnsafeComma(rawMember, holder)) {
      unread.push(`${unitName} ${seat} | ${rawMember}`);
      continue;
    }

    const termEnd =
      source.termEndsByUnit?.get(unitName.toLowerCase()) ??
      (unitName === 'East Baton Rouge Parish School System'
        ? (source.termEndsByUnit?.get('east baton rouge parish school board') ?? null)
        : null);

    rows.push(
      directoryRow({
        directory: LA_EBR_SCHOOL_BOARDS.key,
        unit: {
          state: 'LA',
          name: unitName,
          kind: 'school_district',
          county: 'East Baton Rouge',
        },
        officeTitle: 'School Board Member',
        bodyName: 'School Board',
        seat,
        holder,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${unitName} ${rawDistrict}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.seat ?? ''}`, `${b.unit.name}|${b.seat ?? ''}`),
  );
  return { rows, unread };
}

export async function readLaEbrSchoolBoards(
  ctx: RunContext,
  opts?: { readonly termEndsByUnit?: ReadonlyMap<string, string> },
): Promise<DirectoryRead> {
  const directory = LA_EBR_SCHOOL_BOARDS.key;
  const res = await fetchBody(ctx, LA_EBR_SCHOOL_BOARDS_URL, {
    class: 'api',
    state: 'LA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(res.bytes);
  } catch {
    return { kind: 'format', directory, url: LA_EBR_SCHOOL_BOARDS_URL };
  }

  const termEndsByUnit =
    opts?.termEndsByUnit ??
    (await fetchLaRegisterUnitTermEnds(
      ctx,
      ['255_0'],
      (row) => row.unit.kind === 'school_district' && row.unit.county === 'East Baton Rouge',
    ));

  const parsed = parseLaEbrSchoolBoards(text, {
    sourceUrl: LA_EBR_SCHOOL_BOARDS_SOURCE_PAGE,
    readOn: ctx.today,
    termEndsByUnit,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: LA_EBR_SCHOOL_BOARDS_URL };
  }

  const active = parsed.rows.filter((row) => !isTermEndBeyondReaderFloor(row.termEnd, ctx.today));
  const { rows, droppedContact } = cleanRows(active);

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
