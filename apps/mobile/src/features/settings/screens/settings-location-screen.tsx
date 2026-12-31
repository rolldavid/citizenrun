import { assertNever } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { LocationControlsView } from '@/features/onboarding';
import { DistrictRows } from '@/features/settings/components/district-rows';
import { SettingsFrame, SettingsGroup } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import type { SettingsT } from '@/features/settings/components/settings-translation';
import type { SettingsLocationViewModel } from '@/features/settings/view-models/settings-location.types';
import { useSettingsLocationViewModel } from '@/features/settings/view-models/use-settings-location-view-model';
import { UnavailableInStateScreenView } from '@/features/system';
import { head } from '@/platform/head';
import { Button, QUIET_EDGE } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { FactRow } from '@/ui/components/fact-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';
import { useAnnouncer } from '@/ui/use-announcer';

type LocationData = Extract<SettingsLocationViewModel, { status: 'ready' }>['data'];
type Territory = Extract<LocationData['result'], { kind: 'notCoveredYet' }>['territory'];

const CONTROL_IDS = {
  device: 'settings.location-device',
  address: 'settings.location-address',
  find: 'settings.location-find',
  settings: 'settings.location-settings',
  retry: 'settings.location-retry',
} as const;

// A sentence in the group's card stands as a row does.
const SENTENCE: ViewStyle = { paddingVertical: space.x3 };
const NOTICE: ViewStyle = { marginTop: space.x3 };
const GROUP: ViewStyle = { marginTop: space.x6 };
const UNDER_HEAD: ViewStyle = { marginTop: space.x2 };
const WAY_OUT: ViewStyle = { ...QUIET_EDGE, marginTop: space.x8, alignItems: 'flex-start' };

/** The name of a territory the districts do not cover yet (D-530). */
function territoryName(territory: Territory, t: SettingsT): string {
  switch (territory) {
    case 'PR':
      return t('common:state.pr');
    case 'GU':
      return t('common:state.gu');
    case 'VI':
      return t('common:state.vi');
    case 'AS':
      return t('common:state.as');
    case 'MP':
      return t('common:state.mp');
    default:
      return assertNever(territory);
  }
}

/** What is said under the controls for a request that was refused; null for what the field says. */
function refusalOf(
  code: LocationData['submit']['errorCode'],
  t: SettingsT,
): { kind: 'info' | 'error'; text: string } | null {
  switch (code) {
    case 'age_signal_required':
      return { kind: 'info', text: t('errors:age_signal_required') };
    // The sentence of a limit names no number, so the wait is not worded.
    case 'rate_limited':
      return { kind: 'error', text: t('errors:rate_limited') };
    case 'generic':
      return { kind: 'error', text: t('errors:generic') };
    case 'need_street_address':
    case 'address_not_found':
    case 'outside_us':
    case 'geocoder_unavailable':
    case null:
      return null;
    default:
      return assertNever(code);
  }
}

/**
 * SCR-settings-location: where the person is set now, the controls to change it, the districts of
 * a place just saved, and the way to remove it, which asks first. Where the app is not offered,
 * that screen stands in place of this one.
 */
