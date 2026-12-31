import { describe, expect, it } from 'vitest';
import {
  isSmartResultsHost,
  isSmartResultsOfficialStatus,
  isSmartResultsSummaryUrl,
  parseSmartResults,
  parseSmartResultsCsv,
  parseSmartResultsXml,
  smartResultsSummaryUrl,
} from './smartresults.ts';
import { ResultsFormatError } from './types.ts';

const SMART_RESULTS_XML_FIXTURE = `\uFEFF<?xml version="1.0" encoding="utf-8"?>
<ElectionResult
  ElectionName="2026 General Election"
  ElectionDate="2026-11-03"
  GeneratedDate="2026-11-18T14:32:10Z"
  CountyName="Boone County"
  ResultsStatus="Official Final Results"
  IsOfficial="true">
  <Contests>
    <Contest Name="County Commissioner - District 1" NumPositions="1" District="District 1">
      <Candidates>
        <Candidate Name="Janet Thompson" Party="DEM" TotalVotes="24810" IsWriteIn="false" />
        <Candidate Name="Mark Vance" Party="REP" TotalVotes="21340" IsWriteIn="false" />
        <Candidate Name="Write-In" Party="" TotalVotes="42" IsWriteIn="true" />
      </Candidates>
    </Contest>
    <Contest Name="Columbia School Board (Vote For 2)" VoteFor="2">
      <Candidates>
        <Candidate Name="Suzette Waters" Party="NP" TotalVotes="19402" />
        <Candidate Name="Paul Harper" Party="NP" TotalVotes="18115" />
        <Candidate Name="Blake Martin" Party="NP" TotalVotes="15900" />
        <Candidate Name="Elena Cruz (Write-In)" Party="NP" TotalVotes="312" IsWriteIn="true" />
        <Candidate Name="Unqualified Write-In" Party="" TotalVotes="88" IsWriteIn="true" />
      </Candidates>
    </Contest>
    <Contest Name="Sheriff - REP" NumPositions="1">
      <Candidates>
        <Candidate Name="Dwayne Carey" Party="REP">
          <Absentee>4100</Absentee>
          <ElectionDay>12900</ElectionDay>
        </Candidate>
      </Candidates>
    </Contest>
  </Contests>
</ElectionResult>`;

const SMART_RESULTS_UNOFFICIAL_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult ElectionName="2026 General" GeneratedDate="2026-11-03T22:15:00Z" ResultsStatus="Unofficial Election Night">
  <Contests>
    <Contest Name="County Clerk" NumPositions="1">
      <Candidates>
        <Candidate Name="Brianna Lennon" Party="DEM" Votes="15000" />
      </Candidates>
    </Contest>
  </Contests>
