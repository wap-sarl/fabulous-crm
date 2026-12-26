import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@crm/lib/backend';
import type { Id } from '@crm/lib/backend';
import { useAuthQuery } from '@crm/widgets';
import { Badge, Button, ConfirmDialog, PageHeader, toast } from '@crm/design-system';
import { Copy, Plus, Trash2, Upload } from 'lucide-react';
import { usePageTitle } from '../../layouts/DashboardShell';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useLeadFilters } from '../../features/leads/hooks/useLeadFilters';
import { toFilterArgs, useLeadsPaginated } from '../../features/leads/hooks/useLeadsPaginated';
import { useLeadCounts } from '../../features/leads/hooks/useLeadCounts';
import { listSummary, searchTotal } from '@crm/lib/listPagination';
import { ListMore } from '@crm/widgets/lists/ListMore';
import { useLeadActions } from '../../features/leads/hooks/useLeadActions';
import { usePropertyDefinitions } from '../../features/properties/hooks/usePropertyDefinitions';
import { useLifecycleConfig } from '../../features/leads/hooks/useLifecycleConfig';
import { LeadsToolbar } from '../../features/leads/components/LeadsToolbar';
import { AdvancedFilterBuilder } from '../../features/filters/components/AdvancedFilterBuilder';
import { LeadsTable } from '../../features/leads/components/LeadsTable';
import { LeadFormDialog } from '../../features/leads/components/LeadFormDialog';
import type { LeadRow } from '../../features/leads/types';
import { useLeadFieldCatalog } from '../../features/leads/hooks/useLeadFieldCatalog';

