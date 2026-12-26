import { useState } from 'react';
import { type AddressValue, Button } from '@crm/design-system';
import { CountryAddressInput } from '../../../lib/countryInputs';
import { addressPayload, EMPTY_ADDRESS } from '../lib/leadForm';

/** The address fields, with a way to empty them all: the search box alone cannot. */
export function LeadAddressEditor({
  value,
  onChange,
}: {
  value: AddressValue;
  onChange: (value: AddressValue) => void;
}) {
  // Remounts the fields once emptied: the search box keeps its own text.
  const [cleared, setCleared] = useState(0);
  return (
    <div className="space-y-2">
      <CountryAddressInput
        key={cleared}
        idPrefix="lead-inline"
        label=""
        value={value}
        onChange={onChange}
      />
      {addressPayload(value) && (
        <Button
          type="button"
          variant="ghost"
          color="neutral"
          size="xs"
          onClick={() => {
            onChange({ ...EMPTY_ADDRESS, country: value.country });
            setCleared((n) => n + 1);
          }}
        >
          Effacer l’adresse
        </Button>
      )}
    </div>
  );
}
