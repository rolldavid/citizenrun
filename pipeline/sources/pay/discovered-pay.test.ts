import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isReadSource, loadSources } from '../../lib/data-files.ts';
import {
  loadAllDiscoveredRegistries,
  loadDiscoveredPaySources,
  loadDiscoveredPaySourcesSync,
  loadDiscoveredPdfSources,
  loadDiscoveredPdfSourcesSync,
  routeDiscoveredRegistriesForState,
} from '../../lib/exa-discovered.ts';
import type { FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import { groupRegister } from '../../pay/group.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DISCOVERED_AFR_PAY_REGISTER_ID,
  DISCOVERED_PAY_REGISTER_ID,
  discoveredAfrPayRegister,
  discoveredPayRegister,
  discoveredPayToRegisterRecords,
  fetchDiscoveredAfrPayForState,
  fetchDiscoveredPayForState,
  parseDiscoveredPayHtml,
  parseDiscoveredPayText,
  rotateSliceWindow,
  selectDiscoveredAfrPayrollPortals,
  selectDiscoveredAfrPayrollTargets,
  selectDiscoveredPayTargets,
} from './discovered-pay.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';

const NOW = new Date('2026-12-31T12:00:00.000Z');

describe('discovered official pay HTML + PDF unlock and bulk AFR payroll accessors', () => {
  it('exposes official pay PDFs + HTML pages and bulk_afr_payroll portals while preserving HTML-only bodyCandidatesByUnit', async () => {
    const [all, payAsync, pdfAsync] = await Promise.all([
      loadAllDiscoveredRegistries(),
      loadDiscoveredPaySources(),
      loadDiscoveredPdfSources(),
    ]);
    const paySync = loadDiscoveredPaySourcesSync();
    const pdfSync = loadDiscoveredPdfSourcesSync();

    expect(paySync).toEqual(payAsync);
    expect(pdfSync).toEqual(pdfAsync);

    const payLaneOnly = paySync.filter((entry) => entry.lane !== 'bulk_afr_payroll');
    const payPdfs = payLaneOnly.filter((entry) => entry.isPdf);
    const payHtml = payLaneOnly.filter((entry) => !entry.isPdf);
    const afrPortals = selectDiscoveredAfrPayrollPortals();

    // Unlocks 1,400+ official pay PDFs + 650+ HTML pay pages + 490+ bulk AFR payroll portals.
    expect(payLaneOnly.length).toBeGreaterThan(2_050);
    expect(payPdfs.length).toBeGreaterThan(1_400);
    expect(payHtml.length).toBeGreaterThan(600);
    expect(afrPortals.length).toBeGreaterThan(480);
    expect(pdfSync.length).toBeGreaterThan(7_000);

    // Excludes unofficial aggregators (e.g. countycommons.us) and preserves HTML-only bodyCandidatesByUnit.
    expect(paySync.some((entry) => entry.host === 'countycommons.us')).toBe(false);
    const akRouted = routeDiscoveredRegistriesForState('AK', all);
    for (const sites of akRouted.bodyCandidatesByUnit.values()) {
      for (const site of sites) {
        for (const page of site.pages ?? []) {
          expect(page.url.toLowerCase().endsWith('.pdf')).toBe(false);
        }
      }
    }
  });

  it('wires discovered-official-pay-schedules into PAY_REGISTER_ENTRIES as a readable source with title map', async () => {
    const sources = await loadSources();
    const entry = PAY_REGISTER_ENTRIES.find(
      (item) => item.register.id === DISCOVERED_PAY_REGISTER_ID,
    );
    expect(entry).toBeDefined();
    const readable = (entry?.sourceIds ?? []).some((id) => {
      const row = sources.find((s) => s.id === id);
      return row !== undefined && isReadSource(row);
    });
    expect(readable).toBe(true);
    const map = await discoveredPayRegister.titleMap?.();
    expect((map ?? []).length).toBeGreaterThanOrEqual(12);
  });

  it('extracts decided/paid elected pay rates, rejects proposed drafts/staff/hourly lines, and strips PII', () => {
    const source = {
      state: 'AK',
      lane: 'city_elected_pay' as const,
      format: 'pdf' as const,
      url: 'https://www.fairbanks.gov/ordinances/ord-6338.pdf',
      unitKey: 'census:100216',
      name: 'CITY OF FAIRBANKS',
    };

    const decidedText = [
      'ORDINANCE NO. 6338 — ADOPTED BY THE CITY COUNCIL FOR FISCAL YEAR 2026',
      'Contact clerk@fairbanks.gov or 907-555-0199 for copies.',
      'Mayor annual salary: $115,000 per year.',
      'City Council Member stipend: $900 per month.',
      'Deputy Mayor Assistant: $88,000 per year.',
      'Police Chief: $150,000 per year.',
      'City Council Member hourly rate: $25 per hour.',
    ].join('\n');

    const extracted = parseDiscoveredPayText({
      text: decidedText,
      source,
      fallbackYear: 2026,
    });

    expect(extracted.stage).toBe('decided');
    expect(extracted.skippedProposed).toBe(false);
    expect(extracted.records).toHaveLength(2);
    expect(extracted.records[0]).toMatchObject({
      state: 'AK',
      year: 2026,
      unitKey: 'census:100216',
      position: 'Mayor',
      rate: { kind: 'salary', amount_cents: 11_500_000, period: 'year' },
      format: 'pdf',
    });
    expect(extracted.records[1]).toMatchObject({
      position: 'City Council Member',
      rate: { kind: 'stipend', amount_cents: 90_000, period: 'month' },
    });

    const serialized = JSON.stringify(extracted.records);
    expect(serialized).not.toContain('clerk@fairbanks.gov');
    expect(serialized).not.toContain('907-555-0199');
    for (const rec of extracted.records) {
      expect(looksPersonal(rec.position)).toBe(false);
    }

    // Proposed/draft committee recommendation must fail closed to zero records.
    const proposed = parseDiscoveredPayHtml({
      html: '<html><body><h1>Draft Resolution</h1><p>Committee proposes Mayor salary of $125,000 for first reading.</p></body></html>',
      source: { ...source, format: 'html' },
      fallbackYear: 2026,
    });
    expect(proposed.stage).toBe('proposed');
    expect(proposed.skippedProposed).toBe(true);
    expect(proposed.records).toEqual([]);
  });

  it('stops per host on robots disallow / 403 / 429 and joins extracted rates through s03-pay + s04-expand', async () => {
    const allowedUrl = 'https://www.fairbanks.gov/ordinances/adopted-pay-2026.html';
    const refusedUrl1 = 'https://refused.city.gov/pay-2026.pdf';
    const refusedUrl2 = 'https://refused.city.gov/pay-2025.pdf';

    const sources = [
      {
        state: 'AK',
        lane: 'city_elected_pay' as const,
        format: 'html' as const,
        url: allowedUrl,
        host: 'www.fairbanks.gov',
        isPdf: false,
        unitKey: 'census:100216',
        name: 'CITY OF FAIRBANKS',
      },
      {
        state: 'AK',
        lane: 'city_elected_pay' as const,
        format: 'pdf' as const,
        url: refusedUrl1,
        host: 'refused.city.gov',
        isPdf: true,
        unitKey: 'census:100217',
        name: 'CITY OF REFUSED',
      },
      {
        state: 'AK',
        lane: 'city_elected_pay' as const,
        format: 'pdf' as const,
        url: refusedUrl2,
        host: 'refused.city.gov',
        isPdf: true,
        unitKey: 'census:100217',
        name: 'CITY OF REFUSED',
      },
    ];

    expect(selectDiscoveredPayTargets('AK', { sources, maxUrls: 2 })).toHaveLength(2);

    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      [allowedUrl]: {
        body: '<html><body><p>Ordinance adopted 2026: Mayor $112,000 per year.</p></body></html>',
        contentType: 'text/html',
      },
    });
    const requestedUrls: string[] = [];
    const fetcher = {
      ...baseFetcher,
      async fetch(req: FetchRequest): Promise<FetchResult> {
        requestedUrls.push(req.url);
        if (req.url.includes('refused.city.gov')) {
          return { kind: 'disallowed', reason: 'blocked_host' };
        }
        return baseFetcher.fetch(req);
      },
    };
    const ctx = fixtureContext({ fetcher, bucket, now: NOW });

    const res = await fetchDiscoveredPayForState(ctx, 'AK', { sources, maxUrls: 10 });
    expect(res.records).toHaveLength(1);
    expect(res.refusedHosts).toBe(1);
    // Only one URL on refused.city.gov was attempted; the second was skipped after robots disallow.
    expect(requestedUrls.filter((u) => u.includes('refused.city.gov'))).toHaveLength(1);

    const grouped = groupRegister(
      discoveredPayToRegisterRecords(res.records).map((r) => ({
        year: r.year,
        jurisdiction_key: `census:${(r.unit as { pid6: string }).pid6}`,
        position: r.position,
        ...(r.annual_observed === true ? { annual_observed: true } : {}),
        rate: r.rate,
        paid_cents: r.paid_cents,
        health_cents: r.health_cents,
        retirement_cents: r.retirement_cents,
        source_url: r.source_url,
      })),
      (await discoveredPayRegister.titleMap?.()) ?? [],
      new Map(),
      { register: DISCOVERED_PAY_REGISTER_ID, checkedAt: NOW.toISOString() },
    );

    const joined = officePay({
      office: {
        state: 'AK',
        source_key: 'ak-fairbanks-mayor',
        jurisdiction_key: 'census:100216',
        jurisdiction_kind: 'city',
        special_district_function: null,
        unit_name: 'Fairbanks city',
        population: 32000,
        office_type_id: 'mayor',
        title: 'Fairbanks Mayor',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: grouped.rows, statute: [], authorityRules: [] },
      now: NOW,
    });

    expect(joined.columns.pay_kind).toBe('salary');
    expect(joined.columns.pay_annual_cents).toBe(11_200_000);
    expect(joined.meta['pay_annual_cents']?.source_url).toBe(allowedUrl);
    expect(joined.meta['pay_annual_cents']?.quote).toContain('$112,000');
  });

  it('rotates nightly slices across large states without re-reading the same 40 URLs and merges records across nights', async () => {
    const items = Array.from({ length: 100 }, (_, i) => `item-${String(i).padStart(3, '0')}`);
    const day1 = rotateSliceWindow(items, 40, '2026-12-28');
    const day2 = rotateSliceWindow(items, 40, '2026-12-29');
    const day3 = rotateSliceWindow(items, 40, '2026-12-30');
    const allSeen = new Set([...day1, ...day2, ...day3]);
    expect(allSeen.size).toBe(100);
    // Consecutive nights visit disjoint slices.
    expect(day1.some((x) => day2.includes(x))).toBe(false);
    expect(day2.some((x) => day3.includes(x))).toBe(false);

    // Consecutive nightly fetches merge zero-PII records into the stored state bucket.
    const urlA = 'https://city-a.gov/pay-2026.html';
    const urlB = 'https://city-b.gov/pay-2026.html';
    const sources = [
      {
        state: 'AK',
        lane: 'city_elected_pay' as const,
        format: 'html' as const,
        url: urlA,
        host: 'city-a.gov',
        isPdf: false,
        unitKey: 'census:100216',
        name: 'CITY OF ALPHA',
      },
      {
        state: 'AK',
        lane: 'city_elected_pay' as const,
        format: 'html' as const,
        url: urlB,
        host: 'city-b.gov',
        isPdf: false,
        unitKey: 'census:100217',
        name: 'CITY OF BETA',
      },
    ];
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [urlA]: {
        body: '<html><body><p>Ordinance adopted 2026: Mayor $90,000 per year.</p></body></html>',
        contentType: 'text/html',
      },
      [urlB]: {
        body: '<html><body><p>Ordinance adopted 2026: Mayor $85,000 per year.</p></body></html>',
        contentType: 'text/html',
      },
    });
    const ctx1 = fixtureContext({ fetcher, bucket, now: new Date('2026-12-28T12:00:00.000Z') });
    const ctx2 = fixtureContext({ fetcher, bucket, now: new Date('2026-12-29T12:00:00.000Z') });
    await fetchDiscoveredPayForState(ctx1, 'AK', { sources, maxUrls: 1 });
    await fetchDiscoveredPayForState(ctx2, 'AK', { sources, maxUrls: 1 });

    const emitted = [];
    for await (const rec of discoveredPayRegister.rows(ctx2, 'AK', {
      state: 'AK',
      byPid6: new Map(),
      byName: new Map(),
      counties: new Map(),
    })) {
      emitted.push(rec);
    }
    expect(emitted).toHaveLength(2);
  });

  it('wires discovered-afr-payroll-portals into PAY_REGISTER_ENTRIES and rotates bulk AFR portals', async () => {
    const entry = PAY_REGISTER_ENTRIES.find(
      (item) => item.register.id === DISCOVERED_AFR_PAY_REGISTER_ID,
    );
    expect(entry).toBeDefined();
    expect(entry?.register).toBe(discoveredAfrPayRegister);

    const afrUrl = 'https://comptroller.example.gov/afr-2026.html';
    const afrSources = [
      {
        state: 'IL',
        lane: 'bulk_afr_payroll' as const,
        format: 'html' as const,
        url: afrUrl,
        host: 'comptroller.example.gov',
        isPdf: false,
        unitKey: 'census:170001',
        name: 'CITY OF EXAMPLE',
      },
    ];
    expect(
      selectDiscoveredAfrPayrollTargets('IL', { sources: afrSources, maxUrls: 10 }),
    ).toHaveLength(1);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [afrUrl]: {
        body: '<html><body><p>Published annual salaries for fiscal year 2026: Mayor $95,000 per year.</p></body></html>',
        contentType: 'text/html',
      },
    });
    const ctx = fixtureContext({ fetcher, bucket, now: NOW });
    const res = await fetchDiscoveredAfrPayForState(ctx, 'IL', { sources: afrSources });
    expect(res.records).toHaveLength(1);

    const emitted = [];
    for await (const rec of discoveredAfrPayRegister.rows(ctx, 'IL', {
      state: 'IL',
      byPid6: new Map(),
      byName: new Map(),
      counties: new Map(),
    })) {
      emitted.push(rec);
    }
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.rate).toEqual({ kind: 'salary', amount_cents: 9_500_000, period: 'year' });
  });
});
