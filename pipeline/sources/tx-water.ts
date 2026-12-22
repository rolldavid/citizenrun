// The TCEQ public register can confirm the legal class of a water district.
// The directory's "responsible party" is a contact, never a director. Keep
// even that field out of the request, along with every address and phone.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

export const TX_WATER_SOURCE = 'tx-tceq-water-districts';
export const TX_WATER_PAGE =
  'https://data.texas.gov/dataset/Texas-Commission-on-Environmental-Quality-Texas-Wa/hr84-s96f';
const endpoint = 'https://data.texas.gov/resource/hr84-s96f.json';
// "distict_name" is the publisher's field name. Inactive and county-less
// records stay in the response as vetoes on ambiguous or stale matches.
const projection = 'county,district_number,distict_name,district_type,activity_status';
const limit = 50_000;
function query(params: Record<string, string>) {
  return endpoint + '?' + new URLSearchParams(params).toString();
}
export const TX_WATER_COUNT = query({ $select: 'count(*) as rows' });
export const TX_WATER_ROWS = query({
  $select: projection,
  $order: 'district_number',
  $limit: String(limit),
});

const district = z.strictObject({
  county: z.string().trim().min(1).max(60).optional(),
  district_number: z.string().regex(/^\d{2,12}$/u),
  distict_name: z.string().trim().min(1).max(200),
  district_type: z.string().trim().min(1).max(140),
  activity_status: z.enum(['Active', 'Inactive']),
});
const count = z.tuple([z.strictObject({ rows: z.string().regex(/^\d{1,5}$/u) })]);
// A December 2026 snapshot had 3,141 rows and 2,437 active districts. A
// truncated or substantially changed register requires a fresh review.
export const TexasWaterSchema = z
  .array(district)
  .min(2900)
  .max(limit - 1)
  .refine(
    (v) =>
      v.filter((r) => r.activity_status === 'Active').length >= 2200 &&
      v.some((r) => r.activity_status === 'Inactive'),
  );
export type TexasWaterRow = z.infer<typeof district>;

async function read(ctx: RunContext, url: string): Promise<unknown> {
  const bytes: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'TX',
      class: 'adapter',
      transientStream: true,
      maxBytes: 4_000_000,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (!/^application\/json(?:;|$)/iu.test(meta.contentType ?? '')) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        bytes.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind !== 'streamed' ||
    result.status !== 200 ||
    result.aborted ||
    result.finalUrl !== url
  )
    return null;
  return JSON.parse(Buffer.concat(bytes).toString('utf8')) as unknown;
}

export async function loadTexasWater(ctx: RunContext): Promise<TexasWaterRow[] | null> {
  try {
    const check = count.safeParse(await read(ctx, TX_WATER_COUNT));
    if (!check.success) return null;
    const n = Number(check.data[0].rows);
    if (n < 2900 || n >= limit) return null;
    const data = TexasWaterSchema.safeParse(await read(ctx, TX_WATER_ROWS));
    return data.success && data.data.length === n ? data.data : null;
  } catch {
    // Leave the last check time alone on a bad response.
    return null;
  }
}
