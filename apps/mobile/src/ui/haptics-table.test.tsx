import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import type { HapticsFakeCall } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import { HeroSourceScope, HeroTransitionProvider } from '@/ui/transition';

import { ActionRow } from './components/action-row';
import type { ActionRowProps } from './components/action-row';
import { STATES as ACTION_ROW } from './components/action-row.fixtures';
import { CardShell } from './components/card-shell';
import { STATES as CARD_SHELL } from './components/card-shell.fixtures';
import { Checkbox } from './components/checkbox';
import { STATES as CHECKBOX } from './components/checkbox.fixtures';
import { ChecklistStep } from './components/checklist-step';
import { STATES as CHECKLIST_STEP } from './components/checklist-step.fixtures';
import { Chip } from './components/chip';
import { ChipRow } from './components/chip-row';
import { STATES as CHIP_ROW } from './components/chip-row.fixtures';
import { STATES as CHIP } from './components/chip.fixtures';
import { Composer } from './components/composer';
import { STATES as COMPOSER } from './components/composer.fixtures';
import { IssueChip } from './components/issue-chip';
import { STATES as ISSUE_CHIP } from './components/issue-chip.fixtures';
import { RadioGroup } from './components/radio-group';
import { STATES as RADIO_GROUP } from './components/radio-group.fixtures';
import { SegmentedControl } from './components/segmented-control';
import { STATES as SEGMENTED_CONTROL } from './components/segmented-control.fixtures';
import { Switch } from './components/switch';
import { STATES as SWITCH } from './components/switch.fixtures';
import { Tabs } from './components/tabs';
import { STATES as TABS } from './components/tabs.fixtures';
import { showToast, ToastHost } from './components/toast';
import { STATES as TOAST } from './components/toast.fixtures';
import { TabBar } from './shells/tab-bar';
import { STATES as TAB_BAR } from './shells/tab-bar.fixtures';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a canvas nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing drawn here loads an asset');
  },
}));

// The image library draws nothing in jsdom: a picture is a box that says its key.
vi.mock('expo-image', () => {
  const Image = (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] });
  Image.prefetch = (): Promise<boolean> => Promise.resolve(true);
  return { Image };
});

type OfficeRowProps = Extract<ActionRowProps, { kind: 'office' }>;
type PostRowProps = Extract<ActionRowProps, { kind: 'post' }>;

const SELECTION: HapticsFakeCall = { method: 'selection' };
const LIGHT: HapticsFakeCall = { method: 'impact', weight: 'light' };
const MEDIUM: HapticsFakeCall = { method: 'impact', weight: 'medium' };
const SUCCESS: HapticsFakeCall = { method: 'notify', kind: 'success' };
const WARNING: HapticsFakeCall = { method: 'notify', kind: 'warning' };

/** A phone: the window every case is drawn in. */
const PHONE = [390, 844] as const;

/** Renders one component in a phone's window, in place of whatever a case drew before. */
function draw(ui: ReactElement): void {
  cleanup();
  setViewport(...PHONE);
  renderWithProviders(ui);
}

/** One press on the part drawn under `testID`. */
function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

/**
 * An office's row held as a screen holds it: a press on Run is taken, and Follow and Bookmark
 * turn over. `heard` is told each press that reached the screen.
 */
function HeldOffice({
  fixture,
  heard,
}: {
  fixture: OfficeRowProps;
  heard: (part: 'run' | 'follow' | 'bookmark') => void;
}): JSX.Element {
  const [run, setRun] = useState(fixture.run);
  const [following, setFollowing] = useState(fixture.following);
  const [bookmarked, setBookmarked] = useState(fixture.bookmarked);
  return (
    <ActionRow
      {...fixture}
      run={run}
      following={following}
      bookmarked={bookmarked}
      onRun={() => {
        heard('run');
        setRun({ state: 'running' });
      }}
      onToggleFollow={() => {
        heard('follow');
        setFollowing(!following);
      }}
      onToggleBookmark={() => {
        heard('bookmark');
        setBookmarked(!bookmarked);
      }}
    />
  );
}

/** A post's row held as a screen holds it: Like and Repost turn over. */
function HeldPost({
  fixture,
  heard,
}: {
  fixture: PostRowProps;
  heard: (part: 'like' | 'repost') => void;
}): JSX.Element {
  const [liked, setLiked] = useState(fixture.liked);
  const [reposted, setReposted] = useState(fixture.reposted);
  return (
    <ActionRow
      {...fixture}
      liked={liked}
      reposted={reposted}
      onToggleLike={() => {
        heard('like');
        setLiked(!liked);
      }}
      onToggleRepost={() => {
        heard('repost');
        setReposted(!reposted);
      }}
    />
  );
}

afterEach(() => {
  // The host goes before the clock does, so a toast's own timers are stopped by the host.
  cleanup();
  vi.useRealTimers();
});

