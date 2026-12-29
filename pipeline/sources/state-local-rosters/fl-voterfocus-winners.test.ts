import { describe, expect, it } from 'vitest';
import { mergeRosterHolders, type RosterHolding } from '../../stages/s09-local.ts';
import {
  FL_VOTERFOCUS_GROUPS,
  FL_VOTERFOCUS_REFUSED_COUNTIES,
  FL_VOTERFOCUS_WINNERS_KEY,
  SOURCE_IDS,
  assertSafeVoterFocusCandidateUrl,
  flVoterFocusGroupUrl,
  flVoterFocusTermStart,
  flVoterFocusWinnersToDirectoryRows,
  flVoterFocusWinnersToUnopposedRecords,
  mergeFlVoterFocusWinners,
  parseFlVoterFocusCandidatePage,
} from './fl-voterfocus-winners.ts';
import { rowCarriesContact } from './types.ts';

function makeHolding(
  officeKey: string,
  name: string,
  extra: Partial<RosterHolding> = {},
): RosterHolding {
  const parts = name.split(' ');
  const first = parts[0] ?? name;
  const last = parts.at(-1) ?? name;
  return {
    kind: 'directory',
    directory: FL_VOTERFOCUS_WINNERS_KEY,
    officeKey,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    proof: {
      source_url: 'https://www.voterfocus.com/CampaignFinance/candidate_pr.php?c=lee&el=34',
      quote: `${name}, Elected 2026-11-03`,
      confidence: 'medium',
      checked_at: '2026-12-29T06:00:00.000Z',
    },
    sinceProof: null,
    termEndProof: null,
    website: null,
    ...extra,
  };
}

