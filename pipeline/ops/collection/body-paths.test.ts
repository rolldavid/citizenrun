import { describe, expect, it } from 'vitest';
import {
  activeDirectoryPaths,
  directoryIndex,
  directoryPath,
  schoolDirectoryPath,
} from '../../lib/body-paths.ts';
import { pathFinder } from './body-paths.ts';

const site = 'https://town.example.gov/';
const url = site + 'government/select-board';
const unit = {
  state: 'ZZ',
  source_key: 'census:123456',
  kind: 'township' as const,
  name: 'Sample township',
  census_active: true,
  website: site,
};
const file = 'county_maple__place_sample.yml';
const today = '2026-12-21';
const people = ['First', 'Second', 'Third'].map((name) => ({
  name: 'Fixture ' + name,
  updated_at: '2026-11-17T12:00:00Z',
  roles: [
    {
      jurisdiction_ocdid:
        'ocd-jurisdiction/country:us/state:zz/county:maple/place:sample/government',
    },
  ],
  source_urls: [url, url, site + 'staff', site + 'contact-us'],
}));
const revision = 'a'.repeat(40);
const path = ['ZZ', unit.source_key, unit.kind, unit.name, url];

describe('navigation paths for active government sites', () => {
  it('selects a majority route only and emits no people', () => {
    const find = pathFinder('ZZ', [unit], today);
    expect(find(file, people)).toEqual(path);
    expect(find(file, [...people.slice(0, 2), { ...people[2], source_urls: [] }])).toEqual(path);
    expect(
      find(
        file,
        people.map((p, i) => (i ? { ...p, source_urls: [] } : p)),
      ),
    ).toBeNull();
    expect(find(file, [...people, people[0]])).toBeNull();
    expect(find('place_sample.yml', people)).toBeNull();
    expect(
      find(
        file,
        people.map((p) => ({ ...p, updated_at: '2024-02-01T03:00:00Z' })),
      ),
    ).toBeNull();
    expect(
      find(
        file,
        people.map((p) => ({ ...p, updated_at: '2030-01-08T00:00:00Z' })),
      ),
    ).toBeNull();
    expect(pathFinder('ZZ', [{ ...unit, name: 'Another town' }], today)(file, people)).toBeNull();
  });

  it('keeps verified migrated .gov council pages even when Census holds an old or missing website', () => {
    const elCerrito = {
      state: 'CA',
      source_key: 'census:100656',
      kind: 'city' as const,
      name: 'El Cerrito city',
      census_active: true,
      website: 'https://elcerrito.org/',
    };
    const huron = {
      state: 'CA',
      source_key: 'census:100665',
      kind: 'city' as const,
      name: 'Huron city',
      census_active: true,
      website: null,
    };
    const find = pathFinder('CA', [elCerrito, huron], today);
    const makeRows = (placeSlug: string, urls: string[]) =>
      ['One', 'Two', 'Three'].map((n) => ({
        name: `Fixture ${n}`,
        updated_at: '2026-11-17T12:00:00Z',
        roles: [
          {
            jurisdiction_ocdid: `ocd-jurisdiction/country:us/state:ca/place:${placeSlug}/government`,
          },
        ],
        source_urls: urls,
      }));

    expect(
      find(
        'place_el_cerrito.yml',
        makeRows('el_cerrito', ['https://elcerrito.gov/113/City-Council']),
      ),
    ).toEqual([
      'CA',
      'census:100656',
      'city',
      'El Cerrito city',
      'https://elcerrito.gov/113/City-Council',
    ]);
    expect(
      find('place_huron.yml', makeRows('huron', ['https://huronca.gov/city-council/'])),
    ).toEqual(['CA', 'census:100665', 'city', 'Huron city', 'https://huronca.gov/city-council/']);
    // Unrelated or social hosts are still rejected even with majority votes.
    expect(
      find('place_huron.yml', makeRows('huron', ['https://facebook.com/city-council'])),
    ).toBeNull();
    expect(
      find('place_huron.yml', makeRows('huron', ['https://othercity.gov/city-council'])),
    ).toBeNull();
  });
  it('requires a single, still active, unchanged and unshared website at runtime', () => {
    const index = directoryIndex({ revision, paths: [path] });
    expect(activeDirectoryPaths('ZZ', [unit], index).get(unit.source_key)).toBe(url);
    expect(activeDirectoryPaths('YY', [unit], index).size).toBe(0);
    for (const u of [
      { ...unit, name: 'New township' },
      { ...unit, website: null },
      { ...unit, website: 'https://other.example.gov/' },
      { ...unit, kind: 'city' as const },
      { ...unit, census_active: false },
    ]) {
      expect(activeDirectoryPaths('ZZ', [u], index).size).toBe(0);
    }
    expect(
      activeDirectoryPaths(
        'ZZ',
        [unit, { ...unit, source_key: 'census:654321', website: 'https://www.town.example.gov/' }],
        index,
      ).size,
    ).toBe(0);
    expect(() => directoryIndex({ revision, paths: [path, path] })).toThrow();
    expect(() =>
      directoryIndex({
        revision,
        paths: [['ZZ', unit.source_key, unit.kind, unit.name, url + '?id=4']],
      }),
    ).toThrow();
  });
  it('excludes off-role and individual links', () => {
    for (const s of [
      site,
      site + 'government',
      site + 'council/contact',
      site + 'council/minutes',
      site + 'council/Jane-Doe',
      site + 'council/staff',
      site + 'government/boards/2026',
      url + '#later',
      url + '?login=1',
      url.replace('https', 'http'),
    ])
      expect(directoryPath(s), s).toBe(false);
  });

  it('accepts checked school district board pages including digits, CMS IDs, Google Sites, and migrated hosts', () => {
    const validSchoolUrls = [
      'https://www.aps48.com/boardofeducation',
      'https://www.camdentonschools.org/10196_1',
      'https://www.chadwickcardinals.org/apps/pages/index.jsp?uREC_ID=4389941&type=d&pREC_ID=2601478',
      'https://ironc4.k12.mo.us/?page_id=81',
      'https://sites.google.com/bradleyviller1.com/goeagles/district/board-of-education',
      'https://sites.google.com/craigr3school.org/craigr-3schooldistrict/district-info',
      'https://www.bonclbluejays.com/vnews/display.v/SEC/DISTRICT%7CBoard%20of%20Education',
    ];
    for (const s of validSchoolUrls) {
      expect(schoolDirectoryPath(s), s).toBe(true);
    }
    for (const bad of [
      'http://www.aps48.com/boardofeducation',
      'https://www.aps48.com/2025/boardofeducation',
      'https://www.aps48.com/board#section',
      'https://www.aps48.com/board?login=1',
      'https://sites.google.com/',
      'https://sites.google.com/only-one-segment',
      'https://facebook.com/board-of-education',
    ]) {
      expect(schoolDirectoryPath(bad), bad).toBe(false);
    }

    // Two distinct Google Sites school districts do not collide in directoryIndex, and
    // activeDirectoryPaths activates a school path even when Census holds an older website host.
    const index = directoryIndex({
      revision,
      paths: [
        [
          'MO',
          'census:108097',
          'school_district',
          'Bradleyville School District R 1',
          'https://sites.google.com/bradleyviller1.com/goeagles/district/board-of-education',
        ],
        [
          'MO',
          'census:117187',
          'school_district',
          'Craig School District R 3',
          'https://sites.google.com/craigr3school.org/craigr-3schooldistrict/district-info',
        ],
        [
          'MO',
          'census:117217',
          'school_district',
          'Altenburg School District 48',
          'https://www.aps48.com/boardofeducation',
        ],
      ],
    });
    const active = activeDirectoryPaths(
      'MO',
      [
        {
          state: 'MO',
          source_key: 'census:108097',
          kind: 'school_district',
          name: 'Bradleyville School District R 1',
          census_active: true,
          website: 'https://old-census.k12.mo.us/',
        },
        {
          state: 'MO',
          source_key: 'census:117217',
          kind: 'school_district',
          name: 'Altenburg School District 48',
          census_active: true,
          website: null,
        },
      ],
      index,
    );
    expect(active.get('census:108097')).toBe(
      'https://sites.google.com/bradleyviller1.com/goeagles/district/board-of-education',
    );
    expect(active.get('census:117217')).toBe('https://www.aps48.com/boardofeducation');
  });
});
