import { useCallback } from 'react';
import type { FunctionArgs } from 'convex/server';
import { toast } from '@crm/design-system';
import type { api, Id } from '@crm/lib/backend';
import { describeLeadError } from '../lib/errors';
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
        toast.error(describeLeadError(e));
        return false;
      }
    },
    [updateLead, leadId],
  );
}
