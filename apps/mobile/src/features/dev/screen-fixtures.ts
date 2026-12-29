import { createElement } from 'react';
import type { ComponentProps, ComponentType, ReactElement } from 'react';

import { ActivityScreenView } from '@/features/activity';
import { activityFixtures } from '@/features/activity/fixtures';
import { ReauthSheet, SignInScreenView, WelcomeScreenView } from '@/features/auth';
import { reauthFixtures, signInFixtures, welcomeFixtures } from '@/features/auth/fixtures';
import { CampaignsScreenView } from '@/features/campaigns';
import { campaignsFixtures } from '@/features/campaigns/fixtures';
import { DistrictRevealPin, ExploreScreenView } from '@/features/explore';
import { exploreFixtures } from '@/features/explore/fixtures';
import { HomeScreenView, LandingScreenView } from '@/features/feed';
import type { LandingViewModel } from '@/features/feed';
import { homeFixtures, landingFixtures } from '@/features/feed/fixtures';
import {
  CommitteeScreenView,
  FundingSectionScreenView,
  PersonFundingScreenView,
} from '@/features/funding';
import {
  committeeFixtures,
  fundingSectionFixtures,
  personFundingFixtures,
  personSectionFixtures,
} from '@/features/funding/fixtures';
import {
  GroupPreview,
  InboxScreenView,
  MessagesSplitPreview,
  NewChatPreview,
  RequestsScreenView,
  RoomScreenPreview,
  ThreadScreenPreview,
  groupFixtures,
  inboxFixtures,
  newChatFixtures,
  roomFixtures,
  threadFixtures,
} from '@/features/messages/fixtures';
import { CorrectionsScreenView, HowWeCountScreenView } from '@/features/method';
import { correctionsFixtures, howWeCountFixtures } from '@/features/method/fixtures';
import { NudgesSpecimenScreenView, nudgesFixtures } from '@/features/nudges/fixtures';
import { officeFixtures } from '@/features/office/fixtures';
import { OfficeScreenView } from '@/features/office/preview';
import { PostScreenView } from '@/features/post';
import { createFixtures, CreateStillView, postFixtures } from '@/features/post/fixtures';
import {
  OnboardingHandleScreenView,
  OnboardingIssuesScreenView,
  OnboardingLocationScreenView,
  OnboardingPhotoScreenView,
  OnboardingRevealScreenView,
} from '@/features/onboarding';
import {
  handleFixtures,
  issuesFixtures,
  locationFixtures,
  photoFixtures,
  revealFixtures,
} from '@/features/onboarding/fixtures';
import { OwnProfileScreenView, PersonScreenView, UserProfileScreenView } from '@/features/profile';
import {
  ownProfileFixtures,
  personFixtures,
  userProfileFixtures,
} from '@/features/profile/fixtures';
import {
  MeasureScreenView,
  PersonRecordScreenView,
  RecordActionsScreenView,
  RecordVotesScreenView,
  RecordIssueScreenView,
  RecordSectionScreenView,
} from '@/features/record';
import {
  measureFixtures,
  personRecordFixtures,
  recordActionsFixtures,
  recordVotesFixtures,
  recordIssueFixtures,
  recordSectionFixtures,
} from '@/features/record/fixtures';
import { RunPlanScreenView } from '@/features/run';
import { runPlanFixtures } from '@/features/run/fixtures';
import { safetyFixtures } from '@/features/safety/fixtures';
import { SHARE_FIXTURE_NOW, shareSheetFixtures } from '@/features/share/fixtures';
import {
  SettingsAboutScreenView,
  SettingsAccountScreenView,
  SettingsAppearanceScreenView,
  SettingsBlockedScreenView,
  SettingsCalendarScreenView,
  SettingsDeleteAccountScreenView,
  SettingsExportScreenView,
  SettingsIssuesScreenView,
  SettingsLocationScreenView,
  SettingsNotificationsScreenView,
  SettingsPrivacyScreenView,
  SettingsProfileScreenView,
} from '@/features/settings';
import type { SettingsViewModel } from '@/features/settings';
import {
  SettingsHomePreview,
  SettingsPagePreview,
  settingsAboutFixtures,
  settingsAccountFixtures,
  settingsAppearanceFixtures,
  settingsBlockedFixtures,
  settingsCalendarFixtures,
  settingsDeleteAccountFixtures,
  settingsExportFixtures,
  settingsFixtures,
  settingsIssuesFixtures,
  settingsLocationFixtures,
  settingsNotificationsFixtures,
  settingsPrivacyFixtures,
  settingsProfileFixtures,
} from '@/features/settings/fixtures';
import {
  AdultsOnlyScreenView,
  NotFoundScreenView,
  RootLayoutScreenView,
  SuspendedBanner,
  SuspendedScreenView,
  SystemErrorScreenView,
  SystemUpdateScreenView,
  UnavailableInStateScreenView,
} from '@/features/system';
import {
  adultsOnlyFixtures,
  AgreementsScreenView,
  agreementsFixtures,
  notFoundFixtures,
  rootFixtures,
  stateUnavailableFixtures,
  suspendedFixtures,
  systemErrorFixtures,
  systemUpdateFixtures,
} from '@/features/system/fixtures';
import type { RootLayoutScreenViewProps, RootViewModel } from '@/features/system';
import { NowOverrideContext } from '@/lib/now';
import { FontsProvider } from '@/ui/fonts';
import type { FontsProviderProps } from '@/ui/fonts';
import type { NavItemId } from '@/ui/shells/app-shell';

