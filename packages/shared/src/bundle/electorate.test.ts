import { describe, expect, it } from 'vitest';
import { votesToWin } from '../scoring/votes.ts';
import {
  TEMPLATE_ELECTORATE_KINDS,
  TemplateElectorateSchema,
  isGeneralVoterElectorate,
  isLimitedElectorate,
  limitedElectorateSummary,
  normalizeOfficeElectorate,
  toWireElectorate,
} from './electorate.ts';

describe('template electorate support', () => {
  it('accepts general_voters, landowners, water_users, members, farmers, and party', () => {
    expect(TEMPLATE_ELECTORATE_KINDS).toEqual([
      'general_voters',
      'landowners',
      'water_users',
      'members',
      'farmers',
      'party',
    ]);
    for (const kind of TEMPLATE_ELECTORATE_KINDS) {
      expect(TemplateElectorateSchema.parse(kind)).toBe(kind);
    }
    expect(TemplateElectorateSchema.safeParse('residents_only').success).toBe(false);
  });

  it('defaults omitted, null, and legacy public values to general_voters', () => {
    expect(normalizeOfficeElectorate(undefined)).toBe('general_voters');
    expect(normalizeOfficeElectorate(null)).toBe('general_voters');
    expect(normalizeOfficeElectorate('public')).toBe('general_voters');
    expect(normalizeOfficeElectorate('general_voters')).toBe('general_voters');
    expect(isGeneralVoterElectorate(undefined)).toBe(true);
    expect(isGeneralVoterElectorate('public')).toBe(true);
    expect(isGeneralVoterElectorate('landowners')).toBe(false);
  });

  it('identifies limited electorates and maps backward-compatible wire values', () => {
    for (const limited of ['landowners', 'water_users', 'members', 'farmers'] as const) {
      expect(isLimitedElectorate(limited), limited).toBe(true);
      expect(toWireElectorate(limited), limited).toBe('members');
      expect(limitedElectorateSummary(limited), limited).toContain('Only ');
    }
    expect(isLimitedElectorate('general_voters')).toBe(false);
    expect(isLimitedElectorate('party')).toBe(false);
    expect(toWireElectorate('general_voters')).toBe('public');
    expect(toWireElectorate('party')).toBe('party');
    expect(limitedElectorateSummary('general_voters')).toBeNull();
    expect(limitedElectorateSummary('party')).toBeNull();
  });

  it('votesToWin never estimates votes from general adult population for limited electorates', () => {
    const target = {
      id: 'fixture-election',
      electionDate: '2027-05-04',
      kind: 'general' as const,
      party: null,
      filingOpens: null,
      filingDeadline: null,
      filingDeadlineTime: null,
      turnoutClass: 'standalone_local' as const,
    };
    for (const electorateKind of ['landowners', 'water_users', 'farmers'] as const) {
      const out = votesToWin({
        target,
        results: [],
        electorateKind,
        electorateCount: null,
        population18: 25_000,
        registeredVoters: 18_000,
        geometryQuality: 'exact',
        votesModel: null,
      });
      expect(out.votesToWin, electorateKind).toBeNull();
      expect(out.source, electorateKind).toBeNull();
    }
    const general = votesToWin({
      target,
      results: [],
      electorateKind: 'general_voters',
      electorateCount: null,
      population18: 25_000,
      registeredVoters: 18_000,
      geometryQuality: 'exact',
      votesModel: null,
    });
    expect(general.votesToWin).toBeGreaterThan(0);
    expect(general.source).toBe('estimate');
  });
});
