import { describe, expect, it } from 'vitest';
import {
  classifyVendorByDns,
  extractBoardSitemapUrls,
  extractSitemapIndexUrls,
  isBoardSitemapPath,
  isBrowserChallengeHtml,
  isElectedBoardSitemapPath,
  parseNewEnglandBoardSectionHtml,
  vendorRefusesPlainFetch,
} from './site-vendor.ts';

describe('site-vendor DNS classification and sitemap board discovery', () => {
  it('classifies major CMS vendors, new verified vendor signs, parked landers, and forwards', () => {
    expect(
      classifyVendorByDns({ cnames: ['district.apptegy.net'], ips: ['34.238.178.141'] }),
    ).toEqual({
      vendor: 'Apptegy',
      category: 'cms',
      refusesPlainFetch: false,
      untrustedSitemapDates: false,
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['104.17.71.73'] })).toMatchObject({
      vendor: 'Finalsite',
      category: 'cms',
      refusesPlainFetch: true,
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['52.154.57.236'] })).toMatchObject({
      vendor: 'Foxbright',
      category: 'cms',
      refusesPlainFetch: false,
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['34.210.195.109'] })).toMatchObject({
      vendor: 'Catapult CMS',
      category: 'cms',
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['150.171.109.152'] })).toMatchObject({
      vendor: 'MuniBit',
      category: 'cms',
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['15.197.225.128'] })).toMatchObject({
      vendor: 'GoDaddy forward',
      category: 'forward',
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['3.33.130.190'] })).toMatchObject({
      vendor: 'PARKED (GoDaddy sale page)',
      category: 'parked',
    });

    expect(classifyVendorByDns({ cnames: [], ips: ['207.38.75.42'] })).toMatchObject({
      vendor: 'CivicPlus Web Central',
      category: 'cms',
    });

    expect(classifyVendorByDns({ cnames: [], ips: [] })).toMatchObject({
      vendor: 'no DNS',
      category: 'no_dns',
    });
  });

  it('marks Finalsite, govAccess, OpenCities, and Municipal CMS as refusing while keeping Apptegy allowed', () => {
    expect(vendorRefusesPlainFetch('Finalsite')).toBe(true);
    expect(vendorRefusesPlainFetch('Granicus govAccess')).toBe(true);
    expect(vendorRefusesPlainFetch('Granicus OpenCities')).toBe(true);
    expect(vendorRefusesPlainFetch('Municipal CMS')).toBe(true);
    expect(vendorRefusesPlainFetch('Apptegy')).toBe(false);
    expect(vendorRefusesPlainFetch('CivicPlus Web Central')).toBe(false);
  });

  it('matches governing-body and school-board sitemap slugs and suppresses untrusted uniform dates', () => {
    expect(isBoardSitemapPath('/school-board')).toBe(true);
    expect(isBoardSitemapPath('/board-of-directors/')).toBe(true);
    expect(isBoardSitemapPath('/BoardofEducation.aspx')).toBe(true);
    expect(isBoardSitemapPath('/government/city-council')).toBe(true);
    expect(isBoardSitemapPath('/news/2026/04/school-board-update')).toBe(false);
    expect(isBoardSitemapPath('/planning-board')).toBe(false);

    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.somersetny.org/</loc><lastmod>2026-11-01</lastmod></url>
        <url><loc>https://www.somersetny.org/government/town-board</loc><lastmod>2026-12-10</lastmod></url>
        <url><loc>https://www.somersetny.org/BoardofEducation.aspx</loc><lastmod>2026-12-15</lastmod></url>
        <url><loc>https://www.somersetny.org/planning-board</loc><lastmod>2026-12-15</lastmod></url>
        <url><loc>https://other.org/school-board</loc><lastmod>2026-12-15</lastmod></url>
      </urlset>`;

    expect(extractBoardSitemapUrls(sitemap, 'somersetny.org', 'Revize')).toEqual([
      { url: 'https://www.somersetny.org/government/town-board', lastmod: '2026-12-10' },
      { url: 'https://www.somersetny.org/BoardofEducation.aspx', lastmod: '2026-12-15' },
    ]);

    // Untrusted date vendor (Weebly) suppresses lastmod while keeping discovered URLs
    expect(extractBoardSitemapUrls(sitemap, 'somersetny.org', 'Weebly')).toEqual([
      { url: 'https://www.somersetny.org/government/town-board', lastmod: null },
      { url: 'https://www.somersetny.org/BoardofEducation.aspx', lastmod: null },
    ]);
  });

  it('admits New England elected town boards strictly from the town allowlist and expands sitemap indexes', () => {
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://www.mendonma.gov/post-sitemap.xml</loc></sitemap>
        <sitemap><loc>https://www.mendonma.gov/page-sitemap.xml</loc></sitemap>
        <sitemap><loc>https://other.org/page-sitemap.xml</loc></sitemap>
      </sitemapindex>`;
    expect(extractSitemapIndexUrls(indexXml, 'mendonma.gov')).toEqual([
      'https://www.mendonma.gov/page-sitemap.xml',
    ]);

    const townSitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.mendonma.gov/211/Planning-Board</loc><lastmod>2026-11-05</lastmod></url>
        <url><loc>https://www.mendonma.gov/207/Taft-Library-Trustees</loc><lastmod>2026-11-05</lastmod></url>
        <url><loc>https://www.mendonma.gov/212/Parks-Commission</loc><lastmod>2026-11-05</lastmod></url>
        <url><loc>https://www.mendonma.gov/227/Board-of-Assessors</loc><lastmod>2026-11-05</lastmod></url>
        <url><loc>https://www.mendonma.gov/344/Board-of-Finance</loc><lastmod>2026-11-05</lastmod></url>
      </urlset>`;

    // Without an allowlist, appointed-elsewhere boards remain excluded.
    expect(isBoardSitemapPath('/211/Planning-Board')).toBe(false);
    expect(isElectedBoardSitemapPath('/344/Board-of-Finance', ['planning-board'])).toBeNull();

    // With Mendon's verified elected boards, only those boards are admitted (Board of Finance stays out).
    const found = extractBoardSitemapUrls(townSitemap, 'mendonma.gov', 'CivicPlus Web Central', {
      electedBoardKinds: [
        'planning-board',
        'library-trustees',
        'parks-recreation',
        'board-of-assessors',
      ],
    });
    expect(found.map((c) => [c.url, c.boardKind])).toEqual([
      ['https://www.mendonma.gov/211/Planning-Board', 'planning-board'],
      ['https://www.mendonma.gov/207/Taft-Library-Trustees', 'library-trustees'],
      ['https://www.mendonma.gov/212/Parks-Commission', 'parks-recreation'],
      ['https://www.mendonma.gov/227/Board-of-Assessors', 'board-of-assessors'],
    ]);
  });

  it('parses New England board sections cleanly, drops alternates/expired 2026 terms/contacts, repairs split years, and stops on challenges', () => {
    expect(
      isBrowserChallengeHtml('<html><body>Checking your browser before accessing</body></html>'),
    ).toBe(true);
    expect(isBrowserChallengeHtml('<html><body><h1>Board Members</h1></body></html>')).toBe(false);

    const html = `
      <html><body>
        <h2>School Committee</h2>
        <table>
          <tr><td>Jordan Sample, Chair (603-555-0100)</td><td>Term ends 202 8</td></tr>
          <tr><td>Taylor Example</td><td>2029</td></tr>
          <tr><td>Casey Alternate, Alternate</td><td>2028</td></tr>
          <tr><td>Morgan Past</td><td>Term expires 2026</td></tr>
          <tr><td>Seat 5</td><td>Vacant</td></tr>
          <tr><td>Pat Clerk, Recording Secretary</td><td>2028</td></tr>
        </table>
        <h2>Contact Us</h2>
        <p>Office Phone 603-555-0199</p>
      </body></html>`;

    const parsed = parseNewEnglandBoardSectionHtml(html, {
      readYear: 2027,
      targetHeading: /school\s+(?:committee|board)/i,
    });
    expect(parsed.browserChallenge).toBe(false);
    expect(parsed.currentMembers).toEqual([
      { name: 'Jordan Sample', role: 'Chair', termEndYear: 2028 },
      { name: 'Taylor Example', role: null, termEndYear: 2029 },
    ]);
    expect(parsed.heldExpiredCount).toBe(1);
    expect(parsed.skippedNonVotingCount).toBe(2);
    expect(parsed.vacantCount).toBe(1);
  });
});
