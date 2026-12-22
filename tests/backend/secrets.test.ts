import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '../../convex/lib/security/crypto';
import { openConnection, resolveEmailProvider } from '../../convex/lib/messaging/providers';
import { asIdentity, createTestConvex, seedEmployee, type T, seedConfig } from './helpers';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const ENV = ['SECRETS_KEY', 'SECRETS_KEY_NEXT'] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const CIPHERTEXT = /^v1:[A-Za-z0-9+/]+=*:[A-Za-z0-9+/]+=*$/;

async function seedAdmin(t: T, email?: Record<string, string>) {
  const emp = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
  await seedConfig(t, {
    auth: {
      magicLinkEnabled: true,
      socialProviders: [
        { id: 'google', clientId: 'gid', clientSecret: 'google-clear', enabled: true },
      ],
    },
    ...(email ? { email } : {}),
  });
  return asIdentity(t, emp.identity);
}

const storedConfig = (t: T) => t.run((ctx) => ctx.db.query('appConfig').first());

describe('secrets at rest', () => {
  test('encrypts to versioned ciphertext that only the key decrypts, one nonce per write', async () => {
    process.env.SECRETS_KEY = KEY_A;
    const one = await encryptSecret('xkeysib-hello');
    const two = await encryptSecret('xkeysib-hello');
    expect(one).toMatch(CIPHERTEXT);
    expect(one).not.toBe(two);
    expect(isEncryptedSecret(one)).toBe(true);
    expect(await decryptSecret(one)).toBe('xkeysib-hello');
    expect(await encryptSecret('')).toBe('');
    // A value written before encryption reads back as is.
    expect(await decryptSecret('legacy-clear')).toBe('legacy-clear');
    expect(isEncryptedSecret('legacy-clear')).toBe(false);

    process.env.SECRETS_KEY = KEY_B;
    await expect(decryptSecret(one)).rejects.toThrow(/secret_key_mismatch/);
    delete process.env.SECRETS_KEY;
    await expect(decryptSecret(one)).rejects.toThrow(/secret_key_missing/);
    process.env.SECRETS_KEY = 'short';
    await expect(encryptSecret('x')).rejects.toThrow(/32 bytes in hex/);
  });

  test('keeps secrets in clear without a key, the community edition, and says so', async () => {
    expect(await encryptSecret('xkeysib-clear')).toBe('xkeysib-clear');
    expect(await decryptSecret('xkeysib-clear')).toBe('xkeysib-clear');
  });

  test('rotates: SECRETS_KEY_NEXT encrypts new writes and both keys decrypt', async () => {
    process.env.SECRETS_KEY = KEY_A;
    const old = await encryptSecret('secret');
    process.env.SECRETS_KEY_NEXT = KEY_B;
    expect(await decryptSecret(old)).toBe('secret');
    const fresh = await encryptSecret('secret');
    delete process.env.SECRETS_KEY_NEXT;
    process.env.SECRETS_KEY = KEY_B;
    expect(await decryptSecret(fresh)).toBe('secret');
    await expect(decryptSecret(old)).rejects.toThrow(/secret_key_mismatch/);
  });

  test('the settings mutation stores ciphertext, the resolvers and the auth read the clear value, no query returns it', async () => {
    process.env.SECRETS_KEY = KEY_A;
    const t = createTestConvex();
    const as = await seedAdmin(t);
    await as.mutation(api.features.config.mutations.updateConfig, {
      email: {
        provider: 'smtp',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpPass: 'smtp-new',
      },
      socialProviders: [
        { id: 'google', clientId: 'gid', clientSecret: 'google-new', enabled: true },
      ],
      ssoProviders: [
        {
          providerId: 'acme',
          label: 'Acme',
          issuerUrl: 'https://id.acme.example',
          clientId: 'cid',
          clientSecret: 'sso-new',
          scopes: ['openid'],
          enabled: true,
        },
      ],
    });
    const cfg = await storedConfig(t);
    expect(cfg?.email?.smtpPass).toMatch(CIPHERTEXT);
    expect(cfg?.auth.socialProviders?.[0]?.clientSecret).toMatch(CIPHERTEXT);
    expect(cfg?.auth.ssoProviders?.[0]?.clientSecret).toMatch(CIPHERTEXT);
    const provider = await resolveEmailProvider(cfg);
    expect(provider && 'smtp' in provider && provider.smtp.pass).toBe('smtp-new');
    // An omitted secret keeps the stored ciphertext; the admin view only shows presence.
    await as.mutation(api.features.config.mutations.updateConfig, {
      email: { smtpUser: 'mailer' },
    });
    const kept = await storedConfig(t);
    expect(kept?.email?.smtpPass).toBe(cfg!.email!.smtpPass!);
    const admin = await as.query(api.features.config.queries.getAdminConfig, {});
    const shown = JSON.stringify(admin);
    expect(admin).toMatchObject({ email: { hasSmtpPass: true } });
    for (const clear of ['smtp-new', 'google-new', 'sso-new']) {
      expect(shown).not.toContain(clear);
    }
    expect(
      JSON.stringify(await t.query(api.features.config.queries.getPublicConfig, {})),
    ).not.toContain('google-new');
  });

  test('the migration encrypts clear values once, and the rotation re-encrypts with the next key', async () => {
    process.env.SECRETS_KEY = KEY_A;
    const t = createTestConvex();
    await seedAdmin(t, { smtpPass: 'smtp-clear' });
    const connection = { webhookToken: 'token-clear', connectedAt: 0 };
    await seedConfig(t, {
      messaging: {
        brevo: { ...connection, credentials: { apiKey: 'brevo-clear', smsSender: 'WAP' } },
      },
      telephony: { aircall: { ...connection, credentials: { apiId: 'i', apiToken: 'air-clear' } } },
    });
    await t.mutation(internal.migrations.encryptAppConfigSecrets, {});
    const encrypted = await storedConfig(t);
    const brevo = encrypted?.messaging?.brevo;
    expect(encrypted?.email?.smtpPass).toMatch(CIPHERTEXT);
    expect(brevo?.credentials.apiKey).toMatch(CIPHERTEXT);
    expect(brevo?.webhookToken).toMatch(CIPHERTEXT);
    // What is no secret stays readable: the settings page shows it.
    expect(brevo?.credentials.smsSender).toBe('WAP');
    expect(encrypted?.telephony?.aircall?.credentials.apiToken).toMatch(CIPHERTEXT);
    // A field that was absent stays absent: nothing invents an empty secret.
    expect(encrypted?.auth.ssoProviders).toBeUndefined();
    expect(encrypted?.auth.socialProviders?.[0]?.clientSecret).toMatch(CIPHERTEXT);
    expect(await decryptSecret(encrypted?.auth.socialProviders?.[0]?.clientSecret ?? '')).toBe(
      'google-clear',
    );
    // Idempotent: a second run leaves the ciphertext alone.
    await t.mutation(internal.migrations.encryptAppConfigSecrets, {});
    expect((await storedConfig(t))?.messaging).toEqual(encrypted!.messaging!);

    process.env.SECRETS_KEY_NEXT = KEY_B;
    await t.mutation(internal.migrations.rotateAppConfigSecrets, {});
    const rotated = await storedConfig(t);
    expect(rotated?.messaging?.brevo?.credentials.apiKey).not.toBe(brevo!.credentials.apiKey!);
    delete process.env.SECRETS_KEY_NEXT;
    process.env.SECRETS_KEY = KEY_B;
    expect(await openConnection('brevo', rotated!.messaging!.brevo!)).toMatchObject({
      credentials: { apiKey: 'brevo-clear', smsSender: 'WAP' },
      webhookToken: 'token-clear',
    });
    expect(await decryptSecret(rotated!.telephony!.aircall!.credentials.apiToken!)).toBe(
      'air-clear',
    );
    expect(await decryptSecret(rotated?.auth.socialProviders?.[0]?.clientSecret ?? '')).toBe(
      'google-clear',
    );
  });
});
