import { describe, expect, it } from 'vitest';
import { registerPayInForce } from '../../pay/county-period.ts';
import type { PayRegisterRow } from '../../pay/schema.ts';
import type { UnitIndex } from '../../pay/units.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KY_2026_JEFFERSON_CENTS,
  KY_DLG_ARTICLES_INDEX_URL,
  KY_DLG_ARTICLE_URL,
  KY_DLG_REGISTER,
  SOURCE_IDS,
  defaultKyDlgScanReader,
  discoverKyDlgArticleUrl,
  findKyDlgPdfUrls,
  ky2026ScaleCents,
  kyDlgPeriodForYear,
  kyDlgPeriodInForce,
  kyDlgRegister,
  kyDlgRowsToRegisterRecords,
  kyNewOfficerStartStep,
  kyScaleCentsForYear,
  parseKyDlgSheetText,
} from './ky-dlg.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';

const ARTICLE_HTML = `
<html><body>
  <a href="/media/6532/2026-judge-executive-salaries.pdf">2026 County Judge/Executive Salaries</a>
  <a href="/media/6533/2026-county-clerk-salaries.pdf">2026 County Clerk Salaries</a>
  <a href="/media/6534/2026-sheriff-salaries.pdf">2026 Sheriff Salaries</a>
  <a href="/media/6535/2026-jailer-salaries.pdf">2026 Jailer Salaries</a>
  <a href="/media/6536/2026-salary-maximum-county-attorney.pdf">2026 County Attorney Maximum</a>
</body></html>
`;

const JUDGE_TEXT = [
  '2026 County Judge/Executive Salary Calculations',
  'County Surname Group Step 2026 Salary',
  'Adair Sample 2 4 $106,045.26',
  'Ballard Example 1 3 $95,168.82',
  'Boone Fixture 7 4 $146,831.90',
].join('\n');

const CLERK_SCAN = [
  '2026 County Clerk Salary Calculations',
  'Adair Fiction 2 4 $106,045.26',
  'Barren Placeholder 4 2 $114,202.58',
].join('\n');

const SHERIFF_SCAN = [
  '2026 Sheriff Salary Calculations',
  'Adair Mock 2 1 $97,887.93',
  'Jefferson Demo $163,146.55',
].join('\n');

const JAILER_SCAN = [
  '2026 Jailer Salary Calculations',
  'Adair Sample 2 4 $106,045.26',
  'Allen Example N',
  'Anderson Fixture na',
  'Boone Test 7 4 $146,831.90',
].join('\n');

const EMPTY_UNITS: UnitIndex = {
  state: 'KY',
  byPid6: new Map(),
  byName: new Map(),
  counties: new Map(),
};

