// The comparison beside a figure (PIPE-money-windows; L-49): per committee, cycle and
// channel, the campaigns of each campaign group with a row of $1,000 or more and their median, and
// the `all` row with the current officeholders' reach counts and a spender's reported total. This
// is exactly what money_gate_13 recomputes from a bundle's receipts, so the gate calls this function.
import { BMoneyComparisonSchema } from '@citizenrun/shared/kinds';
import { ROW_FLOOR_CENTS, comparisonKey, medianCents } from '@citizenrun/shared/funding';
import type { BFinanceFilerLink, BMoneyComparison, BMoneyReceipt } from './types.ts';

/** The spender facts a comparison reads: a structural part of the spending build's SpenderFacts. */
export type ComparisonSpender = {
  readonly committeeId: string;
  readonly cycle: number;
  readonly candidateCount: number;
  readonly reportedCents: number | null;
  readonly reportedThrough: string | null;
};

export type ComparisonInput = {
  rows: readonly BMoneyReceipt[];
  links: readonly BFinanceFilerLink[];
  currentOfficeholders: readonly { personKey: string; officeType: 'us-house' | 'us-senate' }[];
  spenders: readonly ComparisonSpender[];
  now: string;
};

/** The contribution channels compared by campaign group. */
const GROUPED_CHANNELS = ['direct', 'earmarked_through'] as const;
type GroupedChannel = (typeof GROUPED_CHANNELS)[number];
const SPENDING_CHANNELS = ['ie_support', 'ie_oppose'] as const;
type SpendingChannel = (typeof SPENDING_CHANNELS)[number];

const isGrouped = (channel: string): channel is GroupedChannel =>
  (GROUPED_CHANNELS as readonly string[]).includes(channel);
const isSpending = (channel: string): channel is SpendingChannel =>
  (SPENDING_CHANNELS as readonly string[]).includes(channel);

/** A row that counts: an amount is shown (not a small group) and it is $1,000 or more. */
export function isQualifyingRow(row: BMoneyReceipt): boolean {
  return (
    !row.small_group && row.amount_net_cents !== null && row.amount_net_cents >= ROW_FLOOR_CENTS
  );
}

type CampaignLink = { group: string | null; persons: Set<string> };

