import { useEffect } from 'react';
import type { ComponentProps, JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { onDemand } from '@/lib/on-demand';
import type { PartsLoad } from '@/lib/on-demand';
import { showToast } from '@/ui/components/toast';

// The two sheets over a page of settings that hold a code field. Few people open one, so their code
// comes once the page is quiet, or with the press.

const sheets = onDemand(() => import('./sheets'));
type Sheets = Awaited<ReturnType<typeof sheets.load>>;

/** Loads both, for what draws them at once. */
export const loadAuthSheets = sheets.load;

/** A sheet whose code did not come closes and says so; the next press asks again. */
function useFailure(
  { failed, retry }: PartsLoad<unknown>,
  isOpen: boolean,
  close: () => void,
): void {
  const { t } = useTranslation(['common']);
  const text = t('common:states.errorTitle');
  useEffect(() => {
    if (!failed || !isOpen) return;
    showToast({ kind: 'error', text });
    close();
    retry();
  }, [failed, isOpen, retry, close, text]);
}

export function ReauthLayer(props: ComponentProps<Sheets['ReauthSheet']>): JSX.Element | null {
  const { open, onClose } = props.vm;
  sheets.useAhead(true);
  const load = sheets.useParts(open);
  useFailure(load, open, onClose);
  return load.parts === null ? null : <load.parts.ReauthSheet {...props} />;
}

export function AddEmailLayer(props: ComponentProps<Sheets['AddEmailSheet']>): JSX.Element | null {
  const isOpen = props.stage !== 'closed';
  sheets.useAhead(true);
  const load = sheets.useParts(isOpen);
  useFailure(load, isOpen, props.onClose);
  return load.parts === null ? null : <load.parts.AddEmailSheet {...props} />;
}
