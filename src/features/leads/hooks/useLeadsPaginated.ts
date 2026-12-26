import { FILTERED_BATCH_SIZE } from '@crm/lib/listPagination';
import { useListQuery } from '@crm/lib/hooks/useListQuery';
import { api } from '@crm/lib/backend';
import type { CampaignChannel, Id } from '@crm/lib/backend';
import type { LeadFilters } from './useLeadFilters';
import { useMatchingLeadCount } from './useMatchingLeadCount';

/** Also the exact `filter` shape createCampaign expects: the recipients of a campaign are resolved server-side from it. */
export function toFilterArgs(filters: LeadFilters) {
  const hasCustom = Object.keys(filters.customProperties).length > 0;
  return {
    search: filters.search.trim() || undefined,
    lifecycleStages: filters.lifecycleStages.length > 0 ? filters.lifecycleStages : undefined,
    companyIds: filters.companyIds.length > 0 ? filters.companyIds : undefined,
    ownerIds: filters.ownerIds.length > 0 ? filters.ownerIds : undefined,
    listIds: filters.listIds.length > 0 ? filters.listIds : undefined,
    isRedFlagged: filters.flagged,
    customProperties: hasCustom ? filters.customProperties : undefined,
    advancedFilter: filters.advancedFilter,
  };
}

function toQueryArgs(filters: LeadFilters) {
  return {
    ...toFilterArgs(filters),
    sortField: filters.sortField,
    sortDirection: filters.sortDirection,
  };
}

/** Larger raw batches keep selective filters from needing a round trip per 50 candidates. */
export function useLeadsPaginated(filters: LeadFilters) {
  const args = toQueryArgs(filters);
  const sparse =
    args.advancedFilter ||
    args.ownerIds ||
    args.listIds ||
    args.customProperties ||
    args.isRedFlagged !== undefined ||
    (args.lifecycleStages?.length ?? 0) > 1 ||
    (args.companyIds?.length ?? 0) > 1;
  return useListQuery(
    api.features.leads.queries.listLeadsPaginated,
    args,
    sparse ? FILTERED_BATCH_SIZE : undefined,
  );
}

/** How many leads match the current filter, for the recipient preview of a campaign; the consent and the exclusions count as the preparation will. */
export function useMatchingLeads(
  filters: LeadFilters | undefined,
  {
    excludeCampaignIds,
    consentChannel,
    subscriptionTypeId,
  }: {
    excludeCampaignIds?: Id<'campaigns'>[];
    consentChannel?: CampaignChannel;
    subscriptionTypeId?: Id<'subscriptionTypes'>;
  } = {},
) {
  return useMatchingLeadCount(
    !filters
      ? 'skip'
      : {
          ...toFilterArgs(filters),
          consentChannel,
          subscriptionTypeId,
          excludeCampaignIds: excludeCampaignIds?.length ? excludeCampaignIds : undefined,
        },
  );
}
