import { memo, useState } from 'react';
import { useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import type { Id } from '@crm/lib/backend';
import { Card, cn, ConfirmDialog, Spinner } from '@crm/design-system';
import { ArrowRight } from 'lucide-react';
import { useLifecycleConfig } from '../hooks/useLifecycleConfig';
import { useSaveLead } from '../hooks/useSaveLead';
import { LIFECYCLE_SOURCE_LABEL } from '../lib/lifecycle';
import { dateTimeFormat } from '@crm/lib/format';

/** Human-readable duration between two transitions ("3 j", "5 h", "12 min"). */
function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} j`;
}

interface LeadLifecycleCardProps {
  leadId: Id<'leads'>;
  currentStage: string | undefined;
}

// Memoised on the lead and its stage: a dialog of the page that opens does not re-render it.
export const LeadLifecycleCard = memo(function LeadLifecycleCard({
  leadId,
  currentStage,
}: LeadLifecycleCardProps) {
  const lifecycle = useLifecycleConfig();
  const history = useAuthQuery(api.features.leads.queries.listLifecycleHistory, { leadId });
  const currentIndex = lifecycle.indexOf(currentStage);
  const save = useSaveLead(leadId);
  const [saving, setSaving] = useState(false);
  /** The stage awaiting a confirmation: asked only where the change cannot be undone. */
  const [confirming, setConfirming] = useState<string | null>(null);

  const setStage = async (stage: string) => {
    setSaving(true);
    await save({ lifecycleStage: stage });
    setSaving(false);
    setConfirming(null);
  };
  const pick = (stage: string) =>
    lifecycle.allowRegression ? void setStage(stage) : setConfirming(stage);

  return (
    <Card className="p-5" data-testid="lead-lifecycle-card">
      <h2 className="mb-3 text-[15px] font-bold text-ink">Statut</h2>

      <ol className="mb-4 flex flex-wrap gap-1" aria-label="Statuts">
        {lifecycle.stages.map((stage, index) => {
          const reached = currentIndex >= 0 && index <= currentIndex;
          const current = index === currentIndex;
          const blocked = !lifecycle.allowRegression && index < currentIndex;
          return (
            <li key={stage.key} aria-current={current ? 'step' : undefined}>
              <button
                type="button"
                disabled={current || blocked || saving || lifecycle.isLoading}
                title={
                  current
                    ? undefined
                    : blocked
                      ? 'Le retour à un statut antérieur est désactivé (Paramètres → Statuts).'
                      : `Passer à « ${stage.label} »`
                }
                onClick={() => pick(stage.key)}
                className={cn(
                  'rounded-md px-2 py-1 text-xs outline-none transition-[filter,background-color] enabled:cursor-pointer enabled:hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-primary/25',
                  current
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : reached
                      ? 'bg-primary/10 font-medium text-primary'
                      : 'bg-muted font-medium text-faint',
                )}
              >
                {stage.label}
              </button>
            </li>
          );
        })}
      </ol>

      {history === undefined ? (
        <Spinner size="sm" />
      ) : history.length === 0 ? (
        <p className="text-sm text-faint">Aucun historique.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {[...history].reverse().map((row, i, rows) => {
            // Rows are newest-first: the time spent in `row.to` runs until the previous element, or until now for the latest.
            const until = i === 0 ? Date.now() : rows[i - 1].changedAt;
            const actor =
              row.source === 'workflow'
                ? (row.workflowName ?? 'Workflow')
                : (row.changedByName ?? LIFECYCLE_SOURCE_LABEL[row.source]);
            return (
              <li key={row._id} className="flex flex-col gap-0.5 py-2 text-sm">
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  {row.from ? (
                    <>
                      <span className="text-faint">{lifecycle.labelOf(row.from)}</span>
                      <ArrowRight className="size-3.5 text-faint" aria-hidden />
                    </>
                  ) : null}
                  <span>{lifecycle.labelOf(row.to)}</span>
                  <span className="ml-auto text-xs font-normal text-faint">
                    {formatDuration(until - row.changedAt)}
                  </span>
                </span>
                <span className="text-xs text-faint">
                  {dateTimeFormat.format(row.changedAt)} · {actor}
                  {row.source !== 'workflow' && row.changedByName
                    ? ` (${LIFECYCLE_SOURCE_LABEL[row.source].toLowerCase()})`
                    : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Passer à « ${lifecycle.labelOf(confirming)} » ?`}
        description="Le retour à un statut antérieur est désactivé : ce changement ne pourra pas être annulé."
        onConfirm={() => (confirming ? setStage(confirming) : undefined)}
      />
    </Card>
  );
});
