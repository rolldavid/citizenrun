import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  buildTarGz,
  saved,
  s09Context,
  scriptFetcher,
  zzExecutiveYaml,
} from '../__fixtures__/s09/zz-s09.ts';
import {
  EXECUTIVE_PATH,
  OPENSTATES_PEOPLE_COMMIT_URL,
  OPENSTATES_PEOPLE_TARBALL,
  RETIRED_PATH,
  TarFormatError,
  executiveOfficeType,
  isCurrentRole,
  isLegislativeRole,
  loadExecutives,
  loadPastGovernors,
  loadPastLegislators,
  mergeGovernorRoleSpans,
  parseExecutive,
  pastGovernorRoles,
  pastLegislativeRoles,
  readTarGz,
} from './openstates-executive.ts';
import type { ExecutivePerson } from './openstates-executive.ts';
import { DatasetUnavailableError } from './dataset.ts';

const STEIN = 'executive/Josh-Stein-0a494878-c7fd-4a6a-8b82-3eb681e3fe6e.yml';
const HUNT = 'executive/Rachel-Hunt-4c3a1120-2dd5-4fbe-a084-e64894e57163.yml';
const COMMIT = '6c96e49451833e745fb4f529bb631fa04ae1148a';
const ROOT = `people-${COMMIT}`;

async function collect(
  bytes: Uint8Array,
  keep: (path: string) => boolean,
): Promise<{
  entries: { path: string; bytes: Uint8Array }[];
  global: ReadonlyMap<string, string>[];
}> {
  const entries: { path: string; bytes: Uint8Array }[] = [];
  const global: ReadonlyMap<string, string>[] = [];
  for await (const entry of readTarGz(Readable.from([Buffer.from(bytes)]), keep, {
    onGlobalHeader: (records) => global.push(records),
  })) {
    entries.push(entry);
  }
  return { entries, global };
}

describe('readTarGz', () => {
  it('yields the kept files with their paths and bytes, and reads the global header', async () => {
    const stein = (await saved(STEIN)).bytes;
    const hunt = (await saved(HUNT)).bytes;
    const steinPath = `${ROOT}/data/nc/executive/Josh-Stein-0a494878-c7fd-4a6a-8b82-3eb681e3fe6e.yml`;
    // A path longer than the 100-byte name field, written through a pax `path` record.
    const huntPath = `${ROOT}/data/nc/executive/Rachel-Hunt-4c3a1120-2dd5-4fbe-a084-e64894e57163.yml`;
    const archive = buildTarGz(
      [
        { path: steinPath, body: stein, pathBy: 'prefix' },
        { path: huntPath, body: hunt, pathBy: 'pax' },
        { path: `${ROOT}/data/nc/legislature/Fixture-Person.yml`, body: 'id: skipped\n' },
        { path: `${ROOT}/README.md`, body: 'Fixture readme\n' },
      ],
      { comment: COMMIT },
    );
    const { entries, global } = await collect(
      archive,
      (path) => path.endsWith('.yml') && path.includes('/executive/'),
    );
    expect(entries.map((entry) => entry.path)).toEqual([steinPath, huntPath]);
    expect(Buffer.from(entries[0]?.bytes ?? []).equals(Buffer.from(stein))).toBe(true);
    expect(Buffer.from(entries[1]?.bytes ?? []).equals(Buffer.from(hunt))).toBe(true);
    expect(global.map((records) => records.get('comment'))).toEqual([COMMIT]);
  });

  it('reads GNU long names and the ustar prefix', async () => {
    const long = `${ROOT}/data/zz/executive/${'y'.repeat(120)}.yml`;
    const prefixed = `${ROOT}/data/zz/executive/Fixture-Prefixed.yml`;
    const archive = buildTarGz([
      { path: long, body: 'a', pathBy: 'gnu' },
      { path: prefixed, body: 'bb', pathBy: 'prefix' },
    ]);
    const { entries } = await collect(archive, () => true);
    expect(entries.map((entry) => [entry.path, entry.bytes.byteLength])).toEqual([
      [long, 1],
      [prefixed, 2],
    ]);
  });

  it('refuses an archive cut inside an entry', async () => {
    const archive = buildTarGz([{ path: `${ROOT}/a.yml`, body: 'x'.repeat(2000) }]);
    const { gunzipSync, gzipSync } = await import('node:zlib');
    const cut = gzipSync(gunzipSync(archive).subarray(0, 1536));
    await expect(collect(cut, () => true)).rejects.toBeInstanceOf(TarFormatError);
  });
});

