import { ConvexError } from 'convex/values';
import { toast } from '@crm/design-system';
import { describeError, errorLabel } from '@crm/lib/errors';

const LEAD_ERROR_LABELS: Record<string, string> = {
  lifecycle_regression_blocked:
    'Le retour à un statut antérieur est désactivé (Paramètres → Statuts).',
  lead_not_found: 'Lead introuvable.',
  company_not_found: 'Entreprise introuvable.',
};

function describeLeadError(error: unknown): string {
  return errorLabel(
    error,
    LEAD_ERROR_LABELS,
    describeError(error, 'Une erreur est survenue. La modification n’est pas enregistrée.'),
  );
}

/** Tells the person why a lead was not saved, with a way to the contact that already has the value. */
export function toastLeadError(error: unknown): void {
  const existingId =
    error instanceof ConvexError
      ? (error.data as { existingId?: unknown } | undefined)?.existingId
      : undefined;
  toast.error(describeLeadError(error), {
    action:
      typeof existingId === 'string'
        ? {
            label: 'Voir la fiche',
            // A new tab: what was being typed stays.
            onClick: () => window.open(`/leads/${existingId}`, '_blank', 'noopener'),
          }
        : undefined,
  });
}