</ElectionResult>`;

const SMART_RESULTS_CSV_FIXTURE = `\uFEFFElection Name: 2026 General Election
Election Date: 2026-11-03
GeneratedDate: 2026-11-19T09:10:00Z
Status: Official Certified Results
County: Sedgwick County
ContestName,NumPositions,VoteFor,CandidateName,Party,TotalVotes,IsWriteIn,District
"County Commissioner, District 2",1,1,"Sarah Lopez",DEM,18245,false,"District 2"
"County Commissioner, District 2",1,1,"Sarah Lopez",DEM,4120,false,"District 2"
"County Commissioner, District 2",1,1,"Jeff Blubaugh",REP,20110,false,"District 2"
"County Commissioner, District 2",1,1,"Write-In",NP,65,true,"District 2"
"Wichita City Council At-Large",2,2,"Brandon Johnson",NP,31200,false,""
"Wichita City Council At-Large",2,2,"Maggie Ballard",NP,29850,false,""
"Wichita City Council At-Large",2,2,"Jordan Vance (Write-In)",NP,410,true,""
"Wichita City Council At-Large",2,2,"Undervotes",NP,500,false,""
`;

describe('SmartResults URL & status helpers', () => {
  it('identifies livevoterturnout.com hosts and summary URLs', () => {
    expect(isSmartResultsHost('https://www.livevoterturnout.com/boone-mo/')).toBe(true);
    expect(isSmartResultsHost('https://livevoterturnout.com/sedgwick-ks/summary_1.xml')).toBe(true);
    expect(
      isSmartResultsHost('https://liveresults.boe.ohio.gov/ENR/starkohenr/7/summary_7.xml'),
    ).toBe(true);
    expect(isSmartResultsHost('https://example.gov/summary_1.xml')).toBe(false);

    expect(
      isSmartResultsSummaryUrl('https://www.livevoterturnout.com/boone-mo/summary_12.xml'),
    ).toBe(true);
    expect(isSmartResultsSummaryUrl('https://www.livevoterturnout.com/boone-mo/summary.csv')).toBe(
      true,
    );
    expect(smartResultsSummaryUrl('https://www.livevoterturnout.com/boone-mo', 4, 'xml')).toBe(
      'https://www.livevoterturnout.com/boone-mo/summary_4.xml',
    );
  });

  it('strictly distinguishes official/certified from unofficial/preliminary statuses', () => {
    expect(isSmartResultsOfficialStatus('Official Final Results')).toBe(true);
    expect(isSmartResultsOfficialStatus('Certified')).toBe(true);
    expect(isSmartResultsOfficialStatus('true')).toBe(true);
    expect(isSmartResultsOfficialStatus('Unofficial Results')).toBe(false);
    expect(isSmartResultsOfficialStatus('Unofficial Official Preview')).toBe(false);
    expect(isSmartResultsOfficialStatus('Preliminary')).toBe(false);
    expect(isSmartResultsOfficialStatus('')).toBe(false);
  });
});

describe('parseSmartResultsXml', () => {
  it('parses BOM-prefixed summary XML with NumPositions, VoteFor, GeneratedDate, write-ins, and breakdown fallback', () => {
    const result = parseSmartResultsXml(SMART_RESULTS_XML_FIXTURE, { requireOfficial: true });

    expect(result.format).toBe('xml');
    expect(result.electionName).toBe('2026 General Election');
    expect(result.electionDate).toBe('2026-11-03');
    expect(result.generatedDate).toBe('2026-11-18T14:32:10Z');
    expect(result.jurisdiction).toBe('Boone County');
    expect(result.isOfficial).toBe(true);
    expect(result.tallies).toHaveLength(3);

    const schoolBoard = result.tallies.find((t) => t.contestName === 'Columbia School Board');
    expect(schoolBoard).toEqual({
      contestName: 'Columbia School Board',
      jurisdictionText: 'Boone County',
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 2,
      candidates: [
        { name: 'Blake Martin', partyText: 'NP', votes: 15900, writeIn: false },
        { name: 'Elena Cruz', partyText: 'NP', votes: 312, writeIn: true },
        { name: 'Paul Harper', partyText: 'NP', votes: 18115, writeIn: false },
        { name: 'Suzette Waters', partyText: 'NP', votes: 19402, writeIn: false },
      ],
      writeInTotal: 88,
    });

    const commissioner = result.tallies.find(
      (t) => t.contestName === 'County Commissioner - District 1',
    );
    expect(commissioner?.magnitude).toBe(1);
    expect(commissioner?.districtText).toBe('District 1');
    expect(commissioner?.writeInTotal).toBe(42);

    const sheriff = result.tallies.find((t) => t.contestName === 'Sheriff - REP');
    expect(sheriff?.partyText).toBe('REP');
    expect(sheriff?.candidates).toEqual([
      { name: 'Dwayne Carey', partyText: 'REP', votes: 17000, writeIn: false },
    ]);
  });

  it('rejects unofficial XML when requireOfficial is true, and reports isOfficial=false otherwise', () => {
    expect(() =>
      parseSmartResultsXml(SMART_RESULTS_UNOFFICIAL_XML, { requireOfficial: true }),
    ).toThrow(ResultsFormatError);

    const parsed = parseSmartResults(SMART_RESULTS_UNOFFICIAL_XML);
    expect(parsed.isOfficial).toBe(false);
    expect(parsed.tallies).toHaveLength(1);
  });

  it('parses flat NewDataSet/Table SmartResults XML with RaceName, NumPositions, VoteFor, Party, and withdrawn filtering', () => {
    const tableXml = `<?xml version="1.0" encoding="utf-8"?>
