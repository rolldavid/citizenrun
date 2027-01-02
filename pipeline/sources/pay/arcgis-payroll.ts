// District of Columbia Public Employee Salary reader via DC GIS ArcGIS REST
// (https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Government_Operations/MapServer/35/query).
// Uses strict server-side projection (`outFields=JOBTITLE,COMPRATE,DESCRSHORT`) filtered to
// elected titles (`JOBTITLE IN ('MAYOR','COUNCILMEMBER','CHAIRMAN','ATTORNEY GENERAL')`) with
// `returnGeometry=false` so employee names and identifiers are never requested. Any response
// containing an unexpected attribute field is refused before any record is built.
import { looksPersonal } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { normalizePosition } from '../../pay/units.ts';
import { ensureDatasetFile, readEditionRecord } from '../dataset.ts';

export const DC_ARCGIS_PAYROLL_DATASET = 'dc-arcgis-public-employee-salary';
export const SOURCE_IDS = [DC_ARCGIS_PAYROLL_DATASET] as const;

export const DC_ARCGIS_SALARY_QUERY_URL =
  'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Government_Operations/MapServer/35/query';

/** The exact server-side outFields allowed on every request and every returned feature. */
export const DC_ARCGIS_ALLOWED_FIELDS = ['JOBTITLE', 'COMPRATE', 'DESCRSHORT'] as const;

/** Exact elected job titles requested in the server-side SQL WHERE clause. */
export const DC_ARCGIS_ELECTED_TITLES = [
  'MAYOR',
  'COUNCILMEMBER',
  'CHAIRMAN',
  'ATTORNEY GENERAL',
] as const;

export const DC_ARCGIS_ANSWER_FILE = 'answer.json';
export const DC_ARCGIS_CURRENT_EDITION = 'current';
export const DC_ARCGIS_MAX_BYTES = 2_000_000;

const JSON_TYPE = /^application\/json\b/i;
const ALLOWED_FIELD_SET: ReadonlySet<string> = new Set(DC_ARCGIS_ALLOWED_FIELDS);
const MAPPED_TITLE_SET: ReadonlySet<string> = new Set(
  DC_ARCGIS_ELECTED_TITLES.map((title) => normalizePosition(title)),
);

/** Raised when a DC ArcGIS payroll response has an invalid shape or an unexpected field. */
export class ArcgisPayrollError extends Error {
  override readonly name = 'ArcgisPayrollError';
  readonly reason: string;

  constructor(reason: string) {
    super(`DC ArcGIS payroll answer was refused: ${reason}`);
    this.reason = reason;
  }
}

/** Builds the strictly zero-PII ArcGIS REST query URL for DC elected official salaries. */
export function dcArcgisPayrollUrl(): string {
  const params = new URLSearchParams({
    where: "JOBTITLE IN ('MAYOR','COUNCILMEMBER','CHAIRMAN','ATTORNEY GENERAL')",
    outFields: DC_ARCGIS_ALLOWED_FIELDS.join(','),
    returnGeometry: 'false',
    f: 'json',
  });
  return `${DC_ARCGIS_SALARY_QUERY_URL}?${params.toString()}`;
}

/** Parses a COMPRATE value (decimal string or number) into positive whole cents, else null. */
export function parseComprateCents(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  const cleaned = text.trim().replace(/^\$/u, '').replace(/,/gu, '');
  if (!/^\d+(?:\.\d+)?$/u.test(cleaned)) {
    return null;
  }
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }
  return cents;
}

function cellText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

/**
 * Parses a stored DC ArcGIS REST `MapServer/35/query` JSON answer into `state:DC` pay register
 * records. Refuses the entire answer if any feature carries any attribute key outside
 * `JOBTITLE`, `COMPRATE`, and `DESCRSHORT` (preventing employee names or IDs from ever entering
 * the pipeline).
 */