describe('parseExecutive', () => {
  it('keeps only the listed keys', async () => {
    const text = Buffer.from((await saved(HUNT)).bytes).toString('utf8');
    const person = parseExecutive(text, 'nc');
    expect(person).not.toBeNull();
    expect(Object.keys(person ?? {}).sort()).toEqual([
      'familyName',
      'givenName',
      'id',
      'links',
      'name',
      'otherNames',
      'party',
      'roles',
      'sources',
      'state',
    ]);
    expect(person).toMatchObject({
      id: 'ocd-person/4c3a1120-2dd5-4fbe-a084-e64894e57163',
      state: 'NC',
      name: 'Rachel Hunt',
      givenName: 'Rachel',
      familyName: 'Hunt',
      party: 'Democratic',
    });
    expect(person?.roles).toContainEqual({
      type: 'lt_governor',
      startDate: '2025-01-01',
      endDate: '2029-01-01',
    });
    // An unquoted date is read as the same calendar date; a legislative role keeps its district.
    expect(person?.roles).toContainEqual({
      type: 'upper',
      startDate: '2023-01-01',
      endDate: '2025-01-01',
      district: '42',
    });
    expect(person?.roles).toContainEqual({
      type: 'lower',
      startDate: null,
      endDate: '2023-01-01',
      district: '103',
    });
    // The image is never read (D-313).
    expect(JSON.stringify(person)).not.toContain('LG_Headshot');
    expect(person?.links).toContain('https://ltgov.nc.gov/');
  });

  it('a file that is not an executive file gives null', () => {
    expect(parseExecutive('name: [unclosed', 'nc')).toBeNull();
    expect(parseExecutive('id: not-an-ocd-id\nname: Fixture\n', 'nc')).toBeNull();
  });

  it('keeps year-only and year-month role dates undated without inventing a day', () => {
    const yaml = [
      'id: ocd-person/00000000-0000-4000-8000-000000000501',
      'name: Fixture Historical Person',
      'party:',
      '  - name: Democratic',
      '    end_date: 2014',
      '  - name: Independent',
      'roles:',
      '  - type: lower',
      "    district: '4'",
      '    start_date: 2009',
      "    end_date: '2013'",
      '  - type: upper',
      "    district: '8'",
      "    start_date: '2013-01'",
      "    end_date: '2016-12-31'",
      '  - type: lower',
      "    district: '4'",
      '',
    ].join('\n');
    const person = parseExecutive(yaml, 'zz');
    expect(person).not.toBeNull();
    expect(person?.party).toBe('Independent');
    expect(person?.roles).toEqual([
      { type: 'lower', district: '4', startDate: null, endDate: null },
      { type: 'upper', district: '8', startDate: null, endDate: '2016-12-31' },
      { type: 'lower', district: '4', startDate: null, endDate: null },
    ]);
  });
});

describe('executiveOfficeType', () => {
  it('maps the known executive roles and returns null for legislative chambers', () => {
    expect(executiveOfficeType('lt_governor')).toBe('lieutenant_governor');
    expect(executiveOfficeType('Lieutenant Governor')).toBe('lieutenant_governor');
    expect(executiveOfficeType('governor')).toBe('governor');
    expect(executiveOfficeType('secretary of state')).toBe('secretary-of-state');
    expect(executiveOfficeType('secretary_of_state')).toBe('secretary-of-state');
    expect(executiveOfficeType('attorney general')).toBe('attorney-general');
    expect(executiveOfficeType('attorney_general')).toBe('attorney-general');
    expect(executiveOfficeType('mayor')).toBe('mayor');
    expect(executiveOfficeType('treasurer')).toBe('state-treasurer');
    expect(executiveOfficeType('auditor')).toBe('auditor');
    expect(executiveOfficeType('upper')).toBeNull();
    expect(executiveOfficeType('lower')).toBeNull();
  });

  it('a role ended yesterday is not current', () => {
    const today = '2026-11-26';
    expect(isCurrentRole({ startDate: '2025-01-01', endDate: '2026-11-25' }, today)).toBe(false);
    expect(isCurrentRole({ startDate: '2025-01-01', endDate: '2026-11-26' }, today)).toBe(true);
    expect(isCurrentRole({ startDate: null, endDate: null }, today)).toBe(true);
    expect(isCurrentRole({ startDate: '2026-11-27', endDate: null }, today)).toBe(false);
  });
});

