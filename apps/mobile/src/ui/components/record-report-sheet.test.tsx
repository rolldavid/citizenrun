import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size, space } from '@/ui/tokens';

import type { RecordReportSheetProps } from './record-report-sheet';
import { RecordReportSheet } from './record-report-sheet';
import { GROUND, PREVIEW, STATES } from './record-report-sheet.fixtures';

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
  'idle',
  'oneReason',
  'claimHelper',
  'invalidLink',
  'sending',
  'error',
  'sentHeld',
  'sentQueued',
] as const;
const FORMS = ['idle', 'oneReason', 'claimHelper', 'invalidLink', 'sending', 'error'] as const;
const SENT = ['sentHeld', 'sentQueued'] as const;

const ALL: Readonly<Record<StateName, RecordReportSheetProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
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
function draw(
  props: RecordReportSheetProps,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  renderWithProviders(<RecordReportSheet {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const drawn = [control, ...control.querySelectorAll<HTMLElement>('*')].find(
    (part) => part.style.minHeight !== '',
  );
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(drawn?.style.minHeight ?? '0') + slop;
}

describe('RecordReportSheet', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of FORMS) {
          const fixture = ALL[state];
          const frame = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          const inside = within(frame);
          // The heading, the item's name under it, then what a report is checked against.
          const heading = inside.getByRole('heading', { level: 2, name: fixture.title });
          expect(heading.style.fontSize, name).toBe('20px');
          const subject = inside.getByText(fixture.subject);
          expect(subject.style.fontSize, name).toBe('13px');
          expect(subject.style.color, name).toBe(written(color[theme].textSecondary));
          const accepted = inside.getByText(fixture.accepted);
          expect(accepted.style.fontSize, name).toBe('16px');
          const refused = inside.getByText(fixture.notAccepted);
          expect(refused.style.fontSize, name).toBe('13px');
          expect(refused.style.color, name).toBe(written(color[theme].textSecondary));
          // Then the link, the note and the button that sends, in that order.
          const source = inside.getByTestId(`${fixture.testID}-source`);
          const note = inside.getByTestId(`${fixture.testID}-note`);
          const send = inside.getByTestId(`${fixture.testID}-send`);
          for (const [before, after] of [
            [heading, subject],
            [subject, accepted],
            [accepted, refused],
            [refused, source],
            [source, note],
            [note, send],
          ] as const) {
            expect(follows(before, after), name).toBe(true);
          }
          expect(inside.getByText(fixture.source.label), name).toBeDefined();
          expect(inside.getByText(fixture.note.label), name).toBeDefined();
          expect(send.textContent, name).toBe(fixture.submitLabel);
          expect(inside.queryByTestId(`${fixture.testID}-sent`), name).toBeNull();
        }
        for (const state of SENT) {
          const fixture = ALL[state];
          const frame = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          expect(within(frame).getByTestId(`${fixture.testID}-sent`), name).toBeDefined();
          expect(within(frame).queryByTestId(`${fixture.testID}-send`), name).toBeNull();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.record-report-sheet-${kebab(state)}`);
      expect(ALL[state].open, state).toBe(true);
    }
    expect(STATES.idle.reason).toBeNull();
    expect(STATES.idle.source.value).toBe('');
    expect(STATES.oneReason.reasons).toHaveLength(0);
    // A report on a family's lines has one reason and the line that says where a vote is reported.
    expect(STATES.claimHelper.reasons).toHaveLength(0);
    expect(STATES.claimHelper.reason).toBe('wrong_value');
    expect(STATES.claimHelper.helper).not.toBeNull();
    for (const state of STATE_NAMES) {
      expect(ALL[state].helper === null, state).toBe(state !== 'claimHelper');
    }
    expect(STATES.invalidLink.source.error).not.toBeNull();
    expect(STATES.sending.busy).toBe(true);
    expect(STATES.error.error).not.toBeNull();
    expect(STATES.sentHeld.sent.body).not.toBe(STATES.sentQueued.sent.body);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.idle);
    const inside = within(frame);
    expect(frame.getAttribute('role')).toBe('dialog');
    expect(frame.getAttribute('aria-modal')).toBe('true');
    // The reasons are one group of radios, named by the sheet's heading.
    const group = inside.getByRole('radiogroup', { name: STATES.idle.title });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(STATES.idle.reasons.map((reason) => reason.label));
    // Each field is named by its label, and the button by its words.
    expect(inside.getByLabelText(STATES.idle.source.label)).toBe(
      inside.getByTestId(`${STATES.idle.testID}-source`),
    );
    expect(inside.getByLabelText(STATES.idle.note.label)).toBe(
      inside.getByTestId(`${STATES.idle.testID}-note`),
    );
    expect(inside.getByRole('button', { name: STATES.idle.submitLabel })).toBeDefined();
    // The link is typed as an address and nothing more.
    const source = inside.getByTestId(`${STATES.idle.testID}-source`);
    expect(source.getAttribute('inputmode')).toBe('url');
    expect(inside.getByText(STATES.idle.source.helper)).toBeDefined();
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const frame = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      const inside = within(frame);
      const parts =
        fixture.sent === null
          ? ['source', 'note', 'send', ...(fixture.reasons.length > 1 ? ['reason'] : [])]
          : ['sent', 'done'];
      for (const part of parts) {
        expect(inside.getByTestId(`${fixture.testID}-${part}`), `${state} ${part}`).toBeDefined();
      }
      for (const reason of fixture.sent === null ? fixture.reasons : []) {
        expect(
          inside.getByTestId(`${fixture.testID}-reason-${reason.value}`).getAttribute('role'),
          state,
        ).toBe('radio');
      }
      expect(inside.queryByTestId(`${fixture.testID}-error`) === null, state).toBe(
        fixture.error === null || fixture.sent !== null,
      );
      // Everything a person can press carries an id of the sheet's.
      for (const element of frame.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid'), state).toMatch(
          new RegExp(`^${fixture.testID}-`),
        );
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    // Under reduced motion the sheet fades and does not rise.
    cleanup();
    renderWithProviders(<RecordReportSheet {...STATES.sentQueued} />, { reducedMotion: true });
    const frame = screen.getByTestId(STATES.sentQueued.testID);
    expect(frame.style.opacity).toBe('0');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
    // Where motion is allowed it rises from under the bottom edge.
    cleanup();
    renderWithProviders(<RecordReportSheet {...STATES.sentQueued} />);
    expect(screen.getByTestId(STATES.sentQueued.testID).style.transform).toContain('translateY');
  });

  it('44-point targets', () => {
    setViewport(...COMPACT);
    const frame = draw(STATES.idle);
    const inside = within(frame);
    for (const reason of STATES.idle.reasons) {
      const radio = inside.getByTestId(`${STATES.idle.testID}-reason-${reason.value}`);
      expect(targetHeight(radio), reason.value).toBeGreaterThanOrEqual(size.target);
    }
    expect(targetHeight(inside.getByTestId(`${STATES.idle.testID}-send`))).toBeGreaterThanOrEqual(
      size.target,
    );
    const sent = draw(STATES.sentHeld);
    expect(
      targetHeight(within(sent).getByTestId(`${STATES.sentHeld.testID}-done`)),
    ).toBeGreaterThanOrEqual(size.target);
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(...COMPACT);
    for (const state of ['idle', 'error', 'sentHeld'] as const) {
      const fixture = ALL[state];
      const frame = draw(fixture, { textScale: 1.3 });
      // Outside its buttons and its fields nothing is cut: each line wraps and grows.
      const lines = [...frame.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
        (node) => node.closest('[role="button"], input, textarea') === null,
      );
      expect(lines.length, state).toBeGreaterThanOrEqual(3);
      for (const node of lines) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
    const frame = draw(STATES.idle, { textScale: 1.3 });
    expect(parseFloat(within(frame).getByText(STATES.idle.accepted).style.fontSize)).toBeCloseTo(
      16 * 1.3,
    );
    // The form scrolls inside the sheet, so the button that sends is always reachable.
    const send = within(frame).getByTestId(`${STATES.idle.testID}-send`);
    const scroller = [...frame.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.flexShrink === '1' && part.style.flexGrow === '0' && part.contains(send),
    );
    expect(scroller).toBeDefined();
    // It reaches through the room at the sheet's foot, so the button's shadow is drawn whole.
    expect(scroller?.style.marginBottom).toBe(`${String(-space.x6)}px`);
    expect((scroller?.firstElementChild as HTMLElement).style.paddingBottom).toBe(
      `${String(space.x6)}px`,
    );
    // The heading stays over the area that scrolls.
    expect(scroller?.contains(within(frame).getByRole('heading', { level: 2 }))).toBe(false);
    // In the dialog form the area stops short of the window's height.
    setViewport(...EXPANDED);
    const dialog = draw(STATES.idle, { textScale: 1.3 });
    const bounded = [...dialog.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.flexShrink === '1' && part.style.maxHeight !== '',
    );
    expect(parseFloat(bounded?.style.maxHeight ?? '0')).toBeGreaterThan(0);
    expect(parseFloat(bounded?.style.maxHeight ?? '0')).toBeLessThan(EXPANDED[1]);
  });

  it('no reason pre-selected', () => {
    setViewport(...COMPACT);
    const onReasonChange = vi.fn<(value: string) => void>();
    const frame = draw({ ...STATES.idle, onReasonChange });
    const radios = within(frame).getAllByRole('radio');
    expect(radios).toHaveLength(STATES.idle.reasons.length);
    for (const radio of radios) {
      expect(radio.getAttribute('aria-checked')).toBe('false');
    }
    // With no reason the report cannot be sent, even with a link typed.
    const linked = draw({
      ...STATES.idle,
      source: { ...STATES.idle.source, value: 'https://www.fec.gov/' },
    });
    expect(
      within(linked).getByTestId(`${STATES.idle.testID}-send`).getAttribute('aria-disabled'),
    ).toBe('true');
    // Choosing is the person's: the choice reaches the caller and nothing else changes.
    const again = draw({ ...STATES.idle, onReasonChange });
    fireEvent.click(within(again).getByTestId(`${STATES.idle.testID}-reason-wrong_person`));
    expect(onReasonChange).toHaveBeenCalledExactlyOnceWith('wrong_person');
  });

  it('send disabled without a link', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn<() => void>();
    const chosen = { ...STATES.idle, reason: 'wrong_value', onSubmit };
    for (const value of ['', '   ']) {
      const frame = draw({ ...chosen, source: { ...STATES.idle.source, value } });
      const send = within(frame).getByTestId(`${STATES.idle.testID}-send`);
      expect(send.getAttribute('aria-disabled'), `"${value}"`).toBe('true');
      fireEvent.click(send);
    }
    expect(onSubmit).not.toHaveBeenCalled();
    // With a reason and a link it sends.
    const frame = draw({
      ...chosen,
      source: { ...STATES.idle.source, value: 'https://www.fec.gov/data/committee/C00000001/' },
    });
    const send = within(frame).getByTestId(`${STATES.idle.testID}-send`);
    expect(send.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(send);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // What is typed reaches the caller as typed: the sheet opens no link and reads none.
    const onChange = vi.fn<(value: string) => void>();
    const typing = draw({ ...chosen, source: { ...STATES.idle.source, onChange } });
    fireEvent.change(within(typing).getByTestId(`${STATES.idle.testID}-source`), {
      target: { value: 'https://www.fec.gov/' },
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('https://www.fec.gov/');
    expect(typing.querySelectorAll('a, [role="link"], img, iframe')).toHaveLength(0);
  });

  it('one reason draws no group', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn<() => void>();
    const fixture = STATES.oneReason;
    const frame = draw(fixture);
    expect(within(frame).queryByRole('radiogroup')).toBeNull();
    expect(within(frame).queryAllByRole('radio')).toHaveLength(0);
    expect(within(frame).queryByTestId(`${fixture.testID}-reason`)).toBeNull();
    // A list of one reason draws no group either.
    const single = draw({ ...fixture, reasons: [STATES.idle.reasons[0]] });
    expect(within(single).queryByRole('radiogroup')).toBeNull();
    // The one reason is already the report's, so a link is all the form needs.
    const linked = draw({
      ...fixture,
      onSubmit,
      source: { ...fixture.source, value: 'https://www.fec.gov/data/committee/C00000001/' },
    });
    fireEvent.click(within(linked).getByTestId(`${fixture.testID}-send`));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('link error under the field', () => {
    setViewport(...COMPACT);
    const fixture = STATES.invalidLink;
    const frame = draw(fixture);
    const inside = within(frame);
    // The sentence is the field's status line, said as it appears, and stands after the field.
    const alert = inside.getByRole('alert');
    expect(alert.textContent).toBe(fixture.source.error);
    const field = inside.getByTestId(`${fixture.testID}-source`);
    expect(follows(field, alert)).toBe(true);
    expect(follows(alert, inside.getByTestId(`${fixture.testID}-note`))).toBe(true);
    // The field is described by that line, so the sentence is read with the field.
    expect(alert.id).not.toBe('');
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    expect(inside.getByText(fixture.source.error).style.color).toBe(written(color.light.danger));
    // It is not the notice over the button, which is for every other refusal.
    expect(inside.queryByTestId(`${fixture.testID}-error`)).toBeNull();
    const other = draw(STATES.error);
    const notice = within(other).getByTestId(`${STATES.error.testID}-error`);
    expect(notice.textContent).toBe(STATES.error.error);
    expect(notice.getAttribute('role')).toBe('alert');
    expect(follows(within(other).getByTestId(`${STATES.error.testID}-note`), notice)).toBe(true);
    expect(follows(notice, within(other).getByTestId(`${STATES.error.testID}-send`))).toBe(true);
    // What was typed stays in the field.
    expect(field).toHaveProperty('value', fixture.source.value);
  });

  it('sent states', () => {
    setViewport(...COMPACT);
    for (const state of SENT) {
      const fixture = ALL[state];
      const sent = fixture.sent;
      if (sent === null) {
        throw new Error('the state holds no sent words');
      }
      const onClose = vi.fn<() => void>();
      const frame = draw({ ...fixture, onClose });
      const inside = within(frame);
      // "Report sent." in the title role, then what happens next and by when, in body.
      const title = inside.getByTestId(`${fixture.testID}-sent`);
      expect(title.textContent, state).toBe(sent.title);
      expect(title.style.fontSize, state).toBe('28px');
      const body = inside.getByText(sent.body);
      const due = inside.getByText(sent.due);
      expect(body.style.fontSize, state).toBe('16px');
      expect(due.style.fontSize, state).toBe('16px');
      expect(follows(title, body), state).toBe(true);
      expect(follows(body, due), state).toBe(true);
      // The form is gone, and nothing celebrates: no picture and no color but the text's.
      for (const part of ['source', 'note', 'send', 'reason', 'error']) {
        expect(inside.queryByTestId(`${fixture.testID}-${part}`), `${state} ${part}`).toBeNull();
      }
      expect(frame.querySelectorAll('img, svg, canvas'), state).toHaveLength(0);
      expect(title.style.color, state).toBe(written(color.light.text));
      // The one button closes the sheet.
      const done = inside.getByTestId(`${fixture.testID}-done`);
      expect(done.textContent, state).toBe(sent.doneLabel);
      expect(follows(due, done), state).toBe(true);
      fireEvent.click(done);
      expect(onClose, state).toHaveBeenCalledTimes(1);
    }
    expect(within(draw(STATES.sentHeld)).getByText(/Under review/)).toBeDefined();
    expect(within(draw(STATES.sentQueued)).queryByText(/Under review/)).toBeNull();
  });

  it('while sending the form waits', () => {
    setViewport(...COMPACT);
    const onSubmit = vi.fn<() => void>();
    const frame = draw({ ...STATES.sending, onSubmit });
    const inside = within(frame);
    const send = inside.getByTestId(`${STATES.sending.testID}-send`);
    expect(send.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(inside.getByTestId(`${STATES.sending.testID}-source`)).toHaveProperty('disabled', true);
    expect(inside.getByTestId(`${STATES.sending.testID}-note`)).toHaveProperty('disabled', true);
  });

  it('claim helper shows', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const fixture = STATES.claimHelper;
      const frame = draw(fixture, { theme });
      const inside = within(frame);
      // The line stands between the note and the button that sends, in the secondary caption.
      const helper = inside.getByText(fixture.helper);
      expect(helper.style.fontSize, theme).toBe('13px');
      expect(helper.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(follows(inside.getByTestId(`${fixture.testID}-note`), helper), theme).toBe(true);
      expect(follows(helper, inside.getByTestId(`${fixture.testID}-send`)), theme).toBe(true);
      // One reason: no choice is drawn.
      expect(inside.queryByRole('radiogroup'), theme).toBeNull();
      expect(inside.queryByTestId(`${fixture.testID}-reason`), theme).toBeNull();
    }
    // A report on anything else has no such line.
    const idle = draw(STATES.idle);
    expect(within(idle).queryByText(STATES.claimHelper.helper)).toBeNull();
    // The line is the caller's words: without them nothing is drawn in its place.
    const without = draw({ ...STATES.claimHelper, helper: null });
    expect(within(without).queryByText(STATES.claimHelper.helper)).toBeNull();
    // After sending, the form gives way and the line goes with it.
    const sent = draw({ ...STATES.sentQueued, helper: STATES.claimHelper.helper });
    expect(within(sent).queryByText(STATES.claimHelper.helper)).toBeNull();
  });

  it('closed draws nothing', () => {
    cleanup();
    renderWithProviders(<RecordReportSheet {...STATES.idle} open={false} />);
    expect(screen.queryByTestId(STATES.idle.testID)).toBeNull();
    expect(screen.queryByText(STATES.idle.title)).toBeNull();
  });

  it('asks for no name and no address', () => {
    setViewport(...COMPACT);
    for (const state of FORMS) {
      const frame = draw(ALL[state]);
      // Two fields, the link and the note, and no other.
      expect(frame.querySelectorAll('input, textarea'), state).toHaveLength(2);
      expect(
        frame.querySelectorAll('input[type="email"], input[inputmode="email"]'),
        state,
      ).toHaveLength(0);
    }
  });
});

describe('a window that changes its width', () => {
  it('keeps the open report, and the focus in the field', () => {
    for (const [from, to] of [
      [COMPACT, EXPANDED],
      [EXPANDED, COMPACT],
    ] as const) {
      setViewport(from[0], from[1]);
      const sheet = draw(ALL.idle);
      const field = screen.getByTestId(`${ALL.idle.testID}-source`);
      field.focus();
      for (const [width, height] of [to, from]) {
        setViewport(width, height);
        expect(screen.getByTestId(ALL.idle.testID), String(width)).toBe(sheet);
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });
});