export function parseDcArcgisPayrollAnswer(
  json: unknown,
  year: number,
  sourceUrl: string = DC_ARCGIS_SALARY_QUERY_URL,
): RegisterRecord[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new ArcgisPayrollError('not_an_object');
  }
  const payload = json as Record<string, unknown>;
  if ('error' in payload && payload['error'] !== undefined && payload['error'] !== null) {
    throw new ArcgisPayrollError('arcgis_error');
  }
  const features = payload['features'];
  if (!Array.isArray(features)) {
    throw new ArcgisPayrollError('missing_features');
  }

  const records: RegisterRecord[] = [];
  for (const feature of features as unknown[]) {
    if (typeof feature !== 'object' || feature === null || Array.isArray(feature)) {
      throw new ArcgisPayrollError('invalid_feature');
    }
    const attrs = (feature as Record<string, unknown>)['attributes'];
    if (typeof attrs !== 'object' || attrs === null || Array.isArray(attrs)) {
      throw new ArcgisPayrollError('missing_attributes');
    }
    const cells = attrs as Record<string, unknown>;
    for (const key of Object.keys(cells)) {
      if (!ALLOWED_FIELD_SET.has(key)) {
        throw new ArcgisPayrollError('unexpected_field');
      }
    }
    const rawTitle = cellText(cells['JOBTITLE']);
    if (rawTitle === null) continue;
    const position = rawTitle.trim();
    if (position === '' || looksPersonal(position)) continue;
    if (!MAPPED_TITLE_SET.has(normalizePosition(position))) continue;

    const cents = parseComprateCents(cells['COMPRATE']);
    records.push({
      year,
      unit: { state: 'DC' },
      position,
      rate: cents === null ? null : { kind: 'salary', amount_cents: cents, period: 'year' },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: sourceUrl,
    });
  }
  return records;
}

/** Title map matching DC `state:DC` office templates (`dc-mayor`, `council-chair`, Council members, `attorney-general`). */
export const DC_ARCGIS_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'MAYOR', office_type_id: 'mayor', title_contains: null },
  { position: 'CHAIRMAN', office_type_id: 'state-senate', title_contains: 'chairman' },
  { position: 'COUNCILMEMBER', office_type_id: 'state-senate', title_contains: 'member' },
  { position: 'ATTORNEY GENERAL', office_type_id: 'attorney-general', title_contains: null },
]);

/**
 * Fetches the DC ArcGIS REST Public Employee Salary query into
 * `datasets/dc-arcgis-public-employee-salary/current/answer.json` with conditional validators,
 * validating strictly zero-PII fields before accepting the edition.
 */
export async function fetchDcArcgisPayroll(ctx: RunContext): Promise<RegisterEdition | null> {
  const result = await ensureDatasetFile(ctx, {
    dataset: DC_ARCGIS_PAYROLL_DATASET,
    edition: DC_ARCGIS_CURRENT_EDITION,
    url: dcArcgisPayrollUrl(),
    file: DC_ARCGIS_ANSWER_FILE,
    class: 'api',
    maxBytes: DC_ARCGIS_MAX_BYTES,
    expectContentType: JSON_TYPE,
    sourceUrl: DC_ARCGIS_SALARY_QUERY_URL,
  });
  if (!('key' in result)) {
    ctx.log.warn('pay_register.zero_rows', {
      register: DC_ARCGIS_PAYROLL_DATASET,
      state: 'DC',
      reason: 'failed' in result ? result.failed : 'needs_seed',
    });
    return null;
  }
  const record = await readEditionRecord(ctx, DC_ARCGIS_PAYROLL_DATASET, DC_ARCGIS_CURRENT_EDITION);
  if (record === null) return null;
  const bytes = await ctx.bucket.getBytes(result.key);
  if (bytes === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new ArcgisPayrollError('not_json');
  }
  const parsed = parseDcArcgisPayrollAnswer(json, Number(record.downloaded_on.slice(0, 4)));
  if (parsed.length === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: DC_ARCGIS_PAYROLL_DATASET,
      state: 'DC',
      reason: 'zero_elected_rows',
    });
  }
  return {
    edition: record.edition,
    downloaded_on: record.downloaded_on,
    source_url: record.source_url,
  };
}

async function* dcArcgisPayrollRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'DC') return;
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.dataset(DC_ARCGIS_PAYROLL_DATASET, DC_ARCGIS_CURRENT_EDITION, DC_ARCGIS_ANSWER_FILE),
  );
  if (bytes === null) return;
  const record = await readEditionRecord(ctx, DC_ARCGIS_PAYROLL_DATASET, DC_ARCGIS_CURRENT_EDITION);
  if (record === null) return;
  const year = Number(record.downloaded_on.slice(0, 4));
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new ArcgisPayrollError('not_json');
  }
  yield* parseDcArcgisPayrollAnswer(json, year, record.source_url);
}

export const dcArcgisPayrollRegister: PayRegister = {
  id: DC_ARCGIS_PAYROLL_DATASET,
  states: ['DC'],
  titleMap: () => Promise.resolve(DC_ARCGIS_TITLE_MAP),
  fetch: (ctx) => fetchDcArcgisPayroll(ctx),
  rows: (ctx, state) => dcArcgisPayrollRows(ctx, state),
};
