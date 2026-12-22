import { useState } from 'react';
import { useAuthMutation } from '@crm/widgets';
import type { Doc, Id, MarketingConsentChannel } from '@crm/lib/backend';
import { api, CONSENT_NOTE_MAX, isSubscribed } from '@crm/lib/backend';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HelperText,
  Label,
  SwitchRow,
  Textarea,
  toast,
} from '@crm/design-system';
import { CONSENT_CHANNELS } from '../../../lib/constants';
import { useSubscriptionTypes } from '../hooks/useSubscriptionTypes';
import { subscriptionErrorMessage } from '../lib/errors';

const statusOf = (on: boolean) => (on ? ('in' as const) : ('out' as const));

/** What the person told an employee, channel by channel and subscription by subscription; only what was changed here is sent. */
export function LeadConsentDialog({
  lead,
  onClose,
}: {
  lead: Pick<Doc<'leads'>, '_id' | 'marketingConsent' | 'subscriptions'>;
  onClose: () => void;
}) {
  const updateConsent = useAuthMutation(api.features.consent.mutations.updateLeadConsent);
  const types = useSubscriptionTypes().filter((t) => t.active);
  const [channelDraft, setChannelDraft] = useState<
    Partial<Record<MarketingConsentChannel, boolean>>
  >({});
  const [typeDraft, setTypeDraft] = useState<Record<Id<'subscriptionTypes'>, boolean>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const channelOn = (channel: MarketingConsentChannel) =>
    channelDraft[channel] ?? lead.marketingConsent.includes(channel);
  const drafted = {
    marketingConsent: CONSENT_CHANNELS.map((c) => c.value).filter(channelOn),
    subscriptions: lead.subscriptions,
  };
  const typeOn = (type: (typeof types)[number]) =>
    channelOn(type.channel) && (typeDraft[type._id] ?? isSubscribed(drafted, type));

  const channels = CONSENT_CHANNELS.filter(
    (c) => channelOn(c.value) !== lead.marketingConsent.includes(c.value),
  ).map((c) => ({ channel: c.value, status: statusOf(channelOn(c.value)) }));
  // A refused channel takes its subscriptions with it on the server: they are not sent.
  const typeChanges = types
    .filter((t) => channelOn(t.channel) && typeOn(t) !== isSubscribed(drafted, t))
    .map((t) => ({ typeId: t._id, status: statusOf(typeOn(t)) }));
  const changes = [...channels, ...typeChanges];
  const noteRequired = changes.some((change) => change.status === 'in');

  const save = async () => {
    setBusy(true);
    try {
      await updateConsent({
        leadId: lead._id,
        channels,
        types: typeChanges,
        note: note.trim() || undefined,
      });
      toast.success('Consentements mis à jour.');
      onClose();
    } catch (error) {
      toast.error(subscriptionErrorMessage(error, 'Échec de l’enregistrement.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Modifier les consentements</DialogTitle>
        </DialogHeader>
        <HelperText>
          N’enregistrez que ce que la personne a elle-même demandé ou accepté.
        </HelperText>
        <div className="divide-y divide-border">
          {CONSENT_CHANNELS.map((c) => (
            <div key={c.value}>
              <SwitchRow
                label={c.label}
                checked={channelOn(c.value)}
                onCheckedChange={(on) => setChannelDraft((prev) => ({ ...prev, [c.value]: on }))}
                disabled={busy}
              />
              {types
                .filter((t) => t.channel === c.value)
                .map((t) => (
                  <SwitchRow
                    key={t._id}
                    className="py-2 pl-5"
                    label={t.name}
                    checked={typeOn(t)}
                    onCheckedChange={(on) => setTypeDraft((prev) => ({ ...prev, [t._id]: on }))}
                    disabled={busy || !channelOn(c.value)}
                  />
                ))}
            </div>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="consent-note">
            Justificatif{noteRequired ? ' (requis)' : ' (facultatif)'}
          </Label>
          <Textarea
            id="consent-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Accord donné par téléphone le 12 mars"
            rows={2}
            maxLength={CONSENT_NOTE_MAX}
            required={noteRequired}
            aria-describedby="consent-note-help"
          />
          <HelperText id="consent-note-help">
            Comment et quand la personne l’a dit. Conservé avec votre nom dans l’historique du
            contact, comme preuve du consentement.
          </HelperText>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          <Button
            loading={busy}
            disabled={changes.length === 0 || (noteRequired && !note.trim())}
            onClick={save}
          >
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