/** `${cycle}|${committeeId}` of each P- or A-linked campaign committee: its campaign groups and people. */
function campaignLinks(links: readonly BFinanceFilerLink[]): Map<string, CampaignLink[]> {
  const out = new Map<string, Map<string | null, Set<string>>>();
  for (const link of links) {
    if (
      link.scope !== 'federal' ||
      link.filer_kind !== 'fec_committee' ||
      link.link_kind !== 'campaign' ||
      link.fec_committee_id === null ||
      (link.fec_designation !== 'P' && link.fec_designation !== 'A')
    ) {
      continue;
    }
    const key = `${String(link.cycle)}|${link.fec_committee_id}`;
    const byGroup = out.get(key) ?? new Map<string | null, Set<string>>();
    const persons = byGroup.get(link.campaign_group) ?? new Set<string>();
    persons.add(link.person_key);
    byGroup.set(link.campaign_group, persons);
    out.set(key, byGroup);
  }
  const result = new Map<string, CampaignLink[]>();
  for (const [key, byGroup] of out) {
    result.set(
      key,
      [...byGroup].map(([group, persons]) => ({ group, persons })),
    );
  }
  return result;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The comparison rows of a build, sorted by source key; each parsed with its bundle schema. */
export function buildComparisons(input: ComparisonInput): BMoneyComparison[] {
  const campaigns = campaignLinks(input.links);
  const chamberOf = new Map<string, 'us-house' | 'us-senate'>();
  for (const holder of input.currentOfficeholders) {
    chamberOf.set(holder.personKey, holder.officeType);
  }
  const spenderFacts = new Map<string, ComparisonSpender>();
  for (const facts of input.spenders) {
    spenderFacts.set(`fec:${facts.committeeId}|${String(facts.cycle)}`, facts);
  }

  // entity|cycle|channel -> group -> recipient -> cents; and the reach of the `all` row.
  const grouped = new Map<string, Map<string, Map<string, number>>>();
  const reach = new Map<string, Set<string>>();
  const spending = new Set<string>();
  for (const row of input.rows) {
    if (row.scope !== 'federal') {
      continue;
    }
    const head = `${row.entity_key}|${String(row.cycle)}|${row.channel}`;
    if (isSpending(row.channel)) {
      spending.add(head);
      continue;
    }
    if (!isGrouped(row.channel) || !isQualifyingRow(row) || row.recipient_committee_id === null) {
      continue;
    }
    if (!reach.has(head)) {
      reach.set(head, new Set());
    }
    const linked = campaigns.get(`${String(row.cycle)}|${row.recipient_committee_id}`) ?? [];
    for (const { group, persons } of linked) {
      for (const person of persons) {
        reach.get(head)?.add(person);
      }
      if (group === null) {
        continue;
      }
      const groups = grouped.get(head) ?? new Map<string, Map<string, number>>();
      const recipients = groups.get(group) ?? new Map<string, number>();
      // One row per recipient on these channels; a second would be summed, as gate 13 does.
      recipients.set(
        row.recipient_committee_id,
        (recipients.get(row.recipient_committee_id) ?? 0) + (row.amount_net_cents ?? 0),
      );
      groups.set(group, recipients);
      grouped.set(head, groups);
    }
  }

  const out: BMoneyComparison[] = [];
  const push = (row: BMoneyComparison) => {
    out.push(BMoneyComparisonSchema.parse(row));
  };
  const split = (head: string) => {
    const [entity = '', cycle = '', channel = ''] = head.split('|');
    return { entity, cycle: Number(cycle), channel };
  };
  for (const [head, groups] of grouped) {
    const { entity, cycle, channel } = split(head);
    for (const [group, recipients] of groups) {
      const amounts = [...recipients.values()];
      push({
        source_key: comparisonKey({ entityKey: entity, cycle, channel, campaignGroup: group }),
        entity_key: entity,
        cycle,
        channel: channel as GroupedChannel,
        campaign_group: group,
        campaigns_count: amounts.length,
        median_cents: medianCents(amounts),
        officeholders_house: null,
        officeholders_senate: null,
        spender_total_cents: null,
        spender_candidate_count: null,
        spender_through: null,
        checked_at: input.now,
      });
    }
  }
  for (const [head, persons] of reach) {
    const { entity, cycle, channel } = split(head);
    let house = 0;
    let senate = 0;
    for (const person of persons) {
      const chamber = chamberOf.get(person);
      if (chamber === 'us-house') {
        house += 1;
      } else if (chamber === 'us-senate') {
        senate += 1;
      }
    }
    push({
      source_key: comparisonKey({ entityKey: entity, cycle, channel, campaignGroup: 'all' }),
      entity_key: entity,
      cycle,
      channel: channel as GroupedChannel,
      campaign_group: 'all',
      campaigns_count: null,
      median_cents: null,
      officeholders_house: house,
      officeholders_senate: senate,
      spender_total_cents: null,
      spender_candidate_count: null,
      spender_through: null,
      checked_at: input.now,
    });
  }
  for (const head of spending) {
    const { entity, cycle, channel } = split(head);
    const facts = spenderFacts.get(`${entity}|${String(cycle)}`);
    // The three spender fields are null together when the reported total is not known.
    const known = facts !== undefined && facts.reportedCents !== null;
    push({
      source_key: comparisonKey({ entityKey: entity, cycle, channel, campaignGroup: 'all' }),
      entity_key: entity,
      cycle,
      channel: channel as SpendingChannel,
      campaign_group: 'all',
      campaigns_count: null,
      median_cents: null,
      officeholders_house: 0,
      officeholders_senate: 0,
      spender_total_cents: known ? facts.reportedCents : null,
      spender_candidate_count: known ? facts.candidateCount : null,
      spender_through: known ? facts.reportedThrough : null,
      checked_at: input.now,
    });
  }
  return out.sort((a, b) => byteOrder(a.source_key, b.source_key));
}
