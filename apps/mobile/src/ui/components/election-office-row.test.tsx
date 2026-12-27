import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { ElectionOfficeRow } from './election-office-row';
import type { ElectionOfficeRowProps } from './election-office-row';
import { STATES } from './election-office-row.fixtures';
import { ToastHost } from './toast';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const VIEWPORTS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

function draw(props: ElectionOfficeRowProps, textScale: 1 | 1.3 = 1): HTMLElement {
  cleanup();
  renderWithProviders(
    <ToastHost>
      <ElectionOfficeRow {...props} />
    </ToastHost>,
    { textScale },
  );
  return screen.getByTestId(props.testID);
}

const nameOf = (element: Element): string | null => element.getAttribute('aria-label');

describe('ElectionOfficeRow', () => {
  it('has the same words and at most three controls at each width and text size', () => {
    for (const [width, height] of VIEWPORTS) {
      setViewport(width, height);
      for (const textScale of [1, 1.3] as const) {
        for (const props of Object.values<ElectionOfficeRowProps>(STATES)) {
          const row = draw(props, textScale);
          // What a reader without the layout reads has a space between its parts.
          expect(row.textContent).toContain(
            [props.name, props.place, props.number].filter((part) => part !== null).join(' '),
          );
          expect(row.textContent.includes('May be out of date.')).toBe(props.note !== null);
          expect(within(row).getAllByRole('button').map(nameOf)).toEqual(
            [props.source.name, props.call?.name].filter((name) => name !== undefined),
          );
          expect(within(row).queryAllByRole('link').map(nameOf)).toEqual(
            props.page === null ? [] : [props.page.name],
          );
        }
      }
    }
  });

  it('stands its buttons beside the words, and under them at large text on a phone', () => {
    setViewport(360, 740);
    expect(draw(STATES.phone).style.flexDirection).toBe('row');
    expect(draw(STATES.phone, 1.3).style.flexDirection).not.toBe('row');
    setViewport(1440, 900);
    expect(draw(STATES.phone, 1.3).style.flexDirection).toBe('row');
  });

  it('calls through the function it is given, and says so where no app can call', async () => {
    const onOpenContact = vi.fn<ElectionOfficeRowProps['onOpenContact']>(() =>
      Promise.resolve('opened'),
    );
    draw({ ...STATES.phone, onOpenContact });
    const press = async (): Promise<void> => {
      await act(async () => {
        fireEvent.click(screen.getByTestId(`${STATES.phone.testID}-call`));
        await Promise.resolve();
      });
    };
    await press();
    expect(onOpenContact).toHaveBeenCalledExactlyOnceWith(STATES.phone.call?.target);
    expect(screen.queryByText(/^No app on this device/u)).toBeNull();
    onOpenContact.mockResolvedValue('failed');
    await press();
    expect(await screen.findByText(/^No app on this device/u)).toBeTruthy();
  });

  it('opens its footing on the name: the page it was read on and the day of the check', () => {
    draw(STATES.phone);
    const { source, testID } = STATES.phone;
    expect(screen.queryByText(source.checked)).toBeNull();
    fireEvent.click(screen.getByTestId(`${testID}-source`));
    expect(screen.getByText(new RegExp(source.checked, 'u'))).toBeTruthy();
    expect(
      screen.getAllByRole('link').filter((link) => link.getAttribute('href') === source.url),
    ).toHaveLength(1);
  });
});
