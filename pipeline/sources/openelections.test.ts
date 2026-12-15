import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PartyAliases } from '../lib/party.ts';
import { scriptedFetcher, scriptedRun, testContext } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import {
  OPENELECTIONS_CREDIT,
  OpenElectionsHeaderError,
  coverKey,
  districtKey,
  editionOf,
  headCommitUrl,
  loadOpenElectionsState,
  medslCoverKeys,
  medslOffice,
  officeMapIndex,
  parseFileName,
  pinKey,
  pinRepository,
  rawFileUrl,
  readFileContests,
  repositoryUrl,
  resultCoverKeys,
  selectFiles,
  selectUncovered,
  storeIdOf,
  treeUrl,
} from './openelections.ts';
import type { OpenElectionsContest, OpenElectionsFile, ReadContext } from './openelections.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'openelections');
const PRIMARY_PRECINCT = join(FIXTURES, 'zz-20180515__zz__primary__precinct.csv');
const PRIMARY_COUNTY = join(FIXTURES, 'zz-20180612__zz__primary__county.csv');
const SHA = 'a'.repeat(40);
const NEXT_SHA = 'b'.repeat(40);
const TODAY = new Date('2026-11-26T12:00:00.000Z');
const NEXT_DAY = new Date('2026-11-27T12:00:00.000Z');

const PARTIES: PartyAliases = {
  aliases: { democratic: ['dem', 'democrat', 'democratic'], republican: ['rep', 'republican'] },
  nonpartisan: ['nonpartisan'],
};
const OFFICE_MAP = officeMapIndex([
  { state: 'ZZ', office: 'STATE SENATE', office_type_id: 'state-senate' },
  { state: 'ZZ', office: 'GOVERNOR', office_type_id: 'governor' },
]);

function readContext(sourceUrl: string): ReadContext {
  return { state: 'ZZ', commit: SHA, sourceUrl, officeMap: OFFICE_MAP, parties: PARTIES };
}

function fileOf(path: string): OpenElectionsFile {
  const file = parseFileName(path);
  if (file === null) throw new Error(`not a file name: ${path}`);
  return file;
}

function json(value: unknown): Answer {
  return { kind: 'body', contentType: 'application/json', body: JSON.stringify(value) };
}

const TREE = [
  { path: '2016/20160607__zz__primary__precinct.csv', type: 'blob', size: 10 },
  { path: '2018', type: 'tree' },
  { path: '2018/20180515__zz__primary__county.csv', type: 'blob', size: 10 },
  { path: '2018/20180515__zz__primary__precinct.csv', type: 'blob', size: 20 },
  { path: '2018/20180612__zz__primary__county.csv', type: 'blob', size: 30 },
  { path: '2018/20181106__zz__general__precinct.csv', type: 'blob', size: 40 },
  { path: '2018/counties/20180515__zz__primary__fixture__precinct.csv', type: 'blob', size: 5 },
  { path: 'README.md', type: 'blob', size: 1 },
];

/** A GitHub holding the ZZ repository at `sha` with the two fixture files. */
async function world(sha = SHA): Promise<(url: string) => Answer | undefined> {
  const precinct = await readFile(PRIMARY_PRECINCT);
  const county = await readFile(PRIMARY_COUNTY);
  return (url) => {
    if (url === headCommitUrl('ZZ'))
      return json({ sha, commit: { tree: { sha: 'c'.repeat(40) } } });
    if (url === treeUrl('ZZ', sha))
      return json({ sha: 'c'.repeat(40), truncated: false, tree: TREE });
    if (url === rawFileUrl('ZZ', sha, '2018/20180515__zz__primary__precinct.csv')) {
      return {
        kind: 'body',
        contentType: 'text/plain; charset=utf-8',
        body: precinct,
        etag: '"p"',
      };
    }
    if (url === rawFileUrl('ZZ', sha, '2018/20180612__zz__primary__county.csv')) {
      return { kind: 'body', contentType: 'text/plain; charset=utf-8', body: county, etag: '"c"' };
    }
    return undefined;
  };
}

