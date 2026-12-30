import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MnRiceCandidateReceiptSchema,
  RICE_COUNTY_TOWNSHIPS,
  SOURCE_IDS,
  isRiceCandidateStoryWindow,
  marchTownElectionDate,
  mnRiceCandidateReceiptKey,
  parseRiceCandidateStory,
  parseSouthernMinnCandidateSearchJson,
  readMnRiceTownCandidates,
  readMnRiceTownCandidatesDirectory,
} from './mn-rice-town-candidates.ts';

describe('mn-rice-town-candidates', () => {
  it('enforces the January 13–31 active window strictly', () => {
    expect(SOURCE_IDS).toEqual(['mn-rice-town-candidates']);
    expect(RICE_COUNTY_TOWNSHIPS).toHaveLength(14);
    expect(isRiceCandidateStoryWindow('2027-01-12')).toBe(false);
    expect(isRiceCandidateStoryWindow('2027-01-13')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-01-23')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-01-31')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-02-01')).toBe(false);
    expect(isRiceCandidateStoryWindow('2026-12-26')).toBe(false);
  });

  it('computes the exact second Tuesday in March for Rice County town elections', () => {
    expect(marchTownElectionDate(2026)).toBe('2026-03-10');
    expect(marchTownElectionDate(2027)).toBe('2027-03-09');
    expect(marchTownElectionDate(2028)).toBe('2028-03-14');
    expect(marchTownElectionDate(2029)).toBe('2029-03-13');
  });

  it('parses Faribault Daily News JSON search hits and Rice County candidate slates including unfiled seats', () => {
    const searchJson = JSON.stringify({
      rows: [
        {
          title: '2027 township elections just weeks away: slate of candidates set',
          url: '/faribault_daily_news/news/2027-township-slate-of-candidates-set/',
          starttime: '2027-01-18T12:00:00-06:00',
        },
        {
          title: '2026 township elections just weeks away: slate of candidates set',
          url: '/faribault_daily_news/news/2026-township-elections-just-weeks-away-slate-of-candidates-set/',
          starttime: '2026-01-17T12:00:00-06:00',
        },
      ],
    });
    const hits = parseSouthernMinnCandidateSearchJson(searchJson, 2027);
    expect(hits).toEqual([
      {
        title: '2027 township elections just weeks away: slate of candidates set',
        url: 'https://www.southernminn.com/faribault_daily_news/news/2027-township-slate-of-candidates-set/',
        publishedDate: '2027-01-18',
      },
    ]);

    const storyHtml = `
      <article>
        <h3>Bridgewater Township</h3>
        <p>Supervisor Seat A: Alice Anderson (incumbent), Bob Baker</p>
        <p>Clerk: Ignored Appointed</p>
        <p>Treasurer: Carol Clark</p>
        <h3>Cannon City Township</h3>
        <p>Supervisor: David Davis</p>
        <p>Treasurer: No one filed</p>
        <h3>Forest Township</h3>
        <p>Supervisor: Elena Evans</p>
        <p>Treasurer: Ignored Appointed</p>
      </article>
    `;
    const firstHit = hits[0];
    expect(firstHit).toBeDefined();
    if (firstHit === undefined) return;
    const contests = parseRiceCandidateStory(storyHtml, firstHit.url, firstHit.publishedDate);
    expect(contests).toEqual([
      {
        state: 'MN',
        county: 'Rice',
        town: 'Bridgewater',
        censusKey: 'census:129053',
        office: 'Supervisor',
        seat: 'Seat A',
        electionDate: '2027-03-09',
        candidates: ['Alice Anderson', 'Bob Baker'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Bridgewater',
        censusKey: 'census:129053',
        office: 'Treasurer',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['Carol Clark'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Cannon City',
        censusKey: 'census:168346',
        office: 'Supervisor',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['David Davis'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Cannon City',
        censusKey: 'census:168346',
        office: 'Treasurer',
        seat: null,
        electionDate: '2027-03-09',
        candidates: [],
        nobodyFiled: true,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Forest',
        censusKey: 'census:129054',
        office: 'Supervisor',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['Elena Evans'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
    ]);
  });

  it('returns inactive outside Jan 13–31 without calling the fetcher', async () => {
    let fetched = false;
    const ctx = {
      today: '2027-01-12',
      fetcher: {
        fetch: () => {
          fetched = true;
          return Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const result = await readMnRiceTownCandidates(ctx);
    expect(result).toEqual({
      kind: 'inactive',
      source: 'mn-rice-town-candidates',
      today: '2027-01-12',
      contests: [],
    });
    expect(fetched).toBe(false);
  });

  it('directory wrapper preserves structured candidate filing receipts with zero incumbents and distinguishes inactive, not_found, empty_slate, and future_dated', async () => {
    const storyHtml = `
      <article>
        <h3>Bridgewater Township</h3>
        <p>Supervisor Seat A: Alice Anderson, Bob Baker</p>
        <h3>Cannon City Township</h3>
        <p>Treasurer: No one filed</p>
      </article>
    `;
    const makeCtx = (
      today: string,
      bucket: ReturnType<typeof createMemoryBucket>,
      responses: Readonly<Record<string, string>>,
    ): RunContext => {
      let seq = 0;
      return {
        today,
        bucket,
        fetcher: {
          async fetch(req: { readonly url: string }) {
            seq += 1;
            const body = responses[req.url];
            if (body === undefined) {
              return { kind: 'error', status: 404, reason: 'http_status', message: 'missing' };
            }
            const raw = Buffer.from(body, 'utf8');
            const key = `cache/raw/rice-${String(seq)}.bin`;
            const written = await bucket.putBytes(key, raw, 'text/html');
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: written.sha256,
              bytes: written.bytes,
              cacheKey: key,
            };
          },
          download: () => Promise.reject(new Error('unused')),
          stream: () => Promise.reject(new Error('unused')),
        },
      } as unknown as RunContext;
    };

    const searchUrl =
      'https://www.southernminn.com/search/?f=json&q=township+slate+of+candidates&t=article&s=start_time&sd=desc&l=10';
    const storyUrl =
      'https://www.southernminn.com/faribault_daily_news/news/2027-township-slate-of-candidates-set/';
    const bucket = createMemoryBucket();

    // 1. Inactive (Jan 12): zero incumbents, distinct status:inactive.
    const inactiveRead = await readMnRiceTownCandidatesDirectory(makeCtx('2027-01-12', bucket, {}));
    expect(inactiveRead.kind).toBe('ok');
    if (inactiveRead.kind === 'ok') {
      expect(inactiveRead.rows).toEqual([]);
      expect(inactiveRead.unreadLines[0]).toContain('status:inactive');
    }
    const inactiveReceipt = await bucket.getJson(
      mnRiceCandidateReceiptKey(2027),
      MnRiceCandidateReceiptSchema,
    );
    expect(inactiveReceipt?.status).toBe('inactive');

    // 2. Not found (Jan 14, empty search): distinct from inactive.
    const notFoundRead = await readMnRiceTownCandidatesDirectory(
      makeCtx('2027-01-14', bucket, { [searchUrl]: JSON.stringify({ rows: [] }) }),
    );
    expect(notFoundRead.kind).toBe('ok');
    if (notFoundRead.kind === 'ok') {
      expect(notFoundRead.rows).toEqual([]);
      expect(notFoundRead.unreadLines[0]).toContain('status:not_found');
    }
    const notFoundReceipt = await bucket.getJson(
      mnRiceCandidateReceiptKey(2027),
      MnRiceCandidateReceiptSchema,
    );
    expect(notFoundReceipt?.status).toBe('not_found');

    // 3. Future-dated story (Jan 18 offered on Jan 14): flagged for body verification, never silently ok.
    const futureRead = await readMnRiceTownCandidatesDirectory(
      makeCtx('2027-01-14', bucket, {
        [searchUrl]: JSON.stringify({
          rows: [
            {
              title: '2027 township slate of candidates set',
              url: storyUrl,
              starttime: '2027-01-18T12:00:00-06:00',
            },
          ],
        }),
        [storyUrl]: storyHtml,
      }),
    );
    expect(futureRead.kind).toBe('ok');
    if (futureRead.kind === 'ok') {
      expect(futureRead.rows).toEqual([]);
      expect(futureRead.unreadLines[0]).toContain('status:future_dated');
    }
    const futureReceipt = await bucket.getJson(
      mnRiceCandidateReceiptKey(2027),
      MnRiceCandidateReceiptSchema,
    );
    expect(futureReceipt?.status).toBe('future_dated');
    expect(futureReceipt?.requires_body_verification).toBe(true);
    expect(futureReceipt?.flagged_future_hits).toHaveLength(1);

    // 4. Blank / empty article on Jan 18: flagged as format failure (empty_slate), not a silent ok.
    const emptyRead = await readMnRiceTownCandidatesDirectory(
      makeCtx('2027-01-18', bucket, {
        [searchUrl]: JSON.stringify({
          rows: [
            {
              title: '2027 township slate of candidates set',
              url: storyUrl,
              starttime: '2027-01-18T12:00:00-06:00',
            },
          ],
        }),
        [storyUrl]: '<article><p>Story text pending.</p></article>',
      }),
    );
    expect(emptyRead.kind).toBe('format');

    // 5. Valid Jan 18 story: ZERO officeholders emitted, structured filing receipt persisted with
    // race keys, candidate lists, and explicit nobody_filed contest!
    const okRead = await readMnRiceTownCandidatesDirectory(
      makeCtx('2027-01-18', bucket, {
        [searchUrl]: JSON.stringify({
          rows: [
            {
              title: '2027 township slate of candidates set',
              url: storyUrl,
              starttime: '2027-01-18T12:00:00-06:00',
            },
          ],
        }),
        [storyUrl]: storyHtml,
      }),
    );
    expect(okRead.kind).toBe('ok');
    if (okRead.kind === 'ok') {
      expect(okRead.rows).toEqual([]);
    }
    const okReceipt = await bucket.getJson(
      mnRiceCandidateReceiptKey(2027),
      MnRiceCandidateReceiptSchema,
    );
    expect(okReceipt?.status).toBe('ok');
    expect(okReceipt?.requires_body_verification).toBe(false);
    expect(okReceipt?.contests).toHaveLength(2);
    expect(okReceipt?.contests[0]).toMatchObject({
      race_key: 'census:129053:supervisor:seat-a:2027-03-09',
      candidates: ['Alice Anderson', 'Bob Baker'],
      nobody_filed: false,
    });
    expect(okReceipt?.contests[1]).toMatchObject({
      race_key: 'census:168346:treasurer:at-large:2027-03-09',
      candidates: [],
      nobody_filed: true,
    });

    // 6. Later inactive run (Feb 1) preserves previously verified contests in the durable receipt.
    await readMnRiceTownCandidatesDirectory(makeCtx('2027-02-01', bucket, {}));
    const afterFeb1 = await bucket.getJson(
      mnRiceCandidateReceiptKey(2027),
      MnRiceCandidateReceiptSchema,
    );
    expect(afterFeb1?.status).toBe('inactive');
    expect(afterFeb1?.contests).toHaveLength(2);
  });
});
