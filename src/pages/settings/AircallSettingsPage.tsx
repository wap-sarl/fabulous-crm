import { Card, PageHeader } from '@crm/design-system';
import { usePageTitle } from '../../layouts/DashboardShell';
import { TelephonyPluginSettings } from '../../features/telephony/components/TelephonyPluginSettings';

/** The Aircall plugin's page, for the settings right: where to find the API key, the connection. */
export function AircallSettingsPage() {
  usePageTitle('Aircall');
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-8">
      <PageHeader title="Aircall" subtitle="Appeler depuis le CRM, chaque appel consigné" />
      <div className="mt-6 space-y-6">
        <Card className="px-5 py-4">
          <h2 className="text-[15px] font-bold text-ink">Comment ça marche</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-soft">
            <li>
              Dans le tableau de bord Aircall, en administrateur : Intégrations & API → Clés API → «
              Générer une clé API ». Copier l’API ID et l’API Token ci-dessous.
            </li>
            <li>
              Chaque personne se connecte à Aircall avec l’adresse e-mail de son compte CRM : c’est
              ainsi que le CRM la retrouve, pour « Appeler » comme pour lui attribuer ses appels.
            </li>
            <li>
              « Appeler », sur la fiche d’un contact, envoie son numéro dans l’application Aircall
              ouverte ; l’appel se lance là. Une fois terminé, il est consigné en activité sur le
              contact dont c’est le numéro, avec sa durée et le lien vers l’enregistrement.
            </li>
          </ol>
          <p className="mt-3 text-sm text-soft">
            Un appel avec un numéro qu’aucun contact ne porte n’est pas consigné.
          </p>
        </Card>
        <TelephonyPluginSettings plugin="aircall" />
      </div>
    </div>
  );
}
