import type { ErrorCode } from '@citizenrun/shared';

import type { UserEntry } from '@/lib/view-models/common.types';

export type GroupNameError = 'required' | 'too_long' | 'invalid_format' | 'links_not_allowed';

/** A search for people, and who was written to lately while nothing is searched. */
export type PeopleSearch = {
  /** What is typed. */
  text: string;
  recent: readonly UserEntry[];
  results: readonly UserEntry[];
  status: 'idle' | 'loading' | 'ready' | 'empty';
  onQueryChange: (text: string) => void;
};

/** People chosen to be invited, in the order they were chosen. */
export type ChosenPeople = {
  entries: readonly UserEntry[];
  /** Those the server said may not be invited. */
  refused: readonly string[];
  /** No more fit into one request. */
  isFull: boolean;
  /** With them the group has as many people as it can. */
  groupIsFull?: boolean;
  /** Nobody new can be invited before tomorrow: so many it is in a day. In a private group alone. */
  dayMost?: number;
  onToggle: (userId: string) => void;
  /** Leaves out everybody who may not be invited. */
  onDropRefused: () => void;
};

/**
 * What stands in the sheet: the three kinds of chats, whom to write to, whom to invite, or the name
 * of the group.
 */
export type NewChatStep = 'choice' | 'direct' | 'people' | 'name';

/** A refusal to show once for each `seq`. */
export type SheetToast = { seq: number; code: ErrorCode };

export type NewChatViewModel = {
  open: boolean;
  step: NewChatStep;
  /** Something of the app goes with the message: only a person can be chosen. */
  sharing: boolean;
  /** False while no group can be made and no discussion joined: neither is offered. */
  roomsOpen: boolean;
  /** Whether a group can be made: with the discussions, or by itself where groups are private. */
  groupsOpen: boolean;
  people: PeopleSearch;
  chosen: ChosenPeople;
  name: string;
  nameError: GroupNameError | null;
  creating: boolean;
  onDirect: () => void;
  onGroup: () => void;
  /** To the map, where offices and people say Discuss. */
  onExplore: () => void;
  onPick: (userId: string) => void;
  /** From the people to the name. */
  onNext: () => void;
  onName: (name: string) => void;
  onCreate: () => void;
  /** One step back; null on the first one. */
  onBack: (() => void) | null;
  onClose: () => void;
  toast: SheetToast | null;
};
