import React from 'react';
import { Search, X } from 'lucide-react';
import { DateRangePicker } from './DateRangePicker';
import { toast } from '../lib/toast';

interface FilterOption {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'number' | 'select';
}

/**
 * Mobile soft keyboards (especially Amharic/Arabic layouts and predictive
 * text) silently inject INVISIBLE characters into text fields — zero-width
 * spaces, a non-breaking space, BOM, or bidirectional marks. These survive
 * `.trim()`, so a typed phone like "0924004654" is sent as
 * "0924004654\u200B" and the server's exact text match finds nothing —
 * which is why search worked on a laptop but came back empty on a phone.
 *
 * Stripping them is always safe: nobody ever intends to search for an
 * invisible character, and normal letters/digits/spaces are untouched.
 */
function sanitizeFilterValue(v: string): string {
  return v
    // Normalize every Unicode space (incl. non-breaking) to a plain space.
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Strip zero-width chars, BOM and bidirectional control marks.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
    // Strip ASCII / C1 control characters.
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
}

interface FilterBarProps {
  startDate: Date;
  endDate: Date;
  onStartDateChange: (date: Date) => void;
  onEndDateChange: (date: Date) => void;
  filters?: FilterOption[];
  /**
   * Optional callback fired when the user clicks "Clear". When provided,
   * the page is expected to reset every filter (including the date range)
   * to its default value. When omitted, the button is hidden.
   */
  onClear?: () => void;
}

export function FilterBar({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  filters,
  onClear,
}: FilterBarProps) {
  const activeCount = filters?.filter((f) => f.value).length ?? 0;

  return (
    <div className="bg-white p-4 rounded-lg shadow space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="w-full sm:flex-1 min-w-0">
          <DateRangePicker
            startDate={startDate}
            endDate={endDate}
            onStartDateChange={onStartDateChange}
            onEndDateChange={onEndDateChange}
          />
        </div>
        {filters?.map((filter) => (
          <div key={filter.label} className="w-full sm:flex-1 min-w-0 sm:min-w-[200px]">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {filter.label}
            </label>
            {filter.type === 'text' || filter.type === 'number' ? (
              <input
                type={filter.type}
                value={filter.value}
                onChange={(e) => filter.onChange(sanitizeFilterValue(e.target.value))}
                // Mobile browsers otherwise auto-capitalise, auto-correct or
                // autofill (often reformatting phone numbers with spaces),
                // which stops the reactive filters from matching. Turning
                // these off makes every text/number filter behave on phones
                // exactly like it does on desktop.
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode={filter.type === 'number' ? 'decimal' : 'search'}
                className="w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                placeholder={`Enter ${filter.label.toLowerCase()}`}
              />
            ) : (
              <select
                value={filter.value}
                onChange={(e) => filter.onChange(e.target.value)}
                className="w-full border border-gray-300 rounded-md shadow-sm py-2 pl-3 pr-10 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
              >
                <option value="">All</option>
                {filter.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            )}
          </div>
        ))}
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            disabled={activeCount === 0}
            className="inline-flex items-center px-4 py-2 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Reset all filters"
          >
            <X size={16} className="mr-2" />
            Clear
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            const active = filters?.filter((f) => f.value).length ?? 0;
            toast(
              active > 0
                ? `Filters applied (${active} active).`
                : 'Showing all results.',
            );
          }}
          className="inline-flex items-center px-4 py-2 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700"
        >
          <Search size={16} className="mr-2" />
          Search
        </button>
      </div>
    </div>
  );
}

export default FilterBar;
