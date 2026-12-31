import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  MN_COUNTY_TOWN_PAGE_PROFILES,
  discoverMnCountyTownLinks,
  getMnCountyTownPageProfile,
  isMnNovemberTown,
  parseMnCountyTownPage,
  resolveMnTownshipUnit,
} from './mn-county-town-pages.ts';
import { rowCarriesContact } from './types.ts';

function mnTownUnit(sourceKey: string, name: string, countyGeoid: string): BJurisdiction {
  return {
    source_key: sourceKey,
    state: 'MN',
    kind: 'township',
    name,
    parent_key: `county:${countyGeoid}`,
    census_active: true,
    website: null,
  } as BJurisdiction;
}

describe('Minnesota multi-page county township directory profiles', () => {
  it('registers all seven county page profiles (including Wadena County) with March 9, 2027 turnover holds', () => {
    const keys = Object.keys(MN_COUNTY_TOWN_PAGE_PROFILES);
    expect(keys).toEqual([
      'mn-otter-tail-townships-directory',
      'mn-aitkin-townships-directory',
      'mn-mcleod-townships-directory',
      'mn-grant-townships-directory',
      'mn-todd-townships-directory',
      'mn-stearns-townships-directory',
      'mn-wadena-townships-directory',
      'mn-cottonwood-townships-directory',
    ]);
    for (const profile of Object.values(MN_COUNTY_TOWN_PAGE_PROFILES)) {
      expect(profile.turnoverHoldOn).toBe('2027-03-09');
    }
    expect(getMnCountyTownPageProfile('mn-todd-townships-directory')?.allowedRoles).toBe(
      'chair_and_clerk',
    );
    expect(getMnCountyTownPageProfile('mn-stearns-townships-directory')?.minLastMod).toBe(
      '2025-01-01',
    );
  });

  it('discovers all 62 Otter Tail township pages and parses five officers per town with zero PII', () => {
    const profile = getMnCountyTownPageProfile('mn-otter-tail-townships-directory');
    if (!profile) throw new Error('missing Otter Tail profile');

    const townSlugs = Array.from(
      { length: 62 },
      (_, idx) => `town-${String(idx + 1).padStart(2, '0')}`,
    );
    const indexHtml = `
      <html><body>
        <nav><a href="/townships/">All Townships</a><a href="/townships/elections/">Elections</a></nav>
        <main>
          <ul>
            ${townSlugs.map((slug) => `<li><a href="/townships/${slug}/">${slug.replace('-', ' ')} Township</a></li>`).join('\n')}
          </ul>
        </main>
      </body></html>
    `;
    const discovered = discoverMnCountyTownLinks(profile, indexHtml, profile.indexUrl);
    expect(discovered.links.length).toBeGreaterThanOrEqual(60);
    expect(discovered.links).toHaveLength(62);

    const samplePage = `
      <html><body>
        <h1>Aastad Township</h1>
        <p><strong>Chair</strong> Owen Carter, 1450 County Rd 12, Fergus Falls MN 56537 (218) 555-0101</p>
        <p><strong>Supervisor</strong> Clara Nguyen 218-555-0102 <a href="mailto:clara@example.invalid">email</a></p>
        <p><strong>Supervisor</strong> Victor Alvarez PO Box 44, Fergus Falls MN 56537</p>
        <p><strong>Clerk</strong> Hannah Brooks, 555-555-0103, clerk@example.invalid</p>
        <p><strong>Treasurer</strong> Samuel Reed, 902 Oak Ln, Fergus Falls MN 56537</p>
        <p><strong>Deputy Clerk</strong> Ignored Deputy</p>
      </body></html>
    `;
    const parsed = parseMnCountyTownPage(
      profile,
      'Aastad',
      samplePage,
      'https://ottertailcounty.gov/townships/aastad/',
      '2026-12-26',
    );
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.map((r) => [r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Chair', 'Owen Carter'],
      ['Supervisor', null, 'Clara Nguyen'],
      ['Supervisor', null, 'Victor Alvarez'],
      ['Clerk', null, 'Hannah Brooks'],
      ['Treasurer', null, 'Samuel Reed'],
    ]);
  });

  it('filters Aitkin County to March towns only, skips city links and hidden emails, and strips PII', () => {
    const profile = getMnCountyTownPageProfile('mn-aitkin-townships-directory');
    if (!profile) throw new Error('missing Aitkin profile');

    const indexHtml = `
      <html><body>
        <a href="/towns/towns-aitkin-twp.php">Aitkin Township</a>
        <a href="/towns/towns-ball-bluff-twp.php">Ball Bluff Township</a>
        <a href="/towns/towns-farm-island-twp.php">Farm Island Township</a>
        <a href="/towns/towns-hazelton-twp.php">Hazelton Township</a>
        <a href="/towns/towns-jevne-twp.php">Jevne Township</a>
        <a href="/towns/towns-aitkin-city.php">City of Aitkin</a>
      </body></html>
    `;
    const units = [
      mnTownUnit('census:128796', 'Aitkin township', '27001'),
      mnTownUnit('census:167701', 'Farm Island township', '27001'),
    ];
    expect(isMnNovemberTown(profile, 'Aitkin', units)).toBe(true);
    expect(isMnNovemberTown(profile, 'Hazelton')).toBe(false);

    const discovered = discoverMnCountyTownLinks(profile, indexHtml, profile.indexUrl);
    expect(discovered.links.map((l) => l.townName)).toEqual(['Farm Island', 'Hazelton', 'Jevne']);
    expect(discovered.skippedNovemberTowns).toEqual(['Aitkin', 'Ball Bluff']);

    const townHtml = `
      <html><body>
        <p><span>Chair</span> Morgan Hale <span style="display:none">morgan@example.invalid</span> 123 Lake Rd, Aitkin MN 56431 (218) 555-0111</p>
        <p><span>Supervisor</span> Riley Park, 218-555-0112</p>
        <p><span>Supervisor</span> Elena Brooks, PO Box 91, Aitkin MN 56431</p>
        <p><span>Clerk</span> Marcus Chen <a href="mailto:clerk@example.invalid">clerk@example.invalid</a></p>
        <p><span>Treasurer</span> Nora Patel 218-555-0115</p>
      </body></html>
    `;
    const parsed = parseMnCountyTownPage(
      profile,
      'Hazelton',
      townHtml,
      'https://www.aitkincountymn.gov/towns/towns-hazelton-twp.php',
      '2026-12-26',
    );
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Morgan Hale'],
      ['Supervisor', 'Riley Park'],
      ['Supervisor', 'Elena Brooks'],
      ['Clerk', 'Marcus Chen'],
      ['Treasurer', 'Nora Patel'],
    ]);
  });

  it('preserves McLeod and Grant Supervisor A/B/C seat letters and skips November towns', () => {
    const mcleod = getMnCountyTownPageProfile('mn-mcleod-townships-directory');
    const grant = getMnCountyTownPageProfile('mn-grant-townships-directory');
    if (!mcleod || !grant) throw new Error('missing McLeod or Grant profile');

    const mcleodIndex = `
      <a href="/departments/administration/county_directory/acoma_township.php">Acoma Township</a>
      <a href="/departments/administration/county_directory/collins_township.php">Collins Township</a>
      <a href="/departments/administration/county_directory/hale_township.php">Hale Township</a>
      <a href="/departments/administration/county_directory/city_offices.php">City Offices</a>
    `;
    const mcleodDisc = discoverMnCountyTownLinks(mcleod, mcleodIndex, mcleod.indexUrl);
    expect(mcleodDisc.links.map((l) => l.townName)).toEqual(['Collins', 'Hale']);
    expect(mcleodDisc.skippedNovemberTowns).toEqual(['Acoma']);

    const mcleodPage = `
      <table>
        <tr><th>Office</th><th>Name</th><th>Address</th><th>Phone</th></tr>
        <tr><td>Supervisor A (Chair)</td><td>Grace Kim</td><td>100 Main St</td><td>320-555-0120</td></tr>
        <tr><td>Supervisor B</td><td>Devon Reid</td><td>200 Oak Rd</td><td>320-555-0121</td></tr>
        <tr><td>Supervisor C</td><td>Taylor Brooks</td><td>300 Pine Ln</td><td>320-555-0122</td></tr>
        <tr><td>Clerk</td><td>Jordan Rivera</td><td>400 Elm Ave</td><td>320-555-0123</td></tr>
        <tr><td>Treasurer</td><td>Casey Bennett</td><td>500 Cedar Way</td><td>320-555-0124</td></tr>
      </table>
    `;
    const mcleodParsed = parseMnCountyTownPage(
      mcleod,
      'Collins',
      mcleodPage,
      'https://www.mcleodcountymn.gov/departments/administration/county_directory/collins_township.php',
      '2026-12-26',
    );
    expect(mcleodParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(mcleodParsed.rows.map((r) => [r.officeTitle, r.seat, r.role, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Seat A', 'Chair', 'Grace Kim'],
      ['Supervisor', 'Seat B', null, 'Devon Reid'],
      ['Supervisor', 'Seat C', null, 'Taylor Brooks'],
      ['Clerk', null, null, 'Jordan Rivera'],
      ['Treasurer', null, null, 'Casey Bennett'],
    ]);

    const grantIndex = `
      <a href="/595/Delaware-Township">Delaware Township</a>
      <a href="/596/Elbow-Lake-Township">Elbow Lake Township</a>
      <a href="/597/Gorton-Township">Gorton Township</a>
      <a href="/621/Ashby-City">City of Ashby</a>
    `;
    const grantDisc = discoverMnCountyTownLinks(grant, grantIndex, grant.indexUrl);
    expect(grantDisc.links.map((l) => l.townName)).toEqual(['Delaware', 'Gorton']);
    expect(grantDisc.skippedNovemberTowns).toEqual(['Elbow Lake']);
  });

  it('restricts Todd County strictly to Town Board Chair and Clerk for March towns only', () => {
    const todd = getMnCountyTownPageProfile('mn-todd-townships-directory');
    if (!todd) throw new Error('missing Todd profile');

    const indexHtml = `
      <a href="/about_us/cities_townships/townships/bruce.php">Bruce Township</a>
      <a href="/about_us/cities_townships/townships/bartlett.php">Bartlett Township</a>
      <a href="/about_us/cities_townships/townships/bertha.php">Bertha Township</a>
      <a href="/about_us/cities_townships/townships/index.php">Back</a>
    `;
    const discovered = discoverMnCountyTownLinks(todd, indexHtml, todd.indexUrl);
    expect(discovered.links.map((l) => l.townName)).toEqual(['Bartlett', 'Bertha']);
    expect(discovered.skippedNovemberTowns).toEqual(['Bruce']);

    const toddPage = `
      <div>
        <p>Chairman: Owen Carter, 111 Lake Dr, Verndale MN 56481, 218-555-0130</p>
        <p>Supervisor: Should Be Skipped</p>
        <p>Clerk: Clara Nguyen, 222 Pine St, Verndale MN 56481, 218-555-0131</p>
        <p>Treasurer: Also Skipped</p>
      </div>
    `;
    const parsed = parseMnCountyTownPage(
      todd,
      'Bartlett',
      toddPage,
      'https://www.toddcountymn.gov/about_us/cities_townships/townships/bartlett.php',
      '2026-12-26',
    );
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Owen Carter'],
      ['Clerk', 'Clara Nguyen'],
    ]);
    expect(parsed.skippedRoles).toContain('Supervisor');
    expect(parsed.skippedRoles).toContain('Treasurer');
  });

  it('skips the 21 stale 2023 Stearns County sitemap pages and keeps only verified post-2024 March towns', () => {
    const stearns = getMnCountyTownPageProfile('mn-stearns-townships-directory');
    if (!stearns) throw new Error('missing Stearns profile');

    const stale2023Towns = [
      'albany',
      'ashley',
      'avon',
      'brockway',
      'collegeville',
      'eden-lake',
      'fair-haven',
      'farming',
      'grove',
      'holding',
      'krain',
      'lake-henry',
      'luxemburg',
      'lynden',
      'maine-prairie',
      'melrose',
      'munson',
      'oak',
      'raymond',
      'sauk-centre',
      'spring-hill',
    ];
    const currentMarchTowns = ['st-joseph', 'st-martin', 'st-wendel', 'wakefield', 'zion'];
    const currentNovTowns = ['le-sauk', 'paynesville'];

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.stearnscountymn.gov/elections</loc><lastmod>2026-12-01</lastmod></url>
        ${stale2023Towns.map((s) => `<url><loc>https://www.stearnscountymn.gov/${s}</loc><lastmod>2023-08-15</lastmod></url>`).join('\n')}
        ${currentMarchTowns.map((s) => `<url><loc>https://www.stearnscountymn.gov/${s}</loc><lastmod>2026-02-10</lastmod></url>`).join('\n')}
        ${currentNovTowns.map((s) => `<url><loc>https://www.stearnscountymn.gov/${s}</loc><lastmod>2026-02-10</lastmod></url>`).join('\n')}
      </urlset>
    `;

    const discovered = discoverMnCountyTownLinks(stearns, sitemapXml, stearns.indexUrl);
    expect(discovered.skippedStalePages).toHaveLength(21);
    expect(discovered.skippedNovemberTowns).toEqual(['Le Sauk', 'Paynesville']);
    expect(discovered.links.map((l) => l.townName)).toEqual([
      'St. Joseph',
      'St. Martin',
      'St. Wendel',
      'Wakefield',
      'Zion',
    ]);
    expect(discovered.links.every((l) => l.lastMod === '2026-02-10')).toBe(true);

    // Enforces March 9, 2027 turnover hold on undated rows from pre-turnover pages.
    const pageHtml = `
      <p>Chair: Alex Mercer 2028</p>
      <p>Clerk: Jordan Rivera</p>
    `;
    const beforeMarch = parseMnCountyTownPage(
      stearns,
      'Wakefield',
      pageHtml,
      'https://www.stearnscountymn.gov/wakefield',
      '2026-12-26',
      '2026-02-10',
    );
    expect(beforeMarch.rows).toHaveLength(2);
    expect(beforeMarch.rows[0]?.asOf).toBe('2026-02-10');

    const afterMarch = parseMnCountyTownPage(
      stearns,
      'Wakefield',
      pageHtml,
      'https://www.stearnscountymn.gov/wakefield',
      '2027-03-10',
      '2026-02-10',
    );
    expect(afterMarch.heldTurnoverRows).toBe(1);
    expect(afterMarch.rows.map((r) => r.holder?.full)).toEqual(['Alex Mercer']);
  });

  it('discovers all 15 Wadena County townships, supports Name-before-Role and inline Name Role, guards Ave-prefix surnames, enforces township unit context, and keeps Chair as 1 of 3 supervisors (CR-54)', () => {
    const wadena = getMnCountyTownPageProfile('mn-wadena-townships-directory');
    expect(wadena).not.toBeNull();
    if (!wadena) return;
    expect(wadena.countyGeoid).toBe('27159');
    expect(wadena.indexUrl).toBe('https://www.wadenacounty.gov/273/Wadena-County-Townships');

    const wadenaTowns = [
      'Aldrich',
      'Blueberry',
      'Bullard',
      'Huntersville',
      'Leaf River',
      'Lyons',
      'Meadow',
      'North Germany',
      'Orton',
      'Red Eye',
      'Rockwood',
      'Shell River',
      'Thomastown',
      'Wadena',
      'Wing River',
    ];
    const indexHtml = `
      <main>
        <a href="/273/Wadena-County-Townships">Wadena County Townships</a>
        <a href="/301/City-of-Wadena">City of Wadena</a>
        <a href="/302/City-of-Aldrich">City of Aldrich</a>
        <ul>
          ${wadenaTowns
            .map(
              (t, idx) =>
                `<li><a href="/${String(274 + idx)}/${t.replaceAll(' ', '-')}-Township">${t} Township</a></li>`,
            )
            .join('\n')}
        </ul>
      </main>
    `;
    const discovered = discoverMnCountyTownLinks(wadena, indexHtml, wadena.indexUrl);
    expect(discovered.links.map((l) => l.townName)).toEqual(wadenaTowns);

    // Township unit context prevents Aldrich/Wadena townships from colliding with same-named cities.
    const mixedUnits: BJurisdiction[] = [
      {
        source_key: 'census:city-aldrich',
        state: 'MN',
        kind: 'city',
        name: 'Aldrich',
        parent_key: 'county:27159',
        census_active: true,
        website: null,
      } as BJurisdiction,
      mnTownUnit('census:twp-aldrich', 'Aldrich', '27159'),
      {
        source_key: 'census:city-wadena',
        state: 'MN',
        kind: 'city',
        name: 'Wadena',
        parent_key: 'county:27159',
        census_active: true,
        website: null,
      } as BJurisdiction,
      mnTownUnit('census:twp-wadena', 'Wadena', '27159'),
    ];
    expect(resolveMnTownshipUnit(mixedUnits, wadena, 'Aldrich')?.source_key).toBe(
      'census:twp-aldrich',
    );
    expect(resolveMnTownshipUnit(mixedUnits, wadena, 'Wadena')?.source_key).toBe(
      'census:twp-wadena',
    );

    // Orton Township: Name-before-Role, inline Name Role, Ave-prefix surname preserved (NOT truncated!),
    // and Chairperson counted as 1 of the 3 board supervisors (never creating a 4th seat).
    const ortonHtml = `
      <main>
        <h1>Orton Township</h1>
        <p>Jordan Averill</p>
        <p>Chairperson</p>
        <p>Jordan Averill Supervisor</p>
        <p>Casey Aven Supervisor</p>
        <p>Taylor Avery Supervisor</p>
        <p>Morgan Extra Supervisor</p>
        <p>Clerk: Riley Brooks 123 Example Ave, Sebeka MN 56477</p>
        <p>Treasurer: Quinn Parker PO Box 91, Sample MN 56477</p>
      </main>
    `;
    const parsed = parseMnCountyTownPage(
      wadena,
      'Orton',
      ortonHtml,
      'https://www.wadenacounty.gov/282/Orton-Township',
      '2026-12-30',
    );
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    const boardRows = parsed.rows.filter((r) => r.bodyName === 'Town Board');
    expect(boardRows).toHaveLength(3);
    expect(boardRows.map((r) => [r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Chair', 'Jordan Averill'],
      ['Supervisor', null, 'Casey Aven'],
      ['Supervisor', null, 'Taylor Avery'],
    ]);
    expect(parsed.rows.find((r) => r.officeTitle === 'Clerk')?.holder?.full).toBe('Riley Brooks');
    expect(parsed.rows.find((r) => r.officeTitle === 'Treasurer')?.holder?.full).toBe(
      'Quinn Parker',
    );
    expect(JSON.stringify(parsed.rows)).not.toMatch(/1420 Oak|56477|PO Box/i);
  });

  it('discovers Cottonwood County township pages and parses glued LabelName / Label:Name lines with zero PII', () => {
    const cottonwood = getMnCountyTownPageProfile('mn-cottonwood-townships-directory');
    if (cottonwood === null) throw new Error('missing Cottonwood profile');

    const indexHtml = `
      <ul>
        <li><a href="/government/township_officials/carson.php">Carson Township</a></li>
        <li><a href="/government/township_officials/delton.php">Delton Township</a></li>
        <li><a href="/government/township_officials/index.php">Township Officials</a></li>
      </ul>
    `;
    const discovered = discoverMnCountyTownLinks(cottonwood, indexHtml, cottonwood.indexUrl);
    expect(discovered.links.map((l) => l.townName)).toEqual(['Carson', 'Delton']);

    const townHtml = `
      <div>
        <p>ChairAlex Meadow 123 Main St 507-555-0101</p>
        <p>SupervisorBailey Brook</p>
        <p>Supervisor:Casey Ridge</p>
        <p>ClerkDevin Valley clerk@example.org</p>
        <p>TreasurerEli Prairie</p>
      </div>
    `;
    const parsed = parseMnCountyTownPage(
      cottonwood,
      'Carson',
      townHtml,
      'https://www.cottonwoodcountymn.gov/government/township_officials/carson.php',
      '2026-12-29',
      null,
    );
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Carson', 'Town Board Chair', 'Alex Meadow'],
      ['Carson', 'Supervisor', 'Bailey Brook'],
      ['Carson', 'Supervisor', 'Casey Ridge'],
      ['Carson', 'Clerk', 'Devin Valley'],
      ['Carson', 'Treasurer', 'Eli Prairie'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});
