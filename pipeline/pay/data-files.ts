// The pay files under data/pay/ (PIPE-pay, PIPE-data-registers): statute pay files, register title
// maps and the Socrata payroll list. One strict schema and one loader each.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { RefIdSchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { DataFileError, readYamlFile } from '../lib/yaml.ts';
import { ServiceScheduleSchema } from './service-schedule.ts';
import { PayEntrySchema, cited } from '../templates/schema.ts';
export {
  PAY_LAW_RULES_FILE,
  PayLawFormSchema,
  PayLawOfficeKindSchema,
  PayLawRuleEntrySchema,
  PayLawRulesFileSchema,
  PayLawVerificationSchema,
  isRuleOnlyPayForm,
  isStatutoryLimitOrScheduleForm,
  loadPayLawRules,
  resolvePayLawRule,
  summarizePayCoverage,
} from './law-rules.ts';
export type {
  PayCoverageSummary,
  PayLawForm,
  PayLawOfficeKind,
  PayLawRuleEntry,
  PayLawRulesFile,
  PayLawVerification,
} from './law-rules.ts';

const StateSchema = z.string().regex(/^[A-Z]{2}$/);

/** The first year a pay register is read for (D-1024): every year from it to the newest. */
export const PAY_FIRST_YEAR = 2018;

/** PayEntrySchema's first variant (PIPE-template-schema 5.1): a fixed amount with its proof. */
export const PayEntryFixedSchema = PayEntrySchema.options[0];

/** The most a statute lets a body pay a member, as the statute states it (D-942 O-C). */
export const PayMaxEntrySchema = z.strictObject({
  amount_cents: z.int().min(0),
  period: z.enum(['meeting', 'day', 'month', 'year']),
  annual_cap_cents: z.int().min(0).nullable(),
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
});
export type PayMaxEntry = z.infer<typeof PayMaxEntrySchema>;

/** The statutory minimum floor a body must pay an officer, never actual pay. */
export const PayMinEntrySchema = z.strictObject({
  amount_cents: z.int().min(0),
  period: z.enum(['meeting', 'day', 'month', 'year']),
  annual_floor_cents: z.int().min(0).nullable(),
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
});
export type PayMinEntry = z.infer<typeof PayMinEntrySchema>;

export const StatutePayEntrySchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    office_types: z.array(RefIdSchema).min(1).max(10),
    applies_to: z.strictObject({
      jurisdiction_kind: z
        .enum(['state', 'county', 'city', 'township', 'school_district', 'special_district'])
        .nullable(),
      template_key_pattern: z.string().max(200).startsWith('^').endsWith('$').optional(),
      special_district_functions: z.array(text(120)).nullable(),
      name_pattern: z.string().max(200).nullable(),
      population_min: z.int().min(0).nullable(),
      population_max: z.int().min(0).nullable(),
    }),
    pay: z
      .union([
        PayEntryFixedSchema,
        PayEntryFixedSchema.extend({
          kind: z.literal('stipend'),
          period: z.literal('day'),
          amount_cents: z.int().positive(),
        }),
      ])
      .nullable(),
    service_schedule: ServiceScheduleSchema.optional(),
    // A statutory daily amount requires a separately cited entitlement.
    service_basis: z
      .strictObject({ source_url: SafeUrlSchema, quote: text(2000), citation: text(300) })
      .optional(),
    pay_max: PayMaxEntrySchema.nullable(),
    pay_min: PayMinEntrySchema.nullable().optional(),
    benefits: z
      .strictObject({
        health: cited(z.boolean()).nullable(),
        retirement: cited(z.boolean()).nullable(),
      })
      .nullable(),
    full_time: cited(z.boolean()).nullable(),
    hours_per_week: cited(z.number().positive().max(80)).nullable(),
    note: text(500).nullable(),
  })
  .refine(
    (e) =>
      e.applies_to.jurisdiction_kind !== 'state' || e.applies_to.template_key_pattern !== undefined,
    { message: 'state-level schedules must identify their office templates' },
  )
  .refine(
    (e) =>
      e.pay?.period === 'day'
        ? e.service_basis !== undefined &&
          e.applies_to.template_key_pattern !== undefined &&
          e.service_basis.source_url !== e.pay.source_url
        : e.service_basis === undefined,
    {
      message:
        'a daily service rate requires both the entitlement and the amount for a specific template',
    },
  )
  .refine(
    (e) =>
      !e.service_schedule ||
      (e.pay === null &&
        e.pay_max === null &&
        (e.pay_min ?? null) === null &&
        e.applies_to.jurisdiction_kind !== null &&
        e.applies_to.template_key_pattern !== undefined &&
        e.office_types.length === 1),
    {
      message:
        'scope a variable schedule to a single type and specific template without a flat amount or ceiling',
    },
  )
  .refine((e) => e.pay === null || e.pay_max === null || e.pay.kind !== 'none', {
    message: 'an entry with a pay maximum has no pay of kind none',
  })
  .refine((e) => e.pay === null || (e.pay_min ?? null) === null || e.pay.kind !== 'none', {
    message: 'an entry with a pay minimum has no pay of kind none',
  })
  .refine(
    (e) =>
      e.pay_max === null ||
      e.pay_min === undefined ||
      e.pay_min === null ||
      e.pay_min.period !== e.pay_max.period ||
      e.pay_min.amount_cents <= e.pay_max.amount_cents,
    {
      message: 'pay_min cannot exceed pay_max for the same period',
    },
  );
