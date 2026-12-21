import { useState } from 'react';
import { useAuthAction, useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import { Button, Card, Input, Label, Skeleton, toast } from '@crm/design-system';
import { errorLabel } from '@crm/lib/errors';
import { dateTimeFormat } from '@crm/lib/format';

const CONNECT_ERRORS: Record<string, string> = {
  plugin_not_installed: 'Installez d’abord le plugin dans Paramètres → Plugins.',
};

/** A telephony plugin's connection, for the settings right: the credentials it asks for, given once and never shown again, and the webhook it registers at the provider. */
export function TelephonyPluginSettings({ plugin }: { plugin: string }) {
  const connection = useAuthQuery(api.features.telephony.queries.connection, { plugin });
  const connect = useAuthAction(api.features.telephony.actions.connect);
  const disconnect = useAuthAction(api.features.telephony.actions.disconnect);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (!connection) return <Skeleton className="h-40 w-full" />;
  const { label, connected } = connection;

  const run = async (work: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true);
    try {
      await work();
      setValues({});
      toast.success(done);
    } catch (error) {
      toast.error(errorLabel(error, CONNECT_ERRORS, failed));
    } finally {
      setBusy(false);
    }
  };

  if (connected) {
    return (
      <Card className="px-5 py-4">
        <h2 className="text-[15px] font-bold text-ink">Connecté à {label}</h2>
        <p className="mt-1 text-sm text-soft">
          Depuis le {dateTimeFormat.format(connected.connectedAt)}
          {connected.connectedBy && `, par ${connected.connectedBy}`}. Les appels terminés arrivent
          sur <span className="font-mono text-xs">{connection.webhookUrl}</span>.
        </p>
        <Button
          className="mt-3"
          variant="outline"
          disabled={busy}
          onClick={() =>
            run(
              () => disconnect({ plugin }),
              `${label} est déconnecté.`,
              'La déconnexion a échoué.',
            )
          }
        >
          Déconnecter
        </Button>
      </Card>
    );
  }

  const complete = connection.credentials.every((c) => values[c.key]?.trim());
  return (
    <Card className="px-5 py-4">
      <h2 className="text-[15px] font-bold text-ink">Connecter {label}</h2>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => connect({ plugin, credentials: values }),
            `${label} est connecté.`,
            `${label} n’a pas pu être connecté.`,
          );
        }}
      >
        {connection.credentials.map((credential) => (
          <div key={credential.key} className="space-y-1.5">
            <Label htmlFor={`telephony-${credential.key}`}>{credential.label}</Label>
            <Input
              id={`telephony-${credential.key}`}
              type="password"
              autoComplete="off"
              placeholder={credential.placeholder}
              value={values[credential.key] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [credential.key]: e.target.value }))}
            />
          </div>
        ))}
        <p className="text-sm text-soft">
          Chiffrés, jamais réaffichés. La connexion crée chez {label} le webhook des appels
          terminés.
        </p>
        <Button type="submit" disabled={busy || !complete}>
          Connecter
        </Button>
      </form>
    </Card>
  );
}
