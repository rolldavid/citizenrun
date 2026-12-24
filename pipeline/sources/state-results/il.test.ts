import { describe, expect, it } from 'vitest';
import {
  IL_DOWNLOAD_TOTALS_URL,
  SOURCE,
  buildIlYearPostBody,
  ilElectionDate,
  ilPrimaryDay,
  isOfficialIlVoteTotalsExport,
  parseIlDownloadLinks,
  parseIlText,
  parseIlYears,
} from './il.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

// Representative rows mirroring Illinois SBE 2024 county-level TSV (`GE2024Cty.txt`),
// including multi-county aggregation, single-county race, multi-seat VoteFor, judicial
// retention (`RC`), and advisory referendum (`2A`).
const IL_GE_2024_COUNTY_TSV = [
  '"Election"\t"OfficeName"\t"VoteFor"\t"BallotGroup"\t"OfficeSequence"\t"CandidateID"\t"CanFirstName"\t"CanLastName"\t"CanAffilCommit"\t"County"\t"Votes"\t"PartyName"\t"PartyAbbrev"',
  '"GE 2024"\t"111TH REPRESENTATIVE"\t1\t"J"\t2111\t33595\t"Nick"\t"Raftopoulos"\t\t"MADISON"\t18716\t"DEMOCRATIC"\t"DEM"',
  '"GE 2024"\t"111TH REPRESENTATIVE"\t1\t"J"\t2111\t33594\t"Amy"\t"Elik"\t\t"MADISON"\t29927\t"REPUBLICAN"\t"REP"',
  '"GE 2024"\t"112TH REPRESENTATIVE"\t1\t"J"\t2112\t33569\t"Jay"\t"Keeven"\t\t"MADISON"\t15788\t"REPUBLICAN"\t"REP"',
  '"GE 2024"\t"112TH REPRESENTATIVE"\t1\t"J"\t2112\t33569\t"Jay"\t"Keeven"\t\t"ST. CLAIR"\t7767\t"REPUBLICAN"\t"REP"',
  '"GE 2024"\t"112TH REPRESENTATIVE"\t1\t"J"\t2112\t33596\t"Katie"\t"Stuart"\t\t"MADISON"\t18635\t"DEMOCRATIC"\t"DEM"',
  '"GE 2024"\t"112TH REPRESENTATIVE"\t1\t"J"\t2112\t33596\t"Katie"\t"Stuart"\t\t"ST. CLAIR"\t9738\t"DEMOCRATIC"\t"DEM"',
  '"GE 2024"\t"PRAIRIE DUPONT LEVEE AND SANITARY DISTRICT"\t5\t"KX"\t9001\t34001\t"Michael E"\t"Sullivan"\t\t"ST. CLAIR"\t1200\t"DEMOCRATIC"\t"DEM"',
  '"GE 2024"\t"COOK CIRCUIT - RETAIN FLANAGAN"\t1\t"RC"\t5001\t35001\t"Kathy M."\t"Flanagan - YES"\t\t"COOK"\t890000\t""\t""',
  '"GE 2024"\t"COOK CIRCUIT - RETAIN FLANAGAN"\t1\t"RC"\t5001\t35002\t"Kathy M."\t"Flanagan - NO"\t\t"COOK"\t210000\t""\t""',
  '"GE 2024"\t"Advisory income tax referendum"\t1\t"2A"\t9901\t39001\t""\t"YES"\t\t"COOK"\t500000\t""\t""',
  '"GE 2024"\t"Advisory income tax referendum"\t1\t"2A"\t9901\t39002\t""\t"NO"\t\t"COOK"\t400000\t""\t""',
].join('\r\n');

// Representative rows mirroring Illinois SBE 2024 primary totals TSV (`GP2024Tot.txt`) with BOM
// and escaped nickname quotes.
const IL_GP_2024_TOTALS_TSV =
  '\uFEFF' +
  [
    '"Election"\t"OfficeName"\t"VoteFor"\t"BallotGroup"\t"OfficeSequence"\t"CandidateID"\t"CanFirstName"\t"CanLastName"\t"CanAffilCommit"\t"Votes"\t"PartyName"\t"PartyAbbrev"',
    '"GP 2024"\t"7TH CONGRESS"\t1\t"F"\t7\t32650\t"Danny K."\t"Davis"\t\t42248\t"DEMOCRATIC"\t"DEM"',
    '"GP 2024"\t"7TH CONGRESS"\t1\t"F"\t7\t32699\t"Chad"\t"Koppie"\t\t6512\t"REPUBLICAN"\t"REP"',
    '"GP 2024"\t"19TH REPRESENTATIVE"\t1\t"J"\t2019\t34223\t"John ""JZ"""\t"Zimmers"\t\t13924\t"REPUBLICAN"\t"REP"',
  ].join('\n');

