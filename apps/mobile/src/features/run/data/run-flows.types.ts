// SCR-office-slug-run
import type { FormView } from '@citizenrun/shared';

import type { FormFillValues, FormSource } from '@/platform/pdf';
import type { CalendarRepeat } from '@/platform/calendar';
import type { PermissionState } from '@/platform/shared';

export type RunCalendarTexts = {
  ownCalendarName: string;
  /** The title and notes of each event, by calendarEventKey. */
  byKey: Readonly<Partial<Record<string, { title: string; notes: string }>>>;
};

/** Which dates the person wants a copy of (iOS). */
export type RunCalendarRepeat = CalendarRepeat;

export type RunCalendarStatus =
  | 'idle'
  | 'asking'
  | 'adding'
  | 'added'
  | 'updated' // Android: an event there was corrected
  | 'already' // nothing was missing and nothing differed
  | 'changed' // iOS: dates added before the change stand in the calendar, and the new ones are not added yet
  | 'partial' // some are in, the rest are not
  | 'unchecked' // Android: an event there may still show an old day or hour
  | 'denied'
  | 'blocked'
  | 'failed';

/** What the last add did, for its words. */
/** What the last add came to; `idle` before the first. */
export type RunCalendarAnswer = Exclude<RunCalendarStatus, 'asking' | 'adding'>;

export type RunCalendarTally = {
  /** New in the calendar. */
  added: number;
  /** In the calendar as the plan has them, the new ones with them. */
  done: number;
  /** Changed since they were added and not added again (iOS). */
  changed: number;
  total: number;
};

/** 06b's `calendar` member without `events` and `subscribeHref`, which the view-model adds. */
export type RunCalendarFlow = {
  oneTap: boolean;
  updates: boolean;
  status: RunCalendarStatus;
  /** What stands under the button: the last answer, which stays while the next is waited for. */
  said: RunCalendarAnswer;
  tally: RunCalendarTally;
  /** `repeat`: the person was told that a copy joins what the calendar has, and wants it (iOS). */
  onAdd: (texts: RunCalendarTexts, repeat?: RunCalendarRepeat) => void;
  onDownload: () => void;
};

/** 06b's `fill` member when it is not null. */
export type RunPlanFill = {
  form: FormView;
  remembered: FormFillValues | null;
  rememberSupported: boolean;
  outputs: Readonly<Record<'preview' | 'share' | 'print' | 'download', boolean>>;
  status: 'editing' | 'filling' | 'filled' | 'failed';
  failure:
    | 'value_too_long'
    | 'download_failed'
    | 'changed'
    | 'fill_failed'
    | 'output_failed'
    | 'remember_failed'
    | 'forget_failed'
    | null;
  failureDetail: { source: FormSource; maxLength: number } | null;
  onFill: (values: FormFillValues, remember: boolean, packetNotice: string) => void;
  onOutput: (action: 'preview' | 'share' | 'print' | 'download') => void;
  onForget: () => void;
  onClose: () => void;
};

/** 06b's `push` member. */
export type RunPlanPush = {
  supported: boolean;
  permission: PermissionState;
  onEnable: () => void;
  onOpenSettings: () => void;
};
