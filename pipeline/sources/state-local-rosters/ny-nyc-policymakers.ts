// New York City elected citywide and borough officials from the Conflicts of Interest Board's
// Policymakers List on NYC Open Data (`data.cityofnewyork.us`, dataset `wf8t-6cqt`).
//
// Reads ONLY the latest semiannual reporting snapshot (`calendar_year`, `month`) within 12 months
// of the run date, and requests ONLY the 13 elected-office agencies (`Mayor's Office`,
// `Public Advocate`, `Comptroller`, the five Borough Presidents, and the five County District
// Attorneys). Appointed staff and deputies are excluded by exact title matching; acting, interim,
// and vacant entries are excluded; zero contact information exists in the selected columns.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const NYC_POLICYMAKERS_DATASET = 'wf8t-6cqt';
export const NYC_POLICYMAKERS_URL = `https://data.cityofnewyork.us/resource/${NYC_POLICYMAKERS_DATASET}.json`;

export const NYC_POLICYMAKERS: DirectorySource = {
  key: 'ny-nyc-policymakers',
  state: 'NY',
  publisher: 'New York City Conflicts of Interest Board',
  name: 'NYC Policymakers List (Citywide and Borough Elected Officials)',
  url: NYC_POLICYMAKERS_URL,
  hosts: ['data.cityofnewyork.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nyc.gov/opendata/get-started/FAQs',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'asOf'],
  notes:
    'Current citywide (Mayor, Public Advocate, Comptroller) and borough (5 Borough Presidents, 5 County District Attorneys) sitting elected officials from the latest semiannual COIB Policymakers List snapshot; Council Members are covered separately by nyc-council.',
};

const MAX_BYTES = 2_000_000;
const MAX_SNAPSHOT_AGE_MONTHS = 12;

const MONTH_NUMBER: Readonly<Record<string, number>> = Object.freeze({
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
});

const NON_SITTING =
  /\b(?:vacan(?:t|cy)|acting|interim|deputy|assistant|chief|counsel|advisor|director|former|elect|pending|open|unfilled)\b/iu;

type ElectedAgencyRule = {
  readonly agencyName: string;
  readonly titlePattern: RegExp;
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
};

const ELECTED_RULES: readonly ElectedAgencyRule[] = [
  {
    agencyName: "Mayor's Office",
    titlePattern: /^Mayor$/iu,
    unit: { name: 'New York city', kind: 'city', state: 'NY', county: null },
    officeTitle: 'Mayor',
  },
  {
    agencyName: 'Public Advocate',
    titlePattern: /^Public Advocate$/iu,
    unit: { name: 'New York city', kind: 'city', state: 'NY', county: null },
    officeTitle: 'Public Advocate',
  },
  {
    agencyName: 'Comptroller',
    titlePattern: /^(?:NYC\s+|City\s+|New York City\s+)?Comptroller$/iu,
    unit: { name: 'New York city', kind: 'city', state: 'NY', county: null },
    officeTitle: 'Comptroller',
  },
  {
    agencyName: 'Borough President - Bronx',
    titlePattern: /^(?:Bronx\s+)?Borough President$/iu,
    unit: { name: 'Bronx County', kind: 'county', state: 'NY', county: 'Bronx' },
    officeTitle: 'Borough President',
  },
  {
    agencyName: 'Borough President - Brooklyn',
    titlePattern: /^(?:Brooklyn\s+|Kings\s+)?Borough President$/iu,
    unit: { name: 'Kings County', kind: 'county', state: 'NY', county: 'Kings' },
    officeTitle: 'Borough President',
  },
  {
    agencyName: 'Borough President - Manhattan',
    titlePattern: /^(?:Manhattan\s+|New York\s+)?Borough President$/iu,
    unit: { name: 'New York County', kind: 'county', state: 'NY', county: 'New York' },
    officeTitle: 'Borough President',
  },
  {
    agencyName: 'Borough President - Queens',
    titlePattern: /^(?:Queens\s+)?Borough President$/iu,
    unit: { name: 'Queens County', kind: 'county', state: 'NY', county: 'Queens' },
    officeTitle: 'Borough President',
  },
  {
    agencyName: 'Borough President - Staten Island',
    titlePattern: /^(?:Staten Island\s+|Richmond\s+)?Borough President$/iu,
    unit: { name: 'Richmond County', kind: 'county', state: 'NY', county: 'Richmond' },
    officeTitle: 'Borough President',
  },
  {
    agencyName: 'District Attorney - Bronx Co',
    titlePattern: /^(?:Bronx(?:\s+County)?\s+)?District Attorney$/iu,
    unit: { name: 'Bronx County', kind: 'county', state: 'NY', county: 'Bronx' },
    officeTitle: 'District Attorney',
  },
  {
    agencyName: 'District Attorney - Kings Co',
    titlePattern: /^(?:Kings(?:\s+County)?\s+|Brooklyn\s+)?District Attorney$/iu,
    unit: { name: 'Kings County', kind: 'county', state: 'NY', county: 'Kings' },
    officeTitle: 'District Attorney',
  },
  {
    agencyName: 'District Attorney - New York Co',
    titlePattern: /^(?:New York(?:\s+County)?\s+|Manhattan\s+)?District Attorney$/iu,
    unit: { name: 'New York County', kind: 'county', state: 'NY', county: 'New York' },
    officeTitle: 'District Attorney',
  },
  {
    agencyName: 'District Attorney - Queens Co',
    titlePattern: /^(?:Queens(?:\s+County)?\s+)?District Attorney$/iu,
    unit: { name: 'Queens County', kind: 'county', state: 'NY', county: 'Queens' },
    officeTitle: 'District Attorney',
  },
  {
    agencyName: 'District Attorney - Richmond Co',
    titlePattern: /^(?:Richmond(?:\s+County)?\s+|Staten Island\s+)?District Attorney$/iu,
    unit: { name: 'Richmond County', kind: 'county', state: 'NY', county: 'Richmond' },
    officeTitle: 'District Attorney',
  },
];

