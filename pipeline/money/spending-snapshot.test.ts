import { describe, expect, it } from 'vitest';
import { spendingSnapshot } from './spending-snapshot.ts';
import type { BFinanceFilerLink } from './types.ts';

function candidate(person: string, id: string, cycle = 2026): BFinanceFilerLink {
  return {
    source_key: `${person}|${id}|${String(cycle)}`,
    person_key: person,
    scope: 'federal',
    cycle,
    filer_kind: 'fec_candidate',
    fec_candidate_id: id,
    fec_committee_id: null,
    state_filer_id: null,
    committee_name: null,
    fec_committee_type: null,
    fec_designation: null,
    link_kind: null,
    campaign_group: null,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: '2026-11-01T00:00:00.000Z',
  };
}

const prior = { cycles: [2024, 2026], current_cycle: 2026 };
const retained = candidate('bioguide:Z000001', 'H6ZZ00001');
const another = candidate('bioguide:Z000002', 'H6ZZ00002');
const current = { cycles: [2024, 2026], currentCycle: 2026, links: [retained] };

describe('daily spending links', () => {
  it('keeps the retained index when links arrive ahead of the next full build', () => {
    const { idx, deferredCandidateCycles } = spendingSnapshot(prior, [retained], {
      ...current,
      links: [
        another,
        { ...retained, checked_at: '2026-11-02T00:00:00.000Z' },
        candidate('bioguide:Z000001', 'H6ZZ00001', 2024),
        candidate('bioguide:Z000003', 'H6ZZ00003', 2022),
      ],
    });
    expect(deferredCandidateCycles).toBe(2);
    expect(idx.candidateLinked('H6ZZ00001', 2026)).toBe(true);
    expect(idx.candidateLinked('H6ZZ00001', 2024)).toBe(false);
    expect(idx.candidateIds.has('H6ZZ00002')).toBe(false);
  });

  it('ignores order, duplicates, refreshed checks and committee-only changes', () => {
    const committee: BFinanceFilerLink = {
      ...another,
      filer_kind: 'fec_committee',
      fec_committee_id: 'C99000011',
      fec_designation: 'P',
      link_kind: 'campaign',
    };
    const result = spendingSnapshot(prior, [retained, another, committee], {
      ...current,
      links: [another, { ...retained, reviewed_on: '2026-11-01' }, retained],
    });
    expect(result.deferredCandidateCycles).toBe(0);
    expect(result.idx.recipientKind('C99000011', 2026)).toBe('campaign');
  });

  it('requires a full build for withdrawals or reassignment and reports only aggregate counts', () => {
    const remapped = candidate('bioguide:Z000003', 'H6ZZ00001');
    expect(() =>
      spendingSnapshot(prior, [retained, another], { ...current, links: [remapped] }),
    ).toThrow(/^s07-money-links: candidate cycles withdrawn=1 changed=1, run a full money-build$/);
    expect(() =>
      spendingSnapshot(prior, [retained], { ...current, links: [retained, remapped] }),
    ).toThrow('withdrawn=0 changed=1');
  });

  it('does not overwrite a full period using changed or incomplete bulk coverage', () => {
    expect(() => spendingSnapshot(prior, [retained], { ...current, cycles: [2026] })).toThrow(
      'loaded periods changed',
    );
    expect(() => spendingSnapshot(prior, [retained], { ...current, currentCycle: 2024 })).toThrow(
      'loaded periods changed',
    );
  });
});
