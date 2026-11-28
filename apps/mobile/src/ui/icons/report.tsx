import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ReportIcon: IconComponent = (props) =>
  drawIcon({ d: 'M5.500 21V4.500M5.500 5h12l-2.800 4 2.800 4h-12', filled: false }, props);
