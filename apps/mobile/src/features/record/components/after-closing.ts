import type { ReportControl } from '@/ui/present/present-funding';

/** A report control that closes the vote detail before opening the report sheet: one overlay at a time. */
export function afterClosing(control: ReportControl, close: () => void): ReportControl {
  if (control === null || 'href' in control || 'disabled' in control) {
    return control;
  }
  return {
    label: control.label,
    onPress: () => {
      close();
      control.onPress();
    },
  };
}
