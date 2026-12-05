import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { beforeAll, describe, expect, it } from 'vitest';
import type { LinkEntry } from '../lib/data-files.ts';
import { parseMoneyLegislators } from './inputs.ts';
import { buildLinks, campaignGroupOf } from './links.ts';
import type { LinkBuild, LinkInputs } from './links.ts';
import { cclRows, cmRows, cnRows, linkFixture } from './links.fixtures.ts';
import type { FiledCandidate, Legislator } from './types.ts';

const CHECKED_AT = '2026-12-04T12:00:00.000Z';
const CYCLES = [2024, 2026];

const CORNYN = 'bioguide:C001056';
const CRUZ = 'bioguide:C001098';
const SULLIVAN = 'bioguide:S001198';
const SESSIONS = 'bioguide:S000250';
const HINSON = 'bioguide:H001091';
const HUNT = 'bioguide:H001095';
const JULIE_JOHNSON = 'bioguide:J000310';
const HINSON_SENATE = 'S6IA00314';
const FILING = 'filing:fec:fixture-iowa-senate-2026';

let legislators: Legislator[];
let base: LinkInputs;

beforeAll(async () => {
  legislators = await parseMoneyLegislators(linkFixture('legislators-current.csv'));
  base = {
    legislators,
    filedCandidates: [],
    cn: cnRows('cn26.txt', 2026),
    ccl: [...cclRows('ccl24.txt', 2024), ...cclRows('ccl26.txt', 2026)],
    cm: [...cmRows('cm24.txt', 2024), ...cmRows('cm26.txt', 2026)],
    links: [],
    loadedCycles: CYCLES,
    previous: [],
  };
});

function build(parts: Partial<LinkInputs> = {}): LinkBuild {
  return buildLinks({ ...base, ...parts }, CHECKED_AT);
}

function entry(parts: Partial<LinkEntry>): LinkEntry {
  return {
    person: CORNYN,
    scope: 'federal',
    decision: 'link',
    cycle: 2026,
    fec_candidate_id: null,
    fec_committee_id: null,
    state_filer_id: null,
    link_kind: null,
    decided_on: '2026-12-01',
    ...parts,
  };
}

/** A filing of the `fec` adapter for the Iowa Senate race of 2026, carrying its FEC candidate id. */
const FEC_FILING: FiledCandidate = {
  personKey: FILING,
  filingKey: 'fec:fixture-iowa-senate-2026',
  officeKey: 'ia-u-s-senator-class-2',
  officeType: 'us-senate',
  state: 'IA',
  district: null,
  electionKey: 'ia-u-s-senator-class-2|2026-11-03|general|',
  source: 'fec',
  fecCandidateId: HINSON_SENATE,
  nameTokens: ['ASHLEY', 'HINSON'],
};

function rowsOf(result: LinkBuild, person: string, cycle: number) {
  return result.rows.filter((row) => row.person_key === person && row.cycle === cycle);
}

