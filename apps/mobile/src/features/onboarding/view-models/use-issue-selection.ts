import { STARRED_MAX } from '@citizenrun/shared';
import type { Issue } from '@citizenrun/shared';
import { useState } from 'react';

/** The issues to pick from, in the order they are shown, and what is already saved. */
export type IssueSource = {
  issues: readonly Issue[];
  initial: readonly { issueId: string; starred: boolean }[];
};
export type Selection = { picked: readonly string[]; starred: readonly string[] };
export type IssueLimit = 'selected' | 'starred';

const NOTHING_PICKED: Selection = { picked: [], starred: [] };

/** The saved picks the list still holds, in the list's order. */
function savedSelection(data: IssueSource): Selection {
  const saved = new Map(data.initial.map((pick) => [pick.issueId, pick.starred]));
  const picked = data.issues.filter((issue) => saved.has(issue.id)).map((issue) => issue.id);
  return { picked, starred: picked.filter((id) => saved.get(id) === true) };
}

/** The selection with one issue picked or let go; an issue let go loses its star. */
function toggled(selection: Selection, issueId: string, data: IssueSource): Selection {
  if (selection.picked.includes(issueId)) {
    return {
      picked: selection.picked.filter((id) => id !== issueId),
      starred: selection.starred.filter((id) => id !== issueId),
    };
  }
  const picked = new Set([...selection.picked, issueId]);
  return {
    picked: data.issues.filter((issue) => picked.has(issue.id)).map((issue) => issue.id),
    starred: selection.starred,
  };
}

/** The selection with one picked issue's star set or taken away. */
function starToggled(selection: Selection, issueId: string): Selection {
  if (selection.starred.includes(issueId)) {
    return { ...selection, starred: selection.starred.filter((id) => id !== issueId) };
  }
  if (!selection.picked.includes(issueId)) {
    return selection;
  }
  return { ...selection, starred: [...selection.starred, issueId] };
}

/**
 * What a person changed since `before`, carried over to what is saved now: a like made elsewhere while
 * the page is open comes in, and nothing they changed here is lost. Only where the stars of both are too
 * many the one that was set here first goes, until the rest may stand (`tooMany`).
 */
function rebased(
  chosen: Selection,
  before: Selection,
  now: Selection,
  data: IssueSource,
): { selection: Selection; tooMany: boolean } {
  const merged = (mine: readonly string[], old: readonly string[], saved: readonly string[]) =>
    new Set(
      data.issues
        .map((issue) => issue.id)
        .filter((id) => (mine.includes(id) === old.includes(id) ? saved : mine).includes(id)),
    );
  const picked = merged(chosen.picked, before.picked, now.picked);
  const stars = merged(chosen.starred, before.starred, now.starred);
  const starred = [...stars].filter((id) => picked.has(id));
  const setHere = chosen.starred.filter((id) => starred.includes(id) && !now.starred.includes(id));
  const gone = setHere.slice(0, Math.max(0, starred.length - STARRED_MAX));
  return {
    selection: { picked: [...picked], starred: starred.filter((id) => !gone.includes(id)) },
    tooMany: gone.length > 0,
  };
}

function isSame(a: Selection, b: Selection): boolean {
  return a.picked.join(' ') === b.picked.join(' ') && a.starred.join(' ') === b.starred.join(' ');
}

export type IssueSelection = {
  selection: Selection;
  /** The limit the last press ran into, until the next change. */
  limitHit: IssueLimit | null;
  onToggle: (issueId: string) => void;
  onToggleStar: (issueId: string) => void;
  onLimit: (limit: IssueLimit) => void;
  /** What is handed over: the picks in the list's order, each with its star. */
  picks: () => { issueId: string; starred: boolean }[];
};

/**
 * What a person has picked and starred, held by the screen until it hands the picks over. `source` is
 * null until the issues are there; the saved picks are taken the first time they are. With
 * `followsSaved` a later change of them comes in under what the person has changed here.
 */
export function useIssueSelection(
  source: IssueSource | null,
  followsSaved = false,
): IssueSelection {
  const [chosen, setChosen] = useState<Selection | null>(null);
  const [base, setBase] = useState<Selection>(NOTHING_PICKED);
  const [limitHit, setLimitHit] = useState<IssueLimit | null>(null);
  let selection = chosen ?? NOTHING_PICKED;
  if (chosen === null && source !== null) {
    selection = savedSelection(source);
    setChosen(selection);
    setBase(selection);
  } else if (followsSaved && chosen !== null && source !== null) {
    const saved = savedSelection(source);
    if (!isSame(saved, base)) {
      const next = rebased(chosen, base, saved, source);
      ({ selection } = next);
      setChosen(selection);
      if (next.tooMany) setLimitHit('starred');
      setBase(saved);
    }
  }
  const change = (next: Selection): void => {
    setChosen(next);
    setLimitHit(null);
  };
  return {
    selection,
    limitHit,
    onToggle: (issueId) => {
      if (source !== null) change(toggled(selection, issueId, source));
    },
    onToggleStar: (issueId) => {
      change(starToggled(selection, issueId));
    },
    onLimit: setLimitHit,
    picks: () =>
      selection.picked.map((issueId) => ({
        issueId,
        starred: selection.starred.includes(issueId),
      })),
  };
}