describe('loadExecutives', () => {
  const governor = zzExecutiveYaml({
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Fixture Governor Person',
    given: 'Fixture',
    family: 'Person',
    role: 'governor',
    start: '2025-01-01',
  });

  function run(answerTarball: boolean, comment: string) {
    const bucket = createMemoryBucket();
    const archive = buildTarGz(
      [
        { path: `${ROOT}/data/zz/executive/Fixture-Governor-Person.yml`, body: governor },
        { path: `${ROOT}/data/zz/legislature/Fixture-Other.yml`, body: governor },
      ],
      { comment },
    );
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      if (req.url === OPENSTATES_PEOPLE_TARBALL && answerTarball) {
        return { body: archive, contentType: 'application/x-gzip' };
      }
      return answerTarball ? undefined : { kind: 'disallowed', reason: 'blocked_host' };
    });
    return { bucket, fetcher, ctx: s09Context(bucket, fetcher) };
  }

  it('reads the executive files of the tarball at the API commit, once per run', async () => {
    const { fetcher, ctx } = run(true, COMMIT);
    const loaded = await loadExecutives(ctx);
    expect(loaded).toMatchObject({ edition: COMMIT, commit: COMMIT, invalid: 0 });
    expect(loaded.key).toBe(`datasets/openstates-people/${COMMIT}/main.tar.gz`);
    expect(loaded.people.map((person) => [person.state, person.name])).toEqual([
      ['ZZ', 'Fixture Governor Person'],
    ]);
    await loadExecutives(ctx);
    expect(fetcher.requests.map((r) => [r.mode, r.req.url])).toEqual([
      ['fetch', OPENSTATES_PEOPLE_COMMIT_URL],
      ['download', OPENSTATES_PEOPLE_TARBALL],
    ]);
  });

  it('takes the tarball comment as the commit when it moved', async () => {
    const moved = 'a'.repeat(40);
    const { ctx } = run(true, moved);
    const loaded = await loadExecutives(ctx);
    expect(loaded).toMatchObject({ edition: COMMIT, commit: moved });
  });

  it('a refused tarball with no earlier copy is unavailable', async () => {
    const { ctx } = run(false, COMMIT);
    await expect(loadExecutives(ctx)).rejects.toBeInstanceOf(DatasetUnavailableError);
  });

  it('matches only executive files', () => {
    expect(EXECUTIVE_PATH.test(`${ROOT}/data/nc/executive/Josh-Stein.yml`)).toBe(true);
    expect(EXECUTIVE_PATH.test(`${ROOT}/data/nc/legislature/Fixture.yml`)).toBe(false);
    expect(EXECUTIVE_PATH.test(`${ROOT}/data/nc/executive/sub/Fixture.yml`)).toBe(false);
  });
});

const RETIRED_FIXTURE = join(
  import.meta.dirname,
  '..',
  'stages',
  'people',
  '__fixtures__',
  'history',
  'zz-retired-Fixture-Retired-Legislator.yml',
);