// Representative unquoted 2022 TSV (`2022GETotals.txt`) with retention rows + candidate race.
const IL_GE_2022_UNQUOTED_TSV = [
  'Election\tOfficeName\tVoteFor\tBallotGroup\tOfficeSequence\tCandidateID\tCanFirstName\tCanLastName\tCanAffilCommit\tVotes\tPartyName\tPartyAbbrev',
  'GE 2022\t1ST SUPREME - RETAIN THEIS\t1\tRA\t101\t29751\tMARY JANE\tTHEIS - NO\t\t254423\t\t',
  'GE 2022\t1ST SUPREME - RETAIN THEIS\t1\tRA\t101\t29752\tMARY JANE\tTHEIS - YES\t\t918128\t\t',
  'GE 2022\t1ST CONGRESS\t1\tF\t1\t29901\tJONATHAN L.\tJACKSON\t\t159142\tDEMOCRATIC\tDEM',
  'GE 2022\t1ST CONGRESS\t1\tF\t1\t29902\tERIC\tCARLSON\t\t78258\tREPUBLICAN\tREP',
].join('\n');

const IL_DOWNLOAD_2024_HTML = `<!DOCTYPE html><html><body>
<form method="post" action="./DownloadVoteTotals.aspx" id="form1">
  <input type="hidden" name="__VIEWSTATE" value="abc123==" />
  <input type="hidden" name="__VIEWSTATEGENERATOR" value="6F916C3C" />
  <input type="hidden" name="__EVENTVALIDATION" value="xyz789==" />
  <select name="ctl00$ContentPlaceHolder1$ddlCurrent" id="ContentPlaceHolder1_ddlCurrent">
    <option value="">Choose a Year</option>
    <option value="2016">2016</option>
    <option value="2018">2018</option>
    <option value="2022">2022</option>
    <option selected="selected" value="2024">2024</option>
    <option value="2026">2026</option>
  </select>
  <div id="ContentPlaceHolder1_CanTotCty">
    <a href="https://elections.il.gov/NewDocDisplay.aspx?ge2024pdf">2024GEOfficialVote.pdf</a>
    <a href="https://elections.il.gov/NewDocDisplay.aspx?ge2024ctytxt">GE2024Cty.txt</a>
    <a href="https://elections.il.gov/NewDocDisplay.aspx?gp2024ctytxt">GP2024Cty.txt</a>
  </div>
  <div id="ContentPlaceHolder1_CanTot">
    <a href="https://elections.il.gov/NewDocDisplay.aspx?ge2024tottxt">GE2024Tot.txt</a>
    <a href="https://elections.il.gov/NewDocDisplay.aspx?gp2024tottxt">GP2024Tot.txt</a>
    <a href="https://evil.example/NewDocDisplay.aspx?spoof">GE2024Cty.txt</a>
  </div>
</form>
</body></html>`;

describe('Illinois SBE vote totals dates and HTML discovery', () => {
  it('computes statutory primary, general, and consolidated election dates', () => {
    expect(ilPrimaryDay(2018)).toBe('2018-03-20');
    expect(ilPrimaryDay(2020)).toBe('2020-03-17');
    expect(ilPrimaryDay(2022)).toBe('2022-06-28');
    expect(ilPrimaryDay(2024)).toBe('2024-03-19');
    expect(ilPrimaryDay(2026)).toBe('2026-03-17');
    expect(ilElectionDate('GE', 2024)).toBe('2024-11-05');
    expect(ilElectionDate('CE', 2025)).toBe('2025-04-01');
  });

  it('extracts offered years >= 2018, builds WebForms post body, and prefers county TXT links on elections.il.gov', () => {
    expect(parseIlYears(IL_DOWNLOAD_2024_HTML)).toEqual([2018, 2022, 2024, 2026]);

    const body = new TextDecoder().decode(buildIlYearPostBody(IL_DOWNLOAD_2024_HTML, 2024));
    const params = new URLSearchParams(body);
    expect(params.get('__VIEWSTATE')).toBe('abc123==');
    expect(params.get('__EVENTTARGET')).toBe('ctl00$ContentPlaceHolder1$ddlCurrent');
    expect(params.get('ctl00$ContentPlaceHolder1$ddlCurrent')).toBe('2024');

    const links = parseIlDownloadLinks(IL_DOWNLOAD_2024_HTML, IL_DOWNLOAD_TOTALS_URL);
    expect(links.get('2024-11-05')).toEqual({
      date: '2024-11-05',
      kind: 'GE',
      level: 'county',
      fileName: 'GE2024Cty.txt',
      url: 'https://elections.il.gov/NewDocDisplay.aspx?ge2024ctytxt',
    });
    expect(links.get('2024-03-19')).toEqual({
      date: '2024-03-19',
      kind: 'GP',
      level: 'county',
      fileName: 'GP2024Cty.txt',
      url: 'https://elections.il.gov/NewDocDisplay.aspx?gp2024ctytxt',
    });
  });
});

