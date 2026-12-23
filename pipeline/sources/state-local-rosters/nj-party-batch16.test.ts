import { describe, expect, it } from 'vitest';
import {
  NJ_PARTY_BATCH16_SOURCES,
  SOURCE_IDS,
  njPartyBatch16Period,
  parseCumberlandRepublicanCommitteeXml,
  parseEssexDemocraticCommitteeXml,
  parseSomersetDemocraticCommitteeCsv,
} from './nj-party-batch16.ts';
import { rowCarriesContact } from './types.ts';

const ARCHIVE_ESSEX =
  'https://results.enr.clarityelections.com/NJ/Essex/126379/100001/reports/detailxml.zip';
const ARCHIVE_SOMERSET =
  'https://results.enr.clarityelections.com/NJ/Somerset/126491/100002/reports/summary.zip';
const ARCHIVE_CUMBERLAND =
  'https://results.enr.clarityelections.com/NJ/Cumberland/126483/100003/reports/detailxml.zip';

const ESSEX_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/11/2026 1:58:50 PM EDT</Timestamp>
  <ElectionName>2026 Primary Election</ElectionName>
  <ElectionDate>6/2/2026</ElectionDate>
  <Contest key="1" text="Maplewood - Township Committee (DEM)" voteFor="2" precinctsReporting="10" precinctsParticipating="10">
    <Choice key="10" text="Municipal Candidate" party="DEM" totalVotes="2500" />
  </Contest>
  <Contest key="2" text="County Committee (Belleville 1-1) (DEM)" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="20" text="Jordan Alvarez" party="DEM" totalVotes="88" />
    <Choice key="21" text="Devon Mercer, Jr." party="DEM" totalVotes="74" />
    <Choice key="22" text="Third Place" party="DEM" totalVotes="31" />
  </Contest>
  <Contest key="3" text="County Committee (Belleville 1-2) (DEM)" voteFor="1" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="30" text="Casey Tieone" party="DEM" totalVotes="40" />
    <Choice key="31" text="Riley Tietwo" party="DEM" totalVotes="40" />
  </Contest>
</ElectionResult>`;

const SOMERSET_CSV = `"line number","contest name","choice name","party name","total votes","percent of votes","registered voters","ballots cast","num District total","num District rptg","over votes","under votes"
1,"DEM Township Committee Bedminster (Vote For 1)","Township Candidate","DEM",669,99.00,1000,700,10,10,"0","0"
2,"DEM County Committee Bedminster D 3 (Vote For 2)","Avery Linden","DEM",79,52.00,500,150,1,1,"0","0"
3,"DEM County Committee Bedminster D 3 (Vote For 2)","Morgan Hale","DEM",64,45.00,500,150,1,1,"0","0"
4,"DEM County Committee Bedminster D 3 (Vote For 2)","Write-In","DEM",4,3.00,500,150,1,1,"0","0"
5,"DEM County Committee Bound Brook D 1 (Vote For 2)","Low Vote","DEM",5,20.00,500,150,1,1,"0","0"
6,"DEM County Committee Bound Brook D 1 (Vote For 2)","Write-In","DEM",19,80.00,500,150,1,1,"0","0"
`;

const CUMBERLAND_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/17/2026 2:50:14 PM EDT</Timestamp>
  <ElectionName>2026 PRIMARY ELECTION</ElectionName>
  <ElectionDate>6/2/2026</ElectionDate>
  <Contest key="1" text="COMMERCIAL - TOWNSHIP COMMITTEE - (REP)" voteFor="1" precinctsReporting="4" precinctsParticipating="4">
    <Choice key="10" text="Township Nominee" party="REP" totalVotes="181" />
  </Contest>
  <Contest key="2" text="BRIDGETON W3 D1 - MEMBERS OF COUNTY COMMITTEE - (REP)" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="20" text="T. Carl EXAMPLE, Sr." party="REP" totalVotes="44" />
    <Choice key="21" text="UNQUALIFIED WRITEIN" party="" totalVotes="2" />
    <Choice key="22" text="Write-In" party="" totalVotes="1" />
  </Contest>
  <Contest key="3" text="COMMERCIAL D2 - MEMBERS OF COUNTY COMMITTEE - (REP)" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="30" text="Rosa Anna PARKER" party="REP" totalVotes="67" />
    <Choice key="31" text="Tom FOREMAN" party="REP" totalVotes="62" />
    <Choice key="32" text="Write-In" party="" totalVotes="3" />
  </Contest>
</ElectionResult>`;

describe('nj-party-batch16', () => {
  it('declares all three sources and enforces the June 2026 cycle window', () => {
    expect(SOURCE_IDS).toHaveLength(3);
    expect(NJ_PARTY_BATCH16_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(njPartyBatch16Period('2026-12-23')).toBe(true);
    expect(njPartyBatch16Period('2026-05-01')).toBe(false);
    expect(njPartyBatch16Period('2028-07-01')).toBe(false);
  });

  it('parses Essex Democratic County Committee and excludes municipal Township Committee', () => {
    const read = parseEssexDemocraticCommitteeXml(ESSEX_XML, ARCHIVE_ESSEX, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Belleville 1-1', 'Jordan Alvarez'],
      ['Belleville 1-1', 'Devon Mercer, Jr.'],
    ]);
    expect(read.rows.every((r) => r.officeTitle === 'County Committee Member')).toBe(true);
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Somerset Democratic County Committee CSV and filters write-in losses', () => {
    const read = parseSomersetDemocraticCommitteeCsv(SOMERSET_CSV, ARCHIVE_SOMERSET, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Bedminster District 3', 'Avery Linden'],
      ['Bedminster District 3', 'Morgan Hale'],
    ]);
    expect(read.rows[0]?.unit.name).toBe('Somerset County Democratic Party');
  });

  it('parses Cumberland Republican County Committee, normalizes uppercase surnames, and drops empty-party write-ins', () => {
    const read = parseCumberlandRepublicanCommitteeXml(
      CUMBERLAND_XML,
      ARCHIVE_CUMBERLAND,
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Bridgeton Ward 3 District 1', 'T. Carl Example, Sr.'],
      ['Commercial District 2', 'Rosa Anna Parker'],
      ['Commercial District 2', 'Tom Foreman'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-17');
  });

  it('returns format error on invalid election date or malformed CSV', () => {
    expect(
      parseEssexDemocraticCommitteeXml(
        ESSEX_XML.replace('6/2/2026', '6/4/2024'),
        ARCHIVE_ESSEX,
        '2026-12-23',
      ).kind,
    ).toBe('format');
    expect(
      parseSomersetDemocraticCommitteeCsv('bad,header\n1,2\n', ARCHIVE_SOMERSET, '2026-12-23').kind,
    ).toBe('format');
  });
});
