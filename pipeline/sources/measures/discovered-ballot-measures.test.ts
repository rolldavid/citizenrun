import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  collectDiscoveredBallotMeasuresForState,
  watchedDiscoveredBallotMeasureUrls,
} from '../../filings/watched.ts';
import { DISCOVERED_FORBIDDEN_HOSTS } from '../../lib/exa-discovered.ts';
import type { FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { discoveredCountyBallotMeasureUrls } from '../other-lane-registry.ts';
import {
  DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE,
  extractBallotElectionDate,
  fetchDiscoveredBallotMeasuresForState,
  isDisallowedBallotMeasureHost,
  loadDiscoveredBallotMeasureSources,
  loadDiscoveredBallotMeasureSourcesSync,
  mergeDiscoveredBallotMeasures,
  parseDiscoveredBallotMeasuresHtml,
  parseDiscoveredBallotMeasuresPdfBytes,
  parseDiscoveredBallotMeasuresText,
  readStoredDiscoveredBallotMeasures,
  selectDiscoveredBallotMeasureTargets,
  type DiscoveredBallotMeasureSource,
} from './discovered-ballot-measures.ts';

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

describe('discovered official county ballot measures loader, extractor, and rotating collector', () => {
  it('loads verified official county_ballot_measures URLs while blocking forbidden, unofficial, and third-party voter-guide hosts', async () => {
    const [asyncSources, syncSources] = await Promise.all([
      loadDiscoveredBallotMeasureSources(),
      Promise.resolve(loadDiscoveredBallotMeasureSourcesSync()),
    ]);

    expect(syncSources).toEqual(asyncSources);
    expect(syncSources.length).toBeGreaterThan(1_300);
    expect(discoveredCountyBallotMeasureUrls()).toEqual(syncSources);

    // Every forbidden host and known third-party voter guide / news station stays excluded.
    for (const badHost of [
      ...DISCOVERED_FORBIDDEN_HOSTS,
      'countycommons.us',
      'powercoalition.org',
      'kimmonson.com',
      'theballotbox.com',
      'ballotproject.org',
      'votingonamerica.com',
      'www.progressivevotersguide.com',
      'www.wbko.com',
    ]) {
      expect(isDisallowedBallotMeasureHost(badHost), badHost).toBe(true);
      expect(
        syncSources.some((s) => s.host === badHost || s.host.endsWith(`.${badHost}`)),
        badHost,
      ).toBe(false);
    }

    // Rotating watch helper wired into pipeline/filings/watched.ts respects the 20/state cap.
    expect(DEFAULT_MAX_DISCOVERED_MEASURE_URLS_PER_STATE).toBe(20);
    const txDay1 = watchedDiscoveredBallotMeasureUrls('TX', '2026-12-30');
    const txDay2 = watchedDiscoveredBallotMeasureUrls('TX', '2026-12-31');
    expect(txDay1).toHaveLength(20);
    expect(txDay2).toHaveLength(20);
    expect(txDay1.map((s) => s.url)).not.toEqual(txDay2.map((s) => s.url));
  });

  it('extracts measure number, title, election date, and source URL from HTML and PDF while stripping PII and rejecting conditioned-vote measures', async () => {
    expect(extractBallotElectionDate('General Election — November 3, 2026')).toBe('2026-11-03');
    expect(extractBallotElectionDate('Special Election 2027-05-04')).toBe('2027-05-04');
    expect(extractBallotElectionDate('Municipal Election 03/02/2027')).toBe('2027-03-02');

    const html = `
      <html>
        <body>
          <h1>Cedar County Ballot Measures — November 3, 2026 General Election</h1>
          <p>Questions? Contact elections@cedarcounty.example.gov or 512-555-0133.</p>
          <p>Proposition A: Issuance of $45,000,000 in Public Library and Park Bonds</p>
          <p>Measure 2: County Charter Amendment Establishing Independent Redistricting Board</p>
          <p>Question 3: Landowner only vote for Drainage District Assessment</p>
        </body>
      </html>
    `;

    const htmlResult = parseDiscoveredBallotMeasuresHtml({
      html,
      source: {
        state: 'TX',
        url: 'https://elections.cedarcounty.example.gov/ballot-measures-2026',
        format: 'html',
        geoid: '48999',
        unitKey: 'census:480999',
        name: 'Cedar County',
      },
      readOn: '2026-12-30',
    });

    expect(htmlResult.records).toHaveLength(2);
    expect(htmlResult.skippedConditioned).toBe(1);
    expect(htmlResult.records[0]).toMatchObject({
      state: 'TX',
      county: 'Cedar County',
      geoid: '48999',
      unitKey: 'census:480999',
      measureNumber: 'Proposition A',
      title: 'Issuance of $45,000,000 in Public Library and Park Bonds',
      electionDate: '2026-11-03',
      sourceUrl: 'https://elections.cedarcounty.example.gov/ballot-measures-2026',
      format: 'html',
    });
    expect(htmlResult.records[1]).toMatchObject({
      measureNumber: 'Measure 2',
      electionDate: '2026-11-03',
    });

    const serializedHtml = JSON.stringify(htmlResult.records);
    expect(serializedHtml).not.toContain('elections@cedarcounty.example.gov');
    expect(serializedHtml).not.toContain('512-555-0133');
    for (const rec of htmlResult.records) {
      expect(looksPersonal(rec.title)).toBe(false);
      expect(looksPersonal(rec.measureNumber)).toBe(false);
    }

    const pdfBytes = await buildSyntheticPdf([
      'Pine County Official Sample Ballot — May 4, 2027 Special Election',
      'Referendum 1 - Renewal of Local Option Sales Tax for Public Transit',
      'Bond Proposition B',
      'Construction of County Emergency Operations Center',
    ]);
    const pdfResult = await parseDiscoveredBallotMeasuresPdfBytes({
      bytes: pdfBytes,
      source: {
        state: 'GA',
        url: 'https://elections.pinecounty.example.gov/sample-ballot-2027.pdf',
        format: 'pdf',
        geoid: '13999',
        name: 'Pine County',
      },
      readOn: '2026-12-30',
    });
    expect(pdfResult.records).toHaveLength(2);
    expect(pdfResult.records[0]).toMatchObject({
      measureNumber: 'Referendum 1',
      electionDate: '2027-05-04',
      format: 'pdf',
    });
    expect(pdfResult.records[1]).toMatchObject({
      measureNumber: 'Bond Proposition B',
      title: 'Construction of County Emergency Operations Center',
      electionDate: '2027-05-04',
    });

    const textCheck = parseDiscoveredBallotMeasuresText({
      text: 'Issue 4: Public School Operating Levy Renewal — November 2, 2027',
      source: {
        state: 'OH',
        url: 'https://boe.oakcounty.example.gov/issues',
        format: 'html',
        name: 'Oak County',
      },
      readOn: '2026-12-30',
    });
    expect(textCheck.records).toHaveLength(1);
    expect(textCheck.records[0]?.electionDate).toBe('2027-11-02');
  });

  it('enforces per-host refusal stops and merges multi-night slices cleanly in bucket storage', async () => {
    const urlA = 'https://elections.cedarcounty.example.gov/measures-a';
    const urlB = 'https://elections.oakcounty.example.gov/measures-b';
    const refused1 = 'https://refused.county.example.gov/m1';
    const refused2 = 'https://refused.county.example.gov/m2';

    const sourcesNight1: DiscoveredBallotMeasureSource[] = [
      {
        state: 'TX',
        url: urlA,
        host: 'elections.cedarcounty.example.gov',
        isPdf: false,
        format: 'html',
        geoid: '48991',
        name: 'Cedar County',
      },
      {
        state: 'TX',
        url: refused1,
        host: 'refused.county.example.gov',
        isPdf: false,
        format: 'html',
      },
      {
        state: 'TX',
        url: refused2,
        host: 'refused.county.example.gov',
        isPdf: false,
        format: 'html',
      },
    ];
    const sourcesNight2: DiscoveredBallotMeasureSource[] = [
      {
        state: 'TX',
        url: urlB,
        host: 'elections.oakcounty.example.gov',
        isPdf: false,
        format: 'html',
        geoid: '48992',
        name: 'Oak County',
      },
    ];

    expect(
      selectDiscoveredBallotMeasureTargets('TX', {
        today: '2026-12-30',
        sources: sourcesNight1,
        maxUrls: 2,
      }),
    ).toHaveLength(2);

    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      [urlA]: {
        body: '<html><body><p>November 3, 2026</p><p>Proposition A: County Road Safety Bonds</p></body></html>',
        contentType: 'text/html',
      },
      [urlB]: {
        body: '<html><body><p>November 3, 2026</p><p>Measure 1: Public Library Expansion</p></body></html>',
        contentType: 'text/html',
      },
    });
    const requested: string[] = [];
    const fetcher = {
      ...baseFetcher,
      async fetch(req: FetchRequest): Promise<FetchResult> {
        requested.push(req.url);
        if (req.url.includes('refused.county.example.gov')) {
          return { kind: 'disallowed', reason: 'blocked_host' };
        }
        return baseFetcher.fetch(req);
      },
    };

    const ctx1 = fixtureContext({ fetcher, bucket, now: new Date('2026-12-30T12:00:00.000Z') });
    const run1 = await fetchDiscoveredBallotMeasuresForState(ctx1, 'TX', {
      sources: sourcesNight1,
      maxUrls: 10,
    });
    expect(run1.records).toHaveLength(1);
    expect(run1.mergedTotal).toBe(1);
    expect(run1.refusedHosts).toBe(1);
    expect(requested.filter((u) => u.includes('refused.county.example.gov'))).toHaveLength(1);

    // Night 2 runs via the watched collector wrapper and preserves Night 1's unvisited URL.
    const ctx2 = fixtureContext({ fetcher, bucket, now: new Date('2026-12-31T12:00:00.000Z') });
    const run2 = await collectDiscoveredBallotMeasuresForState(ctx2, 'TX', {
      sources: sourcesNight2,
      maxUrls: 10,
    });
    expect(run2.records).toHaveLength(1);
    expect(run2.mergedTotal).toBe(2);

    const persisted = await readStoredDiscoveredBallotMeasures(ctx2, 'TX');
    expect(persisted.map((r) => `${r.county ?? ''}:${r.measureNumber}`)).toEqual([
      'Cedar County:Proposition A',
      'Oak County:Measure 1',
    ]);

    // Pure merge helper replaces visited URL records cleanly.
    const firstRecord = persisted[0];
    expect(firstRecord).toBeDefined();
    if (firstRecord !== undefined) {
      const updated = mergeDiscoveredBallotMeasures(
        persisted,
        [{ ...firstRecord, title: 'Updated Road Safety Bond Measure' }],
        new Set([urlA]),
      );
      expect(updated).toHaveLength(2);
      expect(updated.find((r) => r.sourceUrl === urlA)?.title).toBe(
        'Updated Road Safety Bond Measure',
      );
    }
  });
});
