import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/ui/components/button';
import type { ButtonProps } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Progress } from '@/ui/components/progress';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useCountedHeading, useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import { AuthHeroBand, AuthHeroHalf, HALF_EDGE } from './auth-hero';
import { AUTH_NAMESPACES } from './auth-translation';

/** A refusal said over the step's action, with one way out at most. */
export type AuthNotice = {
  /** Default 'error'. 'info': something to know that is no refusal. */
  kind?: 'info' | 'error';
  text: string;
  action?: { label: string; onPress: () => void; testID: string };
};

/** A button of a step: the one that goes on, or a quiet one under it. */
export type AuthAction = Pick<
  ButtonProps,
  'label' | 'onPress' | 'disabled' | 'busy' | 'icon' | 'ref' | 'testID'
>;

/** What the sign-in group's layout holds for every step in it. */
export type AuthHalvesValue = {
  /** The layout draws the left half: a step that wants the whole window, or its own half, says so. */
  claimWindow: () => () => void;
  /** What a visitor pressed before signing up, in one row; null where nothing waits. */
  waiting: ReactNode;
  /** Reads the kept press again: a step that opens asks for it. */
  onStep: () => void;
};

const AuthHalvesContext = createContext<AuthHalvesValue | null>(null);

const SIDE_BY_SIDE: ViewStyle = { flex: 1, flexDirection: 'row' };
const HALF: ViewStyle = { flex: 1, minWidth: 0 };
const EDGE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  paddingLeft: HALF_EDGE,
  paddingVertical: HALF_EDGE,
};

/** The left half's place: clear of the window's edges and of what the system keeps at them. */
function LeftHalf({ children }: { children: ReactNode }): JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        EDGE,
        {
          marginTop: insets.top,
          marginBottom: insets.bottom,
          marginLeft: insets.left,
        },
      ]}
    >
      {children}
    </View>
  );
}

/**
 * The sign-in group's two halves on a wide window (first impressions 7.1): the panel at the left
 * stays mounted while the steps change at the right, so the whole of sign-up reads as one place. A
 * screen that needs the whole window, or draws a half of its own, takes the panel away while it is
 * shown. On a narrower window it adds nothing.
 */