describe('Illinois SBE vote totals TSV parser', () => {
  it('sums multi-county general rows, preserves single-county jurisdiction and VoteFor, and drops retention/referenda', () => {
    const tallies = parseIlText(IL_GE_2024_COUNTY_TSV);
    expect(tallies.map((t) => t.contestName)).toEqual([
      '111TH REPRESENTATIVE',
      '112TH REPRESENTATIVE',
      'PRAIRIE DUPONT LEVEE AND SANITARY DISTRICT',
    ]);

    const rep111 = tallies.find((t) => t.contestName === '111TH REPRESENTATIVE');
    expect(rep111).toEqual({
      contestName: '111TH REPRESENTATIVE',
      jurisdictionText: 'MADISON',
      districtText: null,
      partyText: null,
      electionLabel: 'GE 2024',
      magnitude: 1,
      candidates: [
        { name: 'Amy Elik', partyText: 'REPUBLICAN', votes: 29927, writeIn: false },
        { name: 'Nick Raftopoulos', partyText: 'DEMOCRATIC', votes: 18716, writeIn: false },
      ],
      writeInTotal: 0,
    });

    const rep112 = tallies.find((t) => t.contestName === '112TH REPRESENTATIVE');
    expect(rep112?.jurisdictionText).toBeNull();
    expect(rep112?.candidates).toEqual([
      { name: 'Jay Keeven', partyText: 'REPUBLICAN', votes: 23555, writeIn: false },
      { name: 'Katie Stuart', partyText: 'DEMOCRATIC', votes: 28373, writeIn: false },
    ]);

    const levee = tallies.find((t) => t.contestName.startsWith('PRAIRIE DUPONT'));
    expect(levee?.magnitude).toBe(5);
  });

  it('splits primary contests by party, strips BOM, and unescapes quoted nicknames', () => {
    const tallies = parseIlText(IL_GP_2024_TOTALS_TSV);
    expect(tallies).toHaveLength(3);
    const cd7Dem = tallies.find(
      (t) => t.contestName === '7TH CONGRESS' && t.partyText === 'DEMOCRATIC',
    );
    const cd7Rep = tallies.find(
      (t) => t.contestName === '7TH CONGRESS' && t.partyText === 'REPUBLICAN',
    );
    expect(cd7Dem?.candidates[0]).toEqual({
      name: 'Danny K. Davis',
      partyText: 'DEMOCRATIC',
      votes: 42248,
      writeIn: false,
    });
    expect(cd7Rep?.candidates[0]).toEqual({
      name: 'Chad Koppie',
      partyText: 'REPUBLICAN',
      votes: 6512,
      writeIn: false,
    });

    const rep19 = tallies.find((t) => t.contestName === '19TH REPRESENTATIVE');
    expect(rep19?.candidates[0]?.name).toBe('John "JZ" Zimmers');
  });

  it('parses unquoted 2022 TSV exports and rejects malformed headers', () => {
    const tallies = parseIlText(IL_GE_2022_UNQUOTED_TSV);
    expect(tallies).toHaveLength(1);
    expect(tallies[0]?.contestName).toBe('1ST CONGRESS');
    expect(tallies[0]?.candidates).toEqual([
      { name: 'ERIC CARLSON', partyText: 'REPUBLICAN', votes: 78258, writeIn: false },
      { name: 'JONATHAN L. JACKSON', partyText: 'DEMOCRATIC', votes: 159142, writeIn: false },
    ]);

    expect(() => parseIlText('Wrong\tHeader\n1\t2')).toThrow(ResultsFormatError);
    expect(() => parseIlText('')).toThrow(ResultsFormatError);
  });

  it('validates certifiedStored only for valid exports originating from elections.il.gov', async () => {
    const raw = Buffer.from(IL_GE_2024_COUNTY_TSV, 'utf8');
    const officialStored: StoredExport = {
      date: '2024-11-05',
      objectKey: 'datasets/il-sbe-results-20241105/2026-12-23/GE2024Cty.txt',
      url: 'https://elections.il.gov/NewDocDisplay.aspx?ge2024ctytxt',
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-23T00:00:00Z',
    };
    expect(isOfficialIlVoteTotalsExport(officialStored, raw)).toBe(true);
    expect(await SOURCE.certifiedStored?.(officialStored, raw)).toBe(true);
    expect(
      isOfficialIlVoteTotalsExport(
        { ...officialStored, url: 'https://other.example/file.txt' },
        raw,
      ),
    ).toBe(false);
  });
});
