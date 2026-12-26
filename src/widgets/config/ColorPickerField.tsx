import { useEffect, useId, useState } from 'react';
import { Input, Label, cn } from '@crm/design-system';
import { Check } from 'lucide-react';
import { follows, hexColorSchema } from '@crm/lib/backend';
import { DEFAULT_PRIMARY_COLOR } from '@crm/lib/brand';

/** Curated brand accents shown as one-click presets (includes the default). */
const PRESETS = [
  DEFAULT_PRIMARY_COLOR, // Graphite
  '#5b50f5', // Indigo
  '#2e7bff', // Blue
  '#0e8a8a', // Teal
  '#12a150', // Green
  '#b4740a', // Amber
  '#d23b3f', // Red
  '#c026d3', // Fuchsia
];

const normalize = (hex: string) => hex.trim().toLowerCase();

export interface ColorPickerFieldProps {
  label: string;
  /** Human hint under the field. */
  hint?: string;
  /** Current `#rrggbb` value; null/undefined falls back to the theme default. */
  value?: string | null;
  /** Called with a valid, lowercased `#rrggbb` whenever the color changes. */
  onChange: (hex: string) => void;
}

/** Shared by the setup wizard and the settings screen; only a valid `#rrggbb` value is emitted. */
export function ColorPickerField({ label, hint, value, onChange }: ColorPickerFieldProps) {
  const inputId = useId();
  const current =
    value && follows(hexColorSchema, value) ? normalize(value) : DEFAULT_PRIMARY_COLOR;
  // A local buffer lets the user type an incomplete hex without it being rejected mid-entry.
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);

  const commit = (raw: string) => {
    const hex = normalize(raw);
    if (follows(hexColorSchema, hex)) onChange(hex);
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((preset) => {
          const selected = normalize(preset) === current;
          return (
            <button
              key={preset}
              type="button"
              aria-label={preset}
              aria-pressed={selected}
              onClick={() => onChange(normalize(preset))}
              style={{ backgroundColor: preset }}
              className={cn(
                'flex size-8 items-center justify-center rounded-lg border border-border transition',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-soft',
                selected && 'ring-2 ring-primary ring-offset-2 ring-offset-card',
              )}
            >
              {selected && (
                <Check
                  className={cn(
                    'size-4',
                    preset === DEFAULT_PRIMARY_COLOR ? 'text-white' : 'text-primary-foreground',
                  )}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        {/* Native color well for arbitrary custom colors. */}
        <input
          id={inputId}
          type="color"
          value={current}
          onChange={(e) => onChange(normalize(e.target.value))}
          className="size-9 shrink-0 cursor-pointer rounded-lg border border-input bg-card p-0.5"
          aria-label="Couleur personnalisée"
        />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          }}
          spellCheck={false}
          className="w-32 font-mono"
          placeholder={DEFAULT_PRIMARY_COLOR}
        />
      </div>
      {hint && <p className="text-xs text-faint">{hint}</p>}
    </div>
  );
}
