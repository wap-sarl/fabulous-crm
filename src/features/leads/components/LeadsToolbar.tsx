import { ListSearch, type SearchField } from '@crm/widgets/lists/ListSearch';
import { SegmentedControl } from '@crm/design-system';
import type { LeadFilters } from '../hooks/useLeadFilters';
import { useLifecycleConfig } from '../hooks/useLifecycleConfig';

interface LeadsToolbarProps {
  filters: LeadFilters;
  searchField: SearchField;
  setParam: (key: string, value: string | string[] | boolean | undefined) => void;
  /** Lead counts per status key + 'all' under the other filters, for the segmented chips; `null` while they are counted, which keeps the width of the buttons; left out when there is none to show. */
  statusCounts?: { all: number; byStage: Record<string, number> } | null;
}

export function LeadsToolbar({ filters, searchField, setParam, statusCounts }: LeadsToolbarProps) {
  const lifecycle = useLifecycleConfig();

  // The segmented control is single-select; a multi-status URL falls back to « Tous ».
  const segmentedValue = filters.lifecycleStages.length === 1 ? filters.lifecycleStages[0] : 'all';

  return (
    <div className="flex flex-wrap items-center gap-3">
      <ListSearch {...searchField} placeholder="Rechercher (nom, e-mail…)" testId="leads-search" />

      <SegmentedControl
        aria-label="Filtrer par statut"
        items={[
          { value: 'all', label: 'Tous', count: statusCounts ? statusCounts.all : statusCounts },
          ...lifecycle.stages.map((s) => ({
            value: s.key,
            label: s.label,
            // A stage the counts do not know (added since they were computed) is zero, not pending.
            count: statusCounts ? (statusCounts.byStage[s.key] ?? 0) : statusCounts,
          })),
        ]}
        value={segmentedValue}
        onChange={(v) => setParam('status', v === 'all' ? undefined : v)}
      />
    </div>
  );
}