describe('buildLinks on the saved excerpts', () => {
  it('a member with fec_ids gets P and A links with method congress_legislators', () => {
    const result = build();
    const hunt2024 = rowsOf(result, HUNT, 2024);
    expect(
      hunt2024
        .filter((row) => row.filer_kind === 'fec_committee')
        .map((row) => [
          row.fec_committee_id,
          row.fec_designation,
          row.link_kind,
          row.campaign_group,
        ]),
    ).toEqual([
      ['C00701003', 'P', 'campaign', 'house'],
      ['C00798306', 'A', 'campaign', 'house'],
    ]);
    for (const row of hunt2024) {
      expect(row.method).toBe('congress_legislators');
      expect(row.reviewed_on).toBeNull();
    }
    const cornyn = rowsOf(result, CORNYN, 2026);
    expect(
      cornyn.map((row) => [row.filer_kind, row.fec_candidate_id, row.fec_committee_id]),
    ).toEqual([
      ['fec_committee', 'S2TX00106', 'C00369033'],
      ['fec_candidate', 'S2TX00106', null],
    ]);
    expect(cornyn[0]?.committee_name).toBe('TEXANS FOR SENATOR JOHN CORNYN INC.');
    expect(cornyn[0]?.campaign_group).toBe('senate_2026');
    // A D or J link is stored with its own kind and no campaign group.
    const cruz = rowsOf(result, CRUZ, 2026).find((row) => row.fec_committee_id === 'C00542423');
    expect(cruz).toMatchObject({ fec_designation: 'J', link_kind: 'jfc', campaign_group: null });
  });

  it('a U link is dropped and queued', () => {
    const result = build();
    expect(result.rows.some((row) => row.fec_committee_id === 'C00363770')).toBe(false);
    expect(
      result.queue
        .filter((item) => item.kind === 'u_link' && item.personKey === SESSIONS)
        .map((item) => [item.cycle, item.committeeId]),
    ).toEqual([
      [2024, 'C00363770'],
      [2026, 'C00363770'],
    ]);
    expect(result.counts.uLinks).toBeGreaterThanOrEqual(2);
  });

  it('a party committee link (the NRSC row) is never stored', () => {
    const result = build();
    for (const party of ['C00027466', 'C00143743']) {
      expect(result.rows.some((row) => row.fec_committee_id === party)).toBe(false);
    }
    expect(
      result.queue.some(
        (item) =>
          item.kind === 'u_link' && item.personKey === SULLIVAN && item.committeeId === 'C00027466',
      ),
    ).toBe(true);
    // The same party row with a designation that could be stored is dropped and counted as party.
    const asJoint = base.ccl.map((row) =>
      row.committeeId === 'C00027466' ? { ...row, designation: 'J' } : row,
    );
    const changed = build({ ccl: asJoint });
    expect(changed.rows.some((row) => row.fec_committee_id === 'C00027466')).toBe(false);
    expect(changed.counts.partyCommittees).toBe(result.counts.partyCommittees + 2);
  });

  it('the Hinson case produces a queued proposal and no finance link row', () => {
    const result = build();
    expect(result.rows.some((row) => row.fec_candidate_id === HINSON_SENATE)).toBe(false);
    const proposal = result.queue.find(
      (item) => item.kind === 'new_candidate_id' && item.candidateId === HINSON_SENATE,
    );
    expect(proposal).toEqual({
      kind: 'new_candidate_id',
      personKey: HINSON,
      cycle: 2026,
      candidateId: HINSON_SENATE,
      committeeId: 'C00706267',
      evidence: { method: 'linked_committee_match', office: 'S', office_state: 'IA' },
    });
    // Without the 2024 link that ties her committee to the Senate id, the name match still proposes it.
    const nameOnly = build({
      ccl: base.ccl.filter((row) => row.cycle === 2026),
      loadedCycles: [2026],
    });
    expect(
      nameOnly.queue.find((item) => item.candidateId === HINSON_SENATE && item.personKey === HINSON)
        ?.evidence,
    ).toEqual({ method: 'candidate_master_match', office: 'S', office_state: 'IA' });
    // Another member's own id is never proposed: Hunt's two ids are both his.
    expect(
      result.queue.some((item) => item.kind === 'new_candidate_id' && item.personKey === HUNT),
    ).toBe(false);
  });

  it('a reviewed unregistered entry maps a filing key to unregistered', () => {
    const filed = { ...FEC_FILING, fecCandidateId: null };
    const result = build({
      filedCandidates: [filed],
      links: [entry({ person: FILING, decision: 'unregistered' })],
    });
    expect(result.unregistered).toEqual([{ personKey: FILING, cycle: 2026 }]);
    expect(result.queue.some((item) => item.personKey === FILING)).toBe(false);
    expect(result.rows.some((row) => row.person_key === FILING)).toBe(false);
  });

  it('a fec adapter filing is queued and has no row until links.yaml records it, then it is written with method admin and reviewed_on its decided_on', () => {
    const before = build({ filedCandidates: [FEC_FILING] });
    expect(before.rows.some((row) => row.person_key === FILING)).toBe(false);
    expect(before.queue.filter((item) => item.personKey === FILING)).toEqual([
      {
        kind: 'filed_candidate_proposal',
        personKey: FILING,
        cycle: 2026,
        candidateId: HINSON_SENATE,
        committeeId: 'C00706267',
        evidence: { method: 'candidate_master_match', source: 'fec' },
      },
    ]);
    const after = build({
      filedCandidates: [FEC_FILING],
      links: [entry({ person: FILING, fec_candidate_id: HINSON_SENATE, decided_on: '2026-12-02' })],
    });
    expect(after.queue.some((item) => item.personKey === FILING)).toBe(false);
    const rows = rowsOf(after, FILING, 2026);
    expect(
      rows.map((row) => [row.filer_kind, row.fec_committee_id, row.method, row.reviewed_on]),
    ).toEqual([
      ['fec_committee', 'C00706267', 'admin', '2026-12-02'],
      ['fec_candidate', null, 'admin', '2026-12-02'],
    ]);
    expect(rows[0]?.campaign_group).toBe('senate_2026');
  });

  it('a state-list filing is matched by office, state and every name token, or is unmatched', () => {
    const stateList: FiledCandidate = { ...FEC_FILING, source: 'ia-sos', fecCandidateId: null };
    const result = build({
      filedCandidates: [
        stateList,
        { ...stateList, personKey: 'filing:fixture-2', nameTokens: ['FIXTURE', 'PERSON'] },
      ],
    });
    expect(
      result.queue.filter((item) => item.personKey === FILING).map((item) => item.candidateId),
    ).toEqual([HINSON_SENATE]);
    expect(result.queue.find((item) => item.personKey === 'filing:fixture-2')?.kind).toBe(
      'unmatched_filed_candidate',
    );
  });

  it('principal_not_pa and a recoded committee are held', () => {
    const result = build();
    const johnson = result.queue.filter(
      (item) => item.personKey === JULIE_JOHNSON && item.cycle === 2026,
    );
    expect(johnson.map((item) => [item.kind, item.committeeId])).toEqual([
      ['principal_not_pa', 'C00843003'],
      ['recoded_committee', 'C00843003'],
      ['u_link', 'C00843003'],
    ]);
    expect(johnson.find((item) => item.kind === 'recoded_committee')?.evidence).toEqual({
      earlier_cycle: 2024,
      committee_type: 'V',
    });
    expect(
      rowsOf(result, JULIE_JOHNSON, 2026).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(false);
    // Its 2024 campaign link stays.
    expect(
      rowsOf(result, JULIE_JOHNSON, 2024).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(true);
    // Hinson's House id names a principal committee that ccl26 links only to the Senate id.
    expect(
      result.queue.some(
        (item) =>
          item.kind === 'principal_not_pa' && item.personKey === HINSON && item.cycle === 2026,
      ),
    ).toBe(true);
    // A recoded committee keeps no row even when ccl still links it P.
    const stillP = build({
      ccl: base.ccl.map((row) =>
        row.cycle === 2026 && row.committeeId === 'C00843003' ? { ...row, designation: 'P' } : row,
      ),
    });
    expect(
      rowsOf(stillP, JULIE_JOHNSON, 2026).some((row) => row.fec_committee_id === 'C00843003'),
    ).toBe(false);
  });

  it('a no_link entry removes the row the rule made', () => {
    const committee = build({
      links: [entry({ decision: 'no_link', fec_committee_id: 'C00369033', link_kind: 'campaign' })],
    });
    expect(rowsOf(committee, CORNYN, 2026).map((row) => row.filer_kind)).toEqual(['fec_candidate']);
    const candidate = build({
      links: [entry({ decision: 'no_link', fec_candidate_id: 'S2TX00106' })],
    });
    expect(rowsOf(candidate, CORNYN, 2026)).toEqual([]);
    expect(rowsOf(candidate, CORNYN, 2024)).not.toEqual([]);
  });

  it('an id missing from cn keeps the last reviewed link and sets candidateIdsChecked false', () => {
    const full = build();
    const cruzRows = rowsOf(full, CRUZ, 2026);
    expect(cruzRows.length).toBeGreaterThan(0);
    const gone = build({
      cn: base.cn.filter((row) => row.candidateId !== 'S2TX00312'),
      ccl: base.ccl.filter((row) => !(row.cycle === 2026 && row.candidateId === 'S2TX00312')),
      previous: full.rows,
    });
    expect(rowsOf(gone, CRUZ, 2026)).toEqual(cruzRows);
    expect(gone.checked.filter((row) => row.personKey === CRUZ)).toEqual([
      { personKey: CRUZ, cycle: 2024, candidateIds: ['S2TX00312'], candidateIdsChecked: false },
      { personKey: CRUZ, cycle: 2026, candidateIds: ['S2TX00312'], candidateIdsChecked: false },
    ]);
    expect(
      full.checked.find((row) => row.personKey === CRUZ && row.cycle === 2026)?.candidateIdsChecked,
    ).toBe(true);
    expect(full.checked.find((row) => row.personKey === HUNT && row.cycle === 2026)).toEqual({
      personKey: HUNT,
      cycle: 2026,
      candidateIds: ['H0TX07170', 'S6TX00511'],
      candidateIdsChecked: true,
    });
  });

  it('a member with no fec_ids is a missing_candidate_id item', () => {
    const none = { ...(legislators[0] as Legislator), personKey: 'bioguide:Z999999', fecIds: [] };
    const result = build({ legislators: [...legislators, none] });
    expect(result.queue.filter((item) => item.kind === 'missing_candidate_id')).toEqual([
      {
        kind: 'missing_candidate_id',
        personKey: 'bioguide:Z999999',
        cycle: 2026,
        candidateId: null,
        committeeId: null,
        evidence: { chamber: none.chamber, state: none.state },
      },
    ]);
  });

  it('campaignGroupOf gives house, senate_2026 for a 2026 registration and senate_later otherwise', () => {
    const cn = new Map(base.cn.map((row) => [row.candidateId, row]));
    expect(campaignGroupOf('H0TX07170', 2026, cn)).toBe('house');
    expect(campaignGroupOf(HINSON_SENATE, 2026, cn)).toBe('senate_2026');
    expect(campaignGroupOf('S0IA00028', 2026, cn)).toBe('senate_later'); // registered for 2028
    expect(campaignGroupOf('S2TX00312', 2026, cn)).toBe('senate_later'); // registered for 2030
    expect(() => campaignGroupOf('P60000000', 2026, cn)).toThrow(RangeError);
  });

  it('every row parses with BFinanceFilerLinkSchema and no row has designation U or a type X, Y or Z', () => {
    const result = build({
      filedCandidates: [FEC_FILING],
      links: [entry({ person: FILING, fec_candidate_id: HINSON_SENATE })],
    });
    expect(result.rows.length).toBeGreaterThan(20);
    const keys = result.rows.map((row) => row.source_key);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of result.rows) {
      expect(BFinanceFilerLinkSchema.parse(row)).toEqual(row);
      expect(row.fec_designation).not.toBe('U');
      expect(['X', 'Y', 'Z']).not.toContain(row.fec_committee_type);
      expect(row.checked_at).toBe(CHECKED_AT);
    }
    // Nothing in a row or the queue carries a candidate's name as the cn file spells it.
    expect(JSON.stringify(result)).not.toContain('ARENHOLZ');
  });
});
