import { noop } from '@/lib/view-models/__fixtures__/common';
import {
  FIXTURE_BELL_ID,
  FIXTURE_COMMENT_ID,
  FIXTURE_CRUZ_PERSON_ID,
  FIXTURE_POST_ID,
} from '@/lib/view-models/__fixtures__/social';
import type {
  BlockFlow,
  ReportFlow,
  ReportTarget,
  ShareMenuViewModel,
} from '@/lib/view-models/common.types';

// The states of the report sheet, the block dialog and the share menu, for the overlays' previews
// and tests. Every callback does nothing.

const FIXTURE_DECLARATION_ID = '01890000-0000-7000-8000-000000000731';

const POST_TARGET: ReportTarget = { type: 'post', id: FIXTURE_POST_ID };
const BELL = { userId: FIXTURE_BELL_ID, handle: 'test_bell' };

const REPORT_CALLBACKS = { onOpen: noop, onSubmit: noop, onClose: noop };
const BLOCK_CALLBACKS = { onOpen: noop, onConfirm: noop, onClose: noop };
const SHARE_CALLBACKS = { opening: false, extraItems: [], onSelect: noop, onClose: noop };

export const reportClosed = {
  target: null,
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportChoosingPost = {
  target: POST_TARGET,
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportChoosingComment = {
  target: { type: 'comment', id: FIXTURE_COMMENT_ID },
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportChoosingUser = {
  target: { type: 'user', id: FIXTURE_BELL_ID },
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportChoosingPerson = {
  target: { type: 'person', id: FIXTURE_CRUZ_PERSON_ID },
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportChoosingDeclaration = {
  target: { type: 'declaration', id: FIXTURE_DECLARATION_ID },
  status: 'idle',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportSending = {
  target: POST_TARGET,
  status: 'sending',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportSent = {
  target: POST_TARGET,
  status: 'sent',
  errorCode: null,
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportError = {
  target: POST_TARGET,
  status: 'error',
  errorCode: 'unavailable',
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const reportRateLimited = {
  target: POST_TARGET,
  status: 'error',
  errorCode: 'rate_limited',
  ...REPORT_CALLBACKS,
} satisfies ReportFlow;

export const blockShared = {
  target: BELL,
  status: 'idle',
  groups: { leave: null },
  ...BLOCK_CALLBACKS,
} satisfies BlockFlow;

export const blockSharedLeave = {
  target: BELL,
  status: 'idle',
  groups: { leave: { on: false, onChange: noop } },
  ...BLOCK_CALLBACKS,
} satisfies BlockFlow;

export const blockClosed = { target: null, status: 'idle', ...BLOCK_CALLBACKS } satisfies BlockFlow;

export const blockOpen = { target: BELL, status: 'idle', ...BLOCK_CALLBACKS } satisfies BlockFlow;

export const blockSending = {
  target: BELL,
  status: 'sending',
  ...BLOCK_CALLBACKS,
} satisfies BlockFlow;

export const blockError = { target: BELL, status: 'error', ...BLOCK_CALLBACKS } satisfies BlockFlow;

export const blockDone = { target: null, status: 'done', ...BLOCK_CALLBACKS } satisfies BlockFlow;

export const shareClosed = {
  open: false,
  items: [],
  notice: null,
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;

export const shareOpenPhone = {
  open: true,
  items: ['shareLink'],
  notice: null,
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;

export const shareOpenWeb = {
  open: true,
  items: ['shareLink', 'copyLink'],
  notice: null,
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;

export const shareOpenCopyOnly = {
  open: true,
  items: ['copyLink'],
  notice: null,
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;

export const shareCopied = {
  open: false,
  items: [],
  notice: { seq: 1, kind: 'copied' },
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;

export const shareFailed = {
  open: true,
  items: ['shareLink', 'copyLink'],
  notice: { seq: 1, kind: 'failed' },
  ...SHARE_CALLBACKS,
} satisfies ShareMenuViewModel;
