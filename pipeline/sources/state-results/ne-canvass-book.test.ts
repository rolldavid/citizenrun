import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  NE_CANVASS_CERTIFIED_LABEL,
  NE_CANVASS_SOURCE_ID,
  NE_ELECTIONS_URL,
  NE_PREVIOUS_ELECTIONS_URL,
  SOURCE,
  extractNeCanvassBookLinks,
  parseNeCanvassBookPages,
  parseNeCanvassBookPdf,
} from './ne-canvass-book.ts';
import type { PdfTextItem } from './ne-canvass-book.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ResultsFormatError } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ne-canvass-book');

async function loadFixturePages(fileName: string): Promise<readonly (readonly PdfTextItem[])[]> {
  const filePath = join(FIXTURES_DIR, fileName);
  const { bytes } = await readSavedSample(filePath);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as readonly (readonly PdfTextItem[])[];
}

describe('extractNeCanvassBookLinks', () => {
  it('discovers even-year general canvass books from 2022 onward and ignores primaries and earlier years', () => {
    const html = `
      <p><strong>Where can I find the official certified 2026 General election results?</strong><br>
      <a href="/sites/default/files/doc/elections/2026/2026_General_Canvass_Book.pdf">General Election Official Results</a></p>
      <p><a href="/sites/default/files/doc/elections/2026/2026_Primary_Canvass_Book.pdf">Primary Election Official Results</a></p>
      <p><a href="/sites/default/files/doc/elections/2024/2024%20General%20Canvass%20Book.pdf">General Election Official Results</a></p>
      <p><a href="/sites/default/files/doc/elections/2024/Final_Statewide_Candidate_List_%209.13.24.pdf">List of Statewide Candidates</a></p>
      <p><a href="/sites/default/files/doc/elections/2022/2022%20General%20Canvass%20Book.pdf">General Election Official Results</a></p>
      <p><a href="/sites/default/files/doc/elections/2022/Special-Election/2022%20Special%20CG1%20Canvass%20Book.pdf">Special Congressional District 1 Election Official Results</a></p>
      <p><a href="/sites/default/files/doc/elections/2020/2020-General-Canvass-Book.pdf">General Election Official Results</a></p>
    `;
    const links = extractNeCanvassBookLinks(html, NE_PREVIOUS_ELECTIONS_URL);
    expect([...links.entries()]).toEqual([
      [
        '2026-11-03',
        'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_General_Canvass_Book.pdf',
      ],
      [
        '2024-11-05',
        'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20General%20Canvass%20Book.pdf',
      ],
      [
        '2022-11-08',
        'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022%20General%20Canvass%20Book.pdf',
      ],
    ]);
  });

  it('resolves relative links against the Nebraska elections index URL', () => {
    const html = `<a href="/sites/default/files/doc/elections/2028/2028_General_Canvass_Book.pdf">General Election Official Results</a>`;
    const links = extractNeCanvassBookLinks(html, NE_ELECTIONS_URL);
    expect(links.get('2028-11-07')).toBe(
      'https://sos.nebraska.gov/sites/default/files/doc/elections/2028/2028_General_Canvass_Book.pdf',
    );
  });
});

