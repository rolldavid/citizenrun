import { LIMITS, REPORT_REASONS, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userProfileFixtures } from '@/features/profile/fixtures';
import type { BlockFlow, ReportFlow } from '@/lib/view-models/common.types';
import { sessionFake } from '@/test/platform/session';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import * as fixtures from '../view-models/safety.fixtures';

import { SafetyOverlays } from './safety-overlays';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const SHEET = 'safety.report-sheet';
const DIALOG = 'safety.block-dialog';
const DONE = 'Blocked. Neither of you will see the other.';
const TYPED = 'The same link, a dozen times.';

/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;
const english = createI18n().getFixedT('en') as unknown as TFunction;

type Flows = { report?: ReportFlow; block?: BlockFlow };

/** The overlays as a screen renders them, under the app's toast host. */
function Overlays({ report, block }: Flows): JSX.Element {
  return (
    <ToastHost>
      <SafetyOverlays
        report={report ?? fixtures.reportClosed}
        block={block ?? fixtures.blockClosed}
      />
    </ToastHost>
  );
}

function draw(flows: Flows): RenderResult {
  return renderWithProviders(<Overlays {...flows} />);
}

function radios(): HTMLElement[] {
  return within(screen.getByTestId(SHEET)).getAllByRole('radio');
}

function chosen(): (string | null)[] {
  return radios()
    .filter((radio) => radio.getAttribute('aria-checked') === 'true')
    .map((radio) => radio.getAttribute('data-testid'));
}

function send(): HTMLElement {
  return screen.getByTestId(`${SHEET}-submit`);
}

function detail(): HTMLTextAreaElement {
  const field = screen.getByTestId(`${SHEET}-detail`);
  if (!(field instanceof HTMLTextAreaElement)) {
    throw new Error('the detail field is not a text area');
  }
  return field;
}

/** The height the element keeps for a finger: its own least height, or that of the box it draws. */
function targetHeight(element: HTMLElement): number {
  const box =
    element.style.minHeight !== ''
      ? element
      : element.querySelector<HTMLElement>('[style*="min-height"]');
  return box === null ? 0 : Number.parseFloat(box.style.minHeight);
}

