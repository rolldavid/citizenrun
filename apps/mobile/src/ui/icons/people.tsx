import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const PeopleIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M9 5a3.200 3.200 0 1 0 0 6.400A3.200 3.200 0 0 0 9 5zM3 19.500a6 6 0 0 1 12 0M16 5.300a3.200 3.200 0 0 1 0 5.900M17.500 14.300a6 6 0 0 1 3.500 5.200',
      filled: false,
    },
    props,
  );
