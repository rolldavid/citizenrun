import { describe, expect, it } from 'vitest';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import {
  HI_BALLOT_LEGAL_NAMES_URL,
  hiAliasTokensDiffer,
  hiNameTokenMultiset,
  parseHiBallotLegalNamesHtml,
  resolveHiBallotContestTrack,
} from './ballot-legal-names.ts';

function sampleTableHtml(opts?: {
  readonly headingYear?: number;
  readonly extraColumn?: boolean;
  readonly footerScript?: boolean;
}): string {
  const year = opts?.headingYear ?? 2026;
  const extraTh = opts?.extraColumn ? '<th>Email</th>' : '';
  const extraTd = opts?.extraColumn ? '<td>redacted</td>' : '';
  const script = opts?.footerScript
    ? '<script>/* cf_chl challenge marker never executed */</script>'
    : '';
  return `<!doctype html><html><head><title>${String(year)} Ballot and Legal Names</title></head><body>
    <h1>${String(year)} Candidates Ballot and Legal Names</h1>
    <p>Updated September 4, ${String(year)} — Source: Hawaii Office of Elections</p>
    <table>
      <thead>
        <tr><th>Contests</th><th>Party</th><th>Ballot Name</th><th>Legal Name</th>${extraTh}</tr>
      </thead>
      <tbody>
        <tr>
          <td>State Senator, Dist 18 (Unexpired Term)</td>
          <td>DEMOCRATIC</td>
          <td>RIVERA, Alice</td>
          <td>RIVERA, Alice Marie</td>
          ${extraTd}
        </tr>
        <tr>
          <td>State Senator, Dist 19 - Vacancy</td>
          <td>NONPARTISAN</td>
          <td>CARTER, Devon</td>
          <td>CARTER, Devon</td>
          ${extraTd}
        </tr>
        <tr>
          <td>Councilmember, City &amp; County of Honolulu, District IV</td>
          <td>NONPARTISAN SPECIAL</td>
          <td>PATEL, Jordan</td>
          <td>PATEL, Jordan K.</td>
          ${extraTd}
        </tr>
        <tr>
          <td>Councilmember, County of Maui (Wailuku-Waihee-Waikapu)</td>
          <td>NONPARTISAN SPECIAL</td>
          <td>ELLIS, Morgan</td>
          <td>Morgan Ellis</td>
          ${extraTd}
        </tr>
        <tr>
          <td>Office of Hawaiian Affairs, At-Large</td>
          <td>NONPARTISAN SPECIAL</td>
          <td>BROOKS, Taylor</td>
          <td>BROOKS, Taylor Lee</td>
          ${extraTd}
        </tr>
      </tbody>
    </table>
    ${script}
  </body></html>`;
}

