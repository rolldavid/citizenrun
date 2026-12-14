import { LIMITS, REPORT_REASONS } from '@citizenrun/shared';
import type { ReportReason } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import type { ReportFlow, ReportTarget } from '@/lib/view-models/common.types';
import { ReportSheet } from '@/ui/components/report-sheet';

import { presentReportSheet } from './present-report';
import { useSafetyT } from './use-safety-t';

/** What the person has chosen and typed in the open sheet. */
type Form = { reason: ReportReason | null; detail: string };

/** What the sheet shows of the flow. */
type Shown = Pick<ReportFlow, 'target' | 'status' | 'errorCode'>;

const EMPTY: Form = { reason: null, detail: '' };

/** One name per target, so the same target handed over as a new object is not a new report. */
function nameOf(target: ReportTarget | null): string | null {
  return target === null ? null : `${target.type}:${target.id}`;
}

/** The first `max` characters of what was typed, never ending on half of a character. */
function capped(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  const last = value.charCodeAt(max - 1);
  // A character outside the basic plane is written as two units: the first alone is not text.
  const split = last >= 0xd800 && last <= 0xdbff;
  return value.slice(0, split ? max - 1 : max);
}

/**
 * The report sheet over a report flow. It holds the chosen reason and the typed details for as long
 * as the sheet is open on one target: nothing is chosen for the person, and what is typed leaves
 * only in the report that is sent. A sheet that is closing keeps the words it closed with.
 */
export function ReportOverlay({ flow }: { flow: ReportFlow }): JSX.Element {
  const t = useSafetyT();
  const [form, setForm] = useState<Form>(EMPTY);
  const [name, setName] = useState(nameOf(flow.target));
  const [shown, setShown] = useState<Shown>({
    target: flow.target,
    status: flow.status,
    errorCode: flow.errorCode,
  });

  // Another target, or a closed sheet: the choice and the details are dropped.
  if (nameOf(flow.target) !== name) {
    setName(nameOf(flow.target));
    setForm(EMPTY);
  }
  // While it leaves, a closed sheet draws what it last showed, so a sent report does not turn back
  // into its form on the way out.
  if (
    flow.target !== null &&
    (shown.target !== flow.target ||
      shown.status !== flow.status ||
      shown.errorCode !== flow.errorCode)
  ) {
    setShown({ target: flow.target, status: flow.status, errorCode: flow.errorCode });
  }

  const drawn: ReportFlow = flow.target === null ? { ...flow, ...shown } : flow;
  const content = presentReportSheet(drawn, t, form);

  return (
    <ReportSheet
      {...content}
      open={flow.target !== null}
      onClose={flow.onClose}
      onReasonChange={(value) => {
        const reason = REPORT_REASONS.find((each) => each === value);
        if (reason !== undefined) {
          setForm((held) => ({ ...held, reason }));
        }
      }}
      onDetailChange={(value) => {
        setForm((held) => ({ ...held, detail: capped(value, LIMITS.reportNoteChars) }));
      }}
      onSubmit={() => {
        if (form.reason !== null) {
          flow.onSubmit({ reason: form.reason, note: form.detail });
        }
      }}
    />
  );
}
