import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api, DEFAULT_TIMEZONE } from '@crm/lib/backend';
import type { CampaignChannel, CampaignTrackedLink, Id, MessageType } from '@crm/lib/backend';
import { useAuthMutation, usePublicConfig } from '@crm/widgets';
import { Button, Input, Label, PageHeader, toast } from '@crm/design-system';
import { ArrowLeft, Send, Users } from 'lucide-react';
import { usePageTitle } from '../../layouts/DashboardShell';
import { useLeadFilters } from '../../features/leads/hooks/useLeadFilters';
import { toFilterArgs, useMatchingLeads } from '../../features/leads/hooks/useLeadsPaginated';
import { usePropertyDefinitions } from '../../features/properties/hooks/usePropertyDefinitions';
import { LeadsToolbar } from '../../features/leads/components/LeadsToolbar';
import { AdvancedFilterBuilder } from '../../features/filters/components/AdvancedFilterBuilder';
import { applyRecipientFilter } from '../../features/leads/lib/leadFilters';
import { SubscriptionTypePicker } from '../../features/subscriptions/components/SubscriptionTypePicker';
import { RecipientExtras } from '../../features/campaigns/components/RecipientExtras';
import { useLeadFieldCatalog } from '../../features/leads/hooks/useLeadFieldCatalog';
import {
  withEmailCompliance,
  withSmsCompliance,
} from '../../features/campaigns/lib/marketingCompliance';
import {
  CampaignProviderSelect,
  NoProviderAlert,
} from '../../features/campaigns/components/CampaignProviderFields';
import { CampaignChannelSelector } from '../../features/campaigns/components/CampaignChannelSelector';
import {
  CampaignContentFields,
  type EmailContentMode,
} from '../../features/campaigns/components/CampaignContentFields';
import { buildPlaceholders } from '../../features/campaigns/lib/placeholders';
import { AbTestFields } from '../../features/campaigns/components/AbTestFields';
import { CampaignDeliveryFields } from '../../features/campaigns/components/CampaignDeliveryFields';
import {
  abTestArgsOf,
  EMPTY_AB_TEST,
  type ScheduleForm,
  scheduledAtOf,
} from '../../features/campaigns/lib/delivery';
import { epochToZoned } from '@crm/lib/timezone';
import { describeError } from '@crm/lib/errors';
import { numberFormat } from '@crm/lib/format';