import { withDistrictStyle, withLiveExploreMap, withLiveRevealMap } from './live-map';
import { RootLayoutFixtureView } from './screens/fixture-screen';
import { SafetyPreviewScreenView } from './screens/safety-preview-screen';
import type { SafetyPreviewViewModel } from './screens/safety-preview-screen';
import { SharePreviewScreenView } from './screens/share-preview-screen';
import { exploreMapStore, officeStore, runPlanStore } from './view-models/store.fixtures';

/** What stands around a fixture: the app's shell, nothing, or a shell the view draws itself. */
export type ScreenShell =
  { mode: 'app'; active: NavItemId | null } | { mode: 'bare' } | { mode: 'own' };

export type ScreenRegistryEntry = {
  fixtures: readonly string[];
  render: (fixture: string) => ReactElement | null;
  /** Absent: 'bare'. */
  shell?: ScreenShell;
};

/** How a screen's fixtures are drawn. */
export type ScreenOptions = {
  /**
   * The time useNow answers inside every fixture of the screen, so day counts never move; or inside
   * each fixture named, where only some are written at a fixed time.
   */
  now?: Date | Readonly<Record<string, Date>>;
};

/** A screen whose <Name>ScreenView takes a view-model; `fixtures` is its <name>.fixtures.ts module. */
export function defineScreen<VM>(
  view: ComponentType<{ vm: VM }>,
  fixtures: Readonly<Record<string, VM>>,
  shell?: ScreenShell,
  options?: ScreenOptions,
): ScreenRegistryEntry {
  // The names a fixtures module lists: what it exports, and nothing it only carries.
  const names = Object.keys(fixtures);
  const times = options?.now;
  return {
    fixtures: names,
    render: (fixture) => {
      if (!names.includes(fixture)) {
        return null;
      }
      const now = (times instanceof Date ? times : times?.[fixture]) ?? null;
      const drawn = createElement(view, { vm: fixtures[fixture] as VM });
      return now === null
        ? drawn
        : createElement(NowOverrideContext.Provider, { value: now }, drawn);
    },
    ...(shell === undefined ? {} : { shell }),
  };
}

/** A screen with no view-model (SCR-not-found); it has one look per listed fixture name. */
export function defineStaticScreen(
  view: ComponentType,
  fixtureNames: readonly string[],
  shell?: ScreenShell,
): ScreenRegistryEntry {
  const names = [...fixtureNames];
  return {
    fixtures: names,
    render: (fixture) => (names.includes(fixture) ? createElement(view) : null),
    ...(shell === undefined ? {} : { shell }),
  };
}

// The renderer and this registry import each other, so the renderer's view is read when it is
// drawn, not when this module loads. A suspended account's fixtures draw SCR-system-suspended in the
// navigator's place, or the shell's banner over Home, as the root layout does.
function RootLayoutView(props: { vm: RootViewModel }): ReactElement {
  const { vm } = props;
  if (vm.system !== 'suspended' && vm.shell.suspended === null) {
    return createElement(RootLayoutFixtureView, props);
  }
  const shell: RootLayoutScreenViewProps = {
    vm,
    systemScreen:
      vm.system === 'suspended' && vm.suspendedScreen !== null
        ? createElement(SuspendedScreenView, { vm: vm.suspendedScreen })
        : null,
    overlay: null,
    banner:
      vm.shell.suspended === null
        ? null
        : createElement(SuspendedBanner, { onAppeal: vm.suspendedScreen?.onAppeal ?? null }),
    children: createElement(HomeScreenView, { vm: homeFixtures.homeFeed }),
  };
  return createElement(RootLayoutScreenView, shell);
}

