import type { Db, Tx } from '@citizenrun/db';
import {
  campaignPeopleOfEntity,
  categoryBreakdownsForEntity,
  donorCategoryScheme,
  entityByFecId,
  entityLinksFrom,
  entityReachRows,
  entityReceiptTotals,
  filersFor,
} from '@citizenrun/db/records';
import type {
  DonorEntityRow,
  EntityLinkFrom,
  EntityShownRow,
  MoneyFilerRow,
} from '@citizenrun/db/records';
import { MoneyChannelSchema, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { CommitteeDetail, MoneyChannel } from '@citizenrun/shared';
import {
  applyMoneyChanges,
  channelIndex,
  committeeLink,
  factHidden,
  FEC_ID,
  isMulticandidate,
  ROW_FLOOR_CENTS,
  sumLikeRows,
} from '@citizenrun/shared/funding';
import type { MoneyChanges } from '@citizenrun/shared/funding';
import { fundingShown, itemUrl, line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { topicListsPublished } from '../records/context.ts';
import { committeeCorrectionItems } from '../records/correction-items.ts';
import { loadMoneyChanges } from './changes.ts';
import { committeeStateLobbying } from './lobbying.ts';
import { resolveMoneyPerson } from './person-money.ts';
import { asFilerStatus } from './rows.ts';
import type { FundingReadContext } from './rows.ts';
import { committeeSourceLines, committeeSources, schemeOf } from './sources.ts';
import { committeeTopics, listedOnATopic } from './topics.ts';

// E-FND-03: the page of a committee that has one (rule M, or listed on a topic while the topic
// lists are published; L-39). Facts about the committee only: no field lists recipients, ranks
// people, carries a vote or names a lobbyist.

const FEDERAL = 'federal';
/** A funder fact names a funder at 10% of receipts or more (L-money-lines). */
const FUNDER_MIN_SHARE_BP = 1000;
/** Or one that gave $1,000,000 or more (L-money-lines). */
const FUNDER_MIN_CENTS = 100_000_000;
/** Super PACs and hybrid PACs carry the receipts mix (E-FND-03). */
const MIX_COMMITTEE_TYPES: ReadonlySet<string> = new Set(['O', 'V', 'W']);
const MIX_MIN_CONTRIBUTORS = 5;
const BULK_STATUSES = ['complete', 'lagging', 'over_itemised'] as const;

/**
 * The committee with a page for an FEC id, or null: no such committee, retired, or neither rule M
 * nor, while the topic lists are published, listed on a topic (L-39).
 */
export async function committeeWithPage(
  tx: Db | Tx,
  fecId: string,
  topicListsShown: boolean,
): Promise<DonorEntityRow | null> {
  const entity = await entityByFecId(tx, fecId);
  if (entity?.retiredAt !== null) {
    return null;
  }
  if (entity.isMajor === true) {
    return entity;
  }
  return topicListsShown && (await listedOnATopic(tx, entity.id)) ? entity : null;
}

function hostOf(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * Whether what the committee's organisations leave of its receipts may be a few people's: only super
 * PACs and hybrid PACs have the count of their individual contributors, and fewer than five are
 * stored as no count.
 */
function fewIndividuals(filer: MoneyFilerRow | undefined, committeeType: string | null): boolean {
  if (committeeType === null || !MIX_COMMITTEE_TYPES.has(committeeType)) {
    return false;
  }
  const contributors = filer?.receiptsIndividualContributors ?? 0;
  const orgsOnly = filer !== undefined && filer.receiptsCents === filer.receiptsOrgsCents;
  return contributors < MIX_MIN_CONTRIBUTORS && !(orgsOnly && filer.receiptsCents !== null);
}

/**
 * The fact of a link. A funder's share gives the committee's total, so it is left out where the rest
 * of that total may be what fewer than five people gave (INV-75).
 */
function linkFact(link: EntityLinkFrom, name: string, few: boolean): RenderedLine | null {
  const other = link.toEntityName ?? link.toName ?? link.toCommitteeId;
  switch (link.linkType) {
    case 'affiliated_transfer':
      return other === null ? null : line('money.affiliated', { a: name, b: other });
    case 'funded_by':
      if (
        other === null ||
        link.amountCents === null ||
        link.shareBp === null ||
        (link.shareBp < FUNDER_MIN_SHARE_BP && link.amountCents < FUNDER_MIN_CENTS)
      ) {
        return null;
      }
      return few
        ? line('money.funded_amount', {
            committee: name,
            amountCents: link.amountCents,
            funder: other,
            cycle: link.cycle,
          })
        : line('money.funded', {
            committee: name,
            amountCents: link.amountCents,
            funder: other,
            cycle: link.cycle,
            shareBp: link.shareBp,
          });
    case 'own_words':
      if (other === null || link.quote === null) {
        return null;
      }
      return line('money.own_words', {
        organization: other,
        committee: name,
        quote: link.quote,
        site: hostOf(link.quoteUrl),
        readOn: link.quoteReadOn,
      });
    default:
      return null;
  }
}

function receiptsMix(filer: MoneyFilerRow, name: string): RenderedLine | null {
  const contributors = filer.receiptsIndividualContributors;
  if (contributors === null || contributors < MIX_MIN_CONTRIBUTORS) {
    return line('money.receipts_mix_small', { committee: name });
  }
  const total = filer.receiptsCents;
  const individuals = filer.receiptsIndividualsCents;
  const organizations = filer.receiptsOrgsCents;
  if (total === null || total <= 0 || individuals === null || organizations === null) {
    return null; // no ratio can be computed, and none is printed
  }
  return line('money.receipts_mix', {
    committee: name,
    receiptsCents: total,
    cycle: filer.cycle,
    individualsBp: roundHalfAwayFromZero((individuals * 10_000) / total),
    organizationsBp: roundHalfAwayFromZero((organizations * 10_000) / total),
  });
}

function filerAsOf(filer: MoneyFilerRow, name: string): RenderedLine | null {
  if (filer.itemisedFrom !== 'bulk') {
    return null;
  }
  const values = { committee: name, cycle: filer.cycle };
  switch (filer.line23Status) {
    case BULK_STATUSES[0]:
      return line('money.filer_asof_complete', {
        ...values,
        sCents: filer.line23SummaryCents,
        through: filer.line23SummaryThrough,
      });
    case BULK_STATUSES[1]:
      return line('money.filer_asof_lagging', {
        ...values,
        oCents: filer.line23ItemisedCents,
        sCents: filer.line23SummaryCents,
        through: filer.line23SummaryThrough,
      });
    case BULK_STATUSES[2]:
      return line('money.filer_asof_over_itemised', {
        ...values,
        oCents: filer.line23ItemisedCents,
        sCents: filer.line23SummaryCents,
      });
    default:
      return null;
  }
}

function asChannel(value: string): MoneyChannel | null {
  const parsed = MoneyChannelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** True when a row of this channel and amount is listed with a line (L-money-lines `hasRowLine`). */
function shownByFloor(channel: MoneyChannel, recipientKind: string | null, cents: number): boolean {
  if (channel === 'earmarked_through') {
    // The person's page may withhold an amount passed on to their campaign, and a committee that
    // passed on to one campaign alone would give it here (INV-75).
    return false;
  }
  if (channel === 'direct') {
    return recipientKind === 'leadership_pac' ? cents >= ROW_FLOOR_CENTS : cents > 0;
  }
  if (channel === 'bundled_3l' || channel === 'state_direct' || channel === 'state_ie') {
    return false;
  }
  return cents >= ROW_FLOOR_CENTS;
}

function shownTotalsOf(
  entity: DonorEntityRow,
  stored: readonly EntityShownRow[],
  changes: MoneyChanges,
): CommitteeDetail['shownTotals'] {
  const rows = stored.flatMap((r) => {
    const channel = asChannel(r.channel);
    return channel === null
      ? []
      : [
          {
            key: r.key,
            entityKey: entity.sourceKey,
            financeLinkKey: r.linkKey,
            channel,
            cycle: r.cycle,
            countKind:
              r.countKind === 'contributions' ? ('contributions' as const) : ('none' as const),
            smallGroup: r.smallGroup,
            amountNetCents: r.amountNetCents,
            count: r.count,
            electionsInCycle: r.electionsInCycle,
            recipientKind: r.recipientKind,
          },
        ];
  });
  const shown = applyMoneyChanges(rows, changes);
  const sums = new Map<
    string,
    {
      cycle: number;
      channel: MoneyChannel;
      rows: Array<{ channel: MoneyChannel; amountNetCents: number }>;
    }
  >();
  for (const r of shown) {
    const cents = r.amountNetCents;
    // Hidden and held rows show no amount, and a small group carries none: none is summed.
    if (r.hidden || r.held || r.smallGroup || cents === null) {
      continue;
    }
    if (!shownByFloor(r.channel, r.recipientKind, cents)) {
      continue;
    }
    const key = `${String(r.cycle)}|${r.channel}`;
    const entry = sums.get(key) ?? { cycle: r.cycle, channel: r.channel, rows: [] };
    entry.rows.push({ channel: r.channel, amountNetCents: cents });
    sums.set(key, entry);
  }
  return [...sums.values()]
    .sort((a, b) => b.cycle - a.cycle || channelIndex(a.channel) - channelIndex(b.channel))
    .map((entry) => ({
      cycle: entry.cycle,
      channel: entry.channel,
      amountCents: sumLikeRows(entry.rows),
      rows: entry.rows.length,
    }));
}

/** The one person whose own campaign committee this is, as their page names them; null for none or several. */
async function campaignOf(tx: Db | Tx, entityId: string): Promise<CommitteeDetail['campaignOf']> {
  const [personId, ...others] = await campaignPeopleOfEntity(tx, entityId);
  if (personId === undefined || others.length > 0) {
    return null;
  }
  const person = await resolveMoneyPerson(tx, personId);
  return person === null ? null : { name: person.name, slug: person.slug };
}

/** E-FND-03: a committee's page, or `not_found` (switch off, no such committee, no page). */
export async function buildCommitteeDetail(
  tx: Db | Tx,
  ctx: FundingReadContext,
  fecId: string,
): Promise<CommitteeDetail | 'not_found'> {
  if (!fundingShown(ctx, FEDERAL)) {
    return 'not_found';
  }
  const entity = await committeeWithPage(tx, fecId, topicListsPublished(ctx));
  if (entity === null) {
    return 'not_found';
  }
  const name = entity.displayName ?? entity.nameAsFiled;
  const cycles = ctx.moneyScopes.get(FEDERAL)?.loadedCycles ?? [];
  const [
    links,
    filers,
    reach,
    totals,
    changeLog,
    topics,
    stateLobbying,
    sourceRows,
    schemeRows,
    campaign,
  ] = await Promise.all([
    entityLinksFrom(tx, entity.id),
    filersFor(tx, [entity.id], cycles),
    entityReachRows(tx, entity.id),
    entityReceiptTotals(tx, entity.id),
    committeeCorrectionItems(tx, ctx, entity.id),
    committeeTopics(tx, ctx, { id: entity.id, fecId }),
    committeeStateLobbying(tx, ctx, entity.id),
    categoryBreakdownsForEntity(tx, entity.id),
    donorCategoryScheme(tx),
    campaignOf(tx, entity.id),
  ]);
  const mixed =
    entity.fecCommitteeType !== null && MIX_COMMITTEE_TYPES.has(entity.fecCommitteeType);
  const sources = committeeSources(
    sourceRows,
    schemeOf(schemeRows),
    ctx.log,
    ({ cycle, baseCents }) => {
      // The receipts mix gives the individuals' part of these receipts, from another report. No limit
      // holds what one person gives them, so any difference may be a few people's.
      const filer = filers.find((f) => f.cycle === cycle);
      const reported = mixed ? (filer?.receiptsIndividualsCents ?? null) : null;
      return reported === null || reported === baseCents;
    },
  );
  const changes = await loadMoneyChanges(tx, {
    rowKeys: totals.map((r) => r.key),
    financeLinkKeys: totals.map((r) => r.linkKey),
    entityKeys: [entity.sourceKey],
    entityLinkKeys: links.map((l) => l.key),
    noneKeys: [],
  });
  const shownLinks = links.filter((l) => !factHidden(l.key, changes));
  const byPeriod = [...filers].sort((a, b) => b.cycle - a.cycle);
  const facts: CommitteeDetail['facts'] = shownLinks.flatMap((link) => {
    const filer = filers.find((f) => f.cycle === link.cycle);
    const fact = linkFact(link, name, fewIndividuals(filer, entity.fecCommitteeType));
    return fact === null
      ? []
      : [
          {
            line: fact,
            reportTarget: { targetType: 'entity_link' as const, targetKey: link.key },
            itemUrl: itemUrl({
              targetType: 'entity_link',
              targetKey: link.key,
              personSlug: null,
              committeeFecId: fecId,
            }),
          },
        ];
  });
  if (mixed) {
    for (const filer of byPeriod) {
      const mix = receiptsMix(filer, name);
      if (mix !== null) {
        facts.push({ line: mix, reportTarget: null, itemUrl: null });
      }
    }
  }
  const shownTotals = shownTotalsOf(entity, totals, changes);
  return {
    key: entity.sourceKey,
    fecId,
    name,
    nameAsFiled: entity.nameAsFiled,
    fecKind: {
      committeeType: entity.fecCommitteeType,
      designation: entity.fecDesignation,
      organisationType: entity.fecOrgType,
      isLobbyistRegistrant: entity.isLobbyistRegistrant,
      isMulticandidate: isMulticandidate(entity.fecCommitteeType),
    },
    connectedOrganisation:
      entity.connectedOrgName !== null &&
      (entity.connectedOrgSource === 'bulk_cm' ||
        entity.connectedOrgSource === 'form1' ||
        entity.connectedOrgSource === 'api')
        ? { name: entity.connectedOrgName, source: entity.connectedOrgSource }
        : null,
    reportTarget: { targetType: 'entity_platform', targetKey: entity.sourceKey },
    topics,
    facts,
    reported: byPeriod.map((f) => ({
      cycle: f.cycle,
      line23Cents: f.line23SummaryCents,
      line23Through: f.line23SummaryThrough,
      ieCents: f.ieSummaryCents,
      ieThrough: f.ieSummaryThrough,
    })),
    shownTotals,
    reach: reach.flatMap((r) => {
      const channel = asChannel(r.channel);
      return channel === null
        ? []
        : [
            {
              cycle: r.cycle,
              channel,
              house: r.officeholdersHouse ?? 0,
              senate: r.officeholdersSenate ?? 0,
            },
          ];
    }),
    transfers: shownLinks.flatMap((link) => {
      if (link.linkType !== 'transfer_to' || link.cycle === null || link.amountCents === null) {
        return [];
      }
      const to =
        link.toEntityId !== null && link.toKey !== null && link.toEntityName !== null
          ? {
              key: link.toKey,
              fecId: link.toFecId,
              name: link.toEntityName,
              hasPage: link.toHasPage,
            }
          : link.toCommitteeId !== null && link.toName !== null
            ? {
                key: `fec:${link.toCommitteeId}`,
                fecId: link.toCommitteeId,
                name: link.toName,
                hasPage: false,
              }
            : null;
      return to === null ? [] : [{ cycle: link.cycle, to, amountCents: link.amountCents }];
    }),
    filers: byPeriod.flatMap((f) => {
      const status = asFilerStatus(f.line23Status);
      return status === null
        ? []
        : [
            {
              cycle: f.cycle,
              line23Status: status,
              spendStatus: asFilerStatus(f.spendStatus),
              filerAsOf: filerAsOf(f, name),
              notShown: f.line23Status === 'unreconciled',
            },
          ];
    }),
    // D-582 item 7: the reviewed LD-203 registrant; its issue codes as stored, null when not read.
    registrant:
      entity.ldaRegistrantName === null
        ? null
        : { name: entity.ldaRegistrantName, issueCodes: entity.ldaIssueCodes },
    sources,
    sourceLines: committeeSourceLines(sources),
    campaignOf: campaign,
    stateLobbying,
    links: FEC_ID.test(fecId)
      ? byPeriod.filter((f) => f.cycle % 2 === 0).map((f) => committeeLink(fecId, f.cycle, name))
      : [],
    changes: changeLog,
    itemUrl: `/committees/${fecId}`,
  };
}
