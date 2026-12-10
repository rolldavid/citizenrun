import type { JSX } from 'react';

import type { BlockFlow, ReportFlow } from '@/lib/view-models/common.types';

import { BlockDialog } from './block-dialog';
import { ReportOverlay } from './report-overlay';

/**
 * The report sheet and the dialog that confirms a block. A screen that offers a report or a block
 * renders this once, with the two flows of its view-model.
 */
export function SafetyOverlays({
  report,
  block,
}: {
  report: ReportFlow;
  block: BlockFlow;
}): JSX.Element {
  return (
    <>
      <ReportOverlay flow={report} />
      <BlockDialog flow={block} />
    </>
  );
}
