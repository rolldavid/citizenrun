import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { DISCOVERED_FORBIDDEN_HOSTS } from '../../lib/exa-discovered.ts';
import type { FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE,
  DISCOVERED_PARTY_PRECINCTS_KEY,
  collectCuratedPartyDirectoryUrls,
  discoveredPartyPrecinctRecordsToDirectoryRows,
  extractDiscoveredPartyPrecinctSources,
  loadDiscoveredPartyPrecinctSources,
  loadDiscoveredPartyPrecinctSourcesSync,
  mergeDiscoveredPartyPrecinctRows,
  parseDiscoveredPartyPrecinctHtml,
  parseDiscoveredPartyPrecinctPdfBytes,
  parseDiscoveredPartyPrecinctText,
  readDiscoveredPartyPrecincts,
  selectDiscoveredPartyPrecinctTargets,
  type DiscoveredPartyPrecinctSource,
} from './discovered-party-precincts.ts';
import { rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const text of lines) {
    page.drawText(text, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

describe('discovered official party precinct & pamphlet loader, parser, and rotating reader', () => {
  it('loads over 1,000 official party_precinct and bulk_party_pamphlet URLs while excluding forbidden, unofficial, and conditioned-vote hosts', async () => {
    const [asyncSources, syncSources] = await Promise.all([
      loadDiscoveredPartyPrecinctSources(),
      Promise.resolve(loadDiscoveredPartyPrecinctSourcesSync()),
    ]);

    expect(syncSources).toEqual(asyncSources);
    expect(syncSources.length).toBeGreaterThan(1_000);

    const precinctCount = syncSources.filter((s) => s.bucket === 'party_precinct').length;
    const pamphletCount = syncSources.filter((s) => s.bucket === 'bulk_party_pamphlet').length;
    expect(precinctCount).toBeGreaterThan(550);
    expect(pamphletCount).toBeGreaterThan(450);

    // Unofficial trackers and every forbidden host stay strictly excluded.
    expect(syncSources.some((s) => s.host === 'precinctstrategy.us')).toBe(false);
    expect(syncSources.some((s) => s.host === 'countycommons.us')).toBe(false);
    for (const badHost of DISCOVERED_FORBIDDEN_HOSTS) {
      expect(
        syncSources.some((s) => s.host === badHost || s.host.endsWith(`.${badHost}`)),
        badHost,
      ).toBe(false);
    }

    // Synthetic filter check: deduplicates curated party URLs and rejects conditioned-vote districts.
    const curated = collectCuratedPartyDirectoryUrls([
      {
        id: 'zz-sample-party-precincts',
        name: 'Sample County Democratic Precinct Chairs',
        url: 'https://elections.samplecounty.example.gov/precinct-chairs/',
      },
    ]);
    const filtered = extractDiscoveredPartyPrecinctSources(
      {
        civicLanes: [
          {
            state: 'TX',
            bucket: 'party_precinct',
            url: 'https://elections.samplecounty.example.gov/precinct-chairs',
            host: 'elections.samplecounty.example.gov',
            isPdf: false,
          },
          {
            state: 'TX',
            bucket: 'party_precinct',
            name: 'Cedar Irrigation Lateral District',
            url: 'https://elections.samplecounty.example.gov/irrigation-lateral',
            host: 'elections.samplecounty.example.gov',
            isPdf: false,
          },
          {
            state: 'TX',
            bucket: 'party_precinct',
            name: 'Oak County',
            url: 'https://elections.oakcounty.example.gov/party-precincts',
            host: 'elections.oakcounty.example.gov',
            isPdf: false,
          },
        ],
        meetingPortals: [
          {
            state: 'TX',
            platform: 'bulk_aggregator',
            bucket: 'bulk_party_pamphlet',
            url: 'https://ballotpedia.org/sample-party-guide',
            host: 'ballotpedia.org',
            isPdf: false,
            crawlable: true,
          },
          {
            state: 'TX',
            platform: 'bulk_aggregator',
            bucket: 'bulk_party_pamphlet',
            url: 'https://sos.example.gov/pamphlets/party-precincts.pdf',
            host: 'sos.example.gov',
            isPdf: true,
            crawlable: true,
          },
        ],
      },
      { curatedUrls: curated },
    );
    expect(filtered.map((s) => s.url)).toEqual([
      'https://elections.oakcounty.example.gov/party-precincts',
      'https://sos.example.gov/pamphlets/party-precincts.pdf',
    ]);
  });

  it('rotates bounded nightly slices of 15 URLs per state deterministically across days', () => {
    const syntheticSources: DiscoveredPartyPrecinctSource[] = Array.from(
      { length: 40 },
      (_, i) => ({
        state: 'TX',
        bucket: i < 25 ? 'party_precinct' : 'bulk_party_pamphlet',
        url: `https://county-${String(i).padStart(2, '0')}.example.gov/precincts`,
        host: `county-${String(i).padStart(2, '0')}.example.gov`,
        isPdf: false,
      }),
    );

    expect(DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE).toBe(15);
    const day1 = selectDiscoveredPartyPrecinctTargets('TX', {
      today: '2026-12-30',
      sources: syntheticSources,
    });
    const day2 = selectDiscoveredPartyPrecinctTargets('TX', {
      today: '2026-12-31',
      sources: syntheticSources,
    });

    expect(day1).toHaveLength(15);
    expect(day2).toHaveLength(15);
    expect(day1.map((s) => s.url)).not.toEqual(day2.map((s) => s.url));
  });

  it('extracts strictly (party, precinct, office, holderName) from HTML tables while dropping addresses, phones, emails, and non-party offices', () => {
    const html = `
      <html>
        <head><title>Oak County Precinct Chair Roster</title></head>
        <body>
          <h1>Oak County Precinct Chairs</h1>
          <table>
            <tr>
              <th>Party</th>
              <th>Precinct</th>
              <th>Office</th>
              <th>Name</th>
              <th>Residential Address</th>
              <th>Phone</th>
              <th>Email</th>
            </tr>
            <tr>
              <td>Democratic</td>
              <td>Precinct 101</td>
              <td>Precinct Chair</td>
              <td>Avery Vance</td>
              <td>123 Maple Street, Oakville, TX 78701</td>
              <td>512-555-0144</td>
              <td>avery.vance@example.test</td>
            </tr>
            <tr>
              <td>Republican</td>
              <td>Ward 4 Precinct 2</td>
              <td>Precinct Committee Officer</td>
              <td>Jordan Mercer (512-555-0199)</td>
              <td>PO Box 410, Oakville, TX 78702</td>
              <td>512-555-0199</td>
              <td>jordan.mercer@example.test</td>
            </tr>
            <tr>
              <td>Nonpartisan</td>
              <td>Precinct 101</td>
              <td>Mayor</td>
              <td>Casey Lin</td>
              <td>456 Cedar Ave</td>
              <td>512-555-0111</td>
              <td>casey@example.test</td>
            </tr>
            <tr>
              <td>Democratic</td>
              <td>Precinct 105</td>
              <td>Judge of Elections</td>
              <td>Morgan Ellis</td>
              <td>789 Pine Rd</td>
              <td>512-555-0122</td>
              <td>morgan@example.test</td>
            </tr>
            <tr>
              <td>Republican</td>
              <td>Precinct 108</td>
              <td>Precinct Chair</td>
              <td>VACANT</td>
              <td></td>
              <td></td>
              <td></td>
            </tr>
          </table>
        </body>
      </html>
    `;

    const extracted = parseDiscoveredPartyPrecinctHtml({
      html,
      source: {
        state: 'TX',
        url: 'https://elections.oakcounty.example.gov/precinct-chairs',
        name: 'Oak County',
      },
    });

    expect(extracted.records).toHaveLength(2);
    expect(extracted.droppedContact).toBeGreaterThan(0);
    expect(extracted.skippedNonParty).toBeGreaterThanOrEqual(2);
    expect(extracted.records[0]).toMatchObject({
      state: 'TX',
      county: 'Oak County',
      party: 'DEM',
      precinct: '101',
      office: 'Precinct Chair',
      holderName: { full: 'Avery Vance', first: 'Avery', last: 'Vance' },
    });
    expect(extracted.records[1]).toMatchObject({
      state: 'TX',
      county: 'Oak County',
      party: 'REP',
      precinct: 'Ward 4 Precinct 2',
      office: 'Precinct Committee Officer',
      holderName: { full: 'Jordan Mercer', first: 'Jordan', last: 'Mercer' },
    });

    const converted = discoveredPartyPrecinctRecordsToDirectoryRows(
      extracted.records,
      '2026-12-30',
    );
    expect(converted.rows).toHaveLength(2);
    const serialized = JSON.stringify(converted.rows);
    expect(serialized).not.toContain('123 Maple');
    expect(serialized).not.toContain('PO Box');
    expect(serialized).not.toContain('512-555-0144');
    expect(serialized).not.toContain('512-555-0199');
    expect(serialized).not.toContain('@example.test');
    for (const row of converted.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(looksPersonal(row.quote)).toBe(false);
    }
  });

  it('parses text and PDF party pamphlets, enforces per-host refusal stops, and merges slices across nights', async () => {
    const pdfBytes = await buildSyntheticPdf([
      'Pine County Official Party Precinct Committee Pamphlet',
      'Democratic Precinct Chair - Precinct 14: Elena Brooks, 200 Elm St, elena@example.test',
      'Republican Precinct Committeeman - Precinct 22: Devon Caldwell (404-555-0188)',
      'County Sheriff: Taylor Reed',
    ]);

    const pdfParsed = await parseDiscoveredPartyPrecinctPdfBytes({
      bytes: pdfBytes,
      source: {
        state: 'GA',
        url: 'https://elections.pinecounty.example.gov/party-pamphlet.pdf',
        name: 'Pine County',
      },
    });
    expect(pdfParsed.records.map((r) => `${r.party}:${r.precinct}:${r.holderName.full}`)).toEqual([
      'DEM:14:Elena Brooks',
      'REP:22:Devon Caldwell',
    ]);

    const textCheck = parseDiscoveredPartyPrecinctText({
      text: [
        'Republican Precinct Committee Officer',
        'Precinct 305 | Republican | Precinct Committee Officer | Nadia Okafor | 555-010-2000',
        'Landowner Irrigation District Board | Sam Rivers',
      ].join('\n'),
      source: {
        state: 'WA',
        url: 'https://elections.spokanefixture.example.gov/pco',
        name: 'Cedar County',
      },
    });
    expect(textCheck.records).toHaveLength(1);
    expect(textCheck.records[0]?.holderName.full).toBe('Nadia Okafor');

    const okUrl = 'https://elections.pinecounty.example.gov/party-pamphlet.pdf';
    const refusedUrl1 = 'https://refused.partycounty.example.gov/list-1';
    const refusedUrl2 = 'https://refused.partycounty.example.gov/list-2';
    const sources: DiscoveredPartyPrecinctSource[] = [
      {
        state: 'GA',
        bucket: 'party_precinct',
        url: okUrl,
        host: 'elections.pinecounty.example.gov',
        isPdf: true,
        name: 'Pine County',
      },
      {
        state: 'GA',
        bucket: 'party_precinct',
        url: refusedUrl1,
        host: 'refused.partycounty.example.gov',
        isPdf: false,
      },
      {
        state: 'GA',
        bucket: 'party_precinct',
        url: refusedUrl2,
        host: 'refused.partycounty.example.gov',
        isPdf: false,
      },
    ];

    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      [okUrl]: { body: Buffer.from(pdfBytes), contentType: 'application/pdf' },
    });
    const requested: string[] = [];
    const fetcher = {
      ...baseFetcher,
      async fetch(req: FetchRequest): Promise<FetchResult> {
        requested.push(req.url);
        if (req.url.includes('refused.partycounty.example.gov')) {
          return { kind: 'disallowed', reason: 'blocked_host' };
        }
        return baseFetcher.fetch(req);
      },
    };
    const ctx = fixtureContext({
      fetcher,
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });

    const read = await readDiscoveredPartyPrecincts(ctx, 'GA', {
      sources,
      curatedUrls: new Set(),
      maxUrls: 10,
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(DISCOVERED_PARTY_PRECINCTS_KEY);
      expect(read.rows).toHaveLength(2);
      expect(read.refused).toEqual([refusedUrl1]);
    }
    expect(requested.filter((u) => u.includes('refused.partycounty.example.gov'))).toHaveLength(1);

    // Multi-night merge preserves unvisited URLs while replacing visited URLs.
    const merged = mergeDiscoveredPartyPrecinctRows(
      [
        { source_url: 'https://a.example.gov/p1', name: 'Old Holder' },
        { source_url: 'https://b.example.gov/p2', name: 'Preserved Holder' },
      ],
      [{ source_url: 'https://a.example.gov/p1', name: 'New Holder' }],
    );
    expect(merged).toEqual([
      { source_url: 'https://b.example.gov/p2', name: 'Preserved Holder' },
      { source_url: 'https://a.example.gov/p1', name: 'New Holder' },
    ]);
  });
});
