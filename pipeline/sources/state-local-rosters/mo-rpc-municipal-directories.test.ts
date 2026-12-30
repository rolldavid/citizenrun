import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MO_MARKTWAINCOG_KEY,
  MO_MARKTWAINCOG_LANDING_URL,
  MO_NWMORCOG_KEY,
  MO_NWMORCOG_LANDING_URL,
  MO_OFRPC_KEY,
  MO_OFRPC_LANDING_URL,
  discoverMarkTwainCountyUrls,
  discoverNwmorcogPdfUrl,
  discoverOfrpcCityUrls,
  parseMarkTwainCountyPage,
  parseNwmorcogDirectoryPages,
  parseOfrpcCityPage,
  readMoMarkTwainCogDirectory,
  readMoOfrpcDirectory,
} from './mo-rpc-municipal-directories.ts';

describe('Missouri Regional Planning Commission municipal directories', () => {
  describe('Northwest Missouri RCOG (NWMORCOG) directory', () => {
    it('discovers the Public Officials Directory PDF URL strictly on nwmorcog.org', () => {
      const html = `
        <html><body>
          <a href="https://evil.example.test/fake-directory.pdf">Public Officials Directory</a>
          <a href="https://www.nwmorcog.org/_files/ugd/sample_directory_2025.pdf">PUBLIC OFFICIALS DIRECTORY</a>
        </body></html>
      `;
      expect(discoverNwmorcogPdfUrl(html)).toBe(
        'https://www.nwmorcog.org/_files/ugd/sample_directory_2025.pdf',
      );
    });

    it('extracts municipal Mayors, Council Members, Aldermen, Trustees, and unitSite while skipping federal/state/county pages, clerks, and PII', () => {
      const pages = [
        '2025\nANNUAL REPORT AND PUBLIC OFFICIALS DIRECTORY',
        'FEDERAL OFFICIALS\nU.S. Senator\nSAMPLE SENATOR\nMISSOURI STATE LEGISLATORS\nState Representative\nSample Rep',
        'ATCHISON COUNTY, POPULATION 5,305\nMorgan Vance, Presiding Commissioner\nAvery Brooks, Commissioner\nDevon Lane, County Clerk',
        [
          'ATCHISON COUNTY',
          'MAPLETON, population 648',
          'Hannah Sterling, Mayor',
          'Phone: 660-555-0101',
          'Email: mayor@mapleton.example.gov',
          'Jordan Pierce, Clerk',
          'Council Members: Lucas Bennett, Claire Novak,',
          'Owen Caldwell, Tessa Graham',
          'Council Meeting: 3rd Wednesday, 6 p.m.',
          'Address: 100 Main St, Mapleton, MO 64446',
          'Website: https://www.mapletonmo.example.gov',
          'OAKDALE, population 412',
          'Caleb Foster, Mayor',
          'Riley Mercer, Clerk and City Administrator',
          'Board of Aldermen: Nora Jensen, Elliot Shaw',
          'Board of Aldermen Meeting: 1st Tuesday, 7 p.m.',
          'PINEVILLE, population 118',
          'Samuel Ortiz, Chairman',
          'Dana Keller, Clerk',
          'Board of Trustees: Samuel Ortiz, Grace Coleman, Victor Hayes',
          'Board of Trustees Meeting: Varies',
        ].join('\n'),
      ];

      const parsed = parseNwmorcogDirectoryPages(pages, {
        sourceUrl: 'https://www.nwmorcog.org/_files/ugd/sample_directory_2025.pdf',
        readOn: '2026-12-30',
      });

      expect(parsed.editionYear).toBe('2025');
      const mapleton = parsed.rows.filter((r) => r.unit.name === 'Mapleton');
      expect(mapleton.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
        ['Mayor', 'Hannah Sterling'],
        ['Council Member', 'Lucas Bennett'],
        ['Council Member', 'Claire Novak'],
        ['Council Member', 'Owen Caldwell'],
        ['Council Member', 'Tessa Graham'],
      ]);
      expect(mapleton[0]?.unit.county).toBe('Atchison');
      expect(mapleton[0]?.unitSite).toBe('https://www.mapletonmo.example.gov');

      const oakdale = parsed.rows.filter((r) => r.unit.name === 'Oakdale');
      expect(oakdale.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
        ['Mayor', 'Caleb Foster'],
        ['Alderperson', 'Nora Jensen'],
        ['Alderperson', 'Elliot Shaw'],
      ]);

      const pineville = parsed.rows.filter((r) => r.unit.name === 'Pineville');
      expect(pineville.every((r) => r.unit.kind === 'village')).toBe(true);
      expect(pineville.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
        ['Chairman', 'Samuel Ortiz'],
        ['Trustee', 'Samuel Ortiz'],
        ['Trustee', 'Grace Coleman'],
        ['Trustee', 'Victor Hayes'],
      ]);

      // Clerks, administrators, county commissioners, state/federal officials, and PII are excluded.
      const serialized = JSON.stringify(parsed.rows);
      expect(serialized).not.toContain('Jordan Pierce');
      expect(serialized).not.toContain('Riley Mercer');
      expect(serialized).not.toContain('Dana Keller');
      expect(serialized).not.toContain('Morgan Vance');
      expect(serialized).not.toContain('660-555-0101');
      expect(serialized).not.toContain('mayor@mapleton.example.gov');
      expect(serialized).not.toContain('100 Main St');

      // Turnover hold triggers on and after Missouri April 6, 2027 election.
      const held = parseNwmorcogDirectoryPages(pages, {
        sourceUrl: 'https://www.nwmorcog.org/_files/ugd/sample_directory_2025.pdf',
        readOn: '2027-04-06',
      });
      expect(held.rows).toHaveLength(0);
    });
  });

  describe('Mark Twain Regional Council of Governments (MTRCOG) directory', () => {
    it('discovers all county local-officials URLs and parses municipal Mayors and village Chairmen while skipping county officers and clerks', async () => {
      const landingHtml = `
        <html><body>
          <a href="/audrain-county-local-officials">Audrain County</a>
          <a href="/macon-county-local-officials">Macon County</a>
          <a href="https://evil.example.test/pike-county-local-officials">Bad</a>
        </body></html>
      `;
      const countyUrls = discoverMarkTwainCountyUrls(landingHtml);
      expect(countyUrls).toEqual([
        { url: 'https://www.marktwaincog.com/audrain-county-local-officials', county: 'Audrain' },
        { url: 'https://www.marktwaincog.com/macon-county-local-officials', county: 'Macon' },
      ]);

      const audrainHtml = `
        <html><body>
          <div class="sqs-html-content">
            <h3>Audrain County, Missouri</h3>
            <p>Audrain County Courthouse<br/>100 N. Main St<br/>Presiding Commissioner: Casey Dalton<br/>County Clerk: Blair Sutton</p>
          </div>
          <div class="sqs-html-content"><h3>Map of Cedarview, Missouri</h3></div>
          <div class="sqs-html-content">
            <h3>Cedarview</h3>
            <p>Population: 104<br/>Chairman: Arthur Holloway<br/>Clerk: Rachel Monroe<br/>P.O. Box 28<br/>Phone: 573-555-0199</p>
          </div>
          <div class="sqs-html-content">
            <h3>Riverbend, Missouri</h3>
            <p><a href="https://riverbendmo.example.gov/">Riverbend Website</a><br/>Population: 850<br/>Mayor: Evelyn Park<br/>Clerk: Nina Harper<br/>Phone: 573-555-0188</p>
          </div>
        </body></html>
      `;

      const rows = parseMarkTwainCountyPage(audrainHtml, 'Audrain', {
        sourceUrl: 'https://www.marktwaincog.com/audrain-county-local-officials',
        readOn: '2026-12-30',
      });
      expect(
        rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full, r.unitSite]),
      ).toEqual([
        ['Cedarview', 'village', 'Chairman', 'Arthur Holloway', null],
        ['Riverbend', 'municipality', 'Mayor', 'Evelyn Park', 'https://riverbendmo.example.gov/'],
      ]);
      const serialized = JSON.stringify(rows);
      expect(serialized).not.toContain('Casey Dalton');
      expect(serialized).not.toContain('Rachel Monroe');
      expect(serialized).not.toContain('Nina Harper');
      expect(serialized).not.toContain('573-555');

      // End-to-end scripted HTTP run across landing + county page.
      const { ctx } = scriptedRun((url) => {
        if (url === MO_MARKTWAINCOG_LANDING_URL) {
          return {
            kind: 'body',
            contentType: 'text/html',
            body: '<a href="/audrain-county-local-officials">Audrain</a>',
          };
        }
        if (url === 'https://www.marktwaincog.com/audrain-county-local-officials') {
          return { kind: 'body', contentType: 'text/html', body: audrainHtml };
        }
        return undefined;
      }, new Date('2026-12-30T12:00:00Z'));

      const read = await readMoMarkTwainCogDirectory(ctx);
      expect(read.kind).toBe('ok');
      if (read.kind !== 'ok') return;
      expect(read.directory).toBe(MO_MARKTWAINCOG_KEY);
      expect(read.rows).toHaveLength(2);
    });
  });

  describe('Ozark Foothills Regional Planning Commission (OFRPC) directory', () => {
    it('discovers /citiesDetail.php links and extracts printed Mayors while stripping clerks, treasurers, and phone suffixes', async () => {
      const indexHtml = `
        <html><body>
          <a href="/citiesDetail.php?City-of-Birchwood-9">read more</a>
          <a href="/citiesDetail.php?City-of-Clearwater-15">read more</a>
          <a href="https://evil.example.test/citiesDetail.php?Bad-1">bad</a>
        </body></html>
      `;
      expect(discoverOfrpcCityUrls(indexHtml)).toEqual([
        'https://www.ofrpc.org/citiesDetail.php?City-of-Birchwood-9',
        'https://www.ofrpc.org/citiesDetail.php?City-of-Clearwater-15',
      ]);

      const detailHtml = `
        <html><body>
          <h2>City of Birchwood</h2>
          <ul class="archive-list">
            <li><strong>Pop:</strong> 295</li>
            <li><strong>Mayor:</strong> Martin Alvarez Jr. - City Hall (573) 555-0123</li>
            <li><strong>City Clerk:</strong> Kendra Porter</li>
            <li><strong>City Treasurer:</strong> Kendra Porter</li>
          </ul>
          <p>The City of Birchwood is located in Reynolds County, with city offices at 200 Oak St.</p>
          <p>Represented by State Representative Sample Person.</p>
        </body></html>
      `;

      const rows = parseOfrpcCityPage(detailHtml, {
        sourceUrl: 'https://www.ofrpc.org/citiesDetail.php?City-of-Birchwood-9',
        readOn: '2026-12-30',
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        directory: MO_OFRPC_KEY,
        officeTitle: 'Mayor',
        role: 'Mayor',
        unit: { state: 'MO', name: 'Birchwood', kind: 'municipality', county: 'Reynolds' },
        holder: { full: 'Martin Alvarez Jr' },
      });
      const serialized = JSON.stringify(rows);
      expect(serialized).not.toContain('Kendra Porter');
      expect(serialized).not.toContain('573');
      expect(serialized).not.toContain('200 Oak St');

      const { ctx } = scriptedRun((url) => {
        if (url === MO_OFRPC_LANDING_URL) {
          return {
            kind: 'body',
            contentType: 'text/html',
            body: '<a href="/citiesDetail.php?City-of-Birchwood-9">City of Birchwood</a>',
          };
        }
        if (url === 'https://www.ofrpc.org/citiesDetail.php?City-of-Birchwood-9') {
          return { kind: 'body', contentType: 'text/html', body: detailHtml };
        }
        return undefined;
      }, new Date('2026-12-30T12:00:00Z'));

      const read = await readMoOfrpcDirectory(ctx);
      expect(read.kind).toBe('ok');
      if (read.kind !== 'ok') return;
      expect(read.rows).toHaveLength(1);

      // Verify Missouri April 6, 2027 turnover hold.
      expect(
        parseOfrpcCityPage(detailHtml, {
          sourceUrl: 'https://www.ofrpc.org/citiesDetail.php?City-of-Birchwood-9',
          readOn: '2027-04-06',
        }),
      ).toHaveLength(0);
    });
  });

  it('keeps directory constants aligned with sources.yaml keys', () => {
    expect(MO_NWMORCOG_KEY).toBe('mo-nwmorcog-municipal-directory');
    expect(MO_NWMORCOG_LANDING_URL).toContain('nwmorcog.org');
  });
});
