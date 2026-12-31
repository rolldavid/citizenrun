import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import {
  PA_COUNTY_CONSTABLE_RESULTS_2021,
  buildPa2027CountyResultSource,
} from '../../../sources/state-local-rosters/pa-constables-2021.ts';
import {
  PA_PCCD_CONSTABLES,
  PA_PCCD_CONSTABLES_URL,
} from '../../../sources/state-local-rosters/pa-pccd-constables.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  PA_COUNTY_CONSTABLE_RESULTS_READER,
  READERS,
  readPaPccdWithCountyConstables,
} from './pa.ts';

describe('Pennsylvania local readers constable wiring', () => {
  it('exports PA_COUNTY_CONSTABLE_RESULTS_READER and wires PCCD through county winners', async () => {
    expect(PA_COUNTY_CONSTABLE_RESULTS_READER[0]).toBe(PA_COUNTY_CONSTABLE_RESULTS_2021.key);
    expect(READERS.some(([key]) => key === PA_PCCD_CONSTABLES.key)).toBe(true);

    const countyCsvUrl = 'https://data.wprdc.org/datastore/dump/fixture-2027-constables.csv';
    const countyCsv = [
      'contest_name,choice_name,party_name,total_votes,vote_for',
      'Constable Dormont Borough,Taylor M. Brooks,DEM,640,1',
      'Constable Dormont Borough,Write-In,,8,1',
    ].join('\n');

    const pccdHtml = `
      <html><body>
        <table>
          <tr><th>Name</th><th>County</th><th>Certification Type</th><th>Expiration Date</th></tr>
          <tr><td>Brooks, Taylor M.</td><td>Allegheny</td><td>Elected Constable</td><td>12/31/2033</td></tr>
          <tr><td>Unmatched, Jordan P.</td><td>Allegheny</td><td>Elected Constable</td><td>12/31/2033</td></tr>
        </table>
      </body></html>
    `;

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      async stream(req, consume) {
        const body =
          req.url === countyCsvUrl
            ? countyCsv
            : req.url === PA_PCCD_CONSTABLES_URL
              ? pccdHtml
              : null;
        if (body === null) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const buf = Buffer.from(body, 'utf8');
        const outcome = await consume(Readable.from([buf]), {
          status: 200,
          contentType: req.url === countyCsvUrl ? 'text/csv' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2027-12-15T12:00:00.000Z'),
    });

    const source2027 = buildPa2027CountyResultSource({
      county: 'Allegheny',
      format: 'csv',
      url: countyCsvUrl,
    });

    const read = await readPaPccdWithCountyConstables(ctx, { sources: [source2027] });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(
        read.rows.map((r) => [r.unit.county, r.unit.name, r.unit.kind, r.holder?.full]),
      ).toEqual([['Allegheny', 'Dormont', 'borough', 'Taylor M. Brooks']]);
    }
  });
});
