// Only the reviewed public "2026 Precinct Committee Officers" report from
// the county's Districts & Officials page. Never store the PDF. The private
// hand-save projection contains only public office facts on verified seats.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import { holderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['wa-spokane-pco-report'] as const;
export const spokane = {
  key: SOURCE_IDS[0],
  folder: 'wa-spokane',
  url: 'https://www.spokanecounty.gov/DocumentCenter/View/73963/2026-Precinct-Committee-Officers-PDF',
  listing: 'https://www.spokanecounty.gov/309/Districts-Officials',
  title: 'Spokane County 2026 Precinct Committee Officers',
  term: 'The term of office of precinct committee officer is two years, commencing the first day of December following the primary (RCW 29A.80.051)',
  original: 'be5d618cec6fb030f5b09903a0f27651a1eb59b228f0519359df94e080fe3415',
  projection: 'cde44ef1808045b0d181c56276148e5bfdcbe5c014645a6c7d1b58e860b7a353',
} as const;
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const filename = (stamp: string) => 'spokane-pco-' + stamp.slice(0, 10) + '.json';
export const spokaneLimit = 64000;
// Intersection of the report with the 2020 Spokane VTD names, independently
// checked against district keys again in S09. Never renumber a changed seat.
const eligible = new Set(
  '3100 3101 3102 3103 3108 3109 3200 3201 3202 3203 3204 3205 3206 3207 3210 3211 3212 3213 3214 3216 3218 3220 3221 3222 3223 3300 3301 3305 3309 3311 3317 3318 3320 3322 3323 3329 3330 4001 4004 4009 4010 4011 4012 4013 4014 4016 4017 4020 4021 4022 4024 4025 4026 4027 4029 4030 4031 4033 4034 4035 4036 4200 4300 4301 4303 4305 4307 4401 4402 4403 4406 4408 4409 4410 4411 4412 4413 4414 4415 4419 4420 4421 4423 4424 4425 4426 4427 4428 4429 4430 4433 4436 4438 4439 4440 4441 4443 4444 4445 4447 4448 4451 4453 4454 4455 4460 4461 6001 6004 6006 6008 6012 6013 6014 6015 6016 6017 6021 6025 6026 6029 6031 6032 6034 6035 6037 6038 6100 6102 6109 6302 6303 6306 6309 6310 6315 6402 6600 6601 7000 7003 9000 9001 9002 9004 9005 9006 9007 9008'.split(
    ' ',
  ),
);
export const SpokaneLineSchema = z.tuple([
  z.string().regex(/^\d{4}$/),
  z.enum(['Precinct Committee Officer - Democratic', 'Precinct Committee Officer - Republican']),
  z.string().min(1).max(120),
  z.enum(['Elected', 'Only Filer']),
]);
export type SpokaneLine = z.infer<typeof SpokaneLineSchema>;
const projected = z.strictObject({
  version: z.literal(1),
  source_url: z.literal(spokane.url),
  source_sha256: z.literal(spokane.original),
  captured_at: z.iso.datetime(),
  rows: z.array(SpokaneLineSchema).length(191),
});
export type SpokaneReport = z.infer<typeof projected>;
export function currentSpokane(capturedAt: string, today: string, now: Date) {
  const stamp = Date.parse(capturedAt);
  return (
    capturedAt.slice(0, 10) >= '2026-12-01' &&
    capturedAt.slice(0, 10) <= today &&
    today < '2028-12-01' &&
    stamp <= now.getTime() &&
    now.getTime() - stamp <= 7 * 86400000
  );
}

