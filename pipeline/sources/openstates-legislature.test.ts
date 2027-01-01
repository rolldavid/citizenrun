import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildTarGz,
  s09Context,
  scriptFetcher,
  zzExecutiveYaml,
} from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  LEGISLATURE_PATH,
  OPENSTATES_PEOPLE_COMMIT_URL,
  OPENSTATES_PEOPLE_TARBALL,
  SETTINGS_PATH,
} from './openstates-executive.ts';
import { PeopleRevisionUnavailable } from './openstates-executive.ts';
import {
  legislatorTerms,
  loadLegislature,
  parseLegislator,
  parseOpenStatesSettingsVacancies,
} from './openstates-legislature.ts';
import type { LegislatorRoles } from './openstates-legislature.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'openstates-legislature');
/** Upper 33 since 2019 after a House seat until 2019. */
const SWITCHED = '91615553-5509-4625-ab20-7a81896438e0';
/** Upper 46 from 2011, a new role in the same seat in 2013. */
const RUN = '5397305f-16ba-460d-aa16-3bee6185299b';
/** Lower 80 until 2018-12-31, again from 2021. */
const RETURNED = '4f490403-b729-4f33-b3ba-5417db20cb0b';
const TODAY = '2026-12-04';
const COMMIT = '6c96e49451833e745fb4f529bb631fa04ae1148a';
const ROOT = `people-${COMMIT}`;

async function savedText(id: string): Promise<string> {
  return new TextDecoder('utf-8').decode(
    (await readSavedSample(join(FIXTURES, `${id}.yml`))).bytes,
  );
}

async function saved(id: string): Promise<LegislatorRoles> {
  const person = parseLegislator(await savedText(id), 'nc');
  if (person === null) {
    throw new Error(`the saved file ${id} does not parse`);
  }
  return person;
}

describe('parseLegislator', () => {
  it('reads the id, role keys, otherNames and links of a saved file', async () => {
    expect(await saved(SWITCHED)).toEqual({
      id: `ocd-person/${SWITCHED}`,
      state: 'NC',
      roles: [
        { type: 'upper', district: '33', startDate: '2019-01-01', endDate: null },
        { type: 'lower', district: '76', startDate: '2013-01-01', endDate: '2019-01-01' },
      ],
      otherNames: [],
      links: [],
    });
  });

  it('a file that does not parse or match is null', () => {
    expect(parseLegislator('id: [unclosed\n', 'zz')).toBeNull();
    expect(parseLegislator('id: not-an-ocd-id\nroles: []\n', 'zz')).toBeNull();
    expect(
      parseLegislator(
        [
          'id: ocd-person/00000000-0000-4000-8000-000000000099',
          'roles:',
          '  - type: lower',
          '    district: "1"',
          '    end_date: "2020-13"',
        ].join('\n'),
        'zz',
      ),
    ).toBeNull();
    expect(
      parseLegislator(
        [
          'id: ocd-person/00000000-0000-4000-8000-000000000099',
          'roles:',
          '  - type: lower',
          '    district: "1"',
          '    end_date: "2020-02-30"',
        ].join('\n'),
        'zz',
      ),
    ).toBeNull();
  });

  it('accepts OpenStates partial YYYY-MM and YYYY role dates without treating past resigned roles as current', () => {
    const yaml = [
      'id: ocd-person/00000000-0000-4000-8000-000000000077',
      'roles:',
      '  - type: upper',
      '    district: "22"',
      '    start_date: "2023-01-02"',
      '  - type: lower',
      '    district: "45"',
      '    start_date: "2019-01-07"',
      '    end_date: "2020-09"',
      '  - type: mayor',
      '    start_date: "2016-05"',
      '    end_date: 2018',
    ].join('\n');
    const parsed = parseLegislator(yaml, 'mt');
    expect(parsed).toEqual({
      id: 'ocd-person/00000000-0000-4000-8000-000000000077',
      state: 'MT',
      roles: [
        { type: 'upper', district: '22', startDate: '2023-01-02', endDate: null },
        {
          type: 'lower',
          district: '45',
          startDate: '2019-01-07',
          endDate: null,
          partialEndDate: '2020-09',
        },
        {
          type: 'mayor',
          district: null,
          startDate: null,
          endDate: null,
          partialStartDate: '2016-05',
          partialEndDate: '2018',
        },
      ],
      otherNames: [],
      links: [],
    });
    if (parsed === null) throw new Error('expected parsed');
    // Current upper role is found; historical partial-end-date lower role is strictly NOT current.
    expect(legislatorTerms(parsed, 'upper', '22', TODAY)).toEqual({
      since: '2023-01-02',
      termEnd: null,
      currentStart: '2023-01-02',
    });
    expect(legislatorTerms(parsed, 'lower', '45', TODAY)).toBeNull();
  });
});

