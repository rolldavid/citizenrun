import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLegislatorIds } from '../records/inputs.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  SENATE_TIE_BREAKER_PATHS,
  SenateParseError,
  fetchSenateRollCall,
  fetchSenateTieBreaker,
  parseSenateRollCall,
  parseSenateTieBreaker,
  probeSenate,
  readSenateTieBreakers,
  senateDate,
  senatePageUrl,
  senateXmlUrl,
} from './senate-lis.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'congress');
const NOW = new Date('2026-12-08T12:00:00.000Z');
const SAVED = 'senate_119_2_279.xml';

async function text(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

async function lisMap(): Promise<ReadonlyMap<string, string>> {
  return (await parseLegislatorIds(await text('legislators-senate-ids.csv'))).bioguideByLis;
}

describe('Senate roll calls', () => {
  it('URLs', () => {
    expect(senateXmlUrl(119, 2, 262)).toBe(
      'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00262.xml',
    );
    expect(senatePageUrl(119, 2, 262)).toBe(
      'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00262.htm',
    );
    expect(senatePageUrl(118, 1, 5).endsWith('/vote1181/vote_118_1_00005.htm')).toBe(true);
  });

  it('refused probe', async () => {
    const key = 'senate:119:2:279';
    const url = senateXmlUrl(119, 2, 279);
    for (const answer of [
      { kind: 'error', status: 403, reason: 'http_status' } as const,
      { kind: 'challenge', status: 403 } as const,
      { body: '<!DOCTYPE html><html><body>Access denied</body></html>', contentType: 'text/html' },
    ]) {
      const bucket = createMemoryBucket();
      const ctx = fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, { [url]: answer }),
        now: NOW,
      });
      const probe = await probeSenate(ctx, key);
      expect(probe.status).toBe('refused');
      expect(probe.xmlSha256).toBeNull();
    }
    const bucket = createMemoryBucket();
    const down = fakeFetcher(bucket, {
      [url]: { kind: 'error', status: 503, reason: 'http_status' },
    });
    expect(await probeSenate(fixtureContext({ bucket, fetcher: down, now: NOW }), key)).toEqual({
      status: 'unavailable',
      httpStatus: 503,
      xmlSha256: null,
    });
  });

  it('answered probe', async () => {
    const xml = await text(SAVED);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [senateXmlUrl(119, 2, 279)]: { body: xml, contentType: 'text/xml' },
    });
    const probe = await probeSenate(
      fixtureContext({ bucket, fetcher, now: NOW }),
      'senate:119:2:279',
    );
    expect(probe).toEqual({
      status: 'ok',
      httpStatus: 200,
      xmlSha256: createHash('sha256').update(xml).digest('hex'),
    });
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]?.class).toBe('adapter');
  });

  it('parses the saved roll call', async () => {
    const xml = await text(SAVED);
    const roll = parseSenateRollCall(xml, await lisMap());
    expect(roll.congress).toBe(119);
    expect(roll.session).toBe(2);
    expect(roll.voteNumber).toBe(279);
    expect(roll.voteDate).toBe('2026-11-20');
    expect(roll.question).toBe('On the Cloture Motion');
    expect(roll.questionText).toBe('On the Cloture Motion PN1272-10');
    expect(roll.result).toBe('Cloture Motion Agreed to');
    expect(roll.documentType).toBe('PN');
    expect(roll.counts).toEqual({ yeas: 45, nays: 33, present: 0, absent: 22 });
    // The legislators excerpt holds the senators serving on the day it was saved: one member of
    // this roll call (a Yea) had left by then, so 99 map and one is counted, never invented.
    expect(roll.lisUnmapped).toBe(1);
    expect(roll.votes).toHaveLength(99);
    expect(roll.votes.filter((vote) => vote.option === 'yes')).toHaveLength(44);
    expect(roll.votes.filter((vote) => vote.option === 'not_voting')).toHaveLength(22);
    const mapped = await lisMap();
    const lisIds = [...xml.matchAll(/<lis_member_id>(S\d{3})</g)].map((m) => m[1] ?? '');
    expect(lisIds).toHaveLength(100);
    expect(lisIds.filter((id) => !mapped.has(id))).toEqual(['S440']);
    const out = JSON.stringify(roll);
    expect(out).not.toMatch(/member_full|first_name|last_name|Alsobrooks/);
  });

  it('an unmapped member is counted, an unknown vote value fails', async () => {
    const xml = await text(SAVED);
    const roll = parseSenateRollCall(xml, new Map());
    expect(roll.votes).toHaveLength(0);
    expect(roll.lisUnmapped).toBe(100);
    const odd = xml.replace('<vote_cast>Nay</vote_cast>', '<vote_cast>Guilty</vote_cast>');
    expect(() => parseSenateRollCall(odd, new Map())).toThrow(SenateParseError);
    expect(() => parseSenateRollCall(xml.slice(0, 5000), new Map())).toThrow(SenateParseError);
    expect(senateDate('November 20, 2026,  04:49 PM')).toBe('2026-11-20');
  });

  it('fetches one roll call and checks it is the one asked for', async () => {
    const xml = await text(SAVED);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [senateXmlUrl(119, 2, 279)]: { body: xml, contentType: 'text/xml' },
      [senateXmlUrl(119, 2, 280)]: { body: xml, contentType: 'text/xml' },
      [senateXmlUrl(119, 2, 281)]: { kind: 'error', status: 403, reason: 'http_status' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const map = await lisMap();
    expect((await fetchSenateRollCall(ctx, 'senate:119:2:279', map)).kind).toBe('ok');
    expect(await fetchSenateRollCall(ctx, 'senate:119:2:280', map)).toEqual({
      kind: 'unavailable',
    });
    expect(await fetchSenateRollCall(ctx, 'senate:119:2:281', map)).toEqual({ kind: 'refused' });
  });
});

