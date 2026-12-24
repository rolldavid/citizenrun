import { describe, expect, it } from 'vitest';
import {
  IL_PARTY_BATCH16_SOURCES,
  SOURCE_IDS,
  ilPartyBatch16Period,
  parseIlBloomingtonDemocraticXml,
  parseIlBloomingtonRepublicanXml,
  parseIlDuPageDemocraticXml,
  parseIlDuPageRepublicanXml,
  parseIlKankakeeDemocraticXml,
  parseIlKankakeeRepublicanXml,
  parseIlMadisonDemocraticXml,
  parseIlMadisonRepublicanXml,
  parseIlMcHenryRepublicanXml,
} from './il-party-batch16.ts';
import { rowCarriesContact } from './types.ts';

const ARCHIVE =
  'https://results.enr.clarityelections.com/IL/Fixture/100001/1/reports/detailxml.zip';

const DUPAGE_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>4/7/2026 9:42:56 AM CDT</Timestamp>
  <ElectionName>2026 General Primary Election</ElectionName>
  <ElectionDate>3/17/2026</ElectionDate>
  <Contest key="1" text="FOR STATE CENTRAL COMMITTEEPERSON THIRD CONGRESSIONAL DISTRICT" voteFor="1">
    <Choice key="10" text="STATE CANDIDATE" party="D" totalVotes="15000" />
  </Contest>
  <Contest key="2" text="FOR PRECINCT COMMITTEEPERSON WAYNE 001" voteFor="1">
    <Choice key="20" text="MARTIN McMANAMON" party="D" totalVotes="174" />
    <Choice key="21" text="OTHER CANDIDATE" party="D" totalVotes="82" />
  </Contest>
  <Contest key="3" text="FOR PRECINCT COMMITTEEPERSON WAYNE 003" voteFor="1">
    <Choice key="30" text="LAUREN &quot;LAURIE&quot; SAMPLE" party="D" totalVotes="137" />
  </Contest>
  <Contest key="4" text="FOR PRECINCT COMMITTEEPERSON WAYNE 001" voteFor="1">
    <Choice key="40" text="LYNN DeSMIDT" party="R" totalVotes="112" />
  </Contest>
</ElectionResult>`;

const MADISON_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>4/1/2026 9:34:30 AM CDT</Timestamp>
  <ElectionName>2026 General Primary Election</ElectionName>
  <ElectionDate>3/17/2026</ElectionDate>
  <Contest key="1" text="STATE CENTRAL COMMITTEEPERSON" voteFor="1">
    <Choice key="10" text="STATE MEMBER" party="D" totalVotes="6000" />
  </Contest>
  <Contest key="2" text="COMMITTEEPERSON HELVETIA 01" voteFor="1">
    <Choice key="20" text="PETRA SAMPLE" party="D" totalVotes="98" />
  </Contest>
  <Contest key="3" text="COMMITTEEPERSON HELVETIA 01" voteFor="1">
    <Choice key="30" text="JENNIFER HOLDER" party="R" totalVotes="130" />
  </Contest>
  <Contest key="4" text="COMMITTEEPERSON HELVETIA 02" voteFor="1">
    <Choice key="40" text="NO CANDIDATE" party="R" totalVotes="0" />
  </Contest>
</ElectionResult>`;

const MCHENRY_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>4/6/2026 4:08:55 PM CDT</Timestamp>
  <ElectionName>2026 General Primary Election</ElectionName>
  <ElectionDate>3/17/2026</ElectionDate>
  <Contest key="1" text="REPUBLICAN COMMITTEEPERSON PRECINCT ALG  1 Algonquin  1" voteFor="1">
    <Choice key="10" text="Tiffany Sample" party="REP" totalVotes="77" />
  </Contest>
  <Contest key="2" text="DEMOCRATIC COMMITTEEPERSON PRECINCT ALG  1 Algonquin  1" voteFor="1">
    <Choice key="20" text="Should Ignore" party="DEM" totalVotes="90" />
  </Contest>
