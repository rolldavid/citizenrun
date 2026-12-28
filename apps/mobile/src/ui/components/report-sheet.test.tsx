import { LIMITS } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { ReportSheet } from './report-sheet';
import type { ReportSheetProps } from './report-sheet';
import { GROUND, PREVIEW, STATES } from './report-sheet.fixtures';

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

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'choosing',
  'chosen',
  'withDetail',
  'withNote',
  'sending',
  'error',
  'sent',
] as const;
const FORMS = ['choosing', 'chosen', 'withDetail', 'withNote', 'sending', 'error'] as const;

const ALL: Readonly<Record<StateName, ReportSheetProps>> = STATES;

/** The reasons in the order a report offers them. */
const REASONS = [
  'harassment',
  'threat',
  'doxxing',
  'impersonation',
  'sexual',
  'violence',
  'voting_misinfo',
  'spam',
  'copyright',
  'intimate_image',
  'under_18',
  'child_safety',
  'manipulated_media',
  'other',
] as const;

const COMPACT = [430, 932] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** The id of a part named after an option: the option's own id keeps its spelling. */
const OPTION_ID = /^[a-z0-9-]+\.[a-z0-9-]+-[a-z0-9_]+$/;
const PRESSABLE = '[role="button"], [role="link"], [role="radio"], a, button';

