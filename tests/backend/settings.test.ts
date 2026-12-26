import { describe, expect, test } from 'bun:test';
import { api } from '../../convex/_generated/api';
import type { Doc } from '../../convex/_generated/dataModel';
import { PRODUCT_NAME } from '../../src/lib/brand';
import {
  ATTACHMENT_MAX_BYTES_CEILING,
  DEFAULT_ATTACHMENT_MAX_BYTES,
} from '../../convex/_lib/validators/attachments';
import {
  asIdentity,
  createTestConvex,
  pinClock,
  seedConfig,
  seedEmployee,
  type T,
} from './helpers';

const NOW = Date.UTC(2026, 9, 1, 9, 0, 0);
const MIB = 1024 * 1024;

async function setup(config: Partial<Doc<'appConfig'>> = {}) {
  const t = createTestConvex();
  pinClock(NOW);
  const emp = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
  const as = asIdentity(t, emp.identity);
  await seedConfig(t, config);
  const update = (
    args: Parameters<typeof as.mutation<typeof api.features.config.mutations.updateConfig>>[1],
  ) => as.mutation(api.features.config.mutations.updateConfig, args);
  return { t, as, emp, update };
}

const stored = (t: T) => t.run(async (ctx) => (await ctx.db.query('appConfig').first())!);
const audits = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('auditLogs').collect()).filter((a) => a.entityType === 'appConfig'),
  );
/** The last audit row of the settings, with its metadata as the tests read it. */
async function lastAudit(t: T) {
  const audit = (await audits(t)).at(-1);
  if (!audit) throw new Error('no audit row');
  return { ...audit, metadata: audit.metadata as { fields: string[] } & Record<string, unknown> };
}

describe('the name a deployment shows before sign-in', () => {
  const publicName = async (t: T) =>
    (await t.query(api.features.config.queries.getPublicConfig, {})).organizationName;

  test('a deployment that predates the wizard, with users and no configuration, goes by the name of the product', async () => {
    const t = createTestConvex();
    await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
    const config = await t.query(api.features.config.queries.getPublicConfig, {});
    expect(config.setupComplete).toBe(true);
    expect(config.organizationName).toBe(PRODUCT_NAME);
  });

  test('an empty name is no name; a given one is kept', async () => {
    const { t, update } = await setup({ organizationName: '' });
    expect(await publicName(t)).toBe(PRODUCT_NAME);
    await update({ organizationName: 'Clinique Nord' });
    expect(await publicName(t)).toBe('Clinique Nord');
  });
});