/** The three safety overlays closed: each overlay fixture below opens one of them. */
const SAFETY_CLOSED = {
  report: safetyFixtures.reportClosed,
  block: safetyFixtures.blockClosed,
  shareMenu: safetyFixtures.shareClosed,
} satisfies SafetyPreviewViewModel;

/** Every state of the report and block flows and the share menu, each drawn by the safety preview. */
const SAFETY_FLOW_FIXTURES = {
  reportClosed: SAFETY_CLOSED,
  reportChoosingPost: { ...SAFETY_CLOSED, report: safetyFixtures.reportChoosingPost },
  reportChoosingComment: { ...SAFETY_CLOSED, report: safetyFixtures.reportChoosingComment },
  reportChoosingUser: { ...SAFETY_CLOSED, report: safetyFixtures.reportChoosingUser },
  reportChoosingPerson: { ...SAFETY_CLOSED, report: safetyFixtures.reportChoosingPerson },
  reportChoosingDeclaration: {
    ...SAFETY_CLOSED,
    report: safetyFixtures.reportChoosingDeclaration,
  },
  reportSending: { ...SAFETY_CLOSED, report: safetyFixtures.reportSending },
  reportSent: { ...SAFETY_CLOSED, report: safetyFixtures.reportSent },
  reportError: { ...SAFETY_CLOSED, report: safetyFixtures.reportError },
  reportRateLimited: { ...SAFETY_CLOSED, report: safetyFixtures.reportRateLimited },
  blockClosed: SAFETY_CLOSED,
  blockOpen: { ...SAFETY_CLOSED, block: safetyFixtures.blockOpen },
  blockSending: { ...SAFETY_CLOSED, block: safetyFixtures.blockSending },
  blockError: { ...SAFETY_CLOSED, block: safetyFixtures.blockError },
  blockDone: { ...SAFETY_CLOSED, block: safetyFixtures.blockDone },
  shareClosed: SAFETY_CLOSED,
  shareOpenPhone: { ...SAFETY_CLOSED, shareMenu: safetyFixtures.shareOpenPhone },
  shareOpenWeb: { ...SAFETY_CLOSED, shareMenu: safetyFixtures.shareOpenWeb },
  shareOpenCopyOnly: { ...SAFETY_CLOSED, shareMenu: safetyFixtures.shareOpenCopyOnly },
  shareCopied: { ...SAFETY_CLOSED, shareMenu: safetyFixtures.shareCopied },
  shareFailed: { ...SAFETY_CLOSED, shareMenu: safetyFixtures.shareFailed },
} satisfies Record<keyof typeof safetyFixtures, SafetyPreviewViewModel>;

/** The time the office fixtures are written at: twelve days before their filing deadline. */
const OFFICE_FIXTURE_TIME = new Date('2026-11-15T17:00:00.000Z');

/** The shell of every settings screen: the app's, with Profile as the active item. */
const SETTINGS_SHELL: ScreenShell = { mode: 'app', active: 'profile' };

// A reveal whose map carries the live sentinel style draws the running stack's map.
const revealEntryView = withLiveRevealMap(
  OnboardingRevealScreenView,
  (vm) => vm,
  (_vm, reveal) => reveal,
);
/** How many districts the mid-sequence fixture of the reveal holds drawn. */
const REVEAL_SEQUENCE_SHOWN = 6;
// The pin as createElement takes it: its children are given as the element's own, which
// createElement's types do not count as the `children` the pin's props require.
const RevealPin = DistrictRevealPin as ComponentType<{ shown: number }>;

/** The shell of the inbox, Requests and a thread: the app's, with Chats as the active item. */
const MESSAGES_SHELL: ScreenShell = { mode: 'app', active: 'chats' };
/** The time the conversation fixtures are written at: under an hour after their newest message. */
const MESSAGES_FIXTURE_TIME = new Date('2026-11-16T17:00:00.000Z');

