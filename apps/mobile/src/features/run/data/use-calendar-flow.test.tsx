import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { calendar } from '@/platform/calendar';
import { calendarFake } from '@/test/platform/calendar';
import { sessionFake } from '@/test/platform/session';

import type { RunCalendarEvent } from './calendar-events';
import type { RunCalendarTexts } from './run-flows.types';
import { useCalendarFlow } from './use-calendar-flow';

const DECLARATION_ID = '01890000-0000-7000-8000-000000000391';
const SLUG = 'zz-fixture-county-county-treasurer';
const SOURCE = 'https://example.test/elections';

const EVENTS: readonly RunCalendarEvent[] = [
  {
    kind: 'opens',
    date: '2026-12-01',
    closesTime: null,
    timezone: 'America/New_York',
    sourceUrl: `${SOURCE}/opensOn`,
  },
  {
    kind: 'deadline',
    date: '2027-01-15',
    closesTime: '12:00',
    timezone: 'America/New_York',
    sourceUrl: `${SOURCE}/closesOn`,
  },
  {
    kind: 'petition',
    date: '2027-01-10',
    closesTime: null,
    timezone: 'America/New_York',
    sourceUrl: null,
  },
  {
    kind: 'election',
    date: '2027-03-02',
    closesTime: null,
    timezone: null,
    sourceUrl: `${SOURCE}/date`,
  },
];

const TEXTS: RunCalendarTexts = {
  ownCalendarName: 'Fixture calendar',
  byKey: {
    opens: { title: 'Filing opens', notes: 'Opens note' },
    deadline: { title: 'Filing deadline', notes: 'Deadline note' },
    petition: { title: 'Petition due', notes: 'Petition note' },
    election: { title: 'Election day', notes: 'Election note' },
  },
};

function renderFlow(events: readonly RunCalendarEvent[] = EVENTS) {
  return renderHook(() =>
    useCalendarFlow({ declarationId: DECLARATION_ID, officeSlug: SLUG, events }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useCalendarFlow', () => {
  it('granted adds the four dates', async () => {
    const { result } = renderFlow();
    expect(result.current.oneTap).toBe(true);
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(calendarFake.calls).toEqual([
      {
        op: 'addEvents',
        events: [
          { declarationId: DECLARATION_ID, kind: 'opens', date: '2026-12-01' },
          { declarationId: DECLARATION_ID, kind: 'deadline', date: '2027-01-15' },
          { declarationId: DECLARATION_ID, kind: 'petition', date: '2027-01-10' },
          { declarationId: DECLARATION_ID, kind: 'election', date: '2027-03-02' },
        ],
      },
    ]);
  });

  it('two reports are two events, each under its own key', async () => {
    const due = (key: string, date: string): RunCalendarEvent => ({
      kind: 'report',
      date,
      closesTime: null,
      timezone: null,
      sourceUrl: null,
      report: { key, name: 'Fixture report', disputed: false },
    });
    const { result } = renderFlow([due('zz_a-2027', '2027-01-20'), due('zz_b-2027', '2027-04-20')]);
    act(() => {
      result.current.onAdd({
        ...TEXTS,
        byKey: {
          'report-zz_a-2027': { title: 'Report A', notes: 'Note' },
          'report-zz_b-2027': { title: 'Report B', notes: 'Note' },
        },
      });
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(calendarFake.calls).toEqual([
      {
        op: 'addEvents',
        events: [
          { declarationId: DECLARATION_ID, kind: 'report-zz_a-2027', date: '2027-01-20' },
          { declarationId: DECLARATION_ID, kind: 'report-zz_b-2027', date: '2027-04-20' },
        ],
      },
    ]);
  });

  it('undetermined asks first', async () => {
    calendarFake.scriptPermission('undetermined');
    calendarFake.scriptRequestPermission('granted');
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(calendarFake.calls.map((call) => call.op)).toEqual(['requestPermission', 'addEvents']);
  });

  it('a refusal stops', async () => {
    calendarFake.scriptPermission('undetermined');
    calendarFake.scriptRequestPermission('denied');
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('denied');
    });
    expect(calendarFake.calls.map((call) => call.op)).toEqual(['requestPermission']);
  });

  it('blocked never asks', async () => {
    calendarFake.scriptPermission('blocked');
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('blocked');
    });
    expect(calendarFake.calls).toEqual([]);
  });

  it('a failure is shown', async () => {
    calendarFake.scriptAddEvents({ kind: 'failed', code: 'calendar.create_failed' });
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('failed');
    });
  });

  it('a refusal at the calendar is shown as blocked or denied', async () => {
    calendarFake.scriptAddEvents({ kind: 'denied', state: 'blocked' });
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('blocked');
    });
  });

  it('titles and notes come from the caller', async () => {
    sessionFake.setApiOrigin('http://10.0.2.2:8080');
    const addEvents = vi.spyOn(calendar, 'addEvents');
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(addEvents).toHaveBeenCalledTimes(1);
    expect(addEvents.mock.calls[0]).toEqual([
      [
        {
          declarationId: DECLARATION_ID,
          kind: 'opens',
          date: '2026-12-01',
          title: 'Filing opens',
          notes: 'Opens note',
          url: `${SOURCE}/opensOn`,
        },
        {
          declarationId: DECLARATION_ID,
          kind: 'deadline',
          date: '2027-01-15',
          title: 'Filing deadline',
          notes: 'Deadline note',
          url: `${SOURCE}/closesOn`,
        },
        {
          declarationId: DECLARATION_ID,
          kind: 'petition',
          date: '2027-01-10',
          title: 'Petition due',
          notes: 'Petition note',
          url: `http://10.0.2.2:8080/office/${SLUG}`,
        },
        {
          declarationId: DECLARATION_ID,
          kind: 'election',
          date: '2027-03-02',
          title: 'Election day',
          notes: 'Election note',
          url: `${SOURCE}/date`,
        },
      ],
      'Fixture calendar',
    ]);
  });

  it('no origin, no office link', async () => {
    sessionFake.setApiOrigin('');
    const addEvents = vi.spyOn(calendar, 'addEvents');
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(addEvents.mock.calls[0]?.[0].find((input) => input.kind === 'petition')?.url).toBeNull();
  });

  it('one call at a time', async () => {
    const { result } = renderFlow();
    act(() => {
      result.current.onAdd(TEXTS);
      result.current.onAdd(TEXTS);
    });
    await waitFor(() => {
      expect(result.current.status).toBe('added');
    });
    expect(calendarFake.calls.filter((call) => call.op === 'addEvents')).toHaveLength(1);
  });

  it('no dates, nothing to add', async () => {
    const { result } = renderFlow([]);
    act(() => {
      result.current.onAdd(TEXTS);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(calendarFake.calls).toEqual([]);
    expect(result.current.status).toBe('idle');
  });

  it('the web downloads the file', () => {
    calendarFake.setCapabilities({ oneTapSupported: false });
    const { result } = renderFlow();
    expect(result.current.oneTap).toBe(false);
    act(() => {
      result.current.onDownload();
    });
    expect(calendarFake.calls).toEqual([
      { op: 'downloadDeclarationFile', declarationId: DECLARATION_ID },
    ]);
  });
});