describe('pastLegislativeRoles', () => {
  const role = (
    type: string,
    district: string,
    startDate: string | null,
    endDate: string | null,
  ) => ({
    type,
    district,
    startDate,
    endDate,
  });
  const person = (roles: ExecutivePerson['roles']): ExecutivePerson => ({
    id: 'ocd-person/00000000-0000-4000-8000-000000000401',
    state: 'ZZ',
    name: 'Fixture Person',
    givenName: null,
    familyName: null,
    party: null,
    roles,
    links: [],
    sources: [],
  });

  it('a state legislator retired in 2020 keeps every historical role including pre-2018 terms', async () => {
    const retired = parseExecutive(await readFile(RETIRED_FIXTURE, 'utf8'), 'zz');
    if (retired === null) throw new Error('the fixture does not parse');
    expect(pastLegislativeRoles(retired, '2026-11-26')).toEqual([
      { type: 'lower', district: '7', startDate: '2011-01-12', endDate: '2015-01-14' },
      { type: 'lower', district: '7', startDate: '2017-01-11', endDate: '2019-01-09' },
      // An unquoted district number is the same label.
      { type: 'lower', district: '7', startDate: '2019-01-09', endDate: '2020-12-31' },
    ]);
    // The email and offices are dropped at parse.
    expect(JSON.stringify(retired)).not.toMatch(/example\.test\b.*@|fixture@|Capitol|555-0100/);
  });

  it("a moved legislator's old chamber roles are past; the run of the current seat is not", () => {
    const moved = person([
      role('lower', '12', '2015-01-07', '2016-12-31'),
      role('lower', '12', '2017-01-04', '2021-01-06'),
      role('upper', '3', '2021-01-06', '2023-01-04'),
      role('upper', '3', '2023-01-04', '2027-01-06'),
      role('governor', '', '2017-01-01', '2018-01-01'),
    ]);
    expect(pastLegislativeRoles(moved, '2026-11-26')).toEqual([
      role('lower', '12', '2015-01-07', '2016-12-31'),
      role('lower', '12', '2017-01-04', '2021-01-06'),
    ]);
  });

  it('keeps undated historical legislative terms for retired people only', () => {
    const undated = person([
      role('lower', '5', null, null),
      role('upper', '2', '2012-01-01', null),
      role('lower', '9', '2027-01-01', null),
    ]);
    // For a sitting legislator, roles without an end date are open/current, not past.
    expect(pastLegislativeRoles(undated, '2026-11-26')).toEqual([]);
    // For a retired legislator, undated roles (and roles that started before today) are kept.
    expect(pastLegislativeRoles(undated, '2026-11-26', { retired: true })).toEqual([
      role('lower', '5', null, null),
      role('upper', '2', '2012-01-01', null),
    ]);
    expect(pastLegislativeRoles({ ...undated, folder: 'retired' }, '2026-11-26')).toEqual([
      role('lower', '5', null, null),
      role('upper', '2', '2012-01-01', null),
    ]);
  });

  it('a gap of more than 31 days breaks the current run; a role with no start is kept', () => {
    const returned = person([
      role('upper', '3', '2017-01-04', '2019-01-02'),
      role('upper', '3', '2023-01-04', '2027-01-06'),
      role('lower', '9', null, '2018-06-30'),
    ]);
    expect(pastLegislativeRoles(returned, '2026-11-26')).toEqual([
      role('lower', '9', null, '2018-06-30'),
      role('upper', '3', '2017-01-04', '2019-01-02'),
    ]);
  });

  it('knows the legislative role types and matches only the retired files', () => {
    expect(['upper', 'lower', 'legislature', ' Upper '].map(isLegislativeRole)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(isLegislativeRole('governor')).toBe(false);
    expect(RETIRED_PATH.test(`${ROOT}/data/nc/retired/Fixture.yml`)).toBe(true);
    expect(RETIRED_PATH.test(`${ROOT}/data/nc/legislature/Fixture.yml`)).toBe(false);
    expect(RETIRED_PATH.test(`${ROOT}/data/nc/retired/sub/Fixture.yml`)).toBe(false);
  });
});

describe('loadPastLegislators', () => {
  it('reads the retired and legislature files of the stored tarball for past legislative roles', async () => {
    const retired = await readFile(RETIRED_FIXTURE, 'utf8');
    const current = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000402',
      name: 'Fixture Sitting Legislator',
      given: 'Fixture',
      family: 'Legislator',
      role: 'upper',
      start: '2023-01-04',
    });
    const longGone = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000403',
      name: 'Fixture Longgone Legislator',
      given: 'Fixture',
      family: 'Longgone',
      role: 'lower',
      start: '2013-01-09',
      end: '2016-12-31',
    });
    const governor = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000404',
      name: 'Fixture Executive Only',
      given: 'Fixture',
      family: 'Only',
      role: 'lower',
      start: '2015-01-07',
      end: '2019-01-09',
    });
    const undatedRetired = [
      'id: ocd-person/00000000-0000-4000-8000-000000000405',
      'name: Fixture Undated Retired',
      'roles:',
      '  - type: lower',
      "    district: '11'",
      '    start_date: 2005',
      '    end_date: 2010',
      '',
    ].join('\n');
    const bucket = createMemoryBucket();
    const archive = buildTarGz([
      { path: `${ROOT}/data/zz/retired/Fixture-Retired-Legislator.yml`, body: retired },
      { path: `${ROOT}/data/zz/legislature/Fixture-Sitting-Legislator.yml`, body: current },
      { path: `${ROOT}/data/zz/retired/Fixture-Longgone-Legislator.yml`, body: longGone },
      { path: `${ROOT}/data/zz/retired/Fixture-Undated-Retired.yml`, body: undatedRetired },
      // An executive file is not read, whatever its roles.
      { path: `${ROOT}/data/zz/executive/Fixture-Executive-Only.yml`, body: governor },
      // Congress's folder is not read: its past members come from congress-legislators.
      { path: `${ROOT}/data/us/retired/Fixture-Executive-Only.yml`, body: governor },
      { path: `${ROOT}/data/zz/retired/Broken.yml`, body: 'id: nope\n' },
    ]);
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      return req.url === OPENSTATES_PEOPLE_TARBALL
        ? { body: archive, contentType: 'application/x-gzip' }
        : undefined;
    });
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadPastLegislators(ctx);
    expect(loaded).toMatchObject({ edition: COMMIT, commit: COMMIT, invalid: 1 });
    expect(loaded.people.map((p) => [p.id, p.state, p.folder])).toEqual([
      ['ocd-person/00000000-0000-4000-8000-000000000301', 'ZZ', 'retired'],
      ['ocd-person/00000000-0000-4000-8000-000000000403', 'ZZ', 'retired'],
      ['ocd-person/00000000-0000-4000-8000-000000000405', 'ZZ', 'retired'],
    ]);
    await loadPastLegislators(ctx);
    expect(fetcher.requests.map((r) => [r.mode, r.req.url])).toEqual([
      ['fetch', OPENSTATES_PEOPLE_COMMIT_URL],
      ['download', OPENSTATES_PEOPLE_TARBALL],
    ]);
  });
});

