'use node';

/** A Node action so that callers outside Node (the Better Auth handler, which cannot import nodemailer) can still send through SMTP. */

import { v } from 'convex/values';
import { internalAction } from '../../_generated/server';
import { internal } from '../../_generated/api';
import { employeeAction } from '../../_lib/auth';
import { TEST_EMAIL, generateEmailHtml, subjectOf } from '../../auth/emailTemplates';
import { emailBrandOf } from '../../lib/email/brand';
import { providerRequired, resolveEmailProvider } from '../../lib/messaging/providers';
import { sendEmail } from './send';

export const sendProviderEmail = internalAction({
  args: {
    to: v.string(),
    subject: v.string(),
    htmlContent: v.string(),
  },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, args) => {
    const cfg = await ctx.runQuery(internal.features.config.internal.getConfig);
    const provider = await resolveEmailProvider(cfg);
    if (!provider) {
      console.error('sendProviderEmail: no e-mail provider can send');
      return { ok: false };
    }
    const result = await sendEmail(provider, {
      to: [{ email: args.to }],
      subject: args.subject,
      htmlContent: args.htmlContent,
    });
    if (!result.ok) {
      console.error('sendProviderEmail failed:', result.error);
    }
    return { ok: result.ok };
  },
});

/** Returns the provider's raw response so an admin sees why delivery fails instead of it being lost in logs; it uses the SAVED config. */
export const sendTestEmail = employeeAction({
  args: { to: v.string() },
  returns: v.object({
    to: v.string(),
    // Both absent when nothing can send.
    provider: v.optional(v.string()),
    from: v.optional(v.object({ name: v.string(), email: v.string() })),
    ok: v.boolean(),
    status: v.number(),
    error: v.optional(v.string()),
    messageId: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const cfg = await ctx.runQuery(internal.features.config.internal.getConfig);
    const provider = await resolveEmailProvider(cfg);
    if (!provider) {
      return { to: args.to, ok: false, status: 0, error: providerRequired('email') };
    }
    const brand = await emailBrandOf(ctx, cfg);
    const result = await sendEmail(provider, {
      to: [{ email: args.to }],
      subject: subjectOf(TEST_EMAIL, brand),
      htmlContent: generateEmailHtml(TEST_EMAIL, brand),
    });
    return {
      to: args.to,
      provider: provider.key,
      from: provider.sender,
      ok: result.ok,
      status: result.status,
      error: result.error,
      messageId: result.messageId,
    };
  },
});
