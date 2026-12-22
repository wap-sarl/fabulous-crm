import { refusal } from '../../_lib/refusal';
import { HTML_BODY_MAX_BYTES } from '../../_lib/validators/crm';
import type { ProviderOption } from '../messaging/providers';
import { messagingPlugins } from '../plugins/registry';

/** Stored inline on the campaign row, which Convex caps at 1 MiB: an HTML body past the ceiling, measured in UTF-8 bytes, is refused; embedded images must be hosted instead. */
export function assertHtmlBodySize(html: string): void {
  if (new TextEncoder().encode(html).length > HTML_BODY_MAX_BYTES) {
    throw refusal('html_body_too_large', {
      message:
        'Le contenu HTML dépasse 800 Ko. Hébergez les images en ligne plutôt que de les intégrer dans le HTML.',
    });
  }
}

export type CampaignContent = {
  providerTemplateId?: string;
  subject?: string;
  htmlBody?: string;
  smsBody?: string;
};

/** The content of a campaign for its channel and mode, refused when its provider cannot serve it: a SMS needs a body; a custom e-mail a subject; a template of the provider its id, and a provider that keeps templates. */
export function resolveCampaignContent(
  args: { channel: 'email' | 'sms' } & CampaignContent,
  provider: ProviderOption,
): CampaignContent {
  if (args.channel === 'sms') {
    const smsBody = args.smsBody?.trim();
    if (!smsBody) throw refusal('sms_body_required', { message: 'Le message SMS est requis.' });
    return { smsBody };
  }
  const htmlBody = args.htmlBody?.trim();
  if (htmlBody) {
    assertHtmlBodySize(htmlBody);
    // Custom (WYSIWYG) email: a subject is required.
    const subject = args.subject?.trim();
    if (!subject) {
      throw refusal('email_subject_required', { message: 'L’objet de l’e-mail est requis.' });
    }
    return { subject, htmlBody };
  }
  // The provider merges its templates on its side.
  const templates = messagingPlugins('email').find((p) => p.key === provider.key)?.provider.email
    ?.templates;
  if (!templates) {
    throw refusal('provider_template_unavailable', {
      message: `${provider.label} n’a pas de modèles. Utilisez un e-mail personnalisé.`,
    });
  }
  const providerTemplateId = args.providerTemplateId?.trim();
  if (!providerTemplateId || !templates.isValidId(providerTemplateId)) {
    throw refusal('provider_template_invalid', {
      message: `ID de modèle ${provider.label} invalide.`,
    });
  }
  return { providerTemplateId };
}
