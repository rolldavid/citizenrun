import { describe, expect, it } from 'vitest';
import { passRows } from './bundle-testing.ts';
import { gate12 } from './gates.ts';
import { indexLinks } from './build-inputs.ts';
import type { CnRow } from './types.ts';
import { buildWindows } from './windows.ts';
import type { WindowInputs } from './windows.ts';
import { continueCampaigns, windowLinks } from './window-links.ts';
import { buildLinks } from './links.ts';
import type { LinkInputs } from './links.ts';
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
const cm: LinkInputs['cm'] = [principal, authorized].map((committeeId, i) => ({
  committeeId,
  candidateId,
  name: 'FIXTURE COMMITTEE ' + committeeId,
  cycle,
  designation: i === 0 ? 'P' : 'A',
  type: 'H',
  connectedOrgName: null,
  orgType: null,
  filingFrequency: null,
}));
const proofFields = { cm, today: '2026-12-01', decisions: [] };
const registry = () =>
  Promise.resolve({ ...proofFields, people: new Set([personKey]), candidates: [cn] });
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
            Promise.resolve({ ...proofFields, people: new Set([personKey]), candidates }),
          )
        ).heldLinks,
      ).toEqual(3);
    }
    expect(
      (
        await windowLinks(input, () =>
          Promise.resolve({ ...proofFields, people: new Set<string>(), candidates: [cn] }),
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

describe('weekly federal campaign continuation', () => {
  const prior: LinkInputs = {
    previous: campaign,
    legislators: [],
    filedCandidates: [],
    cn: [cn],
    ccl: input.ccl,
    cm,
    links: [],
    loadedCycles: [2026],
  };
  const evidence = {
    people: new Set([personKey]),
    checked: [{ personKey, cycle, candidateIds: [candidateId], candidateIdsChecked: true }],
  };
  const proof = () => Promise.resolve(evidence);
  const built = buildLinks(prior, FIXTURE_NOW);
  it('preserves exactly the previously authorized campaign and original dates on repeated weekly rebuilds', async () => {
    expect(built.rows).toEqual([]);
    const first = await continueCampaigns(prior, built, input.today, proof);
    expect(first).toEqual({ rows: campaign, checked: evidence.checked });
    const repeated = await continueCampaigns(
      { ...prior, previous: first?.rows ?? [] },
      built,
      '2026-12-22',
      proof,
    );
    expect(repeated).toEqual(first);
    expect(
      await continueCampaigns(prior, first ?? built, input.today, () => {
        throw new Error('already linked');
      }),
    ).toEqual({ rows: [], checked: [] });
  });
  it('never carries across periods or follows a changed or contested registration', async () => {
    for (const change of [
      { loadedCycles: [2024] },
      { cm: prior.cm.map((c) => ({ ...c, type: 'X' })) },
      { cm: prior.cm.map((c) => ({ ...c, candidateId: null })) },
      { cm: [] },
      { previous: [...campaign, ...campaign] },
      { previous: campaign.map((l) => ({ ...l, checked_at: '2026-12-02T15:00:00.000Z' })) },
      { cn: [{ ...cn, status: 'P' }] },
    ]) {
      expect(
        (await continueCampaigns({ ...prior, ...change }, built, input.today, proof))?.rows,
      ).toEqual([]);
    }
    expect(
      (
        await continueCampaigns(
          { ...prior, loadedCycles: [cycle, 2028] },
          built,
          '2027-01-01',
          proof,
        )
      )?.rows,
    ).toEqual([]);
    expect(
      await continueCampaigns(prior, built, input.today, () => Promise.resolve(null)),
    ).toBeNull();
    expect(
      (
        await continueCampaigns(prior, built, input.today, () =>
          Promise.resolve({ ...evidence, checked: [] }),
        )
      )?.rows,
    ).toEqual([]);
  });
  it('a current refusal or reviewed alternative wins for the person, candidate, or committee', async () => {
    for (const [person, refusedCandidate, committee] of [
      [personKey, candidateId, null],
      ['filing:other', candidateId, null],
      ['filing:other', null, authorized],
    ] as const) {
      const links: LinkInputs['links'] = [
        {
          scope: 'federal',
          person,
          cycle,
          decision: 'no_link',
          fec_candidate_id: refusedCandidate,
          fec_committee_id: committee,
          state_filer_id: null,
          link_kind: null,
          decided_on: '2026-11-30',
        },
      ];
      const blocked = await windowLinks(input, () =>
        Promise.resolve({
          ...proofFields,
          people: evidence.people,
          candidates: [cn],
          decisions: links,
        }),
      );
      expect(blocked.heldLinks).toBe(3);
      expect(
        (await continueCampaigns({ ...prior, links }, built, input.today, proof))?.rows,
      ).toEqual([]);
    }
  });
});

describe('departing members and federal executives', () => {
  it('preserves closed-cycle links for past/departing members and links/proposes President and Vice President through buildWindows and gate12', async () => {
    const pastPerson = 'bioguide:P000001';
    const pastCandidate = 'H4ZZ02001';
    const pastCmte = 'C99400001';
    const presPerson = 'uspres:999001';
    const presCandidate = 'P80009999';
    const presCmte = 'C99500001';
    const vpPerson = 'bioguide:V000001';
    const vpCandidate = 'S2ZZ00099';
    const vpCmte = 'C99600001';

    const cnRows: CnRow[] = [
      {
        cycle: 2024,
        candidateId: pastCandidate,
        officeState: 'ZZ',
        name: 'PAST, FIXTURE',
        office: 'H',
        district: '02',
        incumbentChallenger: 'I',
        status: 'C',
        electionYear: 2024,
        principalCommitteeId: pastCmte,
      },
      {
        cycle: 2024,
        candidateId: presCandidate,
        officeState: null,
        name: 'PRESIDENT, FIXTURE',
        office: 'P',
        district: '00',
        incumbentChallenger: 'C',
        status: 'C',
        electionYear: 2024,
        principalCommitteeId: presCmte,
      },
      {
        cycle: 2024,
        candidateId: vpCandidate,
        officeState: 'ZZ',
        name: 'VICE, FIXTURE',
        office: 'S',
        district: '00',
        incumbentChallenger: 'I',
        status: 'C',
        electionYear: 2024,
        principalCommitteeId: vpCmte,
      },
    ];
    const cclRows = [
      {
        cycle: 2024,
        candidateId: pastCandidate,
        candidateElectionYear: 2024,
        fecElectionYear: 2024,
        committeeId: pastCmte,
        committeeType: 'H',
        designation: 'P',
        linkageId: '101',
      },
      {
        cycle: 2024,
        candidateId: presCandidate,
        candidateElectionYear: 2024,
        fecElectionYear: 2024,
        committeeId: presCmte,
        committeeType: 'P',
        designation: 'P',
        linkageId: '102',
      },
      {
        cycle: 2024,
        candidateId: vpCandidate,
        candidateElectionYear: 2024,
        fecElectionYear: 2024,
        committeeId: vpCmte,
        committeeType: 'S',
        designation: 'P',
        linkageId: '103',
      },
    ];
    const cmRows: LinkInputs['cm'] = [
      {
        cycle: 2024,
        committeeId: pastCmte,
        name: 'PAST FIXTURE COMMITTEE',
        designation: 'P',
        type: 'H',
        filingFrequency: null,
        orgType: null,
        connectedOrgName: null,
        candidateId: pastCandidate,
      },
      {
        cycle: 2024,
        committeeId: presCmte,
        name: 'PRESIDENT FIXTURE COMMITTEE',
        designation: 'P',
        type: 'P',
        filingFrequency: null,
        orgType: null,
        connectedOrgName: null,
        candidateId: presCandidate,
      },
      {
        cycle: 2024,
        committeeId: vpCmte,
        name: 'VICE FIXTURE COMMITTEE',
        designation: 'P',
        type: 'S',
        filingFrequency: null,
        orgType: null,
        connectedOrgName: null,
        candidateId: vpCandidate,
      },
    ];
    const pastLegislators = [
      {
        personKey: pastPerson,
        bioguideId: 'P000001',
        fecIds: [pastCandidate],
        senateClass: null,
        chamber: 'house' as const,
        state: 'ZZ',
        district: '02',
        nameTokens: ['FIXTURE', 'PAST'],
      },
    ];
    const executives = [
      {
        personKey: presPerson,
        officeKey: 'president-of-the-united-states',
        officeType: 'us-president' as const,
        nameTokens: ['FIXTURE', 'PRESIDENT'],
        fecIds: [],
      },
      {
        personKey: vpPerson,
        officeKey: 'vice-president-of-the-united-states',
        officeType: 'us-vice-president' as const,
        nameTokens: ['FIXTURE', 'VICE'],
        fecIds: [vpCandidate],
      },
    ];

    // Before links.yaml approves the presidential candidate, buildLinks proposes it and links past + VP fec_ids.
    const unreviewed = buildLinks(
      {
        legislators: [],
        pastLegislators,
        executives,
        filedCandidates: [],
        cn: cnRows,
        ccl: cclRows,
        cm: cmRows,
        links: [],
        loadedCycles: [2024, 2026],
        previous: [],
      },
      FIXTURE_NOW,
    );
    expect(unreviewed.queue).toContainEqual(
      expect.objectContaining({
        kind: 'new_candidate_id',
        personKey: presPerson,
        candidateId: presCandidate,
        cycle: 2024,
      }),
    );
    expect(unreviewed.rows.map((r) => [r.person_key, r.filer_kind, r.cycle])).toEqual([
      [pastPerson, 'fec_committee', 2024],
      [pastPerson, 'fec_candidate', 2024],
      [vpPerson, 'fec_committee', 2024],
      [vpPerson, 'fec_candidate', 2024],
    ]);

    // Once links.yaml approves the presidential candidate, all three link and pass windowLinks + buildWindows + gate12.
    const reviewed = buildLinks(
      {
        legislators: [],
        pastLegislators,
        executives,
        filedCandidates: [],
        cn: cnRows,
        ccl: cclRows,
        cm: cmRows,
        links: [
          {
            scope: 'federal',
            person: presPerson,
            cycle: 2024,
            decision: 'link',
            fec_candidate_id: presCandidate,
            fec_committee_id: null,
            state_filer_id: null,
            link_kind: null,
            decided_on: '2026-12-20',
          },
        ],
        loadedCycles: [2024, 2026],
        previous: [],
      },
      FIXTURE_NOW,
    );
    const receipts = [
      receipt({
        channel: 'direct',
        committeeId: 'C99100004',
        candidateId: pastCandidate,
        cycle: 2024,
        cents: 5000,
        recipient: pastCmte,
      }),
      receipt({
        channel: 'direct',
        committeeId: 'C99100004',
        candidateId: presCandidate,
        cycle: 2024,
        cents: 8000,
        recipient: presCmte,
      }),
      receipt({
        channel: 'direct',
        committeeId: 'C99100004',
        candidateId: vpCandidate,
        cycle: 2024,
        cents: 7000,
        recipient: vpCmte,
      }),
    ];
    const winInput: WindowInputs = {
      ...input,
      cycles: [2024, 2026],
      currentCycle: 2026,
      legislators: [],
      pastLegislators,
      executives,
      links: reviewed.rows,
      checked: new Map(reviewed.checked.map((c) => [`${c.personKey}|${String(c.cycle)}`, c])),
      ccl: cclRows,
      cm: new Map(cmRows.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row])),
      rows: receipts,
    };
    const kept = await windowLinks(winInput, () => {
      throw new Error('unexpected fallback');
    });
    expect(kept.heldLinks).toBe(0);
    expect(kept.links).toHaveLength(6);
    const windows = buildWindows({ ...winInput, links: kept.links });
    expect(windows.personCycles.map((c) => [c.person_key, c.cycle, c.coverage])).toEqual([
      [pastPerson, 2024, 'covered'],
      [vpPerson, 2024, 'covered'],
      [presPerson, 2024, 'covered'],
    ]);
    const base = {
      ...passRows(),
      finance_filer_links: kept.links,
      money_receipts: receipts,
      money_person_cycles: windows.personCycles,
    };
    expect(gate12(base).passed).toBe(true);

    // Departing member whose previous closed-cycle links exist keeps them even without pastLegislators.
    const preserved = buildLinks(
      {
        legislators: [],
        filedCandidates: [],
        cn: [],
        ccl: [],
        cm: [],
        links: [],
        loadedCycles: [2024, 2026],
        previous: unreviewed.rows.filter((r) => r.person_key === pastPerson),
      },
      FIXTURE_NOW,
    );
    expect(preserved.rows.map((r) => [r.person_key, r.cycle])).toEqual([
      [pastPerson, 2024],
      [pastPerson, 2024],
    ]);
  });
});

describe('mid-term special-election U.S. House winners', () => {
  it('links a newly sworn-in House special-election winner with empty fec_ids via unambiguous statutory cn26 match and handles special+general elections', async () => {
    const specialMember = 'bioguide:Z000607';
    const specialCandidateId = 'H6ZZ01607';
    const specialCommitteeId = 'C99607001';
    const specialCn: CnRow = {
      cycle: 2026,
      candidateId: specialCandidateId,
      name: 'SPECIAL, FIXTURE REPRESENTATIVE',
      electionYear: 2026,
      officeState: 'ZZ',
      office: 'H',
      district: '01',
      incumbentChallenger: 'O',
      status: 'C',
      principalCommitteeId: specialCommitteeId,
    };
    const specialCcl = [
      {
        cycle: 2026,
        candidateId: specialCandidateId,
        candidateElectionYear: 2025,
        fecElectionYear: 2026,
        committeeId: specialCommitteeId,
        committeeType: 'H',
        designation: 'P',
        linkageId: '6071',
      },
      {
        cycle: 2026,
        candidateId: specialCandidateId,
        candidateElectionYear: 2026,
        fecElectionYear: 2026,
        committeeId: specialCommitteeId,
        committeeType: 'H',
        designation: 'P',
        linkageId: '6072',
      },
    ];
    const specialCm: LinkInputs['cm'] = [
      {
        cycle: 2026,
        committeeId: specialCommitteeId,
        name: 'FIXTURE SPECIAL FOR CONGRESS',
        designation: 'P',
        type: 'H',
        filingFrequency: 'Q',
        orgType: null,
        connectedOrgName: null,
        candidateId: specialCandidateId,
      },
    ];
    const legislator = {
      personKey: specialMember,
      bioguideId: 'Z000607',
      fecIds: [],
      senateClass: null,
      chamber: 'house' as const,
      state: 'ZZ',
      district: '1',
      nameTokens: ['FIXTURE', 'SPECIAL'],
    };

    const built = buildLinks(
      {
        legislators: [legislator],
        filedCandidates: [],
        cn: [specialCn],
        ccl: specialCcl,
        cm: specialCm,
        links: [],
        loadedCycles: [2026],
        previous: [],
      },
      FIXTURE_NOW,
    );
    expect(built.queue.some((q) => q.kind === 'missing_candidate_id')).toBe(false);
    expect(
      built.rows.map((r) => [r.person_key, r.filer_kind, r.fec_candidate_id, r.fec_committee_id]),
    ).toEqual([
      [specialMember, 'fec_committee', specialCandidateId, specialCommitteeId],
      [specialMember, 'fec_candidate', specialCandidateId, null],
    ]);

    // Odd-year special-election cn row (2025 in 2026 cycle) + dual 2025/2026 CCL rows also pass windowLinks.
    const oddYearCn: CnRow = { ...specialCn, electionYear: 2025 };
    const winInput: WindowInputs = {
      ...input,
      cycles: [2026],
      currentCycle: 2026,
      legislators: [],
      links: built.rows,
      checked: new Map(built.checked.map((c) => [`${c.personKey}|${String(c.cycle)}`, c])),
      ccl: specialCcl,
      cm: new Map(specialCm.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row])),
      rows: [],
    };
    const kept = await windowLinks(winInput, () =>
      Promise.resolve({
        cm: specialCm,
        today: '2026-12-01',
        decisions: [],
        people: new Set([specialMember]),
        candidates: [oddYearCn],
      }),
    );
    expect(kept.heldLinks).toBe(0);
    expect(kept.links).toEqual(built.rows);

    // When a sitting House special-election winner has both a special and a general filing in 2026,
    // buildWindows attaches the person cycle to the general election.
    const elections = [
      {
        electionKey: 'us-house-zz-01|2026-06-02|special|',
        officeKey: 'us-house-zz-01',
        officeType: 'us-house' as const,
        state: 'ZZ',
        district: '01',
        date: '2026-06-02',
        kind: 'special',
      },
      {
        electionKey: 'us-house-zz-01|2026-11-03|general|',
        officeKey: 'us-house-zz-01',
        officeType: 'us-house' as const,
        state: 'ZZ',
        district: '01',
        date: '2026-11-03',
        kind: 'general',
      },
    ];
    const windows = buildWindows({
      ...winInput,
      legislators: [legislator],
      officeholders: [
        { personKey: specialMember, officeKey: 'us-house-zz-01', officeType: 'us-house' },
      ],
      elections,
      filedCandidates: elections.map((e) => ({
        personKey: `filing:${e.electionKey}`,
        filingKey: e.electionKey,
        officeKey: 'us-house-zz-01',
        officeType: 'us-house' as const,
        state: 'ZZ',
        district: '01',
        electionKey: e.electionKey,
        source: 'fec',
        fecCandidateId: specialCandidateId,
        nameTokens: ['FIXTURE', 'SPECIAL'],
      })),
    });
    expect(windows.personCycles[0]).toMatchObject({
      person_key: specialMember,
      cycle: 2026,
      election_key: 'us-house-zz-01|2026-11-03|general|',
      coverage: 'covered',
    });

    // Ambiguous cn rows (two distinct matching statutory candidates) never auto-link.
    const ambiguous = buildLinks(
      {
        legislators: [legislator],
        filedCandidates: [],
        cn: [
          specialCn,
          { ...specialCn, candidateId: 'H6ZZ01608', principalCommitteeId: 'C99607002' },
        ],
        ccl: specialCcl,
        cm: specialCm,
        links: [],
        loadedCycles: [2026],
        previous: [],
      },
      FIXTURE_NOW,
    );
    expect(ambiguous.rows).toEqual([]);
    expect(ambiguous.queue.some((q) => q.kind === 'missing_candidate_id')).toBe(true);
  });
});
