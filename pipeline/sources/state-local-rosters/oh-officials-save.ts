// The lists of all officials of the Ohio county boards of elections, handed over as clean blocks:
// the office as printed, the seats, the name, the party and the term. The stored file holds no
// address, phone or email, and no text of a page beyond these cells. Each run reads the blocks
// again for its own day, so a person leaves on the printed end of the term and one whose term starts
// later comes in. A county's next file replaces the one before it office by office. An office the
// next file does not print, or prints with less than half of its people and no empty seat, keeps
// them, and a file with less than half of the county's people is not used.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import { shouldKeepPreviousDirectoryRows } from '../../stages/local/roster-retention.ts';
import {
  OH_BOE_LOOKUP_COUNTIES,
  isFreshOhioBoePage,
  mergeOhioBoeCountyRows,
  ohioBoeCountyUrl,
  ohioBoeRows,
  ohioOfficeKey,
} from './oh-boe-lookup.ts';
import type { OhioBoeBlock, OhioBoeCounty } from './oh-boe-lookup.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import { validateRosterRead } from './straighten.ts';
import { cleanRows } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const OHIO_OFFICIALS_ITEM = 'oh-official-lists';
export const OHIO_OFFICIALS_FOLDER = 'oh-officials';
const MAX_BYTES = 1_000_000;

const day = z.iso.date();
/** Printed text without markup and without anything that looks like contact data. */
const printed = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !/[<>@]|https?:|www\./iu.test(text) && !looksPersonal(text));

const BlockSchema = z.strictObject({
  title: printed(200),
  total_seats: z.number().int().min(0).max(999).nullable(),
  term_years: z.number().int().min(1).max(12).nullable(),
  office_code: printed(12)
    .regex(/^[A-Z0-9][A-Z0-9 .&'/-]*$/u)
    .nullable(),
  name: printed(120).refine((text) => !/\d/u.test(text)),
  party: z
    .string()
    .regex(/^[A-Z]{1,3}$/u)
    .nullable(),
  term_begin: day.nullable(),
  term_end: day.nullable(),
  next_election: day.nullable(),
  status: z.enum(['', 'vacant', 'appointed']),
});

const FileSchema = z.strictObject({
  version: z.literal(1),
  county_fips: z.string().regex(/^39\d{3}$/u),
  source_url: z.string().max(180),
  captured_at: z.iso.datetime(),
  page_date: day,
  blocks: z.array(BlockSchema).min(1).max(5000),
});

export type OhioOfficialsPage = {
  readonly county: OhioBoeCounty;
  /** When the page was read or saved. */
  readonly capturedAt: Date;
  /** The day the page says it was last updated. */
  readonly pageDate: string;
  readonly blocks: readonly OhioBoeBlock[];
};

const fileName = (county: OhioBoeCounty, capturedAt: string): string =>
  `officials-${county.slug}-${capturedAt.slice(0, 10)}.json`;

/** Whether a block may be stored; a report names the line of one that may not, never its text. */
export function isCleanOhioBlock(block: OhioBoeBlock): boolean {
  return BlockSchema.safeParse(stored(block)).success;
}

function stored(block: OhioBoeBlock): z.input<typeof BlockSchema> {
  return {
    title: block.title,
    total_seats: block.totalSeats,
    term_years: block.termYears,
    office_code: block.officeCode,
    name: block.name,
    party: block.party,
    term_begin: block.termBegin,
    term_end: block.termEnd,
    next_election: block.nextElection,
    status: block.status,
  };
}

function blockOfStored(block: z.output<typeof BlockSchema>): OhioBoeBlock {
  return {
    title: block.title,
    totalSeats: block.total_seats,
    termYears: block.term_years,
    officeCode: block.office_code,
    name: block.name,
    party: block.party,
    termBegin: block.term_begin,
    termEnd: block.term_end,
    nextElection: block.next_election,
    status: block.status,
  };
}

/** The file of one county's page; null when a cell or a date of it cannot be stored. */
export function projectOhioOfficials(
  page: OhioOfficialsPage,
  now: Date,
): { readonly name: string; readonly body: Buffer } | null {
  const capturedAt = page.capturedAt.toISOString();
  const parsed = FileSchema.safeParse({
    version: 1,
    county_fips: page.county.fips,
    source_url: ohioBoeCountyUrl(page.county.slug),
    captured_at: capturedAt,
    page_date: page.pageDate,
    blocks: page.blocks.map(stored),
  });
  if (
    !parsed.success ||
    page.capturedAt > now ||
    !isFreshOhioBoePage(page.pageDate, capturedAt.slice(0, 10))
  ) {
    return null;
  }
  const body = Buffer.from(JSON.stringify(parsed.data));
  return body.length <= MAX_BYTES ? { name: fileName(page.county, capturedAt), body } : null;
}

type StoredFile = z.output<typeof FileSchema>;

function readFileOf(bytes: Uint8Array, county: OhioBoeCounty): StoredFile | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const parsed = FileSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.county_fips !== county.fips ||
    parsed.data.source_url !== ohioBoeCountyUrl(county.slug) ||
    !isFreshOhioBoePage(parsed.data.page_date, parsed.data.captured_at.slice(0, 10))
  ) {
    return null;
  }
  return parsed.data;
}

