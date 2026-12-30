import { describe, expect, it } from 'vitest';
import { collectContext, keysUnder } from './fakes.ts';
import { coTracerBulkRecipe } from './co-tracer-bulk.ts';

const AT = '2026-12-09T20:00:00.000Z';

describe('the Colorado TRACER recipe', () => {
  it('makes no request of any kind when explicitly disabled via granted: false', async () => {
    const { ctx, fetcher } = collectContext({ now: AT });
    const outcome = await coTracerBulkRecipe({ granted: false }).run(ctx);
    expect(outcome).toEqual({ result: 'disallowed', reason: 'terms_forbid' });
    expect(fetcher.requests).toEqual([]);
  });

  it('downloads by default and refuses a file that is not the promised ZIP without storing it', async () => {
    const { ctx, fetcher, bucket } = collectContext({
      now: AT,
      handler: () => ({ status: 200, body: '<html>maintenance</html>', contentType: 'text/html' }),
    });
    const outcome = await coTracerBulkRecipe({ years: [2026] }).run(ctx);
    expect(outcome).toEqual({ result: 'error', reason: 'no_file' });
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_ContributionData.csv.zip',
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_ExpenditureData.csv.zip',
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_LoanData.csv.zip',
    ]);
    expect(await keysUnder(bucket, '')).toEqual([]);
  });
});