describe('legislatorTerms', () => {
  it('a chamber switch breaks the run', async () => {
    expect(legislatorTerms(await saved(SWITCHED), 'upper', '33', TODAY)).toEqual({
      since: '2019-01-01',
      termEnd: null,
      currentStart: '2019-01-01',
    });
  });

  it('roles in the same seat with no gap make one run', async () => {
    expect(legislatorTerms(await saved(RUN), 'upper', '46', TODAY)?.since).toBe('2011-01-01');
  });

  it('a gap of two years breaks the run', async () => {
    expect(legislatorTerms(await saved(RETURNED), 'lower', '80', TODAY)?.since).toBe('2021-01-01');
  });

  it('a missing end_date gives termEnd null and a stated one gives it', async () => {
    expect(legislatorTerms(await saved(RUN), 'upper', '46', TODAY)?.termEnd).toBeNull();
    const ending: LegislatorRoles = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000011',
      state: 'ZZ',
      roles: [{ type: 'lower', district: '1', startDate: '2025-01-01', endDate: '2027-01-01' }],
    };
    expect(legislatorTerms(ending, 'lower', '1', TODAY)).toEqual({
      since: '2025-01-01',
      termEnd: '2027-01-01',
      currentStart: '2025-01-01',
    });
  });

  it('a seat the person holds no current role in gives null', async () => {
    const person = await saved(SWITCHED);
    expect(legislatorTerms(person, 'lower', '76', TODAY)).toBeNull();
    expect(legislatorTerms(person, 'upper', '34', TODAY)).toBeNull();
  });

  it('a run through a role with no start date leaves since null', () => {
    const person: LegislatorRoles = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000012',
      state: 'ZZ',
      roles: [
        { type: 'upper', district: '2', startDate: null, endDate: '2019-01-01' },
        { type: 'upper', district: '2', startDate: '2019-01-01', endDate: null },
      ],
    };
    expect(legislatorTerms(person, 'upper', '2', TODAY)?.since).toBeNull();
  });

  it('carries chamber service across a redistricting district change while keeping currentStart and termEnd on the current role', () => {
    const redistricted: LegislatorRoles = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000013',
      state: 'ZZ',
      roles: [
        { type: 'lower', district: '14', startDate: '2017-01-09', endDate: '2023-01-08' },
        { type: 'lower', district: '22', startDate: '2023-01-09', endDate: '2027-01-11' },
      ],
    };
    expect(legislatorTerms(redistricted, 'lower', '22', TODAY)).toEqual({
      since: '2017-01-09',
      termEnd: '2027-01-11',
      currentStart: '2023-01-09',
    });
  });

  it('leaves since null when an unbroken earlier district role in the same chamber has no start date', () => {
    const missingEarlierStart: LegislatorRoles = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000014',
      state: 'ZZ',
      roles: [
        { type: 'lower', district: '9', startDate: null, endDate: '2023-01-09' },
        { type: 'lower', district: '15', startDate: '2023-01-09', endDate: null },
      ],
    };
    expect(legislatorTerms(missingEarlierStart, 'lower', '15', TODAY)).toEqual({
      since: null,
      termEnd: null,
      currentStart: '2023-01-09',
    });
  });

  it('breaks the chamber run when a legislator leaves for more than 31 days and returns in a new district', () => {
    const gapReturn: LegislatorRoles = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000015',
      state: 'ZZ',
      roles: [
        { type: 'lower', district: '4', startDate: '2015-01-12', endDate: '2019-01-14' },
        { type: 'lower', district: '8', startDate: '2021-01-11', endDate: null },
      ],
    };
    expect(legislatorTerms(gapReturn, 'lower', '8', TODAY)).toEqual({
      since: '2021-01-11',
      termEnd: null,
      currentStart: '2021-01-11',
    });
  });
});

