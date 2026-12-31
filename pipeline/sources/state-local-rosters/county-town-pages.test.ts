import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import {
  COUNTY_TOWN_PAGE_PROFILES,
  WI_GREEN_COUNTY_DIRECTORY_URL,
  WI_IRON_MISSING_TOWNS,
  discoverCountyTownPageLinks,
  getCountyTownPageProfile,
  isExcludedCountyTownPageDirectory,
  isExcludedCountyTownPageHost,
  parseCountyTownPages,
  parseGreenCountyDirectoryPages,
  type TownPageInput,
} from './county-town-pages.ts';

function makeTownHtml(opts: {
  readonly town: string;
  readonly chair: string;
  readonly sup1: string;
  readonly sup2: string;
  readonly clerk: string;
  readonly treasurer: string;
  readonly frameClerk?: string;
}): string {
  const sidebar = opts.frameClerk ? `<aside><p>Clerk: ${opts.frameClerk}</p></aside>` : '';
  return `<!doctype html><html><body>
    ${sidebar}
    <main>
      <h1>${opts.town}</h1>
      <table>
        <tr><td>Chairman</td><td>${opts.chair}, 123 Sample St, Sampleton, WI 54801, 555-010-2201</td></tr>
        <tr><td>Supervisor 1</td><td>${opts.sup1} (fixture@example.test)</td></tr>
        <tr><td>Supervisor 2</td><td>${opts.sup2}</td></tr>
        <tr><td>Clerk</td><td>${opts.clerk}, PO Box 100, Sampleton</td></tr>
        <tr><td>Treasurer</td><td>${opts.treasurer}</td></tr>
        <tr><td>Building Inspector</td><td>Riley Appointed</td></tr>
      </table>
    </main>
  </body></html>`;
}

