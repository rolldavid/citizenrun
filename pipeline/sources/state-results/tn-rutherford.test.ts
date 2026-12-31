import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  RUTHERFORD_HOST,
  RUTHERFORD_KNOWN_DATES,
  SOURCE_IDS,
  firstThursdayOfAugust,
  isRutherfordPostCertification,
  parseRutherfordSummaryHtml,
  rutherfordSummaryUrl,
  tnRutherfordResults,
} from './tn-rutherford.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

describe('tn-rutherford', () => {
  it('registers expected source metadata and constructs Rutherford MMDDYY summary URLs', () => {
    expect(SOURCE_IDS).toEqual(['tn-rutherford']);
    expect(RUTHERFORD_HOST).toBe('secured.rutherfordcountytn.gov');
    expect(tnRutherfordResults).toMatchObject({
      id: 'tn-rutherford',
      state: 'TN',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(RUTHERFORD_KNOWN_DATES).toEqual(['2022-08-04', '2024-08-01', '2026-08-06']);
    expect(firstThursdayOfAugust(2024)).toBe('2024-08-01');
    expect(firstThursdayOfAugust(2026)).toBe('2026-08-06');
    expect(rutherfordSummaryUrl('2024-08-01')).toBe(
      'https://secured.rutherfordcountytn.gov/election/080124-html/Rutherford_ElecSumm_all.htm',
    );
    expect(rutherfordSummaryUrl('2026-08-06')).toBe(
      'https://secured.rutherfordcountytn.gov/election/080626-html/Rutherford_ElecSumm_all.htm',
    );
    expect(rutherfordSummaryUrl('not-a-date')).toBeNull();
  });

  it('parses Murfreesboro Mayor, City Council (at-large voteFor: 3), and City School Board WITHOUT requiring the literal word "official"', async () => {
    // Note: Intentionally contains NO word "official" anywhere in the HTML.
    const html = `<!doctype html><html><head><title>Rutherford County Election Summary</title></head><body>
      <h1>Rutherford County Election Commission</h1>
      <p>August 6, 2026 — Precincts Reporting: 54 of 54 (100%)</p>

      <table>
        <tr><th colspan="6">Murfreesboro Mayor</th></tr>
        <tr><td colspan="6">Vote For 1</td></tr>
        <tr><th>Candidate</th><th>Party</th><th>Early</th><th>Election Day</th><th>Total</th><th>%</th></tr>
        <tr><td>Avery Hollow</td><td>NP</td><td>9,200</td><td>6,100</td><td>15,300</td><td>57.3%</td></tr>
        <tr><td>Jordan Brook</td><td>NP</td><td>6,400</td><td>5,000</td><td>11,400</td><td>42.7%</td></tr>
        <tr><td>Write-In</td><td></td><td>12</td><td>8</td><td>20</td><td>0.1%</td></tr>
        <tr><td>Total Votes</td><td></td><td>15,612</td><td>11,108</td><td>26,720</td><td>100%</td></tr>
      </table>

      <table>
        <tr><th colspan="3">Murfreesboro City Council</th></tr>
        <tr><td colspan="3">Vote For 3</td></tr>
        <tr><td>Casey Vale</td><td>14,200</td><td>21.5%</td></tr>
        <tr><td>Morgan Pine</td><td>13,650</td><td>20.7%</td></tr>
        <tr><td>Taylor Reed</td><td>12,910</td><td>19.6%</td></tr>
        <tr><td>Robin Lane</td><td>9,800</td><td>14.9%</td></tr>
        <tr><td>Quinn Brooks</td><td>8,120</td><td>12.3%</td></tr>
        <tr><td>Devon Crest</td><td>7,250</td><td>11.0%</td></tr>
      </table>

      <table>
        <tr><th>Murfreesboro City School Board</th><th>Vote For 4</th></tr>
        <tr><td>Riley Stone</td><td>12,400</td><td>18.2%</td></tr>
        <tr><td>Parker Glen</td><td>11,950</td><td>17.5%</td></tr>
        <tr><td>Sage Mercer</td><td>11,300</td><td>16.6%</td></tr>
        <tr><td>Jamie Field</td><td>10,850</td><td>15.9%</td></tr>
        <tr><td>Alex Briar</td><td>8,400</td><td>12.3%</td></tr>
        <tr><td>Sam Cedar</td><td>7,100</td><td>10.4%</td></tr>
      </table>
    </body></html>`;

    expect(html.toLowerCase()).not.toContain('official');

    const parsed = parseRutherfordSummaryHtml(html, {
      electionDate: '2026-08-06',
      asOfDate: '2026-09-10',
    });
    expect(parsed.explicitlyMarkedOfficial).toBe(false);
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toHaveLength(3);

    const mayor = parsed.tallies.find((t) => t.contestName === 'Murfreesboro Mayor');
    expect(mayor).toMatchObject({
      jurisdictionText: 'Murfreesboro',
      magnitude: 1,
      writeInTotal: 20,
      candidates: [
        { name: 'Avery Hollow', partyText: 'NP', votes: 15300, writeIn: false },
        { name: 'Jordan Brook', partyText: 'NP', votes: 11400, writeIn: false },
      ],
    });

    const council = parsed.tallies.find((t) => t.contestName === 'Murfreesboro City Council');
    expect(council).toMatchObject({
      jurisdictionText: 'Murfreesboro',
      districtText: 'At-Large',
      magnitude: 3,
    });
    const top3Council = [...(council?.candidates ?? [])]
      .sort((a, b) => b.votes - a.votes)
      .slice(0, council?.magnitude ?? 0)
      .map((c) => c.name);
    expect(top3Council).toEqual(['Casey Vale', 'Morgan Pine', 'Taylor Reed']);

    const schoolBoard = parsed.tallies.find(
      (t) => t.contestName === 'Murfreesboro City School Board',
    );
    expect(schoolBoard).toMatchObject({
      jurisdictionText: 'Murfreesboro',
      districtText: 'At-Large',
      magnitude: 4,
    });
    expect(schoolBoard?.candidates).toHaveLength(6);

    // certifiedStored accepts post-certification fetches without the word "official" and withholds election-night fetches.
    const raw = new TextEncoder().encode(html);
    const postCertStored: StoredExport = {
      date: '2026-08-06',
      objectKey: 'test/rutherford-080626.htm',
      url: rutherfordSummaryUrl('2026-08-06') ?? '',
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-09-10T12:00:00.000Z',
    };
    const electionNightStored: StoredExport = {
      ...postCertStored,
      fetchedAt: '2026-08-07T02:00:00.000Z',
    };
    await expect(tnRutherfordResults.certifiedStored?.(postCertStored, raw)).resolves.toBe(true);
    await expect(tnRutherfordResults.certifiedStored?.(electionNightStored, raw)).resolves.toBe(
      false,
    );
  });

  it('enforces post-certification lag and rejects explicitly unofficial or incomplete precinct reports', () => {
    expect(isRutherfordPostCertification('2024-08-01', '2024-08-10')).toBe(false);
    expect(isRutherfordPostCertification('2024-08-01', '2024-08-22')).toBe(true);

    expect(() =>
      parseRutherfordSummaryHtml(
        '<html><body><h1>UNOFFICIAL ELECTION NIGHT</h1><table><tr><th>Murfreesboro Mayor</th></tr><tr><td>Avery Hollow</td><td>500</td></tr></table></body></html>',
      ),
    ).toThrow(ResultsFormatError);

    expect(() =>
      parseRutherfordSummaryHtml(
        '<html><body><p>Precincts Reporting: 32 of 54</p><table><tr><th>Murfreesboro Mayor</th></tr><tr><td>Avery Hollow</td><td>500</td></tr></table></body></html>',
      ),
    ).toThrow(ResultsFormatError);
  });

  it('lists known dates offline without throwing when the fetcher is unavailable', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const noFetchCtx = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: captured.log,
    });
    await expect(tnRutherfordResults.listDates(noFetchCtx)).resolves.toEqual([
      '2022-08-04',
      '2024-08-01',
      '2026-08-06',
    ]);
  });
});
