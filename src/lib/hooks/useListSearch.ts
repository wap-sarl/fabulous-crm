import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/** The URL is the committed search. Keep typing local until the user pauses,
 * and cancel the pending change when navigation replaces the query. */
export function useListSearch() {
  const [params, setParams] = useSearchParams();
  const search = params.get('q')?.trim() ?? '';
  const [value, setValue] = useState(search);
  useEffect(() => {
    // Keep the space between two words when typing pauses just after it.
    setValue((current) => (current.trim() === search ? current : search));
  }, [search]);
  useEffect(() => {
    const term = value.trim();
    if (term === search) return;
    const timer = setTimeout(() => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (term) next.set('q', term);
          else next.delete('q');
          return next;
        },
        { replace: true },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [value, search, setParams]);
  return { search, searchField: { value, onChange: setValue }, pending: value.trim() !== search };
}