describe('file names', () => {
  it('reads the statewide files of the name rule and their election kind', () => {
    expect(parseFileName('2018/20180515__pa__primary__precinct.csv')).toMatchObject({
      name: '20180515__pa__primary__precinct.csv',
      date: '2018-05-15',
      state: 'PA',
      kind: 'primary',
      level: 'precinct',
    });
    expect(parseFileName('20180626__sc__primary__runoff__county.csv')?.kind).toBe('primary_runoff');
    expect(parseFileName('20181204__ga__general__runoff__precinct.csv')?.kind).toBe(
      'general_runoff',
    );
    expect(parseFileName('20180313__pa__special__general__precinct.csv')?.kind).toBe('special');
  });

  it('refuses a county own file, another layout and an impossible date', () => {
    expect(parseFileName('20180515__pa__primary__adams__precinct.csv')).toBeNull();
    expect(parseFileName('20180515__pa__primary__ward.csv')).toBeNull();
    expect(parseFileName('20180231__pa__primary__precinct.csv')).toBeNull();
    expect(parseFileName('2018-05-15__pa__primary__precinct.csv')).toBeNull();
  });

  it('takes the precinct file, else the county file, of each primary, runoff and special from 2018', () => {
    const listed = TREE.filter((entry) => entry.type === 'blob').map((entry) => ({
      path: entry.path,
      size: entry.size ?? null,
    }));
    const { files, counts } = selectFiles(
      [...listed, { path: '2020/20200303__yy__primary__precinct.csv', size: 1 }],
      'ZZ',
      { fromYear: 2018, today: '2026-11-26' },
    );
    expect(files.map((file) => file.path)).toEqual([
      '2018/20180515__zz__primary__precinct.csv',
      '2018/20180612__zz__primary__county.csv',
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      name_out_of_range: 1,
      county_file_unread: 1,
      general_left_to_medsl: 1,
      name_other: 1,
      name_other_state: 1,
    });
  });

  it('reads no file dated after the run day', () => {
    const { files } = selectFiles([{ path: '20270302__zz__primary__county.csv', size: 1 }], 'ZZ', {
      fromYear: 2018,
      today: '2026-11-26',
    });
    expect(files).toEqual([]);
  });
});

