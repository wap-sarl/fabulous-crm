import { useState } from 'react';
import { useAuthAction, useAuthQuery } from '@crm/widgets';
import { api } from '@crm/lib/backend';
import { Button, Card, Input, Label, Skeleton, toast } from '@crm/design-system';
import { errorLabel } from '@crm/lib/errors';
import { dateTimeFormat } from '@crm/lib/format';

const ERRORS: Record<string, string> = {
  plugin_not_installed: 'Installez d’abord le plugin dans Paramètres → Plugins.',
  messaging_credentials_invalid: 'La clé est refusée par le fournisseur.',
  messaging_already_connected: 'Déjà connecté : déconnectez d’abord le compte actuel.',
};

/** A messaging plugin's connection, for the settings right: the credentials, given once and never shown again, the webhooks it registers at the provider, and the rest of its fields, changed while connected. */
export function MessagingPluginSettings({ plugin }: { plugin: string }) {
  const connection = useAuthQuery(api.features.messaging.queries.connection, { plugin });
  const connect = useAuthAction(api.features.messaging.actions.connect);
  const updateFields = useAuthAction(api.features.messaging.actions.updateFields);
  const disconnect = useAuthAction(api.features.messaging.actions.disconnect);
  // Only what the person typed: an untouched field shows the stored value.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (!connection) return <Skeleton className="h-40 w-full" />;
  const { label, connected } = connection;
  const fields = connection.fields.filter((field) => !connected || !field.secret);
  const values = Object.fromEntries(fields.map((f) => [f.key, typed[f.key] ?? f.value]));
  const complete = fields.every((f) => f.optional || values[f.key]?.trim());

  const run = async (work: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true);
    try {
      await work();
      setTyped({});
      toast.success(done);
    } catch (error) {
      toast.error(errorLabel(error, ERRORS, failed));
    } finally {
      setBusy(false);
    }
  };

  const submit = () =>
    connected
      ? run(
          () => updateFields({ plugin, values }),
          'Modifications enregistrées.',
          'L’enregistrement a échoué.',
        )
      : run(
          () => connect({ plugin, credentials: values }),
          `${label} est connecté.`,
          `${label} n’a pas pu être connecté.`,
        );

  return (
    <Card className="px-5 py-4">
      <h2 className="text-[15px] font-bold text-ink">
        {connected ? `Connecté à ${label}` : `Connecter ${label}`}
      </h2>
      {connected && (
        <p className="mt-1 text-sm text-soft">
          Depuis le {dateTimeFormat.format(connected.connectedAt)}
          {connected.connectedBy && `, par ${connected.connectedBy}`}. Les événements arrivent sur{' '}
          <span className="break-all font-mono text-xs">{connection.webhookUrl}</span>.
        </p>
      )}
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {fields.map((field) => (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={`messaging-${field.key}`}>{field.label}</Label>
            <Input
              id={`messaging-${field.key}`}
              type={field.secret ? 'password' : 'text'}
              autoComplete="off"
              placeholder={field.placeholder}
              maxLength={field.maxLength}
              value={values[field.key]}
              onChange={(e) => setTyped((v) => ({ ...v, [field.key]: e.target.value }))}
            />
          </div>
        ))}
        {!connected && (
          <p className="text-sm text-soft">
            La clé est chiffrée et jamais réaffichée. La connexion crée les webhooks chez {label},
            la déconnexion les supprime.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {fields.length > 0 && (
            <Button type="submit" disabled={busy || !complete}>
              {connected ? 'Enregistrer' : 'Connecter'}
            </Button>
          )}
          {connected && (
            <Button
              type="button"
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
          )}
        </div>
      </form>
    </Card>
  );
}
