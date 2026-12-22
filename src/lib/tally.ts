/** Numbers under names, nested as the query that counts groups them. */
export type Tally = { [key: string]: number | Tally };

function plus(a: Tally, b: Tally): Tally {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const had = sum[key];
    sum[key] =
      typeof value === 'number'
        ? (typeof had === 'number' ? had : 0) + value
        : plus(typeof had === 'object' ? had : {}, value);
  }
  return sum;
}

/** The tallies of the pages as one; `undefined` without a page. */
export function addUp<T extends Tally>(pages: T[]): T | undefined {
  return pages.length > 0 ? (pages.reduce<Tally>(plus, {}) as T) : undefined;
}
