// Verified December 8, 2026 New York fire district commissioner election winners (first day
// January 1, 2027 under N.Y. Public Officers Law § 4(1) and N.Y. Town Law §§ 174–175).
// Reads the curated, contact-free YAML seed of official district and host town clerk certificates
// and notices; undated results remain explicitly held out until the election year is proved.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { cleanRows, countsOf, directoryRow, hasUnsafeComma, holderName } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-fire-district-winners-2026'] as const;

export const NY_FIRE_DISTRICT_WINNERS_2026: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'New York Fire District Annual Election Winners (December 8, 2026)',
  publisher: 'New York fire districts and host town clerks',
  url: 'https://www.townofguilderland.gov/326/Fire-Districts-Information',
  hosts: ['www.townofguilderland.gov'],
  form: 'html',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-26' },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'termYears', 'selection'],
  notes:
    'Verified December 8, 2026 New York fire district commissioner election winners from official district and host town clerk notices and certificates; terms begin January 1, 2027 under N.Y. Public Officers Law § 4(1).',
};

const NonEmptyText = (max: number) => z.string().trim().min(1).max(max);

const WinnerEntrySchema = z
  .strictObject({
    census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
    district: NonEmptyText(200),
    county: NonEmptyText(100),
    name: NonEmptyText(200),
    term_start: IsoDateSchema,
    term_end: IsoDateSchema.nullable(),
    term_years: z.int().min(1).max(5).nullable(),
    source_url: SafeUrlSchema,
    quote: NonEmptyText(1000),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || looksPersonal(entry.quote)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'personal contact text is forbidden in winner rows',
      });
    }
    const parsed = holderName(entry.name);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: `unparseable commissioner name: ${entry.name}`,
      });
    }
    if (entry.term_years !== null) {
      const startYear = Number(entry.term_start.slice(0, 4));
      const expectedEnd = `${String(startYear + entry.term_years - 1)}-12-31`;
      if (entry.term_end !== expectedEnd) {
        ctx.addIssue({
          code: 'custom',
          path: ['term_end'],
          message: `term_end ${String(entry.term_end)} must equal ${expectedEnd} for ${String(entry.term_years)}-year term from ${entry.term_start}`,
        });
      }
    } else if (entry.term_end !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['term_end'],
        message: 'term_end must be null when term_years is not printed',
      });
    }
  });

const ContinuingMemberSchema = z
  .strictObject({
    census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
    district: NonEmptyText(200),
    county: NonEmptyText(100),
    name: NonEmptyText(200),
    source_url: SafeUrlSchema,
    quote: NonEmptyText(1000),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || looksPersonal(entry.quote)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'personal contact text is forbidden in continuing member rows',
      });
    }
    const parsed = holderName(entry.name);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: `unparseable commissioner name: ${entry.name}`,
      });
    }
  });

const HeldUndatedSchema = z.strictObject({
  census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
  district: NonEmptyText(200),
  county: NonEmptyText(100),
  reason: NonEmptyText(400),
});

export const NyFireWinnersFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('NY'),
    election_date: IsoDateSchema,
    read_on: IsoDateSchema,
    winners: z.array(WinnerEntrySchema).min(1),
    continuing_members: z.array(ContinuingMemberSchema),
    held_undated: z.array(HeldUndatedSchema),
  })
  .superRefine((file, ctx) => {
    const heldKeys = new Set(file.held_undated.map((h) => h.census_key));
    const seen = new Set<string>();
    file.winners.forEach((w, i) => {
      if (heldKeys.has(w.census_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['winners', i, 'census_key'],
          message: `held undated district ${w.census_key} must not appear in winners`,
        });
      }
      const key = `${w.census_key}|${w.name.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['winners', i, 'name'],
          message: `duplicate winner ${w.name} in ${w.district}`,
        });
      }
      seen.add(key);
    });
    file.continuing_members.forEach((m, i) => {
      if (heldKeys.has(m.census_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['continuing_members', i, 'census_key'],
          message: `held undated district ${m.census_key} must not appear in continuing_members`,
        });
      }
      const key = `${m.census_key}|${m.name.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['continuing_members', i, 'name'],
          message: `duplicate commissioner ${m.name} in ${m.district}`,
        });
      }
      seen.add(key);
    });
  });