type InboxFixture = (typeof inboxFixtures)['inboxReady'];
type ThreadFixture = (typeof threadFixtures)['threadActive'];

/**
 * The list of conversations a thread's fixture is drawn beside on a wide screen: the ready inbox,
 * with the row of the thread's other member marked as the open one, or no row where the list
 * holds none of theirs.
 */
function inboxBeside(thread: ThreadFixture): InboxFixture {
  const list = inboxFixtures.inboxReady;
  if (list.status !== 'ready' || thread.status !== 'ready') {
    return list;
  }
  const { conversation, other } = thread.data;
  const row = list.data.chats.list.items.find(({ thread: { title } }) => title === other.user.name);
  return {
    ...list,
    data: { ...list.data, selectedId: row?.thread.id ?? conversation?.id ?? null },
  };
}

type RoomViewModel = ComponentProps<typeof RoomScreenPreview>['vm'];

/** The list beside a room, with the room's row marked. */
function roomsInbox(): InboxFixture {
  const list = inboxFixtures.inboxReady;
  if (list.status !== 'ready') return list;
  const row = list.data.chats.list.items.find(({ thread: { kind } }) => kind === 'discussion');
  return { ...list, data: { ...list.data, selectedId: row?.thread.id ?? null } };
}

/**
 * A screen whose view is drawn with a second view-model beside its fixture's own. Both are props of
 * the element drawn, so what reads a fixture's data from that element reads the pair.
 */
function definePairedScreen<VM, P extends { vm: VM }>(
  view: ComponentType<P>,
  fixtures: Readonly<Record<string, VM>>,
  propsOf: (vm: VM) => P,
  shell: ScreenShell,
  now: Date,
): ScreenRegistryEntry {
  const names = Object.keys(fixtures);
  return {
    fixtures: names,
    render: (fixture) =>
      names.includes(fixture)
        ? createElement(
            NowOverrideContext.Provider,
            { value: now },
            createElement(view, propsOf(fixtures[fixture] as VM)),
          )
        : null,
    shell,
  };
}

/**
 * A settings page: on a wide screen it is the right pane beside the settings list, whose row for
 * `path` is the marked one.
 */
function defineSettingsPage<VM>(
  view: ComponentType<{ vm: VM }>,
  fixtures: Readonly<Record<string, VM>>,
  path: string,
): ScreenRegistryEntry {
  const alone = defineScreen(view, fixtures, SETTINGS_SHELL);
  return {
    ...alone,
    render: (fixture) => {
      const page = alone.render(fixture);
      return page === null
        ? null
        : createElement(
            SettingsPagePreview,
            { list: settingsFixtures.settingsDefault, path },
            page,
          );
    },
  };
}

/** SCR-settings: the list alone, or on a wide screen the list beside the first page. */
function defineSettingsHome(): ScreenRegistryEntry {
  const fixtures: Readonly<Record<string, SettingsViewModel>> = settingsFixtures;
  return {
    fixtures: Object.keys(fixtures),
    render: (fixture) => {
      const vm = fixtures[fixture];
      return vm === undefined
        ? null
        : createElement(SettingsHomePreview, {
            vm,
            page: createElement(SettingsProfileScreenView, {
              vm: settingsProfileFixtures.profileEdit,
            }),
          });
    },
    shell: SETTINGS_SHELL,
  };
}

/** The fixtures of one module whose names start with `prefix`, less the ones `leave` names. */
function fixturesNamed<VM>(
  all: Readonly<Record<string, VM>>,
  prefix: string,
  leave: readonly string[] = [],
): Readonly<Record<string, VM>> {
  return Object.fromEntries(
    Object.entries(all).filter(([name]) => name.startsWith(prefix) && !leave.includes(name)),
  );
}

/**
 * SCR-landing from a fixture. Whether the fonts are ready is no part of its view-model, so the
 * fixture that shows the canvases waiting for them is drawn with the fonts not ready.
 */
function LandingFixtureView({ vm }: { vm: LandingViewModel }): ReactElement {
  const view = createElement(LandingScreenView, { vm });
  if (vm !== landingFixtures.landingFontsPending) {
    return view;
  }
  const pending: FontsProviderProps = { ready: false, children: view };
  return createElement(FontsProvider, pending);
}