describe('Florida Voter Focus candidate-groups winners reader', () => {
  it('loads all 219 groups across 63 counties and refuses Holmes, Jackson, Liberty, Washington and export URLs', () => {
    expect(SOURCE_IDS).toEqual(['fl-voterfocus-winners']);
    expect(FL_VOTERFOCUS_GROUPS).toHaveLength(219);
    const counties = new Set(FL_VOTERFOCUS_GROUPS.map((g) => g.county));
    expect(counties.size).toBe(63);
    for (const refused of FL_VOTERFOCUS_REFUSED_COUNTIES) {
      expect(counties.has(refused)).toBe(false);
      expect(() => flVoterFocusGroupUrl(refused, 1)).toThrow(/refuses automated requests/i);
    }
    expect(() => {
      assertSafeVoterFocusCandidateUrl(
        'https://www.voterfocus.com/CampaignFinance/candidate_pr_export.php?c=pasco&el=39',
      );
    }).toThrow(/export/i);
    expect(flVoterFocusGroupUrl('pasco', 39)).toBe(
      'https://www.voterfocus.com/CampaignFinance/candidate_pr.php?c=pasco&el=39',
    );
  });

  it('keeps strictly Elected and Unopposed rows, rejects Test Office and Polk Qualified rows, and strips PII', () => {
    const html = `
      <html><body>
        <table>
          <thead><tr><th>Office</th><th>Candidate</th><th>Party</th><th>Address</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>Test Office</td><td>Morgan Testperson</td><td>NOP</td><td>123 Main St</td><td>Elected</td></tr>
            <tr><td>Parker Road CDD, Seat 1</td><td>Jordan Rivera</td><td>NOP</td><td>100 Main St, Gainesville, FL 32601 555-0144</td><td>Elected</td></tr>
            <tr><td>Parker Road CDD, Seat 2</td><td>Casey Morgan</td><td>NOP</td><td>200 Main St, candidate@example.invalid</td><td>Unopposed</td></tr>
            <tr><td>Parker Road CDD, Seat 3</td><td>Taylor Qualified</td><td>NOP</td><td>300 Main St</td><td>Qualified</td></tr>
            <tr><td>Parker Road CDD, Seat 4</td><td>Alex Withdrawn</td><td>NOP</td><td>400 Main St</td><td>Withdrawn</td></tr>
            <tr><td>Gainesville City Commission District 2</td><td>Devon Park</td><td>NOP</td><td>500 Main St</td><td>Elected</td></tr>
            <tr><td>State Representative, District 22</td><td>Riley State</td><td>DEM</td><td>600 Main St</td><td>Elected</td></tr>
          </tbody>
        </table>
      </body></html>
    `;
    const parsed = parseFlVoterFocusCandidatePage(html, {
      county: 'alachua',
      groupNumber: 54,
      voteDate: '2026-11-03',
    });
    expect(parsed.skippedTestOffice).toBe(1);
    expect(parsed.skippedNonWinnerStatus).toBe(2);
    expect(parsed.skippedNonLocal).toBe(1);
    expect(parsed.winners).toHaveLength(3);
    expect(parsed.winners.map((w) => [w.unitName, w.seat, w.holder.full, w.status])).toEqual([
      ['Parker Road Community Development District', 'Seat 1', 'Jordan Rivera', 'Elected'],
      ['Parker Road Community Development District', 'Seat 2', 'Casey Morgan', 'Unopposed'],
      ['Gainesville', 'District 2', 'Devon Park', 'Elected'],
    ]);
    for (const w of parsed.winners) {
      expect(w.quote).not.toContain('100 Main St');
      expect(w.quote).not.toContain('555-0144');
      expect(w.quote).not.toContain('example.invalid');
    }
  });

  it('scopes same-named boards by county so Mirada CDD in Lee and Pasco never collide, and lets newest vote date win', () => {
    const lee2024 = parseFlVoterFocusCandidatePage(
      `<table><tr><th>Office</th><th>Candidate</th><th>Status</th></tr>
        <tr><td>Mirada Community Development District, Seat 1</td><td>Avery Oldlee</td><td>Elected</td></tr>
      </table>`,
      { county: 'lee', groupNumber: 28, voteDate: '2024-11-05' },
    );
    const lee2026 = parseFlVoterFocusCandidatePage(
      `<table><tr><th>Office</th><th>Candidate</th><th>Status</th></tr>
        <tr><td>Mirada Community Development District, Seat 1</td><td>Robin Newlee</td><td>Unopposed</td></tr>
      </table>`,
      { county: 'lee', groupNumber: 34, voteDate: '2026-11-03' },
    );
    const pasco2026 = parseFlVoterFocusCandidatePage(
      `<table><tr><th>Office</th><th>Candidate</th><th>Status</th></tr>
        <tr><td>Mirada Community Development District, Seat 1</td><td>Quinn Pasco</td><td>Elected</td></tr>
      </table>`,
      { county: 'pasco', groupNumber: 38, voteDate: '2026-11-03' },
    );

    const merged = mergeFlVoterFocusWinners([
      ...lee2024.winners,
      ...lee2026.winners,
      ...pasco2026.winners,
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((w) => [w.county, w.unitName, w.seat, w.holder.full, w.voteDate])).toEqual([
      ['Lee', 'Mirada Community Development District', 'Seat 1', 'Robin Newlee', '2026-11-03'],
      ['Pasco', 'Mirada Community Development District', 'Seat 1', 'Quinn Pasco', '2026-11-03'],
    ]);

    const unopposedRecords = flVoterFocusWinnersToUnopposedRecords(merged);
    expect(unopposedRecords).toHaveLength(2);
    expect(unopposedRecords[0]?.county).toBe('Lee');
    expect(unopposedRecords[0]?.electionDate).toBe('2026-11-03');
    expect(unopposedRecords[1]?.county).toBe('Pasco');
  });

  it('respects 2027-01-05 start date for 2026 Soil & Water and Mosquito Control winners while seating started CDD winners', () => {
    expect(
      flVoterFocusTermStart(
        '2026-11-03',
        'special_district',
        'Alachua Soil and Water Conservation District',
      ),
    ).toBe('2027-01-05');
    expect(
      flVoterFocusTermStart('2026-11-03', 'special_district', 'Beach Mosquito Control District'),
    ).toBe('2027-01-05');
    expect(
      flVoterFocusTermStart(
        '2026-11-03',
        'special_district',
        'Coral Bay Community Development District',
      ),
    ).toBe('2026-11-17');
    expect(flVoterFocusTermStart('2026-11-03', 'city', 'Gainesville City Commission')).toBeNull();

    const parsed = parseFlVoterFocusCandidatePage(
      `<table><tr><th>Office</th><th>Candidate</th><th>Status</th></tr>
        <tr><td>Broward Soil and Water Conservation District, Group 1</td><td>Jamie Soil</td><td>Elected</td></tr>
        <tr><td>Coral Bay Community Development District, Seat 3</td><td>Morgan Cdd</td><td>Unopposed</td></tr>
      </table>`,
      { county: 'broward', groupNumber: 150, voteDate: '2026-11-03' },
    );
    const dec29 = flVoterFocusWinnersToDirectoryRows(parsed.winners, '2026-12-29');
    expect(dec29.pendingTermStartCount).toBe(1);
    expect(dec29.rows).toHaveLength(1);
    const firstRow = dec29.rows[0];
    expect(firstRow?.holder?.full).toBe('Morgan Cdd');
    expect(firstRow !== undefined && !rowCarriesContact(firstRow)).toBe(true);

    const jan05 = flVoterFocusWinnersToDirectoryRows(parsed.winners, '2027-01-05');
    expect(jan05.pendingTermStartCount).toBe(0);
    expect(jan05.rows).toHaveLength(2);
  });

  it('fills blank boards from Voter Focus while guaranteeing a newer board own-page always wins in Stage 9b', () => {
    const officeKey = 'fl-coral-bay-cdd-board';
    const vfHolding = makeHolding(officeKey, 'Jordan Voterfocus', { seatLabel: 'Seat 1' });
    const ownPageHolding = makeHolding(officeKey, 'Casey Ownpage', {
      kind: 'body_page',
      seatLabel: 'Seat 1',
      proof: {
        source_url: 'https://coralbaycdd.org/board-of-supervisors',
        quote: 'Seat 1: Casey Ownpage',
        confidence: 'high',
        checked_at: '2026-12-29T10:00:00.000Z',
      },
    });

    // Blank board -> Voter Focus fills the seat.
    const blankMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[officeKey, 1]]),
      derived: [],
      holdings: [vfHolding],
    });
    expect(blankMerged.officeholders).toHaveLength(1);
    expect(blankMerged.people[0]?.name).toBe('Jordan Voterfocus');

    // Board with its own page -> board own-page wins and Voter Focus does not overwrite it.
    const ownPageMerged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[officeKey, 1]]),
      derived: [],
      holdings: [ownPageHolding, vfHolding],
    });
    expect(ownPageMerged.officeholders).toHaveLength(1);
    expect(ownPageMerged.people.map((p) => p.name)).toEqual(['Casey Ownpage']);
  });
});
