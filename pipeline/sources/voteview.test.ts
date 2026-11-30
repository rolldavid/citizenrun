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
  VoteviewHeaderError,
  emptyVoteviewCounts,
  loadVoteview,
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
      expect(Object.keys(member).sort()).toEqual(['bioguideId', 'chamber', 'congress', 'icpsr']);
      expect(Object.values(member).some((value) => names.has(value as string))).toBe(false);
    }
    expect(members.filter((member) => member.bioguideId !== null).length).toBeGreaterThan(500);
    expect(MEMBER_COLUMNS).not.toContain('bioname');
    expect(MEMBER_COLUMNS).not.toContain('party_code');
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
});
