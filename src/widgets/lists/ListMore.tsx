import { Button, Spinner } from '@crm/design-system';

export function ListMore({
  hasMore,
  isLoadingMore,
  loadMore,
}: {
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
}) {
  if (!hasMore && !isLoadingMore) return null;
  return (
    <div className="flex justify-center py-2" aria-live="polite">
      {isLoadingMore ? (
        <span className="inline-flex items-center gap-2 text-sm text-faint">
          <Spinner size="sm" /> Chargement…
        </span>
      ) : (
        <Button variant="ghost" size="sm" onClick={loadMore}>
          Charger plus
        </Button>
      )}
    </div>
  );
}