describe('settings: the plain fields', () => {
  test('each field given is written as it is kept, the others stay, and the audit names what was given', async () => {
    // A stored provider keeps a door open once the magic link goes off.
    const { t, emp, update } = await setup({
      primaryColor: '#111111',
      auth: {
        magicLinkEnabled: true,
        socialProviders: [{ id: 'google', clientId: 'id', clientSecret: 'secret', enabled: true }],
      },
    });
    expect(
      await update({
        organizationName: 'Acme',
        appUrl: 'https://crm.acme.example///',
        senderEmail: '  CRM@Acme.Example ',
        senderName: '  Acme CRM ',
        primaryColor: '#AABBCC',
        magicLinkEnabled: false,
      }),
    ).toEqual({ success: true });
    const cfg = await stored(t);
    expect(cfg).toMatchObject({
      organizationName: 'Acme',
      appUrl: 'https://crm.acme.example',
      senderEmail: 'crm@acme.example',
      senderName: 'Acme CRM',
      primaryColor: '#aabbcc',
      auth: { magicLinkEnabled: false },
      updatedAt: NOW,
      updatedBy: emp.userId,
    });
    const audit = await lastAudit(t);
    expect(audit).toMatchObject({ action: 'update', entityId: cfg._id, userId: emp.userId });
    expect(audit.metadata.fields.sort()).toEqual(
      [
        'appUrl',
        'magicLinkEnabled',
        'organizationName',
        'primaryColor',
        'senderEmail',
        'senderName',
      ].sort(),
    );

    await update({ senderName: 'Autre' });
    expect(await stored(t)).toMatchObject({
      organizationName: 'Acme',
      senderName: 'Autre',
      primaryColor: '#aabbcc',
      auth: { magicLinkEnabled: false },
    });
    expect((await lastAudit(t)).metadata.fields).toEqual(['senderName']);
    // What was never set is not invented by an update of something else.
    const untouched = await stored(t);
    for (const key of [
      'retention',
      'tracking',
      'attachments',
      'lists',
      'email',
      'connectors',
    ] as const) {
      expect(untouched[key]).toBeUndefined();
    }
  });

  test('a colour that is not #rrggbb is refused and nothing is written', async () => {
    const { t, update } = await setup({ primaryColor: '#111111' });
    for (const primaryColor of ['red', '#abc', '#1234567', 'aabbcc']) {
      await expect(update({ primaryColor, senderName: 'Autre' })).rejects.toThrow(
        'invalid_primary_color',
      );
    }
    expect(await stored(t)).toMatchObject({ primaryColor: '#111111', senderName: 'CRM' });
    expect(await audits(t)).toEqual([]);
  });

  test('a logo comes with what the browser read of it, which a next logo replaces or clears; nonsense is refused', async () => {
    const { t, update } = await setup();
    const blob = () => t.run((ctx) => ctx.storage.store(new Blob(['x'])));
    const logo = await blob();
    await update({
      logoStorageId: logo,
      logoImage: { contentType: 'image/png', width: 600, height: 120 },
    });
    expect(await stored(t)).toMatchObject({
      logoStorageId: logo,
      logoImage: { contentType: 'image/png', width: 600, height: 120 },
    });
    await update({ logoStorageId: await blob() });
    expect((await stored(t)).logoImage).toBeUndefined();
    await expect(
      update({ logoStorageId: await blob(), logoImage: { contentType: 'text/html', width: 1 } }),
    ).rejects.toThrow(/invalid_logo_image/);
    await expect(
      update({ logoStorageId: await blob(), logoImage: { contentType: 'image/png', width: 0.5 } }),
    ).rejects.toThrow(/invalid_logo_image/);
  });

  test('a new logo or favicon removes the file it replaces, the same one is kept', async () => {
    const { t, update } = await setup();
    const blob = () => t.run((ctx) => ctx.storage.store(new Blob(['x'])));
    const exists = (id: Doc<'appConfig'>['logoStorageId']) =>
      t.run(async (ctx) => (id ? (await ctx.storage.getUrl(id)) !== null : false));
    const [logo, favicon, newLogo, newFavicon] = [
      await blob(),
      await blob(),
      await blob(),
      await blob(),
    ];

    await update({ logoStorageId: logo, faviconStorageId: favicon });
    expect(await stored(t)).toMatchObject({ logoStorageId: logo, faviconStorageId: favicon });
    await update({ logoStorageId: logo, faviconStorageId: favicon });
    expect(await exists(logo)).toBe(true);
    expect(await exists(favicon)).toBe(true);

    await update({ logoStorageId: newLogo, faviconStorageId: newFavicon });
    expect(await stored(t)).toMatchObject({ logoStorageId: newLogo, faviconStorageId: newFavicon });
    expect(await exists(logo)).toBe(false);
    expect(await exists(favicon)).toBe(false);
    expect(await exists(newLogo)).toBe(true);
    expect(await exists(newFavicon)).toBe(true);
  });

  test('without a configuration nothing can be updated', async () => {
    const t = createTestConvex();
    const emp = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
    await expect(
      asIdentity(t, emp.identity).mutation(api.features.config.mutations.updateConfig, {
        senderName: 'x',
      }),
    ).rejects.toThrow('Config not initialized');
  });
});

