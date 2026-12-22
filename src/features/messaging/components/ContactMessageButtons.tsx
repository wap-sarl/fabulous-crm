import { useState } from 'react';
import { AlertTriangle, Mail, MessageSquare } from 'lucide-react';
import { useAuthAction, useAuthQuery } from '@crm/widgets';
import { api, type CampaignChannel, type Doc } from '@crm/lib/backend';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HelperText,
  Input,
  Label,
  Textarea,
  toast,
} from '@crm/design-system';
import { errorLabel } from '@crm/lib/errors';
import { CampaignProviderSelect } from '../../campaigns/components/CampaignProviderFields';

const ERRORS: Record<string, string> = {
  sms_stopped: 'Ce contact a répondu STOP : aucun SMS ne peut lui être envoyé.',
  lead_phone_invalid: 'Le numéro de ce contact n’est pas un numéro valide.',
  lead_email_missing: 'Ce contact n’a pas d’adresse e-mail.',
  message_empty: 'Le message est vide.',
  message_too_long: 'Le message est trop long.',
  email_not_whitelisted: 'Environnement de développement : cette adresse n’est pas autorisée.',
  phone_not_whitelisted: 'Environnement de développement : ce numéro n’est pas autorisé.',
};

const CHANNELS = [
  { channel: 'email', label: 'E-mail', Icon: Mail },
  { channel: 'sms', label: 'SMS', Icon: MessageSquare },
] as const;

type Lead = Pick<Doc<'leads'>, '_id' | 'email' | 'phone' | 'marketingConsent'>;

/** « E-mail » and « SMS » on a contact's page, each shown when the contact can be reached there and a provider can send. */
export function ContactMessageButtons({ lead }: { lead: Lead }) {
  const providers = useAuthQuery(api.features.messaging.queries.providers, {});
  const [writing, setWriting] = useState<CampaignChannel | null>(null);
  if (!providers) return null;
  const reachable = { email: lead.email, sms: lead.phone };
  return (
    <>
      {CHANNELS.filter(
        ({ channel }) => reachable[channel] && providers[channel].options.length > 0,
      ).map(({ channel, label, Icon }) => (
        <Button
          key={channel}
          variant="outline"
          onClick={() => setWriting(channel)}
          data-testid={`write-${channel}`}
        >
          <Icon className="h-4 w-4" />
          {label}
        </Button>
      ))}
      {writing && (
        <ContactMessageDialog
          lead={lead}
          channel={writing}
          providers={providers[writing]}
          onClose={() => setWriting(null)}
        />
      )}
    </>
  );
}

function ContactMessageDialog({
  lead,
  channel,
  providers,
  onClose,
}: {
  lead: Lead;
  channel: CampaignChannel;
  providers: { default: string | null; options: { key: string; label: string }[] };
  onClose: () => void;
}) {
  const isSms = channel === 'sms';
  const send = useAuthAction(api.features.messaging.contact.sendToContact);
  const stopped = useAuthQuery(
    api.features.messaging.queries.isSmsStopped,
    isSms ? { leadId: lead._id } : 'skip',
  );
  const [provider, setProvider] = useState(providers.default ?? undefined);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const submit = async () => {
    setSending(true);
    try {
      await send({
        leadId: lead._id,
        channel,
        provider,
        subject: isSms ? undefined : subject,
        body,
      });
      toast.success(isSms ? 'SMS envoyé.' : 'E-mail envoyé.');
      onClose();
    } catch (e) {
      toast.error(errorLabel(e, ERRORS, 'Le message n’a pas pu être envoyé.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isSms ? `SMS au ${lead.phone}` : `E-mail à ${lead.email}`}</DialogTitle>
        </DialogHeader>
        {stopped ? (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" aria-hidden="true" />
            <AlertTitle>Ce contact a répondu STOP</AlertTitle>
            <AlertDescription>
              Aucun SMS ne peut lui être envoyé, sauf s’il redonne son accord : enregistrez-le alors
              dans « Modifier les consentements ».
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-col gap-4">
            {!lead.marketingConsent.includes(channel) && (
              <Alert variant="warning">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertTitle>
                  Pas de consentement marketing par {isSms ? 'SMS' : 'e-mail'}
                </AlertTitle>
                <AlertDescription>
                  Écrivez pour répondre au contact ou suivre son dossier, pas pour de la
                  prospection.
                </AlertDescription>
              </Alert>
            )}
            <CampaignProviderSelect
              options={providers.options}
              value={provider}
              onChange={setProvider}
            />
            {!isSms && (
              <div className="space-y-1">
                <Label htmlFor="contact-message-subject">Objet</Label>
                <Input
                  id="contact-message-subject"
                  value={subject}
                  maxLength={250}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="contact-message-body">Message</Label>
              <Textarea
                id="contact-message-body"
                rows={isSms ? 4 : 9}
                maxLength={isSms ? 1500 : 50_000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              {isSms && (
                <HelperText>
                  {body.length} caractères. La mention « STOP au … » est ajoutée à l’envoi.
                </HelperText>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={sending}>
            {stopped ? 'Fermer' : 'Annuler'}
          </Button>
          {!stopped && (
            <Button
              onClick={submit}
              loading={sending}
              disabled={!body.trim() || (isSms ? stopped === undefined : !subject.trim())}
              data-testid="send-contact-message"
            >
              Envoyer
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
