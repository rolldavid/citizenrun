import type { CardContext } from '@citizenrun/cards';
import type { FieldReportField, TFunction } from '@citizenrun/shared';
import { createContext, useContext, useEffect, useMemo, useReducer, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { Button } from '@/ui/components/button';
import { FieldProofSheet } from '@/ui/components/field-proof-sheet';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { SourcesSheet } from '@/ui/components/sources-sheet';
import type { SourceEntry } from '@/ui/present';

import { FieldReportSheet } from './field-report-sheet';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentRun } from './present-office';
import type { OfficeBlockId, OfficePageActions } from './present-office';
import { TracksSheet } from './tracks-sheet';

/** What every block of the page is drawn from. */
export type OfficeBlockProps = { data: OfficeReadyData; t: TFunction; ctx: CardContext };

export type OfficeSheetsProps = {
  /** The ready state of the page. */
  vm: { data: OfficeReadyData; stale: boolean };
  t: TFunction;
  ctx: CardContext;
  /** Moves the page to one of its blocks; the screen owns the scroll area. */
  onScrollToBlock: (id: OfficeBlockId) => void;
  children: ReactNode;
};

type Shown = { title: string; sources: readonly SourceEntry[] };

const NOTHING_SHOWN: Shown = { title: '', sources: [] };

const SheetsContext = createContext<OfficePageActions | null>(null);

/** What a block can open or move on the page. Only under `OfficeSheets`. */
export function useOfficeSheets(): OfficePageActions {
  const actions = useContext(SheetsContext);
  if (actions === null) {
    throw new Error('A block of the office page is drawn inside OfficeSheets');
  }
  return actions;
}

type OpenSheet = 'sources' | 'proof' | 'steps' | 'report' | null;

/** The sheet asked for takes the place of the one open; a footing that closes takes no other with it. */
function nextSheet(now: OpenSheet, next: OpenSheet | 'proofClosed'): OpenSheet {
  if (next === 'proofClosed') return now === 'proof' ? null : now;
  return next;
}

/**
 * The four sheets of the office page and the way to them: the footing of one value (the page's one
 * C-FieldProofSheet, which every tile, row and result opens), the sources of a section, the filing
 * steps, and the field report. One is open at a time, and opening a second takes the place of the
 * first. A report opened from a value's footing starts on that value's field.
 */
export function OfficeSheets({
  vm,
  t,
  ctx,
  onScrollToBlock,
  children,
}: OfficeSheetsProps): JSX.Element {
  const [open, setOpen] = useReducer(nextSheet, null);
  // Kept after the sheet closes, so its words stay while it leaves.
  const [shown, setShown] = useState<Shown>(NOTHING_SHOWN);
  const [proof, setProof] = useState<FieldProofProps | null>(null);
  // The field a report opened from a value's footing starts on.
  const [reportField, setReportField] = useState<FieldReportField | null>(null);
  const { office, fieldReport, reportWaits, onOpenSource, onSignInToReport } = vm.data;
  // A report cannot be sent by a visitor, nor without a connection: the footing then offers none.
  const canReport = fieldReport !== null && !vm.stale;

  const actions = useMemo<OfficePageActions>(
    () => ({
      openSources: (title, sources) => {
        setShown({ title, sources });
        setOpen('sources');
      },
      openProof: (footing) => {
        setProof(footing);
        setOpen('proof');
      },
      proofBind: (field) => ({
        onOpenSource,
        onReport: canReport
          ? () => {
              setReportField(field);
              setOpen('report');
            }
          : null,
        onClose: () => {
          setOpen('proofClosed');
        },
      }),
      openSteps: () => {
        setOpen('steps');
      },
      openReport: () => {
        setReportField(null);
        setOpen('report');
      },
      scrollToBlock: onScrollToBlock,
      tellSource:
        canReport || (reportWaits && onSignInToReport !== null)
          ? () => {
              setReportField(null);
              setOpen('report');
            }
          : onSignInToReport,
    }),
    [onScrollToBlock, onOpenSource, onSignInToReport, canReport, reportWaits],
  );

  // A report asked for before it was known who is here is drawn once there is an account to send it
  // from; where nobody is here, the press leads to sign-in.
  const nobodyToReport = open === 'report' && fieldReport === null && !reportWaits;
  useEffect(() => {
    if (!nobodyToReport) return;
    setOpen(null);
    onSignInToReport?.();
  }, [nobodyToReport, onSignInToReport]);

  const close = (): void => {
    setOpen(null);
  };

  return (
    <SheetsContext.Provider value={actions}>
      {children}
      <SourcesSheet
        open={open === 'sources'}
        onClose={close}
        title={shown.title}
        sources={shown.sources}
        caution={t('common:confirmBeforeFiling')}
        {...(fieldReport === null
          ? {}
          : {
              footer: (
                <Button
                  variant="secondary"
                  label={vm.stale ? t('common:states.offlineAction') : t('office:report.open')}
                  disabled={vm.stale}
                  onPress={actions.openReport}
                  testID={`${OFFICE_TEST_IDS.sourcesSheet}-report`}
                />
              ),
            })}
        testID={OFFICE_TEST_IDS.sourcesSheet}
      />
      <FieldProofSheet
        proof={open === 'proof' ? proof : null}
        testID={DEPTH_TEST_IDS.officeProofSheet}
      />
      <TracksSheet
        open={open === 'steps'}
        onClose={close}
        election={office.nextElectionDetail}
        steps={presentRun(vm.data.run, office, t, ctx, actions).steps}
        t={t}
        ctx={ctx}
        onOpenSources={actions.openSources}
      />
      {fieldReport === null ? null : (
        <FieldReportSheet
          open={open === 'report'}
          onClose={() => {
            close();
            setReportField(null);
            // The answer of one report is not shown over the next.
            fieldReport.onReset();
          }}
          fieldReport={fieldReport}
          stale={vm.stale}
          preset={reportField}
          t={t}
        />
      )}
    </SheetsContext.Provider>
  );
}
