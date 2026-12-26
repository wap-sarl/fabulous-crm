import { useListSearch } from '@crm/lib/hooks/useListSearch';
import { ListSearch } from '@crm/widgets/lists/ListSearch';
import { useListQuery } from '@crm/lib/hooks/useListQuery';
import { ListMore } from '@crm/widgets/lists/ListMore';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '@crm/lib/backend';
import type { CompanyAdvancedFilter, CompanyStandardField } from '@crm/lib/backend';
import {
  Button,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@crm/design-system';
import { Building2, ChevronRight, Plus, Upload } from 'lucide-react';
import { useCompanyCount } from '../../features/companies/hooks/useCompanyCount';
import { listSummary, searchTotal } from '@crm/lib/listPagination';
import { usePageTitle } from '../../layouts/DashboardShell';
import { countryName } from '../../lib/countries';
import { CompanyFormDialog } from '../../features/companies/components/CompanyFormDialog';
import { companyFieldCatalog } from '../../features/companies/lib/companyFilters';
import { AdvancedFilterBuilder } from '../../features/filters/components/AdvancedFilterBuilder';
import {
  parseAdvancedFilter,
  serializeAdvancedFilter,
} from '../../features/filters/lib/advancedFilter';
import { usePropertyDefinitions } from '../../features/properties/hooks/usePropertyDefinitions';
import { formatPropertyValue } from '../../features/properties/lib/customProperties';
import { dateFormat } from '@crm/lib/format';

const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6'];

export function CompaniesPage() {
  usePageTitle('Entreprises');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { search, searchField } = useListSearch();
  const [formOpen, setFormOpen] = useState(false);
  const definitions = usePropertyDefinitions('company');
  const visibleCols = definitions.filter((d) => d.showInTable);

  const advancedFilter = useMemo(
    () => parseAdvancedFilter<CompanyStandardField>(searchParams.get('af')),
    [searchParams],
  );
  const setAdvancedFilter = (next: CompanyAdvancedFilter | undefined) =>
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        const serialized = serializeAdvancedFilter(next);
        if (serialized) params.set('af', serialized);
        else params.delete('af');
        return params;
      },
      { replace: true },
    );

  const { results, isLoading, pagination, total } = useListQuery(
    api.features.companies.queries.listCompaniesPaginated,
    { search: search || undefined, advancedFilter },
  );
  const counts = useCompanyCount({ search: search || undefined, advancedFilter });
  const colSpan = 6 + visibleCols.length;

  return (
    <div className="flex flex-col">
      <PageHeader
        className="px-5 sm:px-7"
        title="Entreprises"
        subtitle={listSummary(
          'entreprise(s)',
          results.length,
          searchTotal(total, search, counts),
          counts,
        )}
        loading={isLoading}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/import?entity=company')}>
              <Upload className="h-4 w-4" />
              Importer
            </Button>
            <Button onClick={() => setFormOpen(true)} data-testid="new-company">
              <Plus className="h-4 w-4" />
              Nouvelle entreprise
            </Button>
          </div>
        }
      />

      <div className="flex flex-col gap-4 px-5 pb-6 sm:px-7">
        <div className="flex flex-wrap items-center gap-3">
          <ListSearch
            {...searchField}
            placeholder="Rechercher (nom, domaine, SIRET…)"
            testId="companies-search"
          />
          <AdvancedFilterBuilder
            filter={advancedFilter}
            onChange={setAdvancedFilter}
            catalog={companyFieldCatalog(definitions)}
          />
        </div>

        <div className="rounded-xl border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Nom</TableHead>
                <TableHead>Domaine</TableHead>
                <TableHead>Pays</TableHead>
                <TableHead>Contacts</TableHead>
                {visibleCols.map((def) => (
                  <TableHead key={def._id}>{def.label}</TableHead>
                ))}
                <TableHead>Créée le</TableHead>
                <TableHead className="w-10" aria-label="Ouvrir" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                SKELETON_ROWS.map((row) => (
                  <TableRow key={row} className="hover:bg-transparent">
                    <TableCell colSpan={colSpan} className="py-3">
                      <Skeleton className="h-9 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : results.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={colSpan} className="py-10 text-center text-faint">
                    Aucune entreprise.
                  </TableCell>
                </TableRow>
              ) : (
                results.map((company) => (
                  <TableRow
                    key={company._id}
                    data-testid="company-row"
                    className="cursor-pointer"
                    onClick={() => navigate(`/companies/${company._id}`)}
                  >
                    <TableCell>
                      <span className="flex items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-violet-soft text-violet">
                          <Building2 className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">
                            {company.name}
                          </span>
                          <span className="block truncate text-[12.5px] text-faint">
                            {company.registrationNumber ?? company.sector ?? '—'}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-[13px] text-soft">{company.domain ?? '—'}</TableCell>
                    <TableCell className="text-[13px] text-soft">
                      {countryName(company.country)}
                    </TableCell>
                    <TableCell className="font-mono text-[12.5px] text-soft">
                      {company.contactCount}
                    </TableCell>
                    {visibleCols.map((def) => (
                      <TableCell key={def._id} className="text-[13px] text-soft">
                        {formatPropertyValue(def, company.customProperties?.[def._id])}
                      </TableCell>
                    ))}
                    <TableCell className="whitespace-nowrap font-mono text-[12.5px] text-soft">
                      {dateFormat.format(company._creationTime)}
                    </TableCell>
                    <TableCell>
                      <ChevronRight className="h-4 w-4 text-ghost" aria-hidden />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <ListMore {...pagination} />
      </div>

      <CompanyFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onCreated={(id) => navigate(`/companies/${id}`)}
      />
    </div>
  );
}
