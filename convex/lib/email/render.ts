import { EMAIL_FONT, EMAIL_PALETTE } from './palette';

/** Escape a value for safe interpolation into HTML text/attribute context. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A message typed as plain text: its paragraphs and line breaks, and nothing it could inject. */
export const textToHtml = (text: string): string =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');

/** Values are HTML-escaped so a recipient's name can never inject markup; the substitution is done here rather than left to the provider on raw HTML. */
export function renderPlaceholders(
  text: string,
  params: Record<string, string>,
  escapeValues = true,
): string {
  return text.replace(/\{\{\s*params\.([\w]+)\s*\}\}/g, (match, key: string) => {
    if (!(key in params)) return match;
    const value = params[key];
    return escapeValues ? escapeHtml(value) : value;
  });
}

/** Only a fragment is wrapped: a complete document, as an imported template, is returned verbatim so its own layout survives; Outlook hardening is not done. */
export function wrapEmailHtml(bodyHtml: string): string {
  if (/<!doctype|<html[\s>]/i.test(bodyHtml)) return bodyHtml;
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_PALETTE.canvas};">
<div style="max-width:600px;margin:0 auto;padding:24px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.5;color:${EMAIL_PALETTE.body};background-color:${EMAIL_PALETTE.card};">
${bodyHtml}
</div>
</body>
</html>`;
}
