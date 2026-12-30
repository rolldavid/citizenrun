import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const SmileIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM8.300 14c.8 1.300 2.100 2 3.700 2s2.900-.7 3.700-2M9.200 9.700v.010M14.800 9.700v.010',
      filled: false,
    },
    props,
  );
