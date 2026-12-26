export function filterUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function isNotDeleted<T extends { deletedAt?: number | null }>(doc: T): boolean {
  return !doc.deletedAt;
}

export function sortByOrder<T extends { order?: number | null }>(a: T, b: T): number {
  return (a.order ?? Infinity) - (b.order ?? Infinity);
}

/** PATCH → Convex patch: `null` clears (patched as undefined); clearing an absent field is a no-op. */
export function patchOf(
  current: Record<string, unknown>,
  updates: Record<string, unknown>,
): { updates: Record<string, unknown>; patch: Record<string, unknown> } {
  const real: Record<string, unknown> = {};
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    if (value === null && current[key] === undefined) continue;
    real[key] = value;
    patch[key] = value === null ? undefined : value;
  }
  return { updates: real, patch };
}
