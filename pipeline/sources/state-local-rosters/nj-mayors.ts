// NJ Department of Community Affairs. The directory also covers council-selected
// mayors and inconsistent or missing terms. Only the reviewed four-year borough
// cohort is eligible. CivicPatch/open-data a13ede51a10ab86340e12235b244a8d2e16a7fa0
// corroborated the exact jurisdiction, sole mayor and six council seats, first
// and last name and any dates present there. It supplies no published facts.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
  type FetchFailure,
} from './types.ts';
export const NJ_DCA = 'nj-dca-mayors';
export const NJ_URL = 'https://data.nj.gov/Government-Finance/NJ-Mayors-Directory/gkt3-i954';
export const NJ_AS_OF = '2026-07-21';
const metadata = 'https://data.nj.gov/api/views/gkt3-i954.json';
const exportUrl =
  'https://data.nj.gov/resource/gkt3-i954.json?$select=dlgs_muni_code,muni_name,county,state,mayor_name,term_start,term_end,form';
const reviewed = new Set([
  '209',
  '218',
  '237',
  '258',
  '432',
  '715',
  '1013',
  '1104',
  '1105',
  '1207',
  '1312',
  '1329',
  '1335',
  '1347',
  '1403',
  '1439',
  '1519',
  '1528',
  '1601',
  '1815',
  '1821',
  '1916',
]);
const digest = '5fb0d39483874d9b3a465fab00d519c0051d5d7bf1bbe0dfbb03813e868470ab';
const counties = [
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
];
// Individual mayors expire on their own printed term_end (checked in boroughFact);
// keep the reviewed four-year cohort live through the 2029 term end.
export const njPeriod = (today: string) => today >= '2026-12-20' && today < '2030-01-01';
/** Active cohort window plus the 60-day post-term-end hold window for saved rows. */
export function njHoldPeriod(today: string, holdDays = 60): boolean {
  if (njPeriod(today)) return true;
  if (today < '2026-12-20') return false;
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse('2029-12-31T00:00:00.000Z')) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const fields = z.strictObject({
  dlgs_muni_code: z.string().regex(/^\d{3,4}$/u),
  muni_name: z.string(),
  county: z.string(),
  state: z.string(),
  mayor_name: z.string().optional(),
  term_start: z.string().optional(),
  term_end: z.string(),
  form: z.string().optional(),
});
export function boroughFact(
  parts: readonly string[],
  day: string,
  options?: { readonly holdDays?: number },
) {
  const [code, municipality, county, name, start, end] = parts;
  const inPeriod =
    options?.holdDays !== undefined ? njHoldPeriod(day, options.holdDays) : njPeriod(day);
  if (
    parts.length !== 6 ||
    !code ||
    !municipality ||
    !county ||
    !name ||
    !start ||
    !end ||
    !inPeriod
  )
    return null;
  const index = Math.floor(Number(code) / 100);
  if (
    !reviewed.has(code) ||
    counties[index - 1] !== county ||
    !/^[\p{L}.'’ -]+ Borough$/u.test(municipality) ||
    !/^[\p{L}.'’ -]+$/u.test(name) ||
    /\b(?:vacant|acting|elect|deputy|interim|former|mayor|vacancy|unknown)\b/iu.test(name)
  )
    return null;
  if (
    !/^20\d\d-01-01$/u.test(start) ||
    !/^20\d\d-12-31$/u.test(end) ||
    Number(end.slice(0, 4)) - Number(start.slice(0, 4)) !== 3 ||
    start > NJ_AS_OF
  )
    return null;
  if (end < day) {
    if (options?.holdDays === undefined) return null;
    const elapsed =
      (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${end}T00:00:00.000Z`)) / 86_400_000;
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > options.holdDays) return null;
  }
  const holder = holderName(name);
  if (!holder?.first || !holder.last || holder.full !== name) return null;
  return {
    county,
    geoid: String(34000 + 2 * index - 1),
    unit: municipality.replace(/ Borough$/u, ' borough'),
    holder,
    start,
    end,
    quote: parts.join(' … '),
  };
}
export function reviewedBoroughs(parts: readonly string[][]) {
  return (
    parts.length === reviewed.size &&
    new Set(parts.map((r) => r[0])).size === reviewed.size &&
    createHash('sha256')
      .update(JSON.stringify([...parts].sort((a, b) => Number(a[0]) - Number(b[0]))))
      .digest('hex') === digest
  );
}
export function boroughRows(raw: unknown, day: string): DirectoryRow[] | null {
  const parsed = z.array(fields).length(564).safeParse(raw);
  if (!parsed.success || !njPeriod(day)) return null;
  const unique = new Set<string>(),
    codes = new Set<string>();
  const rows: DirectoryRow[] = [],
    parts: string[][] = [];
  for (const r of parsed.data) {
    const code = r.dlgs_muni_code,
      key = r.county.toLowerCase() + '|' + r.muni_name.toLowerCase();
    if (unique.has(key) || codes.has(code)) return null;
    unique.add(key);
    codes.add(code);
    if (!reviewed.has(code)) continue;
    if (
      r.state !== 'NJ' ||
      (r.form !== undefined && r.form !== 'Borough') ||
      !r.mayor_name ||
      !r.term_start?.endsWith('T00:00:00.000') ||
      !r.term_end.endsWith('T00:00:00.000')
    )
      return null;
    const cells = [
      code,
      r.muni_name,
      r.county,
      r.mayor_name,
      r.term_start.slice(0, 10),
      r.term_end.slice(0, 10),
    ];
    // Validate structurally against the reviewed snapshot date so all 22 reviewed boroughs
    // participate in the snapshot digest; individual expired terms are withheld at seat placement.
    const fact = boroughFact(cells, day < '2026-12-31' ? day : '2026-12-20');
    if (!fact) return null;
    const row = directoryRow({
      directory: NJ_DCA,
      unit: { kind: 'city', name: fact.unit, county: fact.county, state: 'NJ' },
      officeTitle: 'Mayor',
      holder: fact.holder,
      termStart: fact.start,
      termEnd: fact.end,
      quote: fact.quote,
      sourceUrl: NJ_URL,
      readOn: day,
      asOf: NJ_AS_OF,
    });
    if (rowCarriesContact(row)) return null;
    rows.push(row);
    parts.push(cells);
  }
  return reviewedBoroughs(parts) ? rows : null;
}

async function stream(ctx: RunContext, url: string): Promise<string | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.finalUrl !== url || r.aborted) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks).toString('utf8');
}
export async function readNjMayors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NJ_DCA,
    url = NJ_URL;
  if (!njPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const format = { kind: 'format', directory, url } as const;
  const meta = await stream(ctx, metadata);
  if (typeof meta !== 'string') return readFailure(directory, meta);
  try {
    const stamp = z
      .object({
        id: z.literal('gkt3-i954'),
        attribution: z.literal('NJ Department of Community Affairs'),
        rowsUpdatedAt: z.number().int(),
      })
      .parse(JSON.parse(meta));
    if (new Date(stamp.rowsUpdatedAt * 1000).toISOString() !== '2026-07-21T16:06:25.000Z')
      return format;
  } catch {
    return format;
  }
  const data = await stream(ctx, exportUrl);
  if (typeof data !== 'string') return readFailure(directory, data);
  try {
    const rows = boroughRows(JSON.parse(data), ctx.today);
    if (!rows) return format;
    return {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  } catch {
    return format;
  }
}