describe('Kentucky DLG 2026 county salary scale reader', () => {
  it('computes exact 2026 KRS 64.5275 scale amounts across groups 1-8 and Jefferson County', () => {
    expect(SOURCE_IDS).toEqual(['ky-dlg-county-salaries']);
    expect(ky2026ScaleCents(1, 4)).toBe(9_788_793);
    expect(ky2026ScaleCents(1, 1)).toBe(8_973_060);
    expect(ky2026ScaleCents(2, 4)).toBe(10_604_526);
    expect(ky2026ScaleCents(3, 4)).toBe(11_420_259);
    expect(ky2026ScaleCents(4, 4)).toBe(12_235_992);
    expect(ky2026ScaleCents(4, 3)).toBe(11_828_125);
    expect(ky2026ScaleCents(5, 4)).toBe(13_051_724);
    expect(ky2026ScaleCents(6, 4)).toBe(13_867_457);
    expect(ky2026ScaleCents(6, 3)).toBe(13_323_635);
    expect(ky2026ScaleCents(7, 4)).toBe(14_683_190);
    expect(ky2026ScaleCents(8, 4)).toBe(15_498_923);
    expect(ky2026ScaleCents('Jefferson', null)).toBe(KY_2026_JEFFERSON_CENTS);
    expect(ky2026ScaleCents(9, 4)).toBeNull();
    expect(ky2026ScaleCents(1, 5)).toBeNull();
  });

  it('parses judge text PDF and scanned clerk, sheriff, and jailer sheets while dropping surnames and no-jail counties', () => {
    const judges = parseKyDlgSheetText('judge-executive', JUDGE_TEXT);
    expect(judges.mismatched).toEqual([]);
    expect(judges.rows).toEqual([
      { office: 'judge-executive', county: 'Adair', group: 2, step: 4, amountCents: 10_604_526 },
      { office: 'judge-executive', county: 'Ballard', group: 1, step: 3, amountCents: 9_516_882 },
      { office: 'judge-executive', county: 'Boone', group: 7, step: 4, amountCents: 14_683_190 },
    ]);
    expect(JSON.stringify(judges)).not.toMatch(/Sample|Example|Fixture/);

    const sheriffs = parseKyDlgSheetText('sheriff', SHERIFF_SCAN);
    expect(sheriffs.mismatched).toEqual([]);
    expect(sheriffs.rows).toEqual([
      { office: 'sheriff', county: 'Adair', group: 2, step: 1, amountCents: 9_788_793 },
      {
        office: 'sheriff',
        county: 'Jefferson',
        group: 'Jefferson',
        step: null,
        amountCents: 16_314_655,
      },
    ]);

    const jailers = parseKyDlgSheetText('jailer', JAILER_SCAN);
    expect(jailers.mismatched).toEqual([]);
    expect(jailers.skippedNoJail).toEqual(['Allen', 'Anderson']);
    expect(jailers.rows).toEqual([
      { office: 'jailer', county: 'Adair', group: 2, step: 4, amountCents: 10_604_526 },
      { office: 'jailer', county: 'Boone', group: 7, step: 4, amountCents: 14_683_190 },
    ]);
  });

  it('refuses mismatched scale amounts on both text and scanned sheets', () => {
    const bad = parseKyDlgSheetText(
      'county-clerk',
      'Adair Sample 2 4 $99,999.00\nBarren Fixture 4 4 $122,359.92',
    );
    expect(bad.mismatched).toEqual([
      { line: 'Adair Sample 2 4 $99,999.00', reason: 'scale_amount_mismatch' },
    ]);
    expect(bad.rows).toHaveLength(1);
    expect(bad.rows[0]?.county).toBe('Barren');

    const badJefferson = parseKyDlgSheetText('sheriff', 'Jefferson Demo $150,000.00');
    expect(badJefferson.mismatched).toEqual([
      { line: 'Jefferson Demo $150,000.00', reason: 'jefferson_amount_mismatch' },
    ]);
    expect(badJefferson.rows).toEqual([]);
  });

  it('discovers all four KACo PDF links and enforces the 2026 period ending before Jan 4 handover', () => {
    expect(findKyDlgPdfUrls(ARTICLE_HTML)).toEqual({
      'judge-executive': 'https://kaco.org/media/6532/2026-judge-executive-salaries.pdf',
      'county-clerk': 'https://kaco.org/media/6533/2026-county-clerk-salaries.pdf',
      sheriff: 'https://kaco.org/media/6534/2026-sheriff-salaries.pdf',
      jailer: 'https://kaco.org/media/6535/2026-jailer-salaries.pdf',
    });

    expect(kyDlgPeriodInForce('2026-01-01')).toBe(true);
    expect(kyDlgPeriodInForce('2026-12-31')).toBe(true);
    expect(kyDlgPeriodInForce('2027-01-01')).toBe(false);
    expect(kyDlgPeriodInForce('2027-01-04')).toBe(false);
    expect(kyNewOfficerStartStep(0)).toBe(1);
    expect(kyNewOfficerStartStep(1)).toBe(2);
    expect(kyNewOfficerStartStep(4)).toBe(4);

    const row: PayRegisterRow = {
      register: KY_DLG_REGISTER,
      year: 2026,
      jurisdiction_key: 'census:104001',
      office_type_id: 'county-executive',
      title_contains: 'Judge/Executive',
      position: 'County Judge/Executive',
      rows_reported: 1,
      pay: { kind: 'salary', amount_cents: 10_604_526, period: 'year' },
      benefits: null,
      source_url: KY_DLG_ARTICLE_URL,
      quote: 'County Judge/Executive 2026 maximum salary',
      checked_at: '2026-12-28T00:00:00.000Z',
    };
    expect(registerPayInForce(row, '2026-12-31')).toBe(true);
    expect(registerPayInForce(row, '2027-01-01')).toBe(false);
    expect(registerPayInForce(row, '2027-01-04')).toBe(false);
  });

  it('fetches, stores surname-free verified records, and refuses sheets with any mismatch', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [KY_DLG_ARTICLE_URL]: { body: ARTICLE_HTML, contentType: 'text/html' },
      'https://kaco.org/media/6532/2026-judge-executive-salaries.pdf': {
        body: 'PDF-JUDGE',
        contentType: 'application/pdf',
      },
      'https://kaco.org/media/6533/2026-county-clerk-salaries.pdf': {
        body: 'PDF-CLERK',
        contentType: 'application/pdf',
      },
      'https://kaco.org/media/6534/2026-sheriff-salaries.pdf': {
        body: 'PDF-SHERIFF',
        contentType: 'application/pdf',
      },
      'https://kaco.org/media/6535/2026-jailer-salaries.pdf': {
        body: 'PDF-JAILER',
        contentType: 'application/pdf',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-28T00:00:00.000Z') });
    const reg = kyDlgRegister({
      extractText: () => Promise.resolve(JUDGE_TEXT),
      readScan: (_bytes, office) =>
        Promise.resolve(
          office === 'county-clerk'
            ? CLERK_SCAN
            : office === 'sheriff'
              ? SHERIFF_SCAN
              : JAILER_SCAN,
        ),
    });

    const edition = await reg.fetch(ctx);
    expect(edition).toEqual({
      edition: '2026',
      downloaded_on: '2026-12-28',
      source_url: KY_DLG_ARTICLE_URL,
    });

    const emitted = [];
    for await (const rec of reg.rows(ctx, 'KY', EMPTY_UNITS)) {
      emitted.push(rec);
    }
    expect(emitted).toHaveLength(9);
    expect(JSON.stringify(emitted)).not.toMatch(
      /Sample|Example|Fixture|Fiction|Placeholder|Mock|Demo/,
    );
    expect(kyDlgRowsToRegisterRecords([]).length).toBe(0);
    expect(PAY_REGISTER_ENTRIES.some((e) => e.register.id === KY_DLG_REGISTER)).toBe(true);
    // defaultKyDlgScanReader gracefully returns empty string on invalid bytes without crashing.
    expect(
      await defaultKyDlgScanReader(new Uint8Array(), 'sheriff', {
        pdftoppmBin: 'nonexistent-pdftoppm-bin',
      }),
    ).toBe('');
  });

  it('discovers 2027 KACo salary calculation articles and validates 2027 calendar-year periods', async () => {
    const indexHtml = `
      <html><body>
        <a href="/articles/2027-county-official-salary-calculations-released/">2027 County Official Salary Calculations Released</a>
      </body></html>
    `;
    const article2027 =
      'https://kaco.org/articles/2027-county-official-salary-calculations-released/';
    expect(discoverKyDlgArticleUrl(indexHtml, 2027)).toBe(article2027);
    expect(kyDlgPeriodForYear(2027)).toEqual({ from: '2027-01-01', through: '2027-12-31' });
    expect(kyDlgPeriodInForce('2027-01-15', 2027)).toBe(true);
    expect(kyDlgPeriodInForce('2027-01-15', 2026)).toBe(false);

    // Sample 2027 CPI factor = 14.0 -> Group 2 Step 4 (7800 * 14 = $109,200.00), Group 1 Step 1 (6600 * 14 = $92,400.00).
    expect(kyScaleCentsForYear(2027, 2, 4, 14)).toBe(10_920_000);
    expect(kyScaleCentsForYear(2027, 1, 1, 14)).toBe(9_240_000);

    const row2027: PayRegisterRow = {
      register: KY_DLG_REGISTER,
      year: 2027,
      jurisdiction_key: 'census:104001',
      office_type_id: 'county-executive',
      title_contains: 'Judge/Executive',
      position: 'County Judge/Executive',
      rows_reported: 1,
      pay: { kind: 'salary', amount_cents: 10_920_000, period: 'year' },
      benefits: null,
      source_url: article2027,
      quote: 'County Judge/Executive 2027 maximum salary',
      checked_at: '2027-01-15T00:00:00.000Z',
    };
    expect(registerPayInForce(row2027, '2027-01-15')).toBe(true);
    expect(registerPayInForce(row2027, '2028-01-01')).toBe(false);

    const bucket = createMemoryBucket();
    const articleHtml2027 = `<html><body><a href="/media/7001/2027-judge-executive-salaries.pdf">2027 Judge/Executive</a></body></html>`;
    const judge2027Text = [
      '2027 County Judge/Executive Salary Calculations',
      'Adair Sample 2 4 $109,200.00',
      'Ballard Fixture 1 1 $92,400.00',
    ].join('\n');
    const fetcher = fakeFetcher(bucket, {
      [KY_DLG_ARTICLES_INDEX_URL]: { body: indexHtml, contentType: 'text/html' },
      [article2027]: { body: articleHtml2027, contentType: 'text/html' },
      'https://kaco.org/media/7001/2027-judge-executive-salaries.pdf': {
        body: 'PDF-2027',
        contentType: 'application/pdf',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-02-01T00:00:00.000Z') });
    const reg = kyDlgRegister({ extractText: () => Promise.resolve(judge2027Text) });
    const ed = await reg.fetch(ctx);
    expect(ed).toEqual({
      edition: '2027',
      downloaded_on: '2027-02-01',
      source_url: article2027,
    });
    const rows = [];
    for await (const rec of reg.rows(ctx, 'KY', EMPTY_UNITS)) {
      rows.push(rec);
    }
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      year: 2027,
      rate: { kind: 'salary', amount_cents: 10_920_000, period: 'year' },
      source_url: article2027,
    });
  });
});