describe('a file to contests', () => {
  it('a 2018 primary file gives one contest with its candidates totals, uncertified', async () => {
    const file = fileOf('2018/20180515__zz__primary__precinct.csv');
    const read = await readFileContests(
      createReadStream(PRIMARY_PRECINCT),
      file,
      readContext('https://raw.example.test/zz.csv'),
    );
    expect(read.contests).toHaveLength(1);
    const [contest] = read.contests;
    expect(contest).toMatchObject({
      state: 'ZZ',
      date: '2018-05-15',
      kind: 'primary',
      electionType: 'primary',
      office: 'STATE SENATE',
      dataverse: 'STATE',
      officeTypeId: 'state-senate',
      district: '7',
      partyKey: 'democratic',
      certified: false,
      derivable: false,
      credit: OPENELECTIONS_CREDIT,
      sourceUrl: 'https://raw.example.test/zz.csv',
      commit: SHA,
    });
    expect(contest?.tally).toEqual({
      contestName: 'State Senate',
      jurisdictionText: 'Fixture County',
      districtText: '7',
      partyText: 'DEM',
      electionLabel: 'primary',
      magnitude: null,
      candidates: [
        // 210 + (95 + 5): a row without a `votes` cell has the sum of its vote modes.
        { name: 'Fixture Alpha', partyText: 'DEM', votes: 310, writeIn: false },
        { name: 'Fixture Bravo', partyText: 'DEM', votes: 270, writeIn: false },
        { name: 'Fixture Charlie', partyText: 'DEM', votes: 3, writeIn: true },
      ],
      writeInTotal: 4,
    });
    expect(Object.fromEntries(read.counts)).toEqual({
      rows: 10,
      not_contest: 2,
      not_candidate: 1,
      bad_votes: 1,
    });
    expect(read.unmapped.size).toBe(0);
    expect(read.otherColumns).toEqual([]);
  });

  it('keeps each party primary apart, maps federal offices and reports the unmapped strings', async () => {
    const read = await readFileContests(
      createReadStream(PRIMARY_COUNTY),
      fileOf('20180612__zz__primary__county.csv'),
      readContext('https://raw.example.test/zz-county.csv'),
    );
    expect(
      read.contests.map((c) => [c.office, c.district, c.partyKey, c.officeTypeId, c.dataverse]),
    ).toEqual([
      ['COUNTY COMMISSIONER', '3', 'democratic', null, 'STATE'],
      ['GOVERNOR', '', 'democratic', 'governor', 'STATE'],
      ['STATE SENATE', '7', 'republican', 'state-senate', 'STATE'],
      ['US HOUSE', '2', 'republican', 'us-house', 'HOUSE'],
    ]);
    const governor = read.contests.find((c) => c.office === 'GOVERNOR');
    // Two counties: the contest is in no one jurisdiction.
    expect(governor?.tally.jurisdictionText).toBeNull();
    expect(governor?.tally.candidates.map((c) => c.votes)).toEqual([800, 700]);
    expect([...read.unmapped.values()]).toEqual([
      { office: 'County Commissioner', rows: 1, contests: 1 },
    ]);
    expect(read.counts.get('bad_votes')).toBe(1);
  });

  it('refuses a file without a votes column', async () => {
    await expect(
      readFileContests(
        ['county,office,district,party,candidate\nFixture County,Governor,,DEM,Fixture Alpha\n'],
        fileOf('20180612__zz__primary__county.csv'),
        readContext('https://raw.example.test/zz.csv'),
      ),
    ).rejects.toBeInstanceOf(OpenElectionsHeaderError);
  });

  it('spells offices as MEDSL does and compares districts by number', () => {
    expect(medslOffice('U.S. House')).toBe('US HOUSE');
    expect(medslOffice('President')).toBe('US PRESIDENT');
    expect(medslOffice(' State  Senate ')).toBe('STATE SENATE');
    expect(districtKey('007')).toBe('7');
    expect(districtKey('AT-LARGE')).toBe('');
    expect(districtKey('000')).toBe('');
  });
});

