import type { Level, OfficeWinLine, WinMoneyPart } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';

// The money part of "What it takes to win" (D-943) and the money item of the card line (D-948).
// With win-path-record.ts and record-pointers.ts, the only office-service files that read the
// money tables (12c 13.2).

/** A current holder up next of an office (L-holders-up-next), as the win path builders take it. */
export type HolderUpNextRef = {
  personId: string;
  slug: string;
  name: string;
  cashOnHandCents: number | null;
  cashAsOf: string | null;
};

/** What buildWinPathMoney reads about the office. */
export type WinPathMoneyInput = {
  officeId: string;
  state: string;
  officeTypeId: string;
  level: Level;
  holdersUpNext: readonly HolderUpNextRef[];
  publicPage: boolean;
  now: Date;
};

/** What buildWinLineMoney reads about a page of offices. */
export type WinLineMoneyInput = {
  offices: readonly {
    officeId: string;
    state: string;
    officeTypeId: string;
    holder: HolderUpNextRef | null;
  }[];
  publicPage: boolean;
  now: Date;
};

/**
 * The money part of an office's win path: the holders up next (at most WIN_MONEY_HOLDERS, in
 * L-holders-up-next order) with their money by kind, and the office group's win benchmark; not_shown
 * while funding does not show for the office's scope (D-577).
 */
export type BuildWinPathMoney = (deps: Deps, input: WinPathMoneyInput) => Promise<WinMoneyPart>;

/**
 * The money item of each office's win line, for a page of summaries in one batched read (D-948).
 * An office whose item shows is in the map: its item, or null when nothing is known. An office left
 * out of the map shows no item (switched off, held, or no holder up next).
 */
export type BuildWinLineMoney = (
  deps: Deps,
  input: WinLineMoneyInput,
) => Promise<Map<string, OfficeWinLine['money']>>;

/** The money part: not_shown until its reads are built. */
export const buildWinPathMoney: BuildWinPathMoney = () =>
  Promise.resolve({ status: 'not_shown', holders: [], benchmark: null, checkUrl: null });

/** The money items of a page: none shown until their reads are built. */
export const buildWinLineMoney: BuildWinLineMoney = () =>
  Promise.resolve(new Map<string, OfficeWinLine['money']>());
