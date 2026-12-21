import { useState } from 'react';
import { PhoneOutgoing } from 'lucide-react';
import { useAuthAction, useAuthQuery } from '@crm/widgets';
import { api, type Id } from '@crm/lib/backend';
import { Button, toast } from '@crm/design-system';
import { describeError } from '@crm/lib/errors';

/** « Appeler »: shown while a telephony plugin is connected; the number lands in the caller's app at the provider, where they start the call, and the call comes back as an activity. */
export function DialButton({ leadId }: { leadId: Id<'leads'> }) {
  const dialer = useAuthQuery(api.features.telephony.queries.dialer, {});
  const dial = useAuthAction(api.features.telephony.actions.dial);
  const [dialing, setDialing] = useState(false);
  if (!dialer) return null;
  const onClick = async () => {
    setDialing(true);
    try {
      await dial({ leadId });
      toast.success(`Numéro envoyé à ${dialer.label} : lancez l’appel dans l’application.`);
    } catch (e) {
      toast.error(describeError(e, `${dialer.label} n’a pas pu préparer l’appel.`));
    } finally {
      setDialing(false);
    }
  };
  return (
    <Button onClick={onClick} disabled={dialing} data-testid="telephony-dial">
      <PhoneOutgoing className="h-4 w-4" />
      Appeler
    </Button>
  );
}