export function CampaignCreatePage() {
  usePageTitle('Nouvelle campagne');
  const navigate = useNavigate();

  const createCampaign = useAuthMutation(api.features.campaigns.mutations.createCampaign);
  const providers = useQuery(api.features.messaging.queries.providers);
  const timeZone = usePublicConfig().config?.timezone ?? DEFAULT_TIMEZONE;
  const { filters, searchField, pending, setParam, setAdvancedFilter } = useLeadFilters();
  const propertyDefinitions = usePropertyDefinitions('lead');
  const leadCatalog = useLeadFieldCatalog(propertyDefinitions);
  const [excludeCampaignIds, setExcludeCampaignIds] = useState<Id<'campaigns'>[]>([]);
  // Empty: every matching contact; a number: a random share of that size.
  const [sampleSize, setSampleSize] = useState('');

  const [channel, setChannel] = useState<CampaignChannel>('email');
  // '' until the author picks one: the default of the channel.
  const [chosenProvider, setChosenProvider] = useState('');
  const options = providers?.[channel].options ?? [];
  const provider =
    options.find((o) => o.key === (chosenProvider || providers?.[channel].default)) ?? null;
  // While the providers load, nothing is said to be missing.
  const templateProvider = provider?.templates ? provider.label : null;
  const templateAvailable = !providers || templateProvider !== null;
  const [name, setName] = useState('');
  const [emailMode, setEmailMode] = useState<EmailContentMode>('template');
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [htmlBody, setHtmlBody] = useState('');
  const [smsBody, setSmsBody] = useState('');
  const [messageType, setMessageType] = useState<MessageType>('marketing');
  const [subscriptionTypeId, setSubscriptionTypeId] = useState<Id<'subscriptionTypes'> | null>(
    null,
  );
  const targetSubscription =
    messageType === 'marketing' ? (subscriptionTypeId ?? undefined) : undefined;
  const matching = useMatchingLeads(
    pending ? undefined : filters,
    excludeCampaignIds,
    targetSubscription,
  );
  // The CRM template the e-mail was loaded from or saved as: the campaign counts towards its figures.
  const [crmTemplateId, setCrmTemplateId] = useState<Id<'emailTemplates'> | null>(null);
  const [trackedLinks, setTrackedLinks] = useState<CampaignTrackedLink[]>([]);
  // The hosted images of a Claude Design export, claimed by the campaign once created.
  const [emailImageIds, setEmailImageIds] = useState<Id<'emailImages'>[]>([]);
  // Tomorrow at nine on the organisation's clock, the usual choice, until the author moves it.
  const [schedule, setSchedule] = useState<ScheduleForm>(() => ({
    later: false,
    ...epochToZoned(Date.now() + 24 * 3_600_000, timeZone),
    time: '09:00',
  }));
  const [optimized, setOptimized] = useState(false);
  const [abTest, setAbTest] = useState(EMPTY_AB_TEST);
  const [submitting, setSubmitting] = useState(false);

  const placeholders = useMemo(
    () => buildPlaceholders(propertyDefinitions, trackedLinks),
    [propertyDefinitions, trackedLinks],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount, the default channel and type seed the recipients; the setter follows the URL and would run it again
  useEffect(() => {
    setAdvancedFilter(
      applyRecipientFilter(filters.advancedFilter, 'email', 'marketing', undefined, 'initial'),
    );
  }, []);

  // The provider keeps no templates: fall back to the editor.
  useEffect(() => {
    if (!templateAvailable && emailMode === 'template') setEmailMode('editor');
  }, [templateAvailable, emailMode]);

  // The RGPD opt-out follows the message type, idempotently, so the author's edits survive; a provider's template carries its own footer.
  useEffect(() => {
    if (channel === 'sms') {
      setSmsBody((body) => withSmsCompliance(body));
    } else if (emailMode === 'editor') {
      setHtmlBody((html) => withEmailCompliance(html, messageType));
    }
  }, [channel, messageType, emailMode]);

  // A subscription and a provider belong to one channel: changing the channel drops them.
  const handleChannelChange = (next: CampaignChannel) => {
    setChannel(next);
    setChosenProvider('');
    setSubscriptionTypeId(null);
    setAdvancedFilter(applyRecipientFilter(filters.advancedFilter, next, messageType));
  };

  const handleMessageTypeChange = (next: MessageType) => {
    setMessageType(next);
    setAdvancedFilter(
      applyRecipientFilter(filters.advancedFilter, channel, next, subscriptionTypeId ?? undefined),
    );
  };

  const handleSubscriptionChange = (next: Id<'subscriptionTypes'> | null) => {
    setSubscriptionTypeId(next);
    setAdvancedFilter(
      applyRecipientFilter(filters.advancedFilter, channel, messageType, next ?? undefined),
    );
  };

  const total = matching?.total ?? 0;
  const reachable = channel === 'sms' ? (matching?.withPhone ?? 0) : (matching?.withEmail ?? 0);
  const sampleN = Number(sampleSize);
  const useSample = sampleSize.trim() !== '' && Number.isInteger(sampleN) && sampleN > 0;
  const recipientCount = useSample ? Math.min(sampleN, total) : total;

  // Without its delivery provider configured, the campaign would silently never send.
  const channelReady = !providers || provider !== null;

  const handleSubmit = async () => {
    if (!name.trim()) {
      toast.error('Le nom de la campagne est requis.');
      return;
    }
    if (!matching || matching.total === 0) {
      toast.error('Aucun lead ne correspond au filtre.');
      return;
    }

    // Assemble the content fields for the chosen channel/mode.
    const content: {
      providerTemplateId?: string;
      subject?: string;
      htmlBody?: string;
      smsBody?: string;
    } = {};

    if (channel === 'sms') {
      if (!smsBody.trim()) {
        toast.error('Le message SMS est requis.');
        return;
      }
      content.smsBody = smsBody;
    } else if (emailMode === 'editor' || emailMode === 'import') {
      if (!subject.trim()) {
        toast.error('L’objet de l’e-mail est requis.');
        return;
      }
      // TipTap renders an empty document as "<p></p>", so only text or an image counts as content.
      const hasContent = htmlBody.replace(/<[^>]*>/g, '').trim() !== '' || /<img/i.test(htmlBody);
      if (!hasContent) {
        toast.error(
          emailMode === 'import' ? 'Importez un fichier HTML.' : 'Le corps de l’e-mail est requis.',
        );
        return;
      }
      content.subject = subject;
      content.htmlBody = htmlBody;
    } else {
      if (!templateId.trim()) {
        toast.error('L’ID du modèle est requis.');
        return;
      }
      content.providerTemplateId = templateId.trim();
    }

    const scheduledAt = scheduledAtOf(schedule, timeZone);
    if (!scheduledAt.ok) {
      toast.error(scheduledAt.error);
      return;
    }
    const customEmail = channel === 'email' && content.htmlBody !== undefined;
    const test = customEmail ? abTestArgsOf(abTest) : { ok: true as const, value: undefined };
    if (!test.ok) {
      toast.error(test.error);
      return;
    }

    setSubmitting(true);
    try {
      const campaignId = await createCampaign({
        name,
        channel,
        // The one the author saw, even if the default of the settings changes meanwhile.
        provider: provider?.key,
        messageType,
        subscriptionTypeId: targetSubscription,
        templateId:
          channel === 'email' && emailMode === 'editor' ? (crmTemplateId ?? undefined) : undefined,
        // The server resolves the recipients from the filter: an id array would cap the campaign at Convex's 8,192-element limit.
        filter: toFilterArgs(filters),
        trackedLinks: trackedLinks.length > 0 ? trackedLinks : undefined,
        scheduledAt: scheduledAt.value,
        sendTimeOptimized: channel === 'email' && optimized ? true : undefined,
        abTest: test.value,
        excludeCampaignIds: excludeCampaignIds.length > 0 ? excludeCampaignIds : undefined,
        sample: useSample && total > 0 ? { size: Math.min(sampleN, total), of: total } : undefined,
        emailImageIds: emailImageIds.length > 0 ? emailImageIds : undefined,
        ...content,
      });
      toast.success(
        scheduledAt.value !== undefined
          ? 'Campagne programmée.'
          : 'Campagne créée, préparation des destinataires en cours.',
      );
      navigate(`/campaigns/${campaignId}`);
    } catch (e) {
      toast.error(describeError(e, 'Échec de la création de la campagne.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        className="px-5 sm:px-7"
        title="Nouvelle campagne"
        subtitle="Ciblez les destinataires avec les filtres, puis créez la campagne."
        actions={
          <Button variant="ghost" onClick={() => navigate('/campaigns')}>
            <ArrowLeft className="h-4 w-4" />
            Retour
          </Button>
        }
      />

      <div className="flex flex-col gap-6 px-5 pb-6 sm:px-7">
        <div className="flex flex-col gap-3">
          <span className="text-sm font-semibold text-ink">Canal</span>
          <CampaignChannelSelector
            value={channel}
            onChange={handleChannelChange}
            smsAvailable={!providers || providers.sms.options.length > 0}
          />
        </div>

        <CampaignProviderSelect
          options={options}
          value={provider?.key}
          onChange={setChosenProvider}
        />

        <div className="space-y-1 sm:max-w-sm">
          <Label htmlFor="campaign-name">Nom</Label>
          <Input
            id="campaign-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Relance printemps"
          />
        </div>

        {messageType === 'marketing' && (
          <SubscriptionTypePicker
            channel={channel}
            value={subscriptionTypeId}
            onChange={handleSubscriptionChange}
          />
        )}

        <CampaignContentFields
          channel={channel}
          emailMode={emailMode}
          onEmailModeChange={setEmailMode}
          templateId={templateId}
          onTemplateIdChange={setTemplateId}
          subject={subject}
          onSubjectChange={setSubject}
          htmlBody={htmlBody}
          onHtmlBodyChange={setHtmlBody}
          onEmailImages={setEmailImageIds}
          smsBody={smsBody}
          onSmsBodyChange={setSmsBody}
          messageType={messageType}
          onMessageTypeChange={handleMessageTypeChange}
          placeholders={placeholders}
          trackedLinks={trackedLinks}
          onTrackedLinksChange={setTrackedLinks}
          propertyDefinitions={propertyDefinitions}
          templateProvider={templateProvider}
          onLoadTemplate={setCrmTemplateId}
        />

        {channel === 'email' && (
          <AbTestFields
            form={abTest}
            onChange={setAbTest}
            placeholders={placeholders}
            available={emailMode !== 'template'}
          />
        )}

        <CampaignDeliveryFields
          channel={channel}
          schedule={schedule}
          onScheduleChange={setSchedule}
          timeZone={timeZone}
          optimized={optimized}
          onOptimizedChange={setOptimized}
        />

        <div className="flex flex-col gap-3">
          <span className="text-sm font-semibold text-ink">Destinataires</span>
          <div className="flex flex-wrap items-start gap-3">
            <LeadsToolbar searchField={searchField} filters={filters} setParam={setParam} />
            <AdvancedFilterBuilder
              filter={filters.advancedFilter}
              onChange={setAdvancedFilter}
              catalog={leadCatalog}
            />
          </div>
        </div>

        <RecipientExtras
          excludeCampaignIds={excludeCampaignIds}
          onExcludeChange={setExcludeCampaignIds}
          sampleSize={sampleSize}
          onSampleSizeChange={setSampleSize}
        />

        {!channelReady && <NoProviderAlert channel={channel} />}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 shadow-card">
          <div className="inline-flex items-center gap-2 text-sm text-faint">
            <Users className="size-4" />
            {matching === undefined ? (
              'Calcul des destinataires…'
            ) : (
              <span>
                <span className="font-semibold text-ink">{numberFormat.format(total)} lead(s)</span>{' '}
                correspondent ({numberFormat.format(reachable)}{' '}
                {channel === 'sms' ? 'avec téléphone' : 'avec e-mail'}).{' '}
                {channel === 'sms'
                  ? 'L’envoi se fait par SMS : les leads sans téléphone seront ignorés.'
                  : 'L’envoi se fait par e-mail : les leads sans e-mail seront ignorés.'}
              </span>
            )}
          </div>
          <Button
            onClick={handleSubmit}
            loading={submitting}
            disabled={total === 0 || !channelReady}
            data-testid="create-campaign"
          >
            <Send className="h-4 w-4" />
            {schedule.later ? 'Programmer la campagne' : 'Créer la campagne'} (
            {numberFormat.format(recipientCount)})
          </Button>
        </div>
      </div>
    </div>
  );
}
