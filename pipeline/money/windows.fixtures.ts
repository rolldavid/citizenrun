// Test factories for the money row and link shapes the window, comparison and entity tests build
// by hand. Every row is parsed with its bundle schema, so a test never runs on a row the bundle
// would refuse. Test code only; no stage imports it.
import { BFinanceFilerLinkSchema, BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { financeLinkKey } from '@citizenrun/shared/funding';
import type { BFinanceFilerLink, BMoneyReceipt } from './types.ts';

export const FIXTURE_NOW = '2026-11-15T12:00:00.000Z';

export type ReceiptSpec = {
  channel: 'direct' | 'earmarked_through' | 'ie_support' | 'ie_oppose';
  committeeId: string;
  cycle: number;
  cents: number;
  recipient?: string;
  candidateId?: string;
  smallGroup?: boolean;
  count?: number;
};

/** One federal money row of the channel; `cents` is its net amount. */
export function receipt(spec: ReceiptSpec): BMoneyReceipt {
  const spendingRow = spec.channel === 'ie_support' || spec.channel === 'ie_oppose';
  const small = spec.smallGroup === true;
  const amount = small ? null : spec.cents;
  const target = spendingRow ? (spec.candidateId ?? 'H6ZZ01001') : (spec.recipient ?? '');
  return BMoneyReceiptSchema.parse({
    source_key: `zz|${spec.channel}|${String(spec.cycle)}|${spec.committeeId}|${target}`,
    scope: 'federal',
    cycle: spec.cycle,
    channel: spec.channel,
    election: spendingRow ? 'general' : null,
    election_year: spendingRow ? spec.cycle : null,
    position: null,
    entity_key: `fec:${spec.committeeId}`,
    committee_id: spec.committeeId,
    recipient_committee_id: spendingRow ? null : (spec.recipient ?? null),
    candidate_id: spendingRow ? target : null,
    state_filer_id: null,
    recipient_kind: spendingRow ? null : 'campaign',
    via_committee_id: null,
    via_committee_name: null,
    jfc_own_cents: null,
    amount_net_cents: amount,
    gross_cents: amount,
    voids_cents: small ? null : 0,
    refunds_cents: small ? null : 0,
    refund_source: null,
    voids_unloaded_cents: null,
    count: small || spendingRow ? null : (spec.count ?? 5),
    count_kind: small || spendingRow ? 'none' : 'contributions',
    small_group: small,
    built_from: spec.channel === 'earmarked_through' ? 'raw_filing' : 'bulk_pas2',
    earmark_text: spec.channel === 'earmarked_through',
    notice_cents: null,
    notices_from: null,
    max_single_cents: null,
    matched_by_name: false,
    through: `${String(spec.cycle)}-09-30`,
    source_files: small ? null : [1_900_001],
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${spec.committeeId}/1900001/`,
    filer_status: spec.channel === 'earmarked_through' ? 'reconciled' : 'complete',
    checked_at: FIXTURE_NOW,
  });
}

export type CampaignLinkSpec = {
  personKey: string;
  candidateId: string;
  committeeId: string;
  cycle: number;
  designation?: 'P' | 'A' | 'D' | 'J';
  group?: string;
};

/** A P, A, D or J committee link of a covered person (method congress_legislators). */
export function committeeLink(spec: CampaignLinkSpec): BFinanceFilerLink {
  const designation = spec.designation ?? 'P';
  const kind = designation === 'D' ? 'leadership_pac' : designation === 'J' ? 'jfc' : 'campaign';
  const senate = spec.candidateId.startsWith('S');
  return BFinanceFilerLinkSchema.parse({
    source_key: financeLinkKey({
      personKey: spec.personKey,
      filerId: spec.committeeId,
      cycle: spec.cycle,
    }),
    person_key: spec.personKey,
    scope: 'federal',
    cycle: spec.cycle,
    filer_kind: 'fec_committee',
    fec_candidate_id: spec.candidateId,
    fec_committee_id: spec.committeeId,
    state_filer_id: null,
    committee_name: `FIXTURE COMMITTEE ${spec.committeeId}`,
    fec_committee_type: kind === 'campaign' ? (senate ? 'S' : 'H') : kind === 'jfc' ? 'N' : 'Q',
    fec_designation: designation,
    link_kind: kind,
    campaign_group:
      kind === 'campaign' ? (spec.group ?? (senate ? 'senate_later' : 'house')) : null,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: FIXTURE_NOW,
  });
}

/** A person's link to a candidate id; `reviewedOn` set makes it an admin link from links.yaml. */
export function candidateLink(spec: {
  personKey: string;
  candidateId: string;
  cycle: number;
  reviewedOn?: string;
}): BFinanceFilerLink {
  const reviewed = spec.reviewedOn !== undefined;
  return BFinanceFilerLinkSchema.parse({
    source_key: financeLinkKey({
      personKey: spec.personKey,
      filerId: spec.candidateId,
      cycle: spec.cycle,
    }),
    person_key: spec.personKey,
    scope: 'federal',
    cycle: spec.cycle,
    filer_kind: 'fec_candidate',
    fec_candidate_id: spec.candidateId,
    fec_committee_id: null,
    state_filer_id: null,
    committee_name: null,
    fec_committee_type: null,
    fec_designation: null,
    link_kind: null,
    campaign_group: null,
    method: reviewed ? 'admin' : 'congress_legislators',
    reviewed_on: spec.reviewedOn ?? null,
    checked_at: FIXTURE_NOW,
  });
}
