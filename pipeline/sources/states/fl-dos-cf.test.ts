import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_DOS_CF_URL,
  fetchFlDosWaiverMarks,
  flDosAccountUrl,
  isFlDosWaiverMark,
  parseFlDosWaiverMarks,
} from './fl-dos-cf.ts';

describe('FL DOS campaign finance waiver (W) marks (DN-231)', () => {
  it('recognizes W waiver status and rejects regular filed reports', () => {
    expect(isFlDosWaiverMark('W')).toBe(true);
    expect(isFlDosWaiverMark('Waiver')).toBe(true);
    expect(isFlDosWaiverMark('Waiver of Report')).toBe(true);
    expect(isFlDosWaiverMark('Q3')).toBe(false);
    expect(isFlDosWaiverMark('F')).toBe(false);
  });

  it('parses FL DOS HTML tables into per-person waiver marks with source URL and date', () => {
    const html = `
      <table>
        <tr><th>Account</th><th>Candidate</th><th>Office</th><th>Election Year</th><th>Report Status</th><th>Date Filed</th></tr>
        <tr><td><a href="/cgi-bin/TreFin.exe?account=90101">90101</a></td><td>Alex Synthetic</td><td>State Representative</td><td>2026</td><td>W</td><td>10/10/2026</td></tr>
        <tr><td><a href="/cgi-bin/TreFin.exe?account=90102">90102</a></td><td>Morgan Regular</td><td>State Senator</td><td>2026</td><td>Q3</td><td>10/10/2026</td></tr>
      </table>
    `;
    const parsed = parseFlDosWaiverMarks(html, { asOfDate: '2026-12-30' });
    expect(parsed.marks).toHaveLength(1);
    expect(parsed.nonWaiver).toBe(1);
    expect(parsed.held).toEqual([]);
    expect(parsed.marks[0]).toEqual({
      state: 'FL',
      kind: 'fl_dos_waiver',
      filerId: '90101',
      candidateName: 'Alex Synthetic',
      officeText: 'State Representative',
      district: null,
      cycle: 2026,
      reason: 'none_listed',
      thresholdCents: null,
      sourceUrl: flDosAccountUrl('90101'),
      markDate: '2026-10-10',
      printedMark: 'W',
      precedence: 'person_register',
    });
  });

  it('fetches FL DOS waiver HTML in memory', async () => {
    const html = `
      <table>
        <tr><th>Account</th><th>Candidate</th><th>Office</th><th>Election Year</th><th>Status</th><th>Date</th></tr>
        <tr><td>90201</td><td>Taylor Synthetic</td><td>Circuit Judge</td><td>2026</td><td>W</td><td>07/10/2026</td></tr>
      </table>
    `;
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-fl-dos',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const fetcher: Fetcher = {
      fetch() {
        return Promise.reject(new Error('fetch unused'));
      },
      download() {
        return Promise.reject(new Error('download unused'));
      },
      async stream(req, consume) {
        const bytes = Buffer.byteLength(html);
        const outcome = await consume(Readable.from([Buffer.from(html, 'utf8')]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = createRunContext({
      env,
      bucket: createMemoryBucket(),
      fetcher,
      log: captureLogger().log,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    const out = await fetchFlDosWaiverMarks(ctx, { electionYear: 2026, url: FL_DOS_CF_URL });
    expect(out.marks).toHaveLength(1);
    expect(out.marks[0]?.printedMark).toBe('W');
    expect(out.marks[0]?.markDate).toBe('2026-07-10');
  });
});