beforeEach(() => {
  setViewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SafetyOverlays', () => {
  it('no reason is chosen at first and Send waits for one', () => {
    const onSubmit = vi.fn();
    draw({ report: { ...fixtures.reportChoosingPost, onSubmit } });
    // Fourteen reasons in the order a report offers them, none chosen for the person.
    expect(radios().map((radio) => radio.getAttribute('data-testid'))).toEqual(
      REPORT_REASONS.map((reason) => `${SHEET}-reason-${reason}`),
    );
    expect(chosen()).toEqual([]);
    expect(detail().value).toBe('');
    // The button waits for a reason: disabled, and a press sends nothing.
    expect(send().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(send());
    expect(onSubmit).not.toHaveBeenCalled();
    // The block dialog is not open beside it.
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('Send passes the reason and the detail', () => {
    const onSubmit = vi.fn();
    draw({ report: { ...fixtures.reportChoosingPost, onSubmit } });
    fireEvent.click(screen.getByTestId(`${SHEET}-reason-spam`));
    expect(chosen()).toEqual([`${SHEET}-reason-spam`]);
    expect(send().getAttribute('aria-disabled')).not.toBe('true');
    // The details are optional: a reason alone is a report.
    fireEvent.click(send());
    expect(onSubmit.mock.calls).toEqual([[{ reason: 'spam', note: '' }]]);
    // Another reason replaces the first, and what was typed goes with it.
    fireEvent.click(screen.getByTestId(`${SHEET}-reason-voting_misinfo`));
    fireEvent.change(detail(), { target: { value: TYPED } });
    expect(detail().value).toBe(TYPED);
    fireEvent.click(send());
    expect(onSubmit.mock.calls[1]).toEqual([{ reason: 'voting_misinfo', note: TYPED }]);
  });

  it('the detail is capped at 1,000 characters', () => {
    const onSubmit = vi.fn();
    draw({ report: { ...fixtures.reportChoosingPost, onSubmit } });
    expect(LIMITS.reportNoteChars).toBe(1000);
    fireEvent.click(screen.getByTestId(`${SHEET}-reason-other`));
    // More than the field takes, as a paste gives it.
    fireEvent.change(detail(), { target: { value: 'a'.repeat(1200) } });
    expect(detail().value).toBe('a'.repeat(1000));
    fireEvent.click(send());
    expect(onSubmit.mock.calls).toEqual([[{ reason: 'other', note: 'a'.repeat(1000) }]]);
    // A character written as two units is kept whole or dropped, never cut in half.
    fireEvent.change(detail(), { target: { value: `${'a'.repeat(999)}\u{1F5F3}b` } });
    expect(detail().value).toBe('a'.repeat(999));
  });

  it('closing resets the choice', () => {
    const view = draw({ report: fixtures.reportChoosingPost });
    const fill = (): void => {
      fireEvent.click(screen.getByTestId(`${SHEET}-reason-spam`));
      fireEvent.change(detail(), { target: { value: TYPED } });
    };
    fill();
    // While the same report is sent and refused, the choice and the details stay.
    view.rerender(<Overlays report={fixtures.reportSending} />);
    expect(send().getAttribute('aria-busy')).toBe('true');
    view.rerender(<Overlays report={fixtures.reportError} />);
    expect(chosen()).toEqual([`${SHEET}-reason-spam`]);
    expect(detail().value).toBe(TYPED);
    expect(screen.getByTestId(`${SHEET}-error`).textContent).toContain(
      "This isn't available right now. Try again in a few minutes.",
    );
    // Closed and opened again: nothing is chosen and nothing is typed.
    view.rerender(<Overlays report={fixtures.reportClosed} />);
    view.rerender(<Overlays report={fixtures.reportChoosingPost} />);
    expect(chosen()).toEqual([]);
    expect(detail().value).toBe('');
    expect(send().getAttribute('aria-disabled')).toBe('true');
    // Another target without a close between is a new report too.
    fill();
    view.rerender(<Overlays report={fixtures.reportChoosingComment} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Report this comment' })).toBeDefined();
    expect(chosen()).toEqual([]);
    expect(detail().value).toBe('');
  });

  it('a sent report shows what happens next, and Done closes the sheet', () => {
    const onClose = vi.fn();
    const view = draw({ report: fixtures.reportChoosingPost });
    view.rerender(<Overlays report={{ ...fixtures.reportSent, onClose }} />);
    const sheet = screen.getByTestId(SHEET);
    expect(within(sheet).getByTestId(`${SHEET}-sent`).textContent).toBe('Report sent.');
    expect(sheet.textContent).toContain(
      'We review reports within 24 hours and will tell you the outcome in Activity.',
    );
    // The form is gone, and nothing says who reported.
    expect(within(sheet).queryAllByRole('radio')).toHaveLength(0);
    expect(within(sheet).queryByTestId(`${SHEET}-submit`)).toBeNull();
    expect(sheet.textContent).not.toMatch(/@|test_/u);
    fireEvent.click(within(sheet).getByTestId(`${SHEET}-done`));
    expect(onClose).toHaveBeenCalledTimes(1);
    // While the closed sheet leaves, it keeps the words it closed with.
    view.rerender(<Overlays report={fixtures.reportClosed} />);
    const leaving = screen.getByTestId(SHEET);
    expect(within(leaving).queryAllByRole('radio')).toHaveLength(0);
    expect(leaving.textContent).toContain('Report sent.');
    // A refused report says why in the sheet, and in no toast.
    view.rerender(<Overlays report={fixtures.reportRateLimited} />);
    expect(screen.getByTestId(`${SHEET}-error`).textContent).toContain(
      'Too many tries in a short time. Wait a moment and try again.',
    );
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('messages note for message and conversation targets only', () => {
    const NOTE = 'The messages around this one are included so a moderator can review it.';
    const ID = '01890000-0000-7000-8000-000000002950';
    const view = draw({
      report: { ...fixtures.reportChoosingPost, target: { type: 'message', id: ID } },
    });
    // A message is reported with the messages around it: the sheet says so under its heading.
    const sheet = within(screen.getByTestId(SHEET));
    expect(sheet.getByRole('heading', { name: 'Report this message' })).toBeDefined();
    expect(screen.getByTestId(`${SHEET}-note`).textContent).toBe(NOTE);
    view.rerender(
      <Overlays
        report={{ ...fixtures.reportChoosingPost, target: { type: 'conversation', id: ID } }}
      />,
    );
    expect(sheet.getByRole('heading', { name: 'Report this conversation' })).toBeDefined();
    expect(screen.getByTestId(`${SHEET}-note`).textContent).toBe(NOTE);
    // Nothing else of the flow changes: every reason, none chosen.
    expect(radios()).toHaveLength(REPORT_REASONS.length);
    expect(chosen()).toEqual([]);
    view.unmount();

    // Every other target is reported by itself, and no line says otherwise.
    for (const report of [
      fixtures.reportChoosingPost,
      fixtures.reportChoosingComment,
      fixtures.reportChoosingUser,
      fixtures.reportChoosingPerson,
      fixtures.reportChoosingDeclaration,
    ]) {
      const other = draw({ report });
      expect(screen.getByTestId(SHEET), report.target.type).toBeDefined();
      expect(screen.queryByTestId(`${SHEET}-note`), report.target.type).toBeNull();
      expect(screen.queryByText(NOTE), report.target.type).toBeNull();
      other.unmount();
    }
  });

  it('the block dialog asks the real question and its destructive action is last', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const view = draw({ block: { ...fixtures.blockOpen, onClose, onConfirm } });
    // A dialog with a destructive action interrupts, and its title is the question.
    const dialog = screen.getByRole('alertdialog', { name: 'Block @test_bell?' });
    expect(dialog.getAttribute('data-testid')).toBe(DIALOG);
    expect(dialog.textContent).toContain(
      "You will not see each other's profiles or messages. They are not told.",
    );
    expect(dialog.textContent).not.toMatch(/are you sure/iu);
    const buttons = within(dialog).getAllByRole('button');
    expect(
      buttons.map((button) => [button.getAttribute('data-testid'), button.textContent]),
    ).toEqual([
      ['safety.block-cancel', 'Cancel'],
      ['safety.block-confirm', 'Block'],
    ]);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(buttons[1] as HTMLElement);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByTestId('safety.block-error')).toBeNull();
    // While the block is sent the action keeps its word and takes no second press.
    view.rerender(<Overlays block={{ ...fixtures.blockSending, onClose, onConfirm }} />);
    const busy = screen.getByTestId('safety.block-confirm');
    expect(busy.textContent).toBe('Block');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // A block that did not go through says so inside the dialog, which stays open.
    view.rerender(<Overlays block={fixtures.blockError} />);
    expect(
      within(screen.getByTestId(DIALOG)).getByTestId('safety.block-error').textContent,
    ).toContain('Something went wrong. Try again.');
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('the report sheet is a dialog at medium and expanded', () => {
    const report = fixtures.reportChoosingUser;
    const block = fixtures.blockClosed;
    for (const [width, height] of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      const view = draw({ report, block });
      const dialog = screen.getByRole('dialog', { name: 'Report this account' });
      expect(dialog.getAttribute('data-testid'), String(width)).toBe(SHEET);
      // No grabber, and nothing in the dialog is named Close: that name is the scrim's behind it.
      expect(screen.queryByTestId(`${SHEET}-grabber`), String(width)).toBeNull();
      expect(within(dialog).queryByLabelText('Close'), String(width)).toBeNull();
      expect(
        screen.getAllByLabelText('Close').map((part) => part.getAttribute('data-testid')),
        String(width),
      ).toEqual([`${SHEET}-scrim`]);
      // The whole form stands in the dialog: the reasons, the details and Send.
      expect(within(dialog).getAllByRole('radio'), String(width)).toHaveLength(
        REPORT_REASONS.length,
      );
      expect(dialog.contains(detail()), String(width)).toBe(true);
      expect(dialog.contains(send()), String(width)).toBe(true);
      // The block dialog stays closed beside it.
      expect(screen.queryByTestId(DIALOG), String(width)).toBeNull();
      view.unmount();
    }
    // On a phone the same form is the sheet, with its grabber.
    setViewport(430, 932);
    draw({ report, block });
    expect(screen.getByTestId(`${SHEET}-grabber`).getAttribute('aria-label')).toBe('Close');
  });

  it('the block dialog is an alert dialog with its destructive action last', () => {
    const report = fixtures.reportClosed;
    const { block } = userProfileFixtures.userBlockOpen.data;
    setViewport(1440, 900);
    draw({ report, block });
    const dialog = screen.getByRole('alertdialog', { name: 'Block @test_bell?' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirm = within(dialog).getByRole('button', { name: 'Block' });
    expect(cancel.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(within(dialog).getAllByRole('button').at(-1)).toBe(confirm);
    // The report sheet stays closed beside it.
    expect(screen.queryByTestId(SHEET)).toBeNull();
  });

  it('a done block shows its toast once', () => {
    vi.useFakeTimers();
    const past = motion.duration.toastHold + motion.duration.fade * 2;
    const view = draw({ block: fixtures.blockOpen });
    view.rerender(<Overlays block={fixtures.blockSending} />);
    expect(screen.queryByTestId('toast')).toBeNull();
    view.rerender(<Overlays block={fixtures.blockDone} />);
    // A quiet confirmation, said once.
    const toast = screen.getByTestId('toast');
    expect(toast.textContent).toBe(DONE);
    expect(toast.getAttribute('role')).toBe('status');
    expect(screen.getAllByText(DONE)).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(past);
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    // The same done state drawn again says nothing more.
    view.rerender(<Overlays block={{ ...fixtures.blockDone }} />);
    expect(screen.queryByTestId('toast')).toBeNull();
    // A second block is said when it is done.
    view.rerender(<Overlays block={fixtures.blockOpen} />);
    view.rerender(<Overlays block={fixtures.blockDone} />);
    expect(screen.getByTestId('toast').textContent).toBe(DONE);
    act(() => {
      vi.advanceTimersByTime(past);
    });
    view.unmount();
    // Overlays first drawn over a block that is already done say nothing.
    draw({ block: fixtures.blockDone });
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('renders every fixture with named controls', () => {
    const drawn: string[] = [];
    for (const [name, fixture] of Object.entries(fixtures)) {
      // The share menu's states are drawn by the share menu, in its own test.
      if (name.startsWith('share')) {
        continue;
      }
      const flows: Flows = name.startsWith('report')
        ? { report: fixture as ReportFlow }
        : { block: fixture as BlockFlow };
      const view = draw(flows);
      for (const role of CONTROL_ROLES) {
        expect(
          screen.queryAllByRole(role, { name: /\S/u }),
          `${name}: a ${role} with no name`,
        ).toHaveLength(screen.queryAllByRole(role).length);
      }
      view.unmount();
      drawn.push(name);
    }
    // Every state of the sheet and of the dialog, and no export of another kind passed over.
    expect(drawn.filter((name) => name.startsWith('report'))).toHaveLength(10);
    expect(drawn.filter((name) => name.startsWith('block'))).toHaveLength(7);
    expect(drawn).toHaveLength(17);
  });

  it('offers the fourteen reasons in order', () => {
    draw({ report: fixtures.reportChoosingPost });
    const options = radios();
    expect(REPORT_REASONS).toHaveLength(14);
    expect(options.map((option) => option.getAttribute('data-testid'))).toEqual(
      REPORT_REASONS.map((reason) => `${SHEET}-reason-${reason}`),
    );
    // Each is said in the catalog's words for it, and never as its stored name.
    const labels: Readonly<Record<(typeof REPORT_REASONS)[number], string>> = {
      harassment: english('safety:reason.harassment'),
      threat: english('safety:reason.threat'),
      doxxing: english('safety:reason.doxxing'),
      impersonation: english('safety:reason.impersonation'),
      sexual: english('safety:reason.sexual'),
      violence: english('safety:reason.violence'),
      voting_misinfo: english('safety:reason.votingMisinfo'),
      spam: english('safety:reason.spam'),
      copyright: english('safety:reason.copyright'),
      intimate_image: english('safety:reason.intimateImage'),
      under_18: english('safety:reason.under18'),
      child_safety: english('safety:reason.childSafety'),
      manipulated_media: english('safety:reason.manipulatedMedia'),
      other: english('safety:reason.other'),
    };
    expect(new Set(Object.values(labels)).size).toBe(14);
    options.forEach((option, index) => {
      const reason = REPORT_REASONS[index];
      if (reason === undefined) {
        throw new Error('more options than reasons');
      }
      const label = labels[reason];
      expect(label, reason).toMatch(/^[A-Z]/u);
      expect(option.textContent.startsWith(label), reason).toBe(true);
      expect(option.getAttribute('aria-label') ?? option.textContent, reason).toContain(label);
      expect(option.textContent, reason).not.toContain('safety:');
      expect(option.textContent, reason).not.toContain('_');
    });
  });

  it('every control has a role, a name and a target of 44 points', () => {
    // The public pages are served from the site's own address.
    sessionFake.setApiOrigin('https://site.test');
    const view = draw({ report: fixtures.reportChoosingPost });
    const sheet = screen.getByTestId(SHEET);
    expect(
      within(sheet).getByRole('heading', { level: 2, name: 'Report this post' }),
    ).toBeDefined();
    const group = within(sheet).getByRole('radiogroup', { name: 'Report this post' });
    const options = within(group).getAllByRole('radio');
    expect(options).toHaveLength(14);
    for (const option of options) {
      const name = option.getAttribute('data-testid') ?? '';
      expect(option.getAttribute('aria-label') ?? option.textContent, name).not.toBe('');
      expect(targetHeight(option), name).toBeGreaterThanOrEqual(size.target);
    }
    // A reason that needs a word more carries it.
    expect(within(group).getByText('False claims about how, when or where to vote')).toBeDefined();
    expect(within(sheet).getByLabelText('Add details (optional)')).toBe(detail());
    // One link, to the content policy, opened outside the app.
    const links = within(sheet).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(['safety.report-policy']);
    const policy = links[0] as HTMLElement;
    expect(policy.textContent).toBe('Content policy');
    expect(policy.getAttribute('href')).toBe('https://site.test/content-policy');
    expect(policy.getAttribute('target')).toBe('_blank');
    expect(sheet.innerHTML).not.toContain('report-intimate-image');
    const sendButton = within(sheet).getByRole('button', { name: 'Send report' });
    expect(sendButton).toBe(send());
    expect(targetHeight(sendButton)).toBeGreaterThanOrEqual(size.target);

    view.rerender(<Overlays block={fixtures.blockOpen} />);
    for (const id of ['safety.block-cancel', 'safety.block-confirm']) {
      const button = screen.getByTestId(id);
      expect(button.getAttribute('role'), id).toBe('button');
      expect(button.textContent, id).not.toBe('');
      expect(targetHeight(button), id).toBeGreaterThanOrEqual(size.target);
    }
  });
});