export function AuthHalvesFrame({
  tiles,
  waiting,
  onStep,
  children,
}: {
  tiles: ReactNode;
  waiting: ReactNode;
  onStep: () => void;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  const wide = useBreakpoint().breakpoint === 'expanded';
  const [claims, setClaims] = useState(0);
  const value = useMemo<AuthHalvesValue>(
    () => ({
      claimWindow: () => {
        setClaims((count) => count + 1);
        return () => {
          setClaims((count) => count - 1);
        };
      },
      waiting,
      onStep,
    }),
    [waiting, onStep],
  );
  return (
    <AuthHalvesContext.Provider value={value}>
      <View style={[SIDE_BY_SIDE, { backgroundColor: theme.color.bg }]}>
        {wide && claims === 0 ? (
          <LeftHalf>
            <AuthHeroHalf tiles={tiles} />
          </LeftHalf>
        ) : null}
        <View style={HALF}>{children}</View>
      </View>
    </AuthHalvesContext.Provider>
  );
}

/** Takes the group's left half away for as long as it is mounted. */
function useWholeWindow(on: boolean): void {
  const claimWindow = useContext(AuthHalvesContext)?.claimWindow;
  // Before the frame is painted, so the half never shows beside what replaces it.
  useLayoutEffect(() => (on ? claimWindow?.() : undefined), [on, claimWindow]);
}

/** A screen of the group that is not a step: it has the whole window. */
export function WholeWindow({ children }: { children: ReactNode }): JSX.Element {
  useWholeWindow(true);
  return <>{children}</>;
}

/** Sign-up has five steps, and the account is the first. */
export const SIGN_UP_STEPS = 5;

export type AuthScreenProps = {
  /** The first screen: one column shows the hero band over it, and no way back is held open. */
  first?: boolean;
  /** Which of the five steps of sign-up this is; null while a person only signs in. */
  step: 1 | 2 | 3 | 4 | 5 | null;
  onBack: (() => void) | null;
  /** The heading: its words, or what draws it. */
  title: string | JSX.Element;
  /** The one line under the heading, where the step has one. */
  body?: string;
  /** The device has no connection: the offline line shows and the step's action waits. */
  offline: boolean;
  notice?: AuthNotice | null;
  /** The step's one action, directly under what it acts on. Null while the app works. */
  action: AuthAction | null;
  /** Another way to do the same thing, between the action and the quiet ways on. */
  otherWay?: ReactNode;
  /** Quiet ways on, under the action. */
  quiet?: readonly AuthAction[];
  /** What follows the actions: the other ways to sign in, and the terms. */
  after?: ReactNode;
  /** Default 'panel'. 'signIn': no wider than a provider draws its button, so every edge meets. 'wide': the issue picker. 'reveal': the districts. */
  width?: 'signIn' | 'panel' | 'wide' | 'reveal';
  /** Replaces the hero in the left half on a wide window: the reveal's map. */
  half?: ReactNode;
  /** Stands over the step in one column: the reveal's map on a narrower window. */
  above?: ReactNode;
  /** A bar held at the foot of the screen in place of `action`: the reveal on a phone. */
  footer?: ReactNode;
  /** True where a control of the step takes the focus as it opens, in place of the heading. */
  controlTakesFocus?: boolean;
  testID: string;
  /** The step's one control. */
  children: ReactNode;
};

const PANEL_WIDTH = {
  signIn: size.authButtonMax,
  panel: size.authPanel,
  wide: size.authPanelWide,
  reveal: size.authPanelWide - 2 * space.x4,
} as const;

// A quiet button keeps its words inside its own padding and border; it moves out by that much, so
// its words stand on the panel's edge.
const QUIET_INSET = space.x2 + rule.hairline;
const BACK_ROW: ViewStyle = {
  minHeight: size.target,
  marginLeft: -QUIET_INSET,
  marginBottom: space.x2,
};
/** The room over a step that opens with neither the band nor the map, in one column. */
const TOP_COMPACT: ViewStyle = { paddingTop: space.x3 };
const TOP: ViewStyle = { paddingTop: space.x8 };
/** The step bar: shorter than the panel, so it reads as a place and not as a rule. */
const STEP_BAR: ViewStyle = {
  width: 2 * size.miniMap,
  maxWidth: '100%',
  marginBottom: space.x6,
};
const BODY: ViewStyle = { marginTop: space.x2 };
const WAITING: ViewStyle = { marginBottom: space.x6 };
const CONTROL: ViewStyle = { marginTop: space.x4 };
const NOTICE: ViewStyle = { marginTop: space.x4 };
const ACTION: ViewStyle = { marginTop: space.x4 };
const QUIET: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  columnGap: space.x2,
  marginTop: space.x3,
};
const FOOT_ROOM: ViewStyle = { paddingBottom: space.x8 };
const BAND: ViewStyle = { marginTop: space.x3, marginBottom: space.x6 };

/** The heading of a step whose control takes the focus as it opens. */
function QuietTitle({ title }: { title: string }): JSX.Element {
  const titleRef = useRef<TextInstance>(null);
  useCountedHeading(titleRef);
  return (
    <Text ref={titleRef} role="title" heading={1}>
      {title}
    </Text>
  );
}

/** The heading of a step that takes the focus as it opens, so a screen reader announces the step. */
function AnnouncedTitle({ title }: { title: string }): JSX.Element {
  const titleRef = useRef<TextInstance>(null);
  useFocusOnMount(titleRef);
  return (
    <Text ref={titleRef} role="title" heading={1}>
      {title}
    </Text>
  );
}

/**
 * The one frame of sign-in and of every sign-up step (first impressions 7.1). On a wide window it is
 * the right half: a panel in the middle of it, both ways. Anywhere else it is one column. From the
 * top: the way back, what waits to be done after sign-up, the step bar, one heading, one line, one
 * control, what was refused, the action directly under what it acts on, and the quiet ways past it.
 * Without a connection the action says so and takes no press, and no quiet way is offered.
 */
