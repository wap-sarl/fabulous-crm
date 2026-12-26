import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { CampaignChannel, Id, LeadAdvancedFilter, MessageType } from '@crm/lib/backend';
import { serializeAdvancedFilter } from '../../filters/lib/advancedFilter';
import { applyRecipientFilter } from '../../leads/lib/leadFilters';

/** The channel, message type and subscription of a new campaign, kept in the URL beside the recipient rules they seed: a reload restores them together, where the defaults would add their own rules to the ones left there. */
export function useCampaignRecipients(advancedFilter: LeadAdvancedFilter | undefined) {
  const [searchParams, setSearchParams] = useSearchParams();
  const channel: CampaignChannel = searchParams.get('channel') === 'sms' ? 'sms' : 'email';
  const messageType: MessageType =
    searchParams.get('type') === 'transactional' ? 'transactional' : 'marketing';
  const subscriptionTypeId = (searchParams.get('subscription') ||
    null) as Id<'subscriptionTypes'> | null;

  /** The three choices and the rules they seed, written in one navigation: two would each start from the same URL. */
  const seedRecipients = (
    nextChannel: CampaignChannel,
    nextType: MessageType,
    nextSubscription: Id<'subscriptionTypes'> | null,
    mode?: 'initial',
  ) => {
    const filter = applyRecipientFilter(
      advancedFilter,
      nextChannel,
      nextType,
      nextSubscription ?? undefined,
      mode,
    );
    const choices = {
      channel: nextChannel === 'sms' ? 'sms' : undefined,
      type: nextType === 'transactional' ? 'transactional' : undefined,
      subscription: nextSubscription ?? undefined,
      af: serializeAdvancedFilter(filter),
    };
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(choices)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount, the channel and type of the URL, or their defaults, seed the recipients; the setter follows the URL and would run it again
  useEffect(() => {
    seedRecipients(channel, messageType, subscriptionTypeId, 'initial');
  }, []);

  return { channel, messageType, subscriptionTypeId, seedRecipients };
}
