import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const LockIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M7.5 10.5H16.5A2.5 2.5 0 0 1 19 13V17.5A2.5 2.5 0 0 1 16.5 20H7.5A2.5 2.5 0 0 1 5 17.5V13A2.5 2.5 0 0 1 7.5 10.5ZM8 10.500V8a4 4 0 0 1 8 0v2.500',
      filled: false,
    },
    props,
  );
