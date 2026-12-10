import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CongressMember } from '../sources/congress-terms.ts';
import {
  aliasName,
  buildMemberIndex,
  familyKey,
  isLink,
  knownPerson,
  loadDocumentAliases,
  matchCandidateFiling,
  matchEthicsName,
  matchMemberFiling,
  matchStateName,
  nameTokens,
  nicknameIndex,
  tokensAgree,
} from './documents-match.ts';
import type { KnownPerson, MemberIndex } from './documents-match.ts';
import {
  CANDIDATES,
  PAT_A,
  PAT_B,
  ROBERT,
  fixtureCongress,
  fixturePeople,
} from './__fixtures__/documents/zz-documents.ts';

const NICKNAMES = nicknameIndex([{ canonical: 'robert', alias: 'bob' }]);

function personFrom(key: string): KnownPerson | null {
  const people = fixturePeople();
  const name = people.nameOf(key);
  return name === null ? null : knownPerson(key, name, people.lastNameOf(key));
}

function index(members: Map<string, CongressMember> = fixtureCongress()): MemberIndex {
  return buildMemberIndex(members, personFrom);
}

function filing(over: Partial<Parameters<typeof matchMemberFiling>[0]> = {}) {
  return {
    stateDistrict: 'ZZ01',
    year: 2026,
    lastName: 'Fixtureson',
    firstName: 'Robert',
    ...over,
  };
}

describe('the name rules', () => {
  it("tokens follow PIPE-prior-office's rule and agreement needs two tokens and the same last token", () => {
    expect(nameTokens('José Q. Fixtureño Jr.')).toEqual(['JOSE', 'FIXTURENO']);
    expect(familyKey("O'Fixture-Smith III")).toBe('O FIXTURE SMITH');
    expect(tokensAgree(['ROBERT', 'FIXTURESON'], ['ROBERT', 'JAMES', 'FIXTURESON'])).toBe(true);
    expect(tokensAgree(['FIXTURESON'], ['ROBERT', 'FIXTURESON'])).toBe(false);
    expect(tokensAgree(['ROBERT', 'FIXTURESON'], ['FIXTURESON', 'ROBERT'])).toBe(false);
    expect(aliasName('  Casey  Fixturebrook ')).toBe('Casey Fixturebrook');
  });
});

describe('M1, Member filings', () => {
  it('a filing for CA12 links to the Member who held CA12 that year when the names agree', () => {
    // Redistricting: the Member held CA11 until 2023 and CA12 after; another Member held CA12 before.
    const members = new Map<string, CongressMember>([
      [
        'Z900001',
        {
          bioguide: 'Z900001',
          terms: [
            {
              type: 'rep',
              start: '2021-01-03',
              end: '2023-01-03',
              state: 'CA',
              district: 11,
              senateClass: null,
            },
            {
              type: 'rep',
              start: '2023-01-03',
              end: '2027-01-03',
              state: 'CA',
              district: 12,
              senateClass: null,
            },
          ],
        },
      ],
      [
        'Z900002',
        {
          bioguide: 'Z900002',
          terms: [
            {
              type: 'rep',
              start: '2021-01-03',
              end: '2023-01-02',
              state: 'CA',
              district: 12,
              senateClass: null,
            },
          ],
        },
      ],
    ]);
    const at = index(members);
    expect(matchMemberFiling(filing({ stateDistrict: 'CA12', year: 2024 }), at, NICKNAMES)).toEqual(
      {
        personKey: ROBERT,
        basis: 'state_district_name',
      },
    );
    // In 2021 CA12 was the other Member's seat, whose name does not agree: never the current seat.
    expect(matchMemberFiling(filing({ stateDistrict: 'CA12', year: 2021 }), at, NICKNAMES)).toEqual(
      {
        miss: 'name_disagrees',
      },
    );
    expect(
      isLink(matchMemberFiling(filing({ stateDistrict: 'CA11', year: 2021 }), at, NICKNAMES)),
    ).toBe(true);
  });

  it('a nickname agrees', () => {
    expect(matchMemberFiling(filing({ firstName: 'Bob' }), index(), NICKNAMES)).toEqual({
      personKey: ROBERT,
      basis: 'state_district_name',
    });
    expect(matchMemberFiling(filing({ firstName: 'Rob' }), index(), NICKNAMES)).toEqual({
      miss: 'name_disagrees',
    });
  });

  it('a family name that disagrees links nobody', () => {
    expect(matchMemberFiling(filing({ lastName: 'Fixturesen' }), index(), NICKNAMES)).toEqual({
      miss: 'name_disagrees',
    });
  });

  it('a filer who held no seat (an officer) links nobody and is counted', () => {
    expect(matchMemberFiling(filing({ stateDistrict: null }), index(), NICKNAMES)).toEqual({
      miss: 'no_seat',
    });
    expect(matchMemberFiling(filing({ stateDistrict: 'ZZ09' }), index(), NICKNAMES)).toEqual({
      miss: 'no_seat_holder',
    });
  });
});

