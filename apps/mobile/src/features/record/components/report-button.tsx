import type { JSX } from 'react';

import { Button } from '@/ui/components/button';
import type { ReportControl } from '@/ui/present/present-funding';

// A source's link may end its target right over the button, which takes what it lacks under it.
const ROOM = { top: 0 };

/**
 * "Report a problem" on one item, as a quiet small button in the form it arrives in: it opens the
 * report sheet, with `href` it is the correction form for a reader with no session, and with
 * `disabled` it is the offline form no press reaches. Nothing is drawn for an item with no target.
 */
export function ReportButton({
  report,
  testID,
}: {
  report: ReportControl;
  testID: string;
}): JSX.Element | null {
  if (report === null) {
    return null;
  }
  if ('disabled' in report) {
    return (
      <Button
        variant="quiet"
        size="sm"
        room={ROOM}
        label={report.label}
        disabled={true}
        testID={testID}
      />
    );
  }
  return 'href' in report ? (
    <Button
      variant="quiet"
      size="sm"
      room={ROOM}
      label={report.label}
      href={report.href}
      testID={testID}
    />
  ) : (
    <Button
      variant="quiet"
      size="sm"
      room={ROOM}
      label={report.label}
      onPress={report.onPress}
      testID={testID}
    />
  );
}
