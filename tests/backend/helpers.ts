/** Not deployed code, so Node builtins are fine: bun lacks the `import.meta.glob` convex-test expects, and the real Better Auth component is seeded so the production auth path runs unmocked. */
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { jest } from 'bun:test';
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  PaginationOptions,
  PaginationResult,
  WithoutSystemFields,
} from 'convex/server';
import { addUp, type Tally } from '../../src/lib/tally';
import { convexTest, type TestConvex } from 'convex-test';
import aggregateSchema from '../../node_modules/@convex-dev/aggregate/dist/component/schema';
import betterAuthSchema from '../../node_modules/@convex-dev/better-auth/dist/component/schema';
import migrationsSchema from '../../node_modules/@convex-dev/migrations/dist/component/schema';
import rateLimiterSchema from '../../node_modules/@convex-dev/rate-limiter/dist/component/schema';
import { api, components, internal } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import type { MarketingConsentChannel } from '../../convex/_lib/validators/crm';
import type { EmailEvent } from '../../convex/_lib/validators/messaging';
import { brevoSmsEventType } from '../../convex/lib/messaging/brevo';
import { applyConsentChoice } from '../../convex/lib/consent/choice';
import { leadSearchText } from '../../convex/lib/leads/search';
import schema from '../../convex/schema';
import { onTestEnd } from '../support/teardown';

export {
  loadedDice,
  pinClock,
  pinDice,
  runAfter,
  runAll,
  runDue,
  unpinDice,
} from '../support/clock';

function globModules(
  root: string,
  skipDirs: string[] = [],
): Record<string, () => Promise<unknown>> {
  const modules: Record<string, () => Promise<unknown>> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.includes(entry.name)) walk(abs);
        continue;
      }
      // Same shape as convex-test's default glob: single-extension .ts/.js/.mts/.mjs.
      if (!/^[^.]+\.[mc]?[jt]s$/.test(entry.name)) continue;
      const rel = `./${relative(root, abs).replaceAll('\\', '/')}`;
      modules[rel] = () => import(abs);
    }
  };
  walk(root);
  return modules;
}

const appModules = globModules(join(import.meta.dir, '../../convex'));
const betterAuthDir = join(
  import.meta.dir,
  '../../node_modules/@convex-dev/better-auth/dist/component',
);
// testProfiles are the component's own test fixtures — not part of the runtime.
const betterAuthModules = globModules(betterAuthDir, ['testProfiles']);
const aggregateModules = globModules(
  join(import.meta.dir, '../../node_modules/@convex-dev/aggregate/dist/component'),
);
const rateLimiterModules = globModules(
  join(import.meta.dir, '../../node_modules/@convex-dev/rate-limiter/dist/component'),
);
const migrationsModules = globModules(
  join(import.meta.dir, '../../node_modules/@convex-dev/migrations/dist/component'),
);

export type T = TestConvex<typeof schema>;

/** Fresh test backend with the components registered, on a clock only the test moves; the setup closes it when the test ends. */
export function createTestConvex(): T {
  // A clock the test already set keeps its date.
  if (!jest.isFakeTimers()) jest.useFakeTimers();
  const t = convexTest(schema, appModules);
  t.registerComponent('betterAuth', betterAuthSchema, betterAuthModules);
  t.registerComponent('migrations', migrationsSchema, migrationsModules);
  t.registerComponent('leadListMemberCounts', aggregateSchema, aggregateModules);
  t.registerComponent('leadsByOwner', aggregateSchema, aggregateModules);
  t.registerComponent('leadsByLifecycle', aggregateSchema, aggregateModules);
  t.registerComponent('companiesTotal', aggregateSchema, aggregateModules);
  t.registerComponent('leadsByCompany', aggregateSchema, aggregateModules);
  t.registerComponent('dealsByStage', aggregateSchema, aggregateModules);
  t.registerComponent('dealsByPipelineStatus', aggregateSchema, aggregateModules);
  t.registerComponent('activitiesByOwner', aggregateSchema, aggregateModules);
  t.registerComponent('activitiesByTeam', aggregateSchema, aggregateModules);
  t.registerComponent('companiesByOwner', aggregateSchema, aggregateModules);
  t.registerComponent('dealsByOwnerStage', aggregateSchema, aggregateModules);
  t.registerComponent('dealsByOwnerStatus', aggregateSchema, aggregateModules);
  t.registerComponent('rateLimiter', rateLimiterSchema, rateLimiterModules);
  onTestEnd(() => close(t));
  return t;
}

