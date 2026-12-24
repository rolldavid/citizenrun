import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const HelpIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM9.800 9.500a2.300 2.300 0 1 1 3.300 2.100c-.700.400-1.100.900-1.100 1.700M12 16.300v.010',
      filled: false,
    },
    props,
  );