describe('a state at the pinned commit', () => {
  it('lists the repository at the run day head, records the pin and reads each file at that commit', async () => {
    const run = scriptedRun(await world(), TODAY);
    const read = await loadOpenElectionsState(run.ctx, 'ZZ', {
      officeMap: OFFICE_MAP,
      parties: PARTIES,
    });
    if (read.status !== 'ok') throw new Error(read.status);
    expect(read.commit).toBe(SHA);
    expect(read.pinnedOn).toBe('2026-11-26');
    expect(read.stale).toBe(false);
    expect(read.sourceUrl).toBe(repositoryUrl('ZZ', SHA));
    expect(read.files).toEqual([
      { name: '20180515__zz__primary__precinct.csv', status: 'read', detail: null },
      { name: '20180612__zz__primary__county.csv', status: 'read', detail: null },
    ]);
    expect(read.contests).toHaveLength(5);
    expect(new Set(read.contests.map((c) => `${String(c.certified)}|${c.credit}`))).toEqual(
      new Set(['false|OpenElections']),
    );
    expect(read.contests[0]?.sourceUrl).toBe(
      rawFileUrl('ZZ', SHA, '2018/20180515__zz__primary__precinct.csv'),
    );
    expect(read.unmapped).toEqual([{ office: 'County Commissioner', rows: 1, contests: 1 }]);
    expect(read.counts.get('file_read')).toBe(2);
    expect(read.counts.get('contests')).toBe(5);
    // Every data request is pinned to the commit; only the head and the listing ask the API.
    const urls = run.fetcher.requests.map((request) => request.url);
    expect(urls).toEqual([
      headCommitUrl('ZZ'),
      treeUrl('ZZ', SHA),
      rawFileUrl('ZZ', SHA, '2018/20180515__zz__primary__precinct.csv'),
      rawFileUrl('ZZ', SHA, '2018/20180612__zz__primary__county.csv'),
    ]);
    const pin = await run.bucket.getBytes(pinKey('ZZ'));
    expect(JSON.parse(Buffer.from(pin ?? new Uint8Array()).toString('utf8'))).toMatchObject({
      state: 'ZZ',
      repository: 'openelections/openelections-data-zz',
      commit: SHA,
      pinned_on: '2026-11-26',
      checked_on: '2026-11-26',
      truncated: false,
    });

    // The pin and the files are stored under the state's own dataset id (D-1030), the files in
    // the edition of the pin's day and commit.
    const stored: string[] = [];
    for await (const object of run.bucket.list('datasets/')) stored.push(object.key);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.filter((key) => !key.startsWith('datasets/zz-openelections/'))).toEqual([]);
    expect(stored).toContain('datasets/zz-openelections/pins/zz.json');
    expect(stored).toContain(
      `datasets/zz-openelections/2026-11-26-${SHA}/20180515__zz__primary__precinct.csv`,
    );

    // A later run of the same day asks GitHub's API for nothing.
    const again = await pinRepository(run.ctx, 'ZZ');
    expect(again).toMatchObject({ status: 'ok', recorded: true, stale: false });
    expect(run.fetcher.requests).toHaveLength(4);
  });

  it("keys each state's store by the state, and sorts a newer pin's edition after an older one", () => {
    expect(storeIdOf('ZZ')).toBe('zz-openelections');
    expect(storeIdOf('YY')).not.toBe(storeIdOf('ZZ'));
    expect(pinKey('ZZ')).toBe('datasets/zz-openelections/pins/zz.json');
    expect(() => storeIdOf('zz')).toThrow();
    // A newer pin of a lower commit still sorts last, before only the pins edition.
    const older = editionOf({ pinned_on: '2026-11-26', commit: 'f'.repeat(40) });
    const newer = editionOf({ pinned_on: '2026-11-28', commit: '0'.repeat(40) });
    expect([newer, 'pins', older].sort()).toEqual([older, newer, 'pins']);
  });

  it('a file that cannot be had is listed and the others are read', async () => {
    const base = await world();
    const run = scriptedRun(
      (url) =>
        url === rawFileUrl('ZZ', SHA, '2018/20180612__zz__primary__county.csv')
          ? { kind: 'error', status: 500, reason: 'http_status' }
          : base(url),
      TODAY,
    );
    const read = await loadOpenElectionsState(run.ctx, 'ZZ', {
      officeMap: OFFICE_MAP,
      parties: PARTIES,
    });
    if (read.status !== 'ok') throw new Error(read.status);
    expect(read.files[1]).toEqual({
      name: '20180612__zz__primary__county.csv',
      status: 'failed',
      detail: 'http_status',
    });
    expect(read.contests).toHaveLength(1);
  });

  it('asks for no listing when the head has not moved, and lists again when it has', async () => {
    const run = scriptedRun(await world(), TODAY);
    await pinRepository(run.ctx, 'ZZ');
    const sameHead = scriptedFetcher(run.bucket, await world());
    const kept = await pinRepository(testContext(run.bucket, sameHead, NEXT_DAY), 'ZZ');
    expect(kept).toMatchObject({ status: 'ok', stale: false, recorded: false });
    if (kept.status !== 'ok') throw new Error(kept.status);
    expect(kept.pin).toMatchObject({
      commit: SHA,
      pinned_on: '2026-11-26',
      checked_on: '2026-11-27',
    });
    expect(sameHead.requests.map((request) => request.url)).toEqual([headCommitUrl('ZZ')]);

    const moved = scriptedFetcher(run.bucket, await world(NEXT_SHA));
    const later = new Date('2026-11-28T12:00:00.000Z');
    const repinned = await pinRepository(testContext(run.bucket, moved, later), 'ZZ');
    if (repinned.status !== 'ok') throw new Error(repinned.status);
    expect(repinned.pin).toMatchObject({ commit: NEXT_SHA, pinned_on: '2026-11-28' });
    expect(moved.requests.map((request) => request.url)).toEqual([
      headCommitUrl('ZZ'),
      treeUrl('ZZ', NEXT_SHA),
    ]);
  });

  it('reads the earlier pin when the head cannot be had, and nothing without one', async () => {
    const refused = (): Answer => ({ kind: 'error', status: 403, reason: 'http_status' });
    const none = scriptedRun(refused, TODAY);
    expect(await pinRepository(none.ctx, 'ZZ')).toEqual({
      status: 'failed',
      detail: 'http_status',
    });

    const run = scriptedRun(await world(), TODAY);
    await pinRepository(run.ctx, 'ZZ');
    const stale = await pinRepository(
      testContext(run.bucket, scriptedFetcher(run.bucket, refused), NEXT_DAY),
      'ZZ',
    );
    expect(stale).toMatchObject({ status: 'ok', stale: true });
  });

  it('a state with no repository is not_found', async () => {
    const run = scriptedRun(() => undefined, TODAY);
    expect(
      await loadOpenElectionsState(run.ctx, 'ZZ', { officeMap: OFFICE_MAP, parties: PARTIES }),
    ).toEqual({ status: 'not_found', state: 'ZZ', detail: 'http_status' });
  });
});

