import { beforeEach, describe, expect, jest, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { IMPORT_BATCH_SIZE } from '../../convex/_lib/validators/imports';
import { ConvexError } from 'convex/values';
import { setExtensionsForTests } from '../../convex/extensions';
import {
  asIdentity,
  createTestConvex,
  seedEmployee,
  seedLead,
  type T,
  pinClock,
  runAll,
} from './helpers';

const NOW = Date.parse('2026-09-25T09:00:00Z');
beforeEach(() => {
  pinClock(NOW);
});
// Running timers moves the date: it goes back, for the seeded sessions.
const settle = (t: T, backTo = NOW) => runAll(t, backTo);

const ADDRESS = {
  country: 'FR',
  streetNumber: '12',
  street: 'rue de la République',
  postalCode: '69003',
  city: 'Lyon',
};

async function setup() {
  const t = createTestConvex();
  const admin = await seedEmployee(t, { email: 'admin@example.com', role: 'admin' });
  const as = asIdentity(t, admin.identity);
  await as.mutation(api.features.deals.mutations.ensureDefaultPipeline, {});
  return { t, as, admin };
}

type As = Awaited<ReturnType<typeof setup>>['as'];
type Row = { data?: Record<string, unknown>; error?: string; raw?: string[] };

/** A job with its rows uploaded, as the SPA does it. */
async function upload(
  as: As,
  entity: 'lead' | 'company' | 'deal' | 'activity',
  rows: Row[],
  extra: { listId?: Id<'leadLists'>; headers?: string[] } = {},
): Promise<Id<'importJobs'>> {
  const headers = extra.headers ?? ['a', 'b'];
  const jobId = await as.mutation(api.features.imports.mutations.createJob, {
    entity,
    fileName: 'fichier.csv',
    headers,
    targets: headers.map(() => null),
    listId: extra.listId,
    totalRows: rows.length,
  });
  for (let start = 0; start < rows.length; start += 500) {
    await as.mutation(api.features.imports.mutations.appendRows, {
      jobId,
      rows: rows.slice(start, start + 500).map((row, i) => ({
        index: start + i,
        line: start + i + 2,
        raw: row.raw ?? ['x', 'y'],
        // biome-ignore lint/suspicious/noExplicitAny: test rows of every entity
        data: row.data as any,
        error: row.error,
      })),
    });
  }
  return jobId;
}

const job = (t: T, jobId: Id<'importJobs'>) => t.run((ctx) => ctx.db.get(jobId));
const rowsOf = (t: T, jobId: Id<'importJobs'>) =>
  t.run((ctx) =>
    ctx.db
      .query('importRows')
      .withIndex('by_job_index', (q) => q.eq('jobId', jobId))
      .collect(),
  );

async function simulate(t: T, as: As, jobId: Id<'importJobs'>) {
  await as.mutation(api.features.imports.mutations.simulateJob, { jobId });
  await settle(t);
  return (await job(t, jobId))!;
}
async function launch(
  t: T,
  as: As,
  jobId: Id<'importJobs'>,
  duplicatePolicy?: 'update' | 'create',
) {
  await as.mutation(api.features.imports.mutations.launchJob, { jobId, duplicatePolicy });
  await settle(t);
  return (await job(t, jobId))!;
}

describe('advanced import', () => {
  test('mappings: saved per entity, listed newest first, renamed, deleted', async () => {
    const { as } = await setup();
    const first = await as.mutation(api.features.imports.mutations.saveMapping, {
      entity: 'lead',
      name: 'Export HubSpot',
      headers: ['First Name', 'Last Name', 'Email'],
      targets: ['firstname', 'lastname', 'email'],
    });
    jest.setSystemTime(new Date(NOW + 1000));
    await as.mutation(api.features.imports.mutations.saveMapping, {
      entity: 'company',
      name: 'Sociétés',
      headers: ['Nom'],
      targets: ['name'],
    });
    const second = await as.mutation(api.features.imports.mutations.saveMapping, {
      entity: 'lead',
      name: 'Excel',
      headers: ['Prénom', 'Nom'],
      targets: ['firstname', 'lastname'],
    });
    const leads = await as.query(api.features.imports.queries.listMappings, { entity: 'lead' });
    expect(leads.map((m) => m.name)).toEqual(['Excel', 'Export HubSpot']);
    expect(leads[1]).toMatchObject({ targets: ['firstname', 'lastname', 'email'] });
    await as.mutation(api.features.imports.mutations.saveMapping, {
      mappingId: first,
      entity: 'lead',
      name: 'HubSpot 2026',
      headers: ['First Name', 'Last Name', 'Email', 'Phone'],
      targets: ['firstname', 'lastname', 'email', 'phone'],
    });
    await as.mutation(api.features.imports.mutations.deleteMapping, { mappingId: second });
    const after = await as.query(api.features.imports.queries.listMappings, { entity: 'lead' });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      name: 'HubSpot 2026',
      headers: ['First Name', 'Last Name', 'Email', 'Phone'],
    });
    await expect(
      as.mutation(api.features.imports.mutations.saveMapping, {
        entity: 'lead',
        name: ' ',
        headers: ['a'],
        targets: [null],
      }),
    ).rejects.toThrow(/mapping_name_required/);
  });

  test('contacts: the dry run says what the run then does, row for row, and only the errors stay', async () => {
    const { t, as } = await setup();
    const known = await seedLead(t, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
    });
    // Through the mutation: the dedupe keys the duplicate search reads are stamped by the trigger.
    const twin = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Bob',
      lastName: 'Marley',
      phone: '+33612345678',
      address: ADDRESS,
    });
    const listId = await as.mutation(api.features.leadLists.mutations.createLeadList, {
      name: 'Import',
    });
    const jobId = await upload(
      as,
      'lead',
      [
        { data: { firstName: 'New', lastName: 'Person', email: 'new@example.com' } },
        { data: { firstName: 'Ada', lastName: 'Byron', email: 'ADA@example.com', comment: 'MAJ' } },
        // Another email, the same name: a probable duplicate of Bob.
        {
          data: {
            firstName: 'Bob',
            lastName: 'Marley',
            email: 'bob2@example.com',
            phone: '0612345678',
            address: ADDRESS,
          },
        },
        {
          data: {
            firstName: 'Bad',
            lastName: 'Stage',
            email: 'bad@example.com',
            lifecycleStage: 'nope',
          },
        },
        { error: 'Prénom requis', raw: ['', 'Sans prénom'] },
      ],
      { listId },
    );

    const simulated = await simulate(t, as, jobId);
    expect(simulated.status).toBe('simulated');
    expect(simulated.counts).toEqual({ created: 1, updated: 1, duplicates: 1, errors: 2 });
    const verdicts = (await rowsOf(t, jobId)).sort((a, b) => a.index - b.index);
    expect(verdicts.map((r) => r.outcome)).toEqual([
      'create',
      'update',
      'duplicate',
      'error',
      'error',
    ]);
    expect(verdicts[1]).toMatchObject({
      matchId: known,
      matchLabel: 'Ada Lovelace (ada@example.com)',
    });
    expect(verdicts[2]).toMatchObject({ matchId: twin, reasons: ['name_place'] });
    expect(verdicts[3]?.error).toBe('unknown_lifecycle_stage');
    // Nothing was written.
    expect((await t.run((ctx) => ctx.db.get(known)))?.lastName).toBe('Lovelace');
    expect(await t.run((ctx) => ctx.db.query('leads').collect())).toHaveLength(2);
    await expect(as.mutation(api.features.imports.mutations.launchJob, { jobId })).rejects.toThrow(
      /duplicate_policy_required/,
    );

    const done = await launch(t, as, jobId, 'update');
    expect(done.status).toBe('done');
    expect(done.simulated).toEqual(simulated.counts);
    expect(done.counts).toEqual({ created: 1, updated: 2, duplicates: 0, errors: 2 });
    const leads = await t.run((ctx) => ctx.db.query('leads').collect());
    expect(leads).toHaveLength(3);
    expect(await t.run((ctx) => ctx.db.get(known))).toMatchObject({
      lastName: 'Byron',
      comment: 'MAJ',
    });
    // The duplicate updated Bob and brought him the email he did not have.
    expect(await t.run((ctx) => ctx.db.get(twin))).toMatchObject({ email: 'bob2@example.com' });
    // The rows written are gone, the rows in error stay with the file's cells for the export.
    const left = await rowsOf(t, jobId);
    expect(left.map((r) => r.outcome)).toEqual(['error', 'error']);
    const errors = await as.query(api.features.imports.queries.errorRows, { jobId });
    expect(errors.rows.map((r) => r.error)).toEqual(['unknown_lifecycle_stage', 'Prénom requis']);
    expect(errors.rows[1]?.raw).toEqual(['', 'Sans prénom']);
    // Every contact written joined the list.
    const members = await t.run((ctx) => ctx.db.query('leadListMembers').collect());
    expect(members.filter((m) => m.listId === listId)).toHaveLength(3);
    const audits = await t.run((ctx) => ctx.db.query('auditLogs').collect());
    expect(audits.find((a) => a.entityType === 'importJob')?.metadata).toMatchObject({
      entity: 'lead',
      counts: done.counts,
    });
  });

  test('contacts: the policy « create anyway » creates the probable duplicate', async () => {
    const { t, as } = await setup();
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Bob',
      lastName: 'Marley',
      phone: '+33612345678',
      address: ADDRESS,
    });
    const jobId = await upload(as, 'lead', [
      {
        data: {
          firstName: 'Bob',
          lastName: 'Marley',
          email: 'bob2@example.com',
          phone: '0612345678',
          address: ADDRESS,
        },
      },
    ]);
    expect((await simulate(t, as, jobId)).counts.duplicates).toBe(1);
    const done = await launch(t, as, jobId, 'create');
    expect(done.counts).toEqual({ created: 1, updated: 0, duplicates: 0, errors: 0 });
    expect(await t.run((ctx) => ctx.db.query('leads').collect())).toHaveLength(2);
  });

  test('contacts: a shared phone alone is no duplicate', async () => {
    const { t, as } = await setup();
    await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Bob',
      lastName: 'Marley',
      phone: '+33612345678',
    });
    const jobId = await upload(as, 'lead', [
      { data: { firstName: 'Ada', lastName: 'Lovelace', phone: '0612345678' } },
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ created: 1, duplicates: 0 });
  });

  test('contacts: a resemblance is no duplicate, only the same name at the same postal code is, or in the same city without one', async () => {
    const { t, as } = await setup();
    const twin = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Hélène',
      lastName: 'Le Goff',
      email: 'helene@example.com',
      address: ADDRESS,
    });
    const row = (data: Record<string, unknown>) => ({
      data: { firstName: 'Hélène', lastName: 'Le Goff', email: 'h@example.com', ...data },
    });
    const jobId = await upload(as, 'lead', [
      row({}),
      row({ lastName: 'Le Gof', address: ADDRESS }),
      row({ firstName: 'Yann', address: ADDRESS }),
      row({ address: { ...ADDRESS, postalCode: '13001', city: 'Marseille' } }),
      row({ address: { ...ADDRESS, country: 'BE', postalCode: '1000' } }),
      // Another postal code of the same city: a namesake.
      row({ address: { ...ADDRESS, postalCode: '69001' } }),
      // The street is not compared; case, accents and punctuation aside, the name is the same.
      row({ address: { ...ADDRESS, street: 'r. République', city: 'Lyon 3e' } }),
      row({
        firstName: 'HELENE',
        lastName: 'LE-GOFF',
        address: { ...ADDRESS, city: 'LYON' },
      }),
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ created: 6, duplicates: 2 });
    const verdicts = (await rowsOf(t, jobId)).sort((a, b) => a.index - b.index);
    for (const verdict of verdicts.slice(6)) {
      expect(verdict).toMatchObject({ matchId: twin, reasons: ['name_place'] });
    }
  });

  test('contacts: a file without full addresses matches on the postal code, else on the city, and writes neither', async () => {
    const { t, as } = await setup();
    const twin = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Bob',
      lastName: 'Marley',
      address: { ...ADDRESS, postalCode: '06110', city: 'Le Cannet' },
    });
    const row = (postalCode: string, city: string) => ({
      data: { firstName: 'Bob', lastName: 'Marley', place: { country: 'FR', postalCode, city } },
    });
    const jobId = await upload(as, 'lead', [
      row('', 'LE CANNET'),
      // The zero a spreadsheet drops.
      row('6110', ''),
      row('', 'Nice'),
      row('06000', 'Le Cannet'),
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ created: 2, duplicates: 2 });
    const verdicts = (await rowsOf(t, jobId)).sort((a, b) => a.index - b.index);
    for (const verdict of verdicts.slice(0, 2)) {
      expect(verdict).toMatchObject({ matchId: twin, reasons: ['name_place'] });
    }
    await launch(t, as, jobId, 'create');
    const leads = await t.run((ctx) => ctx.db.query('leads').collect());
    expect(leads).toHaveLength(5);
    expect(leads.filter((lead) => lead.address || 'place' in lead)).toHaveLength(1);
  });

  test('contacts: the same RPPS is a duplicate whatever the name, two different ones never are', async () => {
    const { t, as } = await setup();
    const define = (type: 'rpps' | 'text') =>
      as.mutation(api.features.properties.mutations.createDefinition, {
        entityType: 'lead',
        label: type,
        type,
        showInTable: false,
      });
    const rpps = await define('rpps');
    const text = await define('text');
    const doctor = await as.mutation(api.features.leads.mutations.createLead, {
      firstName: 'Claire',
      lastName: 'Fontaine',
      email: 'claire@example.com',
      address: ADDRESS,
      customProperties: { [rpps]: '10001234567' },
    });
    // A contact from before the key existed is found once the migration has stamped it.
    await t.run(async (ctx) => {
      const lead = await ctx.db.get(doctor);
      if (!lead?.dedupe) throw new Error('no keys');
      const { rpps: stamped, ...before } = lead.dedupe;
      expect(stamped).toBe('10001234567');
      await ctx.db.patch(doctor, { dedupe: before });
    });
    await t.mutation(internal.migrations.addRppsKeys, {});
    const jobId = await upload(as, 'lead', [
      {
        data: {
          firstName: 'Claire',
          lastName: 'Martin',
          email: 'c.martin@example.com',
          customProperties: { [rpps]: '1000 1234 567' },
        },
      },
      {
        data: {
          firstName: 'Claire',
          lastName: 'Fontaine',
          email: 'other@example.com',
          address: ADDRESS,
          customProperties: { [rpps]: '10007654321' },
        },
      },
      // The same digits in a property that is no RPPS prove nothing.
      {
        data: {
          firstName: 'Paul',
          lastName: 'Langevin',
          customProperties: { [text]: '10001234567' },
        },
      },
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ created: 2, duplicates: 1 });
    const verdicts = (await rowsOf(t, jobId)).sort((a, b) => a.index - b.index);
    expect(verdicts[0]).toMatchObject({ matchId: doctor, reasons: ['rpps'] });
  });

  test('contacts: each row follows its own decision, the others the policy', async () => {
    const { t, as } = await setup();
    const names = ['Marley', 'Dylan', 'Seger'];
    const ids: Id<'leads'>[] = [];
    for (const lastName of names) {
      ids.push(
        await as.mutation(api.features.leads.mutations.createLead, {
          firstName: 'Bob',
          lastName,
          phone: '+33612345678',
          address: ADDRESS,
        }),
      );
    }
    const known = await seedLead(t, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
    });
    const jobId = await upload(as, 'lead', [
      ...names.map((lastName) => ({
        data: {
          firstName: 'Bob',
          lastName,
          phone: '0700000000',
          address: ADDRESS,
          comment: 'fichier',
        },
      })),
      {
        data: { firstName: 'A.', lastName: 'Byron', email: 'ada@example.com', comment: 'fichier' },
      },
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ duplicates: 3, updated: 1 });
    const rows = await rowsOf(t, jobId);
    const decide = (i: number, decision: 'update' | 'fill' | 'create') =>
      as.mutation(api.features.imports.mutations.setRowDecision, { rowId: rows[i]._id, decision });
    await decide(1, 'fill');
    await decide(2, 'create');
    await expect(decide(3, 'create')).rejects.toThrow(/import_decision_not_allowed/);
    await decide(3, 'fill');

    const done = await launch(t, as, jobId, 'update');
    expect(done.counts).toEqual({ created: 1, updated: 3, duplicates: 0, errors: 0 });
    const get = (id: Id<'leads'>) => t.run((ctx) => ctx.db.get(id));
    expect(await get(ids[0])).toMatchObject({
      phone: '0700000000',
      address: ADDRESS,
      comment: 'fichier',
    });
    expect(await get(ids[1])).toMatchObject({ phone: '+33612345678', comment: 'fichier' });
    const untouched = await get(ids[2]);
    expect(untouched?.phone).toBe('+33612345678');
    expect(untouched?.comment).toBeUndefined();
    expect(await get(known)).toMatchObject({
      firstName: 'Ada',
      lastName: 'Lovelace',
      comment: 'fichier',
    });
  });

  test('a postal code that lost its leading zero gets it back', async () => {
    const { t, as } = await setup();
    const address = { country: 'FR', streetNumber: '12', street: 'Route De Valbonne', city: 'X' };
    const jobId = await upload(as, 'lead', [
      { data: { firstName: 'A', lastName: 'B', address: { ...address, postalCode: '6110' } } },
      { data: { firstName: 'C', lastName: 'D', address: { ...address, postalCode: '611' } } },
    ]);
    expect((await simulate(t, as, jobId)).counts).toMatchObject({ created: 1, errors: 1 });
    await launch(t, as, jobId);
    const leads = await t.run((ctx) => ctx.db.query('leads').collect());
    expect(leads.map((l) => l.address?.postalCode)).toEqual(['06110']);
  });

  test.each([
    'Too many bytes read in a single function execution (limit: 1 bytes).',
    'Function execution timed out (maximum duration: 1s)',
  ])('a batch over a limit is halved until it passes, every row once: %s', async (limit) => {
    const { t, as } = await setup();
    const total = IMPORT_BATCH_SIZE * 2 + 50;
    const rows = Array.from({ length: total }, (_, i) => ({
      data: { firstName: 'P', lastName: `N${i}`, email: `p${i}@example.com` },
    }));
    const jobId = await upload(as, 'lead', rows);
    await simulate(t, as, jobId);
    let calls = 0;
    setExtensionsForTests({
      beforeLeadCreate: async (_ctx, { count }) => {
        calls += 1;
        // The first batch passes, so the split happens part-way through the file.
        if (calls > 1 && count > IMPORT_BATCH_SIZE / 4) {
          throw new Error(limit);
        }
      },
    });
    const done = await launch(t, as, jobId);
    setExtensionsForTests(null);
    expect(done).toMatchObject({ status: 'done', batchSize: IMPORT_BATCH_SIZE / 4 });
    expect(done.counts).toEqual({ created: total, updated: 0, duplicates: 0, errors: 0 });
    const emails = (await t.run((ctx) => ctx.db.query('leads').collect())).map((l) => l.email);
    expect(emails).toHaveLength(total);
    expect(new Set(emails).size).toBe(total);
  });

  test('a batch that throws interrupts the job; the resume takes it up at that batch and creates no duplicate', async () => {
    const { t, as } = await setup();
    const total = IMPORT_BATCH_SIZE * 2 + 50;
    const rows = Array.from({ length: total }, (_, i) => ({
      data: { firstName: 'P', lastName: `N${i}`, email: `p${i}@example.com` },
    }));
    const jobId = await upload(as, 'lead', rows);
    expect((await simulate(t, as, jobId)).counts.created).toBe(total);
    // The second batch's gate refuses: the batch is rolled back whole, the first stays committed.
    let calls = 0;
    setExtensionsForTests({
      beforeLeadCreate: async () => {
        calls += 1;
        if (calls === 2) throw new Error('quota_exceeded');
      },
    });
    const interrupted = await launch(t, as, jobId);
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      interruptedFrom: 'running',
      nextBatch: 1,
      error: 'quota_exceeded',
    });
    expect(interrupted.counts.created).toBe(IMPORT_BATCH_SIZE);
    expect(await t.run((ctx) => ctx.db.query('leads').collect())).toHaveLength(IMPORT_BATCH_SIZE);
    await expect(as.mutation(api.features.imports.mutations.launchJob, { jobId })).rejects.toThrow(
      /import_not_simulated/,
    );

    setExtensionsForTests(null);
    await as.mutation(api.features.imports.mutations.resumeJob, { jobId });
    await settle(t);
    const done = (await job(t, jobId))!;
    expect(done).toMatchObject({ status: 'done', nextBatch: 3 });
    expect(done.counts).toEqual({ created: total, updated: 0, duplicates: 0, errors: 0 });
    const emails = (await t.run((ctx) => ctx.db.query('leads').collect())).map((l) => l.email);
    expect(emails).toHaveLength(total);
    expect(new Set(emails).size).toBe(total);
    expect(await rowsOf(t, jobId)).toEqual([]);
  });

  test('cancel drops the rows; delete drops the report; a job is its owner’s unless settings', async () => {
    const { t, as } = await setup();
    const member = await seedEmployee(t, { email: 'member@example.com', role: 'member' });
    const asMember = asIdentity(t, member.identity);
    const jobId = await upload(as, 'lead', [
      { data: { firstName: 'A', lastName: 'B', email: 'ab@example.com' } },
    ]);
    await expect(asMember.query(api.features.imports.queries.getJob, { jobId })).rejects.toThrow(
      /import_not_found/,
    );
    await as.mutation(api.features.imports.mutations.cancelJob, { jobId });
    await settle(t);
    expect((await job(t, jobId))?.status).toBe('cancelled');
    expect(await rowsOf(t, jobId)).toEqual([]);
    await as.mutation(api.features.imports.mutations.deleteJob, { jobId });
    await settle(t);
    expect(await job(t, jobId)).toBeNull();
    // A member sees only their own jobs.
    const own = await upload(asMember, 'lead', [
      { data: { firstName: 'C', lastName: 'D', email: 'cd@example.com' } },
    ]);
    expect(
      (await asMember.query(api.features.imports.queries.listJobs, {})).map((j) => j._id),
    ).toEqual([own]);
    expect((await as.query(api.features.imports.queries.listJobs, {})).map((j) => j._id)).toEqual([
      own,
    ]);
  });

  test('companies: matched by registration number, domain or exact name, else created; identifiers validated', async () => {
    const { t, as } = await setup();
    const acme = await as.mutation(api.features.companies.mutations.createCompany, {
      name: 'ACME',
      country: 'FR',
      registrationNumber: '55210055400013',
      domain: 'acme.fr',
    });
    const jobId = await upload(as, 'company', [
      // Registration number in a looser form, a new name: an update of ACME.
      {
        data: {
          name: 'ACME SA',
          country: 'FR',
          registrationNumber: '552 100 554 00013',
          sector: 'Industrie',
        },
      },
      { data: { name: 'Globex', domain: 'globex.com', headcount: 120 } },
      // A number the country's scheme refuses is a row error (letters alone are dropped as no number).
      { data: { name: 'Initech', country: 'FR', registrationNumber: '123' } },
      { data: { name: '  ' } },
    ]);
    const simulated = await simulate(t, as, jobId);
    expect(simulated.counts).toEqual({ created: 1, updated: 1, duplicates: 0, errors: 2 });
    const done = await launch(t, as, jobId);
    expect(done.counts).toEqual({ created: 1, updated: 1, duplicates: 0, errors: 2 });
    expect(await t.run((ctx) => ctx.db.get(acme))).toMatchObject({
      name: 'ACME SA',
      sector: 'Industrie',
    });
    const companies = await t.run((ctx) => ctx.db.query('companies').collect());
    expect(companies.map((c) => c.name).sort()).toEqual(['ACME SA', 'Globex']);
    const errors = await as.query(api.features.imports.queries.errorRows, { jobId });
    expect(errors.rows.map((r) => r.error)).toEqual([
      expect.stringMatching(/invalid_registration_number/),
      'company_name_required',
    ]);

    // A second import of the same file: by name and by domain, nothing doubles.
    const again = await upload(as, 'company', [
      { data: { name: 'Globex', sector: 'Tech' } },
      { data: { name: 'ACME SA', domain: 'acme.fr', website: 'https://acme.fr' } },
    ]);
    await simulate(t, as, again);
    expect((await launch(t, as, again)).counts).toEqual({
      created: 0,
      updated: 2,
      duplicates: 0,
      errors: 0,
    });
    expect(await t.run((ctx) => ctx.db.query('companies').collect())).toHaveLength(2);
  });

  test('deals: pipeline and stage by label, contact by email, the same title of a contact updates', async () => {
    const { t, as } = await setup();
    const ada = await seedLead(t, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
    });
    const jobId = await upload(as, 'deal', [
      {
        data: {
          title: 'Contrat Ada',
          amount: 1000,
          currency: 'eur',
          stage: 'Qualifiée',
          contactEmail: 'Ada@example.com',
          expectedCloseDate: '2026-12-31',
        },
      },
      { data: { title: 'Sans contact', amount: 50 } },
      { data: { title: 'Inconnu', contactEmail: 'nobody@example.com' } },
      { data: { title: 'Mauvaise étape', stage: 'Lune' } },
      { data: { title: 'Autre pipeline', pipeline: 'Inexistant' } },
    ]);
    expect((await simulate(t, as, jobId)).counts).toEqual({
      created: 2,
      updated: 0,
      duplicates: 0,
      errors: 3,
    });
    const done = await launch(t, as, jobId);
    expect(done.counts).toEqual({ created: 2, updated: 0, duplicates: 0, errors: 3 });
    const deals = await t.run((ctx) => ctx.db.query('deals').collect());
    const contract = deals.find((d) => d.title === 'Contrat Ada');
    expect(contract).toMatchObject({
      amount: 1000,
      currency: 'EUR',
      stageKey: 'qualified',
      leadId: ada,
      expectedCloseDate: '2026-12-31',
    });
    expect(deals.find((d) => d.title === 'Sans contact')?.stageKey).toBe('new');
    const errors = await as.query(api.features.imports.queries.errorRows, { jobId });
    expect(errors.rows.map((r) => r.error)).toEqual([
      'contact_not_found',
      'unknown_stage',
      'pipeline_not_found',
    ]);

    // The same file again: Ada's contract is updated and moved, the deal without a contact is created again.
    const again = await upload(as, 'deal', [
      {
        data: {
          title: 'contrat ada',
          amount: 1500,
          stage: 'Proposition envoyée',
          contactEmail: 'ada@example.com',
        },
      },
      { data: { title: 'Sans contact', amount: 50 } },
    ]);
    await simulate(t, as, again);
    expect((await launch(t, as, again)).counts).toEqual({
      created: 1,
      updated: 1,
      duplicates: 0,
      errors: 0,
    });
    expect(await t.run((ctx) => ctx.db.get(contract!._id))).toMatchObject({
      amount: 1500,
      stageKey: 'proposal',
    });
    expect(await t.run((ctx) => ctx.db.query('deals').collect())).toHaveLength(3);
  });

  test('activities: contact by email, company by name, the same title and date of a contact updates', async () => {
    const { t, as, admin } = await setup();
    const ada = await seedLead(t, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
    });
    const acme = await as.mutation(api.features.companies.mutations.createCompany, {
      name: 'ACME',
      country: 'FR',
    });
    const due = Date.parse('2026-10-01T09:00:00Z');
    const jobId = await upload(as, 'activity', [
      { data: { type: 'call', title: 'Rappeler', dueAt: due, contactEmail: 'ada@example.com' } },
      { data: { type: 'note', title: 'Visite', companyName: 'ACME', status: 'done' } },
      { data: { type: 'task', title: 'Perdu', contactEmail: 'nobody@example.com' } },
      { data: { type: 'task', title: 'Perdu aussi', companyName: 'Nulle part' } },
    ]);
    expect((await simulate(t, as, jobId)).counts).toEqual({
      created: 2,
      updated: 0,
      duplicates: 0,
      errors: 2,
    });
    expect((await launch(t, as, jobId)).counts).toEqual({
      created: 2,
      updated: 0,
      duplicates: 0,
      errors: 2,
    });
    const activities = await t.run((ctx) => ctx.db.query('activities').collect());
    expect(activities.find((a) => a.title === 'Rappeler')).toMatchObject({
      leadId: ada,
      dueAt: due,
      ownerId: admin.userId,
      status: 'open',
    });
    const visit = activities.find((a) => a.title === 'Visite');
    expect(visit).toMatchObject({ companyId: acme, status: 'done' });
    expect(visit?.completedAt).toBeDefined();

    const again = await upload(as, 'activity', [
      {
        data: {
          type: 'call',
          title: 'Rappeler',
          dueAt: due,
          contactEmail: 'ada@example.com',
          status: 'done',
          description: 'Fait',
        },
      },
    ]);
    await simulate(t, as, again);
    expect((await launch(t, as, again)).counts).toEqual({
      created: 0,
      updated: 1,
      duplicates: 0,
      errors: 0,
    });
    const call = await t.run((ctx) => ctx.db.query('activities').collect());
    expect(call).toHaveLength(2);
    expect(call.find((a) => a.title === 'Rappeler')).toMatchObject({
      status: 'done',
      description: 'Fait',
    });
  });

  test('a role without the module cannot open a job for it', async () => {
    const { t, as } = await setup();
    const support = await seedEmployee(t, { email: 'support@example.com' });
    const role = await as.mutation(api.features.roles.mutations.createRole, {
      label: 'Support',
      access: {
        leads: 'all',
        companies: 'none',
        deals: 'none',
        activities: 'all',
        campaigns: 'none',
        workflows: 'none',
        settings: false,
      },
    });
    await as.mutation(api.features.users.mutations.setEmployeeRole, {
      userId: support.userId,
      role,
    });
    const asSupport = asIdentity(t, support.identity);
    await expect(upload(asSupport, 'company', [{ data: { name: 'X' } }])).rejects.toMatchObject({
      data: { code: 'forbidden', reason: 'companies' },
    });
    await expect(
      upload(asSupport, 'lead', [{ data: { firstName: 'A', lastName: 'B' } }]),
    ).resolves.toBeDefined();
  });

  test('upload: chunks arrive once and in order, the dry run waits for every row', async () => {
    const { t, as } = await setup();
    const row = (index: number) => ({
      index,
      line: index + 2,
      raw: ['x'],
      data: { firstName: 'A', lastName: `B${index}`, email: `a${index}@example.com` },
    });
    const jobId = await as.mutation(api.features.imports.mutations.createJob, {
      entity: 'lead',
      fileName: 'f.csv',
      headers: ['a'],
      targets: [null],
      totalRows: 4,
    });
    const append = (rows: ReturnType<typeof row>[]) =>
      as.mutation(api.features.imports.mutations.appendRows, { jobId, rows });
    await append([row(0), row(1)]);
    // The same chunk again, a gap, a row too many: all refused, nothing doubled.
    await expect(append([row(0), row(1)])).rejects.toThrow(/import_chunk_out_of_order/);
    await expect(append([row(3)])).rejects.toThrow(/import_chunk_out_of_order/);
    await expect(append([row(2), row(3), row(4)])).rejects.toThrow(/import_row_out_of_range/);
    await expect(
      as.mutation(api.features.imports.mutations.simulateJob, { jobId }),
    ).rejects.toThrow(/import_incomplete/);
    expect((await job(t, jobId))?.uploadedRows).toBe(2);
    await append([row(2), row(3)]);
    expect((await simulate(t, as, jobId)).counts.created).toBe(4);
    expect(await rowsOf(t, jobId)).toHaveLength(4);
    await expect(append([row(4)])).rejects.toThrow(/import_not_uploading/);
  });

  test('a job opened with the module is out of reach once the role loses it', async () => {
    const { t, as } = await setup();
    const support = await seedEmployee(t, { email: 'support@example.com' });
    const withLeads = await as.mutation(api.features.roles.mutations.createRole, {
      label: 'Avec leads',
      access: {
        leads: 'all',
        companies: 'none',
        deals: 'none',
        activities: 'none',
        campaigns: 'none',
        workflows: 'none',
        settings: false,
      },
    });
    const withoutLeads = await as.mutation(api.features.roles.mutations.createRole, {
      label: 'Sans leads',
      access: {
        leads: 'none',
        companies: 'all',
        deals: 'none',
        activities: 'none',
        campaigns: 'none',
        workflows: 'none',
        settings: false,
      },
    });
    await as.mutation(api.features.users.mutations.setEmployeeRole, {
      userId: support.userId,
      role: withLeads,
    });
    const asSupport = asIdentity(t, support.identity);
    const jobId = await upload(asSupport, 'lead', [
      { data: { firstName: 'A', lastName: 'B', email: 'ab@example.com' } },
    ]);
    await simulate(t, asSupport, jobId);
    await as.mutation(api.features.users.mutations.setEmployeeRole, {
      userId: support.userId,
      role: withoutLeads,
    });
    await expect(
      asSupport.mutation(api.features.imports.mutations.launchJob, { jobId }),
    ).rejects.toMatchObject({ data: { code: 'forbidden', reason: 'leads' } });
    await expect(
      asSupport.query(api.features.imports.queries.getJob, { jobId }),
    ).rejects.toMatchObject({ data: { code: 'forbidden', reason: 'leads' } });
    await expect(
      asSupport.mutation(api.features.imports.mutations.resumeJob, { jobId }),
    ).rejects.toMatchObject({ data: { code: 'forbidden', reason: 'leads' } });
    expect((await job(t, jobId))?.status).toBe('simulated');
    expect(await t.run((ctx) => ctx.db.query('leads').collect())).toEqual([]);
    // Back with the module, the job goes on.
    await as.mutation(api.features.users.mutations.setEmployeeRole, {
      userId: support.userId,
      role: withLeads,
    });
    expect((await launch(t, asSupport, jobId)).counts.created).toBe(1);
  });

  test('a refusal that interrupts a job is stored as its data, a plain error as its first line', async () => {
    const { t, as } = await setup();
    const rows = [{ data: { firstName: 'A', lastName: 'B', email: 'ab@example.com' } }];
    const refused = await upload(as, 'lead', rows);
    await simulate(t, as, refused);
    setExtensionsForTests({
      beforeLeadCreate: async () => {
        throw new ConvexError({ code: 'quota_exceeded', quota: 'contacts', limit: 8, used: 3 });
      },
    });
    expect(JSON.parse((await launch(t, as, refused)).error ?? '')).toEqual({
      code: 'quota_exceeded',
      quota: 'contacts',
      limit: 8,
      used: 3,
    });
    setExtensionsForTests({
      beforeLeadCreate: async () => {
        throw new Error('Uncaught Error: boom\n    at somewhere (file.ts:1:1)');
      },
    });
    const plain = await upload(as, 'lead', rows);
    await simulate(t, as, plain);
    expect((await launch(t, as, plain)).error).toBe('boom');
  });

  test('a deals job opened before any pipeline exists creates the default one', async () => {
    const t = createTestConvex();
    const admin = await seedEmployee(t, { email: 'admin2@example.com', role: 'admin' });
    const as = asIdentity(t, admin.identity);
    expect(await t.run((ctx) => ctx.db.query('pipelines').collect())).toEqual([]);
    const jobId = await upload(as, 'deal', [{ data: { title: 'Première affaire', amount: 10 } }]);
    expect(await t.run((ctx) => ctx.db.query('pipelines').collect())).toHaveLength(1);
    await simulate(t, as, jobId);
    expect((await launch(t, as, jobId)).counts).toEqual({
      created: 1,
      updated: 0,
      duplicates: 0,
      errors: 0,
    });
    expect((await t.run((ctx) => ctx.db.query('deals').collect()))[0]).toMatchObject({
      stageKey: 'new',
    });
  });
});
