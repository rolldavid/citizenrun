import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import { CO_DISTRICT_SITES } from '../../sources/state-local-rosters/co-district-sites-data.ts';
import type { CoDistrictSiteEntry } from '../../sources/state-local-rosters/co-district-sites-data.ts';
import {
  coSiteSeatHold,
  countyConflictOnPage,
  parseCoDistrictSitePage,
  parseCoTermEnd,
  parseDistrictNumbersInText,
  parseSiteDirectorName,
  scrubContactText,
  siteBoardQuote,
} from '../../sources/state-local-rosters/co-district-sites.ts';
import type { readCoDistrictSitePage } from '../../sources/state-local-rosters/co-district-sites.ts';
import { CO_SPECIAL_DISTRICT_CONFIGS } from '../../sources/state-local-rosters/co-special-district-boards.ts';
import {
  coDistrictSiteHoldings,
  coloradoDistrictSiteTargets,
  coloradoDistrictSites,
} from './co-district-sites.ts';

const DAY = '2026-12-27';
const AT = `${DAY}T10:00:00.000Z`;

function makeEntry(overrides: Partial<CoDistrictSiteEntry> = {}): CoDistrictSiteEntry {
  return {
    censusKey: 'census:248039',
    district: 'Tailholt Metropolitan District No. 3',
    county: 'Weld',
    url: 'https://www.tailholtdistrict.com/board-members',
    seats: 5,
    ...overrides,
  };
}

describe('Colorado verified district site table invariants', () => {
  it('excludes all 18 co-special-district-boards hosts and known refused/over-capacity districts', () => {
    const existingHosts = new Set(
      CO_SPECIAL_DISTRICT_CONFIGS.flatMap((c) => [
        c.host.toLowerCase(),
        c.host.replace(/^www\./, '').toLowerCase(),
      ]),
    );
    const seenKeys = new Set<string>();
    const refusedKeys = new Set([
      'census:216086', // Mountain Vista Eagle (El Paso namesake)
      'census:253437', // Liberty Draw 8
      'census:253438', // Liberty Draw 9
      'census:196165', // Bobcat Meadows (6 names for 5 seats)
      'census:222504', // High Plains 1 (page serves Welty Ridge 1-2)
      'census:196158', // Sheridan Lake-Brandon (county recreation district)
      'census:196156', // West Kiowa (county recreation district)
      'census:137663', // Sunset MD (2023 page)
    ]);

    expect(CO_DISTRICT_SITES.length).toBeGreaterThanOrEqual(400);
    for (const row of CO_DISTRICT_SITES) {
      expect(seenKeys.has(row.censusKey), row.censusKey).toBe(false);
      seenKeys.add(row.censusKey);
      expect(refusedKeys.has(row.censusKey), row.censusKey).toBe(false);
      expect(SafeUrlSchema.safeParse(row.url).success, row.url).toBe(true);
      const host = new URL(row.url).hostname.toLowerCase();
      expect(existingHosts.has(host), `${row.censusKey} ${host}`).toBe(false);
      expect(existingHosts.has(host.replace(/^www\./, '')), `${row.censusKey} ${host}`).toBe(false);
    }
  });
});

