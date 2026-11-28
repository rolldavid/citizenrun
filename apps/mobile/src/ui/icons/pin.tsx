import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const PinIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 21s-6.500-5.600-6.500-11a6.500 6.500 0 0 1 13 0c0 5.400-6.500 11-6.500 11zM12 7.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z',
      filled: false,
    },
    props,
  );
