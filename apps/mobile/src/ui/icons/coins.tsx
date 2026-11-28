import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CoinsIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM14.500 9.300c-.500-.800-1.400-1.300-2.500-1.300-1.500 0-2.700.800-2.700 2s1.200 1.700 2.700 2 2.700.800 2.700 2-1.200 2-2.700 2c-1.100 0-2-.500-2.500-1.300M12 6.500V8M12 16v1.500',
      filled: false,
    },
    props,
  );
