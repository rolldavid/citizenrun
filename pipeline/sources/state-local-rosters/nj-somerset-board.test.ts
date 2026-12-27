import { afterEach, describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE,
  NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE,
  NJ_SOMERSET_BOARD_SOURCES,
  SOMERSET_DEM_URL,
  SOMERSET_REP_URL,
  parseSomersetBoardHtmlDetailed,
  readNjSomersetBoardDemocraticCommittee,
  readNjSomersetBoardRepublicanCommittee,
} from './nj-somerset-board.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-27';

// Builds a synthetic Somerset Board HTML page with the exact 21 municipalities, 267 districts,
// 534 seats, County Chair header table, and residential address column to verify strict PII drop.
function makeSomersetHtml(
  party: 'Democratic' | 'Republican',
  updatedRaw: string,
  vacantCount: number,
): string {
  const municipalities: readonly [string, number][] = [
    ['Bedminster Township', 9],
    ['Bernards Township', 24],
    ['Borough of Bernardsville', 7],
    ['Borough of Bound Brook', 7],
    ['Branchburg Township', 14],
    ['Bridgewater Township', 36],
    ['Borough of Far Hills', 1],
    ['Franklin Township', 51],
    ['Green Brook Township', 6],
    ['Hillsborough Township', 33],
    ['Borough of Manville', 7],
    ['Borough of Millstone', 1],
    ['Montgomery Township', 19],
    ['Borough of North Plainfield', 12],
    ['Borough of Peapack-Gladstone', 2],
    ['Borough of Raritan', 5],
    ['Borough of Rocky Hill', 1],
    ['Borough of Somerville', 8],
    ['Borough of South Bound Brook', 3],
    ['Warren Township', 14],
    ['Borough of Watchung', 7],
  ];
  // 9+24+7+7+14+36+1+51+6+33+7+1+19+12+2+5+1+8+3+14+7 = 267 districts -> 534 seats.
  const tables: string[] = [
    `<table><caption>Somerset County Chair</caption><tr><th>Name</th><th>Address</th></tr><tr><td>Alex Chair</td><td>10 Private Chair Rd, Somerville NJ 08876</td></tr></table>`,
  ];
  let seatIdx = 0;
  let vacantLeft = vacantCount;
  for (const [muni, districts] of municipalities) {
    const trs: string[] = ['<tr><th>District</th><th>Name</th><th>Address</th></tr>'];
    for (let d = 1; d <= districts; d++) {
      for (let slot = 1; slot <= 2; slot++) {
        seatIdx += 1;
        if (vacantLeft > 0) {
          vacantLeft -= 1;
          if (muni === 'Borough of Millstone') {
            trs.push(`<tr><td>${String(d)}</td></tr>`);
          } else {
            trs.push(`<tr><td>${String(d)}</td><td></td><td></td></tr>`);
          }
        } else {
          const alpha =
            String.fromCharCode(65 + Math.floor(seatIdx / 26)) +
            String.fromCharCode(97 + (seatIdx % 26));
          const name = `Member${alpha} Sample${alpha}`;
          trs.push(
            `<tr><td>${String(d)}</td><td>${name}</td><td>${String(seatIdx)} Secret Home Ave, Somerville NJ 08876</td></tr>`,
          );
        }
      }
    }
    tables.push(`<table><caption>${muni}</caption>${trs.join('')}</table>`);
  }
  return `<!doctype html><html><head><title>Somerset County Votes: ${party} County Committee</title></head><body><h2>${party} County Committee</h2>${tables.join('')}<p>Last updated: ${updatedRaw}.</p></body></html>`;
}

afterEach(removeStateDirs);

