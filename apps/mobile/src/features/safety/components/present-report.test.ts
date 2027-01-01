import { REPORT_REASONS, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { ReportFlow } from '@/lib/view-models/common.types';

import * as fixtures from '../view-models/safety.fixtures';

import { presentReportSheet } from './present-report';

// The public site's address comes from the build and the session; a fixed one stands in for it.
vi.mock('@/lib/navigation', () => ({
  publicPageUrl: (path: string): string => `https://site.test${path}`,
}));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const NOTHING = { reason: null, detail: '' };

const LABELS = [
  'Harassment',
  'A threat of violence',
  "Sharing someone's private information",
  'Pretending to be someone else',
  'Sexual content',
  'Violent or graphic content',
  'False information about voting',
  'Spam',
  'Copyright infringement',
  'An intimate image shared without consent',
  'Someone under 18',
  "A child's safety",
  'Altered or AI-made media',
  'Something else',
];

const BY_TARGET: readonly (readonly [ReportFlow, string])[] = [
  [fixtures.reportChoosingMessage, 'Report this message'],
  [fixtures.reportChoosingUser, 'Report this account'],
  [fixtures.reportChoosingPerson, 'Report this profile'],
  [fixtures.reportChoosingDeclaration, 'Report this listing'],
  [
    {
      ...fixtures.reportChoosingDeclaration,
      target: { type: 'candidacy', id: '01890000-0000-7000-8000-000000000161' },
    },
    'Report this filing match',
  ],
  [
    {
      ...fixtures.reportChoosingDeclaration,
      target: { type: 'room_message', id: '01890000-0000-7000-8000-000000000162' },
    },
    'Report this message',
  ],
  [
    {
      ...fixtures.reportChoosingDeclaration,
      target: { type: 'room', id: '01890000-0000-7000-8000-000000000163' },
    },
    'Report this conversation',
  ],
];

describe('presentReportSheet', () => {
  it('fourteen reasons in the API order for everything but an account', () => {
    for (const [flow, title] of BY_TARGET) {
      if (flow.target?.type === 'user') {
        continue;
      }
      const sheet = presentReportSheet(flow, t, NOTHING);
      expect(
        sheet.reasons.map((reason) => reason.value),
        title,
      ).toEqual([...REPORT_REASONS]);
      expect(
        sheet.reasons.map((reason) => reason.label),
        title,
      ).toEqual(LABELS);
    }
    expect(REPORT_REASONS).toHaveLength(14);
  });

  it('an account is reported for what a photo, a name or a bio can be', () => {
    const { reasons } = presentReportSheet(fixtures.reportChoosingUser, t, NOTHING);
    expect(reasons.map((reason) => reason.label)).toEqual(
      LABELS.filter(
        (label) => !['False information about voting', 'Altered or AI-made media'].includes(label),
      ),
    );
  });

  it('helpers only for the four reasons', () => {
    const sheet = presentReportSheet(fixtures.reportChoosingMessage, t, NOTHING);
    const helped = sheet.reasons.filter((reason) => reason.helper !== undefined);
    expect(helped.map((reason) => [reason.value, reason.helper])).toEqual([
      ['voting_misinfo', 'False claims about how, when or where to vote'],
      [
        'intimate_image',
        'A private or sexual photo or video of someone, shared without their consent',
      ],
      ['child_safety', 'Anything that sexualises, exploits or endangers a child'],
      ['manipulated_media', 'A photo or video changed to mislead'],
    ]);
    // A reason with no helper carries no helper key at all.
    expect(sheet.reasons.filter((reason) => 'helper' in reason)).toHaveLength(4);
  });

  it('the title names the target', () => {
    for (const [flow, title] of BY_TARGET) {
      const sheet = presentReportSheet(flow, t, NOTHING);
      expect(sheet.title).toBe(title);
      expect(sheet.open).toBe(true);
    }
    // A closed flow draws a closed sheet with no question.
    const closed = presentReportSheet(fixtures.reportClosed, t, NOTHING);
    expect(closed.open).toBe(false);
    expect(closed.title).toBe('');
  });

  it('says that the messages around it go along, for a message or a chat alone', () => {
    const noteOf = (type: NonNullable<ReportFlow['target']>['type']) =>
      presentReportSheet(
        {
          ...fixtures.reportChoosingDeclaration,
          target: { type, id: '01890000-0000-7000-8000-000000000164' },
        },
        t,
        NOTHING,
      ).note;
    for (const type of ['message', 'conversation', 'room_message', 'room'] as const) {
      expect(noteOf(type), type).toBe(t('safety:report.messagesNote'));
    }
    for (const type of ['user', 'person', 'declaration'] as const) {
      expect(noteOf(type), type).toBeNull();
    }
  });

  it('the form shows what was chosen and typed, and nothing is chosen for the person', () => {
    const untouched = presentReportSheet(fixtures.reportChoosingMessage, t, NOTHING);
    expect(untouched.reason).toBeNull();
    expect(untouched.detail).toBe('');
    expect(untouched.detailLabel).toBe('Add details (optional)');
    expect(untouched.submitLabel).toBe('Send report');
    expect(untouched.busy).toBe(false);
    expect(untouched.error).toBeNull();
    expect(untouched.testID).toBe('safety.report-sheet');

    const filled = presentReportSheet(fixtures.reportSending, t, {
      reason: 'spam',
      detail: 'The same link, a dozen times.',
    });
    expect(filled.reason).toBe('spam');
    expect(filled.detail).toBe('The same link, a dozen times.');
    expect(filled.busy).toBe(true);
  });

  it('the sent state replaces the form', () => {
    const sent = presentReportSheet(fixtures.reportSent, t, { reason: 'spam', detail: '' });
    expect(sent.sent).toEqual({
      title: 'Report sent.',
      body: 'We review reports within 24 hours and will tell you the outcome in Activity.',
      doneLabel: 'Done',
    });
    expect(sent.busy).toBe(false);
    expect(sent.error).toBeNull();
    // Nothing of it says who reported.
    expect(JSON.stringify(sent.sent)).not.toMatch(/@|test_/u);
    for (const flow of [
      fixtures.reportChoosingMessage,
      fixtures.reportSending,
      fixtures.reportError,
      fixtures.reportRateLimited,
    ]) {
      expect(presentReportSheet(flow, t, NOTHING).sent).toBeNull();
    }
  });

  it('a refusal reads the sentence of its code', () => {
    expect(presentReportSheet(fixtures.reportError, t, NOTHING).error).toBe(
      "This isn't available right now. Try again in a few minutes.",
    );
    expect(presentReportSheet(fixtures.reportRateLimited, t, NOTHING).error).toBe(
      'Too many tries in a short time. Wait a moment and try again.',
    );
    // A failure with no code still says that it failed.
    expect(presentReportSheet({ ...fixtures.reportError, errorCode: null }, t, NOTHING).error).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('the policy link is the one link', () => {
    const policy = [
      {
        label: 'Content policy',
        href: 'https://site.test/content-policy',
        external: true,
        testID: 'safety.report-policy',
      },
    ];
    expect(presentReportSheet(fixtures.reportChoosingMessage, t, NOTHING).links).toEqual(policy);
    // The same one link whatever reason is chosen: no page for intimate images is linked yet.
    const intimate = presentReportSheet(fixtures.reportChoosingMessage, t, {
      reason: 'intimate_image',
      detail: '',
    });
    expect(intimate.links).toEqual(policy);
    expect(JSON.stringify(intimate.links)).not.toContain('report-intimate-image');
  });
});