describe('precedence', () => {
  async function countyContests(): Promise<OpenElectionsContest[]> {
    const read = await readFileContests(
      createReadStream(PRIMARY_COUNTY),
      fileOf('20180612__zz__primary__county.csv'),
      readContext('https://raw.example.test/zz-county.csv'),
    );
    return read.contests;
  }

  /** A fixture resolver: the governor and the state senate seats reach offices. */
  function officeKeyOf(contest: OpenElectionsContest): string | null {
    if (contest.officeTypeId === 'governor') return 'zz-governor';
    if (contest.officeTypeId === 'state-senate') {
      return `zz-state-senate-district-${districtKey(contest.district)}`;
    }
    return null;
  }

  it('a contest an official archive or MEDSL covers is skipped', async () => {
    const contests = await countyContests();
    const medsl = medslCoverKeys([
      // MEDSL writes the district with leading zeros.
      { date: '2018-06-12', office: 'US HOUSE', district: '002' },
      // Another date covers nothing here.
      { date: '2018-11-06', office: 'STATE SENATE', district: '007' },
    ]);
    const results = resultCoverKeys([
      { office_key: 'zz-governor', election_date: '2018-06-12' },
      { office_key: 'zz-state-senate-district-7', election_date: '2018-11-06' },
    ]);
    const { kept, skipped } = selectUncovered(contests, { medsl, results, officeKeyOf });
    expect(kept.map((c) => c.office)).toEqual(['COUNTY COMMISSIONER', 'STATE SENATE']);
    expect(skipped).toEqual({ medsl: 1, official: 1 });
  });

  it('nothing covered keeps every contest', async () => {
    const contests = await countyContests();
    const { kept, skipped } = selectUncovered(contests, {
      medsl: new Set(),
      results: new Set(),
      officeKeyOf,
    });
    expect(kept).toHaveLength(contests.length);
    expect(skipped).toEqual({ medsl: 0, official: 0 });
    expect(coverKey({ date: '2018-06-12', office: 'U.S. House', district: '2' })).toBe(
      '2018-06-12|US HOUSE|2',
    );
  });
});
