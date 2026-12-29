// Sitting municipal and parish council members across East Baton Rouge Parish from Open Data BR
// (`data.brla.gov`), covering four Public Domain Socrata datasets:
// - Baton Rouge Metropolitan Council (`xqij-9yqb`, Districts 1-12)
// - City of Central City Council (`thdj-c56d`, Districts 1-5 plus 2 At-Large seats)
// - City of Zachary City Council (`f3up-4e7c`, Districts 1-5)
// - City of Baker City Council (`cyn7-vpxf`, Districts 1-5)
//
// Requests only district number and sitting council member name columns via SoQL `$select` so
// polygon geometries are never fetched. Zero contact data exists and every row passes `cleanRows`.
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

export const SOURCE_IDS = ['la-ebr-councils'] as const;

export type EbrCouncilDatasetSpec = {
  readonly id: string;
  readonly unitName: string;
  readonly bodyName: string;
  readonly officeTitle: string;
  readonly select: string;
  readonly memberCol: 'council_person' | 'council_member';
  readonly hasAtLarge: boolean;
};

export const LA_EBR_COUNCIL_DATASETS: readonly [
  EbrCouncilDatasetSpec,
  EbrCouncilDatasetSpec,
  EbrCouncilDatasetSpec,
  EbrCouncilDatasetSpec,
] = [
  {
    id: 'xqij-9yqb',
    unitName: 'Baton Rouge',
    bodyName: 'Metropolitan Council',
    officeTitle: 'Metro Council Member',
    select: 'district_num,council_person',
    memberCol: 'council_person',
    hasAtLarge: false,
  },
  {
    id: 'thdj-c56d',
    unitName: 'Central',
    bodyName: 'City Council',
    officeTitle: 'Council Member',
    select: 'district_num,council_person,council_at_large_1,council_at_large_2',
    memberCol: 'council_person',
    hasAtLarge: true,
  },
  {
    id: 'f3up-4e7c',
    unitName: 'Zachary',
    bodyName: 'City Council',
    officeTitle: 'Council Member',
    select: 'district_num,council_member',
    memberCol: 'council_member',
    hasAtLarge: false,
  },
  {
    id: 'cyn7-vpxf',
    unitName: 'Baker',
    bodyName: 'City Council',
    officeTitle: 'Council Member',
    select: 'district_num,council_member',
    memberCol: 'council_member',
    hasAtLarge: false,
  },
];

export function ebrCouncilUrl(spec: EbrCouncilDatasetSpec): string {
  return `https://data.brla.gov/resource/${spec.id}.json?$select=${spec.select}&$order=district_num&$limit=50`;
}

