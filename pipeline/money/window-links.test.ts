import { describe, expect, it } from 'vitest';
import { passRows } from './bundle-testing.ts';
import { gate12 } from './gates.ts';
import { indexLinks } from './build-inputs.ts';
import type { CnRow } from './types.ts';
import { buildWindows } from './windows.ts';
import type { WindowInputs } from './windows.ts';
import { windowLinks } from './window-links.ts';
import { FIXTURE_NOW, candidateLink, committeeLink, receipt } from './windows.fixtures.ts';

const personKey = 'bioguide:Z000099',
  candidateId = 'H6ZZ01003',
  cycle = 2026;
const spec = { personKey, candidateId, cycle };
const principal = 'C99300001',
  authorized = 'C99300002';
const campaign = [
  candidateLink(spec),
  committeeLink({ ...spec, committeeId: principal }),
  committeeLink({ ...spec, committeeId: authorized, designation: 'A' }),
];
const cn: CnRow = {
  cycle,
  candidateId,
  officeState: 'ZZ',
  name: 'FIXTURE',
  office: 'H',
  district: '01',
  incumbentChallenger: null,
  status: 'C',
  electionYear: cycle,
  principalCommitteeId: principal,
};
const registry = () => Promise.resolve({ people: new Set([personKey]), candidates: [cn] });
const input: WindowInputs = {
  cycles: [2024, cycle],
  currentCycle: cycle,
  today: '2026-12-01',
  now: FIXTURE_NOW,
  legislators: [],
  officeholders: [],
  elections: [],
  filedCandidates: [],
  certifiedSenate: new Set(),
  specials: [],
  links: campaign,
  checked: new Map([
    [personKey + '|2026', { candidateIds: [candidateId], candidateIdsChecked: true }],
  ]),
  unregistered: new Set(),
  candidateSummaries: new Map(),
  cm: new Map(),
  ccl: [principal, authorized].map((committeeId, i) => ({
    candidateId,
    committeeId,
    cycle,
    designation: i === 0 ? 'P' : 'A',
    committeeType: 'H',
    candidateElectionYear: cycle,
    fecElectionYear: cycle,
    linkageId: String(i),
  })),
  rows: (['direct', 'earmarked_through', 'ie_support', 'ie_oppose'] as const).map((channel) =>
    receipt({
      channel,
      committeeId: 'C99100004',
      candidateId,
      cycle,
      cents: 4000,
      recipient: channel === 'direct' ? principal : authorized,
    }),
  ),
};

describe('full federal link reconciliation', () => {
  it('retains the exact candidate, both campaign committees and spending after membership ends, with no invented ballot or seat', async () => {
    const base = { ...passRows(), finance_filer_links: campaign, money_receipts: [...input.rows] };
    expect(gate12({ ...base, money_person_cycles: [] }).passed).toBe(false);
    const kept = await windowLinks(input, registry);
    expect(kept.links).toEqual(campaign);
    expect(kept.heldLinks).toBe(0);
    const windows = buildWindows({ ...input, ...kept });
    expect(windows.personCycles).toMatchObject([
      {
        role: 'candidate',
        coverage: 'covered',
        cycle,
        election_key: null,
        office_key: null,
        seat_class: null,
        elections_in_cycle: null,
        person_key: personKey,
      },
    ]);
    expect(gate12({ ...base, money_person_cycles: windows.personCycles }).passed).toBe(true);
  });
  it('keeps a spending-only candidate with no P/A without claiming campaign coverage', async () => {
    const kept = await windowLinks({ ...input, links: [candidateLink(spec)] }, registry);
    expect(indexLinks(kept.links).candidateLinked(candidateId, cycle)).toBe(true);
    expect(buildWindows({ ...input, ...kept }).personCycles[0]?.coverage).toBe('no_committee_link');
  });
  it('holds stale or uncertain identities before classification, without leaking orphan receipt indexes', async () => {
    for (const override of [
      { checked: new Map() },
      { unregistered: new Set([personKey + '|2026']) },
      { ccl: [] },
      { ccl: input.ccl.map((c) => ({ ...c, candidateElectionYear: 2024 })) },
      { ccl: [...input.ccl, ...input.ccl] },
      { links: [...campaign, candidateLink(spec)] },
      { links: campaign.map((l) => ({ ...l, person_key: 'filing:moved' })) },
    ]) {
      const held = await windowLinks({ ...input, ...override }, registry);
      expect(held.links).toEqual([]);
      expect(held.heldCycles).toBe(1);
      expect(indexLinks(held.links).candidateLinked(candidateId, cycle)).toBe(false);
      expect(indexLinks(held.links).recipientKind(principal, cycle)).toBeNull();
    }
  });
  it('requires one published person and one same-cycle statutory registration with an exact principal', async () => {
    for (const candidates of [
      [],
      [cn, cn],
      [{ ...cn, principalCommitteeId: authorized }],
      [{ ...cn, electionYear: 2028 }],
      ...['N', 'F', 'P', null].map((status) => [{ ...cn, status }]),
    ]) {
      expect(
        (
          await windowLinks(input, () =>
            Promise.resolve({ people: new Set([personKey]), candidates }),
          )
        ).heldLinks,
      ).toEqual(3);
    }
    expect(
      (
        await windowLinks(input, () =>
          Promise.resolve({ people: new Set<string>(), candidates: [cn] }),
        )
      ).heldLinks,
    ).toBe(3);
  });
  it('preserves current members and reviewed candidates without consulting the fallback, rejecting rival ownership of the same id', async () => {
    const filingKey = 'test';
    const active: WindowInputs = {
      ...input,
      legislators: [
        {
          personKey,
          bioguideId: 'Z000099',
          fecIds: [candidateId],
          chamber: 'house',
          district: '01',
          state: 'ZZ',
          senateClass: null,
          nameTokens: [],
        },
      ],
      filedCandidates: [
        {
          personKey: 'filing:test',
          filingKey,
          officeKey: 'test',
          officeType: 'us-house',
          state: 'ZZ',
          district: '01',
          electionKey: 'test|2026-11-03|general|',
          source: 'fec',
          fecCandidateId: 'H6ZZ01004',
          nameTokens: [],
        },
      ],
      links: [
        ...campaign,
        candidateLink({
          personKey: 'filing:test',
          candidateId: 'H6ZZ01004',
          cycle,
          reviewedOn: '2026-10-01',
        }),
      ],
    };
    const ok = await windowLinks(active, () => {
      throw new Error('unexpected fallback');
    });
    expect(ok.links).toEqual(active.links);
    expect(ok.statutoryCandidates.size).toBe(0);
    expect(buildWindows({ ...active, ...ok }).personCycles).toHaveLength(2);
    const rival = candidateLink({ ...spec, personKey: 'filing:test', reviewedOn: '2026-10-01' });
    const conflict = await windowLinks(
      { ...active, legislators: [], links: [...campaign, rival] },
      registry,
    );
    expect(conflict.links).toEqual([rival]);
    expect(conflict.heldLinks).toBe(3);
  });
});
