import { Link } from 'react-router-dom';
import type { CampaignChannel } from '@crm/lib/backend';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@crm/design-system';
import { AlertTriangle } from 'lucide-react';

/** Which provider the campaign leaves through; nothing to choose, nothing shown, with a single one. */
export function CampaignProviderSelect({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string }[];
  value: string | undefined;
  onChange: (key: string) => void;
}) {
  if (options.length < 2) return null;
  return (
    <div className="space-y-1 sm:max-w-sm">
      <Label htmlFor="campaign-provider">Fournisseur</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="campaign-provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function NoProviderAlert({ channel }: { channel: CampaignChannel }) {
  return (
    <Alert variant="warning">
      <AlertTriangle className="size-4" aria-hidden="true" />
      <AlertTitle>
        {channel === 'sms'
          ? 'Aucun fournisseur de SMS connecté'
          : "Aucun fournisseur d'e-mail prêt"}
      </AlertTitle>
      <AlertDescription>
        Installez et connectez un plugin d’envoi dans{' '}
        <Link to="/settings/plugins" className="font-semibold underline">
          Paramètres → Plugins
        </Link>
        {channel === 'email' && ', ou configurez SMTP dans Paramètres → E-mail & SMS,'} avant de
        créer une campagne.
      </AlertDescription>
    </Alert>
  );
}
