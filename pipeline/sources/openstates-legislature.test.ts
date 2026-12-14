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
} from './openstates-executive.ts';
import { legislatorTerms, loadLegislature, parseLegislator } from './openstates-legislature.ts';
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
  });
});
