import { describe, expect, it } from 'vitest';
import { fingerprintDirectory, rankDirectoryCandidates } from './directory-fingerprint.ts';
import type { DirectoryFingerprintInput } from './directory-fingerprint.ts';

describe('CMS and open-data endpoint fingerprint scorer', () => {
  it('identifies CivicPlus directories on .gov domains and predicts cms-directory with zero bespoke scraper', () => {
    const result = fingerprintDirectory({
      url: 'https://www.springfield.gov/Directory.aspx?did=12',
      title: 'City Council - Elected Officials',
      html: `
        <html><body>
          <div class="directoryListing h-card">
            <span class="p-name">Alex Rivera</span>
            <span class="p-job-title">Council Member, District 2</span>
            <span>Term expires 2028</span>
          </div>
          <footer>City Hall, 100 Main St, Springfield • clerk@springfield.gov</footer>
        </body></html>
      `,
      headers: { 'X-CivicPlus': '1' },
    });

    expect(result.eligible).toBe(true);
    expect(result.platform).toBe('civicplus');
    expect(result.predictedParser).toBe('cms-directory');
    expect(result.zeroBespokeScraper).toBe(true);
    expect(result.domainTier).toBe('official_gov');
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.rejections).toEqual([]);
  });

  it('identifies Legistar portals and predicts legistar universal parser', () => {
    const result = fingerprintDirectory({
      url: 'https://seattle.legistar.com/DepartmentDetail.aspx?ID=1234',
      title: 'City Council Members',
      html: `
        <table class="rgMasterTable">
          <thead><tr><th>Name</th><th>Title</th><th>Term</th></tr></thead>
          <tbody><tr><td>Jordan Lee</td><td>Council Member, District 1</td><td>2024-2028</td></tr></tbody>
        </table>
      `,
    });

    expect(result.eligible).toBe(true);
    expect(result.platform).toBe('legistar');
    expect(result.predictedParser).toBe('legistar');
    expect(result.zeroBespokeScraper).toBe(true);
    expect(result.domainTier).toBe('official_hosted');
  });

  it('identifies ArcGIS FeatureServer and Socrata open-data endpoints and predicts arcgis-officials', () => {
    const arcgis = fingerprintDirectory({
      url: 'https://services.arcgis.com/abc123/arcgis/rest/services/Elected_Officials/FeatureServer/0',
      title: 'County Commissioners and Elected Officials',
      html: '{"geometryType":"esriGeometryPolygon","features":[{"attributes":{"Name":"Sam Taylor","Office":"County Commissioner","District":"District 3"}}]}',
      headers: { 'X-Esri-Request-Id': 'req-1' },
    });
    expect(arcgis.eligible).toBe(true);
    expect(arcgis.platform).toBe('arcgis');
    expect(arcgis.predictedParser).toBe('arcgis-officials');
    expect(arcgis.zeroBespokeScraper).toBe(true);

    const socrata = fingerprintDirectory({
      url: 'https://data.wa.gov/resource/abcd-1234.json',
      title: 'Elected Officials Roster',
      html: '[{"official_name":"Morgan Chen","title":"City Council Member","district":"Ward 4"}]',
      headers: { 'X-Socrata-RequestId': 's-1', 'X-SODA2-Fields': '["official_name","title"]' },
    });
    expect(socrata.eligible).toBe(true);
    expect(socrata.platform).toBe('socrata');
    expect(socrata.predictedParser).toBe('arcgis-officials');
    expect(socrata.zeroBespokeScraper).toBe(true);
    expect(socrata.domainTier).toBe('official_gov');
  });

  it('identifies Granicus, Revize, Finalsite, Streamline, and structured WordPress directories', () => {
    const granicus = fingerprintDirectory({
      url: 'https://www.bouldercolorado.gov/boards-and-commissions',
      title: 'City Council Members',
      html: '<div class="oc-list granicus"><h2>City Council</h2><div class="board-member">Mayor Pro Tem, At-Large</div></div>',
    });
    expect(granicus.platform).toBe('granicus');
    expect(granicus.predictedParser).toBe('cms-directory');

    const revize = fingerprintDirectory({
      url: 'https://www.ci.canton.oh.us/council',
      title: 'City Council Elected Officials',
      html: '<div class="rz_content">Powered by Revize<h2>City Council</h2><p>Ward 1 Council Member, Term expires 2027</p></div>',
    });
    expect(revize.platform).toBe('revize');
    expect(revize.domainTier).toBe('official_gov');
    expect(revize.predictedParser).toBe('cms-directory');

    const finalsite = fingerprintDirectory({
      url: 'https://www.oaklandusd.org/board-of-education',
      title: 'School Board Members',
      html: '<div class="fsConstituentItem"><span class="fsFullName">Jamie Park</span><span>Board of Education, District 2</span></div>',
    });
    expect(finalsite.platform).toBe('finalsite');
    expect(finalsite.domainTier).toBe('civic_other');
    expect(finalsite.predictedParser).toBe('cms-directory');

    const streamline = fingerprintDirectory({
      url: 'https://www.pinecreekmd.getstreamline.com/board-of-directors',
      title: 'Board of Directors',
      html: '<h1>Pine Creek Metropolitan District</h1><h2>Board of Directors</h2><article><a class="inner"><header><h3>Casey Brooks</h3></header><p class="teaser"><strong>Position:</strong> Director<br><strong>Term:</strong> 2025-2029<br></p></a></article>',
    });
    expect(streamline.platform).toBe('streamline');
    expect(streamline.predictedParser).toBe('cms-directory');

    const wpStructured = fingerprintDirectory({
      url: 'https://www.townofexample.gov/city-council',
      title: 'City Council',
      html: '<meta name="generator" content="WordPress 6.6"><table><thead><tr><th>Name</th><th>Title</th><th>District</th><th>Term</th></tr></thead><tbody><tr><td>Taylor Reed</td><td>Council Member</td><td>District 1</td><td>Term expires 2028</td></tr></tbody></table>',
    });
    expect(wpStructured.platform).toBe('wordpress');
    expect(wpStructured.predictedParser).toBe('cms-directory');

    const wpBlogOnly = fingerprintDirectory({
      url: 'https://www.townofexample.gov/news/welcome',
      title: 'Mayor Newsletter',
      html: '<meta name="generator" content="WordPress 6.6"><article><p>Welcome to our spring park cleanup!</p></article>',
    });
    expect(wpBlogOnly.platform).toBe('wordpress');
    expect(wpBlogOnly.predictedParser).toBe('none');
    expect(wpBlogOnly.zeroBespokeScraper).toBe(false);
  });

  it('strictly rejects PII-heavy, candidate-only, non-incumbent, unofficial, and unsafe pages', () => {
    const piiVoter = fingerprintDirectory({
      url: 'https://www.examplecounty.gov/officials-contact',
      title: 'Elected Officials Home Address Directory',
      html: '<p>Home Address: 412 Oak Ln. Personal email: jane.doe@gmail.com, john.smith@yahoo.com. Date of birth: 04/12/1972.</p>',
    });
    expect(piiVoter.eligible).toBe(false);
    expect(piiVoter.rejections).toContain('pii_heavy');
    expect(piiVoter.predictedParser).toBe('none');
    expect(piiVoter.score).toBe(0);

    const candidatePage = fingerprintDirectory({
      url: 'https://www.examplecounty.gov/elections/2026-certified-candidates',
      title: '2026 Certified Candidates on the Ballot',
      html: '<h1>Qualified Candidates Who Filed</h1><table><tr><th>Name</th><th>Office</th></tr></table>',
    });
    expect(candidatePage.eligible).toBe(false);
    expect(candidatePage.rejections).toContain('candidate_only');
    expect(candidatePage.score).toBe(0);

    const staffDir = fingerprintDirectory({
      url: 'https://www.examplecity.gov/staff-directory',
      title: 'City Employee Directory',
      html: '<h1>Staff Directory</h1><p>Department phone directory for city employees.</p>',
    });
    expect(staffDir.eligible).toBe(false);
    expect(staffDir.rejections).toContain('non_incumbent_directory');

    const historical = fingerprintDirectory({
      url: 'https://www.examplecity.gov/former-mayors',
      title: 'Former Mayors Archive',
      html: '<h1>Past Mayors of Example City (1890-2020)</h1>',
    });
    expect(historical.eligible).toBe(false);
    expect(historical.rejections).toContain('non_incumbent_directory');

    const aggregator = fingerprintDirectory({
      url: 'https://ballotpedia.org/Seattle_City_Council',
      title: 'Seattle City Council Members',
      html: '<table><tr><th>Name</th><th>District</th></tr></table>',
    });
    expect(aggregator.eligible).toBe(false);
    expect(aggregator.rejections).toContain('unofficial_domain');

    const unsafe = fingerprintDirectory({
      url: 'javascript:alert(1)',
    });
    expect(unsafe.eligible).toBe(false);
    expect(unsafe.rejections).toEqual(['unsafe_url']);
  });

  it('deterministically ranks candidate directories with high-confidence zero-bespoke .gov sources first', () => {
    const inputs: DirectoryFingerprintInput[] = [
      {
        url: 'https://ballotpedia.org/City_Council',
        title: 'City Council',
        html: '<table><tr><th>Name</th><th>District</th></tr></table>',
      },
      {
        url: 'https://www.townofexample.gov/news',
        title: 'City Council Update',
        html: '<meta name="generator" content="WordPress 6.6"><p>City Council meets Tuesday.</p>',
      },
      {
        url: 'https://www.springfield.gov/Directory.aspx?did=5',
        title: 'City Council - Elected Officials',
        html: '<div class="directoryListing h-card"><span class="p-name">Alex Rivera</span><span>Council Member, District 1, Term expires 2028</span></div>',
        headers: { 'X-CivicPlus': '1' },
      },
      {
        url: 'https://seattle.legistar.com/DepartmentDetail.aspx?ID=9',
        title: 'City Council Members',
        html: '<table class="rgMasterTable"><thead><tr><th>Name</th><th>Title</th><th>District</th></tr></thead></table>',
      },
    ];

    const rankedA = rankDirectoryCandidates(inputs);
    const rankedB = rankDirectoryCandidates([...inputs].reverse());
    expect(rankedA).toEqual(rankedB);
    expect(rankedA[0]?.url).toBe('https://www.springfield.gov/Directory.aspx?did=5');
    expect(rankedA[1]?.url).toBe('https://seattle.legistar.com/DepartmentDetail.aspx?ID=9');
    expect(rankedA[rankedA.length - 1]?.eligible).toBe(false);
  });
});
