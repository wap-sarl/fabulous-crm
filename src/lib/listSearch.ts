/** Local collections use the same accent- and case-insensitive substring search. */
export function foldSearch(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterByName<T extends { name: string }>(rows: T[], search: string) {
  const term = foldSearch(search);
  return term ? rows.filter((row) => foldSearch(row.name).includes(term)) : rows;
}
