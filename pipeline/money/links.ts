// PIPE-money-links: ties covered people and filed candidates to FEC candidate ids, and candidate
// ids to committees by `ccl` designation. Only the links the rule settles (the congress-legislators
// `fec_ids`) or `data/funding/links.yaml` records become rows; every other case goes to the link
// queue for the owner and is never a row (D-583 item 2). A `U` link and a party committee are never
// stored, whatever the file says. Candidate names are read for matching only and never written.
// Step 7 proposes a sponsor for each leadership PAC the `ccl` links do not tie to a covered person;
// a proposal is only ever queued, and a sponsor link is a row only once `links.yaml` records it.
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
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import { leadershipSponsors } from '../sources/fec/openfec.ts';
import {
  loadFederalElections,
  loadFederalExecutives,
  loadFederalFilings,
  loadFederalOffices,
  loadLegislators,
  loadPastLegislators,
  nameTokens,
  readStageRows,
  writeStageRows,
} from './inputs.ts';
import type { FederalExecutive, FederalFiling } from './inputs.ts';
import { bulkMetaCycles } from './bulk.ts';
import { cycleOfDate, cycleOfYear } from './period.ts';
import { continueCampaigns } from './window-links.ts';
import { loadPublishedPeopleKeys } from '../records/inputs.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';
import {
  CclRowSchema,
  CmRowSchema,
  CnRowSchema,
  FilingLogEntrySchema,
  LeadershipRowSchema,
  LinkQueueItemSchema,
} from './types.ts';
import type {
  BFinanceFilerLink,
  CclRow,
  CmRow,
  CnRow,
  FederalElection,
  FiledCandidate,
  FilingLogEntry,
  LeadershipRow,
  Legislator,
  LinkQueueItem,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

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
  /** Past members of Congress (from `legislators-historical.yaml`) whose links stay preserved. */
  pastLegislators?: readonly Legislator[];
  /** Current President and Vice President (from `s02-known/US`). */
  executives?: readonly FederalExecutive[];
  filedCandidates: readonly FiledCandidate[];
  cn: readonly CnRow[];
  ccl: readonly CclRow[];
  cm: readonly CmRow[];
  links: FundingFiles['links'];
  loadedCycles: readonly number[];
  /** The last good output, for an id that left `cn` or a departing member's closed cycles. */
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

const SponsorSourceSchema = z.enum(['api', 'keyless', 'mixed']);

/** Step 7's counts of one cycle, in the run report. */
export const SponsorCycleReportSchema = z.strictObject({
  cycle: CycleSchema,
  source: SponsorSourceSchema,
  leadership_pacs: z.int().min(0),
  linked_by_ccl: z.int().min(0),
  api: z.int().min(0),
  form1: z.int().min(0),
  name: z.int().min(0),
  none: z.int().min(0),
  ambiguous: z.int().min(0),
});
export type SponsorCycleReport = z.infer<typeof SponsorCycleReportSchema>;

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
  sponsors: z.strictObject({
    source: z.record(z.string().regex(/^\d{4}$/), SponsorSourceSchema),
    cycles: z.array(SponsorCycleReportSchema).max(10),
  }),
  lookups_skipped: z.array(z.string().min(1).max(60)).max(20),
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

/** The queue's order: kind, person, cycle, candidate id, committee id. */
function byQueueOrder(a: LinkQueueItem, b: LinkQueueItem): number {
  return (
    byText(a.kind, b.kind) ||
    byText(a.personKey ?? '', b.personKey ?? '') ||
    a.cycle - b.cycle ||
    byText(a.candidateId ?? '', b.candidateId ?? '') ||
    byText(a.committeeId ?? '', b.committeeId ?? '')
  );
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
    return [...this.#items.values()].sort(byQueueOrder);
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

  // Step 1: members, past members (departing Congress), and federal executives, from fec_ids.
  const candidateLinks: CandidateLink[] = [];
  const currentMemberKeys = new Set(inputs.legislators.map((member) => member.personKey));
  const pastLegislators = (inputs.pastLegislators ?? []).filter(
    (member) => !currentMemberKeys.has(member.personKey),
  );
  const executives = (inputs.executives ?? []).filter(
    (executive) => !currentMemberKeys.has(executive.personKey),
  );
  const memberIds = new Set([
    ...inputs.legislators.flatMap((member) => member.fecIds),
    ...pastLegislators.flatMap((member) => member.fecIds),
    ...executives.flatMap((executive) => executive.fecIds),
  ]);
  // Unambiguous statutory FEC candidate lookup for newly sworn-in members (e.g., mid-term special
  // election winners) whose `fec_ids` column is still empty in `legislators-current.csv`. Requires
  // an exact, unique 1-to-1 match in `cn` on cycle, office, state, district, statutory status `C`,
  // same-cycle election year (including odd-year special elections), and full name tokens.
  const memberTokensCache = new Map<string, ReadonlySet<string>>();
  const candidateTokens = (row: CnRow): ReadonlySet<string> => {
    let set = memberTokensCache.get(row.name);
    if (set === undefined) {
      set = new Set(nameTokens(row.name));
      memberTokensCache.set(row.name, set);
    }
    return set;
  };
  const missingFecMembers = inputs.legislators.filter((member) => member.fecIds.length === 0);
  const resolvedSpecialLinks = new Map<string, { candidateId: string; cycle: number }[]>();
  if (missingFecMembers.length > 0) {
    const claimedByCycle = new Map<string, number>();
    const perMemberMatches: { member: Legislator; cycle: number; row: CnRow }[] = [];
    for (const member of missingFecMembers) {
      if (member.nameTokens.length < 2) continue;
      const office = member.chamber === 'house' ? 'H' : 'S';
      const district =
        office === 'H' && member.district !== null ? member.district.padStart(2, '0') : null;
      if (office === 'H' && district === null) continue;
      for (const cycle of inputs.loadedCycles) {
        const matches = [...cnOf(cycle).values()].filter((row) => {
          if (memberIds.has(row.candidateId)) return false;
          if (row.office !== office || row.officeState !== member.state) return false;
          if (office === 'H' && (row.district ?? '00') !== district) return false;
          if (row.status !== 'C') return false;
          if (row.electionYear === null || cycleOfYear(row.electionYear) !== cycle) return false;
          const tokens = candidateTokens(row);
          return member.nameTokens.every((token) => tokens.has(token));
        });
        if (matches.length !== 1) continue;
        const match = matches[0];
        if (match === undefined) continue;
        const claimKey = `${String(cycle)}|${match.candidateId}`;
        claimedByCycle.set(claimKey, (claimedByCycle.get(claimKey) ?? 0) + 1);
        perMemberMatches.push({ member, cycle, row: match });
      }
    }
    for (const { member, cycle, row } of perMemberMatches) {
      if (claimedByCycle.get(`${String(cycle)}|${row.candidateId}`) !== 1) continue;
      mapGet(resolvedSpecialLinks, member.personKey).push({
        candidateId: row.candidateId,
        cycle,
      });
      memberIds.add(row.candidateId);
    }
  }

  for (const member of inputs.legislators) {
    if (member.fecIds.length === 0) {
      const resolved = resolvedSpecialLinks.get(member.personKey);
      if (resolved !== undefined && resolved.length > 0) {
        for (const match of resolved) {
          candidateLinks.push({
            personKey: member.personKey,
            candidateId: match.candidateId,
            cycle: match.cycle,
            method: 'congress_legislators',
            reviewedOn: null,
          });
        }
        continue;
      }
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
  // Departing / past members keep their historical links across loaded cycles without queueing new proposals.
  for (const member of pastLegislators) {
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
  // Federal executives (President and Vice President): link any known prior fec_ids.
  for (const executive of executives) {
    for (const candidateId of executive.fecIds) {
      for (const cycle of inputs.loadedCycles) {
        if (cnOf(cycle).has(candidateId) || cclOf.has(`${String(cycle)}|${candidateId}`)) {
          candidateLinks.push({
            personKey: executive.personKey,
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

  // Step 2b: presidential candidate ids for current President and Vice President, proposed only.
  if (executives.length > 0) {
    const presidentialCn: CnRow[] = [];
    for (const map of cnByCycle.values()) {
      for (const row of map.values()) {
        if (row.office === 'P') {
          presidentialCn.push(row);
        }
      }
    }
    for (const executive of executives) {
      if (executive.nameTokens.length === 0) {
        continue;
      }
      for (const row of presidentialCn) {
        if (reviewedIds.has(`${executive.personKey}|${String(row.cycle)}|${row.candidateId}`)) {
          continue;
        }
        const tokens = cnTokens(row);
        if (executive.nameTokens.every((token) => tokens.has(token))) {
          counts.proposals += 1;
          queue.add({
            kind: 'new_candidate_id',
            personKey: executive.personKey,
            cycle: row.cycle,
            candidateId: row.candidateId,
            committeeId: row.principalCommitteeId,
            evidence: {
              method: 'candidate_master_match',
              office: row.office,
              office_state: row.officeState,
            },
          });
        }
      }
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
  // Also preserve closed-cycle (< currentCycle) links of departing bioguide members when not
  // refused by links.yaml, so turnover never erases historical campaigns before historical files update.
  const refusedPersonCycle = (row: BFinanceFilerLink): boolean =>
    refusals.some(
      (entry) =>
        entry.person === row.person_key &&
        entry.cycle === row.cycle &&
        ((entry.fec_committee_id !== null && entry.fec_committee_id === row.fec_committee_id) ||
          (entry.fec_committee_id === null && entry.fec_candidate_id === row.fec_candidate_id)),
    );
  const pastMemberKeys = new Set(pastLegislators.map((member) => member.personKey));
  for (const row of inputs.previous) {
    if (
      row.fec_candidate_id !== null &&
      loaded.has(row.cycle) &&
      missing.has(`${row.person_key}|${row.fec_candidate_id}`)
    ) {
      put(row, 'rule');
      continue;
    }
    if (
      row.scope === 'federal' &&
      loaded.has(row.cycle) &&
      row.cycle < currentCycle &&
      row.person_key.startsWith('bioguide:') &&
      !currentMemberKeys.has(row.person_key) &&
      !pastMemberKeys.has(row.person_key) &&
      !refusedPersonCycle(row)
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
// Step 7: leadership PAC sponsors

/** What a sponsor proposal rests on: ids, codes and counts only, never a name. */
export type SponsorEvidence = {
  method: 'api' | 'form1' | 'leadership_file_name';
  candidateId: string | null;
  fileNumber: number | null;
  tokensMatched: number | null;
  candidates: number;
};

/** A person step 7 may propose as a sponsor: a member or a filed candidate, with their ids. */
export type SponsorCoveredPerson = {
  personKey: string;
  candidateIds: readonly string[];
  nameTokens: readonly string[];
};

export type SponsorCounts = {
  leadershipPacs: number;
  linkedByCcl: number;
  api: number;
  form1: number;
  name: number;
  none: number;
  ambiguous: number;
};

/**
 * The leadership PACs of a cycle (the committees `cm` designates D), split into those the cycle's
 * `ccl` already links with designation D to a covered person's candidate id and the rest. `cm` is
 * the cycle's committee master, keyed by committee id.
 */
export function leadershipPacsOf(input: {
  cycle: number;
  ccl: readonly CclRow[];
  cm: ReadonlyMap<string, CmRow>;
  covered: readonly SponsorCoveredPerson[];
}): { pacs: string[]; linkedByCcl: string[]; unlinked: string[] } {
  const coveredIds = new Set(input.covered.flatMap((person) => person.candidateIds));
  const pacs = [...input.cm.values()]
    .filter((row) => row.cycle === input.cycle && row.designation === 'D')
    .map((row) => row.committeeId);
  const linked = new Set(
    input.ccl
      .filter(
        (row) =>
          row.cycle === input.cycle && row.designation === 'D' && coveredIds.has(row.candidateId),
      )
      .map((row) => row.committeeId),
  );
  const sorted = [...new Set(pacs)].sort(byText);
  return {
    pacs: sorted,
    linkedByCcl: sorted.filter((id) => linked.has(id)),
    unlinked: sorted.filter((id) => !linked.has(id)),
  };
}

/**
 * Step 7's proposals for one cycle (PIPE-money-links). For each leadership PAC that `ccl` does
 * not already tie to a covered person: an OpenFEC or Form 1 sponsor id, or a sponsor id read from
 * the leadership file, that is one of a covered person's candidate ids proposes that person;
 * otherwise every covered person all of whose name tokens appear among the sponsor name's tokens is
 * proposed. A proposal is a queue item and never a row (D-583 item 2): a sponsor link becomes a row
 * only through a reviewed `links.yaml` entry, which `buildLinks` writes. A proposal the file has
 * already ruled on (`link` with `leadership_pac`, or `no_link`), or whose committee is already a
 * row of that person and cycle, is not queued. Pure.
 */
export function proposeSponsors(input: {
  cycle: number;
  leadership: readonly LeadershipRow[];
  ccl: readonly CclRow[];
  cm: ReadonlyMap<string, CmRow>;
  covered: readonly SponsorCoveredPerson[];
  apiSponsors: ReadonlyMap<string, string[]> | null;
  form1Sponsors: ReadonlyMap<string, { candidateId: string | null; fileNumber: number }>;
  links: FundingFiles['links'];
  existing: readonly BFinanceFilerLink[];
}): { queue: LinkQueueItem[]; counts: SponsorCounts } {
  const { cycle } = input;
  const split = leadershipPacsOf(input);
  const counts: SponsorCounts = {
    leadershipPacs: split.pacs.length,
    linkedByCcl: split.linkedByCcl.length,
    api: 0,
    form1: 0,
    name: 0,
    none: 0,
    ambiguous: 0,
  };
  const personOfId = new Map<string, string>();
  for (const person of input.covered) {
    for (const id of person.candidateIds) {
      if (!personOfId.has(id)) {
        personOfId.set(id, person.personKey);
      }
    }
  }
  const leadershipOf = new Map<string, LeadershipRow>();
  for (const row of input.leadership) {
    if (row.cycle === cycle && !leadershipOf.has(row.committeeId)) {
      leadershipOf.set(row.committeeId, row);
    }
  }
  const ruled = new Set(
    input.links
      .filter(
        (entry) =>
          entry.scope === 'federal' &&
          entry.cycle === cycle &&
          entry.fec_committee_id !== null &&
          (entry.decision === 'no_link' ||
            (entry.decision === 'link' && entry.link_kind === 'leadership_pac')),
      )
      .map((entry) => `${entry.person}|${entry.fec_committee_id ?? ''}`),
  );
  for (const row of input.existing) {
    if (row.scope === 'federal' && row.cycle === cycle && row.fec_committee_id !== null) {
      ruled.add(`${row.person_key}|${row.fec_committee_id}`);
    }
  }

  /** The covered persons a list of sponsor ids names, each with the id that named them. */
  const byIds = (ids: readonly (string | null)[]): Map<string, string> => {
    const found = new Map<string, string>();
    for (const id of ids) {
      const person = id === null ? undefined : personOfId.get(id);
      if (id !== null && person !== undefined && !found.has(person)) {
        found.set(person, id);
      }
    }
    return found;
  };

  const queue: LinkQueueItem[] = [];
  for (const committeeId of split.unlinked) {
    type Proposal = { personKey: string; candidateId: string | null; tokens: number | null };
    let method: SponsorEvidence['method'] | null = null;
    let fileNumber: number | null = null;
    let proposals: Proposal[] = [];
    const fromApi = byIds(input.apiSponsors?.get(committeeId) ?? []);
    const form1 = input.form1Sponsors.get(committeeId);
    const fromForm1 = byIds([form1?.candidateId ?? null]);
    const fileRow = leadershipOf.get(committeeId);
    const fromFile = byIds([fileRow?.sponsorCandidateId ?? null]);
    const asProposals = (found: Map<string, string>): Proposal[] =>
      [...found].map(([personKey, candidateId]) => ({ personKey, candidateId, tokens: null }));
    if (fromApi.size > 0) {
      method = 'api';
      proposals = asProposals(fromApi);
    } else if (fromForm1.size > 0) {
      method = 'form1';
      fileNumber = form1?.fileNumber ?? null;
      proposals = asProposals(fromForm1);
    } else if (fromFile.size > 0) {
      method = 'leadership_file_name';
      proposals = asProposals(fromFile);
    } else if (fileRow?.sponsorName !== null && fileRow?.sponsorName !== undefined) {
      const tokens = new Set(nameTokens(fileRow.sponsorName));
      const named = input.covered.filter(
        (person) =>
          person.nameTokens.length > 0 && person.nameTokens.every((token) => tokens.has(token)),
      );
      const seen = new Set<string>();
      for (const person of named) {
        if (!seen.has(person.personKey)) {
          seen.add(person.personKey);
          proposals.push({
            personKey: person.personKey,
            candidateId: null,
            tokens: person.nameTokens.length,
          });
        }
      }
      if (proposals.length > 0) {
        method = 'leadership_file_name';
      }
    }
    if (method === null) {
      counts.none += 1;
      continue;
    }
    if (method === 'api') {
      counts.api += 1;
    } else if (method === 'form1') {
      counts.form1 += 1;
    } else {
      counts.name += 1;
    }
    if (proposals.length >= 2) {
      counts.ambiguous += 1;
    }
    for (const proposal of proposals) {
      if (ruled.has(`${proposal.personKey}|${committeeId}`)) {
        continue;
      }
      const evidence: SponsorEvidence = {
        method,
        candidateId: proposal.candidateId,
        fileNumber,
        tokensMatched: proposal.tokens,
        candidates: proposals.length,
      };
      queue.push({
        kind: 'leadership_sponsor',
        personKey: proposal.personKey,
        cycle,
        candidateId: proposal.candidateId,
        committeeId,
        evidence: { ...evidence },
      });
    }
  }
  return { queue: queue.map((item) => LinkQueueItemSchema.parse(item)).sort(byQueueOrder), counts };
}

/** The newest Form 1 (`F1`, `F1N` or `F1A`) of each committee in the filings log. */
function newestForm1Of(log: readonly FilingLogEntry[]): Map<string, FilingLogEntry> {
  const order = (entry: FilingLogEntry) =>
    `${entry.filedOn ?? entry.coverageThrough ?? ''}|${String(entry.fileNumber).padStart(8, '0')}`;
  const out = new Map<string, FilingLogEntry>();
  for (const entry of log) {
    if (!/^F1[NA]?$/.test(entry.form)) {
      continue;
    }
    const seen = out.get(entry.committeeId);
    if (seen === undefined || order(entry) > order(seen)) {
      out.set(entry.committeeId, entry);
    }
  }
  return out;
}

/**
 * Step 7's evidence, the one I/O step: with `FEC_API_KEY`, OpenFEC's sponsors of each cycle's
 * leadership PACs; for every unlinked committee the API gave no sponsor id (no key, a 429, or an
 * empty list), the sponsor id of its newest Form 1 in the filings log, read from the posted file and
 * deleted at once. The rest fall to the leadership file's sponsor name in `proposeSponsors`.
 * `lookupsSkipped` names `leadership_sponsors` when the API was not used for a cycle.
 */
export async function gatherSponsorEvidence(
  ctx: RunContext,
  input: {
    cycles: readonly number[];
    unlinked: ReadonlyMap<number, readonly string[]>;
    log: readonly FilingLogEntry[];
  },
  mapping?: FecMapping,
): Promise<{
  api: Map<number, Map<string, string[]>> | null;
  form1: Map<string, { candidateId: string | null; fileNumber: number }>;
  lookupsSkipped: string[];
}> {
  const lookupsSkipped = new Set<string>();
  let api: Map<number, Map<string, string[]>> | null = null;
  if (ctx.env.FEC_API_KEY === null) {
    lookupsSkipped.add('leadership_sponsors');
  } else {
    api = new Map();
    for (const cycle of input.cycles) {
      const answer = await leadershipSponsors(ctx, cycle);
      if (answer instanceof Map) {
        api.set(cycle, answer);
      } else {
        lookupsSkipped.add('leadership_sponsors');
      }
    }
  }

  const wanted = new Set<string>();
  for (const cycle of input.cycles) {
    const answered = api?.get(cycle);
    for (const committeeId of input.unlinked.get(cycle) ?? []) {
      if ((answered?.get(committeeId) ?? []).length === 0) {
        wanted.add(committeeId);
      }
    }
  }
  const form1 = new Map<string, { candidateId: string | null; fileNumber: number }>();
  const newest = newestForm1Of(input.log);
  let fecMapping = mapping ?? null;
  const tally = { read: 0, notInLog: 0, unread: 0, deferred: 0 };
  let stop = false;
  for (const committeeId of [...wanted].sort(byText)) {
    const entry = newest.get(committeeId);
    if (entry === undefined) {
      tally.notInLog += 1;
      continue;
    }
    if (stop) {
      tally.deferred += 1;
      continue;
    }
    const req = { committeeId, fileNumber: entry.fileNumber, filedOn: entry.filedOn };
    const result = await fetchPostedFiling(ctx, req);
    if (result.kind !== 'ok') {
      // A refused Form 1 leaves the committee on the name path; the daily cap stops the rest.
      stop = result.kind === 'deferred';
      tally.unread += 1;
      continue;
    }
    try {
      fecMapping ??= loadFecMapping(repoRoot());
      const read = readFiling(result.bytes, fecMapping, {
        fileNumber: entry.fileNumber,
        lines: ['F1'],
      });
      const row = read.kind === 'ok' ? read.rows.find((r) => r.type === 'F1') : undefined;
      if (row?.type === 'F1') {
        form1.set(committeeId, {
          candidateId: row.leadershipSponsorCandidateId,
          fileNumber: entry.fileNumber,
        });
        tally.read += 1;
      } else {
        tally.unread += 1;
      }
    } finally {
      // The raw filing names people; it is deleted as soon as it is read (INV-86).
      await deletePostedFiling(ctx, req);
    }
  }
  ctx.log.info('money.sponsor_evidence', {
    apiCycles: api?.size ?? 0,
    form1Wanted: wanted.size,
    form1Read: tally.read,
    form1NotInLog: tally.notInLog,
    form1Unread: tally.unread,
    form1Deferred: tally.deferred,
  });
  return { api, form1, lookupsSkipped: [...lookupsSkipped].sort(byText) };
}

/** The persons step 7 may propose: members, executives, and filed candidates with their ids. */
export function sponsorCoveredPersons(
  legislators: readonly Legislator[],
  filedCandidates: readonly FiledCandidate[],
  rows: readonly BFinanceFilerLink[],
  executives: readonly FederalExecutive[] = [],
): SponsorCoveredPerson[] {
  const linkedIds = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.filer_kind === 'fec_candidate' && row.fec_candidate_id !== null) {
      const set = linkedIds.get(row.person_key) ?? new Set<string>();
      set.add(row.fec_candidate_id);
      linkedIds.set(row.person_key, set);
    }
  }
  const out = new Map<string, SponsorCoveredPerson>();
  for (const member of legislators) {
    out.set(member.personKey, {
      personKey: member.personKey,
      candidateIds: [
        ...new Set([...member.fecIds, ...(linkedIds.get(member.personKey) ?? [])]),
      ].sort(byText),
      nameTokens: member.nameTokens,
    });
  }
  for (const executive of executives) {
    if (out.has(executive.personKey)) {
      continue;
    }
    out.set(executive.personKey, {
      personKey: executive.personKey,
      candidateIds: [
        ...new Set([...executive.fecIds, ...(linkedIds.get(executive.personKey) ?? [])]),
      ].sort(byText),
      nameTokens: executive.nameTokens,
    });
  }
  for (const filed of filedCandidates) {
    if (out.has(filed.personKey)) {
      continue;
    }
    out.set(filed.personKey, {
      personKey: filed.personKey,
      candidateIds: [...(linkedIds.get(filed.personKey) ?? [])].sort(byText),
      nameTokens: filed.nameTokens,
    });
  }
  return [...out.values()].sort((a, b) => byText(a.personKey, b.personKey));
}

/** The source of a cycle's sponsor evidence, for the run report. */
function sponsorSource(apiUsed: boolean, counts: SponsorCounts): SponsorCycleReport['source'] {
  if (!apiUsed) {
    return 'keyless';
  }
  return counts.form1 + counts.name > 0 ? 'mixed' : 'api';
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

/** `pipeline-state/funding/filings.ndjson.gz`, or [] when it does not exist. */
async function readFilingsLog(ctx: RunContext): Promise<FilingLogEntry[]> {
  const found = await ctx.bucket.getStream(bucketKeys.fundingStateKey('filings.ndjson.gz'));
  if (found === null) {
    return [];
  }
  const out: FilingLogEntry[] = [];
  for await (const entry of readNdjsonGz(found.body, FilingLogEntrySchema)) {
    out.push(entry);
  }
  return out;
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
 * `pipeline-state/funding/link-queue.json`. Step 7 then adds the leadership PAC sponsor proposals to
 * the queue, with their counts and the skipped lookups in the run report. Nothing queued is written
 * as a row.
 */
export async function runMoneyLinks(ctx: RunContext, opts: StageOptions): Promise<StageResult> {
  const files = loadFundingFiles(repoRoot());
  const configuredCycles = federalCycles(files).sort((a, b) => a - b);
  if (configuredCycles.length === 0) {
    return failed('input:scopes', 'no federal cycles are loaded');
  }
  const legislators = await loadLegislators(ctx);
  if (legislators.length === 0) {
    return failed('input:congress-legislators', 'no complete edition');
  }
  const currentCycle = cycleOfDate(ctx.today);
  const bulkMeta = await readStageMeta(ctx.bucket, BULK_STAGE, SCOPE);
  const publishedCycles = bulkMeta === null ? new Set<number>() : bulkMetaCycles(bulkMeta);
  const previous =
    (await completeStageRows(ctx, MONEY_LINKS_STAGE, 'links', BFinanceFilerLinkSchema)) ?? [];
  const previousCycles = new Set(previous.map((row) => row.cycle));

  const loadedCycles: number[] = [];
  const cn: CnRow[] = [];
  const ccl: CclRow[] = [];
  const cm: CmRow[] = [];
  for (const cycle of configuredCycles) {
    if (cycle > currentCycle && !publishedCycles.has(cycle)) {
      continue;
    }
    const read = {
      cn: await readBulkRows(ctx, 'fec-cn', cycle, CnRowSchema),
      ccl: await readBulkRows(ctx, 'fec-ccl', cycle, CclRowSchema),
      cm: await readBulkRows(ctx, 'fec-cm', cycle, CmRowSchema),
    };
    const anyMissing = read.cn === null || read.ccl === null || read.cm === null;
    if (anyMissing && cycle > currentCycle) {
      continue;
    }
    if (anyMissing && cycle === currentCycle && !previousCycles.has(cycle)) {
      ctx.log.info('money.cycle_bulk_unpublished', { cycle });
      loadedCycles.push(cycle);
      continue;
    }
    for (const [dataset, rows] of Object.entries(read)) {
      if (rows === null) {
        return failed(
          `input:${BULK_STAGE}`,
          `fec-${dataset} ${String(cycle)} has no complete output`,
        );
      }
    }
    loadedCycles.push(cycle);
    appendAll(cn, read.cn ?? []);
    appendAll(ccl, read.ccl ?? []);
    appendAll(cm, read.cm ?? []);
  }
  const offices = await loadFederalOffices(ctx);
  const elections = await loadFederalElections(ctx, offices);
  const filedCandidates = filedCandidatesOf(await loadFederalFilings(ctx, offices), elections);
  const pastLegislators = await loadPastLegislators(ctx);
  const executives = await loadFederalExecutives(ctx, pastLegislators);

  const inputs = {
    legislators,
    pastLegislators,
    executives,
    filedCandidates,
    cn,
    ccl,
    cm,
    links: files.links,
    loadedCycles,
    previous,
  };
  const build = buildLinks(inputs, ctx.now.toISOString());
  const continuing = await continueCampaigns(inputs, build, ctx.today, async () => {
    const checked = await completeStageRows(
      ctx,
      MONEY_LINKS_STAGE,
      'checked',
      LinkCheckedRowSchema,
    );
    if (checked === null) return null;
    const published = await loadPublishedPeopleKeys(ctx);
    return published === null ? null : { people: published.keys, checked };
  });
  if (continuing === null)
    return failed(
      'input:campaign_continuation',
      'prior identity checks or published people unavailable',
    );
  if (continuing.rows.length) {
    appendAll(build.rows, continuing.rows);
    appendAll(build.checked, continuing.checked);
    build.rows.sort((a, b) => byText(a.source_key, b.source_key));
    build.checked.sort((a, b) => byText(a.personKey, b.personKey) || a.cycle - b.cycle);
  }

  // Step 7: leadership PAC sponsors, proposed and queued, never written as rows.
  const covered = sponsorCoveredPersons(legislators, filedCandidates, build.rows, executives);
  const cmOfCycle = new Map<number, Map<string, CmRow>>();
  for (const row of cm) {
    const map = cmOfCycle.get(row.cycle) ?? new Map<string, CmRow>();
    map.set(row.committeeId, row);
    cmOfCycle.set(row.cycle, map);
  }
  const unlinked = new Map<number, string[]>();
  for (const cycle of loadedCycles) {
    unlinked.set(
      cycle,
      leadershipPacsOf({ cycle, ccl, cm: cmOfCycle.get(cycle) ?? new Map(), covered }).unlinked,
    );
  }
  const evidence = await gatherSponsorEvidence(ctx, {
    cycles: loadedCycles,
    unlinked,
    log: await readFilingsLog(ctx),
  });
  const sponsorItems: LinkQueueItem[] = [];
  const sponsorCycles: SponsorCycleReport[] = [];
  for (const cycle of loadedCycles) {
    // A cycle with no leadership output (or one of an older shape) proposes by ids only.
    const leadership =
      (await completeStageRows(
        ctx,
        BULK_STAGE,
        moneyBulkFile('fec-leadership', cycle),
        LeadershipRowSchema,
      )) ?? [];
    const proposed = proposeSponsors({
      cycle,
      leadership,
      ccl,
      cm: cmOfCycle.get(cycle) ?? new Map(),
      covered,
      apiSponsors: evidence.api?.get(cycle) ?? null,
      form1Sponsors: evidence.form1,
      links: files.links,
      existing: build.rows,
    });
    appendAll(sponsorItems, proposed.queue);
    const c = proposed.counts;
    sponsorCycles.push({
      cycle,
      source: sponsorSource(evidence.api?.has(cycle) === true, c),
      leadership_pacs: c.leadershipPacs,
      linked_by_ccl: c.linkedByCcl,
      api: c.api,
      form1: c.form1,
      name: c.name,
      none: c.none,
      ambiguous: c.ambiguous,
    });
  }
  const queue = [...build.queue, ...sponsorItems].sort(byQueueOrder);

  const queueSizes: Record<string, number> = {};
  for (const item of queue) {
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
    sponsors: {
      source: Object.fromEntries(sponsorCycles.map((row) => [String(row.cycle), row.source])),
      cycles: sponsorCycles,
    },
    lookups_skipped: evidence.lookupsSkipped,
    checked_on: ctx.today,
  };
  const written = [
    await writeStageRows(opts.out, 'links', BFinanceFilerLinkSchema, build.rows),
    await writeStageRows(opts.out, 'checked', LinkCheckedRowSchema, build.checked),
    await writeStageRows(opts.out, 'unregistered', LinkUnregisteredRowSchema, build.unregistered),
    await writeStageRows(opts.out, 'queue', LinkQueueItemSchema, queue),
    await writeStageRows(opts.out, 'run_report', LinkRunReportSchema, [report]),
  ];
  if (!opts.dryRun) {
    await ctx.bucket.putJson(
      bucketKeys.fundingStateKey('link-queue.json'),
      { version: 1, updated_at: ctx.now.toISOString(), items: queue },
      LinkQueueStateSchema,
    );
  }
  ctx.log.info('money.links_built', {
    links: report.links,
    continuedCampaigns: continuing.checked.length,
    queue: queue.length,
    uLinks: report.u_links,
    proposals: report.proposals,
    sponsorProposals: sponsorItems.length,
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