/** The readable files of a county, the newest first. */
async function filesOf(
  ctx: RunContext,
  index: NonNullable<Awaited<ReturnType<typeof readOwnerSavesIndex>>>,
  county: OhioBoeCounty,
): Promise<StoredFile[]> {
  const saves = index.saves
    .filter(
      (save) =>
        save.item_id === OHIO_OFFICIALS_ITEM &&
        save.folder === OHIO_OFFICIALS_FOLDER &&
        save.name.startsWith(`officials-${county.slug}-`) &&
        save.via === 'folder' &&
        save.content_type === 'application/json' &&
        save.bytes <= MAX_BYTES &&
        save.save_id === saveIdOf(save.sha256) &&
        Date.parse(save.saved_at) <= Date.parse(index.generated_at),
    )
    .sort((a, b) => byteOrder(b.name, a.name) || Date.parse(b.saved_at) - Date.parse(a.saved_at));
  const files: StoredFile[] = [];
  for (const save of saves) {
    const bytes = await ctx.bucket.getBytes(
      bucketKeys.ownerSave(OHIO_OFFICIALS_FOLDER, save.save_id, 'json'),
    );
    if (
      bytes?.length !== save.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== save.sha256
    ) {
      continue;
    }
    const file = readFileOf(bytes, county);
    if (
      file !== null &&
      save.name === fileName(county, file.captured_at) &&
      Date.parse(file.captured_at) <= Date.parse(save.saved_at)
    ) {
      files.push(file);
    }
  }
  return files;
}

export type SavedOhioOfficials = {
  readonly checkedAt: string;
  readonly rows: readonly DirectoryRow[];
};

/**
 * The people in office today by the counties' files, one report for each day on which pages were
 * read, the newest day first, checked at that day's first page. `live` counts the rows of each county page the run read
 * itself; its file is left out unless that read lost more than half of the people.
 */
export async function savedOhioOfficials(
  ctx: RunContext,
  live: ReadonlyMap<string, number>,
): Promise<SavedOhioOfficials[]> {
  const index = await readOwnerSavesIndex(ctx);
  if (index === null || Date.parse(index.generated_at) > ctx.now.getTime()) return [];
  const collected: DirectoryRow[] = [];
  const firstRead = new Map<string, string>();
  for (const county of OH_BOE_LOOKUP_COUNTIES) {
    const sourceUrl = ohioBoeCountyUrl(county.slug);
    const reads = (await filesOf(ctx, index, county)).map((file) => {
      const readOn = file.captured_at.slice(0, 10);
      const { rows, offices } = ohioBoeRows(file.blocks.map(blockOfStored), {
        county: county.county,
        sourceUrl,
        readOn,
        today: ctx.today,
        asOf: file.page_date,
      });
      return { checkedAt: file.captured_at, readOn, rows, offices };
    });
    const used = reads.filter(
      ({ rows }, i) =>
        !reads
          .slice(i + 1)
          .some((older) => shouldKeepPreviousDirectoryRows(older.rows.length, rows.length)),
    );
    const answered = new Set<string>();
    const people: DirectoryRow[] = [];
    for (const [i, { checkedAt, readOn, rows, offices }] of used.entries()) {
      const answers = [...offices].flatMap(([office, count]) =>
        answered.has(office) ||
        used
          .slice(i + 1)
          .some(
            (older) =>
              older.rows.filter(({ row }) => ohioOfficeKey(row) === office).length > count * 2,
          )
          ? []
          : [office],
      );
      const added = mergeOhioBoeCountyRows(rows).filter((row) =>
        answers.includes(ohioOfficeKey(row)),
      );
      for (const office of answers) answered.add(office);
      const first = firstRead.get(readOn);
      if (first === undefined || checkedAt < first) firstRead.set(readOn, checkedAt);
      people.push(...added);
    }
    const read = live.get(sourceUrl) ?? 0;
    if (read === 0 || shouldKeepPreviousDirectoryRows(people.length, read)) {
      collected.push(...people);
    }
  }
  // The same check a live read passes: no contact data, and no office word in place of a name.
  const cleaned = cleanRows(collected).rows;
  const refused = new Set(
    validateRosterRead({ rows: cleaned }).violations.map((violation) => violation.rowIndex),
  );
  const rows = cleaned.filter((_, i) => !refused.has(i));
  return [...firstRead]
    .sort(([a], [b]) => byteOrder(b, a))
    .map(([readOn, checkedAt]) => ({
      checkedAt,
      rows: rows.filter((row) => row.readOn === readOn),
    }))
    .filter((report) => report.rows.length > 0);
}