describe('pastGovernorRoles and loadPastGovernors', () => {
  it('merges consecutive governor terms, preserves non-consecutive ones, and supports handover-day endings', () => {
    const leaving = parseExecutive(
      [
        'id: ocd-person/00000000-0000-4000-8000-000000000601',
        'name: Fixture Leaving Governor',
        'ids:',
        '  wikidata: Q5607720',
        'other_identifiers:',
        '  - scheme: bioguide',
        '    identifier: Z000901',
        'roles:',
        '  - type: governor',
        "    start_date: '2019-01-01'",
        "    end_date: '2023-01-01'",
        '  - type: governor',
        "    start_date: '2023-01-01'",
        "    end_date: '2027-01-01'",
        '',
      ].join('\n'),
      'mi',
    );
    expect(leaving?.wikidataQid).toBe('Q5607720');
    expect(leaving?.bioguideId).toBe('Z000901');
    if (leaving === null) throw new Error('expected parsed executive');

    // Before handover day, both consecutive terms belong to the current run.
    expect(pastGovernorRoles(leaving, '2026-12-31')).toEqual([]);
    // On handover day with includeEndedToday, both ended terms are returned and merge into one span.
    const handoverRoles = pastGovernorRoles(leaving, '2027-01-01', { includeEndedToday: true });
    expect(mergeGovernorRoleSpans(handoverRoles)).toEqual([
      { since: '2019-01-01', until: '2027-01-01' },
    ]);

    // Non-consecutive tenures stay separate spans.
    expect(
      mergeGovernorRoleSpans([
        { type: 'governor', startDate: '2015-01-01', endDate: '2019-01-01' },
        { type: 'governor', startDate: '2023-01-01', endDate: '2027-01-01' },
      ]),
    ).toEqual([
      { since: '2015-01-01', until: '2019-01-01' },
      { since: '2023-01-01', until: '2027-01-01' },
    ]);
  });

  it('loads ended governor roles from retired/, executive/, and legislature/ in the tarball', async () => {
    const retiredGov = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000611',
      name: 'Fixture Retired Governor',
      given: 'Fixture',
      family: 'RetiredGov',
      role: 'governor',
      start: '2019-01-01',
      end: '2025-01-01',
    });
    const leavingGov = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000612',
      name: 'Fixture Leaving Governor',
      given: 'Fixture',
      family: 'LeavingGov',
      role: 'governor',
      start: '2019-01-01',
      end: '2026-11-26',
    });
    const sittingGov = zzExecutiveYaml({
      id: '00000000-0000-4000-8000-000000000613',
      name: 'Fixture Sitting Governor',
      given: 'Fixture',
      family: 'SittingGov',
      role: 'governor',
      start: '2025-01-01',
      end: '2029-01-01',
    });
    const bucket = createMemoryBucket();
    const archive = buildTarGz([
      { path: `${ROOT}/data/mi/retired/Fixture-Retired-Gov.yml`, body: retiredGov },
      { path: `${ROOT}/data/mi/executive/Fixture-Leaving-Gov.yml`, body: leavingGov },
      { path: `${ROOT}/data/mi/executive/Fixture-Sitting-Gov.yml`, body: sittingGov },
    ]);
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL) {
        return { body: JSON.stringify({ sha: COMMIT }), contentType: 'application/json' };
      }
      return req.url === OPENSTATES_PEOPLE_TARBALL
        ? { body: archive, contentType: 'application/x-gzip' }
        : undefined;
    });
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadPastGovernors(ctx);
    expect(loaded.people.map((p) => [p.id, p.state, p.folder])).toEqual([
      ['ocd-person/00000000-0000-4000-8000-000000000611', 'MI', 'retired'],
      ['ocd-person/00000000-0000-4000-8000-000000000612', 'MI', 'executive'],
    ]);
  });
});
