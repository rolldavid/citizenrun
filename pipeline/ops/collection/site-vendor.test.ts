import { describe, expect, it } from 'vitest';
import {
  classifyVendorByDns,
  extractBoardSitemapUrls,
  isBoardSitemapPath,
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
});