/** What a test scheduled and did not run never runs: it would fire later, inside another test. */
async function close(t: T): Promise<void> {
  await t.finishInProgressScheduledFunctions();
  await t.run(async (ctx) => {
    const jobs = await ctx.db.system.query('_scheduled_functions').collect();
    for (const job of jobs) {
      if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
    }
  });
}

/** The deployment's settings as a fresh install leaves them, with what the test needs on top; on settings already there, only what is given changes. */
export function seedConfig(
  t: T,
  overrides: Partial<WithoutSystemFields<Doc<'appConfig'>>> = {},
): Promise<Id<'appConfig'>> {
  return t.run(async (ctx) => {
    const existing = await ctx.db.query('appConfig').first();
    if (existing) {
      await ctx.db.patch(existing._id, overrides);
      return existing._id;
    }
    return await ctx.db.insert('appConfig', {
      organizationName: 'WAP',
      appUrl: 'http://localhost:4202',
      senderEmail: 'crm@example.com',
      senderName: 'CRM',
      auth: { magicLinkEnabled: true },
      updatedAt: Date.now(),
      ...overrides,
    });
  });
}

export const WEBHOOK_TOKEN = 'test-webhook-secret';

/** The Brevo plugin installed and connected, as the settings keep it: what lets a test send e-mails and SMS. */
export const brevoConfig = (apiKey = 'test-brevo-key', smsSender = '') => ({
  plugins: ['brevo'],
  messaging: {
    brevo: { credentials: { apiKey, smsSender }, webhookToken: WEBHOOK_TOKEN, connectedAt: 0 },
  },
});

export const seedBrevo = (t: T) => seedConfig(t, brevoConfig());

/** An e-mail event as the plugin's webhook records it, under the send's `providerMessageId`. */
export const recordEmailEvent = (
  t: Pick<T, 'mutation'>,
  {
    providerMessageId,
    ...event
  }: Omit<EmailEvent, 'channel' | 'messageId'> & {
    providerMessageId: string;
  },
) =>
  t.mutation(internal.features.campaigns.internal.recordProviderEvents, {
    events: [{ channel: 'email', messageId: providerMessageId, ...event }],
  });

/** The same for a SMS event, from the status Brevo gives; a status it does not know records nothing. */
export async function recordSmsEvent(
  t: Pick<T, 'mutation'>,
  event: {
    providerMessageId?: string;
    recipient?: string;
    reply?: string;
    msgStatus: string;
    eventAt: number;
  },
): Promise<null> {
  const type = brevoSmsEventType(event.msgStatus, event.reply);
  if (!type) return null;
  return await t.mutation(internal.features.campaigns.internal.recordProviderEvents, {
    events: [
      {
        channel: 'sms',
        messageId: event.providerMessageId,
        recipient: event.recipient,
        type,
        eventAt: event.eventAt,
      },
    ],
  });
}

export type SeededEmployee = {
  userId: Id<'users'>;
  authId: string;
  /** Pass to `asIdentity` / `t.withIdentity` to act as this employee. */
  identity: { subject: string; sessionId: string };
};

/** An employee with its Better Auth user and live session, wired as in production: `users.authId` is the auth user `_id`, the identity `sessionId` the session `_id`. */
export async function seedEmployee(
  t: T,
  opts: {
    email: string;
    // A built-in role, or the key of a custom one.
    role?: 'admin' | 'manager' | 'member' | (string & {});
    firstName?: string;
    lastName?: string;
    deletedAt?: number;
    /** Session expiry offset in ms; negative seeds an expired session. */
    sessionTtlMs?: number;
  },
): Promise<SeededEmployee> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const authUser = (await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: 'user',
        data: {
          email: opts.email,
          emailVerified: true,
          name: `${opts.firstName ?? 'Test'} ${opts.lastName ?? 'User'}`,
          createdAt: now,
          updatedAt: now,
        },
      },
    })) as { _id: string };
    const session = (await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: 'session',
        data: {
          userId: authUser._id,
          token: `test-token-${authUser._id}`,
          expiresAt: now + (opts.sessionTtlMs ?? 60 * 60 * 1000),
          createdAt: now,
          updatedAt: now,
        },
      },
    })) as { _id: string };
    const userId = await ctx.db.insert('users', {
      type: 'employee',
      role: opts.role ?? 'member',
      email: opts.email,
      firstName: opts.firstName ?? 'Test',
      lastName: opts.lastName ?? 'User',
      birthDate: '1970-01-01',
      jobTitle: 'CRM',
      phone: '',
      address: { street: '', streetNumber: '', postalCode: '', city: '', country: 'FR' },
      authId: authUser._id,
      updatedAt: now,
      ...(opts.deletedAt !== undefined ? { deletedAt: opts.deletedAt } : {}),
    });
    return {
      userId,
      authId: authUser._id,
      identity: { subject: authUser._id, sessionId: session._id },
    };
  });
}

