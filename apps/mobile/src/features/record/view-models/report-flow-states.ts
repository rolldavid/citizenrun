import { reasonsFor } from '@citizenrun/shared/record';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { RecordReportFlow, ReportSheetTarget } from './shared.types';

// RecordReportFlow values for the fixtures of the screens that offer "Report a problem". The sheet is
// not a screen of its own, so these are states, not a fixtures module.

const SUPPORT_HREF = 'https://example.test/support';

const MONEY_ROW: ReportSheetTarget = {
  targetType: 'money_row',
  targetKey: 'fec:2026:C00000002:C00000001:direct',
  subject: 'Fixture Committee A PAC',
};

const PLATFORM: ReportSheetTarget = {
  targetType: 'entity_platform',
  targetKey: 'fec:C00000001',
  subject: 'Fixture Committee A PAC',
};

export const reportIdleSignedIn = {
  target: null,
  reasons: [],
  status: 'idle',
  errorCode: null,
  result: null,
  signedIn: true,
  supportHref: SUPPORT_HREF,
  onOpen: noop,
  onSubmit: noop,
  onClose: noop,
} satisfies RecordReportFlow;

export const reportLoggedOut = {
  ...reportIdleSignedIn,
  signedIn: false,
} satisfies RecordReportFlow;

export const reportOpenMoneyRow = {
  ...reportIdleSignedIn,
  target: MONEY_ROW,
  reasons: reasonsFor(MONEY_ROW.targetType),
} satisfies RecordReportFlow;

export const reportOpenPlatform = {
  ...reportIdleSignedIn,
  target: PLATFORM,
  reasons: reasonsFor(PLATFORM.targetType),
} satisfies RecordReportFlow;

export const reportSending = {
  ...reportOpenMoneyRow,
  status: 'sending',
} satisfies RecordReportFlow;

export const reportSourceNotOfficial = {
  ...reportOpenMoneyRow,
  status: 'error',
  errorCode: 'source_not_official',
} satisfies RecordReportFlow;

export const reportSentHeld = {
  ...reportOpenMoneyRow,
  status: 'sent',
  result: { held: true, dueAt: '2026-11-23T17:00:00.000Z' },
} satisfies RecordReportFlow;

export const reportSentQueued = {
  ...reportOpenMoneyRow,
  status: 'sent',
  result: { held: false, dueAt: '2026-11-23T17:00:00.000Z' },
} satisfies RecordReportFlow;
