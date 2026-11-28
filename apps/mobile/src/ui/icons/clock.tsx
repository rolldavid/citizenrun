import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ClockIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 7.500V12l3 2',
      filled: false,
    },
    props,
  );