describe('Colorado district site identity, namesake, and shared-site guards', () => {
  it('parses district number lists and ranges without cross-assigning missing numbers', () => {
    expect([...parseDistrictNumbersInText('District Nos. 1, 3 and 4')]).toEqual([1, 3, 4]);
    expect([...parseDistrictNumbersInText('District Nos. 1-4, 6-9')]).toEqual([
      1, 2, 3, 4, 6, 7, 8, 9,
    ]);
    expect([...parseDistrictNumbersInText('View our Board Members District Nos. 1 -7')]).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(parseDistrictNumbersInText('District Nos. 1, 3 and 4').has(2)).toBe(false);
  });

  it('refuses District 2 on a shared site serving only Districts 1, 3, and 4', () => {
    const html = `
      <html><head><title>Sagebrush Farm Metropolitan District Nos. 1, 3 & 4</title></head>
      <body>
        <h1>Sagebrush Farm Metropolitan District Nos. 1, 3 & 4</h1>
        <div class="accordion-wrapper">
          <div class="accordion-header">View our Board Members District Nos. 1, 3 and 4</div>
          <div class="accordion-content">
            <table>
              <tr><th>DIRECTOR</th><th>TITLE</th><th>TERM</th></tr>
              <tr><td>Alice Walker</td><td>President</td><td>May 2027</td></tr>
              <tr><td>Brian Miller</td><td>Treasurer</td><td>May 2029</td></tr>
            </table>
          </div>
        </div>
      </body></html>`;

    const d2 = makeEntry({
      censusKey: 'census:252038',
      district: 'Sagebrush Farm Metropolitan District 2',
      county: 'Adams',
      url: 'https://sagebrush.example.org/board',
    });
    expect(parseCoDistrictSitePage(html, d2, DAY).kind).toBe('scope');

    const d3 = makeEntry({
      censusKey: 'census:252039',
      district: 'Sagebrush Farm Metropolitan District 3',
      county: 'Adams',
      url: 'https://sagebrush.example.org/board',
    });
    const ok = parseCoDistrictSitePage(html, d3, DAY);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.data.members.map((m) => m.name)).toEqual(['Alice Walker', 'Brian Miller']);
    }
  });

  it('refuses Liberty Draw 8 when the site mentions 1-9 but the board block lists only Nos. 1-7', () => {
    const html = `
      <html><head><title>Meetings - Liberty Draw Metropolitan District Nos. 1-9</title></head>
      <body>
        <h1>Liberty Draw Metropolitan District Nos. 1-9</h1>
        <div class="accordion-wrapper">
          <div class="accordion-header">View our Board Members District Nos. 1 -7</div>
          <div class="accordion-content">
            <table>
              <tr><th>DIRECTOR</th><th>TERM</th></tr>
              <tr><td>Zachery Cesar</td><td>May 2027</td></tr>
              <tr><td>Jay Gardiner</td><td>May 2029</td></tr>
            </table>
          </div>
        </div>
      </body></html>`;

    const d8 = makeEntry({
      censusKey: 'census:253437',
      district: 'Liberty Draw Metropolitan District 8',
      county: 'Weld',
      url: 'https://www.libertydrawsmds.com/meetings',
    });
    expect(parseCoDistrictSitePage(html, d8, DAY).kind).toBe('empty');

    const d7 = makeEntry({
      censusKey: 'census:252117',
      district: 'Liberty Draw Metropolitan District 7',
      county: 'Weld',
      url: 'https://www.libertydrawsmds.com/meetings',
    });
    const ok = parseCoDistrictSitePage(html, d7, DAY);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') expect(ok.data.members).toHaveLength(2);
  });

  it('requires matching service kind (a water district never matches a fire district namesake)', () => {
    const html = `
      <html><head><title>Elk Creek Fire Protection District</title></head>
      <body>
        <h1>Elk Creek Fire Protection District</h1>
        <table>
          <tr><th>Name</th><th>Title</th><th>Term</th></tr>
          <tr><td>Jordan Hale</td><td>President</td><td>May 2027</td></tr>
        </table>
      </body></html>`;

    const water = makeEntry({
      district: 'Elk Creek Water District',
      county: 'Jefferson',
      url: 'https://elkcreek.example.org/board',
    });
    expect(parseCoDistrictSitePage(html, water, DAY).kind).toBe('scope');
  });

  it('rejects cross-county namesake pages (Mountain Vista in Eagle on El Paso page)', () => {
    expect(countyConflictOnPage('Located in El Paso County, Colorado.', 'Eagle')).toBe(true);
    expect(countyConflictOnPage('Located in El Paso County, Colorado.', 'El Paso')).toBe(false);
    expect(countyConflictOnPage('Serving Colorado homeowners.', 'Eagle')).toBe(false);

    const html = `
      <html><head><title>Mountain Vista Metropolitan District</title></head>
      <body>
        <h1>Mountain Vista Metropolitan District</h1>
        <p>Located in El Paso County, Colorado Springs.</p>
        <table>
          <tr><th>Director</th><th>Term</th></tr>
          <tr><td>Sam Carter</td><td>May 2027</td></tr>
        </table>
      </body></html>`;

    const eagle = makeEntry({
      censusKey: 'census:216086',
      district: 'Mountain Vista Metropolitan District',
      county: 'Eagle',
      url: 'https://mountainvistamd.colorado.gov/',
    });
    expect(parseCoDistrictSitePage(html, eagle, DAY).kind).toBe('county');
  });

  it('splits Windler multi-table page with BID exclusion and per-member district qualifiers', () => {
    const html = `
      <html><head><title>Windler Metropolitan District Nos. 1-9</title></head>
      <body>
        <p>The current Windler Homestead Metropolitan District Board members are as follows:</p>
        <table>
          <tr><th>Board Member</th><th>Position</th><th>Term</th></tr>
          <tr><td>Chris Fellows</td><td>President</td><td>May 2029</td></tr>
          <tr><td>Tim Connor</td><td>Treasurer</td><td>May 2027</td></tr>
          <tr><td>Dustin Anderson</td><td>Secretary</td><td>May 2027</td></tr>
          <tr><td>Douglas Hatfield</td><td>Director</td><td>May 2027</td></tr>
          <tr><td>Kevin Collins</td><td>Director</td><td>May 2029</td></tr>
        </table>
        <p>The current Windler Metropolitan District Nos. 1-9 Board members are as follows:</p>
        <table>
          <tr><th>Board Member</th><th>Position</th><th>Term</th></tr>
          <tr><td>Chris Fellows</td><td>President</td><td>May 2029</td></tr>
          <tr><td>Tim Connor</td><td>Treasurer</td><td>May 2027</td></tr>
          <tr><td>Dustin Anderson</td><td>Secretary</td><td>May 2027</td></tr>
          <tr><td>Douglas Hatfield (District Nos. 1-8)</td><td>Director</td><td>May 2027</td></tr>
          <tr><td>Kevin Collins</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>Tracye Herrington (District No. 9)</td><td>Director</td><td>May 2027</td></tr>
        </table>
        <p>The current Windler Business Improvement District Nos. 1 &amp; 2 Board members are as follows:</p>
        <table>
          <tr><th>Board Member</th><th>Position</th><th>Term</th></tr>
          <tr><td>Other Person</td><td>President</td><td>May 2027</td></tr>
        </table>
      </body></html>`;

    const w1 = makeEntry({
      censusKey: 'census:218129',
      district: 'Windler Metropolitan District 1',
      county: 'Adams',
    });
    const w9 = makeEntry({
      censusKey: 'census:251993',
      district: 'Windler Metropolitan District 9',
      county: 'Adams',
    });

    const r1 = parseCoDistrictSitePage(html, w1, DAY);
    const r9 = parseCoDistrictSitePage(html, w9, DAY);
    expect(r1.kind).toBe('ok');
    expect(r9.kind).toBe('ok');
    if (r1.kind === 'ok') {
      expect(r1.data.members.map((m) => m.name)).toContain('Douglas Hatfield');
      expect(r1.data.members.map((m) => m.name)).not.toContain('Tracye Herrington');
      expect(r1.data.members.map((m) => m.name)).not.toContain('Other Person');
      expect(r1.data.members).toHaveLength(5);
    }
    if (r9.kind === 'ok') {
      expect(r9.data.members.map((m) => m.name)).toContain('Tracye Herrington');
      expect(r9.data.members.map((m) => m.name)).not.toContain('Douglas Hatfield');
      expect(r9.data.members).toHaveLength(5);
    }
  });
});

