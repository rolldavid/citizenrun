import { describe, expect, it } from 'vitest';
import {
  MT_SUPREME_COURT_RESULTS_URL,
  MT_SUPREME_COURT_URL,
  firstMondayOfJanuary,
  parseMtSupremeCourtHtml,
  parseMtSupremeCourtResultsHtml,
} from './mt-supreme-court.ts';

const BIOS_HTML = `
  <html><body><main>
    <p>Chief Justice Avery Bennett is a graduate of the state law school.</p>
    <p>Justice Jordan Mercer served as a district judge.</p>
  </main></body></html>
`;

const SCJ_RESULTS_HTML = `
  <html><body>
    <div>2026 General Election - November 3, 2026</div>
    <div class="wrapper-inside wrapper-border">
      <div class="display-results-box-wrapper">
        <div class="display-results-box-a"><h1>SUPREME COURT JUSTICE #4</h1></div>
        <div class="col display-results-box-c">
          <div class="precinct-fully">Precincts Fully: 727 / 728</div>
        </div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>RILEY VANCE</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f"><h1>275,735</h1></div>
      </div>
      <div class="section group">
        <div class="col display-results-box-d wide-28">
          <h1>CASEY HOLT</h1>
          <h2 class="Non-Partisan">Non-Partisan</h2>
        </div>
        <div class="col display-results-box-f"><h1>188,516</h1></div>
      </div>
    </div>
  </body></html>
`;

describe('mt-supreme-court', () => {
  it('computes the first Monday of January term start under MCA 3-2-101', () => {
    expect(firstMondayOfJanuary(2027)).toBe('2027-01-04');
    expect(firstMondayOfJanuary(2035)).toBe('2035-01-01');
  });

  it('extracts the Chief Justice of the Montana Supreme Court and omits unnumbered associate seats when no results HTML is provided', () => {
    const result = parseMtSupremeCourtHtml(BIOS_HTML, {
      sourceUrl: MT_SUPREME_COURT_URL,
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.officeTitle).toBe('Chief Justice of the Montana Supreme Court');
    expect(result?.rows[0]?.holder?.full).toBe('Avery Bennett');
  });

  it('parses numbered Supreme Court Justice #4 results from electionresults.mt.gov', () => {
    const seats = parseMtSupremeCourtResultsHtml(SCJ_RESULTS_HTML);
    expect(seats).toEqual([
      {
        seatNumber: 4,
        electionYear: 2026,
        termStart: '2027-01-04',
        termEnd: '2035-01-01',
        winnerName: 'Riley Vance',
        votes: 275735,
        totalVotes: 464251,
      },
    ]);
  });

  it('does not seat the incoming Seat 4 winner before January 4, 2027, and seats them on January 4, 2027', () => {
    const beforeHandover = parseMtSupremeCourtHtml(
      BIOS_HTML,
      { sourceUrl: MT_SUPREME_COURT_URL, readOn: '2027-01-03' },
      SCJ_RESULTS_HTML,
    );
    expect(beforeHandover?.rows).toHaveLength(1);
    expect(beforeHandover?.rows[0]?.officeTitle).toBe('Chief Justice of the Montana Supreme Court');

    const onHandover = parseMtSupremeCourtHtml(
      BIOS_HTML,
      { sourceUrl: MT_SUPREME_COURT_URL, readOn: '2027-01-04' },
      SCJ_RESULTS_HTML,
    );
    expect(onHandover?.rows).toHaveLength(2);
    expect(onHandover?.rows[1]?.officeTitle).toBe('Montana Supreme Court Justice No. 4');
    expect(onHandover?.rows[1]?.holder?.full).toBe('Riley Vance');
    expect(onHandover?.rows[1]?.termEnd).toBe('2035-01-01');
    expect(onHandover?.rows[1]?.sourceUrl).toBe(MT_SUPREME_COURT_RESULTS_URL);
  });
});