<NewDataSet>
  <GeneratedDate>2023-11-22T15:10:00Z</GeneratedDate>
  <Table>
    <RaceID>101</RaceID>
    <RaceName>CITY OF FAIRFIELD Member of Council (1st Ward)</RaceName>
    <NumPositions>1</NumPositions>
    <ContestantName>Morgan Ellis (REP)*</ContestantName>
    <Party>REP</Party>
    <PartyName></PartyName>
    <TotalVotes>1,420</TotalVotes>
    <ContestantWriteIn>N</ContestantWriteIn>
    <ContestWithdrawn>N</ContestWithdrawn>
    <ContestantWithdrawn>N</ContestantWithdrawn>
  </Table>
  <Table>
    <RaceID>101</RaceID>
    <RaceName>CITY OF FAIRFIELD Member of Council (1st Ward)</RaceName>
    <NumPositions>1</NumPositions>
    <ContestantName>Jordan Hayes</ContestantName>
    <Party>DEM</Party>
    <TotalVotes>1,115</TotalVotes>
    <ContestantWriteIn>N</ContestantWriteIn>
  </Table>
  <Table>
    <RaceID>101</RaceID>
    <RaceName>CITY OF FAIRFIELD Member of Council (1st Ward)</RaceName>
    <NumPositions>1</NumPositions>
    <ContestantName>Withdrawn Runner</ContestantName>
    <TotalVotes>5</TotalVotes>
    <ContestantWithdrawn>Y</ContestantWithdrawn>
  </Table>
  <Table>
    <RaceID>102</RaceID>
    <RaceName>ST CLAIR TOWNSHIP Township Trustee</RaceName>
    <VoteFor>2</VoteFor>
    <ContestantName>Casey Brooks</ContestantName>
    <TotalVotes>880</TotalVotes>
    <ContestantWriteIn>N</ContestantWriteIn>
  </Table>
  <Table>
    <RaceID>102</RaceID>
    <RaceName>ST CLAIR TOWNSHIP Township Trustee</RaceName>
    <VoteFor>2</VoteFor>
    <ContestantName>Taylor Quinn</ContestantName>
    <TotalVotes>790</TotalVotes>
    <ContestantWriteIn>N</ContestantWriteIn>
  </Table>
  <Table>
    <RaceID>102</RaceID>
    <RaceName>ST CLAIR TOWNSHIP Township Trustee</RaceName>
    <VoteFor>2</VoteFor>
    <ContestantName>Write-In</ContestantName>
    <TotalVotes>12</TotalVotes>
    <ContestantWriteIn>Y</ContestantWriteIn>
  </Table>
  <Table>
    <RaceID>103</RaceID>
    <RaceName>Withdrawn Contest</RaceName>
    <NumPositions>1</NumPositions>
    <ContestantName>Robin Vance</ContestantName>
    <TotalVotes>10</TotalVotes>
    <ContestWithdrawn>Y</ContestWithdrawn>
  </Table>
</NewDataSet>`;

    const parsed = parseSmartResultsXml(tableXml, { jurisdiction: 'Butler County' });
    expect(parsed.format).toBe('xml');
    expect(parsed.isOfficial).toBe(false);
    expect(parsed.generatedDate).toBe('2023-11-22T15:10:00Z');
    expect(parsed.tallies).toHaveLength(2);

    const ward = parsed.tallies.find((t) =>
      t.contestName.includes('CITY OF FAIRFIELD Member of Council'),
    );
    expect(ward?.magnitude).toBe(1);
    expect(ward?.candidates).toEqual([
      { name: 'Jordan Hayes', partyText: 'DEM', votes: 1115, writeIn: false },
      { name: 'Morgan Ellis', partyText: 'REP', votes: 1420, writeIn: false },
    ]);

    const twp = parsed.tallies.find((t) => t.contestName === 'ST CLAIR TOWNSHIP Township Trustee');
    expect(twp?.magnitude).toBe(2);
    expect(twp?.writeInTotal).toBe(12);
    expect(twp?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Casey Brooks', 880],
      ['Taylor Quinn', 790],
    ]);
  });
});

describe('parseSmartResultsCsv', () => {
  it('parses summary CSV with preamble metadata, sums split rows, drops non-votes, and tracks write-ins', () => {
    const result = parseSmartResults(new TextEncoder().encode(SMART_RESULTS_CSV_FIXTURE), {
      requireOfficial: true,
    });

    expect(result.format).toBe('csv');
    expect(result.electionName).toBe('2026 General Election');
    expect(result.electionDate).toBe('2026-11-03');
    expect(result.generatedDate).toBe('2026-11-19T09:10:00Z');
    expect(result.jurisdiction).toBe('Sedgwick County');
    expect(result.isOfficial).toBe(true);
    expect(result.tallies).toHaveLength(2);

    const comm = result.tallies.find((t) => t.contestName === 'County Commissioner, District 2');
    expect(comm).toEqual({
      contestName: 'County Commissioner, District 2',
      jurisdictionText: 'Sedgwick County',
      districtText: 'District 2',
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Jeff Blubaugh', partyText: 'REP', votes: 20110, writeIn: false },
        { name: 'Sarah Lopez', partyText: 'DEM', votes: 22365, writeIn: false },
      ],
      writeInTotal: 65,
    });

    const council = result.tallies.find((t) => t.contestName === 'Wichita City Council At-Large');
    expect(council?.magnitude).toBe(2);
    expect(council?.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['Brandon Johnson', 31200, false],
      ['Jordan Vance', 410, true],
      ['Maggie Ballard', 29850, false],
    ]);
  });

  it('rejects invalid CSV headers with ResultsFormatError', () => {
    expect(() => parseSmartResultsCsv('foo,bar\n1,2\n')).toThrow(ResultsFormatError);
  });
});
