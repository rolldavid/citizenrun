import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import {
  creditsOf,
  deviceNoticeOf,
  fieldMessageOf,
  suggestionLines,
} from '@/features/onboarding/components/location-messages';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import { ADDRESS_MIN } from '@/features/onboarding/view-models/location-flow';
import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { AddressField } from '@/ui/components/address-field';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import type { NoticeProps } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

export type LocationControlsViewProps = {
  flow: Pick<
    OnboardingLocationViewModel,
    | 'device'
    | 'suggestions'
    | 'submit'
    | 'onUseDevice'
    | 'onQueryChange'
    | 'onSelectSuggestion'
    | 'onSubmitAddress'
    | 'onOpenSettings'
  >;
  /** No connection, content shown from the cache, or another action of the screen is running. */
  disabled: boolean;
  testIDs: { device: string; address: string; find: string; settings: string; retry: string };
};

/** The control that sent the request on its way. */
type Pressed = 'device' | 'find' | 'suggestion' | null;

const DEVICE_NOTICE: ViewStyle = { marginTop: space.x3 };
const OR: ViewStyle = { marginVertical: space.x4 };
// The button is as wide as its words, at the field's left edge.
const FIND: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };
const PRIVACY: ViewStyle = { marginTop: space.x4 };

/**
 * The controls both location screens draw: the device's own position, or a typed address with
 * suggestions, and the sentence that says the location is used once. The typed text lives here and
 * nowhere else. Only the control that sent a request waits; the others take no press until it ends.
 * A request sent by picking a suggestion waits on the Find button, which stands under the field
 * for as long as the request runs.
 */
export function LocationControlsView({
  flow,
  disabled,
  testIDs,
}: LocationControlsViewProps): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const [text, setText] = useState('');
  const [pressed, setPressed] = useState<Pressed>(null);

  const { device, suggestions, submit } = flow;
  const sending = submit.status === 'sending';
  const locating = device.status !== 'idle';
  const running = locating || sending;
  const deviceBusy = locating || (sending && pressed === 'device');
  // A picked suggestion leaves with its list, so the request it sent waits on Find: every request
  // on its way shows on one control.
  const findBusy = sending && !deviceBusy;

  const askDevice = (): void => {
    setPressed('device');
    flow.onUseDevice();
  };
  const sendAddress = (typed: string): void => {
    setPressed('find');
    flow.onSubmitAddress(typed);
  };

  const noticeOf = (): Pick<NoticeProps, 'text' | 'action'> | null => {
    const notice = deviceNoticeOf(device.failure, device.settingsSupported);
    if (notice === null) {
      return null;
    }
    const sentence = t(notice.key);
    switch (notice.action) {
      case 'openSettings':
        return {
          text: sentence,
          action: {
            label: t('common:device.openSettings'),
            onPress: flow.onOpenSettings,
            testID: testIDs.settings,
          },
        };
      case 'tryAgain':
        return {
          text: sentence,
          action: {
            label: t('common:device.tryAgain'),
            onPress: () => {
              if (!disabled && !running) {
                askDevice();
              }
            },
            testID: testIDs.retry,
          },
        };
      case null:
        return { text: sentence };
    }
  };
  const deviceNotice = noticeOf();

  const message = fieldMessageOf(submit.errorCode);
  // Nothing to pick: the typed address itself is what is sent.
  const nothingToPick =
    suggestions.status === 'unavailable' ||
    (suggestions.status === 'ready' && suggestions.items.length === 0);
  const findShown = findBusy || (text.trim().length >= ADDRESS_MIN && nothingToPick);

  return (
    <View>
      {device.supported ? (
        <>
          <Button
            variant="primary"
            label={t('onboarding:location.useDevice')}
            onPress={askDevice}
            busy={deviceBusy}
            disabled={disabled || (running && !deviceBusy)}
            fullWidth={true}
            testID={testIDs.device}
          />
          {deviceNotice === null ? null : (
            <View style={DEVICE_NOTICE}>
              <Notice kind="info" {...deviceNotice} />
            </View>
          )}
          <View style={OR}>
            <Text role="caption" tone="secondary" align="center">
              {t('onboarding:location.or')}
            </Text>
          </View>
        </>
      ) : null}
      <AddressField
        label={t('onboarding:location.addressLabel')}
        value={text}
        onChangeText={setText}
        onQuery={(query) => {
          flow.onQueryChange(query ?? '');
        }}
        onSubmit={sendAddress}
        suggestions={suggestions.items.map((item) => ({
          id: item.id,
          ...suggestionLines(item.label),
        }))}
        suggestionsStatus={suggestions.status}
        onSelect={(id) => {
          setPressed('suggestion');
          flow.onSelectSuggestion(id);
        }}
        message={message === null ? null : { kind: message.kind, text: t(message.key) }}
        credits={creditsOf(suggestions.attribution, t)}
        disabled={disabled || running}
        testID={testIDs.address}
      />
      {findShown ? (
        <View style={FIND}>
          <Button
            variant="secondary"
            label={t('onboarding:location.find')}
            onPress={() => {
              sendAddress(text.trim());
            }}
            busy={findBusy}
            disabled={disabled || (running && !findBusy)}
            testID={testIDs.find}
          />
        </View>
      ) : null}
      <View style={PRIVACY}>
        <Text role="caption" tone="secondary">
          {t('common:device.location.notice')}
        </Text>
      </View>
    </View>
  );
}