describe('loadLegislature', () => {
  it('reads the legislator files of the executives tarball and counts an unparseable one', async () => {
    const bucket = createMemoryBucket();
    const archive = buildTarGz(
      [
        {
          path: `${ROOT}/data/zz/executive/Fixture-Governor.yml`,
          body: zzExecutiveYaml({
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Fixture Governor Person',
            given: 'Fixture',
            family: 'Person',
            role: 'governor',
            start: '2025-01-01',
          }),
        },
        {
          path: `${ROOT}/data/nc/legislature/${SWITCHED}.yml`,
          body: await savedText(SWITCHED),
          pathBy: 'pax',
        },
        {
          path: `${ROOT}/data/nc/legislature/${RUN}.yml`,
          body: await savedText(RUN),
          pathBy: 'pax',
        },
        { path: `${ROOT}/data/zz/legislature/Fixture-Broken.yml`, body: 'id: [unclosed\n' },
      ],
      { comment: COMMIT },
    );
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      return req.url === OPENSTATES_PEOPLE_TARBALL
        ? { body: archive, contentType: 'application/x-gzip' }
        : undefined;
    });
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadLegislature(ctx);
    expect(loaded).toMatchObject({ edition: COMMIT, commit: COMMIT, invalid: 1 });
    expect([...loaded.people.keys()]).toEqual([`ocd-person/${SWITCHED}`, `ocd-person/${RUN}`]);
    expect(loaded.people.get(`ocd-person/${RUN}`)?.state).toBe('NC');
    await loadLegislature(ctx);
    expect(fetcher.requests).toHaveLength(2);
  });

  it('matches only legislature files', () => {
    expect(LEGISLATURE_PATH.test(`${ROOT}/data/nc/legislature/Fixture.yml`)).toBe(true);
    expect(LEGISLATURE_PATH.test(`${ROOT}/data/nc/executive/Fixture.yml`)).toBe(false);
    expect(LEGISLATURE_PATH.test(`${ROOT}/data/nc/legislature/sub/Fixture.yml`)).toBe(false);
    expect(SETTINGS_PATH.test(`${ROOT}/settings.yml`)).toBe(true);
    expect(SETTINGS_PATH.test(`${ROOT}/data/co/settings.yml`)).toBe(false);
  });

  it('reads archive root settings.yml vacancies from the same tarball with no extra request', async () => {
    const bucket = createMemoryBucket();
    const settingsYaml = [
      'ar:',
      '  vacancies:',
      '  - chamber: upper',
      "    district: '18'",
      '    vacant_until: 2027-01-05',
      'co:',
      '  vacancies: []',
      'ma:',
      '  vacancies:',
      '  - chamber: lower',
      '    district: 1st Franklin',
      '    vacant_until: 2027-01-06',
      'us:',
      '  vacancies:',
      '  - chamber: lower',
      '    district: CO-4',
      '    vacant_until: 2027-01-03',
      '  - chamber: lower',
      '    district: AK-AL',
      '    vacant_until: 2027-01-03',
    ].join('\n');
    const archive = buildTarGz(
      [
        {
          path: `${ROOT}/settings.yml`,
          body: settingsYaml,
        },
        {
          path: `${ROOT}/data/nc/legislature/${RUN}.yml`,
          body: await savedText(RUN),
          pathBy: 'pax',
        },
      ],
      { comment: COMMIT },
    );
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      return req.url === OPENSTATES_PEOPLE_TARBALL
        ? { body: archive, contentType: 'application/x-gzip' }
        : undefined;
    });
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadLegislature(ctx);
    expect(loaded.vacanciesInvalid).toBe(0);
    expect(loaded.vacancies).toEqual([
      {
        jurisdiction: 'US',
        state: 'AK',
        level: 'federal',
        chamber: 'lower',
        district: 'AK-AL',
        houseDistrictCode: '00',
        vacantUntil: '2027-01-03',
      },
      {
        jurisdiction: 'AR',
        state: 'AR',
        level: 'state',
        chamber: 'upper',
        district: '18',
        houseDistrictCode: null,
        vacantUntil: '2027-01-05',
      },
      {
        jurisdiction: 'US',
        state: 'CO',
        level: 'federal',
        chamber: 'lower',
        district: 'CO-4',
        houseDistrictCode: '04',
        vacantUntil: '2027-01-03',
      },
      {
        jurisdiction: 'MA',
        state: 'MA',
        level: 'state',
        chamber: 'lower',
        district: '1st Franklin',
        houseDistrictCode: null,
        vacantUntil: '2027-01-06',
      },
    ]);
    // Only commit API + tarball download; no extra raw.githubusercontent.com fetch.
    expect(fetcher.requests).toHaveLength(2);
  });
});