export const LA_EBR_COUNCILS: DirectorySource = {
  key: 'la-ebr-councils',
  state: 'LA',
  name: 'East Baton Rouge Parish Municipal and Metropolitan Councils Directory',
  publisher: 'City of Baton Rouge / Parish of East Baton Rouge',
  url: ebrCouncilUrl(LA_EBR_COUNCIL_DATASETS[0]),
  hosts: ['data.brla.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.brla.gov/174/Website-Disclaimer',
    sentence: 'The datasets specify licenseId PUBLIC_DOMAIN.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Public Domain Open Data BR datasets listing sitting council members for Baton Rouge (Districts 1-12), Central (Districts 1-5 and 2 At-Large), Zachary (Districts 1-5), and Baker (Districts 1-5); zero contact data.',
};

const MAX_BYTES = 500_000;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;

const RawCouncilRowSchema = z.object({
  district_num: z.union([z.string(), z.number()]).optional(),
  council_person: z.string().optional(),
  council_member: z.string().optional(),
  council_at_large_1: z.string().optional(),
  council_at_large_2: z.string().optional(),
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses one Open Data BR council dataset JSON into `DirectoryRow` records. */
export function parseEbrCouncilDataset(
  spec: EbrCouncilDatasetSpec,
  jsonText: string,
  readOn: string,
  termEnd: string | null = null,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!/^20\d\d-\d\d-\d\d$/u.test(readOn)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const sourceUrl = `https://data.brla.gov/d/${spec.id}`;
  const seenDistricts = new Set<string>();
  const seenAtLarge = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed) {
    const check = RawCouncilRowSchema.safeParse(item);
    if (!check.success) return null;

    const distStr = words(String(check.data.district_num ?? ''));
    const rawName = words(check.data[spec.memberCol] ?? '');
    if (distStr === '' || !/^\d+$/u.test(distStr)) continue;

    const seat = `District ${distStr}`;
    if (seenDistricts.has(seat)) return null;
    seenDistricts.add(seat);

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${spec.unitName} ${seat} | ${rawName}`);
    } else {
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${spec.unitName} ${seat} | ${rawName}`);
      } else {
        rows.push(
          directoryRow({
            directory: LA_EBR_COUNCILS.key,
            unit: {
              state: 'LA',
              name: spec.unitName,
              kind: 'city',
              county: 'East Baton Rouge',
            },
            officeTitle: spec.officeTitle,
            bodyName: spec.bodyName,
            seat,
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `${spec.unitName} ${spec.bodyName} ${seat}: ${holder.full}`,
            readOn,
          }),
        );
      }
    }

    if (spec.hasAtLarge) {
      for (const rawAl of [check.data.council_at_large_1, check.data.council_at_large_2]) {
        const cleaned = words(rawAl ?? '');
        if (cleaned === '' || BLOCKED_NAME.test(cleaned)) continue;
        const key = cleaned.toLowerCase();
        if (seenAtLarge.has(key)) continue;
        seenAtLarge.add(key);

        const holder = holderName(cleaned);
        if (holder === null || hasUnsafeComma(cleaned, holder)) {
          unread.push(`${spec.unitName} At-Large | ${cleaned}`);
          continue;
        }
        rows.push(
          directoryRow({
            directory: LA_EBR_COUNCILS.key,
            unit: {
              state: 'LA',
              name: spec.unitName,
              kind: 'city',
              county: 'East Baton Rouge',
            },
            officeTitle: spec.officeTitle,
            bodyName: spec.bodyName,
            seat: 'At-Large',
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `${spec.unitName} ${spec.bodyName} At-Large: ${holder.full}`,
            readOn,
          }),
        );
      }
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

export async function readLaEbrCouncils(
  ctx: RunContext,
  opts?: { readonly termEndsByUnit?: ReadonlyMap<string, string> },
): Promise<DirectoryRead> {
  const directory = LA_EBR_COUNCILS.key;
  const results = await Promise.all(
    LA_EBR_COUNCIL_DATASETS.map(async (spec) => {
      const url = ebrCouncilUrl(spec);
      const res = await fetchBody(ctx, url, { class: 'api', state: 'LA', maxBytes: MAX_BYTES });
      return { spec, url, res };
    }),
  );

  const termEndsByUnit =
    opts?.termEndsByUnit ??
    (await fetchLaRegisterUnitTermEnds(
      ctx,
      ['245_0', '308_0', '310_0'],
      (row) =>
        row.unit.county === 'East Baton Rouge' || row.unit.name.toLowerCase() === 'baton rouge',
    ));

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  let pages = 0;

  for (const { spec, url, res } of results) {
    if (res.kind !== 'ok') return readFailure(directory, res);
    pages += 1;
    let text: string;
    try {
      text = decoder.decode(res.bytes);
    } catch {
      return { kind: 'format', directory, url };
    }
    const termEnd = termEndsByUnit.get(spec.unitName.toLowerCase()) ?? null;
    const parsed = parseEbrCouncilDataset(spec, text, ctx.today, termEnd);
    if (parsed === null || parsed.rows.length === 0) {
      return { kind: 'format', directory, url };
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  const active = allRows.filter((row) => !isTermEndBeyondReaderFloor(row.termEnd, ctx.today));
  const { rows, droppedContact } = cleanRows(active);

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages, droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