describe('Somerset County NJ Board of Elections county committee reader', () => {
  it('registers both board sources in data/sources.yaml', async () => {
    const sources = await loadSources();
    expect(NJ_SOMERSET_BOARD_SOURCES).toHaveLength(2);
    expect(sources.find((s) => s.id === NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE.key)).toMatchObject({
      state: 'NJ',
      url: SOMERSET_DEM_URL,
      cadence: 'weekly',
    });
    expect(sources.find((s) => s.id === NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE.key)).toMatchObject({
      state: 'NJ',
      url: SOMERSET_REP_URL,
      cadence: 'weekly',
    });
  });

  it('parses all 534 seats per party including 118 R / 150 D dated vacant seats while dropping every home address', () => {
    const repHtml = makeSomersetHtml('Republican', '20 November 2026', 118);
    const rep = parseSomersetBoardHtmlDetailed(repHtml, 'republican', DAY);
    expect(rep.read.kind).toBe('ok');
    expect(rep.summary).toMatchObject({
      asOf: '2026-11-20',
      municipalities: 21,
      districts: 267,
      totalSeats: 534,
      filledSeats: 416,
      vacantSeats: 118,
    });
    if (rep.read.kind === 'ok') {
      expect(rep.read.rows).toHaveLength(534);
      expect(rep.read.counts.holders).toBe(416);
      expect(rep.read.rows.filter((r) => r.holder === null)).toHaveLength(118);
      for (const row of rep.read.rows) {
        expect(rowCarriesContact(row)).toBe(false);
        expect(row.asOf).toBe('2026-11-20');
      }
      const dumped = JSON.stringify(rep.read.rows);
      expect(dumped).not.toContain('Secret Home Ave');
      expect(dumped).not.toContain('08876');
      expect(dumped).not.toContain('Alex Chair');
    }

    const demHtml = makeSomersetHtml('Democratic', '3 November 2026', 150);
    const dem = parseSomersetBoardHtmlDetailed(demHtml, 'democratic', DAY);
    expect(dem.read.kind).toBe('ok');
    expect(dem.summary).toMatchObject({
      asOf: '2026-11-03',
      municipalities: 21,
      districts: 267,
      totalSeats: 534,
      filledSeats: 384,
      vacantSeats: 150,
    });
    if (dem.read.kind === 'ok') {
      expect(dem.read.rows).toHaveLength(534);
      expect(dem.read.counts.holders).toBe(384);
      expect(dem.read.rows.filter((r) => r.holder === null)).toHaveLength(150);
    }
  });

  it('streams transiently without caching raw HTML containing home addresses in the bucket', async () => {
    const repHtml = makeSomersetHtml('Republican', '20 November 2026', 118);
    const demHtml = makeSomersetHtml('Democratic', '3 November 2026', 150);
    const { bucket, fetcher } = await makeFetcher({
      handler(_req, target) {
        if (target.pathname === '/robots.txt') return robotsAnswer(target);
        if (target.pathname === '/Rcom.html') {
          return { status: 200, headers: { 'content-type': 'text/html' }, body: repHtml };
        }
        if (target.pathname === '/Dcom.html') {
          return { status: 200, headers: { 'content-type': 'text/html' }, body: demHtml };
        }
        return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
      },
    });
    try {
      const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${DAY}T12:00:00.000Z`) });
      const repRead = await readNjSomersetBoardRepublicanCommittee(ctx);
      const demRead = await readNjSomersetBoardDemocraticCommittee(ctx);
      expect(repRead.kind).toBe('ok');
      expect(demRead.kind).toBe('ok');
      // Transient streaming ensures zero cached HTML bodies containing home addresses enter the bucket.
      const cachedKeys: string[] = [];
      for await (const obj of bucket.list('')) {
        if (!obj.key.includes('robots')) cachedKeys.push(obj.key);
      }
      expect(cachedKeys).toEqual([]);
      expect(JSON.stringify(repRead)).not.toContain('Secret Home Ave');
      expect(JSON.stringify(demRead)).not.toContain('Secret Home Ave');
    } finally {
      await fetcher.close();
    }
  });
});