describe('parseOpenStatesSettingsVacancies', () => {
  it('parses valid entries, deduplicates repeats, and counts malformed entries without throwing', () => {
    const yaml = [
      'zz:',
      '  vacancies:',
      '  - chamber: lower',
      '    district: 21A',
      '    vacant_until: 2027-02-03',
      '  - chamber: lower',
      '    district: 21A',
      '    vacant_until: 2027-02-03',
      '  - chamber: lower',
      "    district: '99'",
      '    vacant_until: 2027-02-30',
      'us:',
      '  vacancies:',
      '  - chamber: lower',
      '    district: CA-34',
      '    vacant_until: 2027-01-03',
      '  - chamber: lower',
      '    district: BAD-DISTRICT',
      '    vacant_until: 2027-01-03',
    ].join('\n');
    const parsed = parseOpenStatesSettingsVacancies(yaml);
    expect(parsed.invalid).toBe(2);
    expect(parsed.vacancies).toEqual([
      {
        jurisdiction: 'US',
        state: 'CA',
        level: 'federal',
        chamber: 'lower',
        district: 'CA-34',
        houseDistrictCode: '34',
        vacantUntil: '2027-01-03',
      },
      {
        jurisdiction: 'ZZ',
        state: 'ZZ',
        level: 'state',
        chamber: 'lower',
        district: '21A',
        houseDistrictCode: null,
        vacantUntil: '2027-02-03',
      },
    ]);
    expect(parseOpenStatesSettingsVacancies('not: [valid')).toEqual({
      vacancies: [],
      invalid: 1,
    });
  });
});

describe('a temporary failure of the current revision lookup', () => {
  async function approved(comment = COMMIT) {
    const bucket = createMemoryBucket();
    const archive = buildTarGz(
      [
        {
          path: ROOT + '/data/nc/legislature/' + RUN + '.yml',
          body: await savedText(RUN),
          pathBy: 'pax',
        },
      ],
      { comment },
    );
    const ok = scriptFetcher(bucket, (r) =>
      r.url === OPENSTATES_PEOPLE_COMMIT_URL
        ? { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' }
        : r.url === OPENSTATES_PEOPLE_TARBALL
          ? { body: archive, contentType: 'application/x-gzip' }
          : undefined,
    );
    const prev = await loadLegislature(s09Context(bucket, ok, { runId: 'first' }));
    expect(prev.retainedAt).toBeUndefined();
    const refused = scriptFetcher(bucket, () => ({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    }));
    const retry = s09Context(bucket, refused, { runId: 'retry', now: '2026-11-27T06:00:00Z' });
    return { bucket, archive, prev, refused, retry };
  }
  it('uses the original date, digest, commit and current seat rule, with one request per run', async () => {
    const { prev, refused, retry, bucket } = await approved();
    const r = await loadLegislature(retry);
    expect(r.retainedAt).toBe('2026-11-26T00:00:00.000Z');
    expect(r.people).toEqual(prev.people);
    expect(r.commit).toBe(COMMIT);
    expect((await loadLegislature(retry)).people).toBe(r.people);
    expect(refused.requests).toHaveLength(1);
    const stale = s09Context(bucket, refused, { runId: 'expired', now: '2026-11-28T00:00:00Z' });
    await expect(loadLegislature(stale)).rejects.toBeInstanceOf(PeopleRevisionUnavailable);
    await expect(loadLegislature(stale)).rejects.toBeInstanceOf(PeopleRevisionUnavailable);
    expect(refused.requests).toHaveLength(2);
  });
  it('withholds a corrupt file and one whose embedded revision differs', async () => {
    const { bucket, archive, prev, retry } = await approved();
    await bucket.putBytes(prev.key, new Uint8Array(archive.length), 'application/x-gzip');
    await expect(loadLegislature(retry)).rejects.toBeInstanceOf(PeopleRevisionUnavailable);
    const moved = await approved('2'.repeat(40));
    await expect(loadLegislature(moved.retry)).rejects.toBeInstanceOf(PeopleRevisionUnavailable);
  });
  it('does not substitute a previous file for an explicitly changed commit, bad json or a terms refusal', async () => {
    const { bucket } = await approved();
    for (const [id, body] of [
      ['different', JSON.stringify({ sha: '9'.repeat(40) })],
      ['bad', '[]'],
    ] as const) {
      const fetcher = scriptFetcher(bucket, (r) =>
        r.url === OPENSTATES_PEOPLE_COMMIT_URL
          ? { body, contentType: 'application/json' }
          : undefined,
      );
      await expect(loadLegislature(s09Context(bucket, fetcher, { runId: id }))).rejects.toThrow();
    }
    const blocked = scriptFetcher(bucket, () => ({ kind: 'disallowed', reason: 'terms_unread' }));
    await expect(
      loadLegislature(s09Context(bucket, blocked, { runId: 'terms' })),
    ).rejects.toThrow();
  });
});