/** `t.withIdentity` typed to accept the custom `sessionId` claim. */
export function asIdentity(t: T, identity: SeededEmployee['identity']) {
  return t.withIdentity(identity as Parameters<T['withIdentity']>[0]);
}

/** A raw insert bypasses the triggers: `searchText` is stamped here, but the aggregate counters are not fed, so count tests must create leads through the mutations. */
export async function seedLead(
  t: T,
  fields: Partial<Doc<'leads'>> & { email?: string },
): Promise<Id<'leads'>> {
  return await t.run(async (ctx) => {
    const doc = {
      firstName: fields.firstName ?? 'Jean',
      lastName: fields.lastName ?? 'Dupont',
      email: fields.email ?? `lead-${Math.random().toString(36).slice(2)}@example.com`,
      phone: fields.phone ?? '',
      marketingConsent: fields.marketingConsent ?? [],
      consentToken: fields.consentToken ?? `test-consent-${Math.random().toString(36).slice(2)}`,
      isRedFlagged: fields.isRedFlagged ?? false,
      ownerIds: fields.ownerIds ?? [],
      updatedAt: Date.now(),
      ...fields,
    } as Doc<'leads'>;
    return await ctx.db.insert('leads', { ...doc, searchText: leadSearchText(doc) });
  });
}

/** A contact as those created before the presumed consent: never asked about any channel. */
export async function clearPresumedConsent(t: T, leadId: Id<'leads'>): Promise<void> {
  await t.run((ctx) => ctx.db.patch(leadId, { marketingConsent: [] }));
}

/** A contact's channels set as a public link would, straight through the consent logic: for tests that need a consent without the preference centre. */
export async function setConsentChannels(
  t: T,
  leadId: Id<'leads'>,
  channels: MarketingConsentChannel[],
): Promise<void> {
  await t.run(async (ctx) => {
    const lead = await ctx.db.get(leadId);
    if (!lead) throw new Error('no such lead');
    await applyConsentChoice(ctx, lead, { channels }, { source: 'public_link' });
  });
}

/** Every lead matching a filter, gathered as the interface does it: page after page until the cursor ends. */
export async function matchingLeads(
  as: ReturnType<typeof asIdentity>,
  filters: Omit<FunctionArgs<typeof api.features.leads.queries.matchingLeadsPage>, 'cursor'> = {},
) {
  const found = { leadIds: [] as Id<'leads'>[], total: 0, withEmail: 0, withPhone: 0, pages: 0 };
  let cursor: string | null = null;
  do {
    const page: FunctionReturnType<typeof api.features.leads.queries.matchingLeadsPage> =
      await as.query(api.features.leads.queries.matchingLeadsPage, { ...filters, cursor });
    found.leadIds.push(...page.leadIds);
    found.total += page.leadIds.length;
    found.withEmail += page.withEmail;
    found.withPhone += page.withPhone;
    found.pages++;
    // A cursor that never ends is a failure, not a test that never ends.
    if (found.pages > 100) throw new Error('matchingLeadsPage: the cursor does not end');
    cursor = page.cursor;
  } while (cursor !== null);
  return found;
}

type Caller = ReturnType<typeof asIdentity>;
type TotalsQuery = FunctionReference<
  'query',
  'public',
  { paginationOpts: PaginationOptions },
  PaginationResult<Tally>
>;

/** The totals of a `count…Paginated` query, gathered as the interface does it; `numItems` small makes it cross pages. */
export async function totalsOf<Q extends TotalsQuery>(
  as: Caller,
  query: Q,
  args: Omit<FunctionArgs<Q>, 'paginationOpts'>,
  numItems = 2,
): Promise<FunctionReturnType<Q>['page'][number]> {
  const pages: Tally[] = [];
  let cursor: string | null = null;
  do {
    const result: PaginationResult<Tally> = await as.query(query as TotalsQuery, {
      ...args,
      paginationOpts: { numItems, cursor },
    });
    pages.push(...result.page);
    // A cursor that never ends is a failure, not a test that never ends.
    if (pages.length > 1000) throw new Error('the cursor does not end');
    cursor = result.isDone ? null : result.continueCursor;
  } while (cursor !== null);
  return addUp(pages) as FunctionReturnType<Q>['page'][number];
}

export const leadTotals = (
  as: Caller,
  filters: Omit<
    FunctionArgs<typeof api.features.leads.queries.countLeadsPaginated>,
    'paginationOpts'
  > = {},
) => totalsOf(as, api.features.leads.queries.countLeadsPaginated, filters);
