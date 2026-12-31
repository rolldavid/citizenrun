import { gunzipSync } from 'node:zlib';
import { ZIP_SHARES_KEY, ZipShareSchema } from '@citizenrun/shared';
import type { ZipShare } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { getObjectBytes, headObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-zip-shares.load (D-1233): takes the stored file of how much of each ZIP code lies in each district
// into T-zip_districts. It writes what differs, so a file it has read before changes nothing, and a
// district that arrived since gets its rows. Without a file there is nothing to do.

const MAX_BYTES = 64 * 1024 * 1024;
const CHUNK = 20_000;

/** The rows of the file, each line checked. */
function parseShares(bytes: Uint8Array): ZipShare[] {
  let text: string;
  try {
    text = gunzipSync(bytes).toString('utf8');
  } catch {
    throw new PermanentJobError('The file of the ZIP shares is not a gzip file.');
  }
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line, index) => {
      try {
        return ZipShareSchema.parse(JSON.parse(line));
      } catch {
        throw new PermanentJobError(`Line ${String(index + 1)} of the ZIP shares does not parse.`);
      }
    });
}

export const zipSharesLoadJob: JobDefinition<'zip-shares.load'> = {
  name: 'zip-shares.load',
  queue: QUEUE_OPTIONS['zip-shares.load'].queue,
  work: QUEUE_OPTIONS['zip-shares.load'].work,
  async handle(_payload, ctx) {
    if ((await headObject(ctx.storage.data, ZIP_SHARES_KEY, ctx.signal)) === null) {
      ctx.log.info('zip_shares.absent', {});
      return;
    }
    const rows = parseShares(
      await getObjectBytes(ctx.storage.data, ZIP_SHARES_KEY, MAX_BYTES, ctx.signal),
    );
    if (rows.length === 0) {
      throw new PermanentJobError('The file of the ZIP shares is empty.');
    }
    await ctx.touch();
    const changed = await ctx.db.transaction(async (tx) => {
      await tx.execute(
        sql`create temporary table new_zip_districts (like zip_districts) on commit drop`,
      );
      for (let from = 0; from < rows.length; from += CHUNK) {
        const chunk = rows.slice(from, from + CHUNK);
        // A district the database does not hold yet is left out; the next run finds it.
        await tx.execute(
          sql`insert into new_zip_districts (zip, district_id, share, outline)
              select n.zip, d.id, n.share, n.outline
              from unnest(${sql.param(chunk.map((row) => row.zip))}::text[],
                          ${sql.param(chunk.map((row) => row.district))}::text[],
                          ${sql.param(chunk.map((row) => row.share))}::real[],
                          ${sql.param(chunk.map((row) => row.outline))}::text[])
                   as n (zip, district, share, outline)
              join districts d on d.source_key = n.district`,
        );
        await ctx.touch();
      }
      await tx.execute(sql`analyze new_zip_districts`);
      const gone = await tx.execute<{ one: number }>(
        sql`delete from zip_districts z
            where not exists (select 1 from new_zip_districts n
                              where n.zip = z.zip and n.district_id = z.district_id)
            returning 1 as one`,
        'objects',
      );
      await ctx.touch();
      const put = await tx.execute<{ one: number }>(
        sql`insert into zip_districts as z (zip, district_id, share, outline)
            select n.zip, n.district_id, n.share, n.outline
            from new_zip_districts n
            left join zip_districts o on o.zip = n.zip and o.district_id = n.district_id
            where o.zip is null or (o.share, o.outline) is distinct from (n.share, n.outline)
            on conflict (zip, district_id)
              do update set share = excluded.share, outline = excluded.outline
            returning 1 as one`,
        'objects',
      );
      return { removed: gone.length, written: put.length };
    });
    ctx.log.info('zip_shares.loaded', { rows: rows.length, ...changed });
  },
};
