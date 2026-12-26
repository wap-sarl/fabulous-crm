import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { AddressInput } from './address-input';
import type { AddressSuggestion, AddressValue } from './address-providers';

const SUGGESTION: AddressSuggestion = {
  id: 'port',
  placeId: 'port',
  label: '8 Boulevard du Port',
  description: '8 Boulevard du Port, 80000 Amiens',
};

/** A stored address; `onSearch` hears each text handed to the provider. */
function StoredAddress({ onSearch }: { onSearch: (query: string) => void }) {
  const [address, setAddress] = useState<AddressValue>({
    streetNumber: '12',
    street: 'Rue des Lilas',
    postalCode: '75001',
    city: 'Paris',
    country: 'FR',
  });
  const [fetchSuggestions] = useState(() => async (query: string) => {
    onSearch(query);
    return [SUGGESTION];
  });
  const [resolveDetails] = useState(() => async () => ({
    streetNumber: '8',
    street: 'Boulevard du Port',
    postalCode: '80000',
    city: 'Amiens',
  }));
  return (
    <AddressInput
      value={address}
      onChange={setAddress}
      fetchSuggestions={fetchSuggestions}
      resolveDetails={resolveDetails}
      debounceMs={20}
      className="max-w-md"
    />
  );
}

const meta = {
  title: 'Inputs/AddressInput',
  component: StoredAddress,
  args: { onSearch: fn() },
} satisfies Meta<typeof StoredAddress>;

export default meta;
type Story = StoryObj<typeof meta>;

const settled = () => new Promise((resolve) => setTimeout(resolve, 150));

/** The stored address goes to the provider only once something is typed, and a picked one is not searched again. */
export const SearchedOnceTyped: Story = {
  play: async ({ canvasElement, args }) => {
    const field = within(canvasElement).getByRole('combobox');
    await userEvent.click(field);
    await expect(field).toHaveValue('12 Rue des Lilas, 75001 Paris, FR');
    await settled();
    await expect(args.onSearch).not.toHaveBeenCalled();

    await userEvent.clear(field);
    await userEvent.type(field, '8 bou');
    await userEvent.click(await screen.findByRole('option', { name: /8 Boulevard du Port/ }));
    await waitFor(() => expect(field).toHaveValue('8 Boulevard du Port, 80000 Amiens, FR'));
    await expect(args.onSearch).toHaveBeenLastCalledWith('8 bou');
    const searches = args.onSearch.mock.calls.length;
    await userEvent.click(field);
    await settled();
    await expect(args.onSearch).toHaveBeenCalledTimes(searches);
  },
};