describe('Senate tie-breakers', () => {
  const TIE_DIR = join(import.meta.dirname, '__fixtures__', 'senate-tie-breaker');
  const TIE = 'vote_119_1_00372.xml';

  async function tieText(): Promise<string> {
    const { bytes, meta } = await readSavedSample(join(TIE_DIR, TIE));
    expect(meta.url).toBe(senateXmlUrl(119, 1, 372));
    return Buffer.from(bytes).toString('utf8');
  }

  it('the saved tie-broken roll call gives its tie-breaker', async () => {
    const xml = await tieText();
    for (const path of SENATE_TIE_BREAKER_PATHS) {
      expect(xml).toContain(`<${path.split('/').pop() ?? ''}>`);
    }
    expect(parseSenateTieBreaker(xml)).toEqual({
      congress: 119,
      session: 1,
      voteNumber: 372,
      voteDate: '2025-07-01',
      question: 'On Passage of the Bill',
      questionText: 'On Passage of the Bill H.R. 1',
      byWhom: 'Vice President of the United States',
      vote: 'Yea',
    });
    // The Vice President's vote is not one of the counts or the members: the file still adds up.
    const roll = parseSenateRollCall(xml, new Map());
    expect(roll.counts).toEqual({ yeas: 50, nays: 50, present: 0, absent: 0 });
    expect(roll.lisUnmapped).toBe(100);
  });

  it('an empty tie-breaker is none; a file without the element fails', async () => {
    const empty = parseSenateTieBreaker(await text(SAVED));
    expect([empty.byWhom, empty.vote, empty.voteNumber]).toEqual([null, null, 279]);
    const xml = await tieText();
    const without = xml.replace(/<tie_breaker>[\s\S]*?<\/tie_breaker>/, '');
    expect(without).not.toBe(xml);
    expect(() => parseSenateTieBreaker(without)).toThrow(SenateParseError);
    expect(() => parseSenateTieBreaker(xml.slice(0, 3000))).toThrow(SenateParseError);
  });

  it('reads tie-breakers through the fetcher and stops at a refusal', async () => {
    const xml = await tieText();
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [senateXmlUrl(119, 1, 372)]: { body: xml, contentType: 'text/xml' },
      [senateXmlUrl(119, 1, 373)]: { body: xml, contentType: 'text/xml' },
      [senateXmlUrl(119, 1, 374)]: { kind: 'error', status: 503, reason: 'http_status' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readSenateTieBreakers(ctx, [
      'senate:119:1:374',
      'senate:119:1:372',
      'senate:119:1:373',
      'senate:119:1:372',
    ]);
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.tieBreakers.map((tie) => tie.voteNumber)).toEqual([372]);
    // 373 answered with the file of 372 and 374 did not answer.
    expect(read.unavailable).toBe(2);
    expect(fetcher.requests.map((req) => req.class)).toEqual(['adapter', 'adapter', 'adapter']);

    const refused = fakeFetcher(createMemoryBucket(), {
      [senateXmlUrl(119, 1, 15)]: { kind: 'challenge', status: 403 },
    });
    expect(
      await readSenateTieBreakers(fixtureContext({ bucket, fetcher: refused, now: NOW }), [
        'senate:119:1:15',
        'senate:119:1:372',
      ]),
    ).toEqual({ status: 'refused', tieBreakers: [], unavailable: 0 });
    expect(refused.requests).toHaveLength(1);
    expect(await fetchSenateTieBreaker(ctx, 'senate:119:1:372')).toMatchObject({ kind: 'ok' });
  });

  it('returns answers already read when a refusal happens partway through the requested order', async () => {
    const xml = await tieText();
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [senateXmlUrl(119, 1, 372)]: { body: xml, contentType: 'text/xml' },
      [senateXmlUrl(119, 1, 15)]: { kind: 'challenge', status: 403 },
      [senateXmlUrl(119, 1, 10)]: { body: xml, contentType: 'text/xml' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readSenateTieBreakers(ctx, [
      'senate:119:1:372',
      'senate:119:1:15',
      'senate:119:1:10',
    ]);
    expect(read.status).toBe('refused');
    expect(read.tieBreakers?.map((tie) => tie.voteNumber)).toEqual([372]);
    expect(read.unavailable).toBe(0);
    // Stops immediately at the refusal on 15 and does not request 10.
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      senateXmlUrl(119, 1, 372),
      senateXmlUrl(119, 1, 15),
    ]);
  });
});
