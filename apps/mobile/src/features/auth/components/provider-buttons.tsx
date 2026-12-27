import { useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { SignInViewModel } from '@/features/auth/view-models/sign-in.types';
import { focusRingStyle, useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { AUTH_NAMESPACES } from './auth-translation';
import { useProviderAppearance } from './use-provider-appearance';

export type ProviderButtonsProps = Pick<SignInViewModel, 'appleButton' | 'googleButton'> & {
  /** Default false. True: the way in the person already chose, which has the focus as it opens. */
  takesFocus?: boolean;
  /** Default the sign-in column's: the widest the place they stand in is. */
  within?: number;
  /** The height kept for each button before it is drawn, and where it never is. Default none. */
  room?: SignInViewModel['providersRoom'];
  /** Hears whether a button stands in the place kept for them: a provider's own may draw late or never. */
  onDrawn?: (drawn: boolean) => void;
};

// The providers cap how wide their buttons are drawn, so they stand in the middle of the panel.
const COLUMN: ViewStyle = {
  width: '100%',
  maxWidth: size.authButtonMax,
  alignSelf: 'center',
};
const GAP = space.x3;
const BUTTONS: ViewStyle = { gap: GAP };
const NO_ROOM = { apple: 0, google: 0 } as const;

/**
 * The place of the button that was chosen before this screen opened. No provider's button can be
 * pressed from code, so its place takes the focus and the next Tab reaches the button in it.
 */
function Chosen({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  const theme = useTheme();
  const place = useRef<ViewInstance>(null);
  const [focused, setFocused] = useState(false);
  useFocusOnMount(place);
  return (
    <View
      ref={place}
      tabIndex={-1}
      role="group"
      aria-label={label}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
      }}
      style={focused ? focusRingStyle(theme, radius.small) : null}
      testID="auth.chosen-method"
    >
      {children}
    </View>
  );
}

/**
 * Apple's button and Google's, one above the other, where each is offered. The two providers draw
 * their own buttons at their own look, and nothing here styles them. They stand at the top of the room
 * kept for them, so a button that comes late moves nothing, and one that never comes leaves the room.
 */
export function ProviderButtons({
  appleButton: AppleButton,
  googleButton: GoogleButton,
  takesFocus = false,
  within = size.authButtonMax,
  room = NO_ROOM,
  onDrawn,
}: ProviderButtonsProps): JSX.Element | null {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const layout = useBreakpoint();
  // The width the column will take, until it is measured.
  const expected = Math.max(0, Math.min(layout.width - 2 * layout.gutter, within));
  const [measured, setMeasured] = useState<number | null>(null);
  const appearance = useProviderAppearance(measured ?? expected);
  const kept = room.apple + room.google + (room.apple > 0 && room.google > 0 ? GAP : 0);
  if (AppleButton === null && GoogleButton === null && kept === 0) {
    return null;
  }
  const buttons = (
    <>
      {AppleButton === null ? null : (
        <AppleButton
          appearance={appearance}
          testID="auth.apple-button"
          accessibilityLabel={t('auth:methods.apple')}
        />
      )}
      {GoogleButton === null ? null : (
        <GoogleButton
          appearance={appearance}
          testID="auth.google-button"
          accessibilityLabel={t('auth:methods.google')}
        />
      )}
    </>
  );
  return (
    <View style={[COLUMN, { minHeight: kept }]} testID="auth.providers">
      <View
        style={BUTTONS}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setMeasured(width);
          onDrawn?.(height > GAP);
        }}
      >
        {takesFocus ? (
          <Chosen label={AppleButton === null ? t('auth:methods.google') : t('auth:methods.apple')}>
            {buttons}
          </Chosen>
        ) : (
          buttons
        )}
      </View>
    </View>
  );
}
