import type { FormView } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { holdSession } from '@/lib/session-generation';
import { links } from '@/platform/links';
import { pdf } from '@/platform/pdf';
import type { FormFillValues, PdfDocumentHandle, PdfOutputAction } from '@/platform/pdf';

import type { RunPlanFill } from './run-flows.types';

/** The open form sheet. The values a runner typed are never held here. */
type OpenForm = {
  formId: string;
  status: RunPlanFill['status'];
  failure: RunPlanFill['failure'];
  failureDetail: RunPlanFill['failureDetail'];
  remembered: FormFillValues | null;
};

export type FillFlow = { fill: RunPlanFill | null; onOpenForm: (formId: string) => void };

/**
 * Official forms filled on the device (PM-pdf, D-174, D-334, INV-11). What the runner types is used
 * only as the argument of pdf.fill and pdf.remember; the filled document is discarded on close and
 * when the plan unmounts.
 */
export function useFillFlow(input: { forms: readonly FormView[] | null }): FillFlow {
  const [openForm, setOpenFormState] = useState<OpenForm | null>(null);
  // Mirrors of the state and the forms, read inside callbacks after an await.
  const openRef = useRef<OpenForm | null>(null);
  const formsRef = useRef(input.forms);
  // Bumped on every open and close, so a late answer for a sheet that has gone changes nothing.
  const session = useRef(0);
  const documentRef = useRef<PdfDocumentHandle | null>(null);
  // Bumped by "Forget": a form that is being made then no longer stores what it was given.
  const forgets = useRef(0);

  useEffect(() => {
    formsRef.current = input.forms;
  }, [input.forms]);

  const setOpen = useCallback((next: OpenForm | null) => {
    openRef.current = next;
    setOpenFormState(next);
  }, []);

  /** Applies `patch` to the open sheet when it is still the one of `token`. */
  const update = useCallback(
    (token: number, patch: Partial<OpenForm>) => {
      const current = openRef.current;
      if (current === null || session.current !== token) {
        return;
      }
      setOpen({ ...current, ...patch });
    },
    [setOpen],
  );

  const discardDocument = useCallback(() => {
    const document = documentRef.current;
    documentRef.current = null;
    if (document !== null) {
      pdf.discard(document);
    }
  }, []);

  useEffect(
    () => () => {
      // Leaving the route discards the filled form.
      session.current += 1;
      discardDocument();
    },
    [discardDocument],
  );

  const onOpenForm = useCallback(
    (formId: string) => {
      const form = formsRef.current?.find((candidate) => candidate.id === formId);
      if (form === undefined) {
        return;
      }
      if (form.status === 'link_only' || form.fieldMap === null) {
        void links.openExternal(form.sourceUrl);
        return;
      }
      discardDocument();
      session.current += 1;
      const token = session.current;
      setOpen({ formId, status: 'editing', failure: null, failureDetail: null, remembered: null });
      if (pdf.rememberSupported) {
        void pdf.loadRemembered().then(
          (remembered) => {
            update(token, { remembered });
          },
          () => undefined,
        );
      }
    },
    [discardDocument, setOpen, update],
  );

  const onFill = useCallback(
    (values: FormFillValues, remember: boolean, packetNotice: string) => {
      const current = openRef.current;
      if (current === null || current.status === 'filling') {
        return;
      }
      const form = formsRef.current?.find((candidate) => candidate.id === current.formId);
      const fieldMap = form?.fieldMap ?? null;
      if (form === undefined || fieldMap === null) {
        return;
      }
      const token = session.current;
      const forgetsBefore = forgets.current;
      const isSameSession = holdSession();
      setOpen({ ...current, status: 'filling', failure: null, failureDetail: null });
      const copies =
        form.kind === 'petition' && form.sheetsToPrint !== null ? form.sheetsToPrint : 1;
      discardDocument();
      const run = async (): Promise<void> => {
        const outcome = await pdf.fill(
          {
            id: form.id,
            title: form.title,
            sha256: form.sha256,
            file: form.file,
            sheetsToPrint: form.sheetsToPrint,
            fieldMap,
          },
          values,
          { copies, packetNotice },
        );
        if (session.current !== token || !isSameSession()) {
          if (outcome.kind === 'filled') pdf.discard(outcome.document);
          return;
        }
        switch (outcome.kind) {
          case 'filled':
            documentRef.current = outcome.document;
            update(token, { status: 'filled' });
            if (remember && pdf.rememberSupported && forgets.current === forgetsBefore) {
              try {
                await pdf.remember(values);
                const remembered = await pdf.loadRemembered();
                update(token, { remembered });
              } catch {
                // The filled form is unaffected. What was to be forgotten meanwhile is no failure.
                if (forgets.current === forgetsBefore && isSameSession()) {
                  update(token, { failure: 'remember_failed' });
                }
              }
            }
            return;
          case 'value_too_long':
            update(token, {
              status: 'editing',
              failure: 'value_too_long',
              failureDetail: { source: outcome.source, maxLength: outcome.maxLength },
            });
            return;
          case 'download_failed':
            update(token, { status: 'failed', failure: 'download_failed' });
            return;
          case 'changed':
            update(token, { status: 'failed', failure: 'changed' });
            return;
          case 'failed':
            update(token, { status: 'failed', failure: 'fill_failed' });
            return;
        }
      };
      void run().catch(() => {
        update(token, { status: 'failed', failure: 'fill_failed' });
      });
    },
    [discardDocument, setOpen, update],
  );

  const onOutput = useCallback(
    (action: PdfOutputAction) => {
      const document = documentRef.current;
      if (document === null) {
        return;
      }
      const token = session.current;
      // Called inside the press: the browser opens a tab only during the gesture.
      void pdf.output(document, action).then(
        (outcome) => {
          if (outcome === 'failed') update(token, { failure: 'output_failed' });
        },
        () => {
          update(token, { failure: 'output_failed' });
        },
      );
    },
    [update],
  );

  const onForget = useCallback(() => {
    const token = session.current;
    forgets.current += 1;
    void pdf.forgetRemembered().then(() => {
      // What could not be removed keeps its button, and the device tries again by itself.
      update(token, pdf.isForgetPending() ? { failure: 'forget_failed' } : { remembered: null });
    });
  }, [update]);

  const onClose = useCallback(() => {
    discardDocument();
    session.current += 1;
    setOpen(null);
  }, [discardDocument, setOpen]);

  const forms = input.forms;
  const fill = useMemo((): RunPlanFill | null => {
    if (openForm === null) {
      return null;
    }
    const form = forms?.find((candidate) => candidate.id === openForm.formId);
    if (form === undefined) {
      return null;
    }
    return {
      form,
      remembered: openForm.remembered,
      rememberSupported: pdf.rememberSupported,
      outputs: pdf.outputs,
      status: openForm.status,
      failure: openForm.failure,
      failureDetail: openForm.failureDetail,
      onFill,
      onOutput,
      onForget,
      onClose,
    };
  }, [openForm, forms, onFill, onOutput, onForget, onClose]);

  return useMemo(() => ({ fill, onOpenForm }), [fill, onOpenForm]);
}
