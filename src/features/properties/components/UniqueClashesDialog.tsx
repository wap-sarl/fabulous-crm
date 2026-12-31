import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@crm/lib/backend';
import type { Id } from '@crm/lib/backend';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Spinner,
} from '@crm/design-system';
import { useListQuery } from '@crm/lib/hooks/useListQuery';
import { ListMore } from '@crm/widgets/lists/ListMore';
import { MergeLeadsDialog } from '../../leads/components/MergeLeadsDialog';
import type { PropertyDefinitionRow } from '../types';

/** The leads that share a value of a property, to merge or to correct before it becomes a unique identifier. */
export function UniqueClashesDialog({
  definition,
  onClose,
}: {
  definition: PropertyDefinitionRow | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={definition !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Doublons de « {definition?.label} »</DialogTitle>
          <DialogDescription>
            Ces leads ont la même valeur. Fusionnez-les ou corrigez leur fiche : l’identifiant
            unique s’active dès qu’il n’en reste plus.
          </DialogDescription>
        </DialogHeader>
        {definition && <Clashes definitionId={definition._id} />}
      </DialogContent>
    </Dialog>
  );
}

function Clashes({ definitionId }: { definitionId: Id<'propertyDefinitions'> }) {
  const { results, isLoading, pagination } = useListQuery(
    api.features.properties.queries.listUniqueClashes,
    { definitionId },
  );
  const [merging, setMerging] = useState<[Id<'leads'>, Id<'leads'>] | null>(null);

  if (isLoading) return <Spinner size="sm" />;

  const byValue = new Map<string, typeof results>();
  for (const row of results) byValue.set(row.value, [...(byValue.get(row.value) ?? []), row]);

  return (
    <>
      {results.length === 0 && (
        <p className="py-4 text-sm text-faint">Plus aucun doublon : l’identifiant est actif.</p>
      )}
      <ul className="divide-y divide-border">
        {[...byValue].map(([value, rows]) => {
          const [first, second] = rows.flatMap(({ lead }) => (lead ? [lead._id] : []));
          return (
            <li key={value} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{value}</p>
                {rows.map(({ _id, lead }) => (
                  <p key={_id} className="truncate text-sm text-soft">
                    {lead ? (
                      <Link to={`/leads/${lead._id}`} className="text-link">
                        {lead.name || 'Sans nom'}
                        {lead.email ? ` (${lead.email})` : ''}
                      </Link>
                    ) : (
                      'Lead auquel vous n’avez pas accès'
                    )}
                  </p>
                ))}
              </div>
              {first && second && (
                <Button size="sm" onClick={() => setMerging([first, second])}>
                  Comparer et fusionner
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <ListMore {...pagination} />
      <MergeLeadsDialog target={merging} onClose={() => setMerging(null)} />
    </>
  );
}
