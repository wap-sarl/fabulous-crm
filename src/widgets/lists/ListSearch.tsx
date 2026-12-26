import { Search } from 'lucide-react';
import { Input } from '@crm/design-system';

export interface SearchField {
  value: string;
  onChange: (value: string) => void;
}

export function ListSearch({
  value,
  onChange,
  placeholder,
  testId,
  autoFocus,
}: SearchField & {
  placeholder: string;
  testId?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="relative w-72 max-w-full">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-placeholder" />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="pl-9"
        autoFocus={autoFocus}
        data-testid={testId}
      />
    </div>
  );
}
