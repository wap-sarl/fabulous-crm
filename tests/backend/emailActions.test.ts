import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createServer, type Server } from 'node:net';
import { api } from '../../convex/_generated/api';
import { asIdentity, createTestConvex, seedConfig, seedEmployee, brevoConfig } from './helpers';

const ENV = [
  'CONVEX_SITE_URL',
  'SECRETS_KEY',
  'SECRETS_KEY_NEXT',
  'EMAIL_SENDER_NAME',
  'EMAIL_SENDER_EMAIL',
] as const;
const SITE = 'https://crm-123.convex.site';
const BREVO = 'https://api.brevo.com/v3';

type BrevoRequest = { method: string; path: string; apiKey: string | null; body: unknown };
type Answer = { status: number; body?: unknown };

let saved: Record<string, string | undefined> = {};
let previousFetch: typeof fetch;
/** Brevo's side: every request it received, and what it answers to each, in order. */
let requests: BrevoRequest[] = [];
let answers: Answer[] = [];

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
  process.env.CONVEX_SITE_URL = SITE;
  const mine: BrevoRequest[] = [];
  const queue: Answer[] = [];
  requests = mine;
  answers = queue;
  previousFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    // Anything else than Brevo stays refused.
    if (!url.startsWith(BREVO)) return previousFetch(input, init);
    mine.push({
      method: init?.method ?? 'GET',
      path: url.slice(BREVO.length),
      apiKey: new Headers(init?.headers).get('api-key'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const answer = queue.shift();
    if (!answer) return new Response('no answer left', { status: 500 });
    const text = answer.body === undefined ? null : JSON.stringify(answer.body);
    return new Response(text, { status: answer.status });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = previousFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A mail server on this machine that accepts everything and keeps what it was told. */
async function smtpServer(): Promise<{ port: number; lines: string[]; server: Server }> {
  const lines: string[] = [];
  const server = createServer((socket) => {
    let inData = false;
    let pending = '';
    socket.on('error', () => {});
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      if (inData) {
        if (!pending.endsWith('\r\n.\r\n')) return;
        lines.push(...pending.split('\r\n'));
        pending = '';
        inData = false;
        socket.write('250 queued\r\n');
        return;
      }
      const received = pending.split('\r\n');
      pending = received.pop() ?? '';
      for (const line of received) {
        lines.push(line);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO') socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (verb === 'AUTH') socket.write('235 authenticated\r\n');
        else if (verb === 'DATA') {
          inData = true;
          socket.write('354 go ahead\r\n');
        } else if (verb === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return { port: address.port, lines, server };
}

const closed = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

describe('the test e-mail of the settings', () => {
  async function setup(config?: Parameters<typeof seedConfig>[1]) {
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
    if (config) await seedConfig(t, config);
    return { t, as: asIdentity(t, emp.identity) };
  }
  const send = (as: ReturnType<typeof asIdentity>) =>
    as.action(api.features.email.actions.sendTestEmail, { to: 'ada@example.com' });

  test('through Brevo, the answer says who sent it and carries the id Brevo gave to the message', async () => {
    const { as } = await setup({
      senderName: 'Fabulous',
      senderEmail: 'hello@example.com',
      ...brevoConfig('stored-key'),
    });
    answers.push({ status: 201, body: { messageId: '<202610010900.1@smtp-relay.example.com>' } });

    expect(await send(as)).toEqual({
      to: 'ada@example.com',
      provider: 'brevo',
      from: { name: 'Fabulous', email: 'hello@example.com' },
      ok: true,
      status: 201,
      error: undefined,
      messageId: '<202610010900.1@smtp-relay.example.com>',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/smtp/email',
      apiKey: 'stored-key',
      body: {
        sender: { name: 'Fabulous', email: 'hello@example.com' },
        to: [{ email: 'ada@example.com' }],
        subject: '[WAP] E-mail de test',
      },
    });
  });

  test('a refusal of Brevo comes back as it was answered, for the admin to read', async () => {
    const { as } = await setup({ ...brevoConfig('stored-key') });
    answers.push({ status: 401, body: { code: 'unauthorized', message: 'Key not found' } });
    const logged = spyOn(console, 'error').mockImplementation(() => {});

    const result = await send(as);
    logged.mockRestore();
    expect(result).toEqual({
      to: 'ada@example.com',
      provider: 'brevo',
      from: { name: 'CRM', email: 'crm@example.com' },
      ok: false,
      status: 401,
      error: '{"code":"unauthorized","message":"Key not found"}',
      messageId: undefined,
    });
  });

  test('an answer with no id is still a success', async () => {
    const { as } = await setup({ ...brevoConfig('stored-key') });
    answers.push({ status: 202 });
    const result = await send(as);
    expect(result).toMatchObject({ ok: true, status: 202 });
    expect(result.messageId).toBeUndefined();
  });

  test('without a provider, the answer says what to do', async () => {
    const { as } = await setup({});
    expect(await send(as)).toEqual({
      to: 'ada@example.com',
      ok: false,
      status: 0,
      error: expect.stringContaining("Aucun fournisseur d'e-mail n'est prêt."),
    });
    expect(requests).toEqual([]);
  });

  test('through SMTP, the message reaches the server of the settings and the answer carries its id', async () => {
    const mail = await smtpServer();
    const { as } = await setup({
      email: {
        provider: 'smtp',
        smtpHost: '127.0.0.1',
        smtpPort: mail.port,
        smtpSecure: false,
        smtpUser: 'mailer',
        smtpPass: 'smtp-pass',
      },
    });

    const result = await send(as);
    await closed(mail.server);
    expect(result).toEqual({
      to: 'ada@example.com',
      provider: 'smtp',
      from: { name: 'CRM', email: 'crm@example.com' },
      ok: true,
      status: 200,
      error: undefined,
      messageId: expect.stringMatching(/^<.+@example\.com>$/),
    });
    expect(mail.lines).toContain('MAIL FROM:<crm@example.com>');
    expect(mail.lines).toContain('RCPT TO:<ada@example.com>');
    expect(mail.lines).toContain('Subject: [WAP] E-mail de test');
    expect(requests).toEqual([]);
  });

  test('an SMTP server that does not answer is a failure with the reason, and no status', async () => {
    const mail = await smtpServer();
    await closed(mail.server);
    const { as } = await setup({
      email: { provider: 'smtp', smtpHost: '127.0.0.1', smtpPort: mail.port },
    });
    const logged = spyOn(console, 'error').mockImplementation(() => {});

    const result = await send(as);
    logged.mockRestore();
    expect(result).toMatchObject({
      to: 'ada@example.com',
      provider: 'smtp',
      from: { name: 'CRM', email: 'crm@example.com' },
      ok: false,
      status: 0,
    });
    expect(result.error).toContain('ECONNREFUSED');
    expect(result.messageId).toBeUndefined();
  });

  test('someone who is not signed in sends nothing', async () => {
    const { t } = await setup({ ...brevoConfig('stored-key') });

    await expect(
      t.action(api.features.email.actions.sendTestEmail, { to: 'ada@example.com' }),
    ).rejects.toThrow('Unauthorized: employees only');
    expect(requests).toEqual([]);
  });
});
