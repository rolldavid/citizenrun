// PIPE-money-links: ties covered people and filed candidates to FEC candidate ids, and candidate
// ids to committees by `ccl` designation. Only the links the rule settles (the congress-legislators
// `fec_ids`) or `data/funding/links.yaml` records become rows; every other case goes to the link
// queue for the owner and is never a row (D-583 item 2). A `U` link and a party committee are never
// stored, whatever the file says. Candidate names are read for matching only and never written.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { financeLinkKey } from '@citizenrun/shared/funding';
import {
  BFinanceFilerLinkSchema,
  CycleSchema,
  FecCandidateIdSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files.ts';
import type { FundingFiles, LinkEntry } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageOutputMismatchError, StageOutputMissingError, readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  loadFederalElections,
  loadFederalFilings,
  loadFederalOffices,
  loadLegislators,
  nameTokens,
  readStageRows,
  writeStageRows,
} from './inputs.ts';
import type { FederalFiling } from './inputs.ts';
import { cycleOfDate } from './period.ts';
import { CclRowSchema, CmRowSchema, CnRowSchema, LinkQueueItemSchema } from './types.ts';
import type {
  BFinanceFilerLink,
  CclRow,
  CmRow,
  CnRow,
  FederalElection,
  FiledCandidate,
  Legislator,
  LinkQueueItem,
} from './types.ts';

export const MONEY_LINKS_STAGE = 's07-money-links' as const;
const BULK_STAGE = 's07-money-bulk';
const SCOPE = 'US';

/** The designations a stored committee link can have, and the kind each gives. */
const LINK_KIND = { P: 'campaign', A: 'campaign', D: 'leadership_pac', J: 'jfc' } as const;
type StoredDesignation = keyof typeof LINK_KIND;
const PARTY_TYPES: ReadonlySet<string> = new Set(['X', 'Y', 'Z']);
const PAC_TYPES: ReadonlySet<string> = new Set(['N', 'Q', 'O', 'V', 'W']);
const STORED_TYPES: ReadonlySet<string> = new Set(
  BFinanceFilerLinkSchema.shape.fec_committee_type.unwrap().options,
);

// ---------------------------------------------------------------------------------------------
// Inputs and outputs

export type LinkInputs = {
  legislators: readonly Legislator[];
  filedCandidates: readonly FiledCandidate[];
  cn: readonly CnRow[];
  ccl: readonly CclRow[];
  cm: readonly CmRow[];
  links: FundingFiles['links'];
  loadedCycles: readonly number[];
  /** The last good output, for an id that left `cn`. */
  previous: readonly BFinanceFilerLink[];
};

export const LinkCheckedRowSchema = z.strictObject({
  personKey: z.string().min(1).max(600),
  cycle: CycleSchema,
  candidateIds: z.array(FecCandidateIdSchema).max(20),
  candidateIdsChecked: z.boolean(),
});
export type LinkCheckedRow = z.infer<typeof LinkCheckedRowSchema>;

export const LinkUnregisteredRowSchema = z.strictObject({
  personKey: z.string().min(1).max(600),
  cycle: CycleSchema,
});
export type LinkUnregisteredRow = z.infer<typeof LinkUnregisteredRowSchema>;

export type LinkCounts = {
  uLinks: number;
  partyCommittees: number;
  otherDesignations: number;
  proposals: number;
  /** Committee links left out because `cm` has no name or a storable type for the committee in that cycle. */
  unresolvedCommittees: number;
};

export type LinkBuild = {
  rows: BFinanceFilerLink[];
  queue: LinkQueueItem[];
  checked: LinkCheckedRow[];
  unregistered: LinkUnregisteredRow[];
  counts: LinkCounts;
};

/** `pipeline-state/funding/link-queue.json`: the link queue of the last run. */
export const LinkQueueStateSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  items: z.array(LinkQueueItemSchema).max(100_000),
});
export type LinkQueueState = z.infer<typeof LinkQueueStateSchema>;

