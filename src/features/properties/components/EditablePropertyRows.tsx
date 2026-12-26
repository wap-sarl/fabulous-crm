import {
  InlineEditRow,
  KeyValueRow,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@crm/design-system';
import type { PropertyValue } from '@crm/lib/backend';
import { useVerifyRpps } from '../hooks/useVerifyRpps';
import {
  formatPropertyValue,
  hasPropertyValue,
  validatePropertyValue,
} from '../lib/customProperties';
import { propertyTypeUi } from '../lib/propertyTypes';
import type { PropertyDefinitionRow } from '../types';

interface EditablePropertyRowsProps {
  definitions: PropertyDefinitionRow[];
  values: Record<string, PropertyValue> | undefined;
  /** `null` removes the value; false keeps the edit open. */
  onSave: (definitionId: string, value: PropertyValue | null) => Promise<boolean>;
  /** Person's first/last name (leads), used to cross-check the RPPS practitioner card. */
  firstName?: string;
  lastName?: string;
}

/** Sentinel for the "no selection" item of a select (Radix forbids ''). */
const NONE = '__none__';

/** The options of a property with one choice among a few, null for any other; a yes/no is one, so that it can also be left blank. */
function choicesOf(def: PropertyDefinitionRow): { value: string; label: string }[] | null {
  if (def.type === 'select' || def.type === 'radio') return def.options ?? [];
  if (def.type === 'boolean')
    return [
      { value: 'true', label: 'Oui' },
      { value: 'false', label: 'Non' },
    ];
  return null;
}

/** Every custom property of a record, set or not, edited in place; a computed one belongs to the engine and is only read, once it has a value. */
export function EditablePropertyRows({
  definitions,
  values,
  onSave,
  firstName,
  lastName,
}: EditablePropertyRowsProps) {
  const verifyRpps = useVerifyRpps();

  return (
    <>
      {definitions.map((def) => {
        const stored = values?.[def._id];
        const display = formatPropertyValue(def, stored);
        if (def.computed) {
          return hasPropertyValue(stored) ? (
            <KeyValueRow key={def._id} label={def.label}>
              {display}
            </KeyValueRow>
          ) : null;
        }

        const choices = choicesOf(def);
        const wide = def.type === 'checkbox' || def.type === 'rpps';
        return (
          <InlineEditRow<PropertyValue | undefined>
            key={def._id}
            label={def.label}
            layout={wide ? 'stacked' : 'row'}
            value={stored}
            display={display}
            saveOnChange={choices !== null}
            validate={(v) => validatePropertyValue(def, v)}
            onSave={(v) => onSave(def._id, v ?? null)}
          >
            {({ id, value, onChange, onClose, invalid }) =>
              choices ? (
                <Select
                  defaultOpen
                  value={value === undefined ? NONE : String(value)}
                  onValueChange={(v) =>
                    onChange(v === NONE ? undefined : def.type === 'boolean' ? v === 'true' : v)
                  }
                  onOpenChange={(open) => !open && onClose()}
                >
                  <SelectTrigger id={id}>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>—</SelectItem>
                    {choices.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                propertyTypeUi(def.type).renderInput({
                  id,
                  def,
                  value,
                  onChange,
                  // The e-mail field writes its own message, and the row already does.
                  invalid: invalid && def.type !== 'email',
                  context: { firstName, lastName, verifyRpps },
                })
              )
            }
          </InlineEditRow>
        );
      })}
    </>
  );
}
