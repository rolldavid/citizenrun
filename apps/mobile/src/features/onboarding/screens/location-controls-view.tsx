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

type DeviceParts = {
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
  notice: JSX.Element | null;
};
type FindParts = { busy: boolean; disabled: boolean; onPress: () => void };

export type LocationControls = {
  field: JSX.Element;
  /** Null where the device has no way to say where it is. */
  device: DeviceParts | null;
  find: FindParts;
  /** True once the typed address itself is what will be sent: there is nothing to pick. */
  nothingToPick: boolean;
};

/**
 * The parts both location screens are drawn from: the field with its suggestions, and the presses of
 * "Use my location" and "Find my districts". The typed text lives here and nowhere else. Only the
 * control that sent a request waits; the others take no press until it ends. A request sent by picking
 * a suggestion waits on Find, because the suggestion leaves with its list.
 */
export function useLocationControls(
  { flow, disabled, testIDs }: LocationControlsViewProps,
  autoFocus = false,
): LocationControls {
  const { t } = useTranslation(STEP_NAMESPACES);
  const [text, setText] = useState('');
  const [pressed, setPressed] = useState<Pressed>(null);
  // Sent on with too little in it, and not changed since.
  const [short, setShort] = useState(false);

  const { device, suggestions, submit } = flow;
  const sending = submit.status === 'sending';
  const locating = device.status !== 'idle';
  const running = locating || sending;
  const deviceBusy = locating || (sending && pressed === 'device');
  const findBusy = sending && !deviceBusy;

  const askDevice = (): void => {
    setPressed('device');
    setShort(false);
    flow.onUseDevice();
  };
  const sendAddress = (typed: string): void => {
    if (typed.trim().length < ADDRESS_MIN) {
      setShort(true);
      return;
    }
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

  const message = fieldMessageOf(short ? 'need_street_address' : submit.errorCode);
  const nothingToPick =
    text.trim().length >= ADDRESS_MIN &&
    (suggestions.status === 'unavailable' ||
      (suggestions.status === 'ready' && suggestions.items.length === 0));

  return {
    field: (
      <AddressField
        label={t('onboarding:location.addressLabel')}
        value={text}
        onChangeText={(typed) => {
          setText(typed);
          setShort(false);
        }}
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
        autoFocus={autoFocus}
        testID={testIDs.address}
      />
    ),
    device: device.supported
      ? {
          busy: deviceBusy,
          disabled: disabled || (running && !deviceBusy),
          onPress: askDevice,
          notice:
            deviceNotice === null ? null : (
              <View style={DEVICE_NOTICE}>
                <Notice kind="info" {...deviceNotice} />
              </View>
            ),
        }
      : null,
    find: {
      busy: findBusy,
      disabled: disabled || (running && !findBusy),
      onPress: () => {
        sendAddress(text.trim());
      },
    },
    nothingToPick,
  };
}

/** The word between the two ways to say where one lives. */
export function LocationOr(): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  return (
    <View style={OR}>
      <Text role="caption" tone="secondary" align="center">
        {t('onboarding:location.or')}
      </Text>
    </View>
  );
}

/**
 * The controls as the settings screen draws them: the device's own position, or a typed address with
 * suggestions, and the sentence that says the location is used once. Find stands under the field once
 * there is nothing to pick, and for as long as a request it waits for runs.
 */
export function LocationControlsView(props: LocationControlsViewProps): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const { field, device, find, nothingToPick } = useLocationControls(props);
  const { testIDs } = props;
  return (
    <View>
      {device === null ? null : (
        <>
          <Button
            variant="primary"
            label={t('onboarding:location.useDevice')}
            onPress={device.onPress}
            busy={device.busy}
            disabled={device.disabled}
            fullWidth={true}
            testID={testIDs.device}
          />
          {device.notice}
          <LocationOr />
        </>
      )}
      {field}
      {find.busy || nothingToPick ? (
        <View style={FIND}>
          <Button
            variant="secondary"
            label={t('onboarding:location.find')}
            onPress={find.onPress}
            busy={find.busy}
            disabled={find.disabled}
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
