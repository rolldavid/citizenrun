import { createI18n } from '@citizenrun/shared';
import type { ErrorCode, RecordReportReason, RecordTargetType } from '@citizenrun/shared';
import { reasonsFor } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import { presentRecordReportSheet, reportControl } from './present-report-sheet';
import type { ReportDraft, ReportFlowLike } from './present-report-sheet';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every committee and every key here is invented.
const SUBJECT = 'Fixture Committee A PAC';
const SUPPORT = '/support';
const LINK = 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1000001/';

const EMPTY: ReportDraft = { reason: null, sourceUrl: '', note: '' };

/** A flow as the record feature's hook gives it: open on `targetType`, with the reasons given. */
function flow(
  targetType: RecordTargetType | null,
  over: Partial<ReportFlowLike> = {},
): ReportFlowLike {
  return {
    target:
      targetType === null
        ? null
        : { targetType, targetKey: 'fixture-target-key', subject: SUBJECT },
    reasons: targetType === null ? [] : reasonsFor(targetType),
    status: 'idle',
    errorCode: null,
    result: null,
    signedIn: true,
    supportHref: SUPPORT,
    onOpen: vi.fn<ReportFlowLike['onOpen']>(),
    ...over,
  };
}

function failed(errorCode: ErrorCode | null): ReportFlowLike {
  return flow('money_row', { status: 'error', errorCode });
}

function bind() {
  return {
    onClose: vi.fn<() => void>(),
    onReasonChange: vi.fn<(reason: RecordReportReason) => void>(),
    onSourceChange: vi.fn<(value: string) => void>(),
    onNoteChange: vi.fn<(value: string) => void>(),
    onSubmit: vi.fn<() => void>(),
    testID: 'record.report',
  };
}

/** True when the sheet lets the report be sent: the rule the component applies to its button. */
function canSend(props: { reason: string | null; source: { value: string } }): boolean {
  return props.reason !== null && props.source.value.trim() !== '';
}

