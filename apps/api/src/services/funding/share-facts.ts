import type { Db, Tx } from '@citizenrun/db';
import { moneyScopeRows, peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyScopeView } from '@citizenrun/shared';
import { smallDonorFigures } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { MAX_MERGE_HOPS } from '../civic/person-summary.ts';
import { loadDisputedPeriods, periodKeyOf, withShownFigures } from './disputed.ts';
import { campaignsTogetherOf, coverageOf, periodSourceUrl } from './figures.ts';
import { applyRaceRule } from './race.ts';
import { levelOf } from './scopes.ts';

// The money that shares name (D-1160): what a campaign raised in one period, under the rules of the
// Funding section. Totals only: no giver, no committee and no payee is read here. A whole page of
// shares is read in a fixed number of statements.

const FEDERAL = 'federal';

/** A period as it was shared. */
export type ShareMoneyRef = { personId: string; scope: string; cycle: number };

export type ShareCampaign = { office: string; place: string | null; state: string };

type ShareMoneyHead = {
  /** The person who stands for the campaign now: a merged person's survivor. */
  personId: string;
  personSlug: string;
};

export type ShareMoneyFact =
  /** Kept back while it is looked into, or two sources that disagree: no figure. */
  | (ShareMoneyHead & { state: 'under_review' })
  /** A total with no day it runs through; it never stands without one. */
  | (ShareMoneyHead & { state: 'no_day' })
  | (ShareMoneyHead & {
      state: 'shown';
      scope: string;
      level: MoneyScopeView['level'];
      scopeName: string | null;
      /** The office the money was raised for; null when the period names none. */
      campaign: ShareCampaign | null;
      cycle: number;
      from: string | null;
      through: string;
      raisedCents: number;
      /** Null as well where it would rest on fewer than five people (INV-75). */
      smallDonorShareBp: number | null;
      sourceUrl: string | null;
      checkedAt: Date;
    });

type ChainRow = { root: string; id: string; slug: string; survives: boolean; hops: number };

/** Each person and everyone they were merged into, in one statement. */
async function mergeChains(tx: Db | Tx, personIds: readonly string[]): Promise<ChainRow[]> {
  // index: people_pkey
  return tx.execute<ChainRow>(
    sql`with recursive chain as (
          select p.id as root, p.id, p.slug, p.merged_into, 0 as hops
          from people p where p.id = any(${sql.param([...new Set(personIds)])}::uuid[])
          union all
          select c.root, p.id, p.slug, p.merged_into, c.hops + 1
          from chain c join people p on p.id = c.merged_into
          where c.hops < ${MAX_MERGE_HOPS}
        )
        select root, id, slug, merged_into is null as survives, hops from chain order by root, hops desc`,
    'objects',
  );
}

/** The office each period is for, by its id, one that is out of use by now included. */
async function campaignsOf(
  tx: Db | Tx,
  officeIds: readonly string[],
): Promise<Map<string, ShareCampaign>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  // index: offices_pkey, jurisdictions_pkey
  const rows = await tx.execute<ShareCampaign & { id: string }>(
    sql`select o.id, o.title as office, j.name as place, o.state::text as state
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param([...new Set(officeIds)])}::uuid[]) and not o.placeholder`,
    'objects',
  );
  return new Map(rows.map(({ id, ...campaign }) => [id, campaign]));
}

/**
 * What the shared periods say now, by `periodKeyOf` of each as it was shared. A period that is not on
 * file, not shown or without a total has no entry. No statement while `funding_on` is off, before the
 * federal scope is loaded, or for no period.
 */
export async function shareMoneyFacts(
  tx: Db | Tx,
  ctx: RecordContext,
  refs: readonly ShareMoneyRef[],
): Promise<Map<string, ShareMoneyFact>> {
  const facts = new Map<string, ShareMoneyFact>();
  const scopes = [...new Set(refs.map((ref) => ref.scope))].filter((scope) =>
    fundingShown(ctx, scope),
  );
  if (!ctx.switches.fundingOn || !fundingShown(ctx, FEDERAL) || scopes.length === 0) {
    return facts;
  }
  const chains = await mergeChains(
    tx,
    refs.map((ref) => ref.personId),
  );
  const personIds = [...new Set(chains.map((row) => row.id))];
  if (personIds.length === 0) {
    return facts;
  }
  const stored = await peopleCyclesInScopes(tx, personIds, scopes);
  const disputed = await loadDisputedPeriods(tx, { personIds, scopes });
  const byPeriod = new Map(
    withShownFigures(await applyRaceRule(tx, stored), disputed).map((pc) => [periodKeyOf(pc), pc]),
  );
  const found = refs.flatMap((ref) => {
    const chain = chains.filter((row) => row.root === ref.personId);
    const survivor = chain.find((row) => row.survives);
    // The period may still be stored under the earlier person until the next load.
    const pc = chain
      .map((row) => byPeriod.get(periodKeyOf({ ...ref, personId: row.id })))
      .find((each) => each !== undefined);
    return survivor === undefined || pc === undefined ? [] : [{ ref, survivor, pc }];
  });
  const scopeRows = await moneyScopeRows(tx, scopes);
  const campaigns = await campaignsOf(
    tx,
    found.flatMap(({ pc }) => (pc.officeId === null ? [] : [pc.officeId])),
  );
  for (const { ref, survivor, pc } of found) {
    const head: ShareMoneyHead = { personId: survivor.id, personSlug: survivor.slug };
    const coverage = coverageOf(pc.coverage);
    // A race still pending is pending for all of its candidates (INV-76).
    if (
      disputed.held(pc) ||
      coverage === 'race_pending' ||
      (coverage === 'covered' && pc.totalsAgreement === 'conflict')
    ) {
      facts.set(periodKeyOf(ref), { ...head, state: 'under_review' });
      continue;
    }
    if (coverage !== 'covered' || pc.totalReceiptsCents === null || pc.totalReceiptsCents < 0) {
      continue;
    }
    if (pc.through === null) {
      facts.set(periodKeyOf(ref), { ...head, state: 'no_day' });
      continue;
    }
    const level = levelOf(pc.scope);
    // The money of several campaigns together was raised for no one office (D-1169).
    const campaign =
      pc.officeId === null || campaignsTogetherOf(pc) !== null
        ? null
        : (campaigns.get(pc.officeId) ?? null);
    facts.set(periodKeyOf(ref), {
      ...head,
      state: 'shown',
      scope: pc.scope,
      level,
      scopeName: level === 'local' ? (campaign?.place ?? null) : null,
      campaign,
      cycle: pc.cycle,
      from: pc.windowFrom,
      through: pc.through,
      raisedCents: pc.totalReceiptsCents,
      smallDonorShareBp: smallDonorFigures(pc)?.shareBp ?? null,
      sourceUrl: periodSourceUrl(pc, scopeRows.get(pc.scope)?.stateSiteUrl),
      checkedAt: pc.checkedAt,
    });
  }
  return facts;
}
