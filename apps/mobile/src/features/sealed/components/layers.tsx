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

import type {
  AddViewModel,
  DetailsViewModel,
  DevicesReady,
  SyncViewModel,
} from '../view-models/sealed.types';

import type { KeepQuestionProps } from './keep-question';
import { useSealedT } from './use-sealed-t';

// The sheets and the page of private chats, whose code loads as one of them is asked for: few people
// open one, and never often.

const detailsCode = onDemand(() => import('./details-sheet'));
const syncCode = onDemand(() => import('./sync-sheet'));
const addCode = onDemand(() => import('./scanning-sheet'));
const keepCode = onDemand(() => import('./keep-question'));
const pageCode = onDemand(() => import('./devices-page'));

/** Loads all of it, for what draws it at once. */
export async function loadSealedParts(): Promise<void> {
  await Promise.all([
    detailsCode.load(),
    syncCode.load(),
    addCode.load(),
    keepCode.load(),
    pageCode.load(),
  ]);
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

export function SyncLayer({ vm }: { vm: SyncViewModel }): JSX.Element | null {
  const load = syncCode.useParts(vm.open);
  useFailure(load, vm.onClose);
  return load.parts === null ? null : <load.parts.SyncSheet vm={vm} />;
}

export function KeepLayer(props: KeepQuestionProps): JSX.Element | null {
  const load = keepCode.useParts(props.open);
  useFailure(load, props.onClose);
  return load.parts === null ? null : <load.parts.KeepQuestion {...props} />;
}

export function AddLayer({ vm }: { vm: AddViewModel }): JSX.Element | null {
  const load = addCode.useParts(vm.open);
  useFailure(load, vm.onClose);
  return load.parts === null ? null : <load.parts.ScanningSheet vm={vm} />;
}

/** What the settings page of private chats holds. */
export function DevicesPart({ data, stale }: { data: DevicesReady; stale: boolean }): JSX.Element {
  const { t } = useSealedT();
  const { parts, failed, retry } = pageCode.useParts();
  if (parts !== null) return <parts.DevicesPage data={data} stale={stale} />;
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
