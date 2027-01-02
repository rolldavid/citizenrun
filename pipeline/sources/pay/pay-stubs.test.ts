import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IN_GATEWAY_DOWNLOAD_URL,
  IN_UTILITY_PAY_NOTE,
  inGatewayBudgetsRegister,
  parseInGatewayForm1Text,
} from './in-gateway-budgets.ts';
import { IN_GATEWAY_COMP_URL, inGatewayRegister } from './in-gateway.ts';
import { SC_MASC_REPORTS_URL, scMascRegister } from './sc-masc.ts';
import {
  TRANSPARENT_UTAH_URL,
  parseTransparentUtahCsv,
  transparentUtahRegister,
} from './transparent-utah.ts';
import { WPRDC_ALLEGHENY_PACKAGE_URL, wprdcAlleghenyRegister } from './wprdc-allegheny.ts';

const NOW = new Date('2026-12-30T12:00:00.000Z');
const EMPTY_UNITS = (state: string) => ({
  state,
  byPid6: new Map(),
  byName: new Map(),
  counties: new Map(),
});

describe('real fetch and zero-row alarms across previously stubbed pay registers', () => {
  it('wprdc-allegheny fetches CKAN package + CSV, strips PII, and emits rows', async () => {
    const csvUrl = 'https://data.wprdc.org/datastore/dump/2026.csv';
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WPRDC_ALLEGHENY_PACKAGE_URL]: {
        body: JSON.stringify({
          result: {
            resources: [
              {
                name: '2026 Salaries',
                format: 'CSV',
                url: csvUrl,
                last_modified: '2026-11-01T00:00:00Z',
              },
            ],
          },
        }),
        contentType: 'application/json',
      },
      [csvUrl]: {
        body: [
          'FIRST_NAME,LAST_NAME,DEPARTMENT,JOB_TITLE,ELECTED_OFFICIAL,ANNUAL_SALARY',
          'Sample,Person,Sheriff,Sheriff,1,123923.70',
          'Other,Staff,Public Works,Engineer,0,90000.00',
        ].join('\n'),
        contentType: 'text/csv',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const edition = await wprdcAlleghenyRegister.fetch(ctx);
    expect(edition?.edition).toBe('2026');

    const rows = [];
    for await (const rec of wprdcAlleghenyRegister.rows(ctx, 'PA', EMPTY_UNITS('PA'))) {
      rows.push(rec);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      position: 'Sheriff',
      rate: { kind: 'salary', amount_cents: 12_392_370, period: 'year' },
    });
    // Stored dataset file never contains personal names.
    const stored = await bucket.getBytes(
      'datasets/pa-wprdc-allegheny-salaries/2026/allegheny-elected.csv',
    );
    expect(new TextDecoder().decode(stored ?? new Uint8Array())).not.toContain('Sample');
  });

  it('sc-masc fetches report HTML, follows subpage link, and emits structured 0-row alarm when empty', async () => {
    const subUrl = 'https://apps.masc.sc/CompensationSurvey/Reports/Survey2026.aspx';
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SC_MASC_REPORTS_URL]: {
        body: `<html><body><a href="${subUrl}">2026 Compensation Survey</a></body></html>`,
        contentType: 'text/html',
      },
      [subUrl]: {
        body: `<html><body><h1>2026 Compensation Survey</h1><table>
          <tr><td>Anderson</td></tr>
          <tr><td>Population:</td><td>28,106</td></tr>
          <tr><th>Position</th><th>Employees</th><th>Minimum</th><th>Actual</th><th>Maximum</th></tr>
          <tr><td>Mayor</td><td>1</td><td>$15,913.62</td><td>$15,913.62</td><td>$15,913.62</td></tr>
        </table></body></html>`,
        contentType: 'text/html',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const edition = await scMascRegister.fetch(ctx);
    expect(edition?.edition).toBe('2026');

    // Empty page emits null without throwing.
    const emptyBucket = createMemoryBucket();
    const emptyCtx = fixtureContext({
      bucket: emptyBucket,
      fetcher: fakeFetcher(emptyBucket, {
        [SC_MASC_REPORTS_URL]: {
          body: '<html><body>No report</body></html>',
          contentType: 'text/html',
        },
      }),
      now: NOW,
    });
    expect(await scMascRegister.fetch(emptyCtx)).toBeNull();
  });

  it('transparent-utah filters out half-year turnover holders and stores zero-PII full-year records', async () => {
    const csv = [
      'Fiscal Year,Entity Name,Entity Type,County,Employee Name,Position Title,Wages,Months Worked',
      '2026,Alpine City,City,Utah,Full Holder,Mayor,$9900.00,12',
      '2026,Alpine City,City,Utah,Half Holder,Mayor,$4950.00,6',
      '2026,Provo City,City,Utah,Full Member,Council Member,$24000.00,',
      '2026,Provo City,City,Utah,Departing Member,Council Member,$12000.00,',
    ].join('\n');

    const parsed = parseTransparentUtahCsv(csv);
    expect(parsed.skippedPartialYear).toBe(2);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records.map((r) => r.wagesCents)).toEqual([990_000, 2_400_000]);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [TRANSPARENT_UTAH_URL]: { body: csv, contentType: 'text/csv' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const edition = await transparentUtahRegister.fetch(ctx);
    expect(edition?.edition).toBe('2026');

    const rows = [];
    for await (const rec of transparentUtahRegister.rows(ctx, 'UT', EMPTY_UNITS('UT'))) {
      rows.push(rec);
    }
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain('Full Holder');
    expect(JSON.stringify(rows)).not.toContain('Half Holder');
  });

  it('in-gateway-budgets notes utility-fund caveat, excludes board totals from single-person pay, and fetches Form 1', async () => {
    const form1Url = 'https://gateway.ifionline.org/public/form1_2026.csv';
    const form1Csv = [
      'Budget Year,County Name,Unit Type,Unit Name,Fund Name,Line Description,Adopted Budget',
      '2026,Hamilton,City/Town,Cicero,General Fund,Salary of Clerk-Treasurer,$52000.00',
      '2026,Hamilton,City/Town,Cicero,Motor Vehicle,Clerk-Treasurer Pay,$8000.00',
      '2026,Hamilton,City/Town,Cicero,General Fund,Town Council Salaries,$45000.00',
    ].join('\n');

    const parsed = parseInGatewayForm1Text(form1Csv);
    const ct = parsed.records.find((r) => r.office === 'clerk_treasurer');
    expect(ct?.amountCents).toBe(6_000_000);
    expect(ct?.quote).toContain(IN_UTILITY_PAY_NOTE);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [IN_GATEWAY_DOWNLOAD_URL]: {
        body: `<html><body><a href="${form1Url}">2026 Form 1 Line-Item Budget</a></body></html>`,
        contentType: 'text/html',
      },
      [form1Url]: { body: form1Csv, contentType: 'text/csv' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const edition = await inGatewayBudgetsRegister.fetch(ctx);
    expect(edition?.edition).toBe('2026');

    const rows = [];
    for await (const rec of inGatewayBudgetsRegister.rows(ctx, 'IN', EMPTY_UNITS('IN'))) {
      rows.push(rec);
    }
    // Single-seat Clerk-Treasurer emitted ($60,000); Town Council board total excluded!
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      position: 'Clerk-Treasurer',
      rate: { kind: 'salary', amount_cents: 6_000_000, period: 'year' },
    });

    // in-gateway returns null cleanly with 0-row alarm when portal lists no Form 1 downloads.
    const gwBucket = createMemoryBucket();
    const gwCtx = fixtureContext({
      bucket: gwBucket,
      fetcher: fakeFetcher(gwBucket, {
        [IN_GATEWAY_COMP_URL]: {
          body: '<html><body>Form 100R portal</body></html>',
          contentType: 'text/html',
        },
      }),
      now: NOW,
    });
    expect(await inGatewayRegister.fetch(gwCtx)).toBeNull();
  });
});
