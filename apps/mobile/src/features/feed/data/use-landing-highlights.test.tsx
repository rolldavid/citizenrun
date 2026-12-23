import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useLandingHighlights } from './use-landing-highlights';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  setSessionPresence('absent');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSessionPresence();
});

describe('useLandingHighlights', () => {
  it('asks once the session is known, not before', async () => {
    resetSessionPresence();
    stub.use([
      { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [], strip: [] }) },
    ]);
    const { result } = renderHookWithClient(() => useLandingHighlights());
    await act(() => Promise.resolve());
    expect(stub.requests).toEqual([]);
    act(() => {
      setSessionPresence('absent');
    });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
  });

  it('gives the offices and the strip, which may be empty', async () => {
    const body = { offices: [], strip: [] };
    stub.use([{ method: 'GET', path: '/v1/landing', reply: json(200, body) }]);
    const { result } = renderHookWithClient(() => useLandingHighlights());
    expect(result.current).toEqual({ status: 'loading', highlights: null });
    await waitFor(() => {
      expect(result.current).toEqual({ status: 'ready', highlights: body });
    });
  });

  it('a failed read leaves the section out and is not repeated', async () => {
    stub.use([{ method: 'GET', path: '/v1/landing', reply: apiError(503, 'unavailable') }]);
    const { result } = renderHookWithClient(() => useLandingHighlights());
    await waitFor(() => {
      expect(result.current).toEqual({ status: 'error', highlights: null });
    });
    expect(stub.requests).toHaveLength(1);
  });
});
