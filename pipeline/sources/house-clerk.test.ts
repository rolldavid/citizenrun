import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  ClerkParseError,
  clerkDate,
  clerkRollCallKey,
  clerkUrl,
  fetchClerkRollCall,
  isClerkErrorBody,
  normaliseLegisNum,
  parseClerkFile,
  parseClerkRollCall,
} from './house-clerk.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'congress', 'clerk');
const NOW = new Date('2026-12-08T12:00:00.000Z');

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('House Clerk roll calls', () => {
  it('every saved file has its sidecar, and every roll call parses', async () => {
    const names = (await readdir(DIR)).filter((name) => !name.endsWith('.meta.json'));
    expect(names).toContain('house_119_2_323.xml');
    for (const name of names) {
      const { meta } = await readSavedSample(join(DIR, name));
      expect(meta.url.startsWith('https://clerk.house.gov/evs/')).toBe(true);
      if (name === 'house_error_body.xml') continue;
      const parsed = parseClerkRollCall(await sample(name));
      const [, congress, session, number] = /^house_(\d+)_(\d)_(\d+)\.xml$/.exec(name) ?? [];
      expect(clerkRollCallKey(parsed)).toBe(
        `house:${congress ?? ''}:${session ?? ''}:${number ?? ''}`,
      );
      expect(meta.url).toBe(clerkUrl(Number(congress), Number(session) as 1 | 2, Number(number)));
    }
  });

  it('roll 323 parses', async () => {
    const xml = await sample('house_119_2_323.xml');
    const roll = parseClerkRollCall(xml);
    expect(roll.votes).toHaveLength(433);
    expect(roll.votes.every((vote) => /^[A-Z]\d{6}$/.test(vote.bioguide))).toBe(true);
    expect(new Set(roll.votes.map((vote) => vote.bioguide)).size).toBe(433);
    expect(roll.question).toBe('On Passage');
    expect(roll.legisNum).toBe('HR2102');
    expect(roll.result).toBe('Passed');
    expect(roll.actionDate).toBe('2026-11-12');
    expect(roll.totals).toEqual({ yes: 392, no: 18, present: 0, notVoting: 23 });
    // The party totals are the file's totals-by-party, as written.
    expect(roll.partyTotals).toEqual([
      { party: 'Republican', yes: 181, no: 18, present: 0, notVoting: 19 },
      { party: 'Democratic', yes: 210, no: 0, present: 0, notVoting: 4 },
      { party: 'Independent', yes: 1, no: 0, present: 0, notVoting: 0 },
    ]);
  });

  it('error body is not yet', async () => {
    const body = await sample('house_error_body.xml');
    expect(isClerkErrorBody(body)).toBe(true);
    const bucket = createMemoryBucket();
    // The Clerk serves this body with HTTP 200 for a roll number not yet published.
    const fetcher = fakeFetcher(bucket, {
      [clerkUrl(119, 2, 342)]: { body, contentType: 'application/xml; charset=UTF-8' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await fetchClerkRollCall(ctx, { congress: 119, session: 2, rollNumber: 342 })).toEqual({
      kind: 'not_yet',
    });
    expect(() => parseClerkRollCall(body)).toThrow(ClerkParseError);
  });

  it('a fetched file is checked against its roll call', async () => {
    const xml = await sample('house_119_2_323.xml');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [clerkUrl(119, 2, 323)]: { body: xml, contentType: 'application/xml' },
      [clerkUrl(119, 2, 324)]: { body: xml, contentType: 'application/xml' },
      [clerkUrl(119, 2, 325)]: { kind: 'disallowed', reason: 'daily_cap' },
      [clerkUrl(119, 2, 326)]: { kind: 'error', status: 403, reason: 'http_status' },
      [clerkUrl(119, 2, 327)]: { kind: 'challenge', status: 200 },
      [clerkUrl(119, 2, 328)]: { kind: 'error', status: 503, reason: 'http_status' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const key = (rollNumber: number) => ({ congress: 119, session: 2 as const, rollNumber });
    const ok = await fetchClerkRollCall(ctx, key(323));
    expect(ok.kind).toBe('ok');
    expect(ok.kind === 'ok' ? ok.xmlSha256 : null).toMatch(/^[0-9a-f]{64}$/);
    await expect(fetchClerkRollCall(ctx, key(324))).rejects.toThrow(ClerkParseError);
    expect(await fetchClerkRollCall(ctx, key(325))).toEqual({ kind: 'deferred' });
    expect(await fetchClerkRollCall(ctx, key(326))).toEqual({ kind: 'refused', status: 403 });
    expect(await fetchClerkRollCall(ctx, key(327))).toEqual({ kind: 'refused', status: 200 });
    expect(await fetchClerkRollCall(ctx, key(328))).toEqual({ kind: 'fetch_error' });
    expect(fetcher.requests.every((req) => req.class === 'adapter')).toBe(true);
  });

  it('URL', () => {
    expect(clerkUrl(119, 2, 323)).toBe('https://clerk.house.gov/evs/2026/roll323.xml');
    expect(clerkUrl(118, 1, 5).endsWith('/evs/2023/roll005.xml')).toBe(true);
    expect(clerkUrl(119, 1, 1001).endsWith('/evs/2025/roll1001.xml')).toBe(true);
  });

  it('Aye and No', async () => {
    const xml = await sample('house_119_1_190.xml');
    expect(xml).toContain('<vote-type>RECORDED VOTE</vote-type>');
    const roll = parseClerkRollCall(xml);
    const yes = roll.votes.filter((vote) => vote.option === 'yes').length;
    const no = roll.votes.filter((vote) => vote.option === 'no').length;
    expect([yes, no]).toEqual([
      (xml.match(/<vote>Aye<\/vote>/g) ?? []).length,
      (xml.match(/<vote>No<\/vote>/g) ?? []).length,
    ]);
    expect(yes).toBeGreaterThan(0);
    expect(no).toBeGreaterThan(0);
  });

  it('unknown vote value fails', async () => {
    const xml = (await sample('house_119_2_323.xml')).replace(
      '<vote>Yea</vote>',
      '<vote>Paired</vote>',
    );
    expect(thrown(() => parseClerkRollCall(xml))).toBeInstanceOf(ClerkParseError);
    const noId = (await sample('house_119_2_323.xml')).replace(
      /name-id="[A-Z]\d{6}"/,
      'name-id=""',
    );
    expect(thrown(() => parseClerkRollCall(noId))).toBeInstanceOf(ClerkParseError);
  });

  it('malformed XML fails', async () => {
    const xml = await sample('house_119_2_323.xml');
    // The file cut at run time, as a damaged answer would be.
    for (const cut of [
      xml.slice(0, Math.floor(xml.length / 2)),
      xml.slice(0, 2000),
      '<rollcall-vote>',
    ]) {
      expect(thrown(() => parseClerkRollCall(cut))).toBeInstanceOf(ClerkParseError);
    }
    // A recorded vote removed: the votes no longer add up to the totals.
    const removed = xml.replace(/<recorded-vote>[\s\S]*?<\/recorded-vote>/, '');
    expect(thrown(() => parseClerkRollCall(removed))).toBeInstanceOf(ClerkParseError);
  });

  it('no member name in the output', async () => {
    const xml = await sample('house_119_2_323.xml');
    const out = JSON.stringify(parseClerkRollCall(xml));
    const names = [...xml.matchAll(/<legislator[^>]*>([^<]+)<\/legislator>/g)].map(
      (m) => m[1] ?? '',
    );
    expect(names.length).toBe(433);
    for (const name of names) {
      expect(out.includes(`"${name}"`)).toBe(false);
    }
    expect(out).not.toMatch(/unaccented|sort-field|"state"/);
  });

  it('dates and measure numbers', () => {
    expect(clerkDate('12-Nov-2026')).toBe('2026-11-12');
    expect(clerkDate('3-Jan-2025')).toBe('2025-01-03');
    expect(() => clerkDate('2026-11-12')).toThrow(ClerkParseError);
    expect(normaliseLegisNum('H R 2102')).toBe('HR2102');
    expect(normaliseLegisNum('H. CON. RES. 64')).toBe('HCONRES64');
    expect(normaliseLegisNum('QUORUM')).toBeNull();
    expect(normaliseLegisNum('')).toBeNull();
  });

  it('parses a Speaker election-by-name file with totals-by-candidate', async () => {
    const speakerXml = `<?xml version="1.0" encoding="UTF-8"?>
<rollcall-vote>
  <vote-metadata>
    <majority>R</majority>
    <congress>119</congress>
    <session>1st</session>
    <chamber>U.S. House of Representatives</chamber>
    <rollcall-num>2</rollcall-num>
    <legis-num></legis-num>
    <vote-question>Election of the Speaker</vote-question>
    <vote-type>YEA-AND-NAY</vote-type>
    <vote-result>Johnson (LA)</vote-result>
    <action-date>3-Jan-2025</action-date>
    <vote-desc>Election of the Speaker</vote-desc>
    <vote-totals>
      <totals-by-candidate>
        <candidate>Johnson (LA)</candidate>
        <candidate-total>2</candidate-total>
      </totals-by-candidate>
      <totals-by-candidate>
        <candidate>Jeffries</candidate>
        <candidate-total>1</candidate-total>
      </totals-by-candidate>
    </vote-totals>
  </vote-metadata>
  <vote-data>
    <recorded-vote><legislator name-id="A000001">Member A</legislator><vote>Johnson (LA)</vote></recorded-vote>
    <recorded-vote><legislator name-id="B000002">Member B</legislator><vote>Johnson (LA)</vote></recorded-vote>
    <recorded-vote><legislator name-id="C000003">Member C</legislator><vote>Jeffries</vote></recorded-vote>
    <recorded-vote><legislator name-id="D000004">Member D</legislator><vote>Present</vote></recorded-vote>
  </vote-data>
</rollcall-vote>`;
    const parsed = parseClerkFile(speakerXml);
    expect(parsed.kind).toBe('candidate_election');
    if (parsed.kind === 'candidate_election') {
      expect(parsed.election.congress).toBe(119);
      expect(parsed.election.session).toBe(1);
      expect(parsed.election.rollNumber).toBe(2);
      expect(parsed.election.actionDate).toBe('2025-01-03');
      expect(parsed.election.candidateTotals).toEqual([
        { candidate: 'Johnson (LA)', total: 2 },
        { candidate: 'Jeffries', total: 1 },
      ]);
      expect(parsed.election.votes).toHaveLength(4);
    }
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [clerkUrl(119, 1, 2)]: { body: speakerXml, contentType: 'text/xml' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const fetched = await fetchClerkRollCall(ctx, { congress: 119, session: 1, rollNumber: 2 });
    expect(fetched.kind).toBe('candidate_election');
    // A truncated candidate election file still fails to parse.
    const damaged = speakerXml.replace(
      '<candidate-total>2</candidate-total>',
      '<candidate-total>3</candidate-total>',
    );
    expect(thrown(() => parseClerkFile(damaged))).toBeInstanceOf(ClerkParseError);
  });
});