const RULE_BY_AGENCY = new Map(ELECTED_RULES.map((rule) => [rule.agencyName.toLowerCase(), rule]));

const SnapshotPeriodSchema = z.array(
  z.object({
    calendar_year: z.string().regex(/^20\d\d$/u),
    month: z.string().min(1).max(30),
  }),
);

const PolicymakerRowSchema = z.array(
  z.object({
    calendar_year: z.string().regex(/^20\d\d$/u),
    month: z.string().min(1).max(30),
    agency_name: z.string().max(300).optional(),
    title: z.string().max(1000).optional(),
    first_name: z.string().max(160).optional(),
    last_name: z.string().max(160).optional(),
  }),
);

export type NycSnapshotPeriod = {
  readonly year: string;
  readonly month: string;
  readonly asOf: string;
};

/** Exact office title in NY municipal/county templates for rows from this roster. */
export function nycPolicymakersOfficeTitle(unitName: string, officeTitle: string): string | null {
  if (unitName === 'New York city') {
    if (officeTitle === 'Mayor') return 'New York city Mayor';
    if (officeTitle === 'Public Advocate') return 'New York city Public Advocate';
    if (officeTitle === 'Comptroller') return 'New York city Comptroller';
    return null;
  }
  if (/^(?:Bronx|Kings|New York|Queens|Richmond) County$/u.test(unitName)) {
    if (officeTitle === 'Borough President') {
      return `${unitName.slice(0, -' County'.length)} Borough President`;
    }
    if (officeTitle === 'District Attorney') {
      return `${unitName} District Attorney`;
    }
  }
  return null;
}

export function nycPolicymakersPeriodsUrl(): string {
  const query = new URLSearchParams({
    $select: 'calendar_year,month',
    $group: 'calendar_year,month',
    $limit: '100',
  });
  return `${NYC_POLICYMAKERS_URL}?${query.toString()}`;
}