export function spokanePage(items: readonly PdfItem[]) {
  // This report is rotated. Each x is a row, y identifies the field.
  const column = (x: number, y: number) => items.filter((a) => a.x === x && a.y === y);
  const field = (x: number, y: number) => {
    const hits = column(x, y);
    return hits.length === 1 ? hits[0]?.str : null;
  };
  if (
    field(30, 18) !== spokane.title ||
    field(42, 18) !== spokane.term ||
    field(63, 20) !== 'Precinct' ||
    field(63, 65) !== 'Contest' ||
    field(63, 229) !== 'Ballot Name' ||
    field(63, 698) !== 'Election Status'
  )
    return null;
  const out: SpokaneLine[] = [];
  for (const a of items) {
    if (a.y !== 20 || a.x <= 63) continue;
    const parsed = SpokaneLineSchema.safeParse([
      field(a.x, 20),
      field(a.x, 65),
      field(a.x, 229),
      field(a.x, 698),
    ]);
    if (!parsed.success) return null;
    const holder = holderName(parsed.data[2]);
    if (
      !holder ||
      holder.full !== parsed.data[2] ||
      !nameKey(holder.first, holder.last) ||
      /\b(?:unknown|vacant|withdrawn|vacancy|removed|resigned|pending)\b/iu.test(holder.full)
    )
      return null;
    out.push(parsed.data);
  }
  return out;
}

function verified(report: SpokaneReport, today: string, now: Date) {
  return (
    currentSpokane(report.captured_at, today, now) &&
    sha(JSON.stringify(report.rows)) === spokane.projection
  );
}
export async function projectSpokane(bytes: Buffer, captured: Date, now: Date) {
  if (bytes.length > 150000 || sha(bytes) !== spokane.original) return null;
  const pages = await pdfItems(bytes);
  if (pages.length !== 8) return null;
  const names = new Set<string>(),
    seats = new Set<string>(),
    rows: SpokaneLine[] = [];
  for (const [i, p] of pages.entries()) {
    const lines = spokanePage(p);
    if (!lines || lines.length !== (i === 7 ? 20 : 42)) return null;
    for (const row of lines) {
      const name = holderName(row[2]);
      const k = name && nameKey(name.first, name.last);
      const seat = row[0] + '|' + row[1];
      if (!k || names.has(k) || seats.has(seat)) return null;
      names.add(k);
      seats.add(seat);
      if (eligible.has(row[0])) rows.push(row);
    }
  }
  const stamp = captured.toISOString();
  const data = projected.safeParse({
    version: 1,
    source_url: spokane.url,
    source_sha256: spokane.original,
    captured_at: stamp,
    rows,
  });
  if (!data.success || !verified(data.data, now.toISOString().slice(0, 10), now)) return null;
  const body = Buffer.from(JSON.stringify(data.data));
  return body.length <= spokaneLimit ? { body, name: filename(stamp), rows: rows.length } : null;
}

// Recheck before storing as well as after reading. Exact encoding excludes
// duplicate JSON keys, extra properties, trailing text and altered fields.
export function parseSpokane(bytes: Uint8Array, name: string) {
  if (bytes.length > spokaneLimit) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const parsed = projected.safeParse(raw);
  if (
    !parsed.success ||
    name !== filename(parsed.data.captured_at) ||
    sha(JSON.stringify(parsed.data.rows)) !== spokane.projection ||
    !Buffer.from(bytes).equals(Buffer.from(JSON.stringify(parsed.data)))
  )
    return null;
  return parsed.data;
}

export async function savedSpokane(ctx: RunContext): Promise<SpokaneReport | null> {
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  const saves = index.saves
    .filter((s) => s.item_id === spokane.key && s.folder === spokane.folder)
    .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
  const first = saves[0];
  if (
    !first ||
    first.saved_at === saves[1]?.saved_at ||
    first.via !== 'folder' ||
    first.content_type !== 'application/json' ||
    first.bytes > spokaneLimit ||
    first.save_id !== saveIdOf(first.sha256) ||
    Date.parse(first.saved_at) > Date.parse(index.generated_at) ||
    !currentSpokane(first.saved_at, ctx.today, ctx.now)
  )
    return null;
  const key = bucketKeys.ownerSave(spokane.folder, first.save_id, 'json');
  if ((await ctx.bucket.head(key))?.size !== first.bytes) return null;
  const bytes = await ctx.bucket.getBytes(key);
  if (!bytes || bytes.length !== first.bytes || sha(bytes) !== first.sha256) return null;
  const report = parseSpokane(bytes, first.name);
  return report &&
    Date.parse(report.captured_at) <= Date.parse(first.saved_at) &&
    verified(report, ctx.today, ctx.now)
    ? report
    : null;
}
