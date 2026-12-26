import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@crm/design-system';
import type { Id } from '@crm/lib/backend';

export type DomainMatch = { _id: Id<'companies'>; name: string };

interface DomainMatchDialogProps {
  /** The company known by the e-mail's domain; null closes the dialog. */
  match: DomainMatch | null;
  busy: boolean;
  onAnswer: (attach: boolean) => void;
  onDismiss: () => void;
}

/** A company matched by the e-mail's domain is proposed, never attached on its own. */
export function DomainMatchDialog({ match, busy, onAnswer, onDismiss }: DomainMatchDialogProps) {
  return (
    <Dialog open={match !== null} onOpenChange={(next) => !next && onDismiss()}>
      <DialogContent className="sm:max-w-md" data-testid="domain-match-dialog">
        <DialogHeader>
          <DialogTitle>Rattacher à une entreprise ?</DialogTitle>
          <DialogDescription>
            Une entreprise avec le même domaine existe :{' '}
            <span className="font-medium text-ink">{match?.name}</span>. Rattacher ce lead à cette
            entreprise ?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onAnswer(false)}
            disabled={busy}
            data-testid="domain-match-no"
          >
            Non
          </Button>
          <Button onClick={() => onAnswer(true)} loading={busy} data-testid="domain-match-yes">
            Oui
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
