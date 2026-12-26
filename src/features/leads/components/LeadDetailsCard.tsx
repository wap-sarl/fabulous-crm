import { useState } from 'react';
import { useConvex } from 'convex/react';
import { Link } from 'react-router-dom';
import {
  Card,
  InlineEditRow,
  Input,
  KeyValueList,
  KeyValueRow,
  MultiSelect,
  PhoneInput,
  Switch,
} from '@crm/design-system';
import { api } from '@crm/lib/backend';
import type { Doc, Id } from '@crm/lib/backend';
import { dateFormat } from '@crm/lib/format';
import { formatAddress } from '../../../lib/addresses';
import { useEmployees } from '../../../lib/hooks/useEmployees';
import { CompanyPicker } from '../../companies/components/CompanyPicker';
import { EditablePropertyRows } from '../../properties/components/EditablePropertyRows';
import { usePropertyDefinitions } from '../../properties/hooks/usePropertyDefinitions';
import { useSaveLead } from '../hooks/useSaveLead';
import {
  addressError,
  addressPayload,
  addressValue,
  identityError,
  type RequiredField,
} from '../lib/leadForm';
import { DomainMatchDialog, type DomainMatch } from './DomainMatchDialog';
import { LeadAddressEditor } from './LeadAddressEditor';

interface LeadDetailsCardProps {
  lead: Doc<'leads'>;
  ownerNames: string[];
  company: { _id: Id<'companies'>; name: string } | null;
}

/** Mounted while the owners are edited only, so that the page does not load the employees for nothing. */
function OwnersEditor({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { employees, isLoading } = useEmployees();
  return (
    <MultiSelect
      defaultOpen
      items={employees.map((e) => ({ value: e._id, label: `${e.firstName} ${e.lastName}` }))}
      value={value}
      onValueChange={onChange}
      placeholder={isLoading ? 'Chargement…' : 'Non assigné'}
      isLoading={isLoading}
      className="w-full"
    />
  );
}

/** The fields of a lead, each edited and saved on its own. */
export function LeadDetailsCard({ lead, ownerNames, company }: LeadDetailsCardProps) {
  const convex = useConvex();
  const save = useSaveLead(lead._id);
  const propertyDefinitions = usePropertyDefinitions('lead');
  const [flagging, setFlagging] = useState(false);
  const [domainMatch, setDomainMatch] = useState<DomainMatch | null>(null);
  const [attaching, setAttaching] = useState(false);

  const saveEmail = async (email: string) => {
    if (!(await save({ email }))) return false;
    if (!lead.companyId) {
      convex
        .query(api.features.companies.queries.findCompanyByEmailDomain, { email })
        .then(setDomainMatch)
        // Only a suggestion: the e-mail itself is saved.
        .catch(() => undefined);
    }
    return true;
  };

  const answerDomainMatch = async (attach: boolean) => {
    if (attach && domainMatch) {
      setAttaching(true);
      await save({ companyId: domainMatch._id });
      setAttaching(false);
    }
    setDomainMatch(null);
  };

  const setFlag = async (isRedFlagged: boolean) => {
    setFlagging(true);
    await save({ isRedFlagged });
    setFlagging(false);
  };

  const requiredText = (
    field: RequiredField,
    label: string,
    onSave: (value: string) => Promise<boolean>,
  ) => (
    <InlineEditRow
      label={label}
      value={lead[field] ?? ''}
      display={lead[field] || '—'}
      validate={(v) => identityError(field, v)}
      onSave={(v) => onSave(v.trim())}
    >
      {({ id, value, onChange, invalid }) => (
        <Input
          id={id}
          type={field === 'email' ? 'email' : 'text'}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          invalid={invalid}
          aria-invalid={invalid}
        />
      )}
    </InlineEditRow>
  );

  return (
    <Card className="p-5" data-testid="lead-details-card">
      <h2 className="mb-2 text-[15px] font-bold text-ink">Détails</h2>
      <KeyValueList>
        {requiredText('firstName', 'Prénom', (firstName) => save({ firstName }))}
        {requiredText('lastName', 'Nom', (lastName) => save({ lastName }))}
        <InlineEditRow<Id<'companies'> | ''>
          label="Entreprise"
          value={lead.companyId ?? ''}
          display={
            company ? (
              <Link
                to={`/companies/${company._id}`}
                className="text-link"
                data-testid="lead-company-link"
              >
                {company.name}
              </Link>
            ) : (
              '—'
            )
          }
          onSave={(v) => save({ companyId: v || null })}
        >
          {({ value, onChange }) => (
            <CompanyPicker
              defaultOpen
              value={value}
              onChange={onChange}
              selectedName={value === lead.companyId ? company?.name : null}
            />
          )}
        </InlineEditRow>
        <InlineEditRow<string[]>
          label="Propriétaires"
          value={lead.ownerIds}
          display={ownerNames.join(', ') || '—'}
          onSave={(v) => save({ ownerIds: v as Id<'users'>[] })}
        >
          {({ value, onChange }) => <OwnersEditor value={value} onChange={onChange} />}
        </InlineEditRow>
        {requiredText('email', 'E-mail', saveEmail)}
        <InlineEditRow
          label="Téléphone"
          mono
          value={lead.phone ?? ''}
          display={lead.phone ?? '—'}
          onSave={(v) => save({ phone: v || null })}
        >
          {({ id, value, onChange }) => (
            <PhoneInput
              id={id}
              defaultCountry="FR"
              international
              placeholder="+33 6 12 34 56 78"
              value={value}
              onChange={(v) => onChange(v ?? '')}
            />
          )}
        </InlineEditRow>
        <InlineEditRow
          label="Adresse"
          layout="stacked"
          value={addressValue(lead.address)}
          display={lead.address ? formatAddress(lead.address) : '—'}
          validate={addressError}
          onSave={(v) => save({ address: addressPayload(v) ?? null })}
        >
          {({ value, onChange }) => <LeadAddressEditor value={value} onChange={onChange} />}
        </InlineEditRow>
        <KeyValueRow label="Créé le" mono>
          {dateFormat.format(lead._creationTime)}
        </KeyValueRow>
        <KeyValueRow label="Signalé" className="items-center">
          <span className="flex items-center gap-2">
            {lead.isRedFlagged ? 'Oui' : 'Non'}
            <Switch
              size="sm"
              aria-label="Signalé"
              checked={lead.isRedFlagged}
              disabled={flagging}
              onCheckedChange={setFlag}
            />
          </span>
        </KeyValueRow>
        <EditablePropertyRows
          definitions={propertyDefinitions}
          values={lead.customProperties}
          onSave={(definitionId, value) => save({ customPropertyPatch: { [definitionId]: value } })}
          firstName={lead.firstName}
          lastName={lead.lastName}
        />
      </KeyValueList>

      <DomainMatchDialog
        match={domainMatch}
        busy={attaching}
        onAnswer={answerDomainMatch}
        onDismiss={() => setDomainMatch(null)}
      />
    </Card>
  );
}
