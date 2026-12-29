import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH20_SOURCES,
  SOURCE_IDS,
  countyPrimaryBatch20Period,
  parseCumberlandPaStateCommitteeLines,
  parseDauphinPaCommitteeHtml,
  parseFranklinOhCentralCommitteeLines,
  parseJacksonOrPcpLines,
  parseJeffersonKsCommitteeLines,
  parseLaramieWyCommitteeLines,
  parseSalineKsCommitteeLines,
  parseYamhillOrPcpLines,
} from './county-primary-party-batch20.ts';

describe('county-primary-party-batch20', () => {
  it('registers all eleven distinct sources with unique primary URLs', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
  });

  it('enforces valid state term periods', () => {
    expect(countyPrimaryBatch20Period('PA', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch20Period('OH', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch20Period('OR', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch20Period('WY', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch20Period('KS', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch20Period('KS', '2026-08-01')).toBe(false);
  });

  it('parses Dauphin County PA official primary committee HTML', () => {
    const html = `
      <html><body>
        <table>
          <tr><td><a href="/Races?key=41&amp;race=test">(D) DEMOCRATIC COMMITTEEMAN - HARRISBURG 1-2 (DEM)</a></td></tr>
          <tr class="bg-white"><td>DEM .&nbsp; AVERY SANDERS 156 96.89 96.89 %</td></tr>
          <tr class="bg-white"><td>Write-in 5 3.11 3.11 %</td></tr>
        </table>
        <table>
          <tr><td><a href="/Races?key=41&amp;race=test2">(R) REPUBLICAN COMMITTEEWOMAN - LOWER PAXTON 4 (REP)</a></td></tr>
          <tr class="bg-white"><td>REP .&nbsp; MORGAN ELLIS 210 100 100 %</td></tr>
        </table>
      </body></html>
    `;
    const res = parseDauphinPaCommitteeHtml(
      html,
      'https://elections.dauphincounty.gov/Precinct?key=41',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Avery Sanders');
      expect(res.rows[1]?.holder?.full).toBe('Morgan Ellis');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Franklin County OH Republican Central Committee PDF lines including named write-ins while dropping unnamed/invalid write-ins', () => {
    const lines = [
      'OFFICIAL RESULTS Summary Results - Franklin County Only - Group',
      '2026 Primary Election May 5, 2026',
      'Rep For Member of County Central Committee Bexley Ward 1',
      'Vote For 1',
      'TOTAL VOTE % Mail In Office Election Provisional',
      'Jordan A. Mercer 90 100.00% 1 7 81 1',
      'Overvotes 0 0 0 0 0',
      'Rep For Member of County Central Committee (write-ins) Columbus Ward 11',
      'Vote For 1',
      'TOTAL VOTE % Mail In Office Election Provisional',
      'Write-In Totals 12 100.00% 1 2 9 0',
      'Write-In: -Invalid- 9 75.00% 1 2 6 0',
      'Write-In: Casey R. Lane 3 25.00% 0 0 3 0',
      'Not Assigned 0 0.00% 0 0 0 0',
      'Rep For Member of County Central Committee (write-ins) Upper Arlington Ward 6',
      'Vote For 1',
      'Write-In Totals 65 100.00% 11 0 54 0',
      'Write-In: Taylor Brooks 50 76.92% 11 0 39 0',
      'Write-In: -Invalid- 11 16.92% 0 0 11 0',
      'Write-In: Avery Hollis 4 6.15% 0 0 4 0',
      'Not Assigned 0 0.00% 0 0 0 0',
      'Rep For Member of County Central Committee (write-ins) Columbus Ward 12',
      'Vote For 1',
      'Write-In Totals 5 100.00% 0 0 5 0',
      'Write-In: -Invalid- 5 100.00% 0 0 5 0',
      'Write-In: Quinn Rivera 0 0.00% 0 0 0 0',
      'Not Assigned 0 0.00% 0 0 0 0',
      'Rep For Member of County Central Committee (write-ins) Columbus Ward 20',
      'Vote For 1',
      'Write-In Totals 8 100.00% 0 0 8 0',
      'Write-In: Morgan Ellis 2 25.00% 0 0 2 0',
      'Not Assigned 6 75.00% 0 0 6 0',
      'Rep For Member of County Central Committee Columbus Ward 25',
      'Vote For 1',
      'Write-In 4 50.00% 0 0 4 0',
      'Scattered 3 37.50% 0 0 3 0',
      'No Candidate 0 0.00% 0 0 0 0',
      'Summary Franklin County Only WITH GROUPS Report - 05/21/2026 01:46PM Page 17 of 46',
    ];
    const res = parseFranklinOhCentralCommitteeLines(
      lines,
      'https://vote.franklincountyohio.gov/getmedia/x',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Bexley Ward 1', 'Jordan A. Mercer'],
        ['Columbus Ward 11', 'Casey R. Lane'],
        ['Upper Arlington Ward 6', 'Taylor Brooks'],
      ]);
      expect(res.rows[0]?.asOf).toBe('2026-05-21');
      // 0-vote write-in, unassigned-outvoted write-in, and generic Write-In/Scattered/No Candidate are all dropped.
      expect(res.counts.unread).toBe(1);
      expect(res.unreadLines).toEqual(['3 contests had no deterministic ballot winner']);
    }
  });

  it('parses Jackson County OR PCP lists and strips all contact fields at parse time', () => {
    const lines = [
      '2026-2028 Democratic Precinct Committeeperson List (Term of Office: June 23, 2026 – June 20, 2028)',
      'It was last updated on 12/18/2026.',
      '1. Precinct 1 – Elected, Casey Lin, 123 Maple St, Ashland, OR 97520, (541) 555-0101, casey@example.org',
      '2. Precinct 4 – Appointed, Devon Park, Jr., 456 Pine Rd, Medford, OR 97501, (541) 555-0199, devon@example.org',
    ];
    const res = parseJacksonOrPcpLines(
      lines,
      'democratic',
      'https://www.jacksoncountyor.gov/pcp-dem.pdf',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Casey Lin');
      expect(res.rows[0]?.selection).toBe('elected');
      expect(res.rows[1]?.holder?.full).toBe('Devon Park, Jr.');
      expect(res.rows[1]?.selection).toBe('appointed');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Yamhill County OR official PCP results enforcing ORS 248.015 minimum 3 votes', () => {
    const lines = [
      'Cumulative Results - PCP May 19, 2026 Primary Election',
      'Yamhill County, Oregon Primary Election 5/19/2026 Official Results Run Date 06/11/2026',
      'Precinct 005 Committee Person - Democrat - Democratic Party - 2 Year Term -',
      'Vote for Six',
      'Quinn Rivers 137 54.80% 137 54.80%',
      'Sage Bennett 2 0.80% 2 0.80%',
      'Cast Votes: 139 100.00% 139 100.00%',
      'Misc. Write-in: 4',
    ];
    const res = parseYamhillOrPcpLines(
      lines,
      'https://hhs.co.yamhill.or.us/DocumentCenter/View/20414',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.holder?.full).toBe('Quinn Rivers');
      expect(res.rows[0]?.seat).toBe('Precinct 005');
    }
  });

  it('parses Laramie County WY official precinct committee PDFs', () => {
    const lines = [
      'Laramie County, Wyoming Official Results Summary Results Report August 18, 2026',
      'REP COMMITTEEMEN 1-01',
      'Vote For 3',
      'RILEY HARMON 308 191 87 30',
      'Write-In Totals 80 56 16 8',
      'Total Votes Cast 388 247 103 38',
    ];
    const res = parseLaramieWyCommitteeLines(
      lines,
      'republican',
      'https://www.laramiecountywy.gov/rep.pdf',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0]?.holder?.full).toBe('Riley Harmon');
      expect(res.rows[0]?.seat).toBe('Precinct 1-01');
    }
  });

  it('parses Saline County KS and Jefferson County KS official primary PDFs', () => {
    const salineLines = [
      'Summary Results Report 2026 Primary Election August 4, 2026 OFFICIAL ELECTION RESULTS Saline County',
      'REP For Precinct Committeeman Precinct 12',
      'Vote For 1',
      'Taylor Brooks 84 40 30 14 0',
      'Write-In Totals 2 1 1 0 0',
      'Total Votes Cast 86 41 31 14 0',
    ];
    const sRes = parseSalineKsCommitteeLines(
      salineLines,
      'https://www.salinecountyks.gov/2026.pdf',
      '2026-12-23',
    );
    expect(sRes.kind).toBe('ok');
    if (sRes.kind === 'ok') {
      expect(sRes.rows[0]?.holder?.full).toBe('Taylor Brooks');
      expect(sRes.rows[0]?.seat).toBe('Precinct 12');
    }

    const jeffLines = [
      'Official Canvassed Results Election Summary Results Report 2026 Primary Election Jefferson County, Kansas August 4, 2026',
      'DEM For Delaware Pct. Committeewoman',
      'Vote For 1',
      'Jamie Holloway 74',
      'Write-In Totals 0',
      'Total Votes Cast 74',
    ];
    const jRes = parseJeffersonKsCommitteeLines(
      jeffLines,
      'https://www.jfcountyks.com/2026.pdf',
      '2026-12-23',
    );
    expect(jRes.kind).toBe('ok');
    if (jRes.kind === 'ok') {
      expect(jRes.rows[0]?.holder?.full).toBe('Jamie Holloway');
      expect(jRes.rows[0]?.officeTitle).toBe('Precinct Committeewoman');
    }
  });

  it('parses Cumberland County PA state committee winners', () => {
    const lines = [
      'Summary Results Report 2026 GENERAL PRIMARY May 19, 2026 Cumberland County Amended',
      'REP MEMBER OF THE REPUBLICAN STATE COMMITTEE',
      'Vote For 2',
      'CAMERON STONE 13,156 10,007 3,141 8',
      'ALEXIS VALDEZ 12,058 9,692 2,352 14',
      'DREW HAYES 9,252 7,271 1,974 7',
      'Write-In Totals 628 392 235 1',
      'Not Assigned 0 0 0 0',
      'Result Book Summary - Republican - 06/09/2026 10:21AM',
    ];
    const res = parseCumberlandPaStateCommitteeLines(
      lines,
      'https://www.cumberlandcountypa.gov/DocumentCenter/View/55352',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.map((r) => r.holder?.full)).toEqual(['Alexis Valdez', 'Cameron Stone']);
      expect(res.rows[0]?.asOf).toBe('2026-06-09');
    }
  });
});