export function SettingsLocationScreenView({ vm }: { vm: SettingsLocationViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const data = vm.status === 'ready' ? vm.data : null;
  const removeStatus = data?.removeStatus ?? 'idle';
  const [confirming, setConfirming] = useState(false);
  // The question leaves when its answer has been carried out, or could not be.
  const [seenRemove, setSeenRemove] = useState(removeStatus);
  if (seenRemove !== removeStatus) {
    setSeenRemove(removeStatus);
    if (removeStatus !== 'sending') {
      setConfirming(false);
    }
  }

  const running =
    data !== null && (data.device.status !== 'idle' || data.submit.status === 'sending');
  // The page shows what a change came to. Who does not see it is told once for each: a request on its
  // way ends the saying of the one before.
  const { announce, region } = useAnnouncer('settings.location-said');
  const said =
    data?.result?.kind === 'saved' && !running
      ? t('settings:location.saved')
      : removeStatus === 'removed'
        ? t('settings:location.removed')
        : null;
  useEffect(() => {
    if (said !== null) announce(said);
  }, [said, announce]);

  if (data?.result?.kind === 'stateUnavailable') {
    return <UnavailableInStateScreenView vm={data.result.view} />;
  }

  return (
    <>
      {region}
      <SettingsFrame
        state={vm}
        title={t('settings:location.title')}
        parentHref="/settings"
        firstGroup={t('settings:location.current')}
        testID="settings.location"
      >
        {(ready, stale) => {
          const { location, result, submit, onRemove } = ready;
          const refusal = refusalOf(submit.errorCode, t);
          const removing = removeStatus === 'sending';
          return (
            <>
              <SettingsGroup label={t('settings:location.current')} first={true}>
                {location.isSet ? (
                  <FactRow
                    label={t('settings:location.districtsLabel')}
                    value={{
                      text: t('settings:location.districts', { count: location.districtCount }),
                      about: false,
                    }}
                  />
                ) : (
                  <View style={SENTENCE}>
                    <Text role="body">{t('settings:location.none')}</Text>
                  </View>
                )}
              </SettingsGroup>
              {location.isSet && location.precision === 'approx' ? (
                <View style={NOTICE}>
                  <Notice kind="info" text={t('common:device.location.approximate')} />
                </View>
              ) : null}
              {location.isSet && location.needsConfirmation ? (
                <View style={NOTICE}>
                  <Notice kind="warning" text={t('settings:location.confirm')} />
                </View>
              ) : null}
              {result?.kind === 'notCoveredYet' ? (
                <View style={NOTICE}>
                  <Notice
                    kind="info"
                    text={t('onboarding:location.notCovered', {
                      territory: territoryName(result.territory, t),
                    })}
                  />
                </View>
              ) : null}
              <View style={GROUP}>
                <SectionHeader label={t('settings:location.change')} level={2} />
                <View style={UNDER_HEAD}>
                  <LocationControlsView
                    flow={ready}
                    disabled={stale || removing}
                    testIDs={CONTROL_IDS}
                  />
                </View>
                {refusal === null ? null : (
                  <View style={NOTICE}>
                    <Notice kind={refusal.kind} text={refusal.text} />
                  </View>
                )}
              </View>
              {result?.kind === 'saved' ? (
                <View style={GROUP}>
                  {/* Another place starts with its own first rows. */}
                  <DistrictRows
                    key={result.districts.map((item) => item.district.id).join()}
                    districts={result.districts}
                  />
                </View>
              ) : null}
              {location.isSet ? (
                <View style={WAY_OUT}>
                  <Button
                    variant="quiet"
                    label={stale ? t('common:states.offlineAction') : t('settings:location.remove')}
                    onPress={() => {
                      setConfirming(true);
                    }}
                    disabled={stale || running}
                    testID="settings.location-remove"
                  />
                </View>
              ) : null}
              <Dialog
                open={confirming}
                onClose={() => {
                  setConfirming(false);
                }}
                size="sm"
                title={t('settings:location.removeTitle')}
                body={t('settings:location.removeBody')}
                actions={[
                  {
                    label: t('common:cancel'),
                    variant: 'quiet',
                    onPress: () => {
                      setConfirming(false);
                    },
                    testID: 'settings.location-remove-cancel',
                  },
                  {
                    label: t('settings:location.removeConfirm'),
                    variant: 'destructive',
                    onPress: onRemove,
                    busy: removing,
                    testID: 'settings.location-remove-confirm',
                  },
                ]}
                testID="settings.location-remove-dialog"
              />
            </>
          );
        }}
      </SettingsFrame>
    </>
  );
}

export function SettingsLocationScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsLocationViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:location.title') })}</head.Title>
      <SettingsLocationScreenView vm={vm} />
    </>
  );
}
