import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const HeartFilledIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 20.200c-4.400-3.200-7.800-6.300-7.800-10A4.400 4.400 0 0 1 12 7.400a4.400 4.400 0 0 1 7.800 2.800c0 3.700-3.400 6.800-7.800 10z',
      filled: true,
    },
    props,
  );
