import { describe, expect, it } from 'vitest';
import {
  MI_PARTY_BATCH16_SOURCES,
  SOURCE_IDS,
  miPartyBatch16Period,
  parseMacombDelegatesXml,
  parseOttawaDelegatesXml,
} from './mi-party-batch16.ts';
import { rowCarriesContact } from './types.ts';

const ARCHIVE_MACOMB =
  'https://results.enr.clarityelections.com/MI/Macomb/126774/100001/reports/detailxml.zip';
const ARCHIVE_OTTAWA =
  'https://results.enr.clarityelections.com/MI/Ottawa/126772/100002/reports/detailxml.zip';

const MACOMB_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>8/26/2026 4:31:47 PM EDT</Timestamp>
  <ElectionName>August 4, 2026 Election</ElectionName>
  <ElectionDate>8/4/2026</ElectionDate>
  <Contest key="1" text="Governor (DEM)" voteFor="1" precinctsReporting="249" precinctsParticipating="249">
    <Choice key="10" text="Jordan Sample" party="DEM" totalVotes="9000" />
  </Contest>
  <Contest key="2" text="DEM Delegate to County Convention Center Line, Pct 1" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="20" text="Avery North" party="DEM" totalVotes="240" />
    <Choice key="21" text="Casey Rivera" party="DEM" totalVotes="180" />
    <Choice key="22" text="Write-in" party="DEM" totalVotes="15" />
  </Contest>
  <Contest key="3" text="DEM Delegate to County Convention Eastpointe, Pct 2" voteFor="1" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="30" text="Morgan Vance" party="DEM" totalVotes="50" />
    <Choice key="31" text="Riley Stone" party="DEM" totalVotes="50" />
    <Choice key="32" text="Write-in" party="DEM" totalVotes="2" />
  </Contest>
  <Contest key="4" text="DEM Delegate to County Convention Fraser, Pct 1" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="40" text="Quinn Abbott" party="DEM" totalVotes="12" />
    <Choice key="41" text="Write-in" party="DEM" totalVotes="25" />
  </Contest>
  <Contest key="5" text="REP Delegate to County Convention Washington Twp, Pct 6" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="50" text="TAYLOR McMANAMON" party="REP" totalVotes="310" />
    <Choice key="51" text="Sammy &quot;Sam&quot; Brooks" party="REP" totalVotes="215" />
    <Choice key="52" text="Alex Runnerup" party="REP" totalVotes="95" />
    <Choice key="53" text="Write-in" party="REP" totalVotes="10" />
  </Contest>
</ElectionResult>`;

const OTTAWA_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>11/13/2026 8:05:38 AM EST</Timestamp>
  <ElectionName>08/04/2026 Primary Election</ElectionName>
  <ElectionDate>8/4/2026</ElectionDate>
  <Contest key="101" text="City of Ferrysburg P. 1 - Delegate to County Convention" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="1" text="Harper Lane" party="DEM" totalVotes="420" />
    <Choice key="2" text="Rowan Pierce" party="DEM" totalVotes="390" />
    <Choice key="3" text="Ellis Third" party="DEM" totalVotes="110" />
  </Contest>
  <Contest key="102" text="City of Holland W. 1 P. 1 - Delegate to County Convention" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="4" text="Parker Grant" party="REP" totalVotes="510" />
    <Choice key="5" text="Jordan Ellis" party="REP" totalVotes="470" />
    <Choice key="6" text="No Candidate" party="REP" totalVotes="0" />
  </Contest>
  <Contest key="103" text="Zeeland Township P. 3 - Delegate to County Convention" voteFor="1" precinctsReporting="1" precinctsParticipating="1">
    <Choice key="7" text="Jamie Contact person@example.test" party="REP" totalVotes="250" />
  </Contest>
</ElectionResult>`;

describe('mi-party-batch16', () => {
  it('declares all four sources and enforces the 2026-2028 term window', () => {
    expect(SOURCE_IDS).toHaveLength(4);
    expect(MI_PARTY_BATCH16_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(miPartyBatch16Period('2026-12-23')).toBe(true);
    expect(miPartyBatch16Period('2026-08-01')).toBe(false);
    expect(miPartyBatch16Period('2028-09-01')).toBe(false);
  });

  it('parses Macomb Democratic winners while omitting cutoff ties and write-in losses', () => {
    const read = parseMacombDelegatesXml(MACOMB_XML, 'democratic', ARCHIVE_MACOMB, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Center Line Pct 1', 'Avery North'],
      ['Center Line Pct 1', 'Casey Rivera'],
    ]);
    expect(read.rows.every((r) => r.party === 'democratic' && !rowCarriesContact(r))).toBe(true);
    expect(read.rows[0]?.asOf).toBe('2026-08-26');
    expect(read.rows[0]?.termStart).toBe('2026-08-04');
    expect(read.rows[0]?.termEnd).toBe('2028-08-08');
  });

  it('parses Macomb Republican winners and normalizes mixed-case and quoted nicknames', () => {
    const read = parseMacombDelegatesXml(MACOMB_XML, 'republican', ARCHIVE_MACOMB, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Washington Twp Pct 6', 'Taylor McManamon'],
      ['Washington Twp Pct 6', 'Sammy "Sam" Brooks'],
    ]);
    expect(read.rows[0]?.unit.name).toBe('Macomb County Republican Party');
  });

  it('parses Ottawa Democratic and Republican delegates and rejects contact strings', () => {
    const dem = parseOttawaDelegatesXml(OTTAWA_XML, 'democratic', ARCHIVE_OTTAWA, '2026-12-23');
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.counts.droppedContact).toBe(0);
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['City of Ferrysburg Pct 1', 'Harper Lane'],
      ['City of Ferrysburg Pct 1', 'Rowan Pierce'],
    ]);

    const rep = parseOttawaDelegatesXml(OTTAWA_XML, 'republican', ARCHIVE_OTTAWA, '2026-12-23');
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.counts.droppedContact).toBe(0);
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['City of Holland Ward 1 Pct 1', 'Parker Grant'],
      ['City of Holland Ward 1 Pct 1', 'Jordan Ellis'],
    ]);
  });

  it('rejects wrong election date or out-of-window reads', () => {
    const wrongDate = MACOMB_XML.replace('8/4/2026', '8/6/2024');
    expect(
      parseMacombDelegatesXml(wrongDate, 'democratic', ARCHIVE_MACOMB, '2026-12-23').kind,
    ).toBe('format');
    expect(
      parseOttawaDelegatesXml(OTTAWA_XML, 'republican', ARCHIVE_OTTAWA, '2026-08-01').kind,
    ).toBe('format');
  });
});
