import { describe, expect, it } from 'vitest';
import { buildTarGz, s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { OPENSTATES_PEOPLE_COMMIT_URL, OPENSTATES_PEOPLE_TARBALL } from './openstates-executive.ts';
import {
  loadMunicipalities,
  parseMunicipalityIndex,
  parseMunicipalityPerson,
  placeSlugOf,
} from './openstates-municipalities.ts';

const INDEX = `
- name: Weslaco
  id: ocd-jurisdiction/country:us/state:tx/place:weslaco/government
- name: Houston
  id: ocd-jurisdiction/country:us/state:tx/place:houston/government
`;

const MAYOR = `
id: ocd-person/ddc79191-309d-4c77-a763-801b0c9a8c0c
name: Fixture Mayor
given_name: Fixture
family_name: Mayor
email: mayor@example.test
image: https://example.test/mayor.jpg
roles:
- end_date: '2027-11-30'
  type: mayor
  jurisdiction: ocd-jurisdiction/country:us/state:tx/place:weslaco/government
offices:
- classification: primary
  address: 100 Main St;Weslaco, TX 78596
  voice: 555-0100
links:
- url: https://www.weslacotx.gov/government/office_of_the_mayor/index.php
sources:
- url: https://www.weslacotx.gov/government/office_of_the_mayor/index.php
other_names:
- name: F. Mayor
`;

describe('openstates-municipalities', () => {
  it('parses municipality index and mayor while dropping contact info and image', () => {
    const names = parseMunicipalityIndex(INDEX);
    expect(names.get('ocd-jurisdiction/country:us/state:tx/place:weslaco/government')).toBe(
      'Weslaco',
    );
    const person = parseMunicipalityPerson(MAYOR, 'tx', names);
    expect(person).toEqual({
      id: 'ocd-person/ddc79191-309d-4c77-a763-801b0c9a8c0c',
      state: 'TX',
      name: 'Fixture Mayor',
      givenName: 'Fixture',
      familyName: 'Mayor',
      party: null,
      roles: [
        {
          type: 'mayor',
          jurisdictionId: 'ocd-jurisdiction/country:us/state:tx/place:weslaco/government',
          placeSlug: 'weslaco',
          placeName: 'Weslaco',
          startDate: null,
          endDate: '2027-11-30',
        },
      ],
      links: ['https://www.weslacotx.gov/government/office_of_the_mayor/index.php'],
      sources: ['https://www.weslacotx.gov/government/office_of_the_mayor/index.php'],
      otherNames: ['F. Mayor'],
    });
    expect(JSON.stringify(person)).not.toContain('mayor@example.test');
    expect(JSON.stringify(person)).not.toContain('100 Main St');
    expect(JSON.stringify(person)).not.toContain('555-0100');
    expect(JSON.stringify(person)).not.toContain('mayor.jpg');
  });

  it('extracts place slugs from OCD ids', () => {
    expect(placeSlugOf('ocd-jurisdiction/country:us/state:tx/place:san_antonio/government')).toBe(
      'san_antonio',
    );
    expect(placeSlugOf('ocd-jurisdiction/country:us/state:tx/government')).toBeNull();
  });
});

describe('municipal affiliations', () => {
  const day = '2026-12-18';
  function read(party: string, asOf?: string) {
    return parseMunicipalityPerson(MAYOR + '\nparty:\n' + party + '\n', 'tx', new Map(), asOf);
  }
  const past = "- name: Previous\n  end_date: '2026-12-17'";
  const future = "- name: Next\n  start_date: '2026-12-19'";
  const current = "- name: Active\n  start_date: '2026-12-18'\n  end_date: '2026-12-18'";
  it('uses both inclusive bounds and ignores noncurrent labels in either order', () => {
    expect(read([future, current, past].join('\n'), day)?.party).toBe('Active');
    expect(read([past, current, future].join('\n'), day)?.party).toBe('Active');
    expect(read(future, day)?.party).toBeNull();
    expect(read(past, day)?.party).toBeNull();
    expect(read(future, '2026-12-19')?.party).toBe('Next');
    expect(read(past, '2026-12-17')?.party).toBe('Previous');
  });
  it('withholds competing affiliations and collapses duplicate identical labels', () => {
    expect(read(current + '\n- name: Other', day)?.party).toBeNull();
    expect(read('- name: Other\n' + current, day)?.party).toBeNull();
    expect(read(current + '\n- name: Active', day)?.party).toBe('Active');
  });
  it('uses no clock when a day is unavailable', () => {
    expect(read('- name: Active')?.party).toBe('Active');
    expect(read(future)?.party).toBeNull();
    expect(read(past + '\n- name: Active')?.party).toBeNull();
    expect(read('- name: Active', '2026-02-30')?.party).toBeNull();
  });
  it('isolates invalid affiliations without losing a valid person or mayoral role', () => {
    const valid = parseMunicipalityPerson(MAYOR, 'tx');
    expect(valid).not.toBeNull();
    for (const dates of [
      "start_date: '2026-13-01'",
      "end_date: '2026-02-29'",
      'end_date: null',
      'start_date: 2026',
      "start_date: '2026-12-20'\n  end_date: '2026-12-17'",
    ])
      expect(read('- name: Active\n- name: Other\n  ' + dates, day)).toEqual(valid);
  });
});

describe('municipal archive conflicts', () => {
  function context(entries: [string, string][]) {
    const bucket = createMemoryBucket();
    const sha = 'a'.repeat(40);
    const archive = buildTarGz(
      entries.map(([path, body]) => ({ path: 'people/data/' + path + '.yml', body })),
      { comment: sha },
    );
    const fetcher = scriptFetcher(bucket, (req) => {
      if (req.url === OPENSTATES_PEOPLE_COMMIT_URL)
        return { body: JSON.stringify({ sha }), contentType: 'application/json' };
      if (req.url === OPENSTATES_PEOPLE_TARBALL)
        return { body: archive, contentType: 'application/x-gzip' };
      return;
    });
    return s09Context(bucket, fetcher, { now: '2026-12-18T01:00:00Z' });
  }
  it('keeps identical observations and separates same-id service in another state and day', async () => {
    const affiliated = MAYOR + "\nparty:\n- name: Active\n  start_date: '2026-12-19'";
    const ctx = context([
      ['tx/municipalities/a', affiliated],
      ['tx/municipalities/b', affiliated],
      ['az/municipalities/c', MAYOR.replace('state:tx', 'state:az')],
    ]);
    const result = await loadMunicipalities(ctx);
    expect(result.people.map((p) => [p.state, p.party])).toEqual([
      ['AZ', null],
      ['TX', null],
    ]);
    expect(result.invalid).toBe(0);
    const next = await loadMunicipalities({ ...ctx, today: '2026-12-19' });
    expect(next.people.find((p) => p.state === 'TX')?.party).toBe('Active');
  });
  it('does not let a repeated copy reinstate a conflicting state identity or index label', async () => {
    const conflict = INDEX + INDEX.replace('Weslaco', 'Other') + INDEX;
    expect([...parseMunicipalityIndex(conflict).values()]).toEqual(['Houston']);
    const ctx = context([
      ['tx/municipalities/a', MAYOR],
      ['tx/municipalities/b', MAYOR.replace('Fixture Mayor', 'Other Mayor')],
      ['tx/municipalities/c', MAYOR],
    ]);
    expect((await loadMunicipalities(ctx)).people).toEqual([]);
    const disputed = await loadMunicipalities(
      context([
        ['tx/municipalities', conflict],
        ['tx/municipalities/a', MAYOR],
      ]),
    );
    expect(disputed.people[0]?.roles[0]).toMatchObject({ placeName: null, placeSlug: null });
  });
  it('retains an agreed identity and role when only party evidence conflicts', async () => {
    const ctx = context([
      ['tx/municipalities/a', MAYOR + '\nparty:\n- name: First'],
      ['tx/municipalities/b', MAYOR + '\nparty:\n- name: Other'],
    ]);
    expect((await loadMunicipalities(ctx)).people).toEqual([parseMunicipalityPerson(MAYOR, 'tx')]);
  });
});
