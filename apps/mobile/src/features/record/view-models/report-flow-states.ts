import { reasonsFor } from '@citizenrun/shared/record';

import { noop } from '@/lib/view-models/__fixtures__/common';

import { FX_DANA, FX_MEASURE_101, FX_QUOTE_HASH, FX_VOTE_101 } from './record-fixture-builders';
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

const VOTE: ReportSheetTarget = {
  targetType: 'member_vote',
  targetKey: `${FX_VOTE_101}|${FX_DANA}`,
  subject: 'ZZ 101',
};

const LABEL: ReportSheetTarget = {
  targetType: 'measure_label',
  targetKey: FX_MEASURE_101,
  subject: 'ZZ 101',
};

const CLAIM: ReportSheetTarget = {
  targetType: 'claim',
  targetKey: `${FX_DANA}|zz-senate|topic-a.end-program-a|votes`,
  subject: 'Fixture topic A',
};

const QUOTE: ReportSheetTarget = {
  targetType: 'person_quote',
  targetKey: `${FX_DANA}|topic-a|${FX_QUOTE_HASH}`,
  subject: 'Fixture topic A',
};

const TOPIC_LINE: ReportSheetTarget = {
  targetType: 'topic_line',
  targetKey: `${FX_DANA}|topic-a`,
  subject: 'Fixture topic A',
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

export const reportOpenVote = {
  ...reportIdleSignedIn,
  target: VOTE,
  reasons: reasonsFor(VOTE.targetType),
} satisfies RecordReportFlow;

export const reportOpenLabel = {
  ...reportIdleSignedIn,
  target: LABEL,
  reasons: reasonsFor(LABEL.targetType),
} satisfies RecordReportFlow;

export const reportOpenClaim = {
  ...reportIdleSignedIn,
  target: CLAIM,
  reasons: reasonsFor(CLAIM.targetType),
} satisfies RecordReportFlow;

export const reportOpenQuote = {
  ...reportIdleSignedIn,
  target: QUOTE,
  reasons: reasonsFor(QUOTE.targetType),
} satisfies RecordReportFlow;

export const reportOpenTopicLine = {
  ...reportIdleSignedIn,
  target: TOPIC_LINE,
  reasons: reasonsFor(TOPIC_LINE.targetType),
} satisfies RecordReportFlow;

export const reportMeasureRecentlyReviewed = {
  ...reportOpenLabel,
  status: 'error',
  errorCode: 'measure_recently_reviewed',
} satisfies RecordReportFlow;