export type StatutePayEntry = z.infer<typeof StatutePayEntrySchema>;

export const StatutePayFileSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateSchema,
  entries: z.array(StatutePayEntrySchema).max(200),
});
export type StatutePayFile = z.infer<typeof StatutePayFileSchema>;

const PositionMapRowSchema = z.strictObject({
  position: text(200),
  office_type_id: RefIdSchema,
  title_contains: text(120).nullable(),
});

export const TitleMapFileSchema = z.strictObject({
  register: z.string(),
  rows: z.array(PositionMapRowSchema).max(500),
});
export type TitleMapFile = z.infer<typeof TitleMapFileSchema>;

export const SocrataPayrollFileSchema = z.strictObject({
  datasets: z
    .array(
      z.strictObject({
        id: z.string(), // its data/sources.yaml id
        domain: z.string(),
        dataset_id: z.string().regex(/^[a-z0-9]{4}-[a-z0-9]{4}$/),
        jurisdiction_key: z.string().regex(/^(?:census:\d{6}|state:[A-Z]{2})$/),
        title_column: z.string(),
        amount_column: z.string(),
        rate_kind: z.enum(['rate', 'paid']),
        period: z.enum(['year', 'month']),
        year_column: z.string().nullable(),
        /** How `year_column` stores years: plain integer/text year (default) or an ISO calendar date. */
        year_column_kind: z.enum(['year', 'date']).optional(),
        // The years read, each its own request and edition: from PAY_FIRST_YEAR to the
        // newest the dataset holds. A year left out of the list is not read.
        year_values: z.array(z.int().min(PAY_FIRST_YEAR).max(2100)).min(1).max(100).nullable(),
        /** Round extracted salary amounts to the nearest whole dollar before grouping. */
        round_to_dollar: z.boolean().optional(),
        /** Convert an hourly wage column into an annual salary using a 2,080-hour full-time year. */
        annualize_hourly_2080: z.boolean().optional(),
        /** Convert a semi-monthly pay-period rate into an annual salary using 24 pay periods per year. */
        annualize_semimonthly_24: z.boolean().optional(),
        /** Optional equality filter column applied in SoQL $where (never added to $select). */
        filter_column: z.string().optional(),
        /** Value matched against `filter_column` in SoQL $where. */
        filter_value: z.string().optional(),
        positions: z.array(PositionMapRowSchema).min(1).max(100),
      }),
    )
    .max(400),
});
export type SocrataPayrollFile = z.infer<typeof SocrataPayrollFileSchema>;
export type SocrataPayrollDataset = SocrataPayrollFile['datasets'][number];

