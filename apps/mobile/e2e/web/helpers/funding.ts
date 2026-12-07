import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { MoneyRowPageSchema, PersonMoneySchema, createI18n } from '@citizenrun/shared';
import type { MoneyGroup, MoneyRow, PersonMoney } from '@citizenrun/shared';
import type { APIRequestContext } from '@playwright/test';
import { z } from 'zod';

import { operationPath } from './api.ts';
import type { SeedUser } from './session.ts';

// The funding journey's data (TEST-e2e-funding): the seed facts it reads, the person and rows it
// picks through the public API alone, the formatters its assertions word amounts with, and the
// cleanup of the reports a run sends.

/** The seed facts the journey reads (TC-33). `claimedPerson` is null while the seed writes no claim. */
export type FundingFacts = {
  fundingPeople: ReadonlyArray<{ id: string; slug: string }>;
  fundingOffice: string | null;
  claimedPerson: string | null;
  fundingExcludedKeys: readonly string[];
};

/** A row the journey uses: its group, its place in the list it is drawn in, and the row itself. */
export type PickedRow = {
  group: 'campaign' | 'earmarked' | 'others' | 'leadership' | 'jfc';
  index: number;
  inShowAll: boolean;
  row: MoneyRow;
};

export type FundingPick = {
  person: { id: string; slug: string; name: string };
  cycle: number;
  money: PersonMoney;
  /** E-FND-02's first page for the campaign group, 25 rows. */
  campaignPage: readonly MoneyRow[];
  receiptRow: PickedRow;
  committeeRow: PickedRow;
  reportRow: PickedRow;
  refusedRow: PickedRow;
  correctRow: PickedRow;
};

/** 240 logged-out funding.read requests a minute per address (12c section 1.6): one every 250 ms at most. */
export const FUNDING_REQUEST_SPACING_MS = 400;

/** The rows E-FND-02's first page holds, and how many rows "Show all" needs beyond it. */
const PAGE_ROWS = 25;
const MIN_CAMPAIGN_ROWS = PAGE_ROWS + 1;
/** The least amount of the row an upheld correction changes: $2,000. */
const CORRECT_MIN_CENTS = 200_000;
const DOCQUERY_HOST = 'docquery.fec.gov';
const FEC_HOSTS: ReadonlySet<string> = new Set([DOCQUERY_HOST, 'www.fec.gov']);

const REPO_ROOT = resolve(import.meta.dirname, '../../../../..');
const RESET_SCRIPT = 'scripts/e2e-funding-reset.ts';

/** The journey's user of each project, so no two projects share a session or a daily report limit. */
export const FUNDING_USERS: Readonly<Record<string, SeedUser>> = {
  'phone-light': seedUser(25),
  'phone-dark': seedUser(26),
  'desktop-light': seedUser(27),
  'desktop-dark': seedUser(28),
};

/** A seed user by number, with the TEST-NET-2 address of that number (10 section 6.1 rule 3). */
function seedUser(n: number): SeedUser {
  const nn = String(n).padStart(2, '0');
  return {
    handle: `seed_user_${nn}`,
    email: `seed_user_${nn}@example.test`,
    address: `198.51.100.${String(n)}`,
  };
}

/** The seed facts file's funding keys; a missing funding key fails the journey. */
export const FundingFactsSchema = z.object({
  fundingPeople: z.array(z.object({ id: z.uuid(), slug: z.string().min(1) })),
  fundingOffice: z.string().min(1).nullable(),
  // Written by the seed step that claims a person; read as null while the seed has no such step.
  claimedPerson: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  fundingExcludedKeys: z.array(z.string()),
});

/** The id of a money row: `funding.group-<group>-row-<index>` (12d 3.1). */
export function moneyRowId(group: PickedRow['group'], index: number): string {
  return `funding.group-${group}-row-${String(index)}`;
}