/** The one-line run report of the `s07-money-links` output: counts only. */
export const LinkRunReportSchema = z.strictObject({
  run_id: z.string().min(1).max(64),
  loaded_cycles: z.array(CycleSchema).max(10),
  links: z.int().min(0),
  candidate_links: z.int().min(0),
  committee_links: z.int().min(0),
  queue: z.record(z.string().min(1).max(40), z.int().min(0)),
  u_links: z.int().min(0),
  party_committees: z.int().min(0),
  other_designations: z.int().min(0),
  proposals: z.int().min(0),
  unresolved_committees: z.int().min(0),
  unregistered: z.int().min(0),
  ids_missing_from_cn: z.int().min(0),
  filed_candidates: z.int().min(0),
  checked_on: IsoDateSchema,
});
export type LinkRunReport = z.infer<typeof LinkRunReportSchema>;

// ---------------------------------------------------------------------------------------------
// Campaign group

/**
 * The group a campaign's median line compares it with (PIPE-money-windows step 8; D-582 item 2):
 * `house` for a House id; for a Senate id `senate_<cycle>` when its `cn` election year is the
 * cycle's year, else `senate_later`. The group is the campaign's and does not change on 3 January.
 */
export function campaignGroupOf(
  candidateId: string,
  cycle: number,
  cn: ReadonlyMap<string, CnRow>,
): 'house' | `senate_${number}` | 'senate_later' {
  if (candidateId.startsWith('H')) {
    return 'house';
  }
  if (!candidateId.startsWith('S')) {
    throw new RangeError('a campaign group is for a House or Senate candidate id');
  }
  return cn.get(candidateId)?.electionYear === cycle
    ? (`senate_${String(cycle)}` as `senate_${number}`)
    : 'senate_later';
}

// ---------------------------------------------------------------------------------------------
// The build

type CandidateLink = {
  personKey: string;
  candidateId: string;
  cycle: number;
  method: 'congress_legislators' | 'admin';
  reviewedOn: string | null;
};

/** Where a row came from: the rule (and the reviewed candidate ids under it) or a committee entry of the file. */
type Origin = 'rule' | 'entry';

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function mapGet<K, V>(map: Map<K, V[]>, key: K): V[] {
  let list = map.get(key);
  if (list === undefined) {
    list = [];
    map.set(key, list);
  }
  return list;
}

/** The cycle of an election key `<office slug>|<YYYY-MM-DD>|<kind>|<party>`, or null. */
function cycleOfElectionKey(electionKey: string): number | null {
  const date = electionKey.split('|')[1] ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? cycleOfDate(date) : null;
}

class Queue {
  readonly #items = new Map<string, LinkQueueItem>();

  add(item: LinkQueueItem): void {
    const key = JSON.stringify([
      item.kind,
      item.personKey,
      item.cycle,
      item.candidateId,
      item.committeeId,
    ]);
    if (!this.#items.has(key)) {
      this.#items.set(key, item);
    }
  }

  sorted(): LinkQueueItem[] {
    return [...this.#items.values()].sort(
      (a, b) =>
        byText(a.kind, b.kind) ||
        byText(a.personKey ?? '', b.personKey ?? '') ||
        a.cycle - b.cycle ||
        byText(a.candidateId ?? '', b.candidateId ?? '') ||
        byText(a.committeeId ?? '', b.committeeId ?? ''),
    );
  }
}

/**
 * Builds the links of PIPE-money-links steps 1 to 6 from parsed inputs. Pure: the inputs are the
 * only source, and `checkedAt` the only clock.
 */