describe('M2, candidate filings', () => {
  it('a candidate report links through a filing key', () => {
    const report = {
      stateDistrict: 'ZZ07',
      year: 2025,
      lastName: 'Fixturefield',
      firstName: 'Morgan',
    };
    // 2025 reaches the 2026 election, the next even year.
    expect(matchCandidateFiling(report, CANDIDATES, NICKNAMES)).toEqual({
      personKey: 'filing:fixture-zz-07-1',
      basis: 'filing_name',
    });
    expect(matchCandidateFiling({ ...report, year: 2023 }, CANDIDATES, NICKNAMES)).toEqual({
      miss: 'no_seat_holder',
    });
    expect(matchCandidateFiling({ ...report, firstName: 'Avery' }, CANDIDATES, NICKNAMES)).toEqual({
      miss: 'name_disagrees',
    });
  });
});

describe('M3, federal ethics names', () => {
  it('an ethics title name matching two Members links nobody', () => {
    const result = matchEthicsName('Pat Fixturedale', 'rep', '2026-06-01', index());
    expect(isLink(result)).toBe(false);
    expect('miss' in result ? result.miss : null).toBe('ambiguous');
    expect('miss' in result ? result.candidates?.map((p) => p.personKey).sort() : []).toEqual(
      [PAT_A, PAT_B].sort(),
    );
    expect(matchEthicsName('Robert Fixtureson', 'rep', '2026-06-01', index())).toEqual({
      personKey: ROBERT,
      basis: 'title_name',
    });
    // Serving on the publication date, in the chamber.
    expect(matchEthicsName('Robert Fixtureson', 'rep', '2020-06-01', index())).toEqual({
      miss: 'no_member',
    });
    expect(matchEthicsName('Robert Fixtureson', 'sen', '2026-06-01', index())).toEqual({
      miss: 'no_member',
    });
    expect(matchEthicsName('Robert Fixtureson', 'rep', null, index())).toEqual({ miss: 'no_date' });
  });
});

describe('M4, state names', () => {
  it('a state name links only through a reviewed alias and otherwise is proposed', () => {
    const pool = [personFrom('openstates:ocd-person/00000000-0000-4000-8000-000000000009')].filter(
      (p): p is KnownPerson => p !== null,
    );
    const aliases = [{ source_name: 'Casey Fixturebrook', person: 'openstates:fixture-1' }];
    expect(matchStateName('Casey  Fixturebrook', aliases, pool)).toEqual({
      personKey: 'openstates:fixture-1',
      basis: 'reviewed_alias',
    });
    const proposed = matchStateName('Drew Fixturemont', aliases, pool);
    expect(isLink(proposed)).toBe(false);
    expect('candidates' in proposed ? proposed.candidates.map((p) => p.personKey) : []).toEqual([
      'openstates:ocd-person/00000000-0000-4000-8000-000000000009',
    ]);
    // A name that agrees with nobody is counted only.
    expect(matchStateName('Fixture Treasurer', aliases, pool)).toEqual({ miss: 'no_alias' });
  });

  it('the alias file is read from data/records/aliases/<ST>.yaml and never names a filing key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aliases-'));
    try {
      mkdirSync(join(dir, 'records', 'aliases'), { recursive: true });
      writeFileSync(
        join(dir, 'records', 'aliases', 'ZZ.yaml'),
        "- { source_name: 'Fixture Name', person: 'openstates:fixture-1' }\n",
      );
      expect(loadDocumentAliases('ZZ', dir)).toEqual([
        { source_name: 'Fixture Name', person: 'openstates:fixture-1' },
      ]);
      expect(loadDocumentAliases('YY', dir)).toEqual([]);
      writeFileSync(
        join(dir, 'records', 'aliases', 'ZZ.yaml'),
        "- { source_name: 'Fixture Name', person: 'filing:fixture-1' }\n",
      );
      expect(() => loadDocumentAliases('ZZ', dir)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