export type NyFireWinnersFile = z.infer<typeof NyFireWinnersFileSchema>;

export const NY_FIRE_WINNERS_2026_FILE = 'ny-fire-district-winners-2026.yaml';

export {
  TAGHKANIC_FIRE_DISTRICT_PROVISIONAL,
  parseFireDistrictAnnualNotice,
  parseTownBoardVacancyMinutes,
  resolveInitialFireDistrictStagger,
  type AnnualFireNoticeCheck,
  type AssignedStaggeredCommissioner,
  type InitialFireVoteEntry,
  type ProvisionalFireDistrictRef,
  type TieBreakDrawingAward,
  type TieBreakStaggerResult,
  type TownVacancyMinutesResult,
} from './ny-taghkanic.ts';

/** Loads and validates `data/ny-fire-district-winners-2026.yaml`. */
export async function loadNyFireDistrictWinners2026(
  filePath: string = join(dataDir(), NY_FIRE_WINNERS_2026_FILE),
): Promise<NyFireWinnersFile> {
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, filePath, NyFireWinnersFileSchema);
}

/**
 * Converts verified December 8, 2026 NY fire district winners (plus named continuing commissioners)
 * into clean `DirectoryRow` records scoped to each district's county. Undated held districts are
 * never emitted.
 */
export function rowsFromNyFireDistrictWinners2026(
  file: NyFireWinnersFile,
  readOnOverride?: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const readOn = readOnOverride ?? file.read_on;
  const heldKeys = new Set(file.held_undated.map((h) => h.census_key));
  const rawRows: DirectoryRow[] = [];

  for (const winner of file.winners) {
    if (heldKeys.has(winner.census_key)) continue;
    const holder = holderName(winner.name);
    if (holder === null || hasUnsafeComma(holder.full, holder)) continue;
    rawRows.push(
      directoryRow({
        directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
        unit: {
          state: 'NY',
          name: winner.district,
          kind: 'special_district',
          county: winner.county,
        },
        officeTitle: 'Fire Commissioner',
        bodyName: 'Board of Fire Commissioners',
        holder,
        termStart: winner.term_start,
        termEnd: winner.term_end,
        termYears: winner.term_years,
        selection: 'elected',
        electionMonth: 12,
        electionYears: [2026],
        sourceUrl: winner.source_url,
        quote: winner.quote,
        readOn,
        asOf: file.read_on,
      }),
    );
  }

  for (const member of file.continuing_members) {
    if (heldKeys.has(member.census_key)) continue;
    const holder = holderName(member.name);
    if (holder === null || hasUnsafeComma(holder.full, holder)) continue;
    rawRows.push(
      directoryRow({
        directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
        unit: {
          state: 'NY',
          name: member.district,
          kind: 'special_district',
          county: member.county,
        },
        officeTitle: 'Fire Commissioner',
        bodyName: 'Board of Fire Commissioners',
        holder,
        selection: 'elected',
        sourceUrl: member.source_url,
        quote: member.quote,
        readOn,
        asOf: file.read_on,
      }),
    );
  }

  return cleanRows(rawRows);
}

/** Reads the verified December 8, 2026 New York fire district commissioner winners seed. */
export async function readNyFireDistrictWinners2026(
  _ctx: Pick<RunContext, 'today'>,
  filePath?: string,
): Promise<DirectoryRead> {
  const file = await loadNyFireDistrictWinners2026(filePath);
  const { rows, droppedContact } = rowsFromNyFireDistrictWinners2026(file);
  const districtCount = new Set(file.winners.map((w) => w.census_key)).size;
  return {
    kind: 'ok',
    directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
    rows,
    counts: countsOf(rows, districtCount, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
