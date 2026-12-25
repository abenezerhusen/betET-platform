import React from 'react';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { Calendar } from 'lucide-react';

interface DateRangePickerProps {
  startDate: Date;
  endDate: Date;
  onStartDateChange: (date: Date) => void;
  onEndDateChange: (date: Date) => void;
}

/**
 * Touch devices (phones/tablets) get the calendar as a CENTERED FULL-SCREEN
 * overlay (`withPortal`) instead of an inline popover: the popover renders
 * inside the app shell's scroll container and gets clipped / pushed
 * off-screen on small viewports, which made the date filters unusable on
 * phones. On touch we also render the field through `TouchDateInput` so the
 * on-screen keyboard never pops up over the calendar (`inputMode="none"`).
 *
 * NOTE: we deliberately do NOT pass react-datepicker's `readOnly` prop on
 * touch. In react-datepicker v6 `readOnly` doesn't just block typing — it
 * stops the calendar from ever opening (isCalendarOpen / handleFocus /
 * onInputClick all short-circuit on readOnly), which made the date filter
 * completely unusable on phones (tapping the field did nothing). Using
 * `inputMode="none"` keeps the keyboard suppressed while the tap still opens
 * the full-screen calendar. Desktop (mouse) behaviour is unchanged.
 */
const IS_TOUCH =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

// Custom input used only on touch devices: suppresses the virtual keyboard
// (`inputMode="none"`) without blocking the calendar from opening. `inputMode`
// is applied after the spread so react-datepicker's forwarded props can't
// override it.
const TouchDateInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function TouchDateInput(props, ref) {
  return <input ref={ref} {...props} inputMode="none" />;
});

export function DateRangePicker({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}: DateRangePickerProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-4">
      <div className="relative">
        <DatePicker
          selected={startDate}
          onChange={onStartDateChange}
          selectsStart
          startDate={startDate}
          endDate={endDate}
          withPortal={IS_TOUCH}
          customInput={IS_TOUCH ? <TouchDateInput /> : undefined}
          className="w-full sm:w-auto pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
        />
        <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
      </div>
      <span className="text-gray-500">to</span>
      <div className="relative">
        <DatePicker
          selected={endDate}
          onChange={onEndDateChange}
          selectsEnd
          startDate={startDate}
          endDate={endDate}
          minDate={startDate}
          withPortal={IS_TOUCH}
          customInput={IS_TOUCH ? <TouchDateInput /> : undefined}
          className="w-full sm:w-auto pl-10 pr-4 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
        />
        <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
      </div>
    </div>
  );
}