import { describe, expect, it } from 'vitest';
import { fixtureParsedFiling } from '../../../testing/filings.ts';
import type { ContestElection, ParseContext, ParsedFiling } from '../../types.ts';
import { flParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { fullCheck } from './check-full.ts';

const office = {
  slug: 'fl-test-office',
  title: 'State Representative, District 1',
  jurisdictionKey: 'state:FL',
  districtKey: 'tiger:sldl:12001',
  officeTypeId: 'state-house',
  seats: 1,
  placeholder: false,
};
const election: ContestElection = {
  key: 'fixture-general',
  officeSlug: office.slug,
  date: '2026-11-03',
  kind: 'general',
  party: null,
};
const filing = fixtureParsedFiling(
  { election_date: election.date, party: 'democratic', office_text: office.title },
  { officeHint: office.slug },
);
function check(
  elections: ContestElection[],
  overrides: Partial<ParseContext> = {},
  rows: ParsedFiling[] = [filing],
) {
  return fullCheck(
    { rows, errors: 0, partyLabels: [], statusLabels: [] },
    { ...flParseContext, offices: [office], elections, ...overrides },
  );
}

describe('Florida local filing check', () => {
  it('requires an election for this office, date, kind and party', () => {
    const report = check([
      { ...election, officeSlug: 'another-office' },
      { ...election, date: '2028-11-07' },
      { ...election, kind: 'special' },
      { ...election, party: 'republican' },
    ]);
    expect(report).toMatchObject({
      placed: 1,
      missingElections: 1,
      unresolvedElections: 1,
      resolvedElections: 0,
    });
    expect(JSON.stringify(report)).not.toContain(filing.row.name);
  });

  it('prefers the filing party and permits a single nonpartisan fallback', () => {
    const same = { ...election, key: 'fixture-party', party: filing.row.party };
    expect(check([election, same]).resolvedElections).toBe(1);
    expect(check([election]).resolvedElections).toBe(1);
    expect(check([same, { ...same, key: 'duplicate' }, election])).toMatchObject({
      ambiguousElections: 1,
      resolvedElections: 0,
      unresolvedElections: 1,
    });
  });

  it('excludes a rejected row even if its hint and contest exist', () => {
    const invalid = { ...filing, row: { ...filing.row, source_url: 'invalid' } };
    expect(check([election], {}, [invalid])).toMatchObject({
      invalidRows: 1,
      unplaced: 1,
      resolvedElections: 0,
    });
  });

  it('leaves absent, foreign, placeholder and duplicate office hints unresolved', () => {
    for (const overrides of [
      { state: 'GA' },
      { offices: [] },
      { offices: [{ ...office, placeholder: true }] },
      { offices: [office, office] },
    ]) {
      expect(check([election], overrides)).toMatchObject({ unplaced: 1, resolvedElections: 0 });
    }
    expect(check([election], {}, [filing, { ...filing, officeHint: null }])).toMatchObject({
      rows: 2,
      placed: 1,
      unplaced: 1,
      resolvedElections: 1,
      unresolvedElections: 1,
    });
  });
});