describe('Colorado district site layouts, guards, expiry, capacity, and PII scrubbing', () => {
  it('reads GoDaddy / freeform multi-block pages and drops expired May 2025 terms', () => {
    const html = `
      <html><head><title>Tailholt Metropolitan District Nos. 1-3</title></head>
      <body>
        <h2>Tailholt Metro District 1 and 2 Board Members</h2>
        <p>Dino DiTullio, Term Expires: May 2029<br>
        Michael DiTullio, Term Expires: May 2025<br>
        Vancany, Term Expires: May 2027</p>
        <h2>Tailholt Metro District 3 Board Members</h2>
        <p>James Donahue, President – Term to May 2027<br>
        Dan Meyers, Treasurer – Term to May 2027<br>
        Steven Stack – Term to May 2029</p>
      </body></html>`;

    const d1 = makeEntry({ district: 'Tailholt Metropolitan District No. 1' });
    const d3 = makeEntry({ district: 'Tailholt Metropolitan District No. 3' });

    const r1 = parseCoDistrictSitePage(html, d1, DAY);
    expect(r1.kind).toBe('ok');
    if (r1.kind === 'ok') {
      // May 2025 term (Michael DiTullio) MUST be dropped
      expect(r1.data.members.map((m) => m.name)).toEqual(['Dino DiTullio']);
      expect(r1.data.members[0]?.termEnd).toBe('2029-05-08');
      expect(r1.data.vacancies).toBe(1);
    }

    const r3 = parseCoDistrictSitePage(html, d3, DAY);
    expect(r3.kind).toBe('ok');
    if (r3.kind === 'ok') {
      expect(r3.data.members.map((m) => m.name)).toEqual([
        'James Donahue',
        'Dan Meyers',
        'Steven Stack',
      ]);
      expect(r3.data.members.map((m) => m.termEnd)).toEqual([
        '2027-05-04',
        '2027-05-04',
        '2029-05-08',
      ]);
    }
  });

  it('reads Streamline cards with and without terms, cuts staff/foundation/advisory, and strips PII', () => {
    const html = `
      <html><head><title>Board Members - De Beque Fire Protection District</title></head>
      <body>
        <h2>District Board Members</h2>
        <article class="poc-type-profile">
          <h3>Mike Tanner</h3>
          <p class="teaser"><strong>Position:</strong> President<br><strong>Term:</strong> Expires 5/2027<br><strong>Email Address:</strong> mike@example.org<br><strong>Mailing Address:</strong> 123 Main St, De Beque, CO 81630</p>
        </article>
        <article class="poc-type-profile">
          <h3>Maria Ramthun</h3>
          <p class="teaser"><strong>Position:</strong> Board Secretary/Treasurer<br><strong>Term:</strong> May 2025</p>
        </article>
        <article class="poc-type-profile">
          <h3>Cynthia Farris</h3>
          <p class="teaser"><strong>Position:</strong> Board Member</p>
        </article>
        <article class="poc-type-profile">
          <h3>John Staff</h3>
          <p class="teaser"><strong>Position:</strong> District Manager</p>
        </article>
        <h2>Foundation Board</h2>
        <article class="poc-type-profile">
          <h3>Pat Foundation</h3>
          <p class="teaser"><strong>Position:</strong> President</p>
        </article>
        <h2>Advisory Committee</h2>
        <article class="poc-type-profile">
          <h3>Lee Advisor</h3>
          <p class="teaser"><strong>Position:</strong> Member</p>
        </article>
      </body></html>`;

    const entry = makeEntry({
      censusKey: 'census:222403',
      district: 'De Beque Fire Protection District',
      county: 'Mesa',
      url: 'https://www.debequefire.org/district-board-members',
    });

    const res = parseCoDistrictSitePage(html, entry, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.data.layout).toBe('cards');
      expect(res.data.members.map((m) => m.name)).toEqual(['Mike Tanner', 'Cynthia Farris']);
      expect(res.data.members[0]?.termEnd).toBe('2027-05-04');
      expect(res.data.members[1]?.termEnd).toBeNull();
      for (const m of res.data.members) {
        const q = siteBoardQuote(res.data, m);
        expect(looksPersonal(q)).toBe(false);
        expect(q).not.toContain('@');
        expect(q).not.toContain('123 Main');
      }
    }
  });

  it('refuses over-capacity boards (6 names for 5 seats -> capacity, 0 holdings)', () => {
    const html = `
      <html><head><title>Bobcat Meadows Metropolitan District</title></head>
      <body>
        <h1>Bobcat Meadows Metropolitan District</h1>
        <table>
          <tr><th>Director</th><th>Title</th><th>Term</th></tr>
          <tr><td>Alice One</td><td>President</td><td>May 2027</td></tr>
          <tr><td>Bob Two</td><td>Vice President</td><td>May 2027</td></tr>
          <tr><td>Carol Three</td><td>Secretary</td><td>May 2027</td></tr>
          <tr><td>David Four</td><td>Treasurer</td><td>May 2029</td></tr>
          <tr><td>Elena Five</td><td>Director</td><td>May 2029</td></tr>
          <tr><td>Frank Six</td><td>Director</td><td>May 2029</td></tr>
        </table>
      </body></html>`;

    const entry = makeEntry({
      district: 'Bobcat Meadows Metropolitan District',
      county: 'El Paso',
      seats: 5,
    });
    expect(parseCoDistrictSitePage(html, entry, DAY, 5).kind).toBe('capacity');
  });

  it('handles term date formats, May 2025 expiry, 60-day post-election hold, and even-year misprints', () => {
    expect(parseCoTermEnd('May 2025', DAY)).toMatchObject({ expired: true });
    expect(parseCoTermEnd('5/2027', DAY)).toEqual({
      termEnd: '2027-05-04',
      termLabel: '5/2027',
      expired: false,
    });
    expect(parseCoTermEnd('2025-2029', DAY)).toEqual({
      termEnd: '2029-05-08',
      termLabel: '2025-2029',
      expired: false,
    });
    // Future even-year misprint keeps member but drops misprinted year
    expect(parseCoTermEnd('May 2028', DAY)).toEqual({
      termEnd: null,
      termLabel: null,
      expired: false,
    });
    // 60-day statutory post-election hold after May 4, 2027
    expect(coSiteSeatHold('2027-05-04', '2027-05-04')).toEqual({ status: 'current' });
    expect(coSiteSeatHold('2027-05-04', '2027-06-15')).toEqual({
      status: 'held',
      termEndedOn: '2027-05-04',
    });
    expect(coSiteSeatHold('2027-05-04', '2027-07-04')).toEqual({ status: 'expired' });
    expect(scrubContactText('Randy Bruggink, President, rb@fire.org (303) 555-1234')).toBe(
      'Randy Bruggink, President,',
    );
  });
});