export function AuthScreen({
  first = false,
  step,
  onBack,
  title,
  body,
  offline,
  notice = null,
  action,
  otherWay,
  quiet = [],
  after,
  width = 'panel',
  half,
  above,
  footer,
  controlTakesFocus = false,
  testID,
  children,
}: AuthScreenProps): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const theme = useTheme();
  const layout = useBreakpoint();
  const group = useContext(AuthHalvesContext);
  const wide = layout.breakpoint === 'expanded';
  const compact = layout.breakpoint === 'compact';
  const hasAbove = above !== undefined && above !== null;
  const ownHalf = half !== undefined && half !== null;
  useWholeWindow(ownHalf);
  const onStep = group?.onStep;
  useEffect(() => {
    onStep?.();
  }, [onStep]);

  // The half's own width, less a gutter at each side: a panel never reaches the hero or the edge.
  const panel: ViewStyle = wide
    ? { width: Math.min(PANEL_WIDTH[width], layout.width / 2 - 2 * layout.gutter) }
    : { width: '100%', maxWidth: PANEL_WIDTH[width], alignSelf: 'center', ...FOOT_ROOM };
  // In one column every step after the first starts at one height, with or without a way back.
  const top = wide || first || hasAbove ? null : compact ? TOP_COMPACT : TOP;
  const backRow =
    onBack === null ? (
      !wide && !first && step !== null ? (
        <View style={BACK_ROW} />
      ) : null
    ) : (
      <View style={BACK_ROW}>
        <Button
          variant="quiet"
          icon="back"
          label={t('common:ui.nav.back')}
          onPress={onBack}
          testID="auth.back"
        />
      </View>
    );
  const waiting = group?.waiting ?? null;

  const left = ownHalf ? half : group === null ? <AuthHeroHalf /> : null;
  // The band and the map reach nearer the edges than the words under them.
  const reach: ViewStyle = { marginHorizontal: space.x3 - layout.gutter };
  return (
    <View style={[SIDE_BY_SIDE, { backgroundColor: theme.color.bg }]}>
      {wide && left !== null ? <LeftHalf>{left}</LeftHalf> : null}
      <View style={HALF}>
        <Screen
          appBar={null}
          width={wide ? 'center' : 'full'}
          offline={offline}
          footer={footer}
          testID={testID}
        >
          {!wide && first ? (
            <View style={[BAND, reach]}>
              <AuthHeroBand />
            </View>
          ) : null}
          {!wide && hasAbove ? <View style={[BAND, reach]}>{above}</View> : null}
          <View style={[panel, top]}>
            {backRow}
            {waiting === null ? null : <View style={WAITING}>{waiting}</View>}
            {step === null ? null : (
              <View style={STEP_BAR}>
                <Progress
                  kind="steps"
                  total={SIGN_UP_STEPS}
                  done={step}
                  label={t('onboarding:progress.label', { step, total: SIGN_UP_STEPS })}
                />
              </View>
            )}
            {typeof title !== 'string' ? (
              title
            ) : controlTakesFocus ? (
              <QuietTitle title={title} />
            ) : (
              <AnnouncedTitle title={title} />
            )}
            {body === undefined ? null : (
              <View style={BODY}>
                <Text role="body" tone="secondary">
                  {body}
                </Text>
              </View>
            )}
            <View style={CONTROL}>{children}</View>
            {notice === null ? null : (
              <View style={NOTICE}>
                <Notice
                  kind={notice.kind ?? 'error'}
                  text={notice.text}
                  {...(notice.action === undefined ? {} : { action: notice.action })}
                />
              </View>
            )}
            {action === null ? null : (
              <View style={ACTION}>
                {offline ? (
                  <Button
                    variant="primary"
                    size="lg"
                    fullWidth={true}
                    label={t('common:states.offlineAction')}
                    disabled={true}
                    testID={action.testID}
                  />
                ) : (
                  <Button variant="primary" size="lg" fullWidth={true} {...action} />
                )}
              </View>
            )}
            {otherWay}
            {quiet.length === 0 || offline ? null : (
              <View style={QUIET}>
                {quiet.map((way) => (
                  <Button key={way.testID} variant="quiet" {...way} />
                ))}
              </View>
            )}
            {after}
          </View>
        </Screen>
      </View>
    </View>
  );
}