</ElectionResult>`;

const KANKAKEE_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>4/29/2026 1:43:01 PM CDT</Timestamp>
  <ElectionName>2026 Primary</ElectionName>
  <ElectionDate>3/17/2026</ElectionDate>
  <Contest key="1" text="D CONGRESSIONAL 1ST DISTRICT STATE CENTRAL COMMITTEEPERSON" voteFor="1">
    <Choice key="10" text="STATE REP" party="DEM" totalVotes="4000" />
  </Contest>
  <Contest key="2" text="D MOMENCE 1 COMMITTEEPERSON" voteFor="1">
    <Choice key="20" text="NATALIE SAMPLE" party="DEM" totalVotes="68" />
  </Contest>
  <Contest key="3" text="R BOURBONNAIS 18 COMMITTEEPERSON" voteFor="1">
    <Choice key="30" text="DENISE EXAMPLE" party="REP" totalVotes="55" />
  </Contest>
</ElectionResult>`;

const BLOOMINGTON_XML = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>4/6/2026 3:57:51 PM CDT</Timestamp>
  <ElectionName>2026 General Primary Election</ElectionName>
  <ElectionDate>3/17/2026</ElectionDate>
  <Contest key="1" text="STATE COMMITTEEPERSON D16" voteFor="1">
    <Choice key="10" text="STATE PERSON" party="DEM" totalVotes="1200" />
  </Contest>
  <Contest key="2" text="PCT.COMM. PRECINCT 1" voteFor="1">
    <Choice key="20" text="MICHAEL SAMPLE" party="DEM" totalVotes="61" />
  </Contest>
  <Contest key="3" text="PCT.COMM. PRECINCT 5" voteFor="1">
    <Choice key="30" text="TAMMY R. HOLDER" party="REP" totalVotes="52" />
  </Contest>
</ElectionResult>`;

describe('il-party-batch16', () => {
  it('declares all nine sources and enforces the 2026-2028 term window', () => {
    expect(SOURCE_IDS).toHaveLength(9);
    expect(IL_PARTY_BATCH16_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(ilPartyBatch16Period('2026-12-23')).toBe(true);
    expect(ilPartyBatch16Period('2026-03-01')).toBe(false);
    expect(ilPartyBatch16Period('2028-04-01')).toBe(false);
  });

  it('parses DuPage Dem & Rep precinct committeepersons while excluding State Central races', () => {
    const dem = parseIlDuPageDemocraticXml(DUPAGE_XML, ARCHIVE, '2026-12-23');
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.counts.droppedContact).toBe(0);
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Wayne 001', 'Martin McManamon'],
      ['Wayne 003', 'Lauren "Laurie" Sample'],
    ]);
    expect(dem.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const rep = parseIlDuPageRepublicanXml(DUPAGE_XML, ARCHIVE, '2026-12-23');
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([['Wayne 001', 'Lynn DeSmidt']]);
  });

  it('parses Madison, McHenry, Kankakee, and Bloomington committeepersons cleanly', () => {
    const madD = parseIlMadisonDemocraticXml(MADISON_XML, ARCHIVE, '2026-12-23');
    const madR = parseIlMadisonRepublicanXml(MADISON_XML, ARCHIVE, '2026-12-23');
    const mchR = parseIlMcHenryRepublicanXml(MCHENRY_XML, ARCHIVE, '2026-12-23');
    const kanD = parseIlKankakeeDemocraticXml(KANKAKEE_XML, ARCHIVE, '2026-12-23');
    const kanR = parseIlKankakeeRepublicanXml(KANKAKEE_XML, ARCHIVE, '2026-12-23');
    const blmD = parseIlBloomingtonDemocraticXml(BLOOMINGTON_XML, ARCHIVE, '2026-12-23');
    const blmR = parseIlBloomingtonRepublicanXml(BLOOMINGTON_XML, ARCHIVE, '2026-12-23');

    for (const r of [madD, madR, mchR, kanD, kanR, blmD, blmR]) {
      expect(r.kind).toBe('ok');
      if (r.kind === 'ok') {
        expect(r.counts.droppedContact).toBe(0);
        expect(r.rows.every((row) => !rowCarriesContact(row))).toBe(true);
      }
    }
    if (mchR.kind === 'ok') {
      expect(mchR.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Algonquin 1', 'Tiffany Sample'],
      ]);
    }
    if (blmD.kind === 'ok') {
      expect(blmD.rows[0]?.unit.county).toBe('McLean County');
      expect(blmD.rows[0]?.seat).toBe('Bloomington Precinct 1');
    }
    if (kanR.kind === 'ok') {
      expect(kanR.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Bourbonnais 18', 'Denise Example'],
      ]);
    }
  });
});