/** Screen id to its view and named fixtures. Each screen adds its row with its view. */
export const SCREEN_FIXTURES: Readonly<Record<string, ScreenRegistryEntry>> = {
  home: defineScreen(
    HomeScreenView,
    homeFixtures,
    { mode: 'app', active: null },
    { now: OFFICE_FIXTURE_TIME },
  ),
  'root-layout': defineScreen(RootLayoutView, rootFixtures, { mode: 'own' }),
  // Tab roots: their fixtures' days and deadlines are counted from the day they load.
  activity: defineScreen(ActivityScreenView, activityFixtures, { mode: 'app', active: 'activity' }),
  campaigns: defineScreen(CampaignsScreenView, campaignsFixtures, {
    mode: 'app',
    active: 'campaigns',
  }),
  profile: defineScreen(OwnProfileScreenView, ownProfileFixtures, {
    mode: 'app',
    active: 'profile',
  }),
  // A fixture with a sentinel tile version draws the running stack's map.
  explore: defineScreen(
    withLiveExploreMap(ExploreScreenView),
    { ...exploreFixtures, exploreMapStore },
    { mode: 'app', active: 'explore' },
    { now: OFFICE_FIXTURE_TIME },
  ),
  'not-found': defineStaticScreen(NotFoundScreenView, Object.keys(notFoundFixtures)),
  'system-update': defineScreen(SystemUpdateScreenView, systemUpdateFixtures),
  'system-error': defineScreen(SystemErrorScreenView, systemErrorFixtures),
  'system-adults-only': defineScreen(AdultsOnlyScreenView, adultsOnlyFixtures, { mode: 'bare' }),
  // The agreements sheet is drawn over the route's ground; the root layout fixture shows it over Home.
  'system-agreements': defineScreen(AgreementsScreenView, agreementsFixtures, { mode: 'bare' }),
  'system-unavailable-in-state': defineScreen(
    UnavailableInStateScreenView,
    stateUnavailableFixtures,
    { mode: 'bare' },
  ),
  // A pushed page: a direct load of it keeps no navigation item lit (PC6B-11).
  'office-slug': defineScreen(
    withDistrictStyle(
      OfficeScreenView,
      (vm) => (vm.status === 'ready' && 'where' in vm.data ? vm.data.where.style : null),
      (vm, style) =>
        vm.status === 'ready' && 'where' in vm.data
          ? { ...vm, data: { ...vm.data, where: { ...vm.data.where, style } } }
          : vm,
    ),
    { ...officeFixtures, officeStore },
    { mode: 'app', active: null },
    { now: OFFICE_FIXTURE_TIME },
  ),
  // A sheet over the office page on a phone and a pushed page wider: no navigation item lit. Its
  // fixtures' dates are counted from the day they load, so the time is not fixed, except in the
  // store art's, which stands on the office page's day.
  'office-slug-run': defineScreen(
    RunPlanScreenView,
    { ...runPlanFixtures, runPlanStore },
    { mode: 'app', active: null },
    { now: { runPlanStore: OFFICE_FIXTURE_TIME } },
  ),
  // A pushed page too: the officeholder page keeps no navigation item lit on a direct load. Its
  // own states, then its Record and Funding blocks', which the funding feature holds.
  'c-slug': defineScreen(
    withDistrictStyle(
      PersonScreenView,
      (vm) =>
        vm.status === 'ready' && vm.data.where?.status === 'ready' ? vm.data.where.map.style : null,
      (vm, style) =>
        vm.status === 'ready' && vm.data.where?.status === 'ready'
          ? {
              ...vm,
              data: {
                ...vm.data,
                where: { ...vm.data.where, map: { ...vm.data.where.map, style } },
              },
            }
          : vm,
    ),
    { ...personFixtures, ...personSectionFixtures },
    { mode: 'app', active: null },
  ),
  welcome: defineScreen(WelcomeScreenView, welcomeFixtures, { mode: 'bare' }),
  'sign-in': defineScreen(SignInScreenView, signInFixtures, { mode: 'bare' }),
  // The re-authentication sheet is a view of its own, drawn over the route's ground.
  'sign-in-reauth': defineScreen(ReauthSheet, reauthFixtures, { mode: 'bare' }),
  'onboarding-photo': defineScreen(OnboardingPhotoScreenView, photoFixtures, { mode: 'bare' }),
  'onboarding-handle': defineScreen(OnboardingHandleScreenView, handleFixtures, { mode: 'bare' }),
  'onboarding-issues': defineScreen(OnboardingIssuesScreenView, issuesFixtures, { mode: 'bare' }),
  // A reveal whose map carries the live sentinel style draws the running stack's map.
  'onboarding-location': defineScreen(
    withLiveRevealMap(
      OnboardingLocationScreenView,
      (vm) => (vm.result?.kind === 'reveal' ? vm.result.reveal : null),
      (vm, reveal) => ({ ...vm, result: { kind: 'reveal', reveal } }),
    ),
    locationFixtures,
    { mode: 'bare' },
  ),
  // Drawn by the location step in place of its content; it has no route of its own. The
  // mid-sequence fixture is held at its sixth district.
  'onboarding-reveal': defineScreen(
    (props) =>
      props.vm === revealFixtures.revealSequence
        ? createElement(
            RevealPin,
            { shown: REVEAL_SEQUENCE_SHOWN },
            createElement(revealEntryView, props),
          )
        : createElement(revealEntryView, props),
    revealFixtures,
    { mode: 'bare' },
  ),
  settings: defineSettingsHome(),
  'settings-profile': defineSettingsPage(
    SettingsProfileScreenView,
    settingsProfileFixtures,
    '/settings/profile',
  ),
  'settings-issues': defineSettingsPage(
    SettingsIssuesScreenView,
    settingsIssuesFixtures,
    '/settings/issues',
  ),
  'settings-account': defineSettingsPage(
    SettingsAccountScreenView,
    settingsAccountFixtures,
    '/settings/account',
  ),
  'settings-appearance': defineSettingsPage(
    SettingsAppearanceScreenView,
    settingsAppearanceFixtures,
    '/settings/appearance',
  ),
  'settings-privacy': defineSettingsPage(
    SettingsPrivacyScreenView,
    settingsPrivacyFixtures,
    '/settings/privacy',
  ),
  'settings-export': defineSettingsPage(
    SettingsExportScreenView,
    settingsExportFixtures,
    '/settings/export',
  ),
  'settings-delete-account': defineSettingsPage(
    SettingsDeleteAccountScreenView,
    settingsDeleteAccountFixtures,
    '/settings/delete-account',
  ),
  'settings-about': defineSettingsPage(
    SettingsAboutScreenView,
    settingsAboutFixtures,
    '/settings/about',
  ),
  'settings-location': defineSettingsPage(
    SettingsLocationScreenView,
    settingsLocationFixtures,
    '/settings/location',
  ),
  'settings-notifications': defineSettingsPage(
    SettingsNotificationsScreenView,
    settingsNotificationsFixtures,
    '/settings/notifications',
  ),
  'settings-calendar': defineSettingsPage(
    SettingsCalendarScreenView,
    settingsCalendarFixtures,
    '/settings/calendar',
  ),
  // Pages opened from a section, a footer or the about screen: no navigation item lit on a direct load.
  'how-we-count': defineScreen(HowWeCountScreenView, howWeCountFixtures, {
    mode: 'app',
    active: null,
  }),
  corrections: defineScreen(CorrectionsScreenView, correctionsFixtures, {
    mode: 'app',
    active: null,
  }),
  create: defineScreen(CreateStillView, createFixtures, { mode: 'app', active: null }),
  // A post and a user's profile are pushed pages: no navigation item lit on a direct load.
  'p-id': defineScreen(PostScreenView, postFixtures, { mode: 'app', active: null }),
  'u-handle': defineScreen(UserProfileScreenView, userProfileFixtures, {
    mode: 'app',
    active: null,
  }),
  'settings-blocked': defineSettingsPage(
    SettingsBlockedScreenView,
    settingsBlockedFixtures,
    '/settings/blocked',
  ),
  'system-suspended': defineScreen(SuspendedScreenView, suspendedFixtures, { mode: 'bare' }),
  // The inbox and Requests share one fixtures module: each screen draws the states named for it.
  // The wide state with a thread open is drawn with the thread's screen.
  messages: defineScreen(
    InboxScreenView,
    fixturesNamed(inboxFixtures, 'inbox', ['inboxExpanded']),
    MESSAGES_SHELL,
    { now: MESSAGES_FIXTURE_TIME },
  ),
  'messages-requests': defineScreen(
    RequestsScreenView,
    fixturesNamed(inboxFixtures, 'requests'),
    MESSAGES_SHELL,
    { now: MESSAGES_FIXTURE_TIME },
  ),
  // Every state of a thread; on a wide screen it is the right pane beside the list.
  'messages-id': definePairedScreen(
    ThreadScreenPreview,
    threadFixtures,
    (vm) => ({ vm, list: inboxBeside(vm) }),
    MESSAGES_SHELL,
    MESSAGES_FIXTURE_TIME,
  ),
  // Every state of a group and a discussion, beside the list where there is room.
  'messages-room': definePairedScreen<RoomViewModel, ComponentProps<typeof RoomScreenPreview>>(
    RoomScreenPreview,
    roomFixtures,
    (vm) => ({ vm, list: roomsInbox() }),
    MESSAGES_SHELL,
    MESSAGES_FIXTURE_TIME,
  ),
  // Every step of New chat, over the list.
  'messages-new': definePairedScreen(
    NewChatPreview,
    newChatFixtures,
    (vm) => ({ vm, list: inboxFixtures.inboxReady }),
    MESSAGES_SHELL,
    MESSAGES_FIXTURE_TIME,
  ),
  // Every step of the sheet of a group, over its chat.
  'messages-group': definePairedScreen(
    GroupPreview,
    groupFixtures,
    (vm) => ({ vm, room: roomFixtures.roomGroup, list: roomsInbox() }),
    MESSAGES_SHELL,
    MESSAGES_FIXTURE_TIME,
  ),
  // The inbox's wide state: the two panes with the reference thread open.
  'messages-split': definePairedScreen(
    MessagesSplitPreview,
    { inboxExpanded: inboxFixtures.inboxExpanded },
    (vm) => ({ vm, thread: threadFixtures.threadActive }),
    MESSAGES_SHELL,
    MESSAGES_FIXTURE_TIME,
  ),
  // The safety feature's overlays over a plain page: one state of a flow in each fixture.
  'dev-safety': defineScreen(SafetyPreviewScreenView, SAFETY_FLOW_FIXTURES, { mode: 'bare' }),
  // Every state of the share window over a plain page.
  'dev-share': defineScreen(
    SharePreviewScreenView,
    shareSheetFixtures,
    { mode: 'bare' },
    { now: SHARE_FIXTURE_NOW },
  ),
  // The person's Funding and a committee's page: pushed pages, no navigation item lit.
  'c-slug-funding': defineScreen(PersonFundingScreenView, personFundingFixtures, {
    mode: 'app',
    active: null,
  }),
  'committees-id': defineScreen(CommitteeScreenView, committeeFixtures, {
    mode: 'app',
    active: null,
  }),
  // The Funding section alone in a page-wide frame, so each of its states has a capture.
  'funding-section': defineScreen(FundingSectionScreenView, fundingSectionFixtures, {
    mode: 'app',
    active: null,
  }),
  // The person's Record: a pushed page, no navigation item lit.
  'c-slug-record': defineScreen(PersonRecordScreenView, personRecordFixtures, {
    mode: 'app',
    active: null,
  }),
  // The Record section alone in a page-wide frame, so each of its states has a capture.
  'record-section': defineScreen(RecordSectionScreenView, recordSectionFixtures, {
    mode: 'app',
    active: null,
  }),
  // One topic's votes and a measure's page: pushed pages, no navigation item lit.
  'c-slug-record-issue': defineScreen(RecordIssueScreenView, recordIssueFixtures, {
    mode: 'app',
    active: null,
  }),
  'measures-slug': defineScreen(MeasureScreenView, measureFixtures, {
    mode: 'app',
    active: null,
  }),
  // A person's executive actions: a pushed page, no navigation item lit.
  'c-slug-record-actions': defineScreen(RecordActionsScreenView, recordActionsFixtures, {
    mode: 'app',
    active: null,
  }),
  // All of a person's votes: a pushed page, no navigation item lit.
  'c-slug-record-votes': defineScreen(RecordVotesScreenView, recordVotesFixtures, {
    mode: 'app',
    active: null,
  }),
  // What a visitor with no session sees at `/` on the web; its closing dates are counted from one day.
  landing: defineScreen(
    LandingFixtureView,
    landingFixtures,
    { mode: 'app', active: null },
    { now: OFFICE_FIXTURE_TIME },
  ),
  // The get-the-app pieces, each alone: the inline nudges, the announcement bar, the right-rail card
  // and the public footer.
  nudges: defineScreen(NudgesSpecimenScreenView, nudgesFixtures, { mode: 'app', active: null }),
};
