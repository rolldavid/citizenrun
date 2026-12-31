import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';

type CameraProps = {
  barcodeScannerSettings: { barcodeTypes: readonly string[] };
  onBarcodeScanned: (read: { data: string }) => void;
  onMountError: () => void;
  testID: string;
};
const drawn = vi.hoisted((): { props: unknown[] } => ({ props: [] }));
vi.mock('expo-camera', () => ({
  CameraView: (props: { testID: string }) => {
    drawn.props.push(props);
    return <div data-testid={props.testID} />;
  },
}));

const native = await vi.importActual<typeof NativeIndex>('./index.native');
const web = await vi.importActual<typeof WebIndex>('./index.web');

describe('scan', () => {
  it('reads QR codes on phones and tells their text', () => {
    const onCode = vi.fn();
    const onFailed = vi.fn();
    render(<native.scan.Surface onCode={onCode} onFailed={onFailed} testID="scan" />);
    expect(native.scan.supported).toBe(true);
    expect(screen.getByTestId('scan')).toBeTruthy();
    const props = drawn.props.at(-1) as CameraProps;
    expect(props.barcodeScannerSettings.barcodeTypes).toEqual(['qr']);
    props.onBarcodeScanned({ data: 'fixture' });
    expect(onCode).toHaveBeenCalledWith('fixture');
    props.onMountError();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('reads nothing in a browser, and draws no camera', () => {
    const { container } = render(
      <web.scan.Surface onCode={vi.fn()} onFailed={vi.fn()} testID="scan" />,
    );
    expect(web.scan.supported).toBe(false);
    expect(container.innerHTML).toBe('');
  });
});
