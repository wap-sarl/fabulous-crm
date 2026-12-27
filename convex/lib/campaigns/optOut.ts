import type { Doc } from '../../_generated/dataModel';

/** Whether an opt-out keeps a person out of a campaign: a transactional e-mail still reaches them, a SMS never does, Brevo filing every one that carries the STOP code as marketing. */
export function optOutApplies(
  campaign: Pick<Doc<'campaigns'>, 'channel' | 'messageType'>,
): boolean {
  return campaign.channel === 'sms' || campaign.messageType !== 'transactional';
}
