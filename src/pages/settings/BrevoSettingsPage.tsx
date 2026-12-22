import { Card, PageHeader } from '@crm/design-system';
import { usePageTitle } from '../../layouts/DashboardShell';
import { MessagingPluginSettings } from '../../features/messaging/components/MessagingPluginSettings';

/** The Brevo plugin's page, for the settings right: where to find the API key, the connection. */
export function BrevoSettingsPage() {
  usePageTitle('Brevo');
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-8">
      <PageHeader title="Brevo" subtitle="Envoyer les e-mails et les SMS du CRM par Brevo" />
      <div className="mt-6 space-y-6">
        <Card className="px-5 py-4">
          <h2 className="text-[15px] font-bold text-ink">Comment ça marche</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-soft">
            <li>
              Dans Brevo : Paramètres → SMTP et API → Clés API → « Générer une nouvelle clé API ».
              La coller ci-dessous.
            </li>
            <li>
              Toujours dans Brevo, vérifier l’adresse ou le domaine de l’expéditeur réglé dans
              Paramètres → E-mail & SMS, sinon les e-mails sont refusés.
            </li>
            <li>
              Les SMS partent avec des crédits SMS, à acheter dans Brevo. Leur mention « STOP au
              [STOP_CODE] » reçoit le numéro court de Brevo.
            </li>
          </ol>
          <p className="mt-3 text-sm text-soft">
            Désinstaller le plugin supprime ses webhooks chez Brevo : les désinscriptions et les
            STOP reçus pendant ce temps n’arrivent pas dans le CRM.
          </p>
        </Card>
        <MessagingPluginSettings plugin="brevo" />
      </div>
    </div>
  );
}