export function buildLinks(inputs: LinkInputs, checkedAt: string): LinkBuild {
  const loaded = new Set(inputs.loadedCycles);
  const currentCycle = Math.max(...inputs.loadedCycles);
  const counts: LinkCounts = {
    uLinks: 0,
    partyCommittees: 0,
    otherDesignations: 0,
    proposals: 0,
    unresolvedCommittees: 0,
  };
  const queue = new Queue();

  // Indexes of the loaded cycles' bulk rows.
  const cnByCycle = new Map<number, Map<string, CnRow>>();
  const cnIds = new Set<string>();
  for (const row of inputs.cn) {
    if (!loaded.has(row.cycle)) {
      continue;
    }
    let map = cnByCycle.get(row.cycle);
    if (map === undefined) {
      map = new Map();
      cnByCycle.set(row.cycle, map);
    }
    map.set(row.candidateId, row);
    cnIds.add(row.candidateId);
  }
  const cclOf = new Map<string, CclRow[]>();
  for (const row of inputs.ccl) {
    if (loaded.has(row.cycle)) {
      mapGet(cclOf, `${String(row.cycle)}|${row.candidateId}`).push(row);
    }
  }
  const cmOf = new Map<string, CmRow>();
  for (const row of inputs.cm) {
    if (loaded.has(row.cycle)) {
      cmOf.set(`${String(row.cycle)}|${row.committeeId}`, row);
    }
  }
  const cnOf = (cycle: number): ReadonlyMap<string, CnRow> => cnByCycle.get(cycle) ?? new Map();

  // The reviewed decisions of the file that this build reads: federal entries of loaded cycles.
  const entries = inputs.links.filter(
    (entry) => entry.scope === 'federal' && loaded.has(entry.cycle),
  );
  const reviewedPersonCycles = new Set(
    entries
      .filter((entry) => entry.decision === 'link' || entry.decision === 'unregistered')
      .map((entry) => `${entry.person}|${String(entry.cycle)}`),
  );
  const reviewedIds = new Set(
    entries
      .filter((entry) => entry.fec_candidate_id !== null)
      .map((entry) => `${entry.person}|${String(entry.cycle)}|${entry.fec_candidate_id ?? ''}`),
  );

  // Step 1: members, from fec_ids.
  const candidateLinks: CandidateLink[] = [];
  const memberIds = new Set(inputs.legislators.flatMap((member) => member.fecIds));
  for (const member of inputs.legislators) {
    if (member.fecIds.length === 0) {
      queue.add({
        kind: 'missing_candidate_id',
        personKey: member.personKey,
        cycle: currentCycle,
        candidateId: null,
        committeeId: null,
        evidence: { chamber: member.chamber, state: member.state },
      });
      continue;
    }
    for (const candidateId of member.fecIds) {
      for (const cycle of inputs.loadedCycles) {
        if (cnOf(cycle).has(candidateId) || cclOf.has(`${String(cycle)}|${candidateId}`)) {
          candidateLinks.push({
            personKey: member.personKey,
            candidateId,
            cycle,
            method: 'congress_legislators',
            reviewedOn: null,
          });
        }
      }
    }
  }

  // Reviewed decisions: candidate links, committee links, refusals and unregistered candidates.
  const unregistered: LinkUnregisteredRow[] = [];
  const committeeEntries: LinkEntry[] = [];
  const refusals: LinkEntry[] = [];
  for (const entry of entries) {
    if (entry.decision === 'unregistered') {
      unregistered.push({ personKey: entry.person, cycle: entry.cycle });
    } else if (entry.decision === 'no_link') {
      refusals.push(entry);
    } else if (entry.fec_committee_id !== null) {
      committeeEntries.push(entry);
    } else if (entry.fec_candidate_id !== null) {
      candidateLinks.push({
        personKey: entry.person,
        candidateId: entry.fec_candidate_id,
        cycle: entry.cycle,
        method: 'admin',
        reviewedOn: entry.decided_on,
      });
    }
  }

  // Rows, keyed by source key; the first row of a key is kept.
  const rows = new Map<string, { row: BFinanceFilerLink; origin: Origin }>();
  const put = (row: BFinanceFilerLink, origin: Origin): void => {
    if (!rows.has(row.source_key)) {
      rows.set(row.source_key, { row, origin });
    }
  };
  const committeeRow = (
    link: { personKey: string; candidateId: string; cycle: number },
    committeeId: string,
    designation: StoredDesignation,
    committeeType: string | null,
    method: BFinanceFilerLink['method'],
    reviewedOn: string | null,
  ): BFinanceFilerLink | null => {
    const cm = cmOf.get(`${String(link.cycle)}|${committeeId}`);
    const type = committeeType ?? cm?.type ?? null;
    if (cm === undefined || type === null || !STORED_TYPES.has(type)) {
      counts.unresolvedCommittees += 1;
      return null;
    }
    const linkKind = LINK_KIND[designation];
    const office = link.candidateId.charAt(0);
    return {
      source_key: financeLinkKey({
        personKey: link.personKey,
        filerId: committeeId,
        cycle: link.cycle,
      }),
      person_key: link.personKey,
      scope: 'federal',
      cycle: link.cycle,
      filer_kind: 'fec_committee',
      fec_candidate_id: link.candidateId,
      fec_committee_id: committeeId,
      state_filer_id: null,
      committee_name: cm.name,
      fec_committee_type: type as BFinanceFilerLink['fec_committee_type'],
      fec_designation: designation,
      link_kind: linkKind,
      campaign_group:
        linkKind === 'campaign' && (office === 'H' || office === 'S')
          ? campaignGroupOf(link.candidateId, link.cycle, cnOf(link.cycle))
          : null,
      method,
      reviewed_on: reviewedOn,
      checked_at: checkedAt,
    };
  };

  // Candidate rows and step 4's committees by designation, sorted so the first key wins stably.
  candidateLinks.sort(
    (a, b) =>
      byText(a.personKey, b.personKey) ||
      a.cycle - b.cycle ||
      byText(a.candidateId, b.candidateId) ||
      byText(a.method, b.method),
  );
  /** The P- and A-linked committees of each person and cycle, with the candidate id behind each. */
  const paLinked = new Map<string, Map<string, string>>();
  for (const link of candidateLinks) {
    put(
      {
        source_key: financeLinkKey({
          personKey: link.personKey,
          filerId: link.candidateId,
          cycle: link.cycle,
        }),
        person_key: link.personKey,
        scope: 'federal',
        cycle: link.cycle,
        filer_kind: 'fec_candidate',
        fec_candidate_id: link.candidateId,
        fec_committee_id: null,
        state_filer_id: null,
        committee_name: null,
        fec_committee_type: null,
        fec_designation: null,
        link_kind: null,
        campaign_group: null,
        method: link.method,
        reviewed_on: link.reviewedOn,
        checked_at: checkedAt,
      },
      'rule',
    );
    for (const ccl of cclOf.get(`${String(link.cycle)}|${link.candidateId}`) ?? []) {
      const designation = ccl.designation ?? '';
      const type = ccl.committeeType ?? cmOf.get(`${String(link.cycle)}|${ccl.committeeId}`)?.type;
      if (designation === 'U') {
        counts.uLinks += 1;
        queue.add({
          kind: 'u_link',
          personKey: link.personKey,
          cycle: link.cycle,
          candidateId: link.candidateId,
          committeeId: ccl.committeeId,
          evidence: { designation: 'U', committee_type: type ?? null },
        });
        continue;
      }
      if (type !== undefined && type !== null && PARTY_TYPES.has(type)) {
        counts.partyCommittees += 1;
        continue;
      }
      if (!(designation in LINK_KIND)) {
        counts.otherDesignations += 1;
        continue;
      }
      const row = committeeRow(
        link,
        ccl.committeeId,
        designation as StoredDesignation,
        ccl.committeeType,
        link.method,
        link.reviewedOn,
      );
      if (row === null) {
        continue;
      }
      put(row, 'rule');
      if (designation === 'P' || designation === 'A') {
        const key = `${link.personKey}|${String(link.cycle)}`;
        let map = paLinked.get(key);
        if (map === undefined) {
          map = new Map();
          paLinked.set(key, map);
        }
        if (!map.has(ccl.committeeId)) {
          map.set(ccl.committeeId, link.candidateId);
        }
      }
    }
  }

  const removeRuleRow = (personKey: string, filerId: string, cycle: number): void => {
    const key = financeLinkKey({ personKey, filerId, cycle });
    if (rows.get(key)?.origin === 'rule') {
      rows.delete(key);
    }
  };

  // A no_link entry removes the matching rows the rule made.
  for (const entry of refusals) {
    if (entry.fec_committee_id !== null) {
      removeRuleRow(entry.person, entry.fec_committee_id, entry.cycle);
      continue;
    }
    const candidateId = entry.fec_candidate_id ?? '';
    for (const [key, { row, origin }] of [...rows]) {
      if (
        origin === 'rule' &&
        row.person_key === entry.person &&
        row.cycle === entry.cycle &&
        row.fec_candidate_id === candidateId
      ) {
        rows.delete(key);
      }
    }
  }

  // Step 6: held committees. The person's principal committee whose link is not P or A, and a
  // committee P- or A-linked in an earlier loaded cycle that `cm` now types as a PAC.
  const personCycles = new Map<string, CandidateLink[]>();
  for (const link of candidateLinks) {
    mapGet(personCycles, `${link.personKey}|${String(link.cycle)}`).push(link);
  }
  for (const [key, links] of personCycles) {
    const first = links[0];
    if (first === undefined) {
      continue;
    }
    const { personKey, cycle } = first;
    const linked = paLinked.get(key) ?? new Map<string, string>();
    for (const link of links) {
      const principal = cnOf(cycle).get(link.candidateId)?.principalCommitteeId ?? null;
      if (principal === null || linked.has(principal)) {
        continue;
      }
      const ccl = (cclOf.get(`${String(cycle)}|${link.candidateId}`) ?? []).find(
        (row) => row.committeeId === principal,
      );
      queue.add({
        kind: 'principal_not_pa',
        personKey,
        cycle,
        candidateId: link.candidateId,
        committeeId: principal,
        evidence: { designation: ccl?.designation ?? null },
      });
      removeRuleRow(personKey, principal, cycle);
    }
    for (const earlier of inputs.loadedCycles) {
      if (earlier >= cycle) {
        continue;
      }
      for (const [committeeId, candidateId] of paLinked.get(`${personKey}|${String(earlier)}`) ??
        []) {
        const type = cmOf.get(`${String(cycle)}|${committeeId}`)?.type ?? null;
        if (type === null || !PAC_TYPES.has(type)) {
          continue;
        }
        queue.add({
          kind: 'recoded_committee',
          personKey,
          cycle,
          candidateId,
          committeeId,
          evidence: { earlier_cycle: earlier, committee_type: type },
        });
        removeRuleRow(personKey, committeeId, cycle);
      }
    }
  }

  // Committee links the file records, with the link kind it gives.
  for (const entry of committeeEntries) {
    const committeeId = entry.fec_committee_id ?? '';
    const linkKind = entry.link_kind;
    const ownIds = candidateLinks
      .filter((link) => link.personKey === entry.person && link.cycle === entry.cycle)
      .map((link) => link.candidateId);
    const candidateId = entry.fec_candidate_id ?? ownIds[0] ?? null;
    if (candidateId === null || linkKind === null) {
      counts.unresolvedCommittees += 1;
      continue;
    }
    const cm = cmOf.get(`${String(entry.cycle)}|${committeeId}`);
    if (cm?.type !== null && cm?.type !== undefined && PARTY_TYPES.has(cm.type)) {
      counts.partyCommittees += 1;
      continue;
    }
    const filed = (cclOf.get(`${String(entry.cycle)}|${candidateId}`) ?? []).find(
      (row) => row.committeeId === committeeId,
    );
    const known = [filed?.designation ?? null, cm?.designation ?? null];
    const designation =
      linkKind === 'leadership_pac'
        ? 'D'
        : linkKind === 'jfc'
          ? 'J'
          : (known.find((value) => value === 'P' || value === 'A') ?? null);
    if (designation === null) {
      counts.unresolvedCommittees += 1;
      continue;
    }
    const row = committeeRow(
      { personKey: entry.person, candidateId, cycle: entry.cycle },
      committeeId,
      designation,
      filed?.committeeType ?? null,
      'admin',
      entry.decided_on,
    );
    if (row !== null) {
      rows.set(row.source_key, { row, origin: 'entry' });
    }
  }

  // Step 2: new candidate ids for members, proposed and never written.
  const cnByState = new Map<string, CnRow[]>();
  const cnByPrincipal = new Map<string, CnRow[]>();
  for (const map of cnByCycle.values()) {
    for (const row of map.values()) {
      if (memberIds.has(row.candidateId)) {
        continue;
      }
      mapGet(cnByState, row.officeState ?? '').push(row);
      if (row.principalCommitteeId !== null) {
        mapGet(cnByPrincipal, row.principalCommitteeId).push(row);
      }
    }
  }
  const tokensOf = new Map<string, ReadonlySet<string>>();
  const cnTokens = (row: CnRow): ReadonlySet<string> => {
    let set = tokensOf.get(row.name);
    if (set === undefined) {
      set = new Set(nameTokens(row.name));
      tokensOf.set(row.name, set);
    }
    return set;
  };
  for (const member of inputs.legislators) {
    const linked = new Set<string>();
    for (const cycle of inputs.loadedCycles) {
      for (const committeeId of paLinked.get(`${member.personKey}|${String(cycle)}`)?.keys() ??
        []) {
        linked.add(committeeId);
      }
    }
    const proposals = new Map<string, { row: CnRow; method: string }>();
    for (const committeeId of linked) {
      for (const row of cnByPrincipal.get(committeeId) ?? []) {
        proposals.set(`${String(row.cycle)}|${row.candidateId}`, {
          row,
          method: 'linked_committee_match',
        });
      }
    }
    if (member.nameTokens.length > 0) {
      for (const row of cnByState.get(member.state) ?? []) {
        const key = `${String(row.cycle)}|${row.candidateId}`;
        const tokens = cnTokens(row);
        if (!proposals.has(key) && member.nameTokens.every((token) => tokens.has(token))) {
          proposals.set(key, { row, method: 'candidate_master_match' });
        }
      }
    }
    for (const { row, method } of proposals.values()) {
      if (reviewedIds.has(`${member.personKey}|${String(row.cycle)}|${row.candidateId}`)) {
        continue;
      }
      counts.proposals += 1;
      queue.add({
        kind: 'new_candidate_id',
        personKey: member.personKey,
        cycle: row.cycle,
        candidateId: row.candidateId,
        committeeId: row.principalCommitteeId,
        evidence: { method, office: row.office, office_state: row.officeState },
      });
    }
  }

  // Step 3: filed candidates. Every link of one waits for links.yaml (no method lets it skip review).
  for (const filed of inputs.filedCandidates) {
    const cycle = cycleOfElectionKey(filed.electionKey);
    if (cycle === null || !loaded.has(cycle)) {
      continue;
    }
    if (reviewedPersonCycles.has(`${filed.personKey}|${String(cycle)}`)) {
      continue;
    }
    if (filed.fecCandidateId !== null) {
      counts.proposals += 1;
      queue.add({
        kind: 'filed_candidate_proposal',
        personKey: filed.personKey,
        cycle,
        candidateId: filed.fecCandidateId,
        committeeId: cnOf(cycle).get(filed.fecCandidateId)?.principalCommitteeId ?? null,
        evidence: { method: 'candidate_master_match', source: filed.source },
      });
      continue;
    }
    const office = filed.officeType === 'us-house' ? 'H' : 'S';
    const district = filed.district ?? '00';
    const matches = [...cnOf(cycle).values()].filter((row) => {
      if (row.office !== office || row.officeState !== filed.state) {
        return false;
      }
      if (office === 'H' && (row.district ?? '00') !== district) {
        return false;
      }
      const tokens = cnTokens(row);
      return filed.nameTokens.length > 0 && filed.nameTokens.every((token) => tokens.has(token));
    });
    if (matches.length === 0) {
      queue.add({
        kind: 'unmatched_filed_candidate',
        personKey: filed.personKey,
        cycle,
        candidateId: null,
        committeeId: null,
        evidence: { source: filed.source, office_type: filed.officeType },
      });
      continue;
    }
    for (const row of matches) {
      counts.proposals += 1;
      queue.add({
        kind: 'filed_candidate_proposal',
        personKey: filed.personKey,
        cycle,
        candidateId: row.candidateId,
        committeeId: row.principalCommitteeId,
        evidence: { method: 'candidate_master_match', source: filed.source },
      });
    }
  }

  // Step 6 of the contract: the re-check of each covered person's ids against the loaded cn.
  const idsOf = new Map<string, Set<string>>();
  for (const member of inputs.legislators) {
    for (const cycle of inputs.loadedCycles) {
      idsOf.set(`${member.personKey}|${String(cycle)}`, new Set(member.fecIds));
    }
  }
  for (const link of candidateLinks) {
    let set = idsOf.get(`${link.personKey}|${String(link.cycle)}`);
    if (set === undefined) {
      set = new Set();
      idsOf.set(`${link.personKey}|${String(link.cycle)}`, set);
    }
    set.add(link.candidateId);
  }
  const checked: LinkCheckedRow[] = [];
  const missing = new Set<string>();
  for (const [key, ids] of idsOf) {
    const at = key.lastIndexOf('|');
    const personKey = key.slice(0, at);
    const cycle = Number(key.slice(at + 1));
    const candidateIds = [...ids].sort(byText);
    for (const id of candidateIds) {
      if (!cnIds.has(id)) {
        missing.add(`${personKey}|${id}`);
      }
    }
    checked.push({
      personKey,
      cycle,
      candidateIds,
      candidateIdsChecked: candidateIds.every((id) => cnIds.has(id)),
    });
  }
  // An id absent from every loaded cn keeps its last reviewed rows from the previous output.
  for (const row of inputs.previous) {
    if (
      row.fec_candidate_id !== null &&
      loaded.has(row.cycle) &&
      missing.has(`${row.person_key}|${row.fec_candidate_id}`)
    ) {
      put(row, 'rule');
    }
  }

  return {
    rows: [...rows.values()]
      .map(({ row }) => BFinanceFilerLinkSchema.parse(row))
      .sort((a, b) => byText(a.source_key, b.source_key)),
    queue: queue.sorted(),
    checked: checked.sort((a, b) => byText(a.personKey, b.personKey) || a.cycle - b.cycle),
    unregistered: unregistered.sort(
      (a, b) => byText(a.personKey, b.personKey) || a.cycle - b.cycle,
    ),
    counts,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading the earlier outputs

/** The file name of one dataset and cycle in the `s07-money-bulk` output: `fec-cm` 2026 is `fec_cm_2026`. */
export function moneyBulkFile(dataset: string, cycle: number): string {
  return `${dataset.replaceAll('-', '_')}_${String(cycle)}`;
}

/** Every row of one file of a stage's newest complete output, or null when it has none. */
export async function completeStageRows<T>(
  ctx: RunContext,
  stage: Parameters<typeof readStageRows>[1],
  file: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const meta = await readStageMeta(ctx.bucket, stage, SCOPE);
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    return null;
  }
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx, stage, SCOPE, file, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      return null;
    }
    throw error;
  }
  return rows;
}

