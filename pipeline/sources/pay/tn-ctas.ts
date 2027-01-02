// Tennessee County Technical Assistance Service (CTAS) statutory county officer minimum salary
// register (https://county.ctas.tennessee.edu/api/public/salaries/{year}, T.C.A. § 8-24-102).
// Fetches the live CTAS JSON schedule for the active Tennessee fiscal year (July 1 – June 30),
// joins each county's 2020 Census population from s01-base jurisdictions against the 17 population
// classes, and emits recurring annual base minimum salary records across Tennessee's 95 counties.
// Never reads or stores personal names.
import { BJurisdictionSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { tnFiscalYearOn } from '../../pay/tn-county-minimums.ts';
import type { UnitIndex } from '../../pay/units.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';

export const SOURCE_IDS = ['tn-ctas-county-salaries'] as const;
export const TN_CTAS_REGISTER = SOURCE_IDS[0];
export const TN_CTAS_API_BASE = 'https://county.ctas.tennessee.edu/api/public/salaries';

const MAX_JSON_BYTES = 1_000_000;
const STORED_SCHEDULE_KEY = `s03-pay/registers/${TN_CTAS_REGISTER}/latest.json`;

export const TnCtasBracketSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  populationLower: z.number().int().min(0),
  populationUpper: z.number().int().min(0),
  countyMayor: z.number().positive(),
  highway: z.number().positive(),
  sheriff: z.number().positive(),
  feeOfficial: z.number().positive(),
  assessor: z.number().positive(),
});
export type TnCtasBracket = z.infer<typeof TnCtasBracketSchema>;

const TnCtasPayloadSchema = z.object({
  salaries: z.array(TnCtasBracketSchema).min(10).max(50),
});

const StoredScheduleSchema = z.object({
  fiscalYear: z.number().int().min(2020).max(2100),
  sourceUrl: z.url(),
  salaries: z.array(TnCtasBracketSchema).min(10),
});
type StoredSchedule = z.infer<typeof StoredScheduleSchema>;

export function tnCtasApiUrl(fiscalYear: number): string {
  return `${TN_CTAS_API_BASE}/${String(fiscalYear)}`;
}

/** Validates and parses the live CTAS `/api/public/salaries/{year}` JSON response. */
export function parseTnCtasPayload(rawJson: string): readonly TnCtasBracket[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const checked = TnCtasPayloadSchema.safeParse(parsed);
  if (!checked.success) return null;
  return checked.data.salaries;
}

/** Finds the CTAS salary bracket covering a county's decennial population. */
export function matchTnCtasBracket(
  brackets: readonly TnCtasBracket[],
  population: number,
): TnCtasBracket | null {
  if (!Number.isFinite(population) || population < 0) return null;
  const pop = Math.floor(population);
  return brackets.find((b) => pop >= b.populationLower && pop <= b.populationUpper) ?? null;
}

type TnOfficeMapping = {
  readonly position: string;
  readonly field: 'countyMayor' | 'highway' | 'sheriff' | 'feeOfficial' | 'assessor';
  readonly officeTypeId: string;
  readonly titleContains: string | null;
};

const TN_OFFICE_MAPPINGS: readonly TnOfficeMapping[] = Object.freeze([
  {
    position: 'County Mayor',
    field: 'countyMayor',
    officeTypeId: 'county-executive',
    titleContains: null,
  },
  {
    position: 'Sheriff',
    field: 'sheriff',
    officeTypeId: 'sheriff',
    titleContains: null,
  },
  {
    position: 'Assessor of Property',
    field: 'assessor',
    officeTypeId: 'county-assessor',
    titleContains: null,
  },
  {
    position: 'County Clerk',
    field: 'feeOfficial',
    officeTypeId: 'county-clerk',
    titleContains: null,
  },
  {
    position: 'County Trustee',
    field: 'feeOfficial',
    officeTypeId: 'county-treasurer',
    titleContains: null,
  },
  {
    position: 'Highway Superintendent',
    field: 'highway',
    officeTypeId: 'county-row-other',
    titleContains: 'Road Commissioner',
  },
  {
    position: 'Circuit Court Clerk',
    field: 'feeOfficial',
    officeTypeId: 'county-row-other',
    titleContains: 'Circuit Court Clerk',
  },
  {
    position: 'Register of Deeds',
    field: 'feeOfficial',
    officeTypeId: 'county-row-other',
    titleContains: 'Register of Deeds',
  },
]);

