import { describe, expect, it } from 'vitest';
import {
  COUNTY_LOCAL_VOTE_PAPER_STATES,
  COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID,
  SOURCE_IDS,
  countyLocalVotePapersSource,
  eligibleMultiBoardDirectories,
  extractPaperHeaderText,
  isUnofficialCountyVotePaper,
  parseCountyLocalVotePaper,
  prioritizedCountyVotePapers,
  verifyCountyInPageHeader,
} from './county-local-vote-papers.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';

describe('county local-vote papers results source', () => {
  it('registers county-local-vote-papers across IL, MO, NY, and WI in STATE_RESULTS_SOURCES', () => {
    expect(SOURCE_IDS).toEqual(['county-local-vote-papers']);
    for (const state of COUNTY_LOCAL_VOTE_PAPER_STATES) {
      const registered = STATE_RESULTS_SOURCES[state] ?? [];
      expect(
        registered.some((src) => src.id === COUNTY_LOCAL_VOTE_PAPERS_SOURCE_ID),
        state,
      ).toBe(true);
    }
  });

  it('excludes wrong-county gbsvote links, Edwards/Wayne mismatch, Champaign clerk refusal, and unofficial election-night files', () => {
    const eligible = prioritizedCountyVotePapers();
    expect(eligible.length).toBeGreaterThanOrEqual(18);
    // Disqualified wrong-county links & refusing clerks must NEVER appear in eligible papers
    const urls = new Set(eligible.map((p) => p.url));
    expect(urls.has('https://results.gbsvote.com/locations/county_results.asp?id=7026')).toBe(
      false,
    );
    expect(urls.has('https://results.gbsvote.com/locations/county_results.asp?id=7031')).toBe(
      false,
    );
    expect(urls.has('https://results.gbsvote.com/locations/county_results.asp?id=7038')).toBe(
      false,
    );
    expect(urls.has('https://results.gbsvote.com/locations/county_results.asp?id=7039')).toBe(
      false,
    );
    expect(
      urls.has('https://www.platinumelectionresults.com/history/raceprecincts/2025_ce/14/419'),
    ).toBe(false);
    expect(
      urls.has('https://ccco-results.s3.us-east-2.amazonaws.com/modern/2025CG_summary.txt'),
    ).toBe(false);
    // Unofficial files must also be withheld from official results intake
    expect(eligible.every((p) => p.is_unofficial !== true)).toBe(true);
    // Largest counties come first (Jackson IL / Woodford IL / Jersey IL / Cortland NY / Douglas WI)
    expect(eligible[0]?.open_seats_reached).toBeGreaterThanOrEqual(50);

    const multiBoard = eligibleMultiBoardDirectories();
    expect(multiBoard.length).toBeGreaterThanOrEqual(8);
    expect(multiBoard.some((d) => d.state === 'PA')).toBe(true);
    expect(multiBoard.some((d) => d.state === 'OK')).toBe(true);
  });

  it('enforces the county-in-header rule and refuses papers whose county appears only in body prose', () => {
    const rightHeader = extractPaperHeaderText(
      `<html><head><title>Jackson County, Illinois - Official Summary Report</title></head><body><h1>Official Results - Jackson County</h1></body></html>`,
      true,
    );
    expect(verifyCountyInPageHeader(rightHeader, 'Jackson', 'IL')).toBe(true);

    // A page headed "Perry County" that merely mentions "Alexander" in body text MUST fail for Alexander!
    const wrongHeader = extractPaperHeaderText(
      `<html><head><title>Perry County Official Results</title></head><body><h1>Perry County, Illinois</h1><p>Adjacent to Alexander County</p></body></html>`,
      true,
    );
    expect(verifyCountyInPageHeader(wrongHeader, 'Alexander', 'IL')).toBe(false);
    expect(verifyCountyInPageHeader(wrongHeader, 'Perry', 'IL')).toBe(true);
  });

  it('rejects unofficial election-night URLs and headers', async () => {
    expect(
      isUnofficialCountyVotePaper(
        'https://county.example.test/Precinct-Report---Unofficial-Results.pdf',
        '',
      ),
    ).toBe(true);
    expect(
      isUnofficialCountyVotePaper(
        'https://county.example.test/results.html',
        'Unofficial Election Night Results - Jersey County',
      ),
    ).toBe(true);

    const unofficialHtml = `<html><head><title>Unofficial Results - Jersey County</title></head><body><h1>Unofficial Election Night Report</h1></body></html>`;
    await expect(
      parseCountyLocalVotePaper({
        state: 'IL',
        county: 'Jersey',
        url: 'https://www.jerseycountyclerk-il.com/wp-content/2025-elections/25CILJER_Results.HTML',
        bytes: new TextEncoder().encode(unofficialHtml),
        electionDate: '2025-04-01',
      }),
    ).rejects.toThrow(/unofficial/i);
  });

  it('rejects wrong-county header mismatches during parsing and refuses excluded stored URLs', async () => {
    const mismatchHtml = `<html><head><title>Grundy County Official Results</title></head><body><h1>Grundy County, Illinois</h1></body></html>`;
    await expect(
      parseCountyLocalVotePaper({
        state: 'IL',
        county: 'Kendall',
        url: 'https://county.example.test/official-results.html',
        bytes: new TextEncoder().encode(mismatchHtml),
        electionDate: '2025-04-01',
      }),
    ).rejects.toThrow(/county header mismatch/i);

    const src = countyLocalVotePapersSource('IL');
    const parseStored = src.parseStored?.bind(src);
    expect(parseStored).toBeDefined();
    await expect(
      parseStored?.(
        {
          date: '2025-04-01',
          objectKey: 'results/test.txt',
          url: 'https://ccco-results.s3.us-east-2.amazonaws.com/modern/2025CG_summary.txt',
          sha256: 'a'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-30T00:00:00Z',
        },
        new TextEncoder().encode('Champaign County'),
      ),
    ).rejects.toThrow(/excluded/i);
  });
});
