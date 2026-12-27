import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  MEMBER_COLUMNS,
  RECORDS_FIRST_CONGRESS,
  VoteviewHeaderError,
  castOption,
  congressesInWindow,
  currentCongress,
  downloadVoteview,
  emptyVoteviewCounts,
  loadVoteview,
  readVoteviewCongress,
  measureKeyFromBillNumber,
  memberOption,
  parseMembers,
  parseRollcalls,
  parseVotes,
  voteviewUrl,
} from './voteview.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'voteview');

afterEach(async () => {
  await removeStateDirs();
});

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

async function fieldsOf(id: string): Promise<readonly string[]> {
  const fields = (await loadSources()).find((entry: SourceEntry) => entry.id === id)?.fields;
  if (fields === undefined) throw new Error(`${id} has no fields`);
  return fields;
}

function recordCount(text: string): number {
  return parse<Record<string, string>>(text, { columns: true }).length;
}

describe('Voteview', () => {
  it('every saved sample has its sidecar and matches it', async () => {
    const names = (await readdir(DIR)).filter((name) => !name.endsWith('.meta.json'));
    expect(names.length).toBeGreaterThanOrEqual(7);
    for (const name of names) {
      const { meta } = await readSavedSample(join(DIR, name));
      expect(meta.url.startsWith('https://voteview.com/static/data/out/')).toBe(true);
      expect(meta.transformations?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('the rollcalls excerpt parses', async () => {
    const text = await sample('HS118_rollcalls.excerpt.csv');
    const counts = emptyVoteviewCounts();
    const rows = parseRollcalls(text, await fieldsOf('voteview-rollcalls'), counts);
    expect(rows).toHaveLength(recordCount(text));
    expect(counts).toEqual({ bad_row: 0, bad_cast_code: 0 });
    const passage = rows.find((row) => row.billNumber === 'HR6126' && row.chamber === 'House');
    expect(passage).toMatchObject({
      congress: 118,
      session: 1,
      clerkRollnumber: 577,
      date: '2023-11-02',
      rollCallKey: 'house:118:1:577',
      measureKey: 'congress:118:hr:6126',
      yea: 226,
      nay: 196,
      voteQuestion: 'On Passage',
    });
    // Voteview's own sequence number is not the clerk's.
    expect(passage?.rollnumber).toBe(572);

    const later = await sample('HS119_rollcalls.excerpt.csv');
    const rows119 = parseRollcalls(later, await fieldsOf('voteview-rollcalls'));
    expect(rows119).toHaveLength(recordCount(later));
    expect(rows119.find((row) => row.rollCallKey === 'house:119:2:323')?.measureKey).toBe(
      'congress:119:hr:2102',
    );
    expect(
      rows119.filter((row) => row.measureKey === 'congress:119:hr:6500' && row.chamber === 'House'),
    ).toHaveLength(2);
  });

  it('a missing column fails the dataset', async () => {
    const text = await sample('rollcalls-missing-column.csv');
    let thrown: unknown = null;
    try {
      parseRollcalls(text, await fieldsOf('voteview-rollcalls'));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(VoteviewHeaderError);
    expect((thrown as VoteviewHeaderError).missing).toEqual(['session']);
    expect((thrown as VoteviewHeaderError).extra).toEqual([]);
    expect((thrown as VoteviewHeaderError).dataset).toBe('voteview-rollcalls');
    expect((thrown as Error).message).not.toContain('HR6126');
  });

  it('a renamed column fails the dataset and names both names', async () => {
    const text = (await sample('HS118_rollcalls.excerpt.csv')).replace('vote_desc', 'vote_text');
    expect(() => parseRollcalls(text, ['congress'])).toThrow(VoteviewHeaderError);
    try {
      parseRollcalls(text, await fieldsOf('voteview-rollcalls'));
    } catch (error) {
      expect((error as VoteviewHeaderError).missing).toEqual(['vote_desc']);
      expect((error as VoteviewHeaderError).extra).toEqual(['vote_text']);
    }
  });

  it('a row with a blank clerk number is counted, not thrown', async () => {
    const text = await sample('HS118_rollcalls.excerpt.csv');
    const lines = text.split('\n');
    const broken = [
      lines[0],
      (lines[1] ?? '').replace(/^(118,House,\d+,[^,]+,1,)\d+,/, '$1,'),
      ...lines.slice(2),
    ].join('\n');
    const counts = emptyVoteviewCounts();
    const rows = parseRollcalls(broken, await fieldsOf('voteview-rollcalls'), counts);
    expect(counts.bad_row).toBe(1);
    expect(rows).toHaveLength(recordCount(text) - 1);
  });

  it('a paired yea becomes not_voting', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(memberOption)).toEqual([
      'yes',
      'not_voting',
      'not_voting',
      'not_voting',
      'not_voting',
      'no',
      'present',
      'present',
      'not_voting',
      null,
    ]);
    expect(memberOption(10)).toBeNull();
  });

  it('votes parse, code 0 gives no row and an unknown code is counted', async () => {
    const text = await sample('HS118_votes.excerpt.csv');
    const fields = await fieldsOf('voteview-votes');
    const votes = parseVotes(text, fields);
    expect(votes).toHaveLength(recordCount(text));
    const lines = text.trimEnd().split('\n');
    const extra = [
      ...lines,
      (lines[1] ?? '').replace(/^(118,\w+,\d+,\d+,)\d+,/, '$10,'),
      (lines[1] ?? '').replace(/^(118,\w+,\d+,\d+,)\d+,/, '$112,'),
    ].join('\n');
    const counts = emptyVoteviewCounts();
    expect(parseVotes(extra, fields, counts)).toHaveLength(votes.length);
    expect(counts).toEqual({ bad_row: 0, bad_cast_code: 1 });
    const options = new Set(votes.map((vote) => vote.option));
    expect(options.has('yes') && options.has('no')).toBe(true);
    for (const option of options) {
      expect(['yes', 'no', 'present', 'not_voting']).toContain(option);
    }
  });

  it('bill numbers map to measure keys', () => {
    expect(measureKeyFromBillNumber(118, 'HR6126')).toBe('congress:118:hr:6126');
    expect(measureKeyFromBillNumber(118, 'HRES771')).toBe('congress:118:hres:771');
    expect(measureKeyFromBillNumber(119, 'SJRES41')).toBe('congress:119:sjres:41');
    expect(measureKeyFromBillNumber(119, 'HCONRES64')).toBe('congress:119:hconres:64');
    expect(measureKeyFromBillNumber(119, 'SCONRES5')).toBe('congress:119:sconres:5');
    expect(measureKeyFromBillNumber(119, 'S0012')).toBe('congress:119:s:12');
    expect(measureKeyFromBillNumber(119, 'PN1234')).toBeNull();
    expect(measureKeyFromBillNumber(119, null)).toBeNull();
    expect(measureKeyFromBillNumber(119, '')).toBeNull();
    expect(measureKeyFromBillNumber(119, 'HAMDT12')).toBeNull();
    expect(measureKeyFromBillNumber(119, 'HR0')).toBeNull();
  });

  it('members carry bioguide ids and no name', async () => {
    const text = await sample('HS119_members.excerpt.csv');
    const members = parseMembers(text, await fieldsOf('voteview-members'));
    expect(members).toHaveLength(recordCount(text));
    const names = new Set(
      parse<Record<string, string>>(text, { columns: true }).map((row) => row['bioname']),
    );
    for (const member of members) {
      // The party code is read for party tallies only; never a name.
      expect(Object.keys(member).sort()).toEqual([
        'bioguideId',
        'chamber',
        'congress',
        'icpsr',
        'partyCode',
      ]);
      expect(Object.values(member).some((value) => names.has(value as string))).toBe(false);
    }
    expect(members.filter((member) => member.bioguideId !== null).length).toBeGreaterThan(500);
    expect(MEMBER_COLUMNS).not.toContain('bioname');
    expect(MEMBER_COLUMNS.filter((name) => name.startsWith('nominate'))).toEqual([]);
  });

  it('loadVoteview reads the three files through the fetcher', async () => {
    const files: Record<string, string> = {
      [voteviewUrl('rollcalls', 118)]: await sample('HS118_rollcalls.excerpt.csv'),
      [voteviewUrl('votes', 118)]: await sample('HS118_votes.excerpt.csv'),
      [voteviewUrl('members', 118)]: await sample('HS118_members.excerpt.csv'),
    };
    const bucket = createMemoryBucket();
    const { fetcher, transport } = await makeFetcher({
      bucket,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        const body = files[url.href];
        return body === undefined
          ? { status: 404, body: 'none' }
          : { status: 200, headers: { 'content-type': 'text/csv' }, body };
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const congress = await loadVoteview(ctx, 118, await loadSources());
    expect(congress.edition).toBe('118-2026-11-30');
    expect(congress.rollCalls).toHaveLength(3);
    expect(congress.votes.length).toBeGreaterThan(900);
    expect(congress.members.length).toBeGreaterThan(500);
    expect(transport.pages().every((req) => req.host === 'voteview.com')).toBe(true);
    expect(
      bucket.keys().filter((key) => key.startsWith('datasets/voteview-rollcalls/118-2026-11-30/')),
    ).toEqual([
      'datasets/voteview-rollcalls/118-2026-11-30/HS118_rollcalls.csv',
      'datasets/voteview-rollcalls/118-2026-11-30/_edition.json',
    ]);
  });

  it('a file the fetcher cannot get fails the dataset by id', async () => {
    const { fetcher, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 500, body: 'down' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    await expect(loadVoteview(ctx, 119, await loadSources())).rejects.toMatchObject({
      name: 'DatasetUnavailableError',
      dataset: 'voteview-rollcalls',
    });
  });

  it('cast codes', async () => {
    const expected: Record<number, string | null> = {
      0: null,
      1: 'yes',
      2: 'not_voting',
      3: 'not_voting',
      4: 'not_voting',
      5: 'not_voting',
      6: 'no',
      7: 'present',
      8: 'present',
      9: 'not_voting',
      10: null,
    };
    for (const [code, option] of Object.entries(expected)) {
      expect(castOption(Number(code))).toBe(option);
    }
    const fields = await fieldsOf('voteview-votes');
    const counts = emptyVoteviewCounts();
    const csv = `${fields.join(',')}\n119,House,683,400001,0,1\n119,House,683,400002,10,1\n`;
    expect(parseVotes(csv, fields, counts)).toEqual([]);
    // Code 0 is no member and makes no row; code 10 is outside PC12B-35 and counted.
    expect(counts.bad_cast_code).toBe(1);
  });

  it('paired yea is not voting', async () => {
    // No row of the 118th or 119th files carries a paired or announced code (2 to 5), so a saved
    // House roll 323 row is given code 2 here.
    const fields = await fieldsOf('voteview-votes');
    const lines = (await sample('HS119_votes.excerpt.csv')).split('\n');
    const row = lines.find((line) => line.startsWith('119,House,683,')) ?? '';
    const cells = row.split(',');
    cells[4] = '2';
    const votes = parseVotes(`${lines[0] ?? ''}\n${cells.join(',')}\n`, fields);
    expect(votes).toHaveLength(1);
    expect(votes[0]?.option).toBe('not_voting');
  });

  it('header gate', async () => {
    const fields = await fieldsOf('voteview-rollcalls');
    const text = await sample('HS119_rollcalls.excerpt.csv');
    const renamed = text.replace('vote_question', 'vote_questions');
    const error = (() => {
      try {
        parseRollcalls(renamed, fields);
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(VoteviewHeaderError);
    expect((error as VoteviewHeaderError).column).toBe('vote_questions');
    expect((error as VoteviewHeaderError).code).toBe('voteview_header');
  });

  it('icpsr to bioguide', async () => {
    for (const congress of [118, 119]) {
      const members = parseMembers(
        await sample(`HS${String(congress)}_members.excerpt.csv`),
        await fieldsOf('voteview-members'),
      );
      const byKey = new Map(members.map((m) => [`${m.chamber}|${String(m.icpsr)}`, m]));
      const president = new Set(
        members.filter((m) => m.chamber === 'President').map((m) => m.icpsr),
      );
      const votes = parseVotes(
        await sample(`HS${String(congress)}_votes.excerpt.csv`),
        await fieldsOf('voteview-votes'),
      );
      // The excerpts carry no President row; the President's positions (icpsr 99912 and 99913
      // in these files) are the votes the stage skips with that row.
      const unmatched = votes.filter((vote) => !byKey.has(`${vote.chamber}|${String(vote.icpsr)}`));
      expect(new Set(unmatched.map((vote) => vote.icpsr)).size).toBeLessThanOrEqual(1);
      expect(unmatched.every((vote) => vote.icpsr >= 99_900)).toBe(true);
      expect(president.size).toBe(0);
      for (const vote of votes.filter((v) => v.icpsr < 99_900)) {
        expect(byKey.get(`${vote.chamber}|${String(vote.icpsr)}`)?.bioguideId).toMatch(
          /^[A-Z]\d{6}$/,
        );
      }
    }
    // A President row parses with its own chamber, which the stage skips.
    const fields = await fieldsOf('voteview-members');
    const header = (await sample('HS119_members.excerpt.csv')).split('\n')[0] ?? '';
    const president = fields.map((name) =>
      name === 'chamber'
        ? 'President'
        : name === 'congress'
          ? '119'
          : name === 'icpsr'
            ? '99912'
            : name === 'party_code'
              ? '200'
              : '',
    );
    const parsed = parseMembers(`${header}\n${president.join(',')}\n`, fields);
    expect(parsed.map((member) => member.chamber)).toEqual(['President']);
  });

  it('keys use the clerk roll number and session', async () => {
    const rows = parseRollcalls(
      await sample('HS119_rollcalls.excerpt.csv'),
      await fieldsOf('voteview-rollcalls'),
    );
    const roll = rows.find((row) => row.chamber === 'House' && row.rollnumber === 683);
    expect(roll?.rollCallKey).toBe('house:119:2:323');
    expect(roll?.clerkRollnumber).not.toBe(roll?.rollnumber);
  });

  it('congresses in window', () => {
    // The window opens with the 115th Congress, in session on 2017-01-03 (D-1024).
    expect(RECORDS_FIRST_CONGRESS).toBe(115);
    expect(congressesInWindow('2026-12-14')).toEqual([115, 116, 117, 118, 119]);
    expect(congressesInWindow('2026-11-16')).toEqual([115, 116, 117, 118, 119]);
    expect(congressesInWindow('2027-01-02')).toEqual([115, 116, 117, 118, 119]);
    expect(congressesInWindow('2027-01-03')).toEqual([115, 116, 117, 118, 119, 120]);
    expect(congressesInWindow('2017-01-03')).toEqual([115]);
    expect(currentCongress('2017-01-03')).toBe(115);
    expect(currentCongress('2017-01-02')).toBe(114);
    expect(currentCongress('2023-01-03')).toBe(118);
    expect(currentCongress('2023-01-02')).toBe(117);
  });

  it('missing newest Congress is empty', async () => {
    const bucket = createMemoryBucket();
    const { fetcher, transport } = await makeFetcher({
      bucket,
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 404, body: 'none' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00.000Z') });
    const files = await readVoteviewCongress(ctx, 120, await loadSources(), true);
    expect(files).toEqual({ kind: 'empty', congress: 120 });
    expect(bucket.keys().filter((key) => key.startsWith('datasets/'))).toEqual([]);
    expect(transport.pages().filter((req) => req.path !== '/robots.txt')).toHaveLength(1);
    // Any other Congress's 404 fails the dataset.
    await expect(readVoteviewCongress(ctx, 119, await loadSources(), false)).rejects.toMatchObject({
      name: 'DatasetUnavailableError',
      dataset: 'voteview-rollcalls',
    });
  });

  it('newest Congress treats missing votes or members file as empty while rollcalls exists', async () => {
    const rollcallsBody = await sample('HS119_rollcalls.excerpt.csv');
    const votesBody = await sample('HS119_votes.excerpt.csv');
    const sources = await loadSources();

    // Roll calls present (200), votes missing (404) -> empty when mayBeEmpty, error otherwise.
    {
      const bucket = createMemoryBucket();
      const { fetcher } = await makeFetcher({
        bucket,
        handler: (_req, url) => {
          if (url.pathname === '/robots.txt') return robotsAnswer(url);
          if (url.href === voteviewUrl('rollcalls', 120)) {
            return { status: 200, headers: { 'content-type': 'text/csv' }, body: rollcallsBody };
          }
          return { status: 404, body: 'none' };
        },
      });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00.000Z') });
      expect(await readVoteviewCongress(ctx, 120, sources, true)).toEqual({
        kind: 'empty',
        congress: 120,
      });
      await expect(readVoteviewCongress(ctx, 120, sources, false)).rejects.toMatchObject({
        name: 'DatasetUnavailableError',
        dataset: 'voteview-votes',
      });
    }

    // Roll calls and votes present (200), members missing (404) -> empty when mayBeEmpty, error otherwise.
    {
      const bucket = createMemoryBucket();
      const { fetcher } = await makeFetcher({
        bucket,
        handler: (_req, url) => {
          if (url.pathname === '/robots.txt') return robotsAnswer(url);
          if (url.href === voteviewUrl('rollcalls', 120)) {
            return { status: 200, headers: { 'content-type': 'text/csv' }, body: rollcallsBody };
          }
          if (url.href === voteviewUrl('votes', 120)) {
            return { status: 200, headers: { 'content-type': 'text/csv' }, body: votesBody };
          }
          return { status: 404, body: 'none' };
        },
      });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00.000Z') });
      expect(await readVoteviewCongress(ctx, 120, sources, true)).toEqual({
        kind: 'empty',
        congress: 120,
      });
      await expect(readVoteviewCongress(ctx, 120, sources, false)).rejects.toMatchObject({
        name: 'DatasetUnavailableError',
        dataset: 'voteview-members',
      });
    }
  });

  it('downloads conditionally and names the edition by Last-Modified', async () => {
    const body = await sample('HS118_rollcalls.excerpt.csv');
    let answered = 0;
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket,
      handler: (req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        answered += 1;
        if (req.headers['If-Modified-Since'] === 'Sun, 15 Nov 2026 08:00:00 GMT') {
          return { status: 304, body: '' };
        }
        return {
          status: 200,
          headers: {
            'content-type': 'text/csv',
            'last-modified': 'Sun, 15 Nov 2026 08:00:00 GMT',
          },
          body,
        };
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const first = await downloadVoteview(ctx, 'rollcalls', 118);
    expect(first).toEqual({
      kind: 'ok',
      key: 'datasets/voteview-rollcalls/2026-11-15/HS118_rollcalls.csv',
      edition: '2026-11-15',
      fresh: true,
    });
    const later = fixtureContext({ bucket, fetcher, now: new Date('2026-12-01T12:00:00.000Z') });
    const second = await downloadVoteview(later, 'rollcalls', 118);
    expect(second).toMatchObject({ kind: 'ok', edition: '2026-11-15', fresh: false });
    expect(answered).toBe(2);
    expect(bucket.keys().filter((key) => key.includes('.part-'))).toEqual([]);
  });

  it('no street address in any output row', async () => {
    const out = JSON.stringify([
      parseMembers(await sample('HS119_members.excerpt.csv'), await fieldsOf('voteview-members')),
      parseRollcalls(
        await sample('HS119_rollcalls.excerpt.csv'),
        await fieldsOf('voteview-rollcalls'),
      ),
    ]);
    expect(out).not.toMatch(/address|\b\d+ [A-Z][a-z]+ (St|Street|Ave|Avenue|Rd|Road)\b/);
  });

  it('the recorded header of each file is the saved header', async () => {
    for (const [name, id] of [
      ['HS119_rollcalls.excerpt.csv', 'voteview-rollcalls'],
      ['HS119_votes.excerpt.csv', 'voteview-votes'],
      ['HS119_members.excerpt.csv', 'voteview-members'],
    ] as const) {
      const header = (await readFile(join(DIR, name), 'utf8')).split('\n')[0]?.split(',');
      expect(await fieldsOf(id)).toEqual(header);
    }
  });

  it("the 115th Congress's files carry the recorded headers and parse", async () => {
    const history = join(import.meta.dirname, '..', 'records', '__fixtures__', 'history');
    const text = async (name: string) =>
      Buffer.from((await readSavedSample(join(history, name))).bytes).toString('utf8');
    const counts = emptyVoteviewCounts();
    const rollCalls = parseRollcalls(
      await text('HS115_rollcalls.excerpt.csv'),
      await fieldsOf('voteview-rollcalls'),
      counts,
    );
    expect(rollCalls.map((row) => [row.rollCallKey, row.date, row.measureKey])).toEqual([
      ['house:115:1:8', '2017-01-04', 'congress:115:hr:21'],
      ['senate:115:1:179', '2017-07-28', 'congress:115:hr:1628'],
    ]);
    const votes = parseVotes(
      await text('HS115_votes.excerpt.csv'),
      await fieldsOf('voteview-votes'),
      counts,
    );
    const members = parseMembers(
      await text('HS115_members.excerpt.csv'),
      await fieldsOf('voteview-members'),
      counts,
    );
    // This file writes its whole numbers as `200.0`; they read as whole numbers.
    expect(members.find((member) => member.icpsr === 15039)).toEqual({
      congress: 115,
      chamber: 'Senate',
      icpsr: 15039,
      bioguideId: 'M000303',
      partyCode: 200,
    });
    // The President's positions are listed under the Senate's roll call; the stage skips them.
    const president = new Set(
      members.filter((member) => member.chamber === 'President').map((member) => member.icpsr),
    );
    expect(president.size).toBe(1);
    const senate = votes.filter((vote) => vote.chamber === 'Senate' && !president.has(vote.icpsr));
    expect(senate.filter((vote) => vote.option === 'yes')).toHaveLength(49);
    expect(senate.filter((vote) => vote.option === 'no')).toHaveLength(51);
    expect(counts).toEqual(emptyVoteviewCounts());
  });
});
