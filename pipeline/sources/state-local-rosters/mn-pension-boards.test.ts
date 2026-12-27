import { describe, expect, it } from 'vitest';
import {
  MN_PENSION_OFFICE_TITLES,
  parseMnMsrsBoardHtml,
  parseMnPensionElectionPage,
  parseMnPeraBoardHtml,
  parseMnTraBoardHtml,
  parsePensionTermEnd,
} from './mn-pension-boards.ts';

const PERA_HTML = `
<section class="board-member"><h3>Alice Anderson</h3><p>Elected by active members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Brian Baker</h3><p>Elected by retired members. Term ends January 31, 2027.</p></section>
<section class="board-member"><h3>Carla Chen</h3><p>Elected by police and fire members. Term ends January 2027.</p></section>
<section class="board-member"><h3>David Diaz</h3><p>Elected by general plan members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Elena Evans</h3><p>Elected by correctional plan members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Frank Foster</h3><p>Appointed by the Governor. Term ends January 2029.</p></section>
<section class="board-member"><h3>Julie Blaha</h3><p>State Auditor, ex-officio member.</p></section>
`;

const MSRS_HTML = `
<table>
  <tr><td>Grace Green</td><td>Elected by General State Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Henry Hill</td><td>Elected by General State Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Irene Ibarra</td><td>Elected by General State Employees Plan</td><td>Term ends May 2030</td></tr>
  <tr><td>Jack Jones</td><td>Elected by General State Employees Plan</td><td>Term ends May 2030</td></tr>
  <tr><td>Karen King</td><td>Elected by State Patrol Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Leo Lopez</td><td>Elected by Correctional Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Maria Moore</td><td>Elected by Retired State Employees</td><td>Term ends May 2030</td></tr>
  <tr><td>Noah Nelson</td><td>Appointed by the Governor</td><td>Term ends January 2029</td></tr>
</table>
`;

const TRA_HTML = `
<article class="trustee"><h4>Olivia Olson</h4><p>Elected Active Member Trustee. Term ends June 30, 2027.</p></article>
<article class="trustee"><h4>Paul Park</h4><p>Elected Active Member Trustee. Term ends June 30, 2027.</p></article>
<article class="trustee"><h4>Quinn Quinn</h4><p>Elected Active Member Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Rosa Rivera</h4><p>Elected Active Member Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Sam Sato</h4><p>Elected Retiree Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Tina Taylor</h4><p>Commissioner of Education, ex-officio.</p></article>
`;

describe('Minnesota public pension boards reader (17 member-elected trustees)', () => {
  it('parses term-end strings accurately including month-year end-of-month', () => {
    expect(parsePensionTermEnd('Term ends January 2027')).toBe('2027-01-31');
    expect(parsePensionTermEnd('Term ends June 30, 2027')).toBe('2027-06-30');
    expect(parsePensionTermEnd('2028-05-31')).toBe('2028-05-31');
  });

  it('seats all 17 member-elected trustees across PERA (5), MSRS (7), and TRA (5) and excludes appointees/ex-officio', () => {
    const pera = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-01-15', today: '2027-01-15' });
    const msrs = parseMnMsrsBoardHtml(MSRS_HTML, { readOn: '2027-01-15' });
    const tra = parseMnTraBoardHtml(TRA_HTML, { readOn: '2027-01-15' });

    expect(pera.rows).toHaveLength(5);
    expect(msrs.rows).toHaveLength(7);
    expect(tra.rows).toHaveLength(5);
    expect(pera.rows.length + msrs.rows.length + tra.rows.length).toBe(17);

    const all = [...pera.rows, ...msrs.rows, ...tra.rows];
    const serialized = JSON.stringify(all);
    expect(serialized).not.toContain('Frank Foster');
    expect(serialized).not.toContain('Julie Blaha');
    expect(serialized).not.toContain('Noah Nelson');
    expect(serialized).not.toContain('Tina Taylor');

    // Member-only voting is explicitly recorded on every trustee row.
    expect(all.every((r) => r.electedFrom === 'Members only (not public voters)')).toBe(true);
    expect(all.every((r) => r.quote.includes('members only vote'))).toBe(true);

    // MSRS maps cleanly onto all four template offices (4 + 1 + 1 + 1).
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsGeneral),
    ).toHaveLength(4);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsPatrol),
    ).toHaveLength(1);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsCorrectional),
    ).toHaveLength(1);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsRetired),
    ).toHaveLength(1);
  });

  it('withholds expired PERA trustees as vacant starting 2027-02-01 under Minn. Stat. 353.03', () => {
    const onJan31 = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-01-31', today: '2027-01-31' });
    expect(onJan31.rows).toHaveLength(5);

    const onFeb1 = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-02-01', today: '2027-02-01' });
    expect(onFeb1.rows).toHaveLength(0);
    expect(onFeb1.unread).toHaveLength(5);
    expect(onFeb1.unread.every((msg) => msg.includes('353.03'))).toBe(true);
  });

  it('extracts active PERA and TRA member-only election windows and candidates', () => {
    const peraElection = parseMnPensionElectionPage(
      '<div><h2>2027 Board Election Candidates</h2><ul><li>Candidate: Alice Anderson</li><li>Candidate: Victor Vance</li></ul></div>',
      'PERA',
    );
    expect(peraElection).toMatchObject({
      system: 'PERA',
      seatsUp: 5,
      electorate: 'members_only',
      votingOpens: '2026-12-14',
      votingCloses: '2027-01-31',
      certificationDate: '2027-02-18',
      candidates: ['Alice Anderson', 'Victor Vance'],
    });

    const traElection = parseMnPensionElectionPage(
      '<div><h2>Spring 2027 Election</h2><ul><li>Candidate: Olivia Olson</li></ul></div>',
      'TRA',
    );
    expect(traElection).toMatchObject({
      system: 'TRA',
      seatsUp: 2,
      electorate: 'members_only',
      certificationDate: '2027-05-12',
      termStartDate: '2027-07-01',
    });
  });
});