/** The id of a money row's receipt, which opens its detail. */
export function receiptId(group: PickedRow['group'], index: number): string {
  return `${moneyRowId(group, index)}-receipt`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function hasLinkOn(row: MoneyRow, hosts: ReadonlySet<string>): boolean {
  return row.links.some((link) => {
    const host = hostOf(link.url);
    return host !== null && hosts.has(host);
  });
}

/** The first link of a row whose host is docquery.fec.gov. */
export function fecLink(row: MoneyRow): string {
  const link = row.links.find((each) => hostOf(each.url) === DOCQUERY_HOST);
  if (link === undefined) {
    throw new Error(`money row ${row.key} has no link on ${DOCQUERY_HOST}`);
  }
  return link.url;
}

const i18n = createI18n();

/** A value through one of the formatters createI18n registers, in English. */
function formatted(value: number, format: 'money' | 'percent'): string {
  const { formatter } = i18n.services;
  if (formatter === undefined) {
    throw new Error('i18next has no formatter service');
  }
  return formatter.format(value, format, 'en', {});
}

/** Integer cents as the app words them: the `money` formatter (12d 1.3 rule 3; D-591 item 4). */
export function formatMoney(cents: number): string {
  return formatted(cents, 'money');
}

/** Basis points as the app words them: the `percent` formatter. */
export function formatPercent(bp: number): string {
  return formatted(bp, 'percent');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * formatMoney(cents) as a whole token: not preceded by a digit, ',' or '.', and not followed by a
 * digit or by a ',' or '.' that more digits follow. A sentence's own full stop after the amount
 * still ends the token.
 */
export function amountToken(cents: number): RegExp {
  return new RegExp(`(?<![\\d,.])${escapeRegExp(formatMoney(cents))}(?![\\d]|[,.]\\d)`);
}

/** The target keys of the rows the seed holds or corrects, which the journey never picks. */
export function excludedRowKeys(facts: FundingFacts): ReadonlySet<string> {
  return new Set(facts.fundingExcludedKeys);
}

/**
 * Deletes the reports a run sent, and their holds, through the reset script, so the next project
 * starts from the seed's state. Throws when the script refuses or fails.
 */
export function resetRunReports(reportIds: readonly string[]): void {
  if (reportIds.length === 0) {
    return;
  }
  const args = ['exec', 'tsx', RESET_SCRIPT, ...reportIds.flatMap((id) => ['--report', id])];
  try {
    execFileSync('pnpm', args, { cwd: REPO_ROOT, stdio: 'pipe' });
  } catch (error) {
    const stderr =
      typeof error === 'object' && error !== null && 'stderr' in error
        ? String(error.stderr).trim()
        : '';
    throw new Error(`the funding reset script failed: ${stderr}`);
  }
}

/** An operation's path with its one path parameter filled in. */
function pathOf(operationId: string, value: string): string {
  return operationPath(operationId).replace(/\{[^}]+\}/, encodeURIComponent(value));
}

/** A clock that keeps every request at least FUNDING_REQUEST_SPACING_MS after the one before. */
function pacer(): () => Promise<void> {
  let last = Number.NEGATIVE_INFINITY;
  return async () => {
    const wait = last + FUNDING_REQUEST_SPACING_MS - Date.now();
    if (wait > 0) {
      await new Promise<void>((resolveWait) => {
        setTimeout(resolveWait, wait);
      });
    }
    last = Date.now();
  };
}

/** A row that the report steps may use: shown, with an amount, direct, not the seed's, with a docquery link. */
function eligible(row: MoneyRow, excluded: ReadonlySet<string>): boolean {
  return (
    !row.underReview &&
    row.amountCents !== null &&
    !row.smallGroup &&
    !row.underFloor &&
    row.channel === 'direct' &&
    !excluded.has(row.key) &&
    !excluded.has(row.reportTarget.targetKey) &&
    hasLinkOn(row, new Set([DOCQUERY_HOST]))
  );
}

function groupOf(groups: readonly MoneyGroup[], name: MoneyGroup['group']): MoneyGroup | null {
  return groups.find((group) => group.group === name) ?? null;
}

/** The first row of a group's short list with a committee page, as a picked row of that group. */
function committeeInShortList(
  groups: readonly MoneyGroup[],
  name: 'earmarked' | 'others',
): PickedRow | null {
  const rows = groupOf(groups, name)?.rows ?? [];
  const index = rows.findIndex((row) => row.committee.hasPage && row.committee.fecId !== null);
  const row = rows[index];
  return row === undefined ? null : { group: name, index, inShowAll: false, row };
}

/**
 * The picks of one person, or null when the person does not meet the selection rule. `get` makes
 * every request, paced.
 */
async function pickFrom(
  get: (path: string) => Promise<unknown>,
  person: { id: string; slug: string },
  money: PersonMoney,
  excluded: ReadonlySet<string>,
): Promise<FundingPick | null> {
  const cycle = money.defaultCycle;
  if (cycle === null) {
    return null;
  }
  const period = money.periods.find((each) => each.cycle === cycle);
  const campaign = period === undefined ? null : groupOf(period.groups, 'campaign');
  if (period === undefined || campaign === null) {
    return null;
  }
  const { showAll } = campaign;
  if (showAll === null || campaign.rowCount < MIN_CAMPAIGN_ROWS) {
    return null;
  }
  const picked = (index: number): PickedRow | null => {
    const row = campaign.rows[index];
    return row === undefined ? null : { group: 'campaign', index, inShowAll: false, row };
  };
  const shortList = campaign.rows.map((row, index) => ({ row, index }));
  const usable = shortList.filter(({ row }) => eligible(row, excluded));
  const [first, second] = usable;
  const third = usable.slice(2).find(({ row }) => (row.amountCents ?? 0) >= CORRECT_MIN_CENTS);
  const receipt = shortList.find(({ row }) => !row.underReview && hasLinkOn(row, FEC_HOSTS));
  if (first === undefined || second === undefined || third === undefined || receipt === undefined) {
    return null;
  }

  const query = new URLSearchParams({
    cycle: String(cycle),
    channel: showAll.channels.join(','),
    recipientKind: showAll.recipientKind,
    limit: String(PAGE_ROWS),
  });
  const page = MoneyRowPageSchema.parse(
    await get(`${pathOf('listPersonMoneyRows', person.id)}?${query.toString()}`),
  );
  if (page.items.length !== PAGE_ROWS) {
    return null;
  }
  const inPage = page.items.findIndex(
    (row) => row.committee.hasPage && row.committee.fecId !== null,
  );
  const pageRow = page.items[inPage];
  const committeeRow: PickedRow | null =
    pageRow === undefined
      ? (committeeInShortList(period.groups, 'earmarked') ??
        committeeInShortList(period.groups, 'others'))
      : { group: 'campaign', index: inPage, inShowAll: true, row: pageRow };
  const receiptRow = picked(receipt.index);
  const reportRow = picked(first.index);
  const refusedRow = picked(second.index);
  const correctRow = picked(third.index);
  if (
    committeeRow === null ||
    receiptRow === null ||
    reportRow === null ||
    refusedRow === null ||
    correctRow === null
  ) {
    return null;
  }
  return {
    person: { id: person.id, slug: person.slug, name: money.name },
    cycle,
    money,
    campaignPage: page.items,
    receiptRow,
    committeeRow,
    reportRow,
    refusedRow,
    correctRow,
  };
}

/**
 * The journey's person: the first of `fundingPeople`, in order, whose default period's campaign
 * group has "Show all" over at least 26 rows, three distinct eligible short-list rows (the report
 * row, the refused row and a row of at least $2,000 for a correction), a short-list row with an FEC
 * receipt, a full first page of "Show all", and a row with a committee page. Every request is a
 * logged-out read, paced at FUNDING_REQUEST_SPACING_MS.
 */
export async function pickFundingPerson(
  anon: APIRequestContext,
  facts: FundingFacts,
  excluded: ReadonlySet<string>,
): Promise<FundingPick> {
  const paced = pacer();
  const get = async (path: string): Promise<unknown> => {
    await paced();
    const response = await anon.get(path);
    if (response.status() !== 200) {
      throw new Error(`GET ${path.split('?')[0] ?? path} answered ${String(response.status())}`);
    }
    return response.json();
  };
  for (const person of facts.fundingPeople) {
    const money = PersonMoneySchema.parse(await get(pathOf('getPersonMoney', person.id)));
    const pick = await pickFrom(get, person, money, excluded);
    if (pick !== null) {
      return pick;
    }
  }
  throw new Error('no person in fundingPeople meets the funding journey selection rule');
}