// DS-haptics: one case for each moment a component plays, or must not play, in a page.
describe('the haptics table', () => {
  describe('selection', () => {
    it('a tab change plays selection', () => {
      const onNavigate = vi.fn();
      draw(<TabBar {...TAB_BAR.exploreActive} onNavigate={onNavigate} />);
      press('shell.tab-campaigns');
      expect(onNavigate).toHaveBeenCalledWith('campaigns');
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a chip plays selection', () => {
      const onPress = vi.fn();
      draw(<Chip {...CHIP.md} onPress={onPress} />);
      press(CHIP.md.testID);
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a segmented control plays selection', () => {
      const onChange = vi.fn();
      draw(<SegmentedControl {...SEGMENTED_CONTROL.levels} onChange={onChange} />);
      press(`${SEGMENTED_CONTROL.levels.testID}-state`);
      expect(onChange).toHaveBeenCalledWith('state');
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a switch plays selection', () => {
      const onChange = vi.fn();
      draw(<Switch {...SWITCH.off} onChange={onChange} />);
      press(SWITCH.off.testID);
      expect(onChange).toHaveBeenCalledWith(true);
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a checkbox plays selection', () => {
      const onChange = vi.fn();
      draw(<Checkbox {...CHECKBOX.unchecked} onChange={onChange} />);
      press(CHECKBOX.unchecked.testID);
      expect(onChange).toHaveBeenCalledWith(true);
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a radio plays selection', () => {
      const onChange = vi.fn();
      draw(<RadioGroup {...RADIO_GROUP.noneSelected} onChange={onChange} />);
      press(`${RADIO_GROUP.noneSelected.testID}-dark`);
      expect(onChange).toHaveBeenCalledWith('dark');
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a tabs change plays selection', () => {
      const onChange = vi.fn();
      draw(<Tabs {...TABS.ownProfile} onChange={onChange} />);
      press(`${TABS.ownProfile.testID}-bookmarks`);
      expect(onChange).toHaveBeenCalledWith('bookmarks');
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('an issue chip plays selection', () => {
      const onPress = vi.fn();
      draw(<IssueChip {...ISSUE_CHIP.idle} onPress={onPress} />);
      press(ISSUE_CHIP.idle.testID);
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a star plays selection', () => {
      const onToggle = vi.fn();
      const onPress = vi.fn();
      const fixture = ISSUE_CHIP.selectedUnstarred;
      draw(<IssueChip {...fixture} onPress={onPress} star={{ ...fixture.star, onToggle }} />);
      press(`${fixture.testID}-star`);
      // The star's press is the star's alone: the chip under it heard nothing.
      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(onPress).not.toHaveBeenCalled();
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a chip row plays selection', () => {
      const onSelect = vi.fn();
      draw(<ChipRow {...CHIP_ROW.myIssues} onSelect={onSelect} />);
      press(`${CHIP_ROW.myIssues.testID}-rent-housing`);
      expect(onSelect).toHaveBeenCalledWith('rent-housing');
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });

    it('a checklist step plays selection', () => {
      const onToggle = vi.fn();
      draw(<ChecklistStep {...CHECKLIST_STEP.pending} onToggle={onToggle} />);
      press(`${CHECKLIST_STEP.pending.testID}-toggle`);
      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(hapticsFake.calls).toEqual([SELECTION]);
    });
  });

  describe("an office's actions", () => {
    const fixture = ACTION_ROW.rowRunIdle;

    it('Run plays success', () => {
      const heard = vi.fn();
      draw(<HeldOffice fixture={fixture} heard={heard} />);
      expect(hapticsFake.calls).toEqual([]);
      press(`${fixture.testID}-run`);
      // The commitment is felt once, as "Running" is drawn.
      expect(heard.mock.calls).toEqual([['run']]);
      expect(screen.getByTestId(`${fixture.testID}-run`).getAttribute('aria-pressed')).toBe('true');
      expect(hapticsFake.calls).toEqual([SUCCESS]);
    });

    it('Follow plays medium', () => {
      const heard = vi.fn();
      draw(<HeldOffice fixture={fixture} heard={heard} />);
      press(`${fixture.testID}-follow`);
      expect(heard.mock.calls).toEqual([['follow']]);
      expect(hapticsFake.calls).toEqual([MEDIUM]);
    });

    it('Bookmark plays light', () => {
      const heard = vi.fn();
      draw(<HeldOffice fixture={fixture} heard={heard} />);
      press(`${fixture.testID}-bookmark`);
      expect(heard.mock.calls).toEqual([['bookmark']]);
      expect(hapticsFake.calls).toEqual([LIGHT]);
    });

    it('undoing Follow plays nothing', () => {
      const heard = vi.fn();
      const followed = ACTION_ROW.runningFollowingBookmarked;
      draw(<HeldOffice fixture={followed} heard={heard} />);
      const follow = (): HTMLElement => screen.getByTestId(`${followed.testID}-follow`);
      expect(follow().getAttribute('aria-pressed')).toBe('true');
      press(`${followed.testID}-follow`);
      // The press was heard and the follow is gone; nothing was felt.
      expect(heard.mock.calls).toEqual([['follow']]);
      expect(follow().getAttribute('aria-pressed')).toBe('false');
      expect(hapticsFake.calls).toEqual([]);
    });
  });

  describe("a post's actions", () => {
    it('Like plays light', () => {
      const heard = vi.fn();
      const fixture = ACTION_ROW.postIdle;
      draw(<HeldPost fixture={fixture} heard={heard} />);
      press(`${fixture.testID}-like`);
      expect(heard.mock.calls).toEqual([['like']]);
      expect(hapticsFake.calls).toEqual([LIGHT]);
    });

    it('unlike plays nothing', () => {
      const heard = vi.fn();
      const fixture = ACTION_ROW.postLiked;
      draw(<HeldPost fixture={fixture} heard={heard} />);
      const like = (): HTMLElement => screen.getByTestId(`${fixture.testID}-like`);
      expect(like().getAttribute('aria-pressed')).toBe('true');
      press(`${fixture.testID}-like`);
      // The press was heard and the like is gone; nothing was felt.
      expect(heard.mock.calls).toEqual([['like']]);
      expect(like().getAttribute('aria-pressed')).toBe('false');
      expect(hapticsFake.calls).toEqual([]);
    });

    it('Repost plays medium', () => {
      const heard = vi.fn();
      // A post the viewer may repost and has not.
      const fixture = { ...ACTION_ROW.postReposted, reposted: false, repostCount: 0 };
      draw(<HeldPost fixture={fixture} heard={heard} />);
      expect(hapticsFake.calls).toEqual([]);
      press(`${fixture.testID}-repost`);
      expect(heard.mock.calls).toEqual([['repost']]);
      expect(hapticsFake.calls).toEqual([MEDIUM]);
    });
  });

  describe('sending', () => {
    it('sending a message plays light', () => {
      const onSend = vi.fn();
      // A thread's bar, with a message ready to go.
      const fixture = COMPOSER.nearMax;
      draw(<Composer {...fixture} onSend={onSend} />);
      press(`${fixture.testID}-send`);
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(hapticsFake.calls).toEqual([LIGHT]);
    });

    it('sending a comment plays light', () => {
      const onSend = vi.fn();
      const fixture = COMPOSER.typed;
      draw(<Composer {...fixture} onSend={onSend} />);
      press(`${fixture.testID}-send`);
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(hapticsFake.calls).toEqual([LIGHT]);
    });
  });

  describe('toasts', () => {
    function mount(): void {
      vi.useFakeTimers();
      draw(
        <ToastHost>
          <View testID="probe.page" />
        </ToastHost>,
      );
    }

    it('an error toast plays warning', () => {
      mount();
      act(() => {
        showToast(TOAST.error);
      });
      expect(screen.getByRole('alert').textContent).toContain(TOAST.error.text);
      expect(hapticsFake.calls).toEqual([WARNING]);
    });

    it('a success toast plays nothing', () => {
      mount();
      act(() => {
        showToast(TOAST.success);
      });
      // The toast is showing, and nothing was felt.
      expect(screen.getByText(TOAST.success.text)).toBeDefined();
      expect(hapticsFake.calls).toEqual([]);
    });
  });

  describe('navigation', () => {
    it('opening a card plays nothing', () => {
      vi.useFakeTimers();
      const push = vi.fn<(href: string) => void>();
      const fixture = CARD_SHELL.canvas;
      draw(
        <HeroTransitionProvider
          push={push}
          release={() => undefined}
          pathname="/"
          viewTransitionsSupported={false}
          runViewTransition={() => Promise.resolve('skipped')}
        >
          <HeroSourceScope testID="feed.item-hero">
            <CardShell {...fixture} />
          </HeroSourceScope>
        </HeroTransitionProvider>,
      );
      // Where the page drew the card's canvas, for the measurement the transition asks for.
      screen.getByTestId('feed.item-hero').getBoundingClientRect = () =>
        new DOMRect(16, 120, 358, 447.5);
      press(`${fixture.testID}-box`);
      // The measurement comes back on the next turn, and the page is opened then.
      act(() => {
        vi.advanceTimersByTime(1);
      });
      // The card opened its page, and the transition is on its way; nothing was felt.
      expect(push.mock.calls).toEqual([[fixture.href]]);
      expect(screen.getByTestId('transition.overlay')).toBeDefined();
      expect(hapticsFake.calls).toEqual([]);
    });
  });
});