describe('settings: the bounded numbers', () => {
  test('the size of an attachment and how long the bin keeps it', async () => {
    const { t, update } = await setup();
    for (const attachmentsMaxSizeBytes of [MIB - 1, ATTACHMENT_MAX_BYTES_CEILING + 1, MIB + 0.5]) {
      await expect(update({ attachmentsMaxSizeBytes })).rejects.toThrow(
        'invalid_attachment_max_size',
      );
    }
    for (const attachmentsRetentionDays of [0, 366, 1.5]) {
      await expect(update({ attachmentsRetentionDays })).rejects.toThrow(
        'invalid_attachment_retention',
      );
    }
    expect((await stored(t)).attachments).toBeUndefined();

    // The days alone: the size takes its default.
    await update({ attachmentsRetentionDays: 30 });
    expect((await stored(t)).attachments).toEqual({
      maxSizeBytes: DEFAULT_ATTACHMENT_MAX_BYTES,
      retentionDays: 30,
    });
    await update({ attachmentsMaxSizeBytes: MIB });
    expect((await stored(t)).attachments).toEqual({ maxSizeBytes: MIB, retentionDays: 30 });
    await update({
      attachmentsMaxSizeBytes: ATTACHMENT_MAX_BYTES_CEILING,
      attachmentsRetentionDays: 365,
    });
    expect((await stored(t)).attachments).toEqual({
      maxSizeBytes: ATTACHMENT_MAX_BYTES_CEILING,
      retentionDays: 365,
    });
  });

  test('how many dynamic lists', async () => {
    const { t, update } = await setup();
    for (const listsMaxDynamicLists of [0, 201, 2.5]) {
      await expect(update({ listsMaxDynamicLists })).rejects.toThrow('invalid_max_dynamic_lists');
    }
    await update({ listsMaxDynamicLists: 200 });
    expect((await stored(t)).lists).toEqual({ maxDynamicLists: 200 });
    await update({ listsMaxDynamicLists: 1 });
    expect((await stored(t)).lists).toEqual({ maxDynamicLists: 1 });
  });

  test('how long records, events and the journal are kept: one changed, the others stay', async () => {
    const { t, update } = await setup({ retention: { softDeleteDays: 10, auditDays: 100 } });
    await expect(update({ retentionSoftDeleteDays: 0 })).rejects.toMatchObject({
      data: { code: 'retention_out_of_bounds', reason: 'softDeleteDays' },
    });
    await expect(update({ retentionEventDays: 29 })).rejects.toMatchObject({
      data: { code: 'retention_out_of_bounds', reason: 'eventDays' },
    });
    await expect(update({ retentionAuditDays: 3651 })).rejects.toMatchObject({
      data: { code: 'retention_out_of_bounds', reason: 'auditDays' },
    });
    await update({ retentionEventDays: 60 });
    expect((await stored(t)).retention).toEqual({
      softDeleteDays: 10,
      eventDays: 60,
      auditDays: 100,
    });
    // Something else: the retention is not rewritten.
    await update({ senderName: 'Autre' });
    expect((await stored(t)).retention).toEqual({
      softDeleteDays: 10,
      eventDays: 60,
      auditDays: 100,
    });
  });
});

