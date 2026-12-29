import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  PA_COUNTY_COMMITTEES_SOURCES,
  SOURCE_IDS,
  paCountyCommitteesPeriod,
  parsePaBedfordLines,
  parsePaBradfordLines,
  parsePaClarityCountyCommitteeXml,
  parsePaClearfieldHtml,
  parsePaColumbiaLines,
  parsePaFranklinXml,
  parsePaGreeneHtml,
  parsePaIndianaLines,
  parsePaJuniataLines,
  parsePaLackawannaLines,
  parsePaLehighXml,
  parsePaMifflinLines,
  parsePaMontourLines,
  parsePaNorthumberlandLines,
  parsePaPerryLines,
  parsePaVenangoLines,
  parsePaWarrenLines,
  parsePaWashingtonLines,
  parsePaWayneLines,
  splitTwoColumnPdfPages,
} from './pa-county-committees.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const DAY = '2026-12-27';

async function readFixtureText(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return new TextDecoder('utf-8').decode(bytes);
}

describe('pa-county-committees', () => {
  it('registers all 23 county committee sources with unique keys, URLs, and period gate', () => {
    expect(PA_COUNTY_COMMITTEES_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(SOURCE_IDS).toHaveLength(23);
    const urls = new Set(PA_COUNTY_COMMITTEES_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
    for (const s of PA_COUNTY_COMMITTEES_SOURCES) {
      expect(s.state).toBe('PA');
      expect(s.url.startsWith('https://')).toBe(true);
    }
    expect(paCountyCommitteesPeriod('2026-06-01')).toBe(true);
    expect(paCountyCommitteesPeriod('2026-12-27')).toBe(true);
    expect(paCountyCommitteesPeriod('2026-05-19')).toBe(false);
    expect(paCountyCommitteesPeriod('2030-06-01')).toBe(false);
  });

  it('computes Lehigh winners strictly from votes and VoteFor, holding 95-95 tie open despite ContestantWinner=N', async () => {
    const xml = await readFixtureText('pa-lehigh-2026-primary-sample.xml');
    expect(xml).toContain('<ContestantWinner>N</ContestantWinner>');
    expect(xml).not.toContain('<ContestantWinner>Y</ContestantWinner>');

    const read = parsePaLehighXml(xml, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'County Committee Member', 'Alburtis', 'Kathleen Palmer'],
      ['democratic', 'County Committee Member', 'Alburtis', 'Stephen Nemeth'],
      ['republican', 'County Committee Member', 'Lower Macungie 3rd di', 'Carole Banko'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-08');
  });

  it('computes Franklin winners strictly from votes and filters Write-in rows marked ContestantWriteIn=N', async () => {
    const xml = await readFixtureText('pa-franklin-2026-primary-sample.xml');
    expect(xml).toContain('<ContestantWinner>N</ContestantWinner>');
    expect(xml).toContain('<ContestantName>Write-in</ContestantName>');

    const read = parsePaFranklinXml(xml, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Committeeman', 'Chambersburg Ward 1 Dist 2', 'John W. Bryner'],
      ['republican', 'Committeeperson', 'Antrim 1', 'Jeanette L. Clark'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-04');
  });

  it('parses Delaware Clarity detailxml fixture stripping ballot-number prefixes and excluding write-in-only precincts', async () => {
    const xml = await readFixtureText('pa-delaware-clarity-2026-sample.xml');
    const read = parsePaClarityCountyCommitteeXml(
      'pa-delaware-democratic-committee',
      xml,
      'https://results.enr.clarityelections.com/PA/Delaware/126192/374650/reports/detailxml.zip',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'County Committee Member', 'Aldan Borough Precinct Eastern', 'Lana Vitale'],
      ['democratic', 'County Committee Member', 'Aldan Borough Precinct Eastern', 'Paul Cheeseman'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-08');
  });

  it('parses Pike Clarity detailxml fixture stripping gender suffixes, keeping At-Large + precinct seats, and ignoring named write-ins after Write-In (Total)', async () => {
    const xml = await readFixtureText('pa-pike-clarity-2026-sample.xml');
    const read = parsePaClarityCountyCommitteeXml(
      'pa-pike-county-committee',
      xml,
      'https://results.enr.clarityelections.com/PA/Pike/126373/373378/reports/detailxml.zip',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(17);
    const delTwp1 = read.rows.filter(
      (r) => r.party === 'democratic' && r.seat === 'Delaware Twp 1',
    );
    expect(delTwp1.map((r) => r.holder?.full)).toEqual(['Carole J. Shipman']);
    const ginaRows = read.rows.filter((r) => r.holder?.full === 'Gina Mancato');
    expect(ginaRows.map((r) => r.seat)).toEqual(['At Large', 'Delaware Twp']);
  });

  it('parses York, Fayette, and Crawford Clarity XML cleanly and excludes State Committee', () => {
    const yorkXml = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/11/2026 3:00:00 PM EDT</Timestamp>
  <ElectionName>2026 General Primary</ElectionName>
  <ElectionDate>5/19/2026</ElectionDate>
  <Contest text="Member of the Democratic State Committee 4 Year Term" voteFor="6" precinctsReporting="160" precinctsParticipating="160">
    <Choice text="AVERY STONE" party="DEM" totalVotes="5000" />
  </Contest>
  <Contest text="Carroll Township Democratic Committeeperson 4 Year Term" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="MORGAN REID" party="DEM" totalVotes="417" />
    <Choice text="Write-in (Total)" party="" totalVotes="6" />
  </Contest>
  <Contest text="York City 15 Republican Committeeperson 4 Year Term" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="TAYLOR COLE" party="REP" totalVotes="180" />
    <Choice text="Write-in (Total)" party="" totalVotes="4" />
  </Contest>
</ElectionResult>`;
    const york = parsePaClarityCountyCommitteeXml(
      'pa-york-county-committee',
      yorkXml,
      'https://results.enr.clarityelections.com/PA/York/126283/375422/reports/detailxml.zip',
      DAY,
    );
    expect(york.kind).toBe('ok');
    if (york.kind === 'ok') {
      expect(york.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Committeeperson', 'Carroll Township', 'Morgan Reid'],
        ['republican', 'Committeeperson', 'York City 15', 'Taylor Cole'],
      ]);
    }

    const fayetteXml = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>6/8/2026 1:00:00 PM EDT</Timestamp>
  <ElectionName>2026 Primary Election</ElectionName>
  <ElectionDate>5/19/2026</ElectionDate>
  <Contest text="Belle Vernon Borough Democratic Committeeman" voteFor="1" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="CASEY BROOKS" party="DEM" totalVotes="59" />
    <Choice text="Write-in" party="" totalVotes="1" />
  </Contest>
  <Contest text="Belle Vernon Borough Republican Committee Member" voteFor="3" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="JORDAN ELLIS" party="REP" totalVotes="34" />
    <Choice text="Write-in" party="" totalVotes="1" />
  </Contest>
</ElectionResult>`;
    const fayette = parsePaClarityCountyCommitteeXml(
      'pa-fayette-county-committee',
      fayetteXml,
      'https://results.enr.clarityelections.com/PA/Fayette/126353/374669/reports/detailxml.zip',
      DAY,
    );
    expect(fayette.kind).toBe('ok');
    if (fayette.kind === 'ok') {
      expect(fayette.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Committeeman', 'Belle Vernon Borough', 'Casey Brooks'],
        ['republican', 'County Committee Member', 'Belle Vernon Borough', 'Jordan Ellis'],
      ]);
    }

    const crawfordXml = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult>
  <Timestamp>8/14/2026 2:00:00 PM EDT</Timestamp>
  <ElectionName>2026 General Municipal Primary</ElectionName>
  <ElectionDate>5/19/2026</ElectionDate>
  <Contest text="LOCAL DEMOCRATIC COMMITTEEMAN for Cochranton Boro (DEM)" voteFor="1" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="RILEY QUINN" party="DEM" totalVotes="55" />
  </Contest>
  <Contest text="LOCAL REPUBLICAN COMMITTEEPEOPLE for Woodcock Twp (REP)" voteFor="2" precinctsReporting="1" precinctsParticipating="1">
    <Choice text="PARKER VANCE" party="REP" totalVotes="88" />
    <Choice text="SCATTERED - BLANK WRITE-IN" party="" totalVotes="3" />
  </Contest>
</ElectionResult>`;
    const crawford = parsePaClarityCountyCommitteeXml(
      'pa-crawford-county-committee',
      crawfordXml,
      'https://results.enr.clarityelections.com/PA/Crawford/126362/378478/reports/detailxml.zip',
      DAY,
    );
    expect(crawford.kind).toBe('ok');
    if (crawford.kind === 'ok') {
      expect(crawford.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
        ['democratic', 'Committeeman', 'Cochranton Boro', 'Riley Quinn'],
        ['republican', 'Committeeperson', 'Woodcock Twp', 'Parker Vance'],
      ]);
    }
  });

  it('parses Lackawanna ES&S certified fixture with vote percentage column and rejects unofficial', async () => {
    const text = await readFixtureText('pa-lackawanna-2026-certified-sample.txt');
    const lines = text.split('\n');
    const read = parsePaLackawannaLines(lines, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Committeeman', 'Archbald W-01 P-01', 'Michael Cleary'],
      ['democratic', 'Committeeman', 'Archbald W-01 P-02', 'Ryan Castellani'],
      ['democratic', 'Committeeman', 'Waverly Township W-00 P-00', 'Joseph Kosierowski'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-08');

    const unofficial = parsePaLackawannaLines(
      lines.map((l) => l.replace('CERTIFIED RESULTS', 'UNOFFICIAL RESULTS')),
      DAY,
    );
    expect(unofficial.kind).toBe('format');
  });

  it('parses Columbia two-column ES&S certified fixture filtering (WI) write-ins and splitTwoColumnPdfPages', async () => {
    const text = await readFixtureText('pa-columbia-2026-certified-2col-sample.txt');
    const read = parsePaColumbiaLines(text.split('\n'), DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(5);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['republican', 'Committeeperson', 'Berwick 1st Ward', 'John Wilmington'],
      ['republican', 'Committeeperson', 'Berwick 1st Ward', 'Teresa Kesler'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-04');

    const split = splitTwoColumnPdfPages([
      [
        { str: 'HEADER', x: 200, y: 740, width: 40 },
        { str: 'RIGHT', x: 340, y: 600, width: 40 },
        { str: 'LEFT', x: 24, y: 600, width: 40 },
      ],
    ]);
    expect(split).toEqual(['HEADER', 'LEFT', 'RIGHT']);
  });

  it('parses Warren Dominion official fixture with wrapped (Vote for 2) lines and rejects unofficial', async () => {
    const text = await readFixtureText('pa-warren-2026-official-sample.txt');
    const lines = text.split('\n');
    const read = parsePaWarrenLines(lines, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Warren Central', 'Deborah L Anderson'],
      ['democratic', 'Warren Central', 'Sally Eaton'],
      ['democratic', 'Warren North', 'Brinn See'],
      ['democratic', 'Warren North', 'Caitlin Webster'],
      ['republican', 'Warren Central', 'Will Champlin'],
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-08');

    const unofficial = parsePaWarrenLines(
      lines.map((l) => l.replace('Official Results', 'Unofficial Results')),
      DAY,
    );
    expect(unofficial.kind).toBe('format');
  });

  it('parses Greene CountySuite final results HTML fixture and rejects unofficial HTML', async () => {
    const html = await readFixtureText('pa-greene-2026-final-sample.html');
    const read = parsePaGreeneHtml(html, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Franklin North', 'Jason K. Hursey'],
      ['republican', 'Carmichaels B', 'David A. Antonini'],
      ['republican', 'Carmichaels B', 'Linda Antonini'],
    ]);

    const unofficial = parsePaGreeneHtml(html.replace('Final Results', 'Unofficial Results'), DAY);
    expect(unofficial.kind).toBe('format');
  });

  it('parses Washington, Indiana, Northumberland, Mifflin, Venango, Juniata, Montour, Bedford, Bradford, Wayne, Perry, and Clearfield cleanly', () => {
    const wash = parsePaWashingtonLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        '2026 General Primary',
        'May 19, 2026 Washington',
        'Election Summary - 06/01/2026 3:48 PM',
        'Dem PRECINCT COMMITTEE MAN AMWELL 2',
        'Vote For 1',
        'AVERY HOLLIS 88 50 38 0',
        'Write-In Totals 1 1 0 0',
      ],
      DAY,
    );
    expect(wash.kind).toBe('ok');
    if (wash.kind === 'ok') {
      expect(wash.rows[0]?.officeTitle).toBe('Committeeman');
      expect(wash.rows[0]?.holder?.full).toBe('Avery Hollis');
    }

    const indiana = parsePaIndianaLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        '2026 General Primary Election',
        'May 19, 2026 Indiana County',
        'Election Summary - 06/03/2026 12:08 PM',
        'REP REP COUNTY COMM BLAIRSVILLE #1',
        'Vote For 2',
        'MORGAN CHEN 112 90 22 0',
        'Write-In Totals 2 2 0 0',
      ],
      DAY,
    );
    expect(indiana.kind).toBe('ok');
    if (indiana.kind === 'ok') expect(indiana.rows[0]?.party).toBe('republican');

    const north = parsePaNorthumberlandLines(
      [
        'Summary Results Report OFFICIAL REPORTS',
        'GENERAL PRIMARY ELECTION',
        'May 19, 2026 Northumberland',
        'Election Summary - 06/02/2026 08:32 AM',
        'DEM Committeeperson - Female Coal Township 1',
        'Vote For 1',
        'TAYLOR KIM 77 50 27 0',
        'Write-In Totals 1 1 0 0',
        'REP County Committeeperson Watsontown Borough 1',
        'Vote For 2',
        'JORDAN VEGA 91 80 11 0',
        'Write-In Totals 0 0 0 0',
      ],
      DAY,
    );
    expect(north.kind).toBe('ok');
    if (north.kind === 'ok') {
      expect(north.rows.map((r) => [r.party, r.officeTitle])).toEqual([
        ['democratic', 'Committeewoman'],
        ['republican', 'Committeeperson'],
      ]);
    }

    const mifflin = parsePaMifflinLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        'General Primary Election',
        'May 19, 2026 MIFFLIN COUNTY, PENNSYLVANIA',
        'Election Summary - 06/04/2026 07:58AM',
        'REP REPRESENTATIVE OF THE REPUBLICAN PRECINCT COMMITTEE UNION TOWNSHIP',
        'Vote For 2',
        'CASEY ROWAN 145 120 25 0',
        'Write-In Totals 2 2 0 0',
      ],
      DAY,
    );
    expect(mifflin.kind).toBe('ok');

    const venango = parsePaVenangoLines(
      [
        'Election Summary Report - w/Write-in Names OFFICIAL RESULTS',
        'Venango County General Primary 2026',
        'May 19, 2026 Venango County',
        'Election Summary Report - w/Write-in Names - 06/01/2026 9:24 AM',
        'DEM Committee Man Franklin 1',
        'Vote For 1',
        'QUINN BENNETT 131 99.24% 56 75 0 0',
        'Write-In Totals 1 0.76% 0 1 0 0',
      ],
      DAY,
    );
    expect(venango.kind).toBe('ok');

    const juniata = parsePaJuniataLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        'General Primary Election',
        'May 19, 2026 Juniata County',
        'Election Summary - 06/05/2026 10:00 AM',
        'REP TUSCARORA TOWNSHIP/E. WATERFORD DISTRICT REPUBLICAN COMMITTEEPERSON',
        'Vote For 2',
        'PARKER BROOKS 64 55 9 0',
        'Write-In Totals 1 1 0 0',
      ],
      DAY,
    );
    expect(juniata.kind).toBe('ok');

    const montour = parsePaMontourLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        'General Primary Election',
        'May 19, 2026 Montour County',
        'Election Summary - 05/27/2026 11:00 AM',
        'DEM COMMITTEEWOMAN ANTHONY TOWNSHIP',
        'Vote For 1',
        'SAGE HOLLOWAY 49 30 19 0',
        'Write-In Totals 0 0 0 0',
      ],
      DAY,
    );
    expect(montour.kind).toBe('ok');

    const bedford = parsePaBedfordLines(
      [
        'Page: 1 of 26 5/22/2026 2:01:58 PM',
        'Election Summary Report',
        'Bedford County',
        'May 19, 2026',
        'Offiicial Canvass',
        'Member of the Democratic County Committee Bedford Boro East Ward (DEM)',
        '(Vote for 2)',
        'RILEY FINCH DEM 37 45 0 82',
        'Write-in 2 0 0 2',
        'Total Votes 39 45 0 84',
      ],
      DAY,
    );
    expect(bedford.kind).toBe('ok');

    const bradford = parsePaBradfordLines(
      [
        'Election Summary Report',
        'Date: 5/26/2026',
        'BRADFORD COUNTY, PENNSYLVANIA',
        'MAY 19, 2026',
        'FINAL RESULTS',
        'DEMOCRATIC COMMITTEE - ALBANY TOWNSHIP',
        '(DEMOCRATIC)',
        'Vote For 2',
        'DREW CARTER 40 95.24%',
        'Write-in 2 4.76%',
      ],
      DAY,
    );
    expect(bradford.kind).toBe('ok');

    const wayne = parsePaWayneLines(
      [
        'Statement of Votes Cast by Geography Page: 1 of 11',
        'WAYNE COUNTY, MAY 19, 2026 GENERAL PRIMARY, May 19, 2026 2026-05-21',
        '35 precincts reported out of 35 total',
        'MEMBER OF DEMOCRATIC COUNTY COMMITTEE FEMALE - BERLIN TOWNSHIP #2 (DEMOCR) (Vote for 1)',
        'LAUREN MERCER 61 100.00% 25 36 0',
        'Write-in 0 0.00% 0 0 0',
        'Total 61 100.00% 25 36 0',
      ],
      DAY,
    );
    expect(wayne.kind).toBe('ok');
    if (wayne.kind === 'ok') expect(wayne.rows[0]?.officeTitle).toBe('Committeewoman');

    const perry = parsePaPerryLines(
      [
        'Statement of Votes Cast by Geography Page: 1 of 7',
        'Perry County, PA, PA_Perry_2026P, May 19, 2026 2026-06-02',
        '31 precincts reported out of 31 total',
        'Democratic County Committee Centre (DEM) (Vote for 2)',
        'BRETNI LENTZ 99 37 61 1',
        'Write-In1 10 4 6 0',
        'Write-In2 0 0 0 0',
        'Total 109 41 67 1',
      ],
      DAY,
    );
    expect(perry.kind).toBe('ok');

    const precincts = Array.from(
      { length: 10 },
      (_, idx) => `<p>Township ${String(idx + 1)}</p>`,
    ).join('');
    const names = [
      'Avery Lin',
      'Jordan Vega',
      'Morgan Patel',
      'Casey Brooks',
      'Riley Morales',
      'Quinn Bennett',
      'Drew Carter',
      'Taylor Kim',
      'Parker Vance',
      'Sage Holloway',
    ]
      .map((n) => `<p>${n}</p>`)
      .join('');
    const clearfield = parsePaClearfieldHtml(
      `<html><head><title>Precinct Committee Members | Clearfield Dems</title></head><body><div id="comp-precincts">${precincts}</div><div id="comp-names">${names}</div></body></html>`,
      DAY,
    );
    expect(clearfield.kind).toBe('ok');
    if (clearfield.kind === 'ok') {
      expect(clearfield.rows).toHaveLength(10);
      expect(clearfield.counts.droppedContact).toBe(0);
    }
  });
});
