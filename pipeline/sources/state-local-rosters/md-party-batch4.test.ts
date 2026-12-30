import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context } from '../../__fixtures__/s09/zz-s09.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES,
  MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES,
  SOURCE_IDS,
  parseMdManualCentralCommittees,
  readMdManualDemocraticCentralCommittees,
  readMdManualRepublicanCentralCommittees,
} from './md-party-batch4.ts';

function buildManualHtml(party: 'Democratic' | 'Republican'): string {
  const fillerCounties = [
    'ALLEGANY COUNTY',
    'ANNE ARUNDEL COUNTY',
    'BALTIMORE CITY',
    'BALTIMORE COUNTY',
    'CALVERT COUNTY',
    'CAROLINE COUNTY',
    'CARROLL COUNTY',
    'CECIL COUNTY',
    'CHARLES COUNTY',
    'DORCHESTER COUNTY',
    'FREDERICK COUNTY',
    'GARRETT COUNTY',
    'HARFORD COUNTY',
    'HOWARD COUNTY',
    'KENT COUNTY',
    'MONTGOMERY COUNTY',
    "PRINCE GEORGE'S COUNTY",
    "QUEEN ANNE'S COUNTY",
    "ST. MARY'S COUNTY",
    'SOMERSET COUNTY',
    'TALBOT COUNTY',
    'WASHINGTON COUNTY',
    'WICOMICO COUNTY',
    'WORCESTER COUNTY',
  ];

  const sections = fillerCounties.map((name) => {
    if (name === 'ALLEGANY COUNTY') {
      return `
        <h2 class="smaller-h2">${name} ${party.toUpperCase()} CENTRAL COMMITTEE</h2>
        <p>Elected by voters to 4-year terms: Jordan Example, Chair (chosen by Committee), 2026; Morgan Sample; Avery Fixture; vacancy. Terms expire 2030.</p>
        <p>P. O. Box 123, Cumberland, MD 21501 (301) 555-0100 e-mail: chair@example.org</p>
        <div class="section-divider"></div>`;
    }
    if (name === 'HOWARD COUNTY') {
      return `
        <h2 class="smaller-h2">${name} ${party.toUpperCase()} CENTRAL COMMITTEE</h2>
        <p>Elected by voters to 4-year terms: District 9A: Casey Placeholder<br />Devon Splitname; District 9B: At Large Riley Mockname. Terms expire 2030.</p>
        <div class="section-divider"></div>`;
    }
    if (name === 'MONTGOMERY COUNTY' || name === 'BALTIMORE COUNTY' || name === 'CARROLL COUNTY') {
      return `
        <h2 class="smaller-h2">${name} ${party.toUpperCase()} CENTRAL COMMITTEE</h2>
        <p>Elected by voters to 4-year terms: Taylor Testperson. Terms expire 2030.</p>
        <div class="section-divider"></div>`;
    }
    return `
      <h2 class="smaller-h2">${name} ${party.toUpperCase()} CENTRAL COMMITTEE</h2>
      <p>Elected by voters to 4-year terms: vacant. Terms expire 2026.</p>
      <div class="section-divider"></div>`;
  });

  return `<!doctype html><html><head><title>${party} Party - Local Central Committees, Maryland</title></head><body>${sections.join('\n')}</body></html>`;
}

describe('Maryland Manual Central Committees batch4', () => {
  it('exports both MD Manual source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES.key,
      MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES.key,
    ]);
  });

  it('parses sitting 2030-term members, excludes single-county wave counties, and strips contact paragraphs', () => {
    const dem = parseMdManualCentralCommittees(
      buildManualHtml('Democratic'),
      'democratic',
      '2026-12-23',
    );
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;

    const units = new Set(dem.rows.map((r) => r.unit.name));
    expect(units.has('Allegany County Democratic Party')).toBe(true);
    expect(units.has('Howard County Democratic Party')).toBe(true);
    expect(units.has('Baltimore County Democratic Party')).toBe(true);
    // Excluded to avoid collision with Wave 13/14 single-county adapters
    expect(units.has('Montgomery County Democratic Party')).toBe(false);
    expect(units.has('Carroll County Democratic Party')).toBe(false);

    const allegany = dem.rows.filter((r) => r.unit.name === 'Allegany County Democratic Party');
    expect(allegany.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Morgan Sample', null],
      ['Avery Fixture', null],
      ['Jordan Example', 'Chair'],
    ]);
    const howard = dem.rows.filter((r) => r.unit.name === 'Howard County Democratic Party');
    expect(howard.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 9A', 'Casey Placeholder'],
      ['District 9A', 'Devon Splitname'],
      ['District 9B', 'Riley Mockname'],
    ]);

    expect(dem.counts.droppedContact).toBe(0);
    for (const r of dem.rows) {
      expect(r.termEnd).toBe('2030');
      expect(r.quote).not.toMatch(/Box 123|555-0100|@example/u);
      expect(looksPersonal(r.quote)).toBe(false);
    }

    const rep = parseMdManualCentralCommittees(
      buildManualHtml('Republican'),
      'republican',
      '2026-12-23',
    );
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    const repUnits = new Set(rep.rows.map((r) => r.unit.name));
    expect(repUnits.has('Montgomery County Republican Party')).toBe(true);
    expect(repUnits.has('Baltimore County Republican Party')).toBe(false);
    expect(repUnits.has('Carroll County Republican Party')).toBe(false);
  });

  it('fails closed on period drift or HTTP 403 without bucket writes', async () => {
    expect(
      parseMdManualCentralCommittees(buildManualHtml('Democratic'), 'democratic', '2031-02-01')
        .kind,
    ).toBe('format');

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
      download: () => Promise.resolve({ kind: 'challenge', status: 403 }),
      stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    };
    const ctx = s09Context(bucket, fetcher, { now: '2026-12-23T03:00:00.000Z' });
    expect((await readMdManualDemocraticCentralCommittees(ctx)).kind).toBe('refused');
    expect((await readMdManualRepublicanCentralCommittees(ctx)).kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);
  });
});