describe('coloradoDistrictSites stage runner', () => {
  it('deduplicates shared-site fetches across districts, caches weekly, and respects blocked offices', async () => {
    const url = 'https://www.overlandmetropolitandistricts.org/';
    const site1 = makeEntry({
      censusKey: 'census:252373',
      district: 'Overland Metropolitan District 1',
      county: 'Weld',
      url,
    });
    const site2 = makeEntry({
      censusKey: 'census:252374',
      district: 'Overland Metropolitan District 2',
      county: 'Weld',
      url,
    });
    const u1 = jurisdiction('census:252373', {
      kind: 'special_district',
      state: 'CO',
      name: site1.district,
      census_active: true,
      parent_key: 'tiger:county:08123',
    });
    const u2 = jurisdiction('census:252374', {
      kind: 'special_district',
      state: 'CO',
      name: site2.district,
      census_active: true,
      parent_key: 'tiger:county:08123',
    });
    const makeBoardAndRef = (u: typeof u1, slug: string) => {
      const b = office(slug, {
        jurisdiction_key: u.source_key,
        district_key: 'county_approx:' + u.source_key,
        title: u.name + ' Board of Directors',
        seats: 5,
        body_size: 5,
        office_type_id: 'special-district-other',
      });
      const r = officeRef(slug, {
        jurisdiction_kind: 'special_district',
        jurisdiction_key: u.source_key,
        county_geoid: '08123',
        district_key: b.district_key,
        office_type_id: b.office_type_id,
        template_key: 'metropolitan-district-board',
        schedule: 'co_district_regular',
        seats: 5,
        body_size: 5,
        template_seats: 5,
        elected_in_part: true,
      });
      return { b, r };
    };
    const br1 = makeBoardAndRef(u1, 'co-overland-md-1-board');
    const br2 = makeBoardAndRef(u2, 'co-overland-md-2-board');
    const input = {
      units: [u1, u2],
      refs: [br1.r, br2.r],
      offices: [br1.b, br2.b],
      blocked: new Set<string>(),
    };

    expect(coloradoDistrictSiteTargets(input, [site1, site2]).size).toBe(2);
    expect(
      coloradoDistrictSiteTargets({ ...input, blocked: new Set([br1.b.slug]) }, [site1, site2])
        .size,
    ).toBe(1);

    const html = `
      <html><head><title>Overland Metropolitan District Nos. 1-6</title></head>
      <body>
        <h1>Overland Metropolitan District Nos. 1-6</h1>
        <h2>Board of Directors</h2>
        <p>Chad Ellington, President – Term to May 2027<br>
        Leigh Lutz, Treasurer – Term to May 2027<br>
        Brian Jumps, Secretary – Term to May 2029</p>
      </body></html>`;

    let fetchCount = 0;
    const fakeRead: typeof readCoDistrictSitePage = (_ctx, reqUrl) => {
      fetchCount += 1;
      return Promise.resolve({ kind: 'ok', html, finalUrl: reqUrl });
    };

    const { ctx } = harness({}, new Date(AT));
    const first = await coloradoDistrictSites(ctx, input, false, fakeRead, Date.now, [
      site1,
      site2,
    ]);
    // Both districts share ONE URL -> only 1 HTTP fetch!
    expect(fetchCount).toBe(1);
    expect(first.counts).toMatchObject({
      targets: 2,
      urls: 1,
      checked: 1,
      ok: 2,
      offices: 2,
      holders: 6,
    });

    // Second run later same day uses cached state with 0 fetches
    const later = { ...ctx, now: new Date(`${DAY}T15:00:00.000Z`) };
    const second = await coloradoDistrictSites(later, input, false, fakeRead, Date.now, [
      site1,
      site2,
    ]);
    expect(fetchCount).toBe(1);
    expect(second.counts).toMatchObject({ checked: 0, prior: 2, offices: 2, holders: 6 });

    // Verify 60-day post-election hold on 2027-06-15
    const target1 = coloradoDistrictSiteTargets(input, [site1, site2]).get('census:252373');
    expect(target1).toBeDefined();
    if (!target1) return;
    const held = coDistrictSiteHoldings(
      target1,
      {
        office: target1.office,
        unit: target1.unit,
        url,
        checked: '2027-06-14T10:00:00.000Z',
        evidence: {
          district: site1.district,
          layout: 'lines',
          members: [
            {
              name: 'Chad Ellington',
              role: 'President',
              termEnd: '2027-05-04',
              termLabel: 'May 2027',
              seatLabel: null,
            },
            {
              name: 'Brian Jumps',
              role: 'Secretary',
              termEnd: '2029-05-08',
              termLabel: 'May 2029',
              seatLabel: null,
            },
          ],
          vacancies: 0,
        },
      },
      '2027-06-15',
    );
    expect(held).toHaveLength(2);
    expect(held[0]?.termEndedOn).toBe('2027-05-04');
    expect(held[1]?.termEndedOn).toBeUndefined();
  });

  it('excludes Gunnison Rising meeting-notice entries and rejects Call-In Number as a director name', () => {
    expect(CO_DISTRICT_SITES.filter((entry) => /gunnison\s+rising/iu.test(entry.district))).toEqual(
      [],
    );
    expect(parseSiteDirectorName('Call-In Number')).toBeNull();
    expect(parseSiteDirectorName('Meeting Passcode')).toBeNull();
  });

  it('registers Redlands 360 Nos. 1-9, Meadoworks No. 1, Eastern Hills No. 5, and Castle Pines Town Center Nos. 1-3', () => {
    const expectedCensusKeys = [
      'census:251174',
      'census:252063',
      'census:252056',
      'census:252057',
      'census:252058',
      'census:252059',
      'census:252064',
      'census:252060',
      'census:251175',
      'census:251998',
      'census:215824',
      'census:247831',
      'census:247832',
      'census:247833',
    ];
    const byKey = new Map<string, (typeof CO_DISTRICT_SITES)[number]>(
      CO_DISTRICT_SITES.map((entry) => [entry.censusKey, entry]),
    );
    for (const key of expectedCensusKeys) {
      const entry = byKey.get(key);
      expect(entry, key).toBeDefined();
      expect(entry?.seats, key).toBe(5);
    }
  });
});
