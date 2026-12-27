import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  classifyDirectoryRole,
  matchCanonicalRowOfficer,
} from '../../stages/local/directory-match.ts';
import type { DirectoryOfficeRecord } from '../../stages/local/directory-match.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import {
  TX_APPRAISAL_CAD_PAGES,
  TX_APPRAISAL_DIRECTORS,
  parseTxAppraisalCadPage,
} from './tx-appraisal-directors.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'tx-appraisal-directors');
const READ_DAY = '2026-12-27';

async function loadFixture(file: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, file));
  return new TextDecoder().decode(bytes);
}

function pageFor(county: string) {
  const found = TX_APPRAISAL_CAD_PAGES.find((p) => p.county === county);
  if (found === undefined) throw new Error(`missing page config for ${county}`);
  return found;
}

describe('tx-appraisal-directors CAD board page parser', () => {
  it('extracts elected-only directors across all 13 verified county CAD fixtures', async () => {
    const expectations: readonly (readonly [string, string, number, readonly (string | null)[]])[] =
      [
        ['Angelina', 'angelina.html', 3, [null, null, null]],
        ['Brazos', 'brazos.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Comal', 'comal.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Dallas', 'dallas.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Ector', 'ector.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Galveston', 'galveston.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Guadalupe', 'guadalupe.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Jefferson', 'jefferson.html', 3, [null, null, null]],
        // Johnson County Place 3 is explicitly Vacant on the live page; only Places 1 & 2 seat.
        ['Johnson', 'johnson.html', 2, ['Place 1', 'Place 2']],
        ['Kaufman', 'kaufman.html', 3, ['Place 1', 'Place 2', 'Place 3']],
        ['Nueces', 'nueces.html', 3, [null, null, null]],
        ['Orange', 'orange.html', 3, [null, null, null]],
        ['Tarrant', 'tarrant.html', 3, ['Place 1', 'Place 2', 'Place 3']],
      ];

    let totalRows = 0;
    for (const [county, file, expectedCount, expectedSeats] of expectations) {
      const html = await loadFixture(file);
      const parsed = parseTxAppraisalCadPage(pageFor(county), html, READ_DAY);
      expect(parsed.rows, county).toHaveLength(expectedCount);
      expect(
        parsed.rows.map((r) => r.seat),
        county,
      ).toEqual(expectedSeats);
      for (const row of parsed.rows) {
        expect(row.directory).toBe(TX_APPRAISAL_DIRECTORS.key);
        expect(row.unit.name).toBe(`${county} County`);
        expect(row.unit.kind).toBe('county');
        expect(row.officeTitle).toBe('Appraisal District Board of Directors');
        expect(row.selection).toBe('elected');
        expect(row.quote).not.toMatch(/@/);
      }
      totalRows += parsed.rows.length;
    }
    expect(totalRows).toBe(38);
  });

  it('never seats appointed directors, ex-officio assessors, vacancies, or Board Member-Elect entries', async () => {
    // Tarrant lists 3 Board Member-Elect entries and 6 appointed members alongside Places 1-3.
    const tarrant = parseTxAppraisalCadPage(
      pageFor('Tarrant'),
      await loadFixture('tarrant.html'),
      READ_DAY,
    );
    expect(tarrant.rows.map((r) => `${r.seat ?? ''}:${r.holder.full}`)).toEqual([
      'Place 1:Eric Morris',
      'Place 2:Callie Rigney',
      'Place 3:Matt Bryant',
    ]);
    // Comal lists 6 Appointed Directors (including Ex Officio) below At Large Elected Directors.
    const comal = parseTxAppraisalCadPage(
      pageFor('Comal'),
      await loadFixture('comal.html'),
      READ_DAY,
    );
    expect(comal.rows.map((r) => [r.seat, r.holder.full, r.termEnd])).toEqual([
      ['Place 1', 'Robert Johnson', '2026-12-31'],
      ['Place 2', 'Craig O’Neil', '2026-12-31'],
      ['Place 3', 'Robert Brown', '2026-12-31'],
    ]);
    // Guadalupe lists Appointed Directors (Places 4-9) and an Unofficial Election Results block.
    const guadalupe = parseTxAppraisalCadPage(
      pageFor('Guadalupe'),
      await loadFixture('guadalupe.html'),
      READ_DAY,
    );
    expect(guadalupe.rows.map((r) => [r.seat, r.holder.full, r.termEnd])).toEqual([
      ['Place 1', 'Pam Kifer', '2026-12-31'],
      ['Place 2', 'Peggy Herman', '2026-12-31'],
      ['Place 3', 'Charles O. Kelm', '2026-12-31'],
    ]);
    // Galveston marks Positions 1-3 with Term Expires: 2026 and excludes 2027/2029 appointees.
    const galveston = parseTxAppraisalCadPage(
      pageFor('Galveston'),
      await loadFixture('galveston.html'),
      READ_DAY,
    );
    expect(galveston.rows.map((r) => [r.seat, r.holder.full, r.termEnd])).toEqual([
      ['Place 1', 'Warren Clark', '2026-12-31'],
      ['Place 2', 'Kathy Preston', '2026-12-31'],
      ['Place 3', 'William Pate', '2026-12-31'],
    ]);
    // Johnson County skips Vacant cell and preserves explicit term start/end dates.
    const johnson = parseTxAppraisalCadPage(
      pageFor('Johnson'),
      await loadFixture('johnson.html'),
      READ_DAY,
    );
    expect(johnson.rows.map((r) => [r.seat, r.holder.full, r.termStart, r.termEnd])).toEqual([
      ['Place 1', 'Tina White', '2024-07-01', '2026-12-31'],
      ['Place 2', 'Chris Saunders', '2025-04-10', '2026-12-31'],
    ]);
  });

  it('gates Dallas November 2026 cancelled-election winners on termStart 2027-01-01', async () => {
    const dallas = parseTxAppraisalCadPage(
      pageFor('Dallas'),
      await loadFixture('dallas.html'),
      READ_DAY,
    );
    expect(dallas.rows.map((r) => [r.seat, r.holder.full, r.termStart, r.termEnd])).toEqual([
      ['Place 1', 'P. Wylie Burge', '2027-01-01', null],
      ['Place 2', 'Stephen H. Mitchell', '2027-01-01', null],
      ['Place 3', 'Ekambar Singirikonda', '2027-01-01', null],
    ]);
  });

  it('returns zero rows for an unmarked board page (Grayson County negative fixture)', async () => {
    const graysonHtml = await loadFixture('grayson.html');
    const parsed = parseTxAppraisalCadPage(
      {
        county: 'Grayson',
        url: 'https://graysonappraisal.org/board-members/',
        host: 'graysonappraisal.org',
        kind: 'brazos_table',
      },
      graysonHtml,
      READ_DAY,
    );
    expect(parsed.rows).toEqual([]);
  });

  it('routes Appraisal District Board of Directors rows onto board-of-review and never county-commission', () => {
    const role = classifyDirectoryRole(
      {
        office_title: 'Appraisal District Board of Directors',
        body_name: 'Galveston County Appraisal District Board of Directors',
        role: null,
        unit_kind: 'county',
      },
      'county',
      'TX',
    );
    expect(role).toBeNull();

    const unitOffices: readonly BodyOffice[] = [
      {
        slug: 'tx-galveston-county-appraisal-district-board-of-directors',
        officeTypeId: 'board-of-review',
        seats: 3,
        label: null,
        title: 'Galveston County Appraisal District Board of Directors',
      },
      {
        slug: 'tx-galveston-county-commissioner-precinct-1',
        officeTypeId: 'county-commission',
        seats: 1,
        label: 'Precinct 1',
        title: 'Galveston County Commissioner, Precinct 1',
      },
    ];
    const records = new Map<string, DirectoryOfficeRecord>([
      [
        'tx-galveston-county-appraisal-district-board-of-directors',
        { title: 'Galveston County Appraisal District Board of Directors', placeholder: false },
      ],
      [
        'tx-galveston-county-commissioner-precinct-1',
        { title: 'Galveston County Commissioner, Precinct 1', placeholder: false },
      ],
    ]);
    const placed = matchCanonicalRowOfficer({
      officeTitle: 'Appraisal District Board of Directors',
      seat: 'Place 2',
      unitName: 'Galveston County',
      unitOffices,
      records,
    });
    expect(placed).toEqual({
      slug: 'tx-galveston-county-appraisal-district-board-of-directors',
      seat: 'Place 2',
    });
  });
});
