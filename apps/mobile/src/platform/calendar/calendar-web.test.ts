import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type * as WebIndex from './index.web';
import type { CalendarModule } from './types';

// The web file in unit:mobile with the browser globals it reads stubbed (the test seam's rule for web files).

type FakeAnchor = {
  href: string;
  attributes: Map<string, string>;
  setAttribute: (name: string, value: string) => void;
  click: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
};

const DECLARATION = '0195d2c4-0000-7000-8000-000000000001';
const FEED = {
  url: 'https://example.test/v1/calendar/tok.ics',
  webcalUrl: 'webcal://example.test/v1/calendar/tok.ics',
};
const USER_AGENTS = {
  iPhone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iPad: 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iPod: 'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
  Macintosh:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
} as const;
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

const anchors: FakeAnchor[] = [];
const body = { appendChild: vi.fn((node: FakeAnchor) => node) };
const doc = {
  createElement: vi.fn((tag: string): FakeAnchor => {
    if (tag !== 'a') throw new Error('fixture: only anchors');
    const anchor: FakeAnchor = {
      href: '',
      attributes: new Map(),
      setAttribute(name, value) {
        anchor.attributes.set(name, value);
      },
      click: vi.fn(),
      remove: vi.fn(),
    };
    anchors.push(anchor);
    return anchor;
  }),
  body,
};
const win = { location: { href: 'https://example.test/office/fixture/run' } };
const clipboard = { writeText: vi.fn<(text: string) => Promise<void>>() };
const nav = { userAgent: USER_AGENTS.windows as string, clipboard };

function storageStub() {
  return {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
  };
}
const local = storageStub();
const session = storageStub();
const idb = { open: vi.fn(), deleteDatabase: vi.fn() };

let calendar: CalendarModule;
let consoleSpies: MockInstance[] = [];

beforeEach(async () => {
  anchors.length = 0;
  body.appendChild.mockClear();
  doc.createElement.mockClear();
  win.location.href = 'https://example.test/office/fixture/run';
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  nav.userAgent = USER_AGENTS.windows;
  for (const stub of [local, session]) {
    for (const fn of Object.values(stub)) fn.mockClear();
  }
  idb.open.mockClear();
  idb.deleteDatabase.mockClear();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('indexedDB', idb);
  consoleSpies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  calendar = (await vi.importActual<typeof WebIndex>('./index.web')).calendar;
});

afterEach(() => {
  // Nothing is stored in the browser and nothing is logged, in any case.
  for (const stub of [local, session]) {
    expect(stub.setItem).not.toHaveBeenCalled();
    expect(stub.removeItem).not.toHaveBeenCalled();
    expect(stub.clear).not.toHaveBeenCalled();
  }
  expect(idb.open).not.toHaveBeenCalled();
  expect(idb.deleteDatabase).not.toHaveBeenCalled();
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  vi.unstubAllGlobals();
});

describe('calendar on the web', () => {
  it('the web adds nothing', async () => {
    expect(calendar.oneTapSupported).toBe(false);
    expect(calendar.updatesSupported).toBe(false);
    await expect(calendar.getPermission()).resolves.toBe('unsupported');
    await expect(calendar.requestPermission()).resolves.toBe('unsupported');
    await expect(
      calendar.addEvents(
        [
          {
            declarationId: DECLARATION,
            kind: 'deadline',
            date: '2027-03-05',
            title: 'Fixture deadline',
            notes: 'Fixture notes',
            url: null,
          },
        ],
        'Fixture deadlines',
      ),
    ).resolves.toEqual({ kind: 'unsupported' });
    await expect(
      calendar.removeDeclarationEvents(DECLARATION, {
        ownCalendarName: 'Fixture',
        titles: [],
        reportTitleEnd: ' due',
        ownLines: ['Fixture'],
        closingStart: 'Closes at ',
      }),
    ).resolves.toBe('unsupported');
    await expect(calendar.finishRemovals()).resolves.toBeUndefined();
    expect(doc.createElement).not.toHaveBeenCalled();
  });

  it('downloads the calendar file', () => {
    expect(calendar.downloadDeclarationFile(DECLARATION)).toBe('started');
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0];
    if (anchor === undefined) throw new Error('no anchor');
    expect(anchor.href).toBe(`/v1/declarations/${DECLARATION}/calendar.ics`);
    expect(anchor.attributes.get('download')).toBe('');
    expect(body.appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    const order = [body.appendChild, anchor.click, anchor.remove].map(
      (fn) => fn.mock.invocationCallOrder[0] ?? 0,
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(3);
  });

  it('the file path is encoded', () => {
    calendar.downloadDeclarationFile('a/b?c');
    expect(anchors[0]?.href).toBe('/v1/declarations/a%2Fb%3Fc/calendar.ics');
  });

  it('webcal on Apple devices', () => {
    for (const ua of [
      USER_AGENTS.iPhone,
      USER_AGENTS.iPad,
      USER_AGENTS.iPod,
      USER_AGENTS.Macintosh,
    ]) {
      nav.userAgent = ua;
      expect(calendar.subscribeLink(FEED)).toBe(FEED.webcalUrl);
    }
    for (const ua of [USER_AGENTS.androidChrome, USER_AGENTS.windows]) {
      nav.userAgent = ua;
      expect(calendar.subscribeLink(FEED)).toBe(FEED.url);
    }
  });

  it('the web hands the link over', async () => {
    await expect(calendar.openSubscribeLink(FEED.webcalUrl)).resolves.toBe('opened');
    expect(win.location.href).toBe(FEED.webcalUrl);
    expect(clipboard.writeText).not.toHaveBeenCalled();

    await expect(calendar.openSubscribeLink(FEED.url)).resolves.toBe('copied');
    expect(clipboard.writeText).toHaveBeenCalledWith(FEED.url);

    clipboard.writeText.mockRejectedValue(new Error('fixture'));
    await expect(calendar.openSubscribeLink(FEED.url)).resolves.toBe('failed');

    win.location.href = 'https://example.test/office/fixture/run';
    await expect(calendar.openSubscribeLink('ftp://x')).resolves.toBe('failed');
    expect(win.location.href).toBe('https://example.test/office/fixture/run');
  });

  it('no clipboard answers failed', async () => {
    vi.stubGlobal('navigator', { userAgent: USER_AGENTS.windows });
    await expect(calendar.openSubscribeLink(FEED.url)).resolves.toBe('failed');
  });

  it('nothing is stored', async () => {
    // Every member once; the stubs are checked after each case as well.
    calendar.downloadDeclarationFile(DECLARATION);
    calendar.subscribeLink(FEED);
    await calendar.openSubscribeLink(FEED.webcalUrl);
    await calendar.openSubscribeLink(FEED.url);
    await calendar.getPermission();
    await calendar.requestPermission();
    await calendar.addEvents([], 'Fixture deadlines');
    await calendar.removeDeclarationEvents(DECLARATION, {
      ownCalendarName: 'Fixture',
      titles: [],
      reportTitleEnd: ' due',
      ownLines: ['Fixture'],
      closingStart: 'Closes at ',
    });
    for (const stub of [local, session]) {
      expect(stub.setItem).not.toHaveBeenCalled();
    }
    expect(idb.open).not.toHaveBeenCalled();
  });
});
