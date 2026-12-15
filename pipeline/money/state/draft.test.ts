import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeProfile } from './__fixtures__/fake/zz-fake-adapter.ts';
import { draftDonorTable, draftEntityKey } from './draft.ts';
import { classify } from './rows.ts';
import type { StateContributionRow, StateSpendingRow } from './types.ts';

const DRAFT_DIR = join(import.meta.dirname, '__fixtures__', 'draft');

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DRAFT_DIR, name), 'utf8'));
}

function draftContributions(): StateContributionRow[] {
  return readFixture('zz-contributions.json') as StateContributionRow[];
}

function draftSpending(): StateSpendingRow[] {
  return readFixture('zz-spending.json') as StateSpendingRow[];
}

function draftOfFixture() {
  const profile = fakeProfile('ZX');
  const { rows } = classify(draftContributions(), profile);
  return draftDonorTable({
    state: 'ZX',
    profile,
    rows,
    spending: draftSpending(),
  });
}

describe('draftEntityKey', () => {
  it("drops legal and PAC words and the state's name", () => {
    const keys = [
      'Washington Fixture Assn PAC',
      'WA FIXTURE ASSOCIATION',
      'Fixture Association, Inc.',
    ].map((spelling) => draftEntityKey(spelling, 'WA', ['WASHINGTON']));
    expect(keys).toEqual(['FIXTURE ASSN', 'FIXTURE ASSN', 'FIXTURE ASSN']);
  });

  it('reads & as a space, folds accents and drops a state name of several words where its words stand together', () => {
    expect(draftEntityKey('Fixturé & Sons Co.', 'ZX', [])).toBe('FIXTURE SONS');
    expect(draftEntityKey('North Fixture Carolina Fund', 'NC', ['NORTH CAROLINA'])).toBe(
      'NORTH FIXTURE CAROLINA',
    );
    expect(draftEntityKey('North Carolina Fixture Fund', 'NC', ['NORTH CAROLINA'])).toBe('FIXTURE');
  });

  it('keys a spelling of dropped words only by its cleaned words', () => {
    expect(draftEntityKey('The Committee, Inc.', 'ZX', [])).toBe('THE COMMITTEE INC');
  });
});

describe('draftDonorTable', () => {
  it('spellings merge by the draft key and organisations are listed by dollars until half is covered', () => {
    const table = draftOfFixture();
    expect(table.organisationCents).toBe(1_200_000);
    expect(table.coveredCents).toBe(850_000);
    expect(table.proposed.map((d) => [d.key, d.name, d.cents, d.rows, d.filers])).toEqual([
      ['state:ZX:fixture-builders-assn', 'FIXTURE BUILDERS ASSN', 500_000, 2, 1],
      ['state:ZX:fixture-nurses-union', 'FIXTURE NURSES UNION', 350_000, 2, 1],
    ]);
    expect(table.proposed[0]?.spellings).toEqual([
      { spelling: 'FIXTURE BUILDERS ASSN', cents: 400_000, rows: 1 },
      { spelling: 'Fixture Builders Association, Inc.', cents: 100_000, rows: 1 },
    ]);
    expect(table.proposed[0]?.recipients).toEqual([{ filerId: 'ZX-F-1', cents: 500_000, rows: 2 }]);
    expect(table.remaining).toEqual([
      { key: 'FIXTURE ENERGY', cents: 200_000, rows: 1, spellings: 1 },
      { key: 'FIXTURE TRIBE', cents: 150_000, rows: 1, spellings: 1 },
    ]);
  });

  it('party and caucus organisations and spending sponsors are listed apart', () => {
    const table = draftOfFixture();
    expect(table.partyCaucus.map((d) => [d.key, d.name, d.cents])).toEqual([
      ['state:ZX:fixture-county-party', 'FIXTURE COUNTY PARTY', 70_000],
    ]);
    expect(table.sponsors).toEqual([
      {
        key: 'FIXTURE VOTERS',
        name: 'FIXTURE VOTERS PAC',
        spellings: ['FIXTURE VOTERS PAC', 'Fixture Voters PAC'],
        supportCents: 200_000,
        opposeCents: 50_000,
      },
    ]);
    const organisationKeys = [
      ...table.proposed.map((d) => d.name),
      ...table.remaining.map((d) => d.key),
    ];
    expect(organisationKeys.some((key) => key.includes('PARTY') || key.includes('VOTERS'))).toBe(
      false,
    );
  });

  it('the key that reaches half exactly is the last proposed, and a repeated slug gains -2', () => {
    const profile = fakeProfile('ZX');
    const row = (
      organisationName: string,
      amountCents: number,
      contributorClass = 'ORG',
    ): StateContributionRow => ({
      filerId: 'ZX-F-1',
      reportId: 'ZX-R-1',
      date: '2026-01-01',
      amountCents,
      contributorClass,
      organisationName,
      industryKey: null,
      contributorsCapped: null,
    });
    const { rows } = classify(
      [
        row('Fixture Other', 600_000),
        row('Fixture Group', 300_000),
        row('Fixture Third', 300_000),
        // A party organisation whose name has the slug of a proposed organisation.
        row('FIXTURE GROUP', 50_000, 'PTY'),
      ],
      profile,
    );
    const table = draftDonorTable({ state: 'ZX', profile, rows, spending: [] });
    expect(table.proposed.map((d) => d.key)).toEqual(['state:ZX:fixture-other']);
    expect(table.coveredCents).toBe(600_000);
    expect(table.remaining.map((d) => d.key)).toEqual(['FIXTURE GROUP', 'FIXTURE THIRD']);
    const lower = draftDonorTable({
      state: 'ZX',
      profile,
      rows: rows.map((r) =>
        r.organisationName === 'Fixture Other' ? { ...r, amountCents: 1 } : r,
      ),
      spending: [],
    });
    // 300,000 of 600,001 does not reach half, so the next key, which crosses it, is proposed too.
    expect(lower.proposed.map((d) => d.key)).toEqual([
      'state:ZX:fixture-group',
      'state:ZX:fixture-third',
    ]);
    expect(lower.partyCaucus.map((d) => d.key)).toEqual(['state:ZX:fixture-group-2']);
  });

  it('no organisational money proposes nothing', () => {
    const profile = fakeProfile('ZX');
    const table = draftDonorTable({ state: 'ZX', profile, rows: [], spending: [] });
    expect(table).toEqual({
      proposed: [],
      remaining: [],
      partyCaucus: [],
      sponsors: [],
      organisationCents: 0,
      coveredCents: 0,
    });
  });
});
