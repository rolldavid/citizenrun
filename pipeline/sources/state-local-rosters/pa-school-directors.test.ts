import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { matchDirectoryUnit, type DirectoryUnitRef } from '../../stages/local/directory-match.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PA_SCHOOL_DIRECTORS,
  PA_SCHOOL_DIRECTORS_SITEMAP_URL,
  directorsBlockHash,
  isExcludedPaSchoolSlug,
  isPaSchoolTermExpired,
  normalizePaSchoolCounty,
  paSchoolDistrictCountyKey,
  paSchoolTermTurnDate,
  parsePaSchoolDistrictPage,
  parsePaSchoolEntitySitemap,
  readPaSchoolDirectors,
} from './pa-school-directors.ts';

function districtPageHtml(input: {
  readonly title: string;
  readonly countySlug?: string;
  readonly countyLabel?: string;
  readonly website?: string;
  readonly notice?: string;
  readonly directors: readonly {
    readonly name: string;
    readonly role?: string;
    readonly years?: string;
    readonly term: string;
  }[];
}): string {
  const breadcrumb =
    input.countySlug && input.countyLabel
      ? `<ul class="breadcrumbs"><li><a href="https://greatpaschools.com/county/${input.countySlug}/" class="breadcrumbs__link">${input.countyLabel}</a></li></ul>`
      : '';
  const visitLink = input.website
    ? `<a class="button" href="${input.website}">Visit Website</a>`
    : '';
  const noticeHtml = input.notice ? `<p class="district-notice">${input.notice}</p>` : '';
  const rowsHtml = input.directors
    .map(
      (d) => `
      <tr>
        <td>
          <strong>${d.name}</strong>
          <div class="sub-text">${d.role ?? ''}</div>
        </td>
        <td>${d.years ?? '3'}</td>
        <td>${d.term}</td>
        <td></td>
      </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html>
  <body>
    <header>
      <h1>${input.title}</h1>
      ${breadcrumb}
      ${visitLink}
      ${noticeHtml}
    </header>
    <details class="district-section">
      <div class="district-section__inner">
        <h3 class="district-section__sub-header">Superintendent of Schools: <span>Pat Admin</span></h3>
        <h3 class="district-section__sub-header">School Board Directors *</h3>
        <div class="table__wrapper">
          <table class="table table--condensed">
            <thead>
              <tr>
                <th>Name</th>
                <th>Total Years of Service</th>
                <th class="nowrap">Current Term</th>
                <th>School Director Training Certificate</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  </body>
</html>`;
}

const SAMPLE_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://greatpaschools.com/school-entity/coudersport-area-school-district/</loc><lastmod>2020-03-04T17:00:57+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/riverside-school-district/</loc><lastmod>2020-03-04T17:01:00+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/riverside-beaver-county-school-district/</loc><lastmod>2020-03-04T17:01:10+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/the-school-district-of-lancaster/</loc><lastmod>2020-03-04T17:01:20+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/the-school-district-of-haverford-twp/</loc><lastmod>2020-03-04T17:01:30+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/the-school-district-of-philadelphia/</loc><lastmod>2020-03-04T17:02:00+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/hazleton-area-career-center/</loc><lastmod>2016-08-17T19:31:26+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/beaver-county-ctc/</loc><lastmod>2020-03-04T17:03:00+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/admiral-peary-avts/</loc><lastmod>2020-03-04T17:03:10+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/bethlehem-area-vo-tech-school/</loc><lastmod>2020-03-04T17:03:20+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/jeff-tech/</loc><lastmod>2020-03-04T17:03:30+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/intermediate-unit-1/</loc><lastmod>2020-03-04T17:04:00+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/philadelphia-iu-26/</loc><lastmod>2020-03-04T17:04:10+00:00</lastmod></url>
  <url><loc>https://greatpaschools.com/school-entity/allegheny-iu/</loc><lastmod>2020-03-04T17:04:20+00:00</lastmod></url>
  <url><loc>https://example.org/school-entity/other-state-school-district/</loc></url>
</urlset>`;

const NINE_COUDERSPORT_DIRECTORS = [
  { name: 'Carol Carts', role: 'Board President', years: '9', term: '2025-2029' },
  { name: 'Dr. Sharon Deutschlander', role: 'Board Vice President', years: '7', term: '2023-2027' },
  { name: 'Lisa Bretz', term: '2023-2027' },
  { name: 'Michelle Brown, Ed.D.', term: '2023-2027' },
  { name: 'Jordan Caldwell', years: '< 1 year', term: '2026-2027' },
  { name: 'Amanda DeLong', term: '2025-2029' },
  { name: 'Ken Johnston Jr.', term: '2023-2027' },
  { name: 'Kari Kurtz', term: '2025-2029' },
  { name: 'Paul Simcoe', term: '2025-2027' },
] as const;

const RIVERSIDE_LACKAWANNA_HTML = districtPageHtml({
  title: 'Riverside School District',
  countySlug: 'lackawanna',
  countyLabel: 'Lackawanna County',
  website: 'http://riversidesd.com',
  directors: [
    { name: 'Anthony Mattioli', role: 'Board President', term: '2023-2027' },
    { name: 'Laura Kobeski', role: 'Board Vice President', term: '2023-2027' },
    { name: 'Carol Armstrong', term: '2025-2029' },
    { name: 'Mary Burke', term: '2025-2029' },
    { name: 'Barbara Fedor', term: '2025-2029' },
    { name: 'Linda Joyce', term: '2023-2027' },
    { name: 'Brandi Luckasavage', term: '2023-2027' },
    { name: 'Marion Maurer', term: '2025-2029' },
    { name: 'Mary McHugh', term: '2023-2027' },
  ],
});

const RIVERSIDE_BEAVER_HTML = districtPageHtml({
  title: 'Riverside Beaver County School District',
  countySlug: 'beaver',
  countyLabel: 'Beaver County',
  website: 'http://www.riverside.k12.pa.us',
  directors: [
    { name: 'Shawn Plassmeyer', role: 'Board President', term: '2023-2027' },
    { name: 'Christy Hughes', role: 'Board Vice President', term: '2023-2027' },
    { name: 'Joe Anderson', term: '2025-2029' },
    { name: 'Chris Chill', term: '2025-2029' },
    { name: 'Mike Hunter', term: '2025-2029' },
    { name: 'Daniel Kelosky', term: '2025-2029' },
    { name: 'Kasey Kraus', term: '2023-2027' },
    { name: 'Alexis Pflugh', term: '2023-2027' },
    { name: 'Dr. David Steinbach', term: '2023-2027' },
  ],
});

describe('Pennsylvania school directors reader', () => {
  it('filters the sitemap to eligible school districts and skips Philadelphia, CTCs, AVTS, vo-tech, and IUs', () => {
    const urls = parsePaSchoolEntitySitemap(SAMPLE_SITEMAP);
    expect(urls).toEqual([
      'https://greatpaschools.com/school-entity/coudersport-area-school-district/',
      'https://greatpaschools.com/school-entity/riverside-beaver-county-school-district/',
      'https://greatpaschools.com/school-entity/riverside-school-district/',
      'https://greatpaschools.com/school-entity/the-school-district-of-haverford-twp/',
      'https://greatpaschools.com/school-entity/the-school-district-of-lancaster/',
    ]);

    expect(isExcludedPaSchoolSlug('the-school-district-of-philadelphia')).toBe(true);
    expect(isExcludedPaSchoolSlug('hazleton-area-career-center')).toBe(true);
    expect(isExcludedPaSchoolSlug('beaver-county-ctc')).toBe(true);
    expect(isExcludedPaSchoolSlug('admiral-peary-avts')).toBe(true);
    expect(isExcludedPaSchoolSlug('bethlehem-area-vo-tech-school')).toBe(true);
    expect(isExcludedPaSchoolSlug('intermediate-unit-1')).toBe(true);
    expect(isExcludedPaSchoolSlug('philadelphia-iu-26')).toBe(true);
    expect(isExcludedPaSchoolSlug('allegheny-iu')).toBe(true);
    expect(isExcludedPaSchoolSlug('riverside-school-district')).toBe(false);
    expect(isExcludedPaSchoolSlug('riverside-beaver-county-school-district')).toBe(false);
  });

  it('parses all 9 school directors with roles, 4-year and 1- or 2-year appointee/unexpired terms, and strips honorifics/credentials', () => {
    const html = districtPageHtml({
      title: 'Coudersport Area School District',
      countySlug: 'potter',
      countyLabel: 'Potter County',
      website: 'http://www.coudyschools.net',
      directors: NINE_COUDERSPORT_DIRECTORS,
    });

    const parsed = parsePaSchoolDistrictPage(html, {
      sourceUrl: 'https://greatpaschools.com/school-entity/coudersport-area-school-district/',
      readOn: '2026-12-26',
    });

    expect(parsed.skippedReason).toBeNull();
    expect(parsed.county).toBe('Potter County');
    expect(parsed.rows).toHaveLength(9);
    expect(parsed.unread).toEqual([]);

    const byName = new Map(parsed.rows.map((r) => [r.holder?.full, r]));
    expect(byName.get('Carol Carts')).toMatchObject({
      directory: PA_SCHOOL_DIRECTORS.key,
      unit: {
        state: 'PA',
        name: 'Coudersport Area School District',
        kind: 'school_district',
        county: 'Potter County',
      },
      officeTitle: 'School Director',
      bodyName: 'Board of School Directors',
      role: 'Board President',
      termStart: '2025',
      termEnd: '2029',
      bodySize: 9,
      selection: 'elected',
      unitSite: 'https://www.coudyschools.net',
    });
    expect(byName.get('Sharon Deutschlander')?.role).toBe('Board Vice President');
    expect(byName.get('Michelle Brown')?.termEnd).toBe('2027');
    expect(byName.get('Jordan Caldwell')).toMatchObject({
      termStart: '2026',
      termEnd: '2027',
      selection: 'elected',
    });
    expect(byName.get('Paul Simcoe')).toMatchObject({
      termStart: '2025',
      termEnd: '2027',
      selection: 'elected',
    });
    expect(byName.get('Ken Johnston Jr.')?.holder?.suffix).toBe('jr');
    expect(parsed.digest).toBe(directorsBlockHash(parsed.rows));
  });

  it('qualifies every row with county and disambiguates both Riverside school districts (Lackawanna vs Beaver)', () => {
    const lackawanna = parsePaSchoolDistrictPage(RIVERSIDE_LACKAWANNA_HTML, {
      sourceUrl: 'https://greatpaschools.com/school-entity/riverside-school-district/',
      readOn: '2026-12-26',
    });
    const beaver = parsePaSchoolDistrictPage(RIVERSIDE_BEAVER_HTML, {
      sourceUrl:
        'https://greatpaschools.com/school-entity/riverside-beaver-county-school-district/',
      readOn: '2026-12-26',
    });

    expect(lackawanna.rows).toHaveLength(9);
    expect(beaver.rows).toHaveLength(9);
    expect(lackawanna.rows.every((r) => r.unit.county === 'Lackawanna County')).toBe(true);
    expect(beaver.rows.every((r) => r.unit.county === 'Beaver County')).toBe(true);

    // Even when two districts share the exact same name "Riverside School District", county keys differ.
    expect(paSchoolDistrictCountyKey('Riverside School District', 'Lackawanna County')).not.toBe(
      paSchoolDistrictCountyKey('Riverside School District', 'Beaver County'),
    );

    // Verify downstream county-qualified join via matchDirectoryUnit with identical unit names.
    const units: readonly DirectoryUnitRef[] = [
      {
        source_key: 'pa:county:lackawanna',
        kind: 'county',
        name: 'Lackawanna County',
        state: 'PA',
      },
      {
        source_key: 'pa:county:beaver',
        kind: 'county',
        name: 'Beaver County',
        state: 'PA',
      },
      {
        source_key: 'pa:sd:4220190',
        kind: 'school_district',
        name: 'Riverside School District',
        state: 'PA',
        county: 'Lackawanna County',
        parent_key: 'pa:county:lackawanna',
      },
      {
        source_key: 'pa:sd:4220220',
        kind: 'school_district',
        name: 'Riverside School District',
        state: 'PA',
        county: 'Beaver County',
        parent_key: 'pa:county:beaver',
      },
    ];

    const firstLackawanna = lackawanna.rows[0];
    expect(firstLackawanna).toBeDefined();
    expect(
      matchDirectoryUnit(
        {
          unit_name: firstLackawanna?.unit.name ?? '',
          unit_kind: firstLackawanna?.unit.kind ?? null,
          unit_county: firstLackawanna?.unit.county ?? null,
        },
        units,
      ),
    ).toBe('pa:sd:4220190');

    // A Riverside row in Beaver County resolves ONLY to Beaver's unit, never Lackawanna's.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Riverside School District',
          unit_kind: 'school_district',
          unit_county: 'Beaver County',
        },
        units,
      ),
    ).toBe('pa:sd:4220220');

    // Without a county qualifier, identical names must stay ambiguous (null), never guess.
    expect(
      matchDirectoryUnit(
        {
          unit_name: 'Riverside School District',
          unit_kind: 'school_district',
          unit_county: null,
        },
        units,
      ),
    ).toBeNull();
  });

  it('skips Philadelphia, CTCs, IUs, missing-county pages, and state-receiver / appointed-board pages', () => {
    const philadelphiaHtml = districtPageHtml({
      title: 'The School District of Philadelphia',
      countySlug: 'philadelphia',
      countyLabel: 'Philadelphia County',
      directors: [{ name: 'Reginald Streater', role: 'Board President', term: '2025-2029' }],
    });
    expect(
      parsePaSchoolDistrictPage(philadelphiaHtml, {
        sourceUrl: 'https://greatpaschools.com/school-entity/the-school-district-of-philadelphia/',
        readOn: '2026-12-26',
      }),
    ).toMatchObject({ rows: [], skippedReason: 'excluded_entity' });

    const ctcHtml = districtPageHtml({
      title: 'Hazleton Area Career Center',
      countySlug: 'luzerne',
      countyLabel: 'Luzerne County',
      directors: [{ name: 'Alex Morgan', term: '2025-2029' }],
    });
    expect(
      parsePaSchoolDistrictPage(ctcHtml, {
        sourceUrl: 'https://greatpaschools.com/school-entity/hazleton-area-career-center/',
        readOn: '2026-12-26',
      }),
    ).toMatchObject({ rows: [], skippedReason: 'excluded_entity' });

    const iuHtml = districtPageHtml({
      title: 'Intermediate Unit 1',
      countySlug: 'washington',
      countyLabel: 'Washington County',
      directors: [{ name: 'Alex Morgan', term: '2025-2029' }],
    });
    expect(
      parsePaSchoolDistrictPage(iuHtml, {
        sourceUrl: 'https://greatpaschools.com/school-entity/intermediate-unit-1/',
        readOn: '2026-12-26',
      }),
    ).toMatchObject({ rows: [], skippedReason: 'excluded_entity' });

    const receiverHtml = districtPageHtml({
      title: 'Example Recovery School District',
      countySlug: 'delaware',
      countyLabel: 'Delaware County',
      notice: 'This district is operating under a state receiver appointed by court order.',
      directors: [{ name: 'Alex Morgan', term: '2025-2029' }],
    });
    expect(
      parsePaSchoolDistrictPage(receiverHtml, {
        sourceUrl: 'https://greatpaschools.com/school-entity/example-recovery-school-district/',
        readOn: '2026-12-26',
      }),
    ).toMatchObject({ rows: [], skippedReason: 'state_receiver' });

    const noCountyHtml = districtPageHtml({
      title: 'Orphan Area School District',
      directors: [{ name: 'Alex Morgan', term: '2025-2029' }],
    });
    expect(
      parsePaSchoolDistrictPage(noCountyHtml, {
        sourceUrl: 'https://greatpaschools.com/school-entity/orphan-area-school-district/',
        readOn: '2026-12-26',
      }),
    ).toMatchObject({ rows: [], skippedReason: 'missing_county' });

    expect(normalizePaSchoolCounty('Philadelphia County')).toBeNull();
    expect(normalizePaSchoolCounty('McKean')).toBe('McKean County');
  });

  it('never treats tax firms, collectors, corporations, vacant rows, or expired terms as school directors and drops out-of-state website links', () => {
    const html = districtPageHtml({
      title: 'Palmyra Area School District',
      countySlug: 'lebanon',
      countyLabel: 'Lebanon County',
      website: 'https://palmyraschools.com/',
      directors: [
        { name: 'Joshua Jones', role: 'Board President', term: '2026-2027' },
        { name: 'Christine Fisher', role: 'Board Vice President', term: '2025-2029' },
        { name: 'Berkheimer Tax Administrator', term: '2025-2029' },
        { name: 'Keystone Collections Group', term: '2025-2029' },
        { name: 'Jordan Tax Service Inc.', term: '2025-2029' },
        { name: 'HAB-DLT Municipal Tax Collector', term: '2025-2029' },
        { name: 'Smith & Associates LLP', term: '2025-2029' },
        { name: '', term: '2026-2027' },
        { name: 'Vacant Seat', term: '2025-2029' },
        { name: 'Former Member', term: '2021-2025' },
        { name: 'Pat Expired', term: '2022-2026' },
      ],
    });

    const parsed = parsePaSchoolDistrictPage(html, {
      sourceUrl: 'https://greatpaschools.com/school-entity/palmyra-area-school-district/',
      readOn: '2026-12-26',
    });

    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Christine Fisher', 'Joshua Jones']);
    // Out-of-state palmyraschools.com must be rejected.
    expect(parsed.rows.every((r) => r.unitSite === null)).toBe(true);

    // Verify PA statutory first Monday of December term turnover logic (24 P.S. § 3-303(a)).
    expect(paSchoolTermTurnDate(2026)).toBe('2026-12-07');
    expect(paSchoolTermTurnDate(2027)).toBe('2027-12-06');
    expect(isPaSchoolTermExpired(2026, '2026-12-06')).toBe(false);
    expect(isPaSchoolTermExpired(2026, '2026-12-07')).toBe(true);
    expect(isPaSchoolTermExpired(2027, '2026-12-26')).toBe(false);
  });

  it('strips inline personal contact info and enforces zero PII across rows and unreadLines', () => {
    const html = districtPageHtml({
      title: 'Galeton Area School District',
      countySlug: 'potter',
      countyLabel: 'Potter County',
      directors: [
        {
          name: 'Jane Miller jmiller@personal.example 814-555-0142',
          role: 'Board President 814-555-0142',
          term: '2025-2029',
        },
        {
          name: 'Robert Clark 412 Oak Street, Galeton, PA 16922',
          role: 'Board Vice President',
          term: '2023-2027',
        },
        {
          name: 'P.O. Box 77 personal@home.example',
          term: '2025-2029',
        },
      ],
    });

    const parsed = parsePaSchoolDistrictPage(html, {
      sourceUrl: 'https://greatpaschools.com/school-entity/galeton-area-school-district/',
      readOn: '2026-12-26',
    });

    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Jane Miller', 'Board President'],
      ['Robert Clark', 'Board Vice President'],
    ]);

    const serialized = JSON.stringify({ rows: parsed.rows, unread: parsed.unread });
    expect(serialized).not.toMatch(/555-0142|personal\.example|home\.example|Oak Street|Box 77/iu);
    for (const row of parsed.rows) {
      expect(looksPersonal(row.quote)).toBe(false);
      expect(looksPersonal(row.holder?.full ?? '')).toBe(false);
    }
    for (const line of parsed.unread) {
      expect(looksPersonal(line)).toBe(false);
    }
  });

  it('holds oversized boards (> 9 directors) into unread rather than publishing corrupted rosters', () => {
    const letters = [
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      'Echo',
      'Foxtrot',
      'Golf',
      'Hotel',
      'India',
      'Juliet',
    ];
    const tenDirectors = letters.map((surname) => ({
      name: `Alex ${surname}`,
      term: '2025-2029',
    }));
    const html = districtPageHtml({
      title: 'Oversized Area School District',
      countySlug: 'erie',
      countyLabel: 'Erie County',
      directors: tenDirectors,
    });

    const parsed = parsePaSchoolDistrictPage(html, {
      sourceUrl: 'https://greatpaschools.com/school-entity/oversized-area-school-district/',
      readOn: '2026-12-26',
    });
    expect(parsed.rows).toEqual([]);
    expect(parsed.skippedReason).toBe('oversized_board');
  });

  it('streams sitemap and district pages strictly with transientStream: true and preserves last-good snapshot when below floor', async () => {
    const pages: Readonly<Record<string, string>> = {
      [PA_SCHOOL_DIRECTORS_SITEMAP_URL]: SAMPLE_SITEMAP,
      'https://greatpaschools.com/school-entity/coudersport-area-school-district/':
        districtPageHtml({
          title: 'Coudersport Area School District',
          countySlug: 'potter',
          countyLabel: 'Potter County',
          directors: NINE_COUDERSPORT_DIRECTORS,
        }),
      'https://greatpaschools.com/school-entity/riverside-school-district/':
        RIVERSIDE_LACKAWANNA_HTML,
      'https://greatpaschools.com/school-entity/riverside-beaver-county-school-district/':
        RIVERSIDE_BEAVER_HTML,
    };

    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream, never fetch')),
      download: () => Promise.reject(new Error('must use transientStream, never download')),
      async stream(req, consume) {
        requests.push(req);
        const body = pages[req.url];
        if (body === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const buf = Buffer.from(body, 'utf8');
        const contentType = req.url.endsWith('.xml') ? 'application/xml' : 'text/html';
        const outcome = await consume(Readable.from([buf]), {
          status: 200,
          contentType,
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          contentType,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') });

    const okRead = await readPaSchoolDirectors(ctx, {
      minDistricts: 3,
      minHolders: 27,
    });
    expect(requests.every((r) => r.transientStream === true && r.class === 'adapter')).toBe(true);
    expect(requests.map((r) => r.url)).not.toContain(
      'https://greatpaschools.com/school-entity/the-school-district-of-philadelphia/',
    );
    expect(requests.map((r) => r.url)).not.toContain(
      'https://greatpaschools.com/school-entity/hazleton-area-career-center/',
    );
    expect(requests.map((r) => r.url)).not.toContain(
      'https://greatpaschools.com/school-entity/intermediate-unit-1/',
    );

    expect(okRead.kind).toBe('ok');
    if (okRead.kind === 'ok') {
      expect(okRead.directory).toBe(PA_SCHOOL_DIRECTORS.key);
      expect(okRead.rows).toHaveLength(27);
      expect(okRead.counts.holders).toBe(27);
      expect(okRead.counts.droppedContact).toBe(0);
      expect(okRead.failed).toEqual([
        'https://greatpaschools.com/school-entity/the-school-district-of-haverford-twp/',
        'https://greatpaschools.com/school-entity/the-school-district-of-lancaster/',
      ]);
    }

    // Now simulate a full run with default 480-district / 4,200-holder floor: it must keep the
    // saved last-good snapshot with its original readOn date instead of replacing with 27 rows.
    const nextCtx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-27T12:00:00.000Z'),
    });
    const preserved = await readPaSchoolDirectors(nextCtx);
    expect(preserved.kind).toBe('ok');
    if (preserved.kind === 'ok') {
      expect(preserved.rows).toHaveLength(27);
      expect(preserved.rows.every((r) => r.readOn === '2026-12-26')).toBe(true);
    }
  });

  it('places both Riverside school districts end-to-end via county disambiguation without colliding and skips Philadelphia/IU/CTC and tax firms', () => {
    const lackawannaPage = districtPageHtml({
      title: 'Riverside School District',
      countySlug: 'lackawanna',
      countyLabel: 'Lackawanna County',
      directors: [
        { name: 'Robin Alder', role: 'Board President', term: '2025-2029' },
        { name: 'Morgan Birch', role: 'Board Vice President', term: '2023-2027' },
        { name: 'Berkheimer Tax Associates', term: '2025-2029' },
      ],
    });
    const beaverPage = districtPageHtml({
      title: 'Riverside School District',
      countySlug: 'beaver',
      countyLabel: 'Beaver County',
      directors: [
        { name: 'Avery Cedar', role: 'Board President', term: '2025-2029' },
        { name: 'Quinn Maple', term: '2023-2027' },
        { name: 'Keystone Collections Group', term: '2025-2029' },
      ],
    });

    const parsedLack = parsePaSchoolDistrictPage(lackawannaPage, {
      sourceUrl: 'https://greatpaschools.com/school-entity/riverside-school-district/',
      readOn: '2026-12-26',
    });
    const parsedBeaver = parsePaSchoolDistrictPage(beaverPage, {
      sourceUrl:
        'https://greatpaschools.com/school-entity/riverside-beaver-county-school-district/',
      readOn: '2026-12-26',
    });
    expect(parsedLack.rows).toHaveLength(2);
    expect(parsedBeaver.rows).toHaveLength(2);

    const lackCounty = jurisdiction('census:998001', {
      kind: 'county',
      name: 'Lackawanna County',
      state: 'PA',
      census_active: true,
    });
    const beaverCounty = jurisdiction('census:998002', {
      kind: 'county',
      name: 'Beaver County',
      state: 'PA',
      census_active: true,
    });
    const lackDistrict = jurisdiction('census:998011', {
      kind: 'school_district',
      name: 'Riverside School District',
      state: 'PA',
      parent_key: lackCounty.source_key,
      census_active: true,
    });
    const beaverDistrict = jurisdiction('census:998012', {
      kind: 'school_district',
      name: 'Riverside School District',
      state: 'PA',
      parent_key: beaverCounty.source_key,
      census_active: true,
    });

    const lackOffice = office('pa-riverside-lackawanna-board', {
      title: 'Riverside School District Board of School Directors',
      jurisdiction_key: lackDistrict.source_key,
      district_key: 'tiger:unsd:4220190',
      seats: 9,
      body_size: 9,
      office_type_id: 'school-board',
    });
    const beaverOffice = office('pa-riverside-beaver-board', {
      title: 'Riverside School District Board of School Directors',
      jurisdiction_key: beaverDistrict.source_key,
      district_key: 'tiger:unsd:4220220',
      seats: 9,
      body_size: 9,
      office_type_id: 'school-board',
    });

    const holderRows = [...parsedLack.rows, ...parsedBeaver.rows]
      .map(directoryHolderOf)
      .filter((r) => r !== null);

    const placed = placeDirectoryRows({
      rows: holderRows,
      units: [lackCounty, beaverCounty, lackDistrict, beaverDistrict],
      offices: [bodyOfficeOf(lackOffice), bodyOfficeOf(beaverOffice)],
      records: new Map([
        [lackOffice.slug, lackOffice],
        [beaverOffice.slug, beaverOffice],
      ]),
      today: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
    });

    const byOffice = new Map<string, string[]>();
    for (const h of placed.holdings) {
      const list = byOffice.get(h.officeKey) ?? [];
      list.push(h.name);
      byOffice.set(h.officeKey, list);
    }
    expect(byOffice.get(lackOffice.slug)?.sort()).toEqual(['Morgan Birch', 'Robin Alder']);
    expect(byOffice.get(beaverOffice.slug)?.sort()).toEqual(['Avery Cedar', 'Quinn Maple']);
  });
});