describe('presentRecordReportSheet', () => {
  it("each target's reasons are exactly flow.reasons", () => {
    // A money row: the three reasons of the server's rule, in its order, each with its words.
    const money = flow('money_row');
    expect(money.reasons).toEqual(['wrong_value', 'wrong_person', 'not_netted']);
    const props = presentRecordReportSheet(money, EMPTY, t, ctx, bind());
    expect(props.reasons.map((reason) => reason.value)).toEqual(money.reasons);
    expect(props.reasons.map((reason) => reason.label)).toEqual([
      t('record:ui.reason.wrong_value'),
      t('record:ui.reason.wrong_person'),
      t('record:ui.reason.not_netted'),
    ]);
    // Nothing is chosen for the person, and the report cannot be sent on a link alone.
    expect(props.reason).toBeNull();
    expect(
      canSend(presentRecordReportSheet(money, { ...EMPTY, sourceUrl: LINK }, t, ctx, bind())),
    ).toBe(false);
    // The order is the flow's, whatever it is: the sheet keeps no list of its own.
    const turned = flow('money_row', { reasons: ['not_netted', 'wrong_value'] });
    expect(
      presentRecordReportSheet(turned, EMPTY, t, ctx, bind()).reasons.map((reason) => reason.value),
    ).toEqual(['not_netted', 'wrong_value']);

    // "No rows" has one reason: no choice is drawn, that reason is the report's, and no label is
    // looked up for it.
    const none = flow('funding_none');
    expect(none.reasons).toEqual(['missing']);
    const single = presentRecordReportSheet(none, EMPTY, t, ctx, bind());
    expect(single.reasons).toEqual([]);
    expect(single.reason).toBe('missing');
    expect(canSend(single)).toBe(false);
    expect(
      canSend(presentRecordReportSheet(none, { ...EMPTY, sourceUrl: LINK }, t, ctx, bind())),
    ).toBe(true);
    // The other targets with one reason each draw no group either.
    for (const targetType of ['entity_link', 'entity_platform', 'finance_link'] as const) {
      const one = flow(targetType);
      expect(one.reasons, targetType).toHaveLength(1);
      const made = presentRecordReportSheet(one, EMPTY, t, ctx, bind());
      expect(made.reasons, targetType).toEqual([]);
      expect(made.reason, targetType).toBe(one.reasons[0]);
    }
  });

  it('the draft and the callbacks pass through', () => {
    const calls = bind();
    const draft: ReportDraft = { reason: 'wrong_person', sourceUrl: LINK, note: 'A fixture note.' };
    const props = presentRecordReportSheet(flow('money_row'), draft, t, ctx, calls);
    expect(props.open).toBe(true);
    expect(props.title).toBe('Report a problem');
    expect(props.subject).toBe(SUBJECT);
    expect(props.reason).toBe('wrong_person');
    expect(props.source.value).toBe(LINK);
    expect(props.source.error).toBeNull();
    expect(props.note.value).toBe('A fixture note.');
    expect(props.submitLabel).toBe('Send report');
    expect(props.busy).toBe(false);
    expect(props.error).toBeNull();
    expect(props.sent).toBeNull();
    expect(props.testID).toBe('record.report');
    expect(canSend(props)).toBe(true);
    props.onReasonChange('not_netted');
    expect(calls.onReasonChange).toHaveBeenCalledExactlyOnceWith('not_netted');
    // A value that is not one of the flow's reasons is never handed on.
    props.onReasonChange('not_a_reason');
    props.onReasonChange('missing');
    expect(calls.onReasonChange).toHaveBeenCalledTimes(1);
    props.source.onChange('https://www.fec.gov/');
    props.note.onChange('More.');
    props.onSubmit();
    props.onClose();
    expect(calls.onSourceChange).toHaveBeenCalledExactlyOnceWith('https://www.fec.gov/');
    expect(calls.onNoteChange).toHaveBeenCalledExactlyOnceWith('More.');
    expect(calls.onSubmit).toHaveBeenCalledTimes(1);
    expect(calls.onClose).toHaveBeenCalledTimes(1);
    // While the request is out the sheet is busy.
    expect(
      presentRecordReportSheet(flow('money_row', { status: 'sending' }), draft, t, ctx, bind())
        .busy,
    ).toBe(true);
    // With no target the sheet is closed.
    expect(presentRecordReportSheet(flow(null), EMPTY, t, ctx, bind()).open).toBe(false);
  });

  it('signed out gives the form link', () => {
    const signedOut = flow(null, { signedIn: false });
    const control = reportControl(
      signedOut,
      { targetType: 'money_row', targetKey: 'fixture-target-key' },
      SUBJECT,
      t,
    );
    expect(control).toEqual({
      label: 'Report a problem with the correction form',
      href: SUPPORT,
    });
    // It is a link and nothing more: no sheet opens.
    expect(control !== null && 'onPress' in control).toBe(false);
    expect(signedOut.onOpen).not.toHaveBeenCalled();
    expect(presentRecordReportSheet(signedOut, EMPTY, t, ctx, bind()).open).toBe(false);

    // Signed in, the same control opens the sheet on that item.
    const signedIn = flow(null);
    const opens = reportControl(
      signedIn,
      { targetType: 'entity_link', targetKey: 'fixture-link-key' },
      SUBJECT,
      t,
    );
    expect(opens?.label).toBe('Report a problem');
    if (opens === null || !('onPress' in opens)) {
      throw new Error('a signed-in reader gets the control that opens the sheet');
    }
    expect(signedIn.onOpen).not.toHaveBeenCalled();
    opens.onPress();
    expect(signedIn.onOpen).toHaveBeenCalledExactlyOnceWith({
      targetType: 'entity_link',
      targetKey: 'fixture-link-key',
      subject: SUBJECT,
    });
  });

  it('null target draws no control', () => {
    expect(reportControl(flow(null), null, SUBJECT, t)).toBeNull();
    expect(reportControl(flow(null, { signedIn: false }), null, SUBJECT, t)).toBeNull();
  });

  it('source_not_official under the link field', () => {
    const draft: ReportDraft = { reason: 'wrong_value', sourceUrl: LINK, note: '' };
    const props = presentRecordReportSheet(failed('source_not_official'), draft, t, ctx, bind());
    expect(props.source.error).toBe('That link is not on an official site for this item.');
    expect(props.error).toBeNull();
    // What was typed stays, and the form is still the form.
    expect(props.source.value).toBe(LINK);
    expect(props.sent).toBeNull();
    const invalid = presentRecordReportSheet(failed('link_invalid'), draft, t, ctx, bind());
    expect(invalid.source.error).toBe(
      'Use a full link that starts with https:// and names a website.',
    );
    expect(invalid.error).toBeNull();
    // A code left over from an earlier try says nothing once the flow is no longer failed.
    const again = flow('money_row', { status: 'sending', errorCode: 'source_not_official' });
    expect(presentRecordReportSheet(again, draft, t, ctx, bind()).source.error).toBeNull();
  });

  it('account_too_new as a notice', () => {
    const props = presentRecordReportSheet(failed('account_too_new'), EMPTY, t, ctx, bind());
    expect(props.error).toBe('New accounts can do this after their first 24 hours.');
    expect(props.source.error).toBeNull();
    for (const code of ['daily_limit_reached', 'rate_limited', 'onboarding_incomplete'] as const) {
      const made = presentRecordReportSheet(failed(code), EMPTY, t, ctx, bind());
      expect(made.error, code).toBe(t(`errors:${code}`));
      expect(made.error, code).not.toBe('');
      expect(made.source.error, code).toBeNull();
    }
    // A failure with no code still says something.
    expect(presentRecordReportSheet(failed(null), EMPTY, t, ctx, bind()).error).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('not_found reads gone', () => {
    const props = presentRecordReportSheet(failed('not_found'), EMPTY, t, ctx, bind());
    expect(props.error).toBe('This item is no longer shown.');
    expect(props.error).not.toBe(t('errors:not_found'));
    expect(props.source.error).toBeNull();
  });

  it('held or queued by result.held', () => {
    const dueAt = '2026-12-11T17:00:00.000Z';
    const held = presentRecordReportSheet(
      flow('money_row', { status: 'sent', result: { held: true, dueAt } }),
      EMPTY,
      t,
      ctx,
      bind(),
    );
    expect(held.sent).toEqual({
      title: 'Report sent.',
      body: 'This item now reads Under review until the report is checked against the source.',
      due: 'A decision is due by Friday, December 11, 2026.',
      doneLabel: t('common:done'),
    });
    const queued = presentRecordReportSheet(
      flow('money_row', { status: 'sent', result: { held: false, dueAt } }),
      EMPTY,
      t,
      ctx,
      bind(),
    );
    expect(queued.sent?.body).toBe('The report is checked against the source.');
    expect(queued.sent?.body).not.toContain('Under review');
    expect(queued.sent?.due).toBe(held.sent?.due);
    // The day is the date part of the instant as sent, whatever the reader's clock says.
    const late = presentRecordReportSheet(
      flow('money_row', {
        status: 'sent',
        result: { held: false, dueAt: '2026-12-11T23:59:59.000Z' },
      }),
      EMPTY,
      t,
      ctx,
      bind(),
    );
    expect(late.sent?.due).toBe('A decision is due by Friday, December 11, 2026.');
    // Sent with no result yet is not the sent state.
    expect(
      presentRecordReportSheet(flow('money_row', { status: 'sent' }), EMPTY, t, ctx, bind()).sent,
    ).toBeNull();
  });

  it('accepted line by target family', () => {
    const money = 'Accepted: the FEC filing or amendment, or the state report.';
    const committee = t('record:ui.report.acceptedCommittee');
    expect(committee).not.toBe(money);
    expect(committee.startsWith('Accepted: ')).toBe(true);
    const accepted = (targetType: RecordTargetType): string =>
      presentRecordReportSheet(flow(targetType), EMPTY, t, ctx, bind()).accepted;
    for (const targetType of ['money_row', 'funding_none', 'finance_link'] as const) {
      expect(accepted(targetType), targetType).toBe(money);
    }
    for (const targetType of ['entity_link', 'entity_platform'] as const) {
      expect(accepted(targetType), targetType).toBe(committee);
    }
    // What a report cannot ask for is the same for every target.
    const refused = presentRecordReportSheet(flow('money_row'), EMPTY, t, ctx, bind()).notAccepted;
    expect(refused.startsWith('Not accepted: ')).toBe(true);
    expect(presentRecordReportSheet(flow('entity_link'), EMPTY, t, ctx, bind()).notAccepted).toBe(
      refused,
    );
  });
});
