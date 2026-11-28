import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CalendarIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M6.5 5.5H17.5A2.5 2.5 0 0 1 20 8V17.5A2.5 2.5 0 0 1 17.5 20H6.5A2.5 2.5 0 0 1 4 17.5V8A2.5 2.5 0 0 1 6.5 5.5ZM4 10h16M8 3.500v4M16 3.500v4',
      filled: false,
    },
    props,
  );