/** A cycle's parsed `cm`, `cn` or `ccl` rows from the newest `s07-money-bulk` output. */
export function readBulkRows<T>(
  ctx: RunContext,
  dataset: 'fec-cm' | 'fec-cn' | 'fec-ccl',
  cycle: number,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  return completeStageRows(ctx, BULK_STAGE, moneyBulkFile(dataset, cycle), schema);
}

/** The federal cycles `data/funding/scopes.yaml` loads. */
export function federalCycles(files: FundingFiles): number[] {
  const federal = files.scopes.find((scope) => scope.scope === 'federal');
  return federal === undefined ? [] : [...federal.cycles];
}

/** The filings of a federal office as the link build reads them, with the election key of their race. */
export function filedCandidatesOf(
  filings: readonly FederalFiling[],
  elections: readonly FederalElection[],
): FiledCandidate[] {
  return filings.map((filing) => {
    const election = elections.find(
      (candidate) =>
        candidate.officeKey === filing.officeKey &&
        candidate.date === filing.electionDate &&
        candidate.kind === filing.electionKind,
    );
    return {
      personKey: `filing:${filing.filingKey}`,
      filingKey: filing.filingKey,
      officeKey: filing.officeKey,
      officeType: filing.officeType,
      state: filing.state,
      district: filing.district,
      electionKey:
        election?.electionKey ??
        `${filing.officeKey}|${filing.electionDate}|${filing.electionKind}|`,
      source: filing.source,
      fecCandidateId: filing.fecCandidateId,
      nameTokens: nameTokens(
        [filing.firstName, filing.middleName, filing.lastName, filing.suffix]
          .filter((part): part is string => part !== null)
          .join(' '),
      ),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The stage

function failed(name: string, detail: string): StageResult {
  return { files: [], checks: [{ name, passed: false, detail }], datasets: {} };
}

/**
 * `money-links` (stage `s07-money-links`, scope `US`): reads the legislators, the federal filings
 * and the loaded cycles' `cn`, `ccl` and `cm` rows, builds the links and writes `links`,
 * `checked`, `unregistered`, `queue` and `run_report`, and the queue to
 * `pipeline-state/funding/link-queue.json`. Nothing queued is written as a row.
 */
export async function runMoneyLinks(ctx: RunContext, opts: StageOptions): Promise<StageResult> {
  const files = loadFundingFiles(repoRoot());
  const loadedCycles = federalCycles(files);
  if (loadedCycles.length === 0) {
    return failed('input:scopes', 'no federal cycles are loaded');
  }
  const legislators = await loadLegislators(ctx);
  if (legislators.length === 0) {
    return failed('input:congress-legislators', 'no complete edition');
  }
  const cn: CnRow[] = [];
  const ccl: CclRow[] = [];
  const cm: CmRow[] = [];
  for (const cycle of loadedCycles) {
    const read = {
      cn: await readBulkRows(ctx, 'fec-cn', cycle, CnRowSchema),
      ccl: await readBulkRows(ctx, 'fec-ccl', cycle, CclRowSchema),
      cm: await readBulkRows(ctx, 'fec-cm', cycle, CmRowSchema),
    };
    for (const [dataset, rows] of Object.entries(read)) {
      if (rows === null) {
        return failed(
          `input:${BULK_STAGE}`,
          `fec-${dataset} ${String(cycle)} has no complete output`,
        );
      }
    }
    cn.push(...(read.cn ?? []));
    ccl.push(...(read.ccl ?? []));
    cm.push(...(read.cm ?? []));
  }
  const offices = await loadFederalOffices(ctx);
  const elections = await loadFederalElections(ctx, offices);
  const filedCandidates = filedCandidatesOf(await loadFederalFilings(ctx, offices), elections);
  const previous =
    (await completeStageRows(ctx, MONEY_LINKS_STAGE, 'links', BFinanceFilerLinkSchema)) ?? [];

  const build = buildLinks(
    { legislators, filedCandidates, cn, ccl, cm, links: files.links, loadedCycles, previous },
    ctx.now.toISOString(),
  );
  const queueSizes: Record<string, number> = {};
  for (const item of build.queue) {
    queueSizes[item.kind] = (queueSizes[item.kind] ?? 0) + 1;
  }
  const report: LinkRunReport = {
    run_id: ctx.runId,
    loaded_cycles: loadedCycles,
    links: build.rows.length,
    candidate_links: build.rows.filter((row) => row.filer_kind === 'fec_candidate').length,
    committee_links: build.rows.filter((row) => row.filer_kind === 'fec_committee').length,
    queue: queueSizes,
    u_links: build.counts.uLinks,
    party_committees: build.counts.partyCommittees,
    other_designations: build.counts.otherDesignations,
    proposals: build.counts.proposals,
    unresolved_committees: build.counts.unresolvedCommittees,
    unregistered: build.unregistered.length,
    ids_missing_from_cn: build.checked.filter((row) => !row.candidateIdsChecked).length,
    filed_candidates: filedCandidates.length,
    checked_on: ctx.today,
  };
  const written = [
    await writeStageRows(opts.out, 'links', BFinanceFilerLinkSchema, build.rows),
    await writeStageRows(opts.out, 'checked', LinkCheckedRowSchema, build.checked),
    await writeStageRows(opts.out, 'unregistered', LinkUnregisteredRowSchema, build.unregistered),
    await writeStageRows(opts.out, 'queue', LinkQueueItemSchema, build.queue),
    await writeStageRows(opts.out, 'run_report', LinkRunReportSchema, [report]),
  ];
  if (!opts.dryRun) {
    await ctx.bucket.putJson(
      bucketKeys.fundingStateKey('link-queue.json'),
      { version: 1, updated_at: ctx.now.toISOString(), items: build.queue },
      LinkQueueStateSchema,
    );
  }
  ctx.log.info('money.links_built', {
    links: report.links,
    queue: build.queue.length,
    uLinks: report.u_links,
    proposals: report.proposals,
  });
  return {
    files: written,
    checks: [
      {
        name: 'filings_loaded',
        passed: filedCandidates.length > 0,
        detail: `filed candidates of federal offices: ${String(filedCandidates.length)}`,
      },
    ],
    datasets: {},
  };
}

export const moneyLinksStage: StageModule = Object.freeze({
  id: MONEY_LINKS_STAGE,
  milestone: 14,
  blockingChecks: ['input'],
  states: () => Promise.resolve([SCOPE]),
  run: (ctx: RunContext, _state: string, opts: StageOptions) => runMoneyLinks(ctx, opts),
});
