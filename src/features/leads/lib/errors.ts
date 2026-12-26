import { describeError, errorLabel } from '@crm/lib/errors';

const LEAD_ERROR_LABELS: Record<string, string> = {
  lifecycle_regression_blocked:
    'Le retour à un statut antérieur est désactivé (Paramètres → Statuts).',
  lead_not_found: 'Lead introuvable.',
  company_not_found: 'Entreprise introuvable.',
};

export function describeLeadError(error: unknown): string {
  return errorLabel(
    error,
    LEAD_ERROR_LABELS,
    describeError(error, 'Une erreur est survenue. La modification n’est pas enregistrée.'),
  );
}