describe('settings: e-mail and sign-in providers', () => {
  test('an SMTP relay needs a host and a port; what is not given keeps what is stored', async () => {
    const { t, update } = await setup();
    await expect(
      update({ email: { provider: 'smtp', smtpHost: 'smtp.example.com' } }),
    ).rejects.toThrow('smtp_config_incomplete');
    await expect(update({ email: { provider: 'smtp', smtpPort: 587 } })).rejects.toThrow(
      'smtp_config_incomplete',
    );
    const relay = {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpUser: 'user',
      smtpPass: 'pass',
    };
    await update({ email: { provider: 'smtp', ...relay } });
    expect((await stored(t)).email).toEqual({ provider: 'smtp', ...relay, smtpSecure: false });
    // Another default: the relay stays, and an empty password keeps the stored one.
    await update({
      email: { provider: 'brevo', smsProvider: 'brevo', smtpPass: '', smtpSecure: true },
    });
    expect((await stored(t)).email).toEqual({
      provider: 'brevo',
      smsProvider: 'brevo',
      ...relay,
      smtpSecure: true,
    });
    expect((await lastAudit(t)).metadata).toMatchObject({ fields: [], emailProvider: 'brevo' });
    // Empty: the choice goes back to the core.
    await update({ email: { provider: '', smsProvider: '' } });
    expect((await stored(t)).email).toEqual({ ...relay, smtpSecure: true });
  });

  test('a default provider is one that sends on that channel', async () => {
    const { update } = await setup();
    for (const email of [{ provider: 'slack' }, { smsProvider: 'smtp' }, { provider: 'nope' }]) {
      await expect(update({ email })).rejects.toMatchObject({ data: { code: 'provider_unknown' } });
    }
  });

  test('a provider keeps its stored secret when none is given, and the audit names the providers, never a secret', async () => {
    const { t, update } = await setup();
    const sso = {
      providerId: 'acme',
      label: 'Acme',
      issuerUrl: 'https://id.acme.example',
      clientId: 'cid',
      scopes: ['openid'],
      enabled: true,
    };
    await update({
      ssoProviders: [{ ...sso, clientSecret: 'sso-secret' }],
      socialProviders: [
        { id: 'google', clientId: 'gid', clientSecret: 'google-secret', enabled: true },
      ],
    });
    await update({
      ssoProviders: [
        { ...sso, label: 'Acme SSO' },
        { ...sso, providerId: 'other', clientSecret: '' },
      ],
      socialProviders: [
        { id: 'google', clientId: 'gid2', clientSecret: '', enabled: false },
        { id: 'github', clientId: 'hid', enabled: true },
      ],
    });
    const cfg = await stored(t);
    expect(cfg.auth.ssoProviders).toEqual([
      { ...sso, label: 'Acme SSO', clientSecret: 'sso-secret' },
      { ...sso, providerId: 'other', clientSecret: '' },
    ]);
    expect(cfg.auth.socialProviders).toEqual([
      { id: 'google', clientId: 'gid2', clientSecret: 'google-secret', enabled: false },
      { id: 'github', clientId: 'hid', clientSecret: '', enabled: true },
    ]);
    const audit = await lastAudit(t);
    expect(audit.metadata).toEqual({
      fields: [],
      ssoProviderIds: ['acme', 'other'],
      socialProviderIds: ['google', 'github'],
    });
    expect(JSON.stringify(audit)).not.toContain('secret');

    // Another field: the providers stay as they are.
    await update({ magicLinkEnabled: false });
    expect((await stored(t)).auth).toEqual({
      magicLinkEnabled: false,
      ssoProviders: cfg.auth.ssoProviders,
      socialProviders: cfg.auth.socialProviders,
    });
  });
});

describe('the sign-in methods', () => {
  test('the settings refuse to turn every method off, server-side', async () => {
    const t = createTestConvex();
    const admin = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
    await seedConfig(t);
    const as = asIdentity(t, admin.identity);
    await expect(
      as.mutation(api.features.config.mutations.updateConfig, {
        magicLinkEnabled: false,
        socialProviders: [],
        ssoProviders: [],
      }),
    ).rejects.toThrow(/no_sign_in_method/);
    await as.mutation(api.features.config.mutations.updateConfig, {
      magicLinkEnabled: false,
      socialProviders: [{ id: 'google', clientId: 'id', clientSecret: 'secret', enabled: true }],
    });
    // The provider stored keeps the door open when the call leaves the providers alone.
    await as.mutation(api.features.config.mutations.updateConfig, { magicLinkEnabled: false });
    await expect(
      as.mutation(api.features.config.mutations.updateConfig, { socialProviders: [] }),
    ).rejects.toThrow(/no_sign_in_method/);
  });
});
