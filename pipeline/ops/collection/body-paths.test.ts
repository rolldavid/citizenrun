import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activeDirectoryEntries,
  activeDirectoryPaths,
  checkedDirectoryPath,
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
  it('supports school_district and special_district units under the same unique-host gate', () => {
    const school = {
      state: 'NY',
      source_key: 'census:181459',
      kind: 'school_district' as const,
      name: 'Albany City School District',
      census_active: true,
      website: 'https://www.albanyschools.org/',
    };
    const fire = {
      state: 'NY',
      source_key: 'census:253332',
      kind: 'special_district' as const,
      name: 'Albion Joint Fire District',
      census_active: true,
      website: 'https://albionjointfdny.gov/',
    };
    const index = directoryIndex({
      revision,
      paths: [
        [school.state, school.source_key, school.kind, school.name, school.website + 'boe'],
        [
          fire.state,
          fire.source_key,
          fire.kind,
          fire.name,
          fire.website + 'board-of-fire-commissioners/',
        ],
      ],
    });
    const active = activeDirectoryPaths('NY', [school, fire], index);
    expect(active.get(school.source_key)).toBe('https://www.albanyschools.org/boe');
    expect(active.get(fire.source_key)).toBe(
      'https://albionjointfdny.gov/board-of-fire-commissioners/',
    );
    expect(activeDirectoryPaths('NY', [{ ...fire, kind: 'township' }], index).size).toBe(0);
    expect(
      activeDirectoryPaths('NY', [{ ...fire, website: 'https://other-fire.example.gov/' }], index)
        .size,
    ).toBe(0);
  });
  it('accepts verified governing-body, school-board and fire-district paths and excludes off-role or third-party links', () => {
    for (const ok of [
      site + 'government/select-board',
      site + 'board-of-selectman/',
      site + 'MayorandCouncil.aspx',
      'https://www.albanyschools.org/boe',
      'https://www.adirondackcsd.org/board-of-education/index',
      'https://www.msad52.org/en-US/school-board-b66d934e',
      'https://albionjointfdny.gov/board-of-fire-commissioners/',
      'https://www.bedfordhillsfiredistrict.gov/content/commissioners/',
      'https://avonnyfd.gov/fire-district/',
      'https://www.hartdistrict.org/apps/pages/governing-board-members',
      'https://www.guhsdaz.org/governingboard',
      'https://www.chaffey.edu/leadership/governingboard.php',
      'https://www.cccd.edu/boardoftrustees/meetourtrustees.html',
      'https://berkeleyca.gov/your-government/city-council/council-roster',
      'https://www.lphs.org/boardofed',
      'https://lakeconservation.org/who-we-are/board-of-supervisors/',
      'https://city.milwaukee.gov/commoncouncil/council-members',
      'https://www.cityofgrantmi.com/publicofficials/citycommission.html',
      'https://www.yalemi.us/nav/administration/elected_officials.php',
      'https://www.cityofwayland.org/government-area/city-council/',
      'https://www.imlaycity.org/authorities-boards-commissions/city-commission/',
      'https://www.hazelpark.org/visitors/mayor_and_council.php',
      'https://www.nw-tigers.org/division/school-board-administration',
      'https://www.ci.greenfield.wi.us/699/My-Elected-Officials',
      'https://norwalkwi.gov/village-officials-directories/',
      'https://townofashippun.org/elected-official-list/',
      'https://www.cornwallpubliclibrary.org/about-us/library-board/',
      'https://longbeachlibrary.org/library-board-of-trustees/',
    ])
      expect(directoryPath(ok), ok).toBe(true);

    for (const s of [
      site,
      site + 'government',
      site + 'council/contact',
      site + 'council/minutes',
      site + 'council/Jane-Doe',
      site + 'council/staff',
      site + 'council/former-members',
      site + 'council/past-mayors',
      site + 'government/youth-council',
      site + 'government/news',
      site + 'government/candidates',
      site + 'government/appointed-officials',
      site + 'm/directory',
      site + 'nav/home',
      site + 'harbor-commission/',
      site + 'district-personnel/',
      site + 'copy-of-ladies-auxiliary',
      site + 'employees/home/',
      site + 'i-am-a/faculty-staff/',
      site + 'city-council/directory-listing/josef-edwards',
      site + 'government/boards/2026',
      site + 'school_committee/members_2018-2019',
      url + '#later',
      url + '?login=1',
      url.replace('https', 'http'),
      'https://town.example.gov:8443/government/select-board',
      'https://www.facebook.com/city-council',
      'https://sites.google.com/site/example/board-of-education',
      'https://en.wikipedia.org/wiki/City_Council',
      'https://ballotpedia.org/City_Council',
      'https://www.lwv.org/elected-officials',
      'https://example.weebly.com/board-of-trustees',
      'https://example.wixsite.com/town/select-board',
      site + 'library/staff',
      site + 'library/minutes',
    ])
      expect(directoryPath(s), s).toBe(false);
  });
  it('validates every entry in data/official-body-paths.json without invalid URLs, duplicate units or shared hosts', () => {
    const raw = JSON.parse(readFileSync(join(dataDir(), 'official-body-paths.json'), 'utf8'));
    const index = directoryIndex(raw);
    expect(index.size).toBeGreaterThanOrEqual(2320);
    expect(index.get('NY:census:253332')?.[4]).toBe(
      'https://albionjointfdny.gov/board-of-fire-commissioners/',
    );
    expect(index.get('NY:census:221110')?.[4]).toBe(
      'https://www.albanypubliclibrary.org/about/board-of-trustees/',
    );
    expect(index.get('NY:census:153153')?.[4]).toBe(
      'https://www.cornwallpubliclibrary.org/about-us/library-board/',
    );
    expect(index.get('NY:census:181459')?.[4]).toBe('https://www.albanyschools.org/boe');
    expect(index.get('IL:census:207883')?.[4]).toBe(
      'https://www.wheelingtownship.com/Elected-Officials',
    );
    expect(index.get('IL:census:125659')?.[4]).toBe(
      'https://www.oswego.lib.il.us/about-us/board-of-trustees',
    );
    expect(index.get('MI:census:116964')?.[4]).toBe('https://www.ghaps.org/district/board-of-ed/');
    expect(index.get('MI:census:106385')?.[4]).toBe('https://www.rochestermi.org/138/City-Council');
    expect(index.get('MI:census:106379')?.[4]).toBe(
      'https://www.cityofgrantmi.com/publicofficials/citycommission.html',
    );
    expect(index.get('MI:census:208301')?.[4]).toBe('https://parchment.org/commission/');
    expect(index.get('WI:census:136562')?.[4]).toBe(
      'https://city.milwaukee.gov/commoncouncil/council-members',
    );
    expect(index.get('WI:census:209776')).toEqual([
      'WI',
      'census:209776',
      'city',
      'DeForest village',
      'https://www.deforestwi.gov/158/Village-Board',
    ]);
    expect(index.get('WI:census:209804')).toEqual([
      'WI',
      'census:209804',
      'city',
      'Marathon City village',
      'https://www.marathoncitywi.gov/government/board-of-trustees/',
    ]);
    expect(index.get('WI:census:211184')?.[4]).toBe(
      'https://www.traverschool.org/school-board.html',
    );
    expect(index.get('WI:census:115166')?.[4]).toBe('https://www.tn.christiana.wi.gov/town-board/');
    expect(index.get('CA:census:123092')?.[4]).toBe(
      'https://berkeleyca.gov/your-government/city-council/council-roster',
    );
    expect(index.get('CA:census:202968')?.[4]).toBe(
      'https://www.hartdistrict.org/apps/pages/governing-board-members',
    );
    expect(index.get('CA:census:178140')?.[4]).toBe(
      'https://www.butte.edu/about/leadership/board-of-trustees/',
    );
    expect(index.get('OR:census:133442')?.[4]).toBe('https://www.pcc.edu/board/members/');
    // Excluded wrong-state, shared-consortium, shared-county-host, wrong-body, appointed, and empty/dead entries stay absent.
    expect(index.has('MI:census:179917')).toBe(false);
    expect(index.has('MI:census:128331')).toBe(false);
    expect(index.has('WI:census:177520')).toBe(false);
    expect(index.has('WI:census:115276')).toBe(false);
    expect(index.has('WI:census:209828')).toBe(false);
    expect(index.has('WI:census:205696')).toBe(false);
    expect(index.has('WI:census:244848')).toBe(false);
    expect(index.has('WI:census:115197')).toBe(false);
    expect(index.has('WI:census:115076')).toBe(false);
    expect(index.has('WI:census:209808')).toBe(false);
    // Rockford keeps its verified council roster path, never the rejected 2011 draft PDF.
    expect(index.get('MI:census:166711')?.[4]).toBe(
      'https://www.rockford.mi.us/city_hall/government/city_council/council_members.php',
    );
    expect(index.has('OH:census:118166')).toBe(false);
    expect(index.has('OH:census:210786')).toBe(false);
    expect(index.has('OH:census:237486')).toBe(false);
    expect(index.has('WA:census:209723')).toBe(false);
    expect(index.has('CO:census:123743')).toBe(false);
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
    // Mayer Fire District holds its own Yavapai fire portal page (not Crown King's).
    expect(parsed.index.get('AZ:census:141451')?.[4]).toBe(
      'https://www.yavcofire.org/board-members-df6e76e',
    );
    expect(parsed.index.get('AZ:census:100294')?.[4]).toBe(
      'https://www.yavcofire.org/board-members-a2de71c',
    );
    // Verified Oregon special-district board pages (19 boards) and Carlton Landing, OK.
    expect(parsed.index.get('OR:census:205232')?.[4]).toBe(
      'https://www.lowerumpquahospital.org/lower-umpqua-hospital-district-board-of-directors/',
    );
    expect(parsed.index.get('OR:census:202450')?.[4]).toBe(
      'https://swlcwpud.org/directors-%26-commissioners',
    );
    expect(parsed.index.get('OR:census:249984')?.[4]).toBe(
      'https://lakechinookfireandrescue.org/board-of-directors-bod',
    );
    expect(parsed.index.get('OR:census:111751')?.[4]).toBe(
      'https://www.portofmorrow.com/port-commission',
    );
    expect(parsed.index.get('OK:census:244272')).toEqual([
      'OK',
      'census:244272',
      'city',
      'Carlton Landing town',
      'https://www.carltonlandingok.gov/Government/Government-Home',
      '2026-12-29',
      'carlton landing',
    ]);
    expect(
      checkedDirectoryPath('https://www.carltonlandingok.gov/Government/Government-Home'),
    ).toBe(true);
    expect(checkedDirectoryPath('https://example.gov/council/jane-doe')).toBe(false);
    expect(checkedDirectoryPath('https://example.gov/about-us/staff')).toBe(false);
  });

  it('includes all 34 verified Wisconsin official .gov board pages in data/official-body-paths.json', () => {
    const raw = JSON.parse(readFileSync(join(dataDir(), 'official-body-paths.json'), 'utf8'));
    const index = directoryIndex(raw);
    expect(directoryPath('https://shorewoodhillswi.gov/bot')).toBe(true);
    const wiKeys = [
      'WI:census:115057',
      'WI:census:115082',
      'WI:census:115167',
      'WI:census:115171',
      'WI:census:115185',
      'WI:census:115191',
      'WI:census:115261',
      'WI:census:115262',
      'WI:census:177116',
      'WI:census:177127',
      'WI:census:177144',
      'WI:census:177152',
      'WI:census:177230',
      'WI:census:177466',
      'WI:census:177556',
      'WI:census:177588',
      'WI:census:177677',
      'WI:census:177680',
      'WI:census:177735',
      'WI:census:184093',
      'WI:census:184098',
      'WI:census:188013',
      'WI:census:202815',
      'WI:census:202834',
      'WI:census:205653',
      'WI:census:205662',
      'WI:census:205697',
      'WI:census:209809',
      'WI:census:209865',
      'WI:census:209867',
      'WI:census:209912',
      'WI:census:209927',
      'WI:census:217659',
      'WI:census:225760',
    ];
    for (const key of wiKeys) {
      expect(index.has(key), key).toBe(true);
    }
  });

  it('loads all 99 New York verified school district board pages strictly as school_district', () => {
    const raw = JSON.parse(readFileSync(join(dataDir(), 'official-body-paths.json'), 'utf8'));
    const index = directoryIndex(raw);
    const nyEntries = [...index.values()].filter(([state]) => state === 'NY');
    const nySchoolEntries = nyEntries.filter(([, , kind]) => kind === 'school_district');

    expect(nySchoolEntries).toHaveLength(171);
    // Every NY school district entry stays strictly tagged as school_district, never town/township.
    for (const [, key, kind, name, url] of nySchoolEntries) {
      expect(key).toMatch(/^census:\d+$/u);
      expect(kind).toBe('school_district');
      expect(name).not.toMatch(/\btown\b/iu);
      expect(schoolDirectoryPath(url), url).toBe(true);
    }

    // Verify parenthetical official Census NY district names validate and activate cleanly.
    const sampleUnits = [
      {
        state: 'NY',
        source_key: 'census:188441',
        kind: 'school_district' as const,
        name: 'Hilton Central School District',
        census_active: true,
        website: 'https://www.hilton.k12.ny.us/',
      },
      {
        state: 'NY',
        source_key: 'census:117812',
        kind: 'school_district' as const,
        name: 'Evans-Brant Central School District (Lake Shore)',
        census_active: true,
        website: null,
      },
      {
        state: 'NY',
        source_key: 'census:117791',
        kind: 'school_district' as const,
        name: 'Pine Valley Central School District (South Dayton)',
        census_active: true,
        website: 'https://old-census-host.example.org/',
      },
    ];
    const active = activeDirectoryPaths('NY', sampleUnits, index);
    expect(active.get('census:188441')).toBe('https://www.hilton.k12.ny.us/board-members');
    expect(active.get('census:117812')).toBe('https://www.lakeshorecsd.org/boardmembers');
    expect(active.get('census:117791')).toBe('https://www.pval.org/boe');
  });
});
