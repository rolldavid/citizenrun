import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES,
  SOURCE_IDS,
  paPrimaryBatch22Period,
  parseBlairPaCommitteeLines,
  parseBucksPaCommitteeLines,
  parseLebanonPaCommitteeLines,
  parseLycomingPaCommitteeLines,
  parseMonroePaCommitteeHtml,
} from './county-primary-party-batch22-pa.ts';

const DAY = '2026-12-23';

describe('county-primary-party-batch22-pa', () => {
  it('registers all PA source ids with unique URLs and zero Clarity hosts', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
    for (const s of COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES) {
      expect(s.hosts.some((h) => h.includes('clarityelections'))).toBe(false);
    }
    expect(paPrimaryBatch22Period('2026-06-01')).toBe(true);
    expect(paPrimaryBatch22Period('2026-05-19')).toBe(false);
    expect(paPrimaryBatch22Period('2030-06-01')).toBe(false);
  });

  it('parses Bucks County PA certified final primary PDF lines and rejects unofficial', () => {
    const lines = [
      'Statement of Votes Cast by Geography Page: 1 of 86',
      'Jurisdiction Wide, Gen Pri 5/26 Final, May 19, 2026 2026-06-09',
      'DEMOCRATIC STATE COMMITTEE (Dem) (Vote for 1)',
      'Jordan Vance 5200 2200 2990 10',
      'Write-in 12 8 4 0',
      'Total 5212 2208 2994 10',
      'OAKWOOD TOWNSHIP EAST COMMITTEEPERSON (Dem) (Vote for 2)',
      'Avery Mercer 320 120 199 1',
      'Morgan Ellis 280 100 180 0',
      'Write-in 4 2 2 0',
      'Total 604 222 381 1',
      'OAKWOOD TOWNSHIP EAST COMMITTEEMAN (Rep) (Vote for 1)',
      'Write-in 18 10 8 0',
      'Total 18 10 8 0',
      'OAKWOOD TOWNSHIP WEST COMMITTEEWOMAN (Rep) (Vote for 1)',
      'Taylor Finch 290 180 110 0',
      'Write-in 7 4 3 0',
      'Total 297 184 113 0',
    ];
    const read = parseBucksPaCommitteeLines(lines, 'https://www.buckscounty.gov/doc', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Committeeperson', 'Oakwood Township East', 'Avery Mercer'],
      ['democratic', 'Committeeperson', 'Oakwood Township East', 'Morgan Ellis'],
      ['republican', 'Committeewoman', 'Oakwood Township West', 'Taylor Finch'],
      ['democratic', 'State Committee Member', 'Bucks County', 'Jordan Vance'],
    ]);
    const unoff = parseBucksPaCommitteeLines(
      ['UNOFFICIAL RESULTS Gen Pri 5/26 Final, May 19, 2026', ...lines.slice(2)],
      'https://www.buckscounty.gov/doc',
      DAY,
    );
    expect(unoff.kind).toBe('format');
  });

  it('parses Lycoming County PA official primary PDF lines and excludes write-in beaten candidates', () => {
    const lines = [
      'Official Results Page: 1 of 28',
      'May 19, 2026 General Primary 2026-05-26',
      'Lycoming County 14:29:19',
      'Pine Creek Dem Committee (F) (Dem) (Vote for 1), 100 registered voters',
      'Casey Rowan 75 94.94% 40 35 0',
      'Write-in 4 5.06% 3 1 0',
      'Total 79 100.00% 43 36 0',
      'Pine Creek Rep Committee (M) (Rep) (Vote for 1), 250 registered voters',
      'Quinn Calder 22 37.93% 20 2 0',
      'Write-in 36 62.07% 36 0 0',
      'Total 58 100.00% 56 2 0',
      'Oak Ridge Rep Committee (M) (Rep) (Vote for 1), 300 registered voters',
      'Riley Hollis 156 99.36% 144 12 0',
      'Write-in 1 0.64% 1 0 0',
      'Total 157 100.00% 145 12 0',
    ];
    const read = parseLycomingPaCommitteeLines(
      lines,
      'https://www.lycomingcountypa.gov/doc.pdf',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Committeewoman', 'Pine Creek', 'Casey Rowan'],
      ['republican', 'Committeeman', 'Oak Ridge', 'Riley Hollis'],
    ]);
  });

  it('parses Blair County PA official summary primary PDF lines', () => {
    const lines = [
      'Summary Results Report OFFICIAL RESULTS',
      'General Primary Election',
      'May 19, 2026 BLAIR COUNTY, PENNSYLVANIA',
      'DEM MEMBER OF DEMOCRATIC STATE COMMITTEE',
      'Vote For 1',
      'Parker Brooks 4,827 2,224 2,593 10',
      'Write-In Totals 40 25 15 0',
      'Total Votes Cast 4,867 2,249 2,608 10',
      'DEM DEMOCRATIC COUNTY COMMITTEE MAPLE 1-1',
      'Vote For 2',
      'Sage Holloway 45 20 25 0',
      'Write-In Totals 2 1 1 0',
      'Write-In: Scattered 2 1 1 0',
      'Total Votes Cast 47 21 26 0',
      'Election Summary - 06/02/2026',
    ];
    const read = parseBlairPaCommitteeLines(lines, 'https://www.blaircountypa.gov/doc.pdf', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['County Committee Member', 'Maple 1-1', 'Sage Holloway', '2026-06-02'],
      ['State Committee Member', 'Blair County', 'Parker Brooks', '2026-06-02'],
    ]);
  });

  it('parses Lebanon County PA official precinct summary primary PDF lines', () => {
    const lines = [
      'Precinct Summary Results Report Lebanon County Official Results',
      '2026l Primary May 19, 2026',
      '01E Cedar 1st Ward East',
      'DEM MEMBER OF DEMOCRATIC STATE COMMITTEE',
      'Vote For 2',
      'Drew Kendall 37 21 16 0',
      'DEM MEMBER OF DEMOCRATIC COUNTY COMMITTEE 01E Cedar 1st Ward East',
      'Vote For 3',
      'Robin Sterling 29 14 15 0',
      'Write-In Totals 2 2 0 0',
      'Not Assigned 2 2 0 0',
      'Overvotes 0 0 0 0',
      'Precinct Summary - 05/29/2026 2:43 PM 2 of 240',
    ];
    const read = parseLebanonPaCommitteeLines(
      lines,
      'https://www.lebanoncountypa.gov/doc.pdf',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.seat).toBe('01E Cedar 1st Ward East');
    expect(read.rows[0]?.holder?.full).toBe('Robin Sterling');
  });

  it('parses Monroe County PA official HTML committee tables and rejects unofficial', () => {
    const demHtml = `<!doctype html><html><body>
      <h2>2026 General Primary</h2><h3>Results are OFFICIAL</h3>
      <table class="table">
        <thead><tr><th colspan="3"><a href="./x">MEMBER OF DEMOCRATIC COUNTY COMMITTEE 01-1 Pine One</a></th></tr></thead>
        <tbody>
          <tr><td colspan="3">Vote for not more than 2 Candidates</td></tr>
          <tr><td><button><b>Avery Mercer</b></button></td><td>84</td><td>60%</td></tr>
          <tr><td><button><b>Write-in</b></button></td><td>3</td><td>2%</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const repHtml = `<!doctype html><html><body>
      <h2>2026 General Primary</h2><h3>Results are OFFICIAL</h3>
      <table class="table">
        <thead><tr><th colspan="3"><a href="./y">MEMBER OF REPUBLICAN COUNTY COMMITTEE 02-1 Birch Two</a></th></tr></thead>
        <tbody>
          <tr><td colspan="3">Vote for not more than 1 Candidates</td></tr>
          <tr><td><button><b>Dakota Wren</b></button></td><td>51</td><td>90%</td></tr>
          <tr><td><button><b>Write-in</b></button></td><td>5</td><td>10%</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const read = parseMonroePaCommitteeHtml(
      [
        {
          party: 'democratic',
          html: demHtml,
          url: 'https://agencies2.monroecountypa.gov/ElectionResults/Committee?party=Democratic&id=9',
        },
        {
          party: 'republican',
          html: repHtml,
          url: 'https://agencies2.monroecountypa.gov/ElectionResults/Committee?party=Republican&id=9',
        },
      ],
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '01-1 Pine One', 'Avery Mercer'],
      ['republican', '02-1 Birch Two', 'Dakota Wren'],
    ]);
    const unoff = parseMonroePaCommitteeHtml(
      [{ party: 'democratic', html: demHtml.replace('OFFICIAL', 'UNOFFICIAL'), url: 'https://x' }],
      DAY,
    );
    expect(unoff.kind).toBe('format');
  });
});