describe('hi-csc-finance ballot-legal-names (CR-12)', () => {
  it('parses the exact 4-column table, preserves ballot vs legal aliases without exposing legal name by default, and never uses editionDate as filedOn', () => {
    const parsed = parseHiBallotLegalNamesHtml(sampleTableHtml({ footerScript: true }), {
      expectedYear: 2026,
    });

    expect(parsed.sourceUrl).toBe(HI_BALLOT_LEGAL_NAMES_URL);
    expect(parsed.cycle).toBe(2026);
    expect(parsed.editionDate).toBe('2026-09-04');
    expect(parsed.footerChallengeMarkerIgnored).toBe(true);
    expect(parsed.rows).toHaveLength(5);

    for (const row of parsed.rows) {
      expect(row.publicDisplayName).toBe(row.ballotName);
      expect(row.legalNamePublicByDefault).toBe(false);
      expect(row.filedOn).toBeNull();
      expect(row.inferredPersonalAffiliation).toBeNull();
    }

    // Check token multiset comparison: "RIVERA, Alice" vs "RIVERA, Alice Marie" differs;
    // "ELLIS, Morgan" vs "Morgan Ellis" has identical sorted token multiset.
    expect(parsed.rows[0]?.aliasTokensDiffer).toBe(true);
    expect(parsed.rows[1]?.aliasTokensDiffer).toBe(false);
    expect(parsed.rows[3]?.aliasTokensDiffer).toBe(false);
    expect(hiNameTokenMultiset('RIVERA, Alice-Marie')).toEqual(['ALICE', 'MARIE', 'RIVERA']);
    expect(hiAliasTokensDiffer('ELLIS, Morgan', 'Morgan Ellis')).toBe(false);
  });

  it('crosswalks Senate 18/19 unexpired tracks, Honolulu Roman numerals I..IX, Maui residence seats, OHA 2026 3-seat cohort, and party guards', () => {
    const parsed = parseHiBallotLegalNamesHtml(sampleTableHtml(), { expectedYear: 2026 });

    const sen18 = parsed.rows[0];
    expect(sen18?.contestTrack.officeKind).toBe('state-senate');
    expect(sen18?.contestTrack.district).toBe('18');
    expect(sen18?.contestTrack.termTrack).toBe('unexpired');
    expect(sen18?.contestTrack.isVacancyTrack).toBe(true);
    expect(sen18?.rawBallotParty).toBe('DEMOCRATIC');
    expect(sen18?.ballotPartyKind).toBe('explicit_partisan');

    // Regular Senate 18 has a distinct contestKey from Unexpired Senate 18.
    const sen18Regular = resolveHiBallotContestTrack({
      contest: 'State Senator, Dist 18',
      cycle: 2026,
    });
    expect(sen18Regular.termTrack).toBe('regular');
    expect(sen18Regular.contestKey).not.toBe(sen18?.contestTrack.contestKey);

    // NONPARTISAN on a modeled partisan office (Senate 19 vacancy) preserved without affiliation.
    const sen19 = parsed.rows[1];
    expect(sen19?.contestTrack.district).toBe('19');
    expect(sen19?.contestTrack.termTrack).toBe('unexpired');
    expect(sen19?.rawBallotParty).toBe('NONPARTISAN');
    expect(sen19?.ballotPartyKind).toBe('nonpartisan_on_partisan_office');
    expect(sen19?.inferredPersonalAffiliation).toBeNull();

    // Honolulu Roman numeral IV -> district '4'; IX -> '9'.
    const honolulu4 = parsed.rows[2];
    expect(honolulu4?.contestTrack.officeKind).toBe('honolulu-city-council');
    expect(honolulu4?.contestTrack.district).toBe('4');
    expect(honolulu4?.rawBallotParty).toBe('NONPARTISAN SPECIAL');
    expect(honolulu4?.ballotPartyKind).toBe('nonpartisan_special');
    expect(
      resolveHiBallotContestTrack({
        contest: 'Honolulu City Council District IX',
        cycle: 2026,
      }).district,
    ).toBe('9');

    // Maui residence seat mapped countywide (never separate geographical electorate).
    const maui = parsed.rows[3];
    expect(maui?.contestTrack.officeKind).toBe('maui-county-council');
    expect(maui?.contestTrack.residenceSeat).toBe('Wailuku-Waihee-Waikapu');
    expect(maui?.contestTrack.electorateScope).toBe('countywide_residency_seat');

    // OHA at-large 2026 maps to 3-seat oha-trustee-at-large and excludes 1-seat 2024 cohort.
    const oha = parsed.rows[4];
    expect(oha?.contestTrack.templateKey).toBe('oha-trustee-at-large');
    expect(oha?.contestTrack.cohortSeats).toBe(3);
    expect(oha?.contestTrack.excludedCohortKeys).toContain('oha-trustee-at-large-2024');
  });

  it('rejects stale year heading, non-allowlisted columns, incomplete rows, and challenge interstitials', () => {
    expect(() =>
      parseHiBallotLegalNamesHtml(sampleTableHtml({ headingYear: 2024 }), { expectedYear: 2026 }),
    ).toThrow(FilingFormatError);

    expect(() =>
      parseHiBallotLegalNamesHtml(sampleTableHtml({ extraColumn: true }), { expectedYear: 2026 }),
    ).toThrow(FilingFormatError);

    const incompleteHtml = `<html><head><title>2026 Ballot and Legal Names</title></head><body>
      <h1>2026 Ballot and Legal Names</h1>
      <table><tr><th>Contests</th><th>Party</th><th>Ballot Name</th><th>Legal Name</th></tr>
      <tr><td>Governor</td><td>DEMOCRATIC</td><td>RIVERA, Alice</td></tr></table>
    </body></html>`;
    expect(() => parseHiBallotLegalNamesHtml(incompleteHtml, { expectedYear: 2026 })).toThrow(
      FilingFormatError,
    );

    const challengeHtml = `<html><head><title>Just a moment...</title></head><body>
      <h1>Checking your browser before accessing ags.hawaii.gov</h1>
      <p>Please verify you are human.</p>
    </body></html>`;
    expect(() => parseHiBallotLegalNamesHtml(challengeHtml, { expectedYear: 2026 })).toThrow(
      FilingFetchError,
    );
  });
});
