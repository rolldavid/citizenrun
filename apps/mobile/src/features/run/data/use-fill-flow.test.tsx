import type { FormView } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pdf } from '@/platform/pdf';
import type { FormFillValues } from '@/platform/pdf';
import { PlatformError } from '@/platform/shared';
import { installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { pdfFake } from '@/test/platform/pdf';

import { useFillFlow } from './use-fill-flow';

const CHECKED_AT = '2026-11-09T12:00:00.000Z';
const PACKET = 'Prepared from official forms on fixture day.';

function fixtureForm(overrides: Partial<FormView>): FormView {
  return {
    id: '01890000-0000-7000-8000-000000000601',
    kind: 'declaration',
    title: 'Fixture declaration of candidacy',
    status: 'fillable',
    checkByHand: false,
    sourceUrl: 'https://example.test/forms/declaration.pdf',
    checkedAt: CHECKED_AT,
    preparedOn: '2026-11-09',
    sha256: 'a'.repeat(64),
    file: { key: 'forms/fixture.pdf', url: 'https://store.example.test/forms/fixture.pdf' },
    fieldMap: {
      fields: [
        {
          pdfName: 'Name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 40,
          note: null,
        },
        {
          pdfName: 'Address',
          type: 'text',
          source: 'address',
          optionValue: null,
          maxLength: null,
          note: null,
        },
        {
          pdfName: 'Office',
          type: 'text',
          source: 'office',
          optionValue: null,
          maxLength: null,
          note: null,
        },
      ],
      neverFill: [],
      flatten: true,
      rowsPerSheet: null,
    },
    ballotLine: null,
    jurisdictionId: null,
    officeTypeId: 'county-treasurer',
    sheetsToPrint: null,
    ...overrides,
  };
}

const DECLARATION_FORM = fixtureForm({});
const PETITION_FORM = fixtureForm({
  id: '01890000-0000-7000-8000-000000000602',
  kind: 'petition',
  title: 'Fixture nominating petition',
  sheetsToPrint: 11,
});
const LINK_ONLY_FORM = fixtureForm({
  id: '01890000-0000-7000-8000-000000000603',
  title: 'Fixture statement of organization',
  status: 'link_only',
  fieldMap: null,
  sourceUrl: 'https://example.test/forms/statement',
});
const FORMS: readonly FormView[] = [DECLARATION_FORM, PETITION_FORM, LINK_ONLY_FORM];

const VALUES: FormFillValues = {
  name: 'Ames Fixture',
  address: '1 Fixture Way, Wren County',
  office: 'Fixture County Treasurer',
  district: null,
  election_date: '2027-03-02',
  party: null,
};

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderFill() {
  return renderHook(() => useFillFlow({ forms: FORMS }));
}

async function fillOpen(
  result: ReturnType<typeof renderFill>['result'],
  formId: string,
  values: FormFillValues = VALUES,
  remember = false,
): Promise<void> {
  act(() => {
    result.current.onOpenForm(formId);
  });
  act(() => {
    result.current.fill?.onFill(values, remember, PACKET);
  });
  await waitFor(() => {
    expect(result.current.fill?.status).toBe('filled');
  });
}

describe('useFillFlow', () => {
  it('a link-only form opens its official address', () => {
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(LINK_ONLY_FORM.id);
    });
    expect(linksFake.calls).toEqual([{ op: 'openExternal', url: LINK_ONLY_FORM.sourceUrl }]);
    expect(result.current.fill).toBeNull();
  });

  it('a fillable form opens the sheet with remembered details', async () => {
    await pdf.remember(VALUES);
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    expect(result.current.fill?.status).toBe('editing');
    expect(result.current.fill?.form).toEqual(DECLARATION_FORM);
    await waitFor(() => {
      expect(result.current.fill?.remembered).toEqual(VALUES);
    });
    expect(result.current.fill?.rememberSupported).toBe(true);
    expect(result.current.fill?.outputs).toEqual(pdf.outputs);
  });

  it('fill passes copies and the packet line', async () => {
    const fill = vi.spyOn(pdf, 'fill');
    const { result } = renderFill();
    await fillOpen(result, PETITION_FORM.id);
    expect(pdfFake.calls).toContainEqual({
      op: 'fill',
      formId: PETITION_FORM.id,
      copies: 11,
      sources: ['name', 'address', 'office', 'election_date'],
    });
    expect(fill.mock.calls[0]?.[2]).toEqual({ copies: 11, packetNotice: PACKET });
    act(() => {
      result.current.fill?.onClose();
    });
    await fillOpen(result, DECLARATION_FORM.id);
    expect(pdfFake.calls).toContainEqual({
      op: 'fill',
      formId: DECLARATION_FORM.id,
      copies: 1,
      sources: ['name', 'address', 'office', 'election_date'],
    });
    expect(result.current.fill?.status).toBe('filled');
  });

  it('typed values reach only the filler', async () => {
    const secret = marker();
    const fill = vi.spyOn(pdf, 'fill');
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id, { ...VALUES, name: secret, address: secret });
    expect(fill.mock.calls[0]?.[1]).toMatchObject({ name: secret, address: secret });
    expect(stub.requests).toEqual([]);
    expect(JSON.stringify(stub.requests)).not.toContain(secret);
    expect(JSON.stringify(result.current)).not.toContain(secret);
    expect(JSON.stringify(pdfFake.calls)).not.toContain(secret);
  });

  it('remember on this device', async () => {
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id, VALUES, true);
    await waitFor(() => {
      expect(result.current.fill?.remembered).toEqual(VALUES);
    });
    const ops = pdfFake.calls.map((call) => call.op);
    expect(ops.slice(ops.indexOf('fill'))).toEqual(['fill', 'remember', 'loadRemembered']);
  });

  it('a failed remember keeps the form', async () => {
    vi.spyOn(pdf, 'remember').mockRejectedValueOnce(
      new PlatformError('pdf', 'pdf.remember_failed'),
    );
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id, VALUES, true);
    await waitFor(() => {
      expect(result.current.fill?.failure).toBe('remember_failed');
    });
    expect(result.current.fill?.status).toBe('filled');
  });

  it('too long goes back to editing', async () => {
    pdfFake.scriptFill({ kind: 'value_too_long', source: 'name', maxLength: 40 });
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    act(() => {
      result.current.fill?.onFill(VALUES, false, PACKET);
    });
    expect(result.current.fill?.status).toBe('filling');
    await waitFor(() => {
      expect(result.current.fill?.failure).toBe('value_too_long');
    });
    expect(result.current.fill?.status).toBe('editing');
    expect(result.current.fill?.failureDetail).toEqual({ source: 'name', maxLength: 40 });
  });

  it('a changed blank fails', async () => {
    const cases = [
      [{ kind: 'changed' }, 'changed'],
      [{ kind: 'download_failed' }, 'download_failed'],
      [{ kind: 'failed', code: 'pdf.fill_failed' }, 'fill_failed'],
    ] as const;
    for (const [outcome, failure] of cases) {
      pdfFake.scriptFill(outcome);
      const { result, unmount } = renderFill();
      act(() => {
        result.current.onOpenForm(DECLARATION_FORM.id);
      });
      act(() => {
        result.current.fill?.onFill(VALUES, false, PACKET);
      });
      await waitFor(() => {
        expect(result.current.fill?.status).toBe('failed');
      });
      expect(result.current.fill?.failure).toBe(failure);
      unmount();
    }
  });

  it('a failed sheet can be filled again', async () => {
    pdfFake.scriptFill({ kind: 'download_failed' });
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    act(() => {
      result.current.fill?.onFill(VALUES, false, PACKET);
    });
    await waitFor(() => {
      expect(result.current.fill?.status).toBe('failed');
    });
    pdfFake.scriptFill({
      kind: 'filled',
      document: { id: 'fake-document', fileName: 'form.pdf', byteLength: 1 },
    });
    act(() => {
      result.current.fill?.onFill(VALUES, false, PACKET);
    });
    await waitFor(() => {
      expect(result.current.fill?.status).toBe('filled');
    });
    expect(result.current.fill?.failure).toBeNull();
  });

  it('a filled form is made again with the edited details, and the old one is discarded', async () => {
    const fill = vi.spyOn(pdf, 'fill');
    const discard = vi.spyOn(pdf, 'discard');
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id);
    const edited = { ...VALUES, address: '2 Fixture Way, Wren County' };

    act(() => {
      result.current.fill?.onFill(edited, false, PACKET);
    });
    expect(result.current.fill?.status).toBe('filling');
    expect(discard).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(result.current.fill?.status).toBe('filled');
    });
    expect(fill.mock.calls.map((call) => call[1].address)).toEqual([
      VALUES.address,
      edited.address,
    ]);
  });

  it('a second press while the form is being made starts nothing', async () => {
    const fill = vi.spyOn(pdf, 'fill');
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    act(() => {
      result.current.fill?.onFill(VALUES, false, PACKET);
      result.current.fill?.onFill(VALUES, false, PACKET);
    });
    await waitFor(() => {
      expect(result.current.fill?.status).toBe('filled');
    });
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('outputs are called during the press', async () => {
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id);
    act(() => {
      result.current.fill?.onOutput('preview');
      expect(pdfFake.calls.at(-1)).toEqual({ op: 'output', action: 'preview' });
    });
  });

  it('a failed output is shown', async () => {
    pdfFake.scriptOutput('failed');
    const { result } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id);
    act(() => {
      result.current.fill?.onOutput('share');
    });
    await waitFor(() => {
      expect(result.current.fill?.failure).toBe('output_failed');
    });
    expect(result.current.fill?.status).toBe('filled');
  });

  it('close and unmount discard', async () => {
    const { result, unmount } = renderFill();
    await fillOpen(result, DECLARATION_FORM.id);
    act(() => {
      result.current.fill?.onClose();
    });
    expect(pdfFake.calls.filter((call) => call.op === 'discard')).toHaveLength(1);
    expect(result.current.fill).toBeNull();
    await fillOpen(result, DECLARATION_FORM.id);
    unmount();
    expect(pdfFake.calls.filter((call) => call.op === 'discard')).toHaveLength(2);
  });

  it('forget', async () => {
    await pdf.remember(VALUES);
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    await waitFor(() => {
      expect(result.current.fill?.remembered).toEqual(VALUES);
    });
    act(() => {
      result.current.fill?.onForget();
    });
    await waitFor(() => {
      expect(result.current.fill?.remembered).toBeNull();
    });
    expect(pdfFake.calls.at(-1)).toEqual({ op: 'forgetRemembered' });
  });

  it('what could not be forgotten says so and keeps its button', async () => {
    await pdf.remember(VALUES);
    pdfFake.scriptForgetPending(true);
    const { result } = renderFill();
    act(() => {
      result.current.onOpenForm(DECLARATION_FORM.id);
    });
    await waitFor(() => {
      expect(result.current.fill?.remembered).toEqual(VALUES);
    });
    act(() => {
      result.current.fill?.onForget();
    });
    await waitFor(() => {
      expect(result.current.fill?.failure).toBe('forget_failed');
    });
    expect(result.current.fill?.remembered).toEqual(VALUES);
  });
});
