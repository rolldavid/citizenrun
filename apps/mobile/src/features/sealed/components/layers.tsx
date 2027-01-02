import { useEffect } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import type { PartsLoad } from '@/lib/on-demand';
import { Button } from '@/ui/components/button';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { space } from '@/ui/tokens';

import type { PlacesReady, ScanViewModel, StillYours } from '../view-models/places.types';
import type { DetailsViewModel, FreshStart } from '../view-models/sealed.types';

import type { SaveFile } from './save-file-dialog';
import { useSealedT } from './use-sealed-t';

// The sheets and the page of private chats, whose code loads as one of them is asked for: few people
// open one, and never often.

const detailsCode = onDemand(() => import('./details-sheet'));
const freshCode = onDemand(() => import('./fresh-sheet'));
const scanCode = onDemand(() => import('./scanning-sheet'));
const pageCode = onDemand(() => import('./places-page'));
const stillCode = onDemand(() => import('./still-yours-sheet'));
const saveCode = onDemand(() => import('./save-file-dialog'));

/** Loads all of it, for what draws it at once. */
export async function loadSealedParts(): Promise<void> {
  const codes = [detailsCode, freshCode, scanCode, pageCode, stillCode, saveCode];
  await Promise.all(codes.map((code) => code.load()));
}

const FAILED: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };

/** A sheet whose code did not come closes and says so; the next press asks again. */
function useFailure({ failed, retry }: PartsLoad<unknown>, close: () => void): void {
  const { t } = useSealedT();
  const text = t('common:states.errorTitle');
  useEffect(() => {
    if (!failed) return;
    showToast({ kind: 'error', text });
    close();
    retry();
  }, [failed, retry, close, text]);
}

export function DetailsLayer({ vm }: { vm: DetailsViewModel }): JSX.Element | null {
  const load = detailsCode.useParts(vm.open);
  useFailure(load, vm.onClose);
  return load.parts === null ? null : <load.parts.DetailsSheet vm={vm} />;
}

export function FreshLayer({ vm }: { vm: FreshStart }): JSX.Element | null {
  const load = freshCode.useParts(vm.open);
  useFailure(load, vm.onClose);
  return load.parts === null ? null : <load.parts.FreshSheet vm={vm} />;
}

export function ScanLayer({ vm }: { vm: ScanViewModel }): JSX.Element | null {
  const load = scanCode.useParts(vm.open);
  useFailure(load, vm.onClose);
  return load.parts === null ? null : <load.parts.ScanningSheet vm={vm} />;
}

/**
 * The question which of the others are still theirs. Nobody has pressed for it, so code that did not
 * come says nothing, and `onClose` is not called: the question has not been asked yet.
 */
export function StillYoursLayer({ vm }: { vm: StillYours }): JSX.Element | null {
  const { parts } = stillCode.useParts(vm.open);
  return parts === null ? null : <parts.StillYoursSheet vm={vm} />;
}

/** The question before a program or a script is saved. */
export function SaveFileLayer(asked: SaveFile): JSX.Element | null {
  const load = saveCode.useParts(asked.open);
  useFailure(load, asked.onCancel);
  return load.parts === null ? null : <load.parts.SaveFileDialog {...asked} />;
}

/** What the settings page of private chats holds. */
export function PlacesPart({ data, stale }: { data: PlacesReady; stale: boolean }): JSX.Element {
  const { t } = useSealedT();
  const { parts, failed, retry } = pageCode.useParts();
  if (parts !== null) return <parts.PlacesPage data={data} stale={stale} />;
  return failed ? (
    <View style={FAILED} role="status" aria-live="polite">
      <Text role="body">{t('common:states.errorTitle')}</Text>
      <Button
        variant="secondary"
        label={t('common:ui.retry')}
        onPress={retry}
        testID="sealed.page-retry"
      />
    </View>
  ) : (
    <Skeleton shape="row" />
  );
}