/** `socrata-pay-<domain without dots>-<dataset id>`, the data/sources.yaml id of a payroll dataset. */
export function socrataPayrollId(domain: string, datasetId: string): string {
  return `socrata-pay-${domain.replaceAll('.', '')}-${datasetId}`;
}

/** The folder of data/pay/ under a data folder. */
export function payDir(dir: string = dataDir()): string {
  return join(dir, 'pay');
}

const OfficeTypeRowsSchema = z.array(z.looseObject({ id: RefIdSchema }));

/** The ids of data/office-types.yaml. */
async function officeTypeIds(dir: string): Promise<ReadonlySet<string>> {
  const rows = await readYamlFile(join(dir, 'office-types.yaml'), OfficeTypeRowsSchema);
  return new Set(rows.map((row) => row.id));
}

function unknownTypes(
  label: string,
  ids: readonly { readonly where: string; readonly id: string }[],
  known: ReadonlySet<string>,
): string[] {
  return ids
    .filter(({ id }) => !known.has(id))
    .map(
      ({ where, id }) =>
        `${label}: ${where}: ${id} is not an office type of data/office-types.yaml`,
    );
}

function throwIf(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}

async function yamlFiles(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).filter((name) => name.endsWith('.yaml')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** One statute pay file, checked against the office types and its file name (`<st>.yaml`). */
export async function readStatutePayFile(
  path: string,
  known: ReadonlySet<string>,
): Promise<StatutePayFile> {
  const file = await readYamlFile(path, StatutePayFileSchema);
  const name = path.slice(path.lastIndexOf('/') + 1);
  const problems: string[] = [];
  if (name !== `${file.state.toLowerCase()}.yaml`) {
    problems.push(`${name}: state ${file.state} does not match the file name`);
  }
  const keys = new Set<string>();
  file.entries.forEach((entry, i) => {
    if (keys.has(entry.key)) {
      problems.push(`${name}: entries[${String(i)}].key is repeated`);
    }
    keys.add(entry.key);
  });
  problems.push(
    ...unknownTypes(
      name,
      file.entries.flatMap((entry, i) =>
        entry.office_types.map((id, j) => ({
          where: `entries[${String(i)}].office_types[${String(j)}]`,
          id,
        })),
      ),
      known,
    ),
  );
  throwIf(problems);
  return file;
}

/**
 * Every statute pay file of `data/pay/statutes/` (or `folder`), by state code. Throws
 * DataFileError for a file that does not parse, names an unknown office type, repeats an entry key,
 * or whose `state` differs from its file name.
 */
export async function loadStatutePayFiles(
  folder: string = join(payDir(), 'statutes'),
  dir: string = dataDir(),
): Promise<Map<string, StatutePayFile>> {
  const known = await officeTypeIds(dir);
  const files = new Map<string, StatutePayFile>();
  for (const name of await yamlFiles(folder)) {
    const file = await readStatutePayFile(join(folder, name), known);
    files.set(file.state, file);
  }
  return files;
}

/**
 * The statute pay file of one state (`<folder>/<st>.yaml`), checked as loadStatutePayFiles checks
 * it; null when the state has none.
 */
export async function loadStatutePayFile(
  state: string,
  folder: string = join(payDir(), 'statutes'),
  dir: string = dataDir(),
): Promise<StatutePayFile | null> {
  const name = `${state.toLowerCase()}.yaml`;
  if (!(await yamlFiles(folder)).includes(name)) {
    return null;
  }
  return readStatutePayFile(join(folder, name), await officeTypeIds(dir));
}

/** The title map of a register (`data/pay/title-maps/<register>.yaml`), or null when it has none. */
export async function loadTitleMap(
  register: string,
  dir: string = dataDir(),
): Promise<TitleMapFile | null> {
  const folder = join(payDir(dir), 'title-maps');
  if (!(await yamlFiles(folder)).includes(`${register}.yaml`)) {
    return null;
  }
  const file = await readYamlFile(join(folder, `${register}.yaml`), TitleMapFileSchema);
  const label = `title-maps/${register}.yaml`;
  const problems: string[] = [];
  if (file.register !== register) {
    problems.push(`${label}: register ${file.register} does not match the file name`);
  }
  problems.push(
    ...unknownTypes(
      label,
      file.rows.map((row, i) => ({ where: `rows[${String(i)}]`, id: row.office_type_id })),
      await officeTypeIds(dir),
    ),
  );
  throwIf(problems);
  return file;
}

/** The registers that have a title map under `data/pay/title-maps/`, sorted. */
export async function titleMapRegisters(dir: string = dataDir()): Promise<string[]> {
  return (await yamlFiles(join(payDir(dir), 'title-maps'))).map((name) => name.slice(0, -5));
}

/**
 * `data/pay/socrata-payroll.yaml`: ids unique and equal to `socrata-pay-<domain without dots>-<dataset
 * id>`, domains lower-case host names, a year column only with its years (ascending, each once) and
 * years only with a year column, office types known. A missing file is an empty list.
 */
export async function loadSocrataPayroll(dir: string = dataDir()): Promise<SocrataPayrollFile> {
  const folder = payDir(dir);
  if (!(await yamlFiles(folder)).includes('socrata-payroll.yaml')) {
    return { datasets: [] };
  }
  const file = await readYamlFile(join(folder, 'socrata-payroll.yaml'), SocrataPayrollFileSchema);
  const label = 'socrata-payroll.yaml';
  const problems: string[] = [];
  const ids = new Set<string>();
  file.datasets.forEach((dataset, i) => {
    const where = `${label}: datasets[${String(i)}]`;
    if (ids.has(dataset.id)) {
      problems.push(`${where}.id is repeated`);
    }
    ids.add(dataset.id);
    if (dataset.id !== socrataPayrollId(dataset.domain, dataset.dataset_id)) {
      problems.push(`${where}.id is not socrata-pay-<domain without dots>-<dataset id>`);
    }
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(dataset.domain)) {
      problems.push(`${where}.domain is not a lower-case host name`);
    }
    if (dataset.year_column !== null && dataset.year_values === null) {
      problems.push(`${where}: a year_column needs the year_values it is filtered to`);
    }
    if (dataset.year_column === null && dataset.year_values !== null) {
      problems.push(`${where}: year_values need the year_column they filter`);
    }
    if (dataset.year_column === null && dataset.year_column_kind !== undefined) {
      problems.push(`${where}: year_column_kind needs a year_column`);
    }
    if ((dataset.filter_column === undefined) !== (dataset.filter_value === undefined)) {
      problems.push(`${where}: filter_column and filter_value must be set together`);
    }
    if (dataset.annualize_hourly_2080 === true && dataset.period !== 'year') {
      problems.push(`${where}: annualize_hourly_2080 requires period: year`);
    }
    const years = dataset.year_values ?? [];
    if (years.some((year, j) => j > 0 && year <= (years[j - 1] ?? year))) {
      problems.push(`${where}.year_values are not in ascending order, each once`);
    }
  });
  problems.push(
    ...unknownTypes(
      label,
      file.datasets.flatMap((dataset, i) =>
        dataset.positions.map((row, j) => ({
          where: `datasets[${String(i)}].positions[${String(j)}]`,
          id: row.office_type_id,
        })),
      ),
      await officeTypeIds(dir),
    ),
  );
  throwIf(problems);
  return file;
}
