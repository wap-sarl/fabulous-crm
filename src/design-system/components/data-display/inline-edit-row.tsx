import * as React from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { cn } from '../../theme/utils';
import { Spinner } from '../feedback/spinner';
import { HelperText } from '../inputs/helper-text';
import { IconButton } from '../inputs/icon-button';

interface InlineEditor<T> {
  id: string;
  value: T;
  onChange: (value: T) => void;
  /** Leave the edit without saving, e.g. when a list closes on no choice. */
  onClose: () => void;
  invalid: boolean;
}

interface InlineEditRowProps<T> {
  label: string;
  /** The stored value, which the edit starts from. */
  value: T;
  /** The stored value as it reads; a link in it still leads where it goes. */
  display: React.ReactNode;
  /** Render the value in mono (dates, counts, ids). */
  mono?: boolean;
  /** `stacked` puts a wide editor under the label; `block` has no visible label, for a card that holds one text. */
  layout?: 'row' | 'stacked' | 'block';
  /** A choice is saved as soon as it is made, with nothing to confirm. */
  saveOnChange?: boolean;
  validate?: (value: T) => string | null;
  /** False keeps the edit open, with what was typed. */
  onSave: (value: T) => Promise<boolean>;
  children: (editor: InlineEditor<T>) => React.ReactNode;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const focusField = (form: HTMLFormElement | null) =>
  form
    ?.querySelector<HTMLElement>('input:not([type=checkbox]), textarea, [role=checkbox]')
    ?.focus();

/** A KeyValueRow edited in place: Enter saves, Escape gives up. */
function InlineEditRow<T>({
  label,
  value,
  display,
  mono,
  layout = 'row',
  saveOnChange = false,
  validate,
  onSave,
  children,
}: InlineEditRowProps<T>) {
  const id = React.useId();
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState(value);
  // Read at submit: a field may settle its value on the blur that comes just before.
  const draftRef = React.useRef(value);
  // What the edit started from: `value` moves on when someone else saves in the meantime.
  const baseRef = React.useRef(value);
  const formRef = React.useRef<HTMLFormElement>(null);
  const pencilRef = React.useRef<HTMLButtonElement>(null);
  const wasEditing = React.useRef(false);

  React.useEffect(() => {
    if (editing) focusField(formRef.current);
    // The keyboard goes back to where the edit started, unless it has already moved on.
    else if (wasEditing.current && document.activeElement === document.body)
      pencilRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const start = () => {
    if (saving) return;
    baseRef.current = value;
    draftRef.current = value;
    setDraft(value);
    setError(null);
    setEditing(true);
  };

  const commit = async () => {
    if (saving) return;
    const next = draftRef.current;
    const problem = validate?.(next) ?? null;
    setError(problem);
    if (problem) {
      focusField(formRef.current);
      return;
    }
    if (same(next, baseRef.current)) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      if (await onSave(next)) {
        baseRef.current = next;
        // Typed since the save left: the edit goes on.
        if (same(draftRef.current, next)) setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const change = (next: T) => {
    draftRef.current = next;
    setDraft(next);
    setError(null);
    if (saveOnChange) void commit();
  };

  const rowClass = 'border-b border-border py-2.5 last:border-b-0';
  const labelClass = 'shrink-0 text-[12.5px] text-faint';

  if (!editing) {
    return (
      <div
        className={cn(
          'group/inline flex items-baseline justify-between gap-4',
          layout !== 'block' && rowClass,
        )}
      >
        {layout !== 'block' && <span className={labelClass}>{label}</span>}
        <span
          className={cn(
            'flex min-w-0 items-baseline gap-1.5',
            layout === 'block' && 'w-full flex-row-reverse justify-between',
          )}
        >
          {saving ? (
            <Spinner size="sm" className="shrink-0 self-center" />
          ) : (
            <button
              ref={pencilRef}
              type="button"
              onClick={start}
              aria-label={`Modifier : ${label}`}
              className="shrink-0 cursor-pointer -my-1 self-center rounded-md p-1 text-faint opacity-0 outline-none transition-opacity hover:text-ink focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-primary/25 group-hover/inline:opacity-100 pointer-coarse:opacity-100"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
          )}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the keyboard has the pencil; a button would make the text impossible to select */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: same */}
          <span
            onClick={(e) => {
              if ((e.target as Element).closest('a')) return;
              // Selecting the value to copy it is not asking to edit it.
              if (window.getSelection()?.toString()) return;
              start();
            }}
            className={cn(
              '-mx-1.5 min-w-10 cursor-text break-words rounded-md px-1.5 transition-colors hover:bg-accent',
              layout === 'block'
                ? 'flex-1 whitespace-pre-wrap text-sm leading-relaxed text-body'
                : 'text-right text-[13px] font-medium text-body',
              mono && 'font-mono text-[12.5px]',
            )}
          >
            {display}
          </span>
        </span>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        void commit();
      }}
      onKeyDown={(e) => {
        // A list or a calendar of the field handles its own keys, from outside the form.
        if (e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
        if (e.key === 'Escape') setEditing(false);
        else if (
          e.key === 'Enter' &&
          (e.metaKey || e.ctrlKey) &&
          e.target instanceof HTMLTextAreaElement
        )
          e.currentTarget.requestSubmit();
      }}
      className={cn(
        layout !== 'block' && rowClass,
        layout === 'row' && 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5',
        layout === 'stacked' && 'flex flex-col gap-1.5',
      )}
    >
      {layout !== 'block' && (
        <label htmlFor={id} className={labelClass}>
          {label}
        </label>
      )}
      <div className={cn('min-w-0', layout === 'row' && 'flex-[0_1_22rem]')}>
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            {children({
              id,
              value: draft,
              onChange: change,
              onClose: () => setEditing(false),
              invalid: error !== null,
            })}
          </div>
          {!saveOnChange && (
            <IconButton
              type="submit"
              variant="primary"
              size="sm"
              aria-label="Enregistrer"
              loading={saving}
            >
              {!saving && <Check className="size-4" />}
            </IconButton>
          )}
          <IconButton
            type="button"
            size="sm"
            aria-label="Annuler"
            disabled={saving}
            onClick={() => setEditing(false)}
          >
            <X className="size-4" />
          </IconButton>
        </div>
        {error && (
          <HelperText variant="error" className="mt-1">
            {error}
          </HelperText>
        )}
      </div>
    </form>
  );
}

export { InlineEditRow };
