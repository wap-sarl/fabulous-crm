import { Link } from 'react-router-dom';
import { useAuthQuery } from '@crm/widgets';
import { api, PLUGINS } from '@crm/lib/backend';
import {
  Card,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@crm/design-system';
import { PLUGINS_SETTINGS_PATH } from '@crm/lib/navigation';
import type { Draft, SetDraftField } from '../types';

/** Radix refuses an empty value: it stands for « the first that can send ». */
const AUTO = 'auto';

const CHANNELS = [
  {
    field: 'provider',
    channel: 'email',
    label: 'E-mail',
    hint: 'Pour la connexion, les invitations, les notifications et les workflows.',
  },
  { field: 'smsProvider', channel: 'sms', label: 'SMS', hint: 'Pour les workflows.' },
] as const;

/** Which provider each channel goes through when nobody chooses; a campaign may take another. */
export function DefaultProviders({ draft, set }: { draft: Draft; set: SetDraftField }) {
  const providers = useAuthQuery(api.features.messaging.queries.providers, {});

  const optionsOf = (channel: 'email' | 'sms', chosen: string) => {
    const ready = providers?.[channel].options ?? [];
    const options = ready.map(({ key, label }) => ({ key, label }));
    // SMTP is set up on this very page: it can be chosen before its first save.
    if (channel === 'email' && !options.some((o) => o.key === 'smtp')) {
      options.push({ key: 'smtp', label: 'SMTP' });
    }
    if (chosen && !options.some((o) => o.key === chosen)) {
      const name = PLUGINS.find((p) => p.key === chosen)?.name ?? chosen;
      options.push({ key: chosen, label: `${name} (non connecté)` });
    }
    return options;
  };

  return (
    <Card className="space-y-5 p-6">
      <div>
        <h2 className="text-sm font-semibold text-ink">Fournisseurs par défaut</h2>
        <p className="text-xs text-muted-foreground">
          Les fournisseurs s'ajoutent dans{' '}
          <Link to={PLUGINS_SETTINGS_PATH} className="font-semibold underline">
            Paramètres → Plugins
          </Link>
          . Une campagne peut choisir le sien. Si le fournisseur par défaut n'est pas prêt, le
          premier qui l'est le remplace.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {CHANNELS.map(({ field, channel, label, hint }) => (
          <div key={field} className="space-y-1.5">
            <Label htmlFor={`default-${channel}`}>{label}</Label>
            <Select
              value={draft[field] || AUTO}
              onValueChange={(value) => set(field, value === AUTO ? '' : value)}
            >
              <SelectTrigger id={`default-${channel}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Automatique</SelectItem>
                {optionsOf(channel, draft[field]).map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {hint}
              {providers && providers[channel].options.length === 0 && ' Aucun fournisseur prêt.'}
            </p>
          </div>
        ))}
      </div>
    </Card>
  );
}
