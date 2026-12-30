import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { resolveInventoryContest } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_EARS_AUDITS,
  CT_EARS_REGISTER_URL,
  classifyCtEarsEntity,
  detectStaleOfficialsPage,
  detectTwoColumnSplitX,
  extractCtEarsOfficialsLines,
  isCtEarsActiveSeason,
  parseCtEarsAuditOfficials,
  parseCtEarsRegister,
  readCtEarsAudits,
  stripCtHomeAddress,
} from './ct-ears-audits.ts';
import type { CtEarsUploadEntry } from './ct-ears-audits.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 0 };
}

function makeTestCtx(responses: Readonly<Record<string, Uint8Array | string>>) {
  const bucket = createMemoryBucket();
  let counter = 0;
  const fetcher: Fetcher = {
    async fetch(req) {
      const payload = responses[req.url];
      if (payload === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      counter += 1;
      const cacheKey = `raw/test/${String(counter)}`;
      const bytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
      const contentType = req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html';
      await bucket.putBytes(cacheKey, bytes, contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        cacheKey,
        contentType,
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: bytes.byteLength,
      };
    },
    download: () => Promise.reject(new Error('unexpected download')),
    stream: () => Promise.reject(new Error('unexpected stream')),
  };
  const logger = captureLogger();
  return createRunContext({
    env: { PIPELINE_TODAY: '2026-12-29' } as unknown as PipelineEnv,
    bucket,
    fetcher,
    log: logger.log,
    now: new Date('2026-12-29T12:00:00.000Z'),
  });
}

describe('CT OPM EARS municipal audit register', () => {
  it('identifies active Oct-Jun filing season and classifies CT entities cleanly', () => {
    expect(isCtEarsActiveSeason('2026-10-01')).toBe(true);
    expect(isCtEarsActiveSeason('2026-12-29')).toBe(true);
    expect(isCtEarsActiveSeason('2027-03-15')).toBe(true);
    expect(isCtEarsActiveSeason('2027-06-30')).toBe(true);
    expect(isCtEarsActiveSeason('2026-07-15')).toBe(false);
    expect(isCtEarsActiveSeason('2026-08-20')).toBe(false);
    expect(isCtEarsActiveSeason('2026-09-30')).toBe(false);

    expect(classifyCtEarsEntity('Town of Granby')).toEqual({ name: 'Granby', kind: 'town' });
    expect(classifyCtEarsEntity('City of Bristol')).toEqual({ name: 'Bristol', kind: 'city' });
    expect(classifyCtEarsEntity('Regional School District #13')).toEqual({
      name: 'Regional School District #13',
      kind: 'regional_school',
    });
    expect(classifyCtEarsEntity('Simsbury Fire District')).toEqual({
      name: 'Simsbury Fire District',
      kind: 'district',
    });
  });

  it('parses EARS register HTML in ascending upload-ID order, filters by minUploadId, and skips regional schools and districts', () => {
    const html = `
      <table>
        <tr><td>14084</td><td>Town of Granby</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14084">PDF</a></td></tr>
        <tr><td>14080</td><td>Regional School District #13</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14080">PDF</a></td></tr>
        <tr><td>14081</td><td>Blue Hills Fire District</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14081">PDF</a></td></tr>
        <tr><td>14075</td><td>City of Bristol</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14075">PDF</a></td></tr>
        <tr><td>14082</td><td>Town of Tolland</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14082">PDF</a></td></tr>
        <tr><td>14085</td><td>Town of Avon</td><td>06/30/2026</td><td><a href="https://evil.example.com/fake.pdf?uploadId=14085">PDF</a></td></tr>
      </table>
    `;

    const full = parseCtEarsRegister(html, CT_EARS_REGISTER_URL);
    expect(full.highestUploadId).toBe(14084);
    expect(full.skippedNonMunicipal).toBe(2);
    expect(
      full.entries.map((e) => [e.uploadId, e.entityName, e.entityKind, e.fiscalYearEnd]),
    ).toEqual([
      [14075, 'Bristol', 'city', '2026-06-30'],
      [14082, 'Tolland', 'town', '2026-06-30'],
      [14084, 'Granby', 'town', '2026-06-30'],
    ]);

    const incremental = parseCtEarsRegister(html, CT_EARS_REGISTER_URL, { minUploadId: 14080 });
    expect(incremental.entries.map((e) => e.uploadId)).toEqual([14082, 14084]);
  });

  it('handles Granby two-column officials pages without interleaving left and right columns', () => {
    const granbyEntry: CtEarsUploadEntry = {
      uploadId: 14084,
      entityName: 'Granby',
      entityKind: 'town',
      fiscalYearEnd: '2026-06-30',
      pdfUrl: 'https://ears.opm.ct.gov/Public/Download.aspx?uploadId=14084',
    };

    const twoColPage: readonly PdfItem[] = [
      item(72, 740, 'TOWN OF GRANBY, CONNECTICUT'),
      item(72, 720, 'PRINCIPAL OFFICIALS'),
      item(72, 700, 'As of June 30, 2026'),
      // Left column (x = 72)
      item(72, 660, 'Board of Selectmen'),
      item(72, 640, 'Alice Example, First Selectman'),
      item(72, 620, 'Brian Sample'),
      item(72, 600, 'Clara Fixture'),
      item(72, 560, 'Board of Finance'),
      item(72, 540, 'David Placeholder, Chairman'),
      item(72, 520, 'Elena Mock'),
      // Right column (x = 340)
      item(340, 660, 'Board of Education'),
      item(340, 640, 'Frank Synthetic, Chair'),
      item(340, 620, 'Grace Testperson'),
      item(340, 580, 'Appointed Officials'),
      item(340, 560, 'Town Manager: Henry Appointed'),
      item(340, 540, 'Finance Director: Irene Staffer'),
    ];

    expect(detectTwoColumnSplitX(twoColPage)).not.toBeNull();
    const extracted = extractCtEarsOfficialsLines(twoColPage);
    expect(extracted.twoColumnDetected).toBe(true);

    const parsed = parseCtEarsAuditOfficials([twoColPage], granbyEntry, { readOn: '2026-12-29' });
    expect(parsed.staleReason).toBeNull();
    expect(parsed.twoColumnDetected).toBe(true);
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['First Selectman', 'Alice Example', '2026-06-30'],
      ['Selectman', 'Brian Sample', '2026-06-30'],
      ['Selectman', 'Clara Fixture', '2026-06-30'],
      ['Board of Finance', 'David Placeholder', '2026-06-30'],
      ['Board of Finance', 'Elena Mock', '2026-06-30'],
      ['Board of Education', 'Frank Synthetic', '2026-06-30'],
      ['Board of Education', 'Grace Testperson', '2026-06-30'],
    ]);
    // Appointed officials never appear.
    expect(
      parsed.rows.some(
        (r) =>
          (r.holder?.full ?? '').includes('Appointed') ||
          (r.holder?.full ?? '').includes('Staffer'),
      ),
    ).toBe(false);
  });

  it('flags and skips stale officials pages such as Tolland prior-cycle lists', () => {
    const tollandEntry: CtEarsUploadEntry = {
      uploadId: 14082,
      entityName: 'Tolland',
      entityKind: 'town',
      fiscalYearEnd: '2026-06-30',
      pdfUrl: 'https://ears.opm.ct.gov/Public/Download.aspx?uploadId=14082',
    };

    const staleByAsOf: readonly PdfItem[] = [
      item(72, 740, 'TOWN OF TOLLAND'),
      item(72, 720, 'PRINCIPAL OFFICIALS'),
      item(72, 700, 'As of June 30, 2024'),
      item(72, 660, 'Town Council'),
      item(72, 640, 'Jordan Oldholder'),
    ];
    const parsedOldDate = parseCtEarsAuditOfficials([staleByAsOf], tollandEntry, {
      readOn: '2026-12-29',
    });
    expect(parsedOldDate.staleReason).toBe('stale_as_of_date_2024_for_fy_2026');
    expect(parsedOldDate.rows).toEqual([]);

    expect(
      detectStaleOfficialsPage(
        [
          'PRINCIPAL OFFICIALS',
          'Town Council',
          'Jordan Oldholder - Term Expires 11/07/2023',
          'Taylor Priorterm - Term Expires 11/04/2025',
        ],
        '2026-06-30',
      ),
    ).toBe('expired_terms_only_max_2025_for_fy_2026');
  });

  it('strips home addresses, P.O. boxes, phone numbers, and emails from CT district and town lines', () => {
    expect(
      stripCtHomeAddress(
        'Alex Fixture, Commissioner, 42 Harbor Oak Road, Norwalk, CT 06854, 203-555-0199, alex@example.org (Term 2025-2031)',
      ),
    ).toBe('Alex Fixture, Commissioner, Norwalk (Term 2025-2031)');
    expect(
      stripCtHomeAddress('Morgan Sample, P.O. Box 123, New Milford, CT 06776, Term: 2027'),
    ).toBe('Morgan Sample, New Milford, Term: 2027');
  });

  it('runs readCtEarsAudits end-to-end, skipping stale lists and non-municipal audits', async () => {
    const html = `
      <table>
        <tr><td>14080</td><td>Regional School District #13</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14080">PDF</a></td></tr>
        <tr><td>14082</td><td>Town of Tolland</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14082">PDF</a></td></tr>
        <tr><td>14084</td><td>Town of Granby</td><td>06/30/2026</td><td><a href="/Public/Download.aspx?uploadId=14084">PDF</a></td></tr>
      </table>
    `;
    const ctx = makeTestCtx({
      [CT_EARS_REGISTER_URL]: html,
      'https://ears.opm.ct.gov/Public/Download.aspx?uploadId=14082': 'TOLLAND_PDF',
      'https://ears.opm.ct.gov/Public/Download.aspx?uploadId=14084': 'GRANBY_PDF',
    });

    const result = await readCtEarsAudits(ctx, {
      pdfItems: (bytes) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === 'TOLLAND_PDF') {
          return Promise.resolve([
            [
              item(72, 740, 'PRINCIPAL OFFICIALS'),
              item(72, 720, 'As of June 30, 2024'),
              item(72, 680, 'Town Council'),
              item(72, 660, 'Old Member'),
            ],
          ]);
        }
        return Promise.resolve([
          [
            item(72, 740, 'PRINCIPAL OFFICIALS'),
            item(72, 720, 'As of June 30, 2026'),
            item(72, 680, 'Town Clerk: Robin Example'),
            item(72, 660, 'Tax Collector: Casey Sample'),
            item(72, 640, 'Town Manager: Pat Appointed'),
          ],
        ]);
      },
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(CT_EARS_AUDITS.key);
    expect(result.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Granby', 'Town Clerk', 'Robin Example', '2026-06-30'],
      ['Granby', 'Tax Collector', 'Casey Sample', '2026-06-30'],
    ]);
    expect(result.unreadLines).toContain('Tolland | skipped:stale_as_of_date_2024_for_fy_2026');
  });

  it('maps Norwalk 1st, 2nd, 3rd, and 6th Taxing District 2021/2023/2025 contests via local-contests.yaml and excludes 4th and 5th', async () => {
    const rules = await loadLocalContestRules();
    const units = [
      {
        key: 'census:144102',
        kind: 'special_district' as const,
        name: 'Norwalk Water Department First Tax District',
        folded: 'norwalk water department first tax district',
        countyGeoids: ['09190'],
        active: true,
      },
      {
        key: 'census:144103',
        kind: 'special_district' as const,
        name: 'Norwalk 2ND Tax District',
        folded: 'norwalk 2nd tax district',
        countyGeoids: ['09190'],
        active: true,
      },
      {
        key: 'census:124069',
        kind: 'special_district' as const,
        name: 'Norwalk 3RD Tax District',
        folded: 'norwalk 3rd tax district',
        countyGeoids: ['09190'],
        active: true,
      },
      {
        key: 'census:144104',
        kind: 'special_district' as const,
        name: 'Norwalk City 6TH Tax District',
        folded: 'norwalk city 6th tax district',
        countyGeoids: ['09190'],
        active: true,
      },
    ];
    const offices = [
      {
        slug: 'ct-norwalk-1st-commissioner',
        identity: 'census:144102|special-district-other|all',
        jurisdiction_key: 'census:144102',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144102',
        title: 'Norwalk Water Department First Tax District Commissioner',
        seats: 3,
      },
      {
        slug: 'ct-norwalk-1st-treasurer',
        identity: 'census:144102|special-district-other|all',
        jurisdiction_key: 'census:144102',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144102',
        title: 'Norwalk Water Department First Tax District Treasurer',
        seats: 1,
      },
      {
        slug: 'ct-norwalk-2nd-commissioner',
        identity: 'census:144103|special-district-other|all',
        jurisdiction_key: 'census:144103',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144103',
        title: 'Norwalk 2ND Tax District Commissioner',
        seats: 6,
      },
      {
        slug: 'ct-norwalk-2nd-treasurer',
        identity: 'census:144103|special-district-other|all',
        jurisdiction_key: 'census:144103',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144103',
        title: 'Norwalk 2ND Tax District Treasurer',
        seats: 1,
      },
      {
        slug: 'ct-norwalk-3rd-commissioner',
        identity: 'census:124069|special-district-other|all',
        jurisdiction_key: 'census:124069',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:124069',
        title: 'Norwalk 3RD Tax District Commissioner',
        seats: 3,
      },
      {
        slug: 'ct-norwalk-3rd-treasurer',
        identity: 'census:124069|special-district-other|all',
        jurisdiction_key: 'census:124069',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:124069',
        title: 'Norwalk 3RD Tax District Treasurer',
        seats: 1,
      },
      {
        slug: 'ct-norwalk-6th-commissioner',
        identity: 'census:144104|special-district-other|all',
        jurisdiction_key: 'census:144104',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144104',
        title: 'Norwalk City 6TH Tax District Commissioner',
        seats: 3,
      },
      {
        slug: 'ct-norwalk-6th-treasurer',
        identity: 'census:144104|special-district-other|all',
        jurisdiction_key: 'census:144104',
        office_type_id: 'special-district-other',
        district_key: 'county_approx:census:144104',
        title: 'Norwalk City 6TH Tax District Treasurer',
        seats: 1,
      },
    ];

    const cases: readonly [string, 'ct-ctems-results' | 'ct-sots-results', string][] = [
      ['Commissioner - 1st Taxing District', 'ct-ctems-results', 'ct-norwalk-1st-commissioner'],
      ['Treasurer - First Taxing District', 'ct-sots-results', 'ct-norwalk-1st-treasurer'],
      ['2nd Taxing District Commissioner', 'ct-ctems-results', 'ct-norwalk-2nd-commissioner'],
      ['Second Taxing District Treasurer', 'ct-sots-results', 'ct-norwalk-2nd-treasurer'],
      ['Commissioner - Third Taxing District', 'ct-ctems-results', 'ct-norwalk-3rd-commissioner'],
      ['3rd Taxing District Treasurer', 'ct-sots-results', 'ct-norwalk-3rd-treasurer'],
      ['Sixth Taxing District Commissioner', 'ct-ctems-results', 'ct-norwalk-6th-commissioner'],
      ['Treasurer - 6th Taxing District', 'ct-sots-results', 'ct-norwalk-6th-treasurer'],
    ];

    for (const [officeText, source, expectedSlug] of cases) {
      const resolved = resolveInventoryContest(
        {
          source,
          officeText,
          districtText: null,
          jurisdictionText: 'Norwalk',
          countyFips: null,
        },
        { state: 'CT', rules, units, offices },
      );
      expect('officeSlug' in resolved ? resolved.officeSlug : resolved.reason, officeText).toBe(
        expectedSlug,
      );
    }

    // 4th and 5th Taxing Districts are city tax zones, not boards, and must stay unplaced.
    for (const nonBoard of [
      '4th Taxing District Commissioner',
      'Fifth Taxing District Treasurer',
    ]) {
      const resolved = resolveInventoryContest(
        {
          source: 'ct-ctems-results',
          officeText: nonBoard,
          districtText: null,
          jurisdictionText: 'Norwalk',
          countyFips: null,
        },
        { state: 'CT', rules, units, offices },
      );
      expect('officeSlug' in resolved).toBe(false);
    }
  });
});