const TN_CTAS_TITLE_MAP: readonly TitleMapRow[] = Object.freeze(
  TN_OFFICE_MAPPINGS.map((m) => ({
    position: m.position,
    office_type_id: m.officeTypeId,
    title_contains: m.titleContains,
  })),
);

async function loadTnCountyPopulations(ctx: RunContext): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  const rows = await loadStageRows(ctx, 's01-base', 'TN', 'jurisdictions', BJurisdictionSchema);
  if (rows === null) return out;
  for (const row of rows) {
    if (row.kind === 'county' && row.population !== null && Number.isFinite(row.population)) {
      out.set(row.source_key, row.population);
    }
  }
  return out;
}

/** Converts stored CTAS brackets + TN county populations into `RegisterRecord` entries. */
export function tnCtasScheduleToRecords(
  schedule: {
    readonly fiscalYear: number;
    readonly sourceUrl: string;
    readonly salaries: readonly TnCtasBracket[];
  },
  units: UnitIndex,
  countyPopulations: ReadonlyMap<string, number>,
): RegisterRecord[] {
  const out: RegisterRecord[] = [];
  for (const [pid6, unit] of units.byPid6) {
    if (unit.kind !== 'county') continue;
    const pop = countyPopulations.get(unit.key);
    if (pop === undefined) continue;
    const bracket = matchTnCtasBracket(schedule.salaries, pop);
    if (bracket === null) continue;
    for (const mapping of TN_OFFICE_MAPPINGS) {
      const amountCents = Math.round(bracket[mapping.field] * 100);
      out.push({
        year: schedule.fiscalYear,
        unit: { pid6 },
        position: mapping.position,
        annual_observed: true,
        rate: {
          kind: 'salary',
          amount_cents: amountCents,
          period: 'year',
        },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: schedule.sourceUrl,
      });
    }
  }
  return out;
}

export function createTnCtasRegister(deps?: {
  readonly countyPopulations?: (ctx: RunContext) => Promise<ReadonlyMap<string, number>>;
}): PayRegister {
  return {
    id: TN_CTAS_REGISTER,
    states: ['TN'],
    async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
      const targetFy = tnFiscalYearOn(ctx.today);
      for (const fy of [targetFy, targetFy - 1]) {
        const url = tnCtasApiUrl(fy);
        const res = await ctx.fetcher.fetch({
          url,
          class: 'api',
          state: 'TN',
          maxBytes: MAX_JSON_BYTES,
        });
        if (res.kind !== 'ok' || res.status !== 200) continue;
        const bytes = await ctx.bucket.getBytes(res.cacheKey);
        if (bytes === null) continue;
        const salaries = parseTnCtasPayload(new TextDecoder('utf-8').decode(bytes));
        if (salaries === null) continue;
        const stored: StoredSchedule = {
          fiscalYear: fy,
          sourceUrl: url,
          salaries: [...salaries],
        };
        await ctx.bucket.putBytes(
          STORED_SCHEDULE_KEY,
          Buffer.from(JSON.stringify(stored), 'utf8'),
          'application/json; charset=utf-8',
        );
        return {
          edition: `FY${String(fy)}`,
          downloaded_on: ctx.today,
          source_url: url,
        };
      }
      ctx.log.warn('pay_register.zero_rows', {
        register: TN_CTAS_REGISTER,
        state: 'TN',
        reason: 'ctas_api_unavailable',
      });
      return null;
    },
    async *rows(ctx: RunContext, state: string, units: UnitIndex): AsyncIterable<RegisterRecord> {
      if (state !== 'TN') return;
      const bytes = await ctx.bucket.getBytes(STORED_SCHEDULE_KEY);
      if (bytes === null) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      } catch {
        return;
      }
      const checked = StoredScheduleSchema.safeParse(parsed);
      if (!checked.success) return;
      const populations = await (deps?.countyPopulations ?? loadTnCountyPopulations)(ctx);
      for (const rec of tnCtasScheduleToRecords(checked.data, units, populations)) {
        yield rec;
      }
    },
    titleMap(): Promise<readonly TitleMapRow[]> {
      return Promise.resolve(TN_CTAS_TITLE_MAP);
    },
  };
}

export const tnCtasRegister: PayRegister = createTnCtasRegister();