describe('county-hosted per-town pages', () => {
  it('parses all 19 Douglas County WI municipal pages, strips shared site-frame names and PII, and holds after April 2027 turnover', () => {
    const profile = getCountyTownPageProfile('wi-douglas-town-pages');
    expect(profile).not.toBeNull();
    if (!profile) return;

    const towns = [
      'Amnicon',
      'Bennett',
      'Brule',
      'Cloverland',
      'Dairyland',
      'Gordon',
      'Hawthorne',
      'Highland',
      'Lakeside',
      'Maple',
      'Oakland',
      'Parkland',
      'Solon Springs',
      'Summit',
      'Superior',
      'Wascott',
      'Lake Nebagamon',
      'Oliver',
      'Poplar',
    ];
    const indexHtml = `<html><body>${towns
      .map(
        (t, idx) => `<a href="/${String(500 + idx)}/${t.replace(/\s+/gu, '-')}">Town of ${t}</a>`,
      )
      .join('\n')}</body></html>`;

    const links = discoverCountyTownPageLinks(indexHtml, profile);
    expect(links).toHaveLength(19);

    const lastNames = [
      'Alder',
      'Bramble',
      'Cedar',
      'Dune',
      'Elm',
      'Fern',
      'Grove',
      'Heath',
      'Ivy',
      'Juniper',
      'Kelp',
      'Larch',
      'Moss',
      'Nettle',
      'Oakley',
      'Pine',
      'Quince',
      'Reed',
      'Spruce',
    ];

    const pages: TownPageInput[] = links.map((link, idx) => {
      const ln = lastNames[idx] ?? 'Sample';
      return {
        unitName: link.unitName,
        unitKind: link.unitKind,
        url: link.url,
        html: makeTownHtml({
          town: link.unitName,
          chair: `Avery ${ln}`,
          sup1: `Blair ${ln}`,
          sup2: `Casey ${ln}`,
          clerk: `Dana ${ln}`,
          treasurer: `Ellis ${ln}`,
          // Repeated across all 19 pages in the county website frame; must be dropped.
          frameClerk: 'Morgan Siteframe',
        }),
      };
    });

    const beforeTurnover = parseCountyTownPages({
      profile,
      pages,
      readOn: '2026-12-29',
    });
    expect(beforeTurnover.kind).toBe('ok');
    if (beforeTurnover.kind !== 'ok') return;

    // 19 towns x 5 elected officers = 95 rows; building inspector and shared frame name excluded.
    expect(beforeTurnover.rows).toHaveLength(95);
    expect(new Set(beforeTurnover.rows.map((r) => r.unit.name)).size).toBe(19);
    expect(beforeTurnover.rows.some((r) => r.holder?.full === 'Morgan Siteframe')).toBe(false);
    expect(beforeTurnover.rows.some((r) => r.holder?.full === 'Riley Appointed')).toBe(false);
    const serialized = JSON.stringify(beforeTurnover.rows);
    expect(serialized).not.toContain('123 Sample St');
    expect(serialized).not.toContain('555-010-2201');
    expect(serialized).not.toContain('fixture@example.test');

    // On or after April 20, 2027, pre-handover WI town rows are held.
    const afterTurnover = parseCountyTownPages({
      profile,
      pages,
      readOn: '2027-04-20',
    });
    expect(afterTurnover).toEqual({ kind: 'deferred', directory: 'wi-douglas-town-pages' });
  });

  it('parses Iron County WI four missing towns (Kimball, Knight, Mercer, Sherman = 18 seats)', () => {
    const profile = getCountyTownPageProfile('wi-iron-town-pages');
    expect(profile).not.toBeNull();
    if (!profile) return;
    expect(WI_IRON_MISSING_TOWNS).toEqual(['Kimball', 'Knight', 'Mercer', 'Sherman']);

    const indexHtml = `<html><body>
      <a href="/175/Town-of-Saxon">Town of Saxon</a>
      <a href="/178/Town-of-Kimball">Town of Kimball</a>
      <a href="/179/Town-of-Knight">Town of Knight</a>
      <a href="/180/Town-of-Mercer">Town of Mercer</a>
      <a href="/184/Town-of-Sherman">Town of Sherman</a>
    </body></html>`;

    const priorityLinks = discoverCountyTownPageLinks(indexHtml, profile, {
      onlyPriorityTowns: true,
    });
    expect(priorityLinks.map((l) => l.unitName)).toEqual([
      'Kimball town',
      'Knight town',
      'Mercer town',
      'Sherman town',
    ]);

    const pages: TownPageInput[] = [
      {
        unitName: 'Kimball town',
        unitKind: 'township',
        url: 'https://www.co.iron.wi.gov/178/Town-of-Kimball',
        html: makeTownHtml({
          town: 'Town of Kimball',
          chair: 'Rowan Meadow',
          sup1: 'Quinn Meadow',
          sup2: 'Toby Meadow',
          clerk: 'Sage Meadow',
          treasurer: 'Skyler Meadow',
        }),
      },
      {
        unitName: 'Knight town',
        unitKind: 'township',
        url: 'https://www.co.iron.wi.gov/179/Town-of-Knight',
        html: `<html><body>
          <p>Chair: Finley Harbor</p>
          <p>Supervisor 1: Wren Harbor</p>
          <p>Supervisor 2: Parker Harbor</p>
          <p>Clerk/Treasurer: Jordan Harbor</p>
        </body></html>`,
      },
      {
        unitName: 'Mercer town',
        unitKind: 'township',
        url: 'https://www.co.iron.wi.gov/180/Town-of-Mercer',
        html: makeTownHtml({
          town: 'Town of Mercer',
          chair: 'Devon Summit',
          sup1: 'Emery Summit',
          sup2: 'Reese Summit',
          clerk: 'Taylor Summit',
          treasurer: 'Morgan Summit',
        }),
      },
      {
        unitName: 'Sherman town',
        unitKind: 'township',
        url: 'https://www.co.iron.wi.gov/184/Town-of-Sherman',
        html: `<html><body>
          <p>Chair: Cameron Ridge</p>
          <p>Supervisor 1: Hayden Ridge</p>
          <p>Supervisor 2: Peyton Ridge</p>
          <p>Clerk/Treasurer: Kendall Ridge</p>
        </body></html>`,
      },
    ];

    const res = parseCountyTownPages({
      profile,
      pages,
      readOn: '2026-12-29',
      onlyPriorityTowns: true,
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    // 5 + 4 + 5 + 4 = 18 seats across Kimball, Knight, Mercer, and Sherman.
    expect(res.rows).toHaveLength(18);
    expect(new Set(res.rows.map((r) => r.unit.name))).toEqual(
      new Set(['Kimball town', 'Knight town', 'Mercer town', 'Sherman town']),
    );
  });

  it('registers Buffalo WI, Sawyer WI, Crittenden AR, Warren IL, and MI corroborating fallback counties', () => {
    const keys = Object.keys(COUNTY_TOWN_PAGE_PROFILES);
    for (const expected of [
      'wi-douglas-town-pages',
      'wi-buffalo-town-pages',
      'wi-sawyer-town-pages',
      'wi-iron-town-pages',
      'ar-crittenden-town-pages',
      'il-warren-town-pages',
      'mi-osceola-town-pages',
      'mi-missaukee-town-pages',
      'mi-sanilac-town-pages',
    ]) {
      expect(keys).toContain(expected);
    }

    for (const miKey of [
      'mi-osceola-town-pages',
      'mi-missaukee-town-pages',
      'mi-sanilac-town-pages',
    ]) {
      expect(getCountyTownPageProfile(miKey)?.role).toBe('corroborating_fallback');
    }

    // Verify Crittenden AR, Warren IL, and Osceola MI parsing.
    const crittenden = getCountyTownPageProfile('ar-crittenden-town-pages');
    expect(crittenden).not.toBeNull();
    if (!crittenden) return;
    const arRes = parseCountyTownPages({
      profile: crittenden,
      readOn: '2026-12-29',
      pages: [
        {
          unitName: 'Marion city',
          unitKind: 'city',
          url: 'https://www.crittendencountyar.org/copy-of-county-judge',
          html: `<html><body>
            <p>Mayor: Arden River</p>
            <p>Alderman Ward 1: Briar River</p>
            <p>Recorder/Treasurer: Corin River</p>
          </body></html>`,
        },
      ],
    });
    expect(arRes.kind).toBe('ok');
    if (arRes.kind === 'ok') {
      expect(arRes.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
        ['Mayor', 'Arden River'],
        ['Alderman', 'Briar River'],
        ['Recorder-Treasurer', 'Corin River'],
      ]);
    }

    const warren = getCountyTownPageProfile('il-warren-town-pages');
    expect(warren).not.toBeNull();
    if (!warren) return;
    const ilRes = parseCountyTownPages({
      profile: warren,
      readOn: '2026-12-29',
      pages: [
        {
          unitName: 'Spring Grove town',
          unitKind: 'township',
          url: 'https://warrencountyil.gov/townships/spring-grove/',
          html: `<html><body>
            <p>Supervisor: Hollis Prairie</p>
            <p>Clerk: Marlow Prairie</p>
            <p>Highway Commissioner: Sutton Prairie</p>
            <p>Assessor: Tate Prairie</p>
            <p>Trustee 1: Vale Prairie</p>
          </body></html>`,
        },
      ],
    });
    expect(ilRes.kind).toBe('ok');
    if (ilRes.kind === 'ok') {
      expect(ilRes.rows.map((r) => r.officeTitle)).toEqual([
        'Township Supervisor',
        'Township Clerk',
        'Highway Commissioner',
        'Township Assessor',
        'Township Trustee',
      ]);
    }
  });

  it('explicitly refuses Grundy County Missouri stale town pages (Feb 2024) everywhere', () => {
    expect(
      isExcludedCountyTownPageHost(
        'https://grundycountymo.com/wordpress/township-map/jefferson-township/',
      ),
    ).toBe(true);
    expect(isExcludedCountyTownPageHost('https://www.grundycountymo.com/')).toBe(true);
    expect(isExcludedCountyTownPageDirectory('mo-grundy-town-pages')).toBe(true);
    expect(isExcludedCountyTownPageDirectory('custom-key', 'MO', 'Grundy County')).toBe(true);

    // Attempting to run parseCountyTownPages on Grundy MO refuses immediately with `deferred`.
    const baseProfile = getCountyTownPageProfile('il-warren-town-pages');
    expect(baseProfile).not.toBeNull();
    if (!baseProfile) return;
    const fakeGrundyProfile = {
      ...baseProfile,
      directory: 'mo-grundy-town-pages',
      county: 'Grundy',
      indexUrl: 'https://grundycountymo.com/wordpress/township-map/',
      host: 'grundycountymo.com',
    };
    const links = discoverCountyTownPageLinks(
      '<a href="/wordpress/township-map/jefferson-township/">Jefferson Township</a>',
      fakeGrundyProfile,
    );
    expect(links).toEqual([]);
    const parsed = parseCountyTownPages({
      profile: fakeGrundyProfile,
      readOn: '2026-12-29',
      pages: [
        {
          unitName: 'Jefferson town',
          unitKind: 'township',
          url: 'https://grundycountymo.com/wordpress/township-map/jefferson-township/',
          html: '<p>Trustee 1: Stale Person</p>',
        },
      ],
    });
    expect(parsed).toEqual({ kind: 'deferred', directory: 'mo-grundy-town-pages' });

    // Confirm Grundy County MO never appears in data/county-local-directories.yaml or official-body-paths.json.
    const yamlText = readFileSync(join(dataDir(), 'county-local-directories.yaml'), 'utf8');
    const pathsText = readFileSync(join(dataDir(), 'official-body-paths.json'), 'utf8');
    expect(yamlText.toLowerCase()).not.toContain('grundycountymo');
    expect(pathsText.toLowerCase()).not.toContain('grundycountymo');
  });
});

describe('Green County WI 2026-2027 single PDF directory', () => {
  it('handles District 24 breaking across a page boundary, strips addresses/phones, and applies WI municipal turnover while preserving county board', () => {
    const pages: string[][] = [
      [
        'Green County Directory 2026-2027',
        'Green County Board of Supervisors',
        'District No. 23',
        'Town of Cadiz, Wards 1-2',
        'Avery Meadow, N1234 Sample Rd, Monroe, WI 53566 608-555-0142',
        'District No. 24',
        'Town of Clarno, Ward 1',
        'Page 14',
      ],
      [
        '2026-2027 Green County Directory',
        'County Board of Supervisors (continued)',
        'Blair Orchard, 100 Sample Ave, Brodhead, WI 53520 (fixture@example.test)',
        'District No. 25 - Casey Valley',
        'Town of Adams',
        'Chairman\tDana Hill\tW1234 Sample Hwy, Argyle, WI 53504',
        'Supervisor 1\tEllis Brook',
        'Supervisor 2\tFinley Stone',
        'Clerk\tHarper Vale\t608-555-0199',
        'Treasurer\tJordan Creek',
        'City of Monroe',
        'Mayor\tKendall Field',
        'Alderman Ward 1\tLogan Frost',
      ],
    ];

    const res = parseGreenCountyDirectoryPages({
      pages,
      sourceUrl: WI_GREEN_COUNTY_DIRECTORY_URL,
      readOn: '2026-12-29',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    const boardRows = res.rows.filter((r) => r.unit.kind === 'county');
    expect(boardRows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['District 23', 'Avery Meadow', '2028-04'],
      ['District 24', 'Blair Orchard', '2028-04'],
      ['District 25', 'Casey Valley', '2028-04'],
    ]);

    const muniRows = res.rows.filter((r) => r.unit.kind !== 'county');
    expect(muniRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams town', 'Town Chair', 'Dana Hill'],
      ['Adams town', 'Town Supervisor', 'Ellis Brook'],
      ['Adams town', 'Town Supervisor', 'Finley Stone'],
      ['Adams town', 'Town Clerk', 'Harper Vale'],
      ['Adams town', 'Town Treasurer', 'Jordan Creek'],
      ['Monroe city', 'Mayor', 'Kendall Field'],
      ['Monroe city', 'Council Member', 'Logan Frost'],
    ]);

    // Zero PII leaks in output rows.
    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('N1234');
    expect(serialized).not.toContain('100 Sample Ave');
    expect(serialized).not.toContain('608-555-0142');
    expect(serialized).not.toContain('fixture@example.test');

    // On 2027-04-20, municipal rows are held while County Board rows (terms to April 2028) stay active.
    const postSpring = parseGreenCountyDirectoryPages({
      pages,
      sourceUrl: WI_GREEN_COUNTY_DIRECTORY_URL,
      readOn: '2027-04-20',
    });
    expect(postSpring.kind).toBe('ok');
    if (postSpring.kind !== 'ok') return;
    expect(postSpring.rows.every((r) => r.unit.kind === 'county')).toBe(true);
    expect(postSpring.rows).toHaveLength(3);
  });
});
