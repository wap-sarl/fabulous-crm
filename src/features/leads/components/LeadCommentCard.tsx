import { Card, InlineEditRow, Textarea } from '@crm/design-system';
import type { Id } from '@crm/lib/backend';
import { useSaveLead } from '../hooks/useSaveLead';

export function LeadCommentCard({
  leadId,
  comment,
}: {
  leadId: Id<'leads'>;
  comment: string | undefined;
}) {
  const save = useSaveLead(leadId);
  return (
    <Card className="p-5" data-testid="lead-comment-card">
      <h2 className="mb-2 text-[15px] font-bold text-ink">Commentaire</h2>
      <InlineEditRow
        label="Commentaire"
        layout="block"
        value={comment ?? ''}
        display={comment || <span className="text-faint">Ajouter un commentaire…</span>}
        onSave={(v) => save({ comment: v.trim() || null })}
      >
        {({ id, value, onChange }) => (
          <Textarea
            id={id}
            aria-label="Commentaire"
            rows={4}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </InlineEditRow>
    </Card>
  );
}
