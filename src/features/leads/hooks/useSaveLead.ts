import { useCallback } from 'react';
import type { FunctionArgs } from 'convex/server';
import type { api, Id } from '@crm/lib/backend';
import { toastLeadError } from '../lib/errors';
import { useLeadActions } from './useLeadActions';

type LeadPatch = Omit<FunctionArgs<typeof api.features.leads.mutations.updateLead>, 'leadId'>;

/** Saves some fields of one lead and leaves the others; false when it failed, once the person has been told. */
export function useSaveLead(leadId: Id<'leads'>) {
  const { updateLead } = useLeadActions();
  return useCallback(
    async (patch: LeadPatch): Promise<boolean> => {
      try {
        await updateLead({ leadId, ...patch });
        return true;
      } catch (e) {
        toastLeadError(e);
        return false;
      }
    },
    [updateLead, leadId],
  );
}