function soqlQuote(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

export function nycPolicymakersSnapshotUrl(period: NycSnapshotPeriod): string {
  const agencies = ELECTED_RULES.map((rule) => soqlQuote(rule.agencyName)).join(',');
  const query = new URLSearchParams({
    $select: 'calendar_year,month,agency_name,title,first_name,last_name',
    $where: `calendar_year=${soqlQuote(period.year)} AND month=${soqlQuote(period.month)} AND agency_name in (${agencies})`,
    $order: 'agency_name,last_name,first_name',
    $limit: '1000',
  });
  return `${NYC_POLICYMAKERS_URL}?${query.toString()}`;
}

export function selectLatestSnapshot(raw: unknown, today: string): NycSnapshotPeriod | null {
  if (!/^20\d\d-\d\d-\d\d$/u.test(today)) return null;
  const parsed = SnapshotPeriodSchema.safeParse(raw);
  if (!parsed.success) return null;
  const todayYear = Number(today.slice(0, 4));
  const todayMonth = Number(today.slice(5, 7));
  const todayIndex = todayYear * 12 + todayMonth;

  const candidates: Array<{ period: NycSnapshotPeriod; monthIndex: number }> = [];
  for (const row of parsed.data) {
    const monthNum = MONTH_NUMBER[words(row.month).toLowerCase()];
    if (monthNum === undefined) continue;
    const yearNum = Number(row.calendar_year);
    const monthIndex = yearNum * 12 + monthNum;
    if (monthIndex > todayIndex) continue;
    if (todayIndex - monthIndex > MAX_SNAPSHOT_AGE_MONTHS) continue;
    const asOf = `${row.calendar_year}-${String(monthNum).padStart(2, '0')}`;
    candidates.push({
      period: { year: row.calendar_year, month: words(row.month), asOf },
      monthIndex,
    });
  }
  candidates.sort((a, b) => b.monthIndex - a.monthIndex);
  return candidates[0]?.period ?? null;
}

export function parseNycPolicymakers(
  raw: unknown,
  period: NycSnapshotPeriod,
  day: string,
  sourceUrl: string = nycPolicymakersSnapshotUrl(period),
): DirectoryRead {
  const directory = NYC_POLICYMAKERS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;
  const parsed = PolicymakerRowSchema.safeParse(raw);
  if (!parsed.success) return invalid;

  const byOffice = new Map<string, DirectoryRow[]>();
  for (const entry of parsed.data) {
    const agency = words(entry.agency_name ?? '');
    const title = words(entry.title ?? '');
    if (!agency || !title) continue;
    const rule = RULE_BY_AGENCY.get(agency.toLowerCase());
    if (!rule) continue;
    if (!rule.titlePattern.test(title) || NON_SITTING.test(title)) continue;

    const first = words(entry.first_name ?? '');
    const last = words(entry.last_name ?? '');
    const full = words(`${first} ${last}`);
    if (!full || NON_SITTING.test(full)) continue;
    const holder = holderName(full);
    if (!holder) continue;

    const officeKey = `${rule.unit.name}|${rule.officeTitle}`;
    const list = byOffice.get(officeKey) ?? [];
    // Deduplicate identical person entries within the same office; different people on one seat
    // are treated as an unresolved conflict and dropped below.
    if (
      list.some((existing) => existing.holder?.full.toLowerCase() === holder.full.toLowerCase())
    ) {
      continue;
    }
    list.push(
      directoryRow({
        directory,
        unit: rule.unit,
        officeTitle: rule.officeTitle,
        holder,
        asOf: period.asOf,
        sourceUrl,
        readOn: day,
        quote: `${period.month} ${period.year} … ${agency} … ${title} … ${holder.full}`,
      }),
    );
    byOffice.set(officeKey, list);
  }

  const candidates: DirectoryRow[] = [];
  let conflicted = 0;
  for (const list of byOffice.values()) {
    if (list.length === 1 && list[0] !== undefined) {
      candidates.push(list[0]);
    } else {
      conflicted += list.length;
    }
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, conflicted),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readNycPolicymakers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NYC_POLICYMAKERS.key;
  const periodsUrl = nycPolicymakersPeriodsUrl();
  const periodsRes = await fetchBody(ctx, periodsUrl, {
    class: 'adapter',
    state: 'NY',
    maxBytes: 256_000,
  });
  if (periodsRes.kind !== 'ok') return readFailure(directory, periodsRes);

  let periodsJson: unknown;
  try {
    periodsJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(periodsRes.bytes));
  } catch {
    return { kind: 'format', directory, url: periodsUrl };
  }
  const period = selectLatestSnapshot(periodsJson, ctx.today);
  if (!period) return { kind: 'format', directory, url: periodsUrl };

  const snapshotUrl = nycPolicymakersSnapshotUrl(period);
  const snapRes = await fetchBody(ctx, snapshotUrl, {
    class: 'adapter',
    state: 'NY',
    maxBytes: MAX_BYTES,
  });
  if (snapRes.kind !== 'ok') return readFailure(directory, snapRes);

  let rowsJson: unknown;
  try {
    rowsJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(snapRes.bytes));
  } catch {
    return { kind: 'format', directory, url: snapshotUrl };
  }
  return parseNycPolicymakers(rowsJson, period, ctx.today, snapshotUrl);
}
