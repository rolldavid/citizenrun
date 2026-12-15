import type { OfficeWinLine, WinRecordPart } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { HolderUpNextRef } from './win-path-money.ts';

// The record part of "What it takes to win" (D-943) and the record item of the card line (D-948).

/** What buildWinPathRecord reads about the office and the viewer. */
export type WinPathRecordInput = {
  officeId: string;
  holdersUpNext: readonly HolderUpNextRef[];
  viewerIssueIds: readonly string[];
  publicPage: boolean;
  now: Date;
};

/** What buildWinLineRecord reads about a page of offices and the viewer. */
export type WinLineRecordInput = {
  offices: readonly { officeId: string; holder: HolderUpNextRef | null }[];
  viewerIssueIds: readonly string[];
  publicPage: boolean;
  now: Date;
};

/**
 * The record part of an office's win path: the featured or first holder up next on the viewer's
 * issues (starred first, then issues.sort; at most WIN_RECORD_TOPICS). `viewerIssueIds` is the
 * office's impactIssueId for no viewer or a public page (D-949). not_shown while the person's
 * Record section would not show (D-577).
 */
export type BuildWinPathRecord = (deps: Deps, input: WinPathRecordInput) => Promise<WinRecordPart>;

/**
 * The record item of each office's win line on the viewer's first issue, for a page of summaries
 * in one batched read (D-948); an empty `viewerIssueIds` (no viewer, a public page) reads each
 * office's impactIssueId. An office whose item shows is in the map: its item, or null when nothing
 * is known. An office left out of the map shows no item.
 */
export type BuildWinLineRecord = (
  deps: Deps,
  input: WinLineRecordInput,
) => Promise<Map<string, OfficeWinLine['record']>>;

/** The record part: not_shown until its reads are built. */
export const buildWinPathRecord: BuildWinPathRecord = () =>
  Promise.resolve({
    status: 'not_shown',
    personId: null,
    name: null,
    topics: [],
    recordHref: null,
    checkUrl: null,
  });

/** The record items of a page: none shown until their reads are built. */
export const buildWinLineRecord: BuildWinLineRecord = () =>
  Promise.resolve(new Map<string, OfficeWinLine['record']>());
