import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createRunContext } from '../../lib/runner.ts';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  VA_PURCELLVILLE_COUNCIL,
  VA_PURCELLVILLE_COUNCIL_URL,
  parsePurcellvilleCouncilBiosHtml,
  readVaPurcellvilleCouncil,
} from './va-purcellville-council.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const SYNTHETIC_BIOS_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <main>
    <h1>Council Bios</h1>
    <p>Contact us at council@example.invalid or 555-0199.</p>
    <h2 class="subhead1">Mayor Jordan Avery</h2>
    <p>Mayor bio paragraph at 123 Main St.</p>
    <strong>Current Term of Office: January 1, 2025 - December 31, 2026</strong>
    <h2 class="subhead1">Council Member Morgan Blake</h2>
    <p>Outgoing member bio.</p>
    <strong>Current Term of Office: January 1, 2023 - December 31, 2026&nbsp;</strong>
    <h2 class="subhead1">Council Member Casey Quinn</h2>
    <p>Second outgoing member bio.</p>
    <strong>Current Term of Office: January 1, 2023 - December 31, 2026&nbsp;</strong>
    <h2 class="subhead1">Council Member Alex Rivera</h2>
    <p>Staying 2024 elected member bio.</p>
    <strong>Current Term of Office: January 1, 2025 - December 31, 2028&nbsp;</strong>
    <p>Email: alex@example.invalid</p>
    <h2 data-pasted="true">Council Member Taylor Brooks</h2>
    <p>Interim appointed member bio.</p>
    <strong>Current Term of Office: January 1, 2025 - December 31, 2028&nbsp;</strong>
    <p>Phone: 555-0142</p>
  </main>
</body>
</html>`;

describe('va-purcellville-council', () => {
  it('takes only 2028-ending council bios, marks staying member elected and interim appointed without 2028-12-31, and leaves third seat empty', () => {
    const parsed = parsePurcellvilleCouncilBiosHtml(SYNTHETIC_BIOS_HTML, {
      sourceUrl: VA_PURCELLVILLE_COUNCIL_URL,
      readOn: '2026-12-29',
      elected2024Members: new Set(['alex rivera', 'patricia lane', 'devon shaw']),
    });

    expect(parsed.ignoredNon2028).toBe(2);
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows).toHaveLength(2);

    const staying = parsed.rows.find((r) => r.holder?.full === 'Alex Rivera');
    expect(staying).toMatchObject({
      directory: VA_PURCELLVILLE_COUNCIL.key,
      unit: { state: 'VA', name: 'Purcellville', kind: 'town', county: 'Loudoun' },
      officeTitle: 'Town Council',
      bodyName: 'Town Council',
      selection: 'elected',
      role: null,
      termStart: '2025-01-01',
      termEnd: '2028-12-31',
    });

    const interim = parsed.rows.find((r) => r.holder?.full === 'Taylor Brooks');
    expect(interim).toMatchObject({
      directory: VA_PURCELLVILLE_COUNCIL.key,
      unit: { state: 'VA', name: 'Purcellville', kind: 'town', county: 'Loudoun' },
      officeTitle: 'Town Council',
      bodyName: 'Town Council',
      selection: 'appointed',
      role: 'Interim',
      termStart: null,
      termEnd: null,
    });
    expect(interim?.quote).toContain('2027-03-09');
    expect(interim?.quote).not.toContain('2028-12-31');
    for (const row of parsed.rows) {
      expect(row.quote).not.toMatch(/example\.invalid|555-01|123 Main/i);
    }
  });

  it('streams the bios page strictly in memory with transientStream: true', async () => {
    const requests: FetchRequest[] = [];
    const bytes = new TextEncoder().encode(SYNTHETIC_BIOS_HTML);
    const fetcher: Fetcher = {
      fetch() {
        throw new Error('should not cache body via fetch()');
      },
      download() {
        throw new Error('should not download to bucket');
      },
      async stream(request, consume) {
        requests.push(request);
        const verdict = await consume(Readable.from([Buffer.from(bytes)]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: VA_PURCELLVILLE_COUNCIL_URL,
          aborted: verdict === 'abort',
          bytes: bytes.byteLength,
        };
      },
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-29T12:00:00.000Z'),
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
    });

    const read = await readVaPurcellvilleCouncil(ctx, {
      elected2024Members: new Set(['alex rivera']),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(2);
      expect(read.counts.droppedContact).toBe(0);
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]?.transientStream).toBe(true);
  });
});
