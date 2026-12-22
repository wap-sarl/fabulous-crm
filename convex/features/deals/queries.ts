import { paginationResultValidator } from 'convex/server';
import { docOf } from '../../lib/shared/docs';
import { type Infer, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { lifecycleStageValidator } from '../../_lib/validators/lifecycle';
import {
  scopedStageTotals,
  scopedStatusTotals,
  stageTotals,
  statusTotals,
} from '../../lib/deals/aggregates';
import { ownerNamespaces } from '../../lib/roles/visibility';
import { dealFilterArgs, filteredDealsPage } from '../../lib/deals/listPage';
import { employeeQuery } from '../../_lib/auth';
import { dealStatusValidator, pipelineStage, stageTagLabels } from '../../_lib/validators/deals';
import { isNotDeleted } from '../../lib/shared/db';
import { listLivePipelines } from '../../lib/deals/records';

/** Pipelines in display order (default first). */
export const listPipelines = employeeQuery({
  args: {},
  returns: v.array(docOf('pipelines')),
  handler: async (ctx) => await listLivePipelines(ctx),
});

export const getPipelineStats = employeeQuery({
  args: { pipelineId: v.id('pipelines') },
  returns: v.union(
    v.object({
      _id: v.id('pipelines'),
      name: v.string(),
      isDefault: v.boolean(),
      stages: v.array(
        v.object({
          count: v.number(),
          amount: v.number(),
          tags: v.optional(v.array(lifecycleStageValidator)),
          tagsRequired: v.optional(v.boolean()),
          key: v.string(),
          label: v.string(),
          kind: dealStatusValidator,
        }),
      ),
      open: v.object({ count: v.number(), amount: v.number() }),
      won: v.object({ count: v.number(), amount: v.number() }),
      lost: v.object({ count: v.number(), amount: v.number() }),
      // False for a role that does not see every deal: a co-owned one is counted under its primary owner only.
      exact: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const pipeline = await ctx.db.get(args.pipelineId);
    if (!pipeline || !isNotDeleted(pipeline)) return null;
    // Global aggregates for a full scope; per-primary-owner sums otherwise.
    const owners = ownerNamespaces(ctx.visibility, 'deals');
    if (owners === 'none') return null;
    const byStage = (stageKey: string) =>
      owners === 'all'
        ? stageTotals(ctx, pipeline._id, stageKey)
        : scopedStageTotals(ctx, owners, pipeline._id, stageKey);
    const byStatus = (status: 'open' | 'won' | 'lost') =>
      owners === 'all'
        ? statusTotals(ctx, pipeline._id, status)
        : scopedStatusTotals(ctx, owners, pipeline._id, status);
    const stages = [];
    for (const stage of pipeline.stages) {
      stages.push({ ...stage, ...(await byStage(stage.key)) });
    }
    return {
      _id: pipeline._id,
      name: pipeline.name,
      isDefault: !!pipeline.isDefault,
      stages,
      open: await byStatus('open'),
      won: await byStatus('won'),
      lost: await byStatus('lost'),
      exact: owners === 'all',
    };
  },
});

export type DealRow = Doc<'deals'> & {
  leadName: string | null;
  ownerNames: string[];
  stageLabel: string;
  stageTagLabels: string[];
};

/** Attach the names a card/row displays (memoized point reads per page). */
async function withRelations(ctx: QueryCtx, deals: Doc<'deals'>[]): Promise<DealRow[]> {
  const leads = new Map<string, string | null>();
  const users = new Map<string, string | null>();
  const pipelines = new Map<string, Doc<'pipelines'> | null>();
  const nameOf = async <T extends 'leads' | 'companies' | 'users'>(
    cache: Map<string, string | null>,
    id: Id<T>,
    render: (doc: Doc<T>) => string,
  ) => {
    if (!cache.has(id)) {
      const doc = (await ctx.db.get(id)) as Doc<T> | null;
      cache.set(id, doc && isNotDeleted(doc as { deletedAt?: number }) ? render(doc) : null);
    }
    return cache.get(id) ?? null;
  };
  const out: DealRow[] = [];
  for (const deal of deals) {
    if (!pipelines.has(deal.pipelineId))
      pipelines.set(deal.pipelineId, await ctx.db.get(deal.pipelineId));
    const pipeline = pipelines.get(deal.pipelineId);
    const stage = pipeline ? pipelineStage(pipeline, deal.stageKey) : undefined;
    out.push({
      ...deal,
      leadName: deal.leadId
        ? await nameOf(leads, deal.leadId, (l) => `${l.firstName} ${l.lastName}`)
        : null,
      ownerNames: (
        await Promise.all(
          deal.ownerIds.map((id) => nameOf(users, id, (u) => `${u.firstName} ${u.lastName}`)),
        )
      ).filter((n): n is string => n !== null),
      stageLabel: stage?.label ?? deal.stageKey,
      stageTagLabels: stageTagLabels(stage, deal.stageTags),
    });
  }
  return out;
}

/** One Kanban column: the live deals of a stage, newest first, cursor-paginated. */
export const listStageDeals = employeeQuery({
  args: {
    pipelineId: v.id('pipelines'),
    stageKey: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      ...docOf('deals').fields,
      leadName: v.union(v.string(), v.null()),
      ownerNames: v.array(v.string()),
      stageLabel: v.string(),
      stageTagLabels: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query('deals')
      .withIndex('by_pipeline_stage', (q) =>
        q.eq('pipelineId', args.pipelineId).eq('stageKey', args.stageKey),
      )
      .order('desc')
      .paginate(args.paginationOpts);
    return { ...result, page: await withRelations(ctx, result.page.filter(isNotDeleted)) };
  },
});

export const listDealsPaginated = employeeQuery({
  args: { paginationOpts: paginationOptsValidator, ...dealFilterArgs },
  returns: paginationResultValidator(
    v.object({
      ...docOf('deals').fields,
      leadName: v.union(v.string(), v.null()),
      ownerNames: v.array(v.string()),
      stageLabel: v.string(),
      stageTagLabels: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const result = await filteredDealsPage(ctx, args);
    return { ...result, page: await withRelations(ctx, result.page) };
  },
});

const COUNT_PAGE = 2000;
const dealTotals = v.object({ count: v.number(), amount: v.number() });

/** The deals a filter matches, counted and summed by stage and by status: one tally per page. For a whole pipeline, `getPipelineStats` knows without reading them. */
export const countDealsPaginated = employeeQuery({
  args: { paginationOpts: paginationOptsValidator, ...dealFilterArgs },
  returns: paginationResultValidator(
    v.object({
      total: v.number(),
      byStage: v.record(v.string(), dealTotals),
      byStatus: v.record(v.string(), dealTotals),
      // What the page cost, for the caller to stop at its limit.
      scanned: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const numItems = Math.min(args.paginationOpts.numItems, COUNT_PAGE);
    const result = await filteredDealsPage(ctx, {
      ...args,
      paginationOpts: { ...args.paginationOpts, numItems },
    });
    const byStage: Record<string, Infer<typeof dealTotals>> = {};
    const byStatus: Record<string, Infer<typeof dealTotals>> = {};
    const add = (totals: typeof byStage, key: string, amount: number) => {
      const { count, amount: sum } = totals[key] ?? { count: 0, amount: 0 };
      totals[key] = { count: count + 1, amount: sum + amount };
    };
    for (const deal of result.page) {
      add(byStage, deal.stageKey, deal.amount ?? 0);
      add(byStatus, deal.status, deal.amount ?? 0);
    }
    return {
      ...result,
      page: [{ total: result.page.length, byStage, byStatus, scanned: numItems }],
    };
  },
});

/** Deal page payload: the deal with names, its pipeline, and the stage history. */
export const getDeal = employeeQuery({
  args: { dealId: v.id('deals') },
  returns: v.union(
    v.object({
      deal: v.object({
        ...docOf('deals').fields,
        leadName: v.union(v.string(), v.null()),
        ownerNames: v.array(v.string()),
        stageLabel: v.string(),
        stageTagLabels: v.array(v.string()),
      }),
      pipeline: v.union(docOf('pipelines'), v.null()),
      sourceCampaignName: v.union(v.string(), v.null()),
      history: v.array(
        v.object({
          _id: v.id('dealStageHistory'),
          from: v.union(v.string(), v.null()),
          fromLabel: v.union(v.string(), v.null()),
          to: v.string(),
          toLabel: v.string(),
          tags: v.array(v.string()),
          comment: v.union(v.string(), v.null()),
          source: v.union(
            v.literal('workflow'),
            v.literal('create'),
            v.literal('manual'),
            v.literal('api'),
          ),
          changedAt: v.number(),
          changedByName: v.union(v.string(), v.null()),
          workflowName: v.union(v.string(), v.null()),
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const deal = await ctx.db.get(args.dealId);
    if (!deal || !isNotDeleted(deal)) return null;
    const [row] = await withRelations(ctx, [deal]);
    const pipeline = await ctx.db.get(deal.pipelineId);
    const campaign = deal.sourceCampaignId ? await ctx.db.get(deal.sourceCampaignId) : null;
    const history = await ctx.db
      .query('dealStageHistory')
      .withIndex('by_deal', (q) => q.eq('dealId', deal._id))
      .collect();
    const users = new Map<string, string | null>();
    const workflows = new Map<string, string | null>();
    const rows = [];
    for (const h of history) {
      if (h.changedBy && !users.has(h.changedBy)) {
        const u = await ctx.db.get(h.changedBy);
        users.set(h.changedBy, u ? `${u.firstName} ${u.lastName}` : null);
      }
      if (h.workflowId && !workflows.has(h.workflowId)) {
        workflows.set(h.workflowId, (await ctx.db.get(h.workflowId))?.name ?? null);
      }
      rows.push({
        _id: h._id,
        from: h.from ?? null,
        fromLabel: pipeline
          ? (pipelineStage(pipeline, h.from)?.label ?? h.from ?? null)
          : (h.from ?? null),
        to: h.to,
        toLabel: pipeline ? (pipelineStage(pipeline, h.to)?.label ?? h.to) : h.to,
        tags: stageTagLabels(pipeline ? pipelineStage(pipeline, h.to) : undefined, h.tags),
        comment: h.comment ?? null,
        source: h.source,
        changedAt: h._creationTime,
        changedByName: h.changedBy ? (users.get(h.changedBy) ?? null) : null,
        workflowName: h.workflowId ? (workflows.get(h.workflowId) ?? null) : null,
      });
    }
    return {
      deal: row,
      pipeline: pipeline && isNotDeleted(pipeline) ? pipeline : null,
      sourceCampaignName: campaign?.name ?? null,
      history: rows,
    };
  },
});

/** A lead's transactions (newest first, bounded) for the lead page. */
export const listDealsForEntity = employeeQuery({
  args: { leadId: v.id('leads') },
  returns: v.array(
    v.object({
      ...docOf('deals').fields,
      leadName: v.union(v.string(), v.null()),
      ownerNames: v.array(v.string()),
      stageLabel: v.string(),
      stageTagLabels: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query('deals')
      .withIndex('by_lead', (q) => q.eq('leadId', args.leadId))
      .order('desc')
      .take(50);
    return await withRelations(ctx, rows.filter(isNotDeleted));
  },
});