describe('parseNeCanvassBookPages', () => {
  it('parses the 2024 canvass book excerpt with heavy check marks, multi-winner races, side-by-side ESUs, and ballot-measure stop', async () => {
    const pages = await loadFixturePages('2024-canvass-excerpt.json');
    const tallies = parseNeCanvassBookPages(pages, '2024-11-05');

    expect(tallies).toHaveLength(33);
    const tickedTotal = tallies.reduce((sum, t) => sum + (t.certifiedWinners?.length ?? 0), 0);
    expect(tickedTotal).toBe(36);

    // Every tally in the 2024 excerpt has at least one official check-marked winner.
    for (const tally of tallies) {
      expect(tally.certifiedWinners?.length ?? 0, tally.contestName).toBeGreaterThanOrEqual(1);
      expect(
        tally.candidates.some((c) => c.isWinner === true),
        tally.contestName,
      ).toBe(true);
    }

    // Stops before Initiative Measure 434 (page 74).
    expect(tallies.some((t) => /Initiative|Measure|For|Against/iu.test(t.contestName))).toBe(false);

    // Multi-winner public power race: Burt County PPD At Large (Vote for up to TWO; Two Elected).
    const burt = tallies.find(
      (t) => t.contestName === 'Burt County Public Power District - At Large',
    );
    expect(burt).toBeDefined();
    expect(burt?.magnitude).toBe(2);
    expect(burt?.certifiedWinners).toHaveLength(2);
    expect(burt?.candidates).toHaveLength(4);

    // Preserves 2-year unexpired term suffix separately from regular 4-year NRD subdistrict race.
    const cp8Full = tallies.find(
      (t) => t.contestName === 'Central Platte Natural Resources District - Subdistrict 8',
    );
    const cp8Short = tallies.find(
      (t) =>
        t.contestName === 'Central Platte Natural Resources District - Subdistrict 8 - 2 Year Term',
    );
    expect(cp8Full).toBeDefined();
    expect(cp8Short).toBeDefined();

    // Side-by-side ESUs 9 and 10 stay cleanly separated.
    expect(
      tallies.some((t) => t.contestName === 'Educational Service Unit No. 9 - District 2'),
    ).toBe(true);
    expect(
      tallies.some((t) => t.contestName === 'Educational Service Unit No. 10 - District 2'),
    ).toBe(true);
  });

  it('parses the 2026 canvass book excerpt with light check marks, Learning Community subcouncils, skips No Candidate Filed, and stops before Proposed Amendment', async () => {
    const pages = await loadFixturePages('2026-canvass-excerpt.json');
    const tallies = parseNeCanvassBookPages(pages, '2026-11-03');

    expect(tallies).toHaveLength(40);
    const tickedTotal = tallies.reduce((sum, t) => sum + (t.certifiedWinners?.length ?? 0), 0);
    expect(tickedTotal).toBe(43);

    // Stops before Proposed Amendment No. 1 (page 83).
    expect(tallies.some((t) => /Proposed Amendment|Initiative/iu.test(t.contestName))).toBe(false);

    // Learning Community Subcouncil 1, 3, 5 each elect 2 winners.
    const sub1 = tallies.find(
      (t) => t.contestName === 'Douglas-Sarpy Learning Community - Subcouncil 1',
    );
    expect(sub1).toBeDefined();
    expect(sub1?.magnitude).toBe(2);
    expect(sub1?.certifiedWinners).toHaveLength(2);

    // Dual-term Dawson PPD Buffalo Subdivision keeps both 6-year and 2-year contests distinct.
    expect(
      tallies.some((t) => t.contestName === 'Dawson Public Power District - Buffalo Subdivision'),
    ).toBe(true);
    expect(
      tallies.some(
        (t) => t.contestName === 'Dawson Public Power District - Buffalo Subdivision - 2 Year Term',
      ),
    ).toBe(true);

    // *No Candidate Filed* contests on page 45 are omitted.
    expect(tallies.some((t) => t.candidates.length === 0)).toBe(false);
  });

  it('retains ONLY six-year Public Power seats from the 2022 canvass book excerpt and excludes expired 2-year/4-year seats and non-power boards', async () => {
    const pages = await loadFixturePages('2022-public-power-excerpt.json');
    const tallies = parseNeCanvassBookPages(pages, '2022-11-08');

    expect(tallies).toHaveLength(25);
    // Every retained 2022 contest is a Public Power District six-year seat.
    for (const tally of tallies) {
      expect(tally.contestName).toMatch(/Public Power/u);
      expect(tally.contestName).not.toMatch(/(?:2|4) Year Term/iu);
      expect(tally.certifiedWinners).toBeUndefined();
    }
    // Community Colleges (p.39) and NRDs (p.43) from 2022 are excluded.
    expect(tallies.some((t) => /Community College|Natural Resources/iu.test(t.contestName))).toBe(
      false,
    );

    // Burt County PPD At Large (Two Elected) has magnitude 2.
    const burt = tallies.find(
      (t) => t.contestName === 'Burt County Public Power District - At Large',
    );
    expect(burt?.magnitude).toBe(2);
    expect(burt?.candidates).toHaveLength(3);

    // Central Nebraska PPID Kearney Subdivision preserves named write-in candidate and puts scatterings in writeInTotal.
    const kearney = tallies.find(
      (t) =>
        t.contestName ===
        'Central Nebraska Public Power and Irrigation District - Kearney Subdivision',
    );
    expect(kearney).toBeDefined();
    expect(kearney?.writeInTotal).toBe(18);
    expect(kearney?.candidates.some((c) => c.writeIn && c.votes === 214)).toBe(true);
    expect(kearney?.candidates.some((c) => /Scatterings/iu.test(c.name))).toBe(false);

    // Central Nebraska PPID Phelps Subdivision captures all 5 candidates without right-column clipping.
    const phelps = tallies.find(
      (t) =>
        t.contestName ===
        'Central Nebraska Public Power and Irrigation District - Phelps Subdivision',
    );
    expect(phelps?.candidates).toHaveLength(5);
  });

  it('retains six-year Reclamation District and Omaha Metropolitan Utilities seats from 2022 while skipping expired 2-year/4-year seats', () => {
    const pages: readonly (readonly PdfTextItem[])[] = [
      [
        {
          text: 'OFFICIAL REPORT OF THE NEBRASKA BOARD OF STATE CANVASSERS GENERAL ELECTION NOVEMBER 8, 2022',
          x: 50,
          y: 740,
          width: 400,
        },
      ],
      [
        { text: 'Metropolitan Utilities District of Omaha', x: 50, y: 740, width: 220 },
        { text: 'Subdivision 1', x: 50, y: 690, width: 70 },
        { text: 'County', x: 50, y: 660, width: 35 },
        { text: 'CandidateA', x: 160, y: 672, width: 55 },
        { text: 'Total', x: 50, y: 645, width: 28 },
        { text: '42,100', x: 165, y: 645, width: 35 },
        { text: 'Subdivision 2 - 2 Year Term', x: 50, y: 590, width: 120 },
        { text: 'County', x: 50, y: 560, width: 35 },
        { text: 'CandidateB', x: 160, y: 572, width: 55 },
        { text: 'Total', x: 50, y: 545, width: 28 },
        { text: '18,200', x: 165, y: 545, width: 35 },
      ],
      [
        { text: 'Reclamation Districts', x: 50, y: 740, width: 140 },
        { text: 'Loup Basin Reclamation District', x: 50, y: 710, width: 170 },
        { text: 'Subdivision 1', x: 50, y: 685, width: 70 },
        { text: 'County', x: 50, y: 655, width: 35 },
        { text: 'CandidateC', x: 160, y: 667, width: 55 },
        { text: 'Total', x: 50, y: 640, width: 28 },
        { text: '1,234', x: 165, y: 640, width: 30 },
        { text: 'Twin Loups Reclamation District', x: 50, y: 590, width: 170 },
        { text: 'Subdivision 3', x: 50, y: 565, width: 70 },
        { text: 'County', x: 50, y: 535, width: 35 },
        { text: 'CandidateD', x: 160, y: 547, width: 55 },
        { text: 'Total', x: 50, y: 520, width: 28 },
        { text: '987', x: 165, y: 520, width: 25 },
      ],
    ];
    const tallies = parseNeCanvassBookPages(pages, '2022-11-08');
    expect(tallies.map((t) => t.contestName)).toEqual([
      'Loup Basin Reclamation District - Subdivision 1',
      'Metropolitan Utilities District of Omaha - Subdivision 1',
      'Twin Loups Reclamation District - Subdivision 3',
    ]);
  });

  it('rejects cover-year mismatches, empty inputs, missing sections, and unreadable PDFs', async () => {
    const pages2024 = await loadFixturePages('2024-canvass-excerpt.json');
    expect(() => parseNeCanvassBookPages(pages2024, '2026-11-03')).toThrow(ResultsFormatError);
    expect(() => parseNeCanvassBookPages([], '2026-11-03')).toThrow(ResultsFormatError);
    expect(() =>
      parseNeCanvassBookPages(
        [[{ text: 'Unrelated Document', x: 50, y: 740, width: 100 }]],
        '2026-11-03',
      ),
    ).toThrow(ResultsFormatError);
    await expect(
      parseNeCanvassBookPdf(new TextEncoder().encode('not a pdf'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
  });
});

describe('ne-canvass-book source metadata', () => {
  it('registers as a certified statewide export source for Nebraska', async () => {
    expect(SOURCE.id).toBe(NE_CANVASS_SOURCE_ID);
    expect(SOURCE.state).toBe('NE');
    expect(SOURCE.status).toBe('export');
    expect(SOURCE.resolver).toBe('filing_map');
    expect(SOURCE.certifiedLabel).toBe(NE_CANVASS_CERTIFIED_LABEL);
    expect(SOURCE.backfillListedDates).toBe(true);
    // Sanity check fixture sidecar readability directly
    const rawMeta = await readFile(
      join(FIXTURES_DIR, '2026-canvass-excerpt.json.meta.json'),
      'utf8',
    );
    expect(JSON.parse(rawMeta)).toMatchObject({
      contentType: 'application/json',
    });
  });

  it('returns null from listDates instead of throwing when outside requests are disabled', async () => {
    const ctx = filingsRunContext({
      bucket: createMemoryBucket(),
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
  });
});
