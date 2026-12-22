import type { ImportDecision, ImportJobStatus, ImportRowOutcome } from '@crm/lib/backend';
import type { StatusTone } from '@crm/design-system';

export const JOB_STATUS_LABEL: Record<ImportJobStatus, string> = {
  uploading: 'Envoi',
  simulating: 'Simulation',
  simulated: 'Simulé',
  running: 'En cours',
  interrupted: 'Interrompu',
  done: 'Terminé',
  cancelled: 'Annulé',
};

export const JOB_STATUS_TONE: Record<ImportJobStatus, StatusTone> = {
  uploading: 'gray',
  simulating: 'blue',
  simulated: 'violet',
  running: 'blue',
  interrupted: 'red',
  done: 'green',
  cancelled: 'gray',
};

export const OUTCOME_LABEL: Record<ImportRowOutcome, string> = {
  create: 'À créer',
  update: 'À mettre à jour',
  duplicate: 'Doublon probable',
  created: 'Créé',
  updated: 'Mis à jour',
  error: 'En erreur',
};

/** Which side wins is said in the label: the file, or the record already in the CRM. */
export const DECISION_LABEL: Record<ImportDecision, string> = {
  update: 'Mettre à jour (le fichier prime)',
  fill: 'Compléter (la fiche existante prime)',
  create: 'Créer une nouvelle fiche',
};

export const DUPLICATE_DECISIONS: ImportDecision[] = ['update', 'fill', 'create'];
/** A contact matched by its e-mail is never created a second time. */
export const UPDATE_DECISIONS: ImportDecision[] = ['update', 'fill'];
