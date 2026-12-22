'use node';

/** NODE-ONLY (nodemailer): callers hand over a resolved provider and stay blind to a plugin versus SMTP; neither path ever throws. */

import type { ResolvedEmailProvider } from '../../lib/messaging/providers';
import type { EmailMessage, SendResult } from '../../lib/messaging/types';
import { createSmtpTransport, sendSmtpEmail } from '../../lib/email/smtp';

/** For SMTP it holds a pooled transporter: build it once per campaign batch and `close` it after; for a plugin `close` does nothing. */
export type EmailDispatcher = {
  send: (msg: EmailMessage) => Promise<SendResult>;
  close: () => void;
};

export function createEmailDispatcher(provider: ResolvedEmailProvider): EmailDispatcher {
  if ('email' in provider) {
    return {
      send: (msg) => provider.email.send(provider.connection, { ...msg, sender: provider.sender }),
      close: () => {},
    };
  }
  const transport = createSmtpTransport(provider.smtp);
  return {
    send: (msg) => sendSmtpEmail(transport, provider.sender, msg),
    close: () => transport.close(),
  };
}

/** One-shot send (single transactional email, e.g. auth sign-in). */
export async function sendEmail(
  provider: ResolvedEmailProvider,
  msg: EmailMessage,
): Promise<SendResult> {
  const dispatcher = createEmailDispatcher(provider);
  try {
    return await dispatcher.send(msg);
  } finally {
    dispatcher.close();
  }
}
