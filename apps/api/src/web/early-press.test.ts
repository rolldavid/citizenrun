import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { pageHashes, sha256Source } from '../config/csp.ts';
import { EARLY_PRESS, EARLY_PRESS_JS } from './early-press.ts';

type Mark = 'data-os-pressed' | 'data-os-entered' | 'aria-busy';

/** The one media query that holds here. */
const WIDE = '(min-width:600px)';

/** As much of an element as the script reads. */
class Control {
  readonly tagName: string;
  readonly set = new Map<string, string>();
  isFocused = false;
  constructor(tagName: 'BUTTON' | 'INPUT', group: string | null) {
    this.tagName = tagName;
    if (group !== null) this.set.set('data-os-group', group);
  }
  getAttribute(name: string): string | null {
    return this.set.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.set.set(name, value);
  }
  removeAttribute(name: string): void {
    this.set.delete(name);
  }
  closest(): Control | null {
    return this.tagName === 'BUTTON' ? this : null;
  }
  focus(): void {
    this.isFocused = true;
  }
  matches(): boolean {
    return this.tagName === 'INPUT';
  }
}

function view(...controls: Control[]) {
  const listeners = new Map<string, (event: object) => void>();
  const parentNode = {
    addEventListener: (name: string, listener: (event: object) => void) => {
      listeners.set(name, listener);
    },
    querySelector: () => controls.find((one) => one.getAttribute('data-os-focus') !== null) ?? null,
    querySelectorAll: (selector: string) => {
      const group = /="([^"]+)"/.exec(selector)?.[1];
      return controls.filter((one) => one.getAttribute('data-os-group') === group);
    },
  };
  runInNewContext(EARLY_PRESS_JS, {
    document: { currentScript: { parentNode } },
    matchMedia: (query: string) => ({ matches: query === WIDE }),
  });
  return (name: 'click' | 'keydown' | 'input', target: Control, more: object = {}) => {
    listeners.get(name)?.({ target, ...more });
  };
}

const marked = (control: Control, mark: Mark): string | null => control.getAttribute(mark);

describe('EARLY_PRESS_JS', () => {
  it('marks a press at once, in its order, and keeps one of a group alone', () => {
    const [sort, filters, map] = [
      new Control('BUTTON', 'panel'),
      new Control('BUTTON', 'panel'),
      new Control('BUTTON', 'mode'),
    ];
    const does = view(sort, filters, map);
    does('click', sort);
    expect([marked(sort, 'data-os-pressed'), marked(sort, 'aria-busy')]).toEqual(['1', 'true']);
    does('click', map);
    does('click', filters);
    expect([marked(sort, 'data-os-pressed'), marked(sort, 'aria-busy')]).toEqual([null, null]);
    expect([marked(map, 'data-os-pressed'), marked(filters, 'data-os-pressed')]).toEqual([
      '2',
      '3',
    ]);
    // Somebody who presses again because nothing opened yet takes nothing back.
    does('click', filters);
    expect(marked(filters, 'data-os-pressed')).toBe('4');
  });

  it('marks Enter in a field until more is typed, and nothing of a text that is still composed', () => {
    const search = new Control('INPUT', null);
    const does = view(search);
    does('keydown', search, { key: 'a', isComposing: false });
    does('keydown', search, { key: 'Enter', isComposing: true });
    expect(marked(search, 'data-os-entered')).toBeNull();
    does('keydown', search, { key: 'Enter', isComposing: false });
    expect(marked(search, 'data-os-entered')).toBe('1');
    does('input', search);
    expect(marked(search, 'data-os-entered')).toBeNull();
  });

  it('gives a field the focus in the windows it names, and in no other', () => {
    const [wide, phone] = [new Control('INPUT', null), new Control('INPUT', null)];
    wide.setAttribute('data-os-focus', WIDE);
    phone.setAttribute('data-os-focus', '(max-width:599px)');
    view(wide);
    view(phone);
    expect([wide.isFocused, phone.isFocused]).toEqual([true, false]);
  });

  it('reads no text, sends nothing, and the policy lets it run', () => {
    expect(EARLY_PRESS_JS).not.toMatch(/value|fetch|Beacon|Storage|cookie|console|location/i);
    expect(EARLY_PRESS).toBe(`<script>${EARLY_PRESS_JS}</script>`);
    expect(pageHashes.scripts).toContain(sha256Source(EARLY_PRESS_JS));
  });
});
