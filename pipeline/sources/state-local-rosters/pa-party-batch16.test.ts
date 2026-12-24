import { describe, expect, it } from 'vitest';
import {
  PA_PARTY_BATCH16_SOURCES,
  SOURCE_IDS,
  paPartyBatch16Period,
  parsePaAlleghenyRepublicanCommitteeXml,
  parsePaErieCommitteeXml,
} from './pa-party-batch16.ts';
import { rowCarriesContact } from './types.ts';

const ARCHIVE_ALLEGHENY =
  'https://results.enr.clarityelections.com/PA/Allegheny/126196/100001/reports/detailxml.zip';
const ARCHIVE_ERIE =
  'https://results.enr.clarityelections.com/PA/Erie/126273/100002/reports/detailxml.zip';

const ALLEGHENY_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/8/2026 1:56:30 PM EDT</Timestamp>
  <ElectionName>2026 Primary</ElectionName>
  <ElectionDate>5/19/2026</ElectionDate>
  <Contest key="1" text="DEM County Committee Male Member Aleppo" voteFor="1">
    <Choice key="10" text="Ignore Democratic" party="DEM" totalVotes="220" />
  </Contest>
  <Contest key="2" text="REP Member of State Committee 37th District" voteFor="1">
    <Choice key="20" text="Ignore State" party="REP" totalVotes="9000" />
  </Contest>
  <Contest key="3" text="REP County Committeeman Baldwin Borough District 13" voteFor="1">
    <Choice key="30" text="David A. Sample" party="REP" totalVotes="47" />
    <Choice key="31" text="Write-in" party="REP" totalVotes="2" />
  </Contest>
  <Contest key="4" text="REP County Committeewoman Bell Acres" voteFor="1">
    <Choice key="40" text="Clara Example" party="REP" totalVotes="88" />
    <Choice key="41" text="Runner Up" party="REP" totalVotes="42" />
  </Contest>
</ElectionResult>`;

const ERIE_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/9/2026 2:18:51 PM EDT</Timestamp>
  <ElectionName>2026 General Primary</ElectionName>
  <ElectionDate>5/19/2026</ElectionDate>
  <Contest key="1" text="MEMBER OF DEMOCRATIC STATE COMMITTEE" voteFor="2">
    <Choice key="10" text="STATE CANDIDATE" party="DEM" totalVotes="5000" />
  </Contest>
  <Contest key="2" text="ERIE WARD 01 DISTRICT 03 DEMOCRATIC COMMITTEEMAN" voteFor="1">
    <Choice key="20" text="low writein" totalVotes="2" />
    <Choice key="21" text="other writein" totalVotes="1" />
  </Contest>
  <Contest key="3" text="ERIE WARD 01 DISTRICT 05 DEMOCRATIC COMMITTEEMAN" voteFor="1">
    <Choice key="30" text="JORDAN TAYLOR" party="DEM" totalVotes="86" />
    <Choice key="31" text="SEAN RUNNER" party="DEM" totalVotes="36" />
  </Contest>
  <Contest key="4" text="ERIE WARD 05 DISTRICT 02 REPUBLICAN COMMITTEE PERSON" voteFor="2">
    <Choice key="40" text="ANITA SAMPLE" party="REP" totalVotes="74" />
    <Choice key="41" text="MARK EXAMPLE" party="REP" totalVotes="61" />
    <Choice key="42" text="random writein" totalVotes="3" />
  </Contest>
</ElectionResult>`;

describe('pa-party-batch16', () => {
  it('declares all three sources and enforces the May 2026 cycle window', () => {
    expect(SOURCE_IDS).toHaveLength(3);
    expect(PA_PARTY_BATCH16_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(paPartyBatch16Period('2026-12-23')).toBe(true);
    expect(paPartyBatch16Period('2026-05-01')).toBe(false);
    expect(paPartyBatch16Period('2030-06-01')).toBe(false);
  });

  it('parses Allegheny Republican County Committee and ignores Democratic and State Committee contests', () => {
    const read = parsePaAlleghenyRepublicanCommitteeXml(
      ALLEGHENY_XML,
      ARCHIVE_ALLEGHENY,
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Baldwin Borough District 13', 'David A. Sample'],
      ['Bell Acres', 'Clara Example'],
    ]);
    expect(read.rows.every((r) => r.party === 'republican' && !rowCarriesContact(r))).toBe(true);
  });

  it('parses Erie Dem & Rep ballot committee winners while excluding empty-party write-in lines', () => {
    const dem = parsePaErieCommitteeXml(ERIE_XML, 'democratic', ARCHIVE_ERIE, '2026-12-23');
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.counts.droppedContact).toBe(0);
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Erie Ward 01 District 05', 'Jordan Taylor'],
    ]);

    const rep = parsePaErieCommitteeXml(ERIE_XML, 'republican', ARCHIVE_ERIE, '2026-12-23');
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.counts.droppedContact).toBe(0);
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Erie Ward 05 District 02', 'Anita Sample'],
      ['Erie Ward 05 District 02', 'Mark Example'],
    ]);
  });

  it('rejects wrong election date or out-of-window reads', () => {
    expect(
      parsePaAlleghenyRepublicanCommitteeXml(
        ALLEGHENY_XML.replace('5/19/2026', '5/17/2022'),
        ARCHIVE_ALLEGHENY,
        '2026-12-23',
      ).kind,
    ).toBe('format');
    expect(parsePaErieCommitteeXml(ERIE_XML, 'democratic', ARCHIVE_ERIE, '2026-05-01').kind).toBe(
      'format',
    );
  });
});
