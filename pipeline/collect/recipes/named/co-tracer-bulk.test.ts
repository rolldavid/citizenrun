import { describe, expect, it } from 'vitest';
import { collectContext, keysUnder } from './fakes.ts';
import { coTracerBulkRecipe } from './co-tracer-bulk.ts';

const AT = '2026-12-09T20:00:00.000Z';

describe('the Colorado TRACER recipe', () => {
  it('makes no request of any kind while the terms refuse automation', async () => {
    const { ctx, fetcher } = collectContext({ now: AT });
    const outcome = await coTracerBulkRecipe().run(ctx);
    expect(outcome).toEqual({ result: 'disallowed', reason: 'terms_forbid' });
    expect(fetcher.requests).toEqual([]);
  });

  it('when granted, a file that is not the promised ZIP is refused and nothing is stored', async () => {
    const { ctx, fetcher, bucket } = collectContext({
      now: AT,
      handler: () => ({ status: 200, body: '<html>maintenance</html>', contentType: 'text/html' }),
    });
    const outcome = await coTracerBulkRecipe({ granted: true, years: [2026] }).run(ctx);
    expect(outcome).toEqual({ result: 'error', reason: 'no_file' });
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_ContributionData.csv.zip',
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_ExpenditureData.csv.zip',
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_LoanData.csv.zip',
    ]);
    expect(await keysUnder(bucket, '')).toEqual([]);
  });
});
