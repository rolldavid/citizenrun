import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activeDirectoryEntries,
  activeDirectoryPaths,
  directoryIndex,
  directoryPath,
  directoryPathForKind,
  matchesProofWords,
  parseDirectoryIndex,
  schoolDirectoryPath,
  validProofWords,
} from '../../lib/body-paths.ts';
import { dataDir } from '../../lib/paths.ts';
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
    expect(() => directoryIndex({ revision, paths: [path, path] }, { strict: true })).toThrow();
    expect(() =>
      directoryIndex(
        {
          revision,
          paths: [['ZZ', unit.source_key, unit.kind, unit.name, url + '?id=4']],
        },
        { strict: true },
      ),
    ).toThrow();
    // Default parsing leaves out invalid or colliding rows without failing the rest of the table.
    const secondPath = [
      'ZZ',
      'census:654321',
      'city',
      'Second city',
      'https://second.example.gov/city-council',
    ];
    const lenient = parseDirectoryIndex({
      revision,
      paths: [
        path,
        ['ZZ', 'census:999999', unit.kind, 'Bad Query township', url + '?id=4'],
        path,
        secondPath,
      ],
    });
    expect(lenient.index.get('ZZ:' + unit.source_key)).toEqual(path);
    expect(lenient.index.get('ZZ:census:654321')).toEqual(secondPath);
    expect(lenient.index.has('ZZ:census:999999')).toBe(false);
    expect(lenient.skipped).toEqual([
      { index: 1, reason: 'invalid_row' },
      { index: 2, reason: 'duplicate_unit' },
    ]);
    // Two distinct units claiming the same site key exclude both ambiguous claims.
    const siteClash = parseDirectoryIndex({
      revision,
      paths: [
        path,
        ['ZZ', 'census:777777', 'township', 'Other township', site + 'board-of-trustees'],
        secondPath,
      ],
    });
    expect(siteClash.index.has('ZZ:' + unit.source_key)).toBe(false);
    expect(siteClash.index.has('ZZ:census:777777')).toBe(false);
    expect(siteClash.index.get('ZZ:census:654321')).toEqual(secondPath);
    expect(siteClash.skipped).toEqual([{ index: 1, reason: 'duplicate_site' }]);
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

  it('accepts widened governance paths (bot, gb, regents, trustee areas, about-short, index.php, ports) while rejecting personal and off-role URLs', () => {
    const validDirectoryUrls = [
      'https://www.clpccd.org/bot/boardmembers.php',
      'https://rsccd.edu/BOT/',
      'https://www.citruscollege.edu/admin/bot/index.html',
      'https://www.4cd.edu/gb/index.html',
      'https://www.cisco.edu/about/board-of-regents',
      'https://www.parisjc.edu/about/regents.php',
      'https://www.shastacollege.edu/about/leadership-organization/board-of-trustees/district-maps-trustee-areas/',
      'https://umpqua.edu/about/governance-operations/governance/board-of-education/',
      'https://trcc.edu/about/our-people/board-of-trustees/',
      'https://www.eastcentral.edu/about-ecc/board-of-trustees/',
      'https://www.clcillinois.edu/aboutclc/board-of-trustees',
      'https://www.swccd.edu/about-swc/leadership/governing-board/governing-board-members.aspx',
      'https://www.linnbenton.edu/about/board/index.php',
      'https://www.azwestern.edu/index%2ephp/about/district-governing-board',
      'https://www.epcc.edu:443/Administration/BoardOfTrustees',
      'https://www.hfdaz.org/fire-districts-governing-board',
      'https://www.nsjwcd.com/board-of-directors',
      'https://www.pullmanregional.org/about-us/hospital-board',
    ];
    for (const s of validDirectoryUrls) {
      expect(directoryPath(s), s).toBe(true);
      expect(schoolDirectoryPath(s), s).toBe(true);
    }
    expect(
      directoryPathForKind(
        'https://www.lakemichigancollege.edu/about/board-of-trustees?page=0',
        'school_district',
      ),
    ).toBe(true);
    expect(
      directoryPathForKind(
        'https://iecc.edu/iecc/about-employment/iecc-district/our-board-trustees/board-members',
        'school_district',
      ),
    ).toBe(true);
    // Individual trustee bio URLs, admin roots, and employment roots stay rejected.
    for (const bad of [
      'https://www.mtsac.edu/governance/trustees/members/chen.html',
      'https://www.nocccd.edu/board-trustees/dr-ryan-bent',
      'https://www.scccd.edu/about/board-of-trustees/marcos-osorio.html',
      'https://www.citruscollege.edu/admin',
      'https://www.citruscollege.edu/admin/users',
    ]) {
      expect(directoryPath(bad), bad).toBe(false);
    }
    expect(schoolDirectoryPath('https://www.citruscollege.edu/admin')).toBe(false);
    expect(schoolDirectoryPath('https://iecc.edu/employment')).toBe(false);
  });

  it('validates checked proof-word rows, matches visible page text safely, and activates special districts', () => {
    expect(validProofWords('mendocino college')).toBe(true);
    expect(validProofWords('com')).toBe(false);
    expect(validProofWords('board@example.edu college')).toBe(false);

    expect(
      matchesProofWords(
        '<html><head><title>Home | Mendocino College</title></head><body><p>Welcome</p></body></html>',
        'mendocino college',
      ),
    ).toBe(true);
    expect(
      matchesProofWords(
        '<html><head><title>McHenry County College</title></head><body></body></html>',
        'mc henry county college',
      ),
    ).toBe(true);
    expect(
      matchesProofWords(
        '<html><head><title>Fort Scott Community College</title></head><body></body></html>',
        'ft scott community college',
      ),
    ).toBe(true);
    // Script-only JSON-LD, bare hostnames, and parked pages never satisfy proof words.
    expect(
      matchesProofWords(
        '<html><head><title>Other</title><script type="application/ld+json">{"name":"Mendocino College"}</script></head><body><p>mendocino.edu</p></body></html>',
        'mendocino college',
      ),
    ).toBe(false);
    expect(
      matchesProofWords(
        '<html><head><title>Buy this domain - Mendocino College</title></head><body><p>This domain is for sale at Sedo Domain Parking.</p></body></html>',
        'mendocino college',
      ),
    ).toBe(false);

    const index = directoryIndex(
      {
        revision,
        paths: [
          [
            'CA',
            'census:201480',
            'school_district',
            'Mendocino-lake Community College District',
            'https://www.mendocino.edu/board',
            '2026-12-27',
            'mendocino college',
          ],
          [
            'AZ',
            'census:183741',
            'school_district',
            'Graham County Community College Dist (eastern Arizona College)',
            'https://eac.edu/about/district-governing-board/',
            '2026-12-27',
            'graham county community college district',
          ],
          [
            'AZ',
            'census:100276',
            'special_district',
            'Harquahala Valley Fire District',
            'https://www.hfdaz.org/fire-districts-governing-board',
            '2026-12-27',
            'harquahala valley fire district',
          ],
        ],
      },
      { strict: true },
    );
    const active = activeDirectoryEntries(
      'AZ',
      [
        {
          state: 'AZ',
          source_key: 'census:183741',
          kind: 'school_district',
          name: 'Graham County Community College Dist (eastern Arizona College)',
          census_active: true,
          website: null,
        },
        {
          state: 'AZ',
          source_key: 'census:100276',
          kind: 'special_district',
          name: 'Harquahala Valley Fire District',
          census_active: true,
          website: 'https://old-fire.example.org/',
        },
      ],
      index,
    );
    expect(active.get('census:183741')).toEqual({
      url: 'https://eac.edu/about/district-governing-board/',
      checkedOn: '2026-12-27',
      proofWords: 'graham county community college district',
    });
    expect(active.get('census:100276')).toEqual({
      url: 'https://www.hfdaz.org/fire-districts-governing-board',
      checkedOn: '2026-12-27',
      proofWords: 'harquahala valley fire district',
    });
  });

  it('loads data/official-body-paths.json cleanly with zero skipped rows and checked proof-word entries', () => {
    const raw = JSON.parse(readFileSync(join(dataDir(), 'official-body-paths.json'), 'utf8'));
    const parsed = parseDirectoryIndex(raw);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.index.size).toBeGreaterThanOrEqual(500);
    expect(parsed.index.get('CA:census:201480')).toEqual([
      'CA',
      'census:201480',
      'school_district',
      'Mendocino-lake Community College District',
      'https://www.mendocino.edu/board',
      '2026-12-27',
      'mendocino college',
    ]);
    expect(parsed.index.get('AZ:census:100276')).toEqual([
      'AZ',
      'census:100276',
      'special_district',
      'Harquahala Valley Fire District',
      'https://www.hfdaz.org/fire-districts-governing-board',
      '2026-12-27',
      'harquahala valley fire district',
    ]);
  });
});
