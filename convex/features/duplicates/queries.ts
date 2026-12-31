import { paginationResultValidator } from 'convex/server';
import { docOf } from '../../lib/shared/docs';
import { v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { employeeQuery } from '../../_lib/auth';
import { isNotDeleted } from '../../lib/shared/db';

/** What the pairs list shows of each side. */
export type DuplicateLeadSummary = {
  _id: Id<'leads'>;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  createdAt: number;
};

const summarize = (lead: Doc<'leads'>): DuplicateLeadSummary => ({
  _id: lead._id,
  name: `${lead.firstName} ${lead.lastName}`,
  email: lead.email ?? null,
  phone: lead.phone ?? null,
  city: lead.address?.city ?? null,
  createdAt: lead._creationTime,
});

async function liveLead(ctx: QueryCtx, id: Id<'leads'>): Promise<Doc<'leads'> | null> {
  const lead = await ctx.db.get(id);
  return lead && isNotDeleted(lead) ? lead : null;
}

/** The latest scan (running or finished), for the page header. */
export const getLatestDuplicateScan = employeeQuery({
  args: {},
  returns: v.union(
    v.object({ ...docOf('duplicateScans').fields, startedByName: v.union(v.string(), v.null()) }),
    v.null(),
  ),
  handler: async (ctx) => {
    const scan = await ctx.db.query('duplicateScans').order('desc').first();
    if (!scan) return null;
    const user = await ctx.db.get(scan.startedBy);
    return { ...scan, startedByName: user ? `${user.firstName} ${user.lastName}` : null };
  },
});

/** Open pairs, strongest first within the scan order; pairs of a deleted lead are hidden. */
export const listDuplicatePairs = employeeQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.union(v.literal('open'), v.literal('ignored'))),
  },
  returns: paginationResultValidator(
    v.object({
      ...docOf('leadDuplicates').fields,
      leadA: v.object({
        _id: v.id('leads'),
        name: v.string(),
        email: v.union(v.string(), v.null()),
        phone: v.union(v.string(), v.null()),
        city: v.union(v.string(), v.null()),
        createdAt: v.number(),
      }),
      leadB: v.object({
        _id: v.id('leads'),
        name: v.string(),
        email: v.union(v.string(), v.null()),
        phone: v.union(v.string(), v.null()),
        city: v.union(v.string(), v.null()),
        createdAt: v.number(),
      }),
    }),
  ),
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query('leadDuplicates')
      .withIndex('by_status_score', (q) => q.eq('status', args.status ?? 'open'))
      .order('desc')
      .paginate(args.paginationOpts);
    const page = [];
    for (const pair of result.page) {
      const a = await liveLead(ctx, pair.leadAId);
      const b = await liveLead(ctx, pair.leadBId);
      if (!a || !b) continue;
      page.push({ ...pair, leadA: summarize(a), leadB: summarize(b) });
    }
    return { ...result, page };
  },
});

/** Open pairs count for the badge (capped: the page reads at most 101 rows). */
export const countOpenDuplicates = employeeQuery({
  args: {},
  returns: v.object({ count: v.number(), capped: v.boolean() }),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query('leadDuplicates')
      .withIndex('by_status_score', (q) => q.eq('status', 'open'))
      .take(101);
    return { count: Math.min(rows.length, 100), capped: rows.length > 100 };
  },
});

const comparedLeadValidator = v.object({
  lead: docOf('leads'),
  ownerNames: v.array(v.string()),
  companyName: v.union(v.string(), v.null()),
});

/** Two full leads, with the names the comparison table displays; null when one is gone. */
async function compareLeads(ctx: QueryCtx, leadAId: Id<'leads'>, leadBId: Id<'leads'>) {
  const a = await liveLead(ctx, leadAId);
  const b = await liveLead(ctx, leadBId);
  if (!a || !b) return null;
  const enrich = async (lead: Doc<'leads'>) => {
    const ownerNames: string[] = [];
    for (const id of lead.ownerIds) {
      const owner = await ctx.db.get(id);
      if (owner) ownerNames.push(`${owner.firstName} ${owner.lastName}`);
    }
    const company = lead.companyId ? await ctx.db.get(lead.companyId) : null;
    return {
      lead,
      ownerNames,
      companyName: company && isNotDeleted(company) ? company.name : null,
    };
  };
  return { a: await enrich(a), b: await enrich(b) };
}

/** Both full leads of a pair. */
export const getDuplicatePair = employeeQuery({
  args: { pairId: v.id('leadDuplicates') },
  returns: v.union(
    v.object({
      pair: docOf('leadDuplicates'),
      a: comparedLeadValidator,
      b: comparedLeadValidator,
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const pair = await ctx.db.get(args.pairId);
    const sides = pair && (await compareLeads(ctx, pair.leadAId, pair.leadBId));
    return sides && { pair, ...sides };
  },
});

/** Any two leads to merge, without a pair found by a scan. */
export const getLeadsToMerge = employeeQuery({
  args: { leadAId: v.id('leads'), leadBId: v.id('leads') },
  returns: v.union(v.object({ a: comparedLeadValidator, b: comparedLeadValidator }), v.null()),
  handler: async (ctx, args) => await compareLeads(ctx, args.leadAId, args.leadBId),
});
