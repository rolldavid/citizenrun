import type { ResultView } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import { useShareOffer } from '@/lib/shares-open';
import { Icon } from '@/ui/components/icon';
import { Table } from '@/ui/components/table';

import type { OfficeBlockProps } from './office-block';
import { OfficeResultSheet } from './office-result-sheet';
import { presentResults } from './present-office-scores';
import { useOfficeFrame } from './use-office-frame';

/**
 * The past results as a table, newest first. A row opens everyone who ran, with the way to share that
 * result. An office with none on record has no such part.
 */
export function OfficeResults({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const { columnsWidth } = useOfficeFrame();
  const sharesOpen = useShareOffer();
  // Kept while the sheet leaves, so its words stay.
  const [shown, setShown] = useState<{ result: ResultView; open: boolean } | null>(null);
  const table = presentResults(
    data.office,
    t,
    ctx,
    (result) => {
      setShown({ result, open: true });
    },
    data.depth,
  );
  if (table === null) {
    return null;
  }
  return (
    <>
      <Table
        {...table}
        reflow={true}
        expectedWidth={columnsWidth}
        reflowIndicator={<Icon name="chevronRight" size="medium" tone="secondary" />}
      />
      {shown === null ? null : (
        <OfficeResultSheet
          office={data.office}
          result={shown.result}
          open={shown.open}
          share={sharesOpen}
          onClose={() => {
            setShown({ ...shown, open: false });
          }}
          t={t}
          ctx={ctx}
        />
      )}
    </>
  );
}