afterEach(() => {
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one sheet in place of whatever was drawn before, and gives back its frame. */
function draw(props: ReportSheetProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<ReportSheet {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('ReportSheet', () => {
  // One window, theme and text size a case: fourteen radio rows a state is a long case on a slow
  // machine.
  it.each([
    ['renders every state', COMPACT, 'light', 1],
    ['renders every state in the dark at large text', COMPACT, 'dark', 1.3],
    ['renders every state on a wider screen', EXPANDED, 'dark', 1],
    ['renders every state on a wider screen at large text', EXPANDED, 'light', 1.3],
  ] as const)('%s', (_case, viewport, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    setViewport(viewport[0], viewport[1]);
    for (const state of FORMS) {
      const fixture = ALL[state];
      const frame = draw(fixture, { theme, textScale: scale });
      const name = `${state} ${theme} ${String(viewport[0])}`;
      const inside = within(frame);
      // The heading, the reasons, the link, the details and the button that sends, in that order.
      const heading = inside.getByRole('heading', { level: 2, name: fixture.title });
      const group = inside.getByTestId(`${fixture.testID}-reason`);
      const policy = inside.getByTestId('gallery.report-policy');
      const detail = inside.getByTestId(`${fixture.testID}-detail`);
      const send = inside.getByTestId(`${fixture.testID}-submit`);
      for (const [before, after] of [
        [heading, group],
        [group, policy],
        [policy, detail],
        [detail, send],
      ] as const) {
        expect(follows(before, after), name).toBe(true);
      }
      expect(within(group).getAllByRole('radio'), name).toHaveLength(14);
      expect(send.textContent, name).toBe('Send report');
      // The link's line in caption, quiet.
      const line = policy.parentElement;
      expect(line?.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
      expect(line?.style.color, name).toBe(written(color[theme].textSecondary));
      expect(inside.queryByTestId(`${fixture.testID}-sent`), name).toBeNull();
      expect(inside.queryByTestId(`${fixture.testID}-done`), name).toBeNull();
    }
    const sent = draw(STATES.sent, { theme, textScale: scale });
    const where = `sent ${theme} ${String(viewport[0])}`;
    expect(within(sent).getByTestId(`${STATES.sent.testID}-sent`), where).toBeDefined();
    expect(within(sent).queryByTestId(`${STATES.sent.testID}-submit`), where).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.report-sheet-${kebab(state)}`);
      expect(ALL[state].open, state).toBe(true);
      expect(
        ALL[state].reasons.map((reason) => reason.value),
        state,
      ).toEqual([...REASONS]);
    }
    expect(STATES.choosing).toMatchObject({
      title: 'Report this post',
      reason: null,
      detail: '',
      detailLabel: 'Add details (optional)',
      submitLabel: 'Send report',
      busy: false,
      error: null,
      sent: null,
    });
    // The four reasons that need a word more carry one.
    expect(
      STATES.choosing.reasons.filter((reason) => 'helper' in reason).map((reason) => reason.value),
    ).toEqual(['voting_misinfo', 'intimate_image', 'child_safety', 'manipulated_media']);
    expect(STATES.choosing.links).toHaveLength(1);
    expect(STATES.chosen.reason).toBe('spam');
    expect(STATES.withDetail.detail).toHaveLength(980);
    expect(STATES.withNote).toMatchObject({
      title: 'Report this message',
      note: 'The messages around this one are included so a moderator can review it.',
      reason: null,
    });
    for (const state of STATE_NAMES) {
      if (state !== 'withNote') {
        expect('note' in ALL[state], state).toBe(false);
      }
    }
    expect(STATES.sending.busy).toBe(true);
    expect(STATES.error.error).toBe('You have sent a lot of reports today. Try again tomorrow.');
    expect(STATES.sent.sent).toEqual({
      title: 'Report sent.',
      body: 'We review reports within 24 hours and will tell you the outcome in Activity.',
      doneLabel: 'Done',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const frame = draw(STATES.choosing);
      const inside = within(frame);
      expect(frame.getAttribute('role'), String(viewport[0])).toBe('dialog');
      expect(frame.getAttribute('aria-modal'), String(viewport[0])).toBe('true');
      // The reasons are one group of radios, named by the sheet's heading; the heading is drawn once.
      expect(inside.getAllByText(STATES.choosing.title), String(viewport[0])).toHaveLength(1);
      expect(
        inside.getByRole('radiogroup', { name: STATES.choosing.title }),
        String(viewport[0]),
      ).toBeDefined();
      // The field is named by its label, and the button by its words.
      expect(inside.getByLabelText(STATES.choosing.detailLabel), String(viewport[0])).toBe(
        inside.getByTestId(`${STATES.choosing.testID}-detail`),
      );
      expect(
        inside.getByRole('button', { name: STATES.choosing.submitLabel }),
        String(viewport[0]),
      ).toBeDefined();
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      const inside = within(frame);
      const parts = fixture.sent === null ? ['reason', 'detail', 'submit'] : ['sent', 'done'];
      for (const part of parts) {
        expect(inside.getByTestId(`${fixture.testID}-${part}`), `${state} ${part}`).toBeDefined();
      }
      for (const reason of fixture.sent === null ? REASONS : []) {
        expect(
          inside.getByTestId(`${fixture.testID}-reason-${reason}`).getAttribute('role'),
          state,
        ).toBe('radio');
      }
      expect(inside.queryByTestId(`${fixture.testID}-error`) === null, state).toBe(
        fixture.error === null || fixture.sent !== null,
      );
      // Everything a person can press carries an id; a reason's ends in the reason's own value.
      for (const element of frame.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(
          element.getAttribute('role') === 'radio' ? OPTION_ID : TEST_ID,
        );
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // Under reduced motion the sheet fades and does not rise.
    cleanup();
    renderWithProviders(<ReportSheet {...STATES.sent} />, { reducedMotion: true });
    const frame = screen.getByTestId(STATES.sent.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<ReportSheet {...STATES.sent} />);
    expect(screen.getByTestId(STATES.sent.testID).style.transform).toContain('translateY');
  });

  it('nothing preselected, send waits', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn();
    const frame = draw({ ...STATES.choosing, onSubmit });
    const group = within(frame).getByRole('radiogroup', { name: 'Report this post' });
    const radios = within(group).getAllByRole('radio');
    // Fourteen reasons, in order, and none of them chosen for the person.
    expect(radios.map((radio) => radio.getAttribute('data-testid'))).toEqual(
      REASONS.map((reason) => `gallery.report-sheet-choosing-reason-${reason}`),
    );
    for (const radio of radios) {
      expect(radio.getAttribute('aria-checked')).toBe('false');
    }
    expect(within(group).getByText('Harassment')).toBeDefined();
    expect(within(group).getByText('Something else')).toBeDefined();
    // A reason that needs a word more carries it.
    expect(within(group).getByText('False claims about how, when or where to vote')).toBeDefined();
    expect(within(group).getByText('A photo or video changed to mislead')).toBeDefined();
    // The button waits for a reason: disabled, and a press sends nothing.
    const send = within(frame).getByRole('button', { name: 'Send report' });
    expect(send.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a reason enables send', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn();
    const onReasonChange = vi.fn();
    const frame = draw({ ...STATES.chosen, onSubmit, onReasonChange });
    const inside = within(frame);
    // The chosen reason is the one checked.
    const checked = inside
      .getAllByRole('radio')
      .filter((radio) => radio.getAttribute('aria-checked') === 'true');
    expect(checked.map((radio) => radio.getAttribute('data-testid'))).toEqual([
      'gallery.report-sheet-chosen-reason-spam',
    ]);
    const send = inside.getByRole('button', { name: 'Send report' });
    expect(send.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(send);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // Picking another reason tells the caller which.
    fireEvent.click(inside.getByTestId('gallery.report-sheet-chosen-reason-harassment'));
    expect(onReasonChange.mock.calls).toEqual([['harassment']]);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('detail is optional and capped', () => {
    setViewport(...COMPACT);
    const onDetailChange = vi.fn();
    const onSubmit = vi.fn();
    const frame = draw({ ...STATES.chosen, onDetailChange, onSubmit });
    const field = within(frame).getByTestId('gallery.report-sheet-chosen-detail');
    // A field of several lines that takes 1,000 characters and no more.
    expect(field.tagName).toBe('TEXTAREA');
    expect(LIMITS.reportNoteChars).toBe(1000);
    expect(field.getAttribute('maxlength')).toBe('1000');
    expect(field.getAttribute('aria-required')).not.toBe('true');
    // Empty, the report still sends.
    expect(STATES.chosen.detail).toBe('');
    fireEvent.click(within(frame).getByRole('button', { name: 'Send report' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // What is typed goes to the caller.
    fireEvent.change(field, { target: { value: 'The same link, a dozen times.' } });
    expect(onDetailChange.mock.calls).toEqual([['The same link, a dozen times.']]);
    // Near the limit the count shows.
    const near = draw(STATES.withDetail);
    expect(within(near).getByText('980 / 1000')).toBeDefined();
    expect(
      within(near).getByTestId('gallery.report-sheet-with-detail-detail').getAttribute('maxlength'),
    ).toBe('1000');
  });

  it('note renders under the heading', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const fixture = STATES.withNote;
      const frame = draw(fixture);
      const inside = within(frame);
      const note = inside.getByTestId(`${fixture.testID}-note`);
      expect(note.textContent, String(viewport[0])).toBe(fixture.note);
      // One quiet caption line, under the heading and before the reasons.
      expect(note.style.color).toBe(written(color.light.textSecondary));
      expect(note.style.fontSize).toBe(`${String(typography.caption.style.fontSize)}px`);
      const heading = inside.getByRole('heading', { level: 2, name: fixture.title });
      expect(follows(heading, note), String(viewport[0])).toBe(true);
      expect(follows(note, inside.getByTestId(`${fixture.testID}-reason`))).toBe(true);
      // It is said once.
      expect(inside.getAllByText(fixture.note)).toHaveLength(1);
    }
    // After the report is sent the form is gone, and the note with it.
    const sent = draw({ ...STATES.sent, note: STATES.withNote.note });
    expect(within(sent).queryByText(STATES.withNote.note)).toBeNull();
  });

  it('no note, no line', () => {
    setViewport(...COMPACT);
    for (const props of [STATES.choosing, { ...STATES.choosing, note: null }]) {
      const frame = draw(props);
      expect(within(frame).queryByTestId(`${props.testID}-note`)).toBeNull();
      // The reasons are the first thing of the form.
      const form = within(frame).getByTestId(`${props.testID}-reason`).parentElement;
      expect(form?.firstElementChild).toBe(within(frame).getByTestId(`${props.testID}-reason`));
    }
  });

  it('links under the reasons', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.choosing);
    const inside = within(frame);
    const links = inside.getAllByRole('link');
    expect(links).toHaveLength(1);
    const policy = inside.getByTestId('gallery.report-policy');
    expect(links[0]).toBe(policy);
    expect(policy.tagName).toBe('A');
    expect(policy.textContent).toBe('Content policy');
    expect(policy.getAttribute('href')).toBe('https://example.test/content-policy');
    expect(policy.getAttribute('target')).toBe('_blank');
    expect(policy.style.textDecorationLine).toBe('underline');
    // Under the reasons and over the details.
    expect(follows(inside.getByTestId('gallery.report-sheet-choosing-reason'), policy)).toBe(true);
    expect(follows(policy, inside.getByTestId('gallery.report-sheet-choosing-detail'))).toBe(true);

    // Each link has a line of its own, in the order given; with none there is no line.
    const { links: _links, ...bare } = STATES.choosing;
    expect(within(draw(bare)).queryAllByRole('link')).toHaveLength(0);
    const two = draw({
      ...STATES.choosing,
      links: [
        ...STATES.choosing.links,
        { label: 'How reports work', href: '/help/reports', external: false, testID: 'probe.how' },
      ],
    });
    const both = within(two).getAllByRole('link');
    expect(both.map((link) => link.getAttribute('data-testid'))).toEqual([
      'gallery.report-policy',
      'probe.how',
    ]);
    expect(both[1]?.getAttribute('href')).toBe('/help/reports');
    expect(both[1]?.getAttribute('target')).toBeNull();
    expect(both[0]?.parentElement).not.toBe(both[1]?.parentElement);
  });

  it('busy and error', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn();
    const sending = draw({ ...STATES.sending, onSubmit });
    const send = within(sending).getByTestId('gallery.report-sheet-sending-submit');
    // Busy: the button says so and takes no second press.
    expect(send.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(within(sending).queryByRole('alert')).toBeNull();

    for (const theme of ['light', 'dark'] as const) {
      const refused = draw(STATES.error, { theme });
      const alert = within(refused).getByRole('alert');
      expect(alert.getAttribute('data-testid'), theme).toBe('gallery.report-sheet-error-error');
      expect(alert.textContent, theme).toBe(
        'You have sent a lot of reports today. Try again tomorrow.',
      );
      // After the details and over the button, so it is in sight where the press was.
      const button = within(refused).getByTestId('gallery.report-sheet-error-submit');
      expect(
        follows(within(refused).getByTestId('gallery.report-sheet-error-detail'), alert),
        theme,
      ).toBe(true);
      expect(follows(alert, button), theme).toBe(true);
      // The form stays, with what was chosen, and can be sent again.
      expect(button.getAttribute('aria-disabled'), theme).not.toBe('true');
      expect(button.getAttribute('aria-busy'), theme).not.toBe('true');
    }
  });

  it('sent', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const onClose = vi.fn();
      const frame = draw({ ...STATES.sent, onClose });
      const inside = within(frame);
      const where = String(viewport[0]);
      // What was sent is the heading now, with what happens next under it.
      const title = inside.getByRole('heading', { level: 2, name: 'Report sent.' });
      expect(inside.getAllByRole('heading'), where).toHaveLength(1);
      const body = inside.getByText(
        'We review reports within 24 hours and will tell you the outcome in Activity.',
      );
      expect(body.style.fontFamily, where).toBe(typography.body.style.fontFamily);
      expect(body.style.color, where).toBe(written(color.light.textSecondary));
      expect(follows(title, body), where).toBe(true);
      // The form is gone: no reasons, no field, no way to send again.
      expect(inside.queryAllByRole('radio'), where).toHaveLength(0);
      expect(inside.queryByRole('radiogroup'), where).toBeNull();
      expect(inside.queryByText('Report this post'), where).toBeNull();
      expect(frame.querySelectorAll('textarea, input'), where).toHaveLength(0);
      expect(inside.queryByRole('button', { name: 'Send report' }), where).toBeNull();
      expect(inside.queryAllByRole('link'), where).toHaveLength(0);
      // Done closes the sheet.
      const done = inside.getByRole('button', { name: 'Done' });
      expect(done.getAttribute('data-testid'), where).toBe('gallery.report-sheet-sent-done');
      expect(follows(body, done), where).toBe(true);
      fireEvent.click(done);
      expect(onClose).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps the room of a row's fill and its focus ring round the reasons that scroll inside the sheet", () => {
    const ring = rule.focus + rule.focusGap;
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const frame = draw(STATES.choosing);
      const group = within(frame).getByTestId(`${STATES.choosing.testID}-reason`);
      const scroller = [...frame.querySelectorAll<HTMLElement>('*')].find(
        (part) =>
          part.style.flexShrink === '1' && part.style.flexGrow === '0' && part.contains(group),
      );
      if (scroller === undefined) {
        throw new Error('the sheet draws no scroll area');
      }
      // The form inside the area: the box that holds the reasons and the details field.
      const form = [...scroller.querySelectorAll<HTMLElement>('*')].find(
        (part) => part.style.paddingLeft !== '' && part.contains(group),
      );
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        // A row's fill reaches past the words at the sides only.
        const room = side === 'Left' || side === 'Right' ? ring + space.x2 : ring;
        expect(scroller.style[`margin${side}`], side).toBe(`${String(-room)}px`);
        expect(form?.style[`padding${side}`], side).toBe(`${String(room)}px`);
      }
    }
  });

  it('the form scrolls inside the sheet', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.error, { textScale: 1.3 });
    const group = within(frame).getByTestId('gallery.report-sheet-error-reason');
    const scroller = [...frame.querySelectorAll<HTMLElement>('*')].find(
      (part) =>
        part.style.flexShrink === '1' && part.style.flexGrow === '0' && part.contains(group),
    );
    expect(scroller).toBeDefined();
    // The heading, the notice and the button stay outside the area that scrolls.
    expect(scroller?.contains(within(frame).getByRole('heading', { level: 2 }))).toBe(false);
    expect(scroller?.contains(within(frame).getByRole('alert'))).toBe(false);
    expect(scroller?.contains(within(frame).getByTestId('gallery.report-sheet-error-submit'))).toBe(
      false,
    );
    expect(scroller?.contains(within(frame).getByTestId('gallery.report-sheet-error-detail'))).toBe(
      true,
    );
    // In the dialog form the area stops short of the window's height.
    setViewport(...EXPANDED);
    const dialog = draw(STATES.choosing);
    const bounded = [...dialog.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.flexShrink === '1' && part.style.maxHeight !== '',
    );
    const most = parseFloat(bounded?.style.maxHeight ?? '0');
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(EXPANDED[1]);
  });
});

describe('a window that changes its width', () => {
  it('keeps the open report, its room to scroll and the focus in the field', () => {
    for (const [from, to] of [
      [COMPACT, EXPANDED],
      [EXPANDED, COMPACT],
    ] as const) {
      setViewport(from[0], from[1]);
      const sheet = draw(ALL.withDetail);
      const field = screen.getByTestId(`${ALL.withDetail.testID}-detail`);
      field.focus();
      for (const [width, height] of [to, from]) {
        setViewport(width, height);
        expect(screen.getByTestId(ALL.withDetail.testID), String(width)).toBe(sheet);
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });
});
