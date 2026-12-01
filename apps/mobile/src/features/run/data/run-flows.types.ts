// SCR-office-slug-run
import type { FormView } from '@citizenrun/shared';

import type { FormFillValues, FormSource } from '@/platform/pdf';
import type { PermissionState } from '@/platform/shared';

import type { RunCalendarEvent } from './calendar-events';

export type RunCalendarTexts = {
  ownCalendarName: string;
  byKind: Readonly<Partial<Record<RunCalendarEvent['kind'], { title: string; notes: string }>>>;
};

export type RunCalendarStatus =
  'idle' | 'asking' | 'adding' | 'added' | 'denied' | 'blocked' | 'failed';

/** 06b's `calendar` member without `events` and `subscribeHref`, which the view-model adds. */
export type RunCalendarFlow = {
  oneTap: boolean;
  updates: boolean;
  status: RunCalendarStatus;
  onAdd: (texts: RunCalendarTexts) => void;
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
