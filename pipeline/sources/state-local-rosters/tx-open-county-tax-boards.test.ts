import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  EXCLUDED_TX_CENSUS_DISTRICT_SITES,
  TX_CENSUS_OPEN_DISTRICT_SITES,
} from './tx-county-tax-districts.ts';
import {
  TX_OPEN_TAX_BOARD_TARGETS,
  discoverTxTaxBoardLinks,
  parseTxCokeTaxNoticeLines,
  parseTxGalvestonCadDirectoryLines,
  parseTxTaxOfficeBoardLines,
  readTxCountyTaxDirectory,
  type TxCountyTaxParseContext,
} from './tx-open-county-tax-boards.ts';

function makeCtx(
  directory: string,
  county: string,
  sourceUrl: string,
  asOf: string | null = null,
): TxCountyTaxParseContext {
  return { directory, county, sourceUrl, readOn: '2026-12-29', asOf };
}

describe('tx-open-county-tax-boards', () => {
  it('parses Galveston CAD directory for Galveston County Drainage District 1 with Jan 15, 2026 date and strips contacts', () => {
    const lines = [
      'Galveston County MUD 12',
      'President: Ignored Neighbor 555-0101',
      'Galveston County Drainage District No. 1',
      'President: Alex Sample 123 Main St, Santa Fe, TX 77510 (409) 555-0102',
      'Vice President: Morgan Example 2028 alex@example.invalid',
      'Secretary: Casey Sample P.O. Box 99',
      'Galveston County Drainage District No. 2',
      'President: Other District',
    ];
    const rows = parseTxGalvestonCadDirectoryLines(
      lines,
      makeCtx(
        'tx-galveston-cad-directory',
        'Galveston',
        'https://galvestoncad.org/wp-content/uploads/2026/01/2026-Online-Directory-file-updated-01-15-2026.pdf',
        '2026-01-15',
      ),
    );
    expect(rows.map((r) => [r.unit.name, r.role, r.holder?.full, r.asOf, r.termEnd])).toEqual([
      ['Galveston County Drainage District 1', 'President', 'Alex Sample', '2026-01-15', null],
      [
        'Galveston County Drainage District 1',
        'Vice President',
        'Morgan Example',
        '2026-01-15',
        '2028',
      ],
      ['Galveston County Drainage District 1', 'Secretary', 'Casey Sample', '2026-01-15', null],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/555-01|123 Main|example\.invalid|Box 99/i);
  });

  it('parses Coke County hospital district tax hearing notices from FOR / AGAINST / ABSENT lines', () => {
    const eastTarget = TX_OPEN_TAX_BOARD_TARGETS['tx-coke-tax-districts']?.[0];
    if (!eastTarget) throw new Error('missing east coke target');
    const lines = [
      'NOTICE OF PUBLIC HEARING ON TAX INCREASE',
      'East Coke County Hospital District',
      'FOR: Jordan Sample, Taylor Example, Riley Fiction',
      'AGAINST: None',
      'PRESENT and not voting: Morgan Mock',
      'ABSENT: Avery Test',
      'The following table compares taxes on an average residence homestead.',
    ];
    const rows = parseTxCokeTaxNoticeLines(
      lines,
      makeCtx('tx-coke-tax-districts', 'Coke', 'https://www.co.coke.tx.us/page/Tax.Rate', '2025'),
      eastTarget,
    );
    expect(rows.map((r) => r.holder?.full)).toEqual([
      'Jordan Sample',
      'Taylor Example',
      'Riley Fiction',
      'Morgan Mock',
      'Avery Test',
    ]);
  });

  it('requires canonical district confirmation for Wharton County WCID 1 (Louise Water District guard)', () => {
    const wcid1 = TX_OPEN_TAX_BOARD_TARGETS['tx-wharton-tax-districts']?.[1];
    const hungerford = TX_OPEN_TAX_BOARD_TARGETS['tx-wharton-tax-districts']?.[2];
    if (!wcid1 || !hungerford) throw new Error('missing wharton targets');
    const ctx = makeCtx(
      'tx-wharton-tax-districts',
      'Wharton',
      'https://www.co.wharton.tx.us/page/wharton.Tax.Rate',
    );

    // Unproven "Louise Water District" without canonical Wharton County WCID 1 name is held.
    expect(
      parseTxTaxOfficeBoardLines(
        ['Louise Water District', 'Board of Directors', 'President: Pat Sample'],
        ctx,
        wcid1,
      ),
    ).toEqual([]);

    // Once confirmed as Wharton County WCID 1, directors parse cleanly.
    const confirmed = parseTxTaxOfficeBoardLines(
      [
        'Wharton County Water Control and Improvement District 1 (Louise)',
        'Board of Directors',
        'President: Pat Sample',
        'Director: Sam Example',
      ],
      ctx,
      wcid1,
    );
    expect(confirmed.map((r) => r.holder?.full)).toEqual(['Pat Sample', 'Sam Example']);

    const hungerfordRows = parseTxTaxOfficeBoardLines(
      ['Hungerford MUD 1', 'Governing Body', 'President: Robin Fiction', 'Secretary: Drew Test'],
      ctx,
      hungerford,
    );
    expect(hungerfordRows.map((r) => r.holder?.full)).toEqual(['Robin Fiction', 'Drew Test']);
  });

  it('stops for the day at the first 403 refusal on shared Texas county tax-rate pages', async () => {
    const targets = TX_OPEN_TAX_BOARD_TARGETS['tx-wharton-tax-districts'] ?? [];
    const landingHtml = `<html><body>
      <a href="/upload/west-wharton-county-hospital-district.pdf">West Wharton County Hospital District</a>
      <a href="/upload/hungerford-mud-1.pdf">Hungerford MUD 1</a>
    </body></html>`;
    const links = discoverTxTaxBoardLinks(
      landingHtml,
      'https://www.co.wharton.tx.us/page/wharton.Tax.Rate',
      targets,
    );
    expect(links).toHaveLength(2);

    const bucket = createMemoryBucket();
    const calls: string[] = [];
    const baseFetcher = fakeFetcher(bucket, {});
    const ctx = fixtureContext({
      bucket,
      fetcher: {
        ...baseFetcher,
        async stream(req, consume) {
          calls.push(req.url);
          if (req.url === 'https://www.co.wharton.tx.us/page/wharton.Tax.Rate') {
            const bytes = Buffer.from(landingHtml, 'utf8');
            await consume(Readable.from([bytes]), {
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              contentRange: null,
              contentLength: bytes.byteLength,
            });
            return {
              kind: 'streamed',
              status: 200,
              finalUrl: req.url,
              bytes: bytes.byteLength,
              aborted: false,
            };
          }
          if (req.url.includes('west-wharton-county-hospital-district.pdf')) {
            return { kind: 'error', status: 403, reason: 'http_status' };
          }
          const pdfBytes = Buffer.from('%PDF-1.4', 'utf8');
          await consume(Readable.from([pdfBytes]), {
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: pdfBytes.byteLength,
          });
          return {
            kind: 'streamed',
            status: 200,
            finalUrl: req.url,
            bytes: pdfBytes.byteLength,
            aborted: false,
          };
        },
      },
      now: new Date('2026-12-29T12:00:00.000Z'),
    });
    const entry: CountyLocalDirectoryEntry = {
      directory: 'tx-wharton-tax-districts',
      state: 'TX',
      county: 'Wharton',
      county_geoid: '48481',
      publisher: 'Wharton County Tax Assessor-Collector',
      landing_url: 'https://www.co.wharton.tx.us/page/wharton.Tax.Rate',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url: 'https://www.co.wharton.tx.us/page/wharton.Tax.Rate',
        pick: 'direct',
      },
      format: 'html',
      shape: 'tx_county_tax_directory',
      term_date_order: 'none',
      term_end_day: null,
      skip_words: [],
      expected_refresh_by: '2027-06-01',
      turnover_hold_on: null,
      edition_date: null,
      last_election_date: '2026-05-02',
      effective_from: null,
      expected_kinds: ['special_district'],
      county_board: null,
      column_split: false,
      title_after_name: false,
      name_order: 'first_last',
      max_bytes: 15000000,
      voter_report_kind: null,
      notes: 'test',
    };
    const result = await readTxCountyTaxDirectory(ctx, entry);
    expect(result.kind).toBe('refused');
    // Must stop immediately after the first 403 and NEVER request the second PDF!
    expect(calls).toEqual([
      'https://www.co.wharton.tx.us/page/wharton.Tax.Rate',
      'https://www.co.wharton.tx.us/upload/west-wharton-county-hospital-district.pdf',
    ]);
  });

  it('includes the 5 verified open own-site TX boards and excludes Fort Clark MUD and Mackenzie MWA', () => {
    const keys = new Set(TX_CENSUS_OPEN_DISTRICT_SITES.map((s) => s.unitKey));
    expect(keys.has('census:157300')).toBe(true); // Gainesville Hospital District
    expect(keys.has('census:135347')).toBe(true); // Laguna Madre Water District
    expect(keys.has('census:157888')).toBe(true); // Athens Municipal Water Authority
    expect(keys.has('census:135759')).toBe(true); // Willacy County Navigation District
    expect(keys.has('census:113831')).toBe(true); // El Paso County Water Improvement District 1

    expect(EXCLUDED_TX_CENSUS_DISTRICT_SITES.has('census:158004')).toBe(true); // Fort Clark MUD
    expect(EXCLUDED_TX_CENSUS_DISTRICT_SITES.has('census:157201')).toBe(true); // Mackenzie MWA
    expect(keys.has('census:158004')).toBe(false);
    expect(keys.has('census:157201')).toBe(false);
  });
});