export function LeadsPage() {
  usePageTitle('Leads');
  const navigate = useNavigate();

  const { filters, searchField, setParam, setAdvancedFilter, toggleSort } = useLeadFilters();
  const { results: leads, isLoading, pagination, total: listTotal } = useLeadsPaginated(filters);
  // The stages are left out of the filter: each one then says what choosing it would show.
  const counts = useLeadCounts({ ...toFilterArgs(filters), lifecycleStages: undefined });
  const exactTotal = searchTotal(listTotal, filters.search, counts);
  const duplicates = useAuthQuery(api.features.duplicates.queries.countOpenDuplicates, {});
  const lifecycle = useLifecycleConfig();
  const { employees } = useEmployees();
  const { deleteLead, deleteLeads } = useLeadActions();
  const propertyDefinitions = usePropertyDefinitions('lead');
  const leadCatalog = useLeadFieldCatalog(propertyDefinitions);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [formOpen, setFormOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<LeadRow | undefined>(undefined);

  const employeeName = useMemo(
    () => new Map(employees.map((e) => [e._id, `${e.firstName} ${e.lastName}`])),
    [employees],
  );

  const stages = filters.lifecycleStages;
  // Once every match is visible, their stages are exact even if the separate
  // count stopped at its read budget. Stage-filtered results omit other stages.
  const statusCounts = useMemo(() => {
    if (stages.length === 0 && exactTotal === leads.length) {
      const byStage: Record<string, number> = {};
      for (const { lifecycleStage } of leads) {
        if (lifecycleStage) byStage[lifecycleStage] = (byStage[lifecycleStage] ?? 0) + 1;
      }
      return { all: exactTotal, byStage };
    }
    // Still counted: the buttons keep the room of their counts. A capped count is not shown at all.
    if (!counts) return null;
    return counts.capped ? undefined : { all: counts.total, byStage: counts.byStage };
  }, [stages.length, exactTotal, leads, counts]);
  const total =
    counts && stages.length > 0
      ? [...new Set(stages)].reduce((sum, stage) => sum + (counts.byStage[stage] ?? 0), 0)
      : counts?.total;
  const summary = listSummary(
    'lead(s)',
    leads.length,
    exactTotal,
    counts && total !== undefined ? { total, capped: counts.capped } : undefined,
  );

  // The handlers the rows receive keep their identity: a memoised row re-renders only when its own lead or tick changes.
  const toggleSelect = useCallback(
    (id: Id<'leads'>) =>
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  const toggleSelectAll = () =>
    setSelectedIds((prev) => {
      const allSelected = leads.length > 0 && leads.every((l) => prev.has(l._id));
      if (allSelected) return new Set();
      return new Set(leads.map((l) => l._id));
    });

  const openCreate = () => {
    setEditingLead(undefined);
    setFormOpen(true);
  };

  const openEdit = useCallback((lead: LeadRow) => {
    setEditingLead(lead);
    setFormOpen(true);
  }, []);
  const openLead = useCallback((lead: LeadRow) => navigate(`/leads/${lead._id}`), [navigate]);

  // What the confirmation dialog is about: one lead, or the whole selection.
  const [pendingDelete, setPendingDelete] = useState<LeadRow | 'selection' | null>(null);

  // A bulk action belongs to the currently displayed search and order.
  const selectionKey = JSON.stringify(filters);
  const [previousKey, setPreviousKey] = useState(selectionKey);
  if (previousKey !== selectionKey) {
    setPreviousKey(selectionKey);
    setSelectedIds(new Set());
    setPendingDelete(null);
  }

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      if (pendingDelete === 'selection') {
        const count = selectedIds.size;
        await deleteLeads({ leadIds: [...selectedIds] as Id<'leads'>[] });
        setSelectedIds(new Set());
        toast.success(`${count} lead(s) supprimé(s).`);
      } else {
        await deleteLead({ leadId: pendingDelete._id });
        toast.success('Lead supprimé.');
      }
    } catch {
      toast.error('Échec de la suppression.');
    } finally {
      setPendingDelete(null);
    }
  };
  const handleDelete = useCallback((lead: LeadRow) => setPendingDelete(lead), []);
  const handleBulkDelete = () => {
    if (selectedIds.size > 0) setPendingDelete('selection');
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        className="px-5 sm:px-7"
        title="Leads"
        loading={isLoading}
        subtitle={selectedIds.size > 0 ? `${selectedIds.size} sélectionné(s)` : summary}
        actions={
          <>
            {selectedIds.size > 0 && (
              <Button
                variant="fill"
                color="destructive"
                onClick={handleBulkDelete}
                data-testid="delete-selection"
              >
                <Trash2 className="h-4 w-4" />
                Supprimer ({selectedIds.size})
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => navigate('/leads/duplicates')}
              data-testid="duplicates"
            >
              <Copy className="h-4 w-4" />
              Doublons
              {duplicates && duplicates.count > 0 ? (
                <Badge className="ml-1" variant="secondary">
                  {duplicates.capped ? '100+' : duplicates.count}
                </Badge>
              ) : null}
            </Button>
            <Button variant="outline" onClick={() => navigate('/import?entity=lead')}>
              <Upload className="h-4 w-4" />
              Importer
            </Button>
            <Button onClick={openCreate} data-testid="new-lead">
              <Plus className="h-4 w-4" />
              Nouveau lead
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4 px-5 pb-6 sm:px-7">
        <div className="flex flex-wrap items-start gap-3">
          <LeadsToolbar
            searchField={searchField}
            filters={filters}
            setParam={setParam}
            statusCounts={statusCounts}
          />
          <AdvancedFilterBuilder
            filter={filters.advancedFilter}
            onChange={setAdvancedFilter}
            catalog={leadCatalog}
          />
        </div>

        <LeadsTable
          leads={leads}
          isLoading={isLoading}
          definitions={propertyDefinitions}
          employeeName={employeeName}
          lifecycleLabel={lifecycle.labelOf}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onToggleSelectAll={toggleSelectAll}
          sortField={filters.sortField}
          sortDirection={filters.sortDirection}
          onSort={toggleSort}
          onEdit={openEdit}
          onDelete={handleDelete}
          onOpen={openLead}
        />

        <ListMore {...pagination} />
      </div>

      <LeadFormDialog open={formOpen} onOpenChange={setFormOpen} lead={editingLead} />
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={
          pendingDelete === 'selection'
            ? `Supprimer ${selectedIds.size} lead(s) ?`
            : pendingDelete
              ? `Supprimer ${pendingDelete.firstName} ${pendingDelete.lastName} ?`
              : ''
        }
        description={
          pendingDelete === 'selection'
            ? 'Les leads sélectionnés seront retirés du CRM avec leurs notes, activités et historiques.'
            : 'Le lead sera retiré du CRM avec ses notes, activités et historiques.'
        }
        confirmLabel={
          pendingDelete === 'selection' ? 'Supprimer la sélection' : 'Supprimer le lead'
        }
        destructive
        onConfirm={confirmDelete}
      />
    </div>
  );
}
