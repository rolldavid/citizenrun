import { describe, expect, it } from 'vitest';
import {
  KS_IKELAB_INDEX_URL,
  KS_IKELAB_PARTY_SOURCES,
  SOURCE_IDS,
  parseKsIkeLabCountyHtml,
  parseKsIkeLabIndexLinks,
} from './ks-ikelab-party.ts';
import { isPublicPartyReader } from './official-affiliation.ts';
import { rowCarriesContact } from './types.ts';

const TODAY = '2026-12-27';

describe('Kansas August 2026 precinct committee starred winners (WSU IKE Lab)', () => {
  it('registers source metadata and stays excluded from isPublicPartyReader', () => {
    expect(SOURCE_IDS).toEqual(['ks-ikelab-precinct-committee']);
    expect(KS_IKELAB_PARTY_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(isPublicPartyReader(SOURCE_IDS[0])).toBe(false);
  });

  it('extracts sorted county links from the IKE Lab index page', () => {
    const html = `<html><body>
      <a href="electionresults.html">Election Results</a>
      <a href="complete_elex_2026_pri_prec_Wyandotte.html">Wyandotte County</a>
      <a href="complete_elex_2026_pri_prec_Allen.html">Allen County</a>
      <a href="complete_elex_2026_pri_prec_Allen.html">Allen County</a>
    </body></html>`;
    expect(parseKsIkeLabIndexLinks(html, KS_IKELAB_INDEX_URL)).toEqual([
      {
        county: 'Allen',
        url: 'https://www.ike-lab.com/complete_elex_2026_pri_prec_Allen.html',
      },
      {
        county: 'Wyandotte',
        url: 'https://www.ike-lab.com/complete_elex_2026_pri_prec_Wyandotte.html',
      },
    ]);
  });

  it('seats ONLY starred winners (including starred write-ins) and rejects unstarred candidates, Other (write-in), suppressed -2, and ties', () => {
    const html = `<html><body><table><tr><td>
      <h1>2026 Primary - Precinct Committee Elections - Lincoln County</h1><br><br>
      <h4>Beaver Township - Republican Precinct Committeeman</h4><br>James Gabelmann: 15*<br><br>
      <h4>Franklin Township - Republican Precinct Committeeman</h4><br>Jeff White (write-in): 7*<br>Other (write-in): 1<br><br>
      <h4>Carlyle Township - Republican Precinct Committeeman</h4><br>Other (write-in): 12*<br><br>
      <h4>Elkhorn Township - Democratic Precinct Committeeman</h4><br>Alex Unstarred: 40<br><br>
      <h4>Cedron Township - Democratic Precinct Committeewoman</h4><br>Suppressed Person: -2*<br><br>
      <h4>Vesper Township - Republican Precinct Committeewoman</h4><br>Tied First: 10*<br>Tied Second: 10*<br><br>
      <h4>Battle Creek Township - Democratic Precinct Committeeman</h4><br><i>No candidates filed</i><br><br>
    </td></tr></table></body></html>`;

    const res = parseKsIkeLabCountyHtml(
      html,
      'https://www.ike-lab.com/complete_elex_2026_pri_prec_Lincoln.html',
      TODAY,
    );
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.county).toBe('Lincoln');
    expect(res.seatsTotal).toBe(7);
    expect(res.starredWinners).toBe(2);
    expect(res.noCandidateFiledSeats).toBe(1);
    expect(res.heldTies).toBe(1);
    expect(res.rows.map((r) => [r.seat, r.party, r.role, r.holder?.full])).toEqual([
      ['Beaver Township', 'republican', 'Precinct Committeeman', 'James Gabelmann'],
      ['Franklin Township', 'republican', 'Precinct Committeeman', 'Jeff White'],
    ]);
    for (const r of res.rows) {
      expect(rowCarriesContact(r)).toBe(false);
      expect(r.termStart).toBe('2026-08-05');
      expect(r.termEnd).toBe('2028-08-02');
    }
  });

  it('emits ZERO holders on unstarred candidate-only pages (such as Sedgwick, Saline, Wyandotte)', () => {
    const unstarredHtml = `<html><body><table><tr><td>
      <h1>2026 Primary - Precinct Committee Elections - Sedgwick County</h1><br><br>
      <h4>101 - Democratic Precinct Committeeman</h4><br><i>No candidates filed</i><br><br>
      <h4>102 - Democratic Precinct Committeeman</h4><br>Brandon Whipple<br><br>
      <h4>102 - Democratic Precinct Committeewoman</h4><br>Chelsea Whipple<br><br>
    </td></tr></table></body></html>`;

    const res = parseKsIkeLabCountyHtml(
      unstarredHtml,
      'https://www.ike-lab.com/complete_elex_2026_pri_prec_Sedgwick.html',
      TODAY,
    );
    expect(res).not.toBeNull();
    expect(res?.starredWinners).toBe(0);
    expect(res?.rows).toEqual([]);
    expect(res?.unstarredCandidateSeats).toBe(2);
    expect(res?.noCandidateFiledSeats).toBe(1);
  });
});
