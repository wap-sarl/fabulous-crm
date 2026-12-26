import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { DatePicker } from '../inputs/date-picker';
import { Input } from '../inputs/input';
import { MultiSelect } from '../inputs/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../inputs/select';
import { Textarea } from '../inputs/textarea';
import { Card } from '../surfaces/card';
import { InlineEditRow } from './inline-edit-row';
import { KeyValueList, KeyValueRow } from './key-value-list';

const OWNERS = [
  { value: 'camille', label: 'Camille Roux' },
  { value: 'sacha', label: 'Sacha Morel' },
];

/** A record kept by the story; `onSave` hears each save and can refuse it. */
function Record({ onSave }: { onSave: (field: string, value: unknown) => boolean | undefined }) {
  const [record, setRecord] = useState({
    name: 'Dupont',
    job: 'nurse',
    birth: '2026-01-31',
    owners: ['camille'],
    comment: '',
  });
  const save =
    <K extends keyof typeof record>(field: K) =>
    async (value: (typeof record)[K]) => {
      if (onSave(field, value) === false) return false;
      setRecord((r) => ({ ...r, [field]: value }));
      return true;
    };
  const jobs = { nurse: 'Infirmier', doctor: 'Médecin' } as { [key: string]: string };

  return (
    <Card className="max-w-2xl p-5">
      <KeyValueList>
        <InlineEditRow
          label="Nom"
          value={record.name}
          display={record.name}
          validate={(v) => (v.trim() ? null : 'Le nom est requis.')}
          onSave={save('name')}
        >
          {({ id, value, onChange, invalid }) => (
            <Input
              id={id}
              value={value}
              invalid={invalid}
              onChange={(e) => onChange(e.target.value)}
            />
          )}
        </InlineEditRow>
        <InlineEditRow
          label="Profession"
          value={record.job}
          display={jobs[record.job]}
          saveOnChange
          onSave={save('job')}
        >
          {({ id, value, onChange, onClose }) => (
            <Select
              defaultOpen
              value={value}
              onValueChange={onChange}
              onOpenChange={(open) => !open && onClose()}
            >
              <SelectTrigger id={id}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(jobs).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </InlineEditRow>
        <InlineEditRow
          label="Date"
          mono
          value={record.birth}
          display={record.birth}
          onSave={save('birth')}
        >
          {({ id, value, onChange }) => (
            <DatePicker id={id} value={value} onValueChange={onChange} />
          )}
        </InlineEditRow>
        <InlineEditRow
          label="Propriétaires"
          value={record.owners}
          display={OWNERS.filter((o) => record.owners.includes(o.value))
            .map((o) => o.label)
            .join(', ')}
          onSave={save('owners')}
        >
          {({ value, onChange }) => (
            <MultiSelect
              defaultOpen
              items={OWNERS}
              value={value}
              onValueChange={onChange}
              className="w-full"
            />
          )}
        </InlineEditRow>
        <KeyValueRow label="Créé le" mono>
          26 déc. 2026
        </KeyValueRow>
        <InlineEditRow
          label="Commentaire"
          layout="stacked"
          value={record.comment}
          display={record.comment || '—'}
          onSave={save('comment')}
        >
          {({ id, value, onChange }) => (
            <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} />
          )}
        </InlineEditRow>
      </KeyValueList>
    </Card>
  );
}

const meta = {
  title: 'Data display/InlineEditRow',
  component: Record,
  args: { onSave: fn() },
} satisfies Meta<typeof Record>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At rest the rows line up with the read-only ones; the pencil shows on hover and focus. */
export const AtRest: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const right = (text: string) => canvas.getByText(text).getBoundingClientRect().right;
    // The value's hover background overflows the text by its 6px of padding.
    await expect(Math.abs(right('Dupont') - 6 - right('26 déc. 2026'))).toBeLessThan(1);
  },
};

/** Enter saves, Escape gives up, and the keyboard returns to the row it left. */
export const Keyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    canvas.getByRole('button', { name: 'Modifier : Nom' }).focus();
    await userEvent.keyboard('{Enter}');
    const field = await canvas.findByRole('textbox', { name: 'Nom' });
    await expect(field).toHaveFocus();
    await userEvent.clear(field);
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText('Le nom est requis.')).toBeVisible();
    await expect(field).toHaveFocus();
    await expect(args.onSave).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    await expect(canvas.getByText('Dupont')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Modifier : Nom' })).toHaveFocus();

    await userEvent.click(canvas.getByText('Dupont'));
    await userEvent.type(await canvas.findByRole('textbox', { name: 'Nom' }), ' Roux{Enter}');
    await expect(await canvas.findByText('Dupont Roux')).toBeVisible();
    await expect(args.onSave).toHaveBeenCalledTimes(1);
    await expect(args.onSave).toHaveBeenCalledWith('name', 'Dupont Roux');
  },
};

/** An edit left as it was saves nothing. */
export const Unchanged: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Dupont'));
    await userEvent.click(await canvas.findByRole('button', { name: 'Enregistrer' }));
    await expect(await canvas.findByText('Dupont')).toBeVisible();
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

/** A refused save keeps the edit open, with what was typed. */
export const Refused: Story = {
  args: { onSave: fn(() => false) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Dupont'));
    await userEvent.type(await canvas.findByRole('textbox', { name: 'Nom' }), '!{Enter}');
    await waitFor(() => expect(args.onSave).toHaveBeenCalled());
    await expect(canvas.getByRole('textbox', { name: 'Nom' })).toHaveValue('Dupont!');
  },
};

/** One name whose stored value can change under the edit, and whose save the story answers when it wants. */
function SharedName({ onSave }: { onSave: (value: string) => Promise<boolean> }) {
  const [name, setName] = useState('Dupont');
  return (
    <Card className="max-w-2xl p-5">
      <InlineEditRow label="Nom" value={name} display={name} onSave={onSave}>
        {({ id, value, onChange }) => (
          <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
        )}
      </InlineEditRow>
      <button type="button" onClick={() => setName('Durand')}>
        Un collègue enregistre « Durand »
      </button>
    </Card>
  );
}

/** Confirming an edit left as it was does not undo what a colleague saved in the meantime. */
export const ChangedMeanwhile: Story = {
  render: ({ onSave }) => <SharedName onSave={async (v) => onSave('name', v) !== false} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Dupont'));
    await canvas.findByRole('textbox', { name: 'Nom' });
    await userEvent.click(canvas.getByRole('button', { name: /Un collègue/ }));
    await userEvent.click(canvas.getByRole('button', { name: 'Enregistrer' }));
    await expect(await canvas.findByText('Durand')).toBeVisible();
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

const answers: ((saved: boolean) => void)[] = [];

/** What is typed while a save is under way stays in the field, to be saved in turn. */
export const TypedWhileSaving: Story = {
  render: ({ onSave }) => (
    <SharedName
      onSave={(v) => {
        onSave('name', v);
        return new Promise((resolve) => answers.push(resolve));
      }}
    />
  ),
  play: async ({ canvasElement, args }) => {
    answers.length = 0;
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Dupont'));
    const field = await canvas.findByRole('textbox', { name: 'Nom' });
    await userEvent.type(field, ' R{Enter}');
    await waitFor(() => expect(args.onSave).toHaveBeenCalledWith('name', 'Dupont R'));
    await userEvent.type(field, 'oux');
    answers[0]?.(true);
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Annuler' })).toBeEnabled());
    await expect(canvas.getByRole('textbox', { name: 'Nom' })).toHaveValue('Dupont Roux');

    await userEvent.click(canvas.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(args.onSave).toHaveBeenLastCalledWith('name', 'Dupont Roux'));
    answers[1]?.(true);
    await waitFor(() => expect(canvas.queryByRole('form', { name: 'Nom' })).toBeNull());
  },
};

/** The list opens with the row and the choice is saved at once; closing it on no choice changes nothing. */
export const Choice: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Infirmier'));
    await screen.findByRole('option', { name: 'Médecin' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(canvas.queryByRole('form', { name: 'Profession' })).toBeNull());
    await expect(args.onSave).not.toHaveBeenCalled();

    await userEvent.click(canvas.getByText('Infirmier'));
    await userEvent.click(await screen.findByRole('option', { name: 'Médecin' }));
    await expect(await canvas.findByText('Médecin')).toBeVisible();
    await expect(args.onSave).toHaveBeenCalledWith('job', 'doctor');
  },
};

/** A date typed in short is settled on blur: Enter saves it all the same. */
export const TypedDate: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('2026-01-31'));
    const field = await canvas.findByRole('textbox', { name: 'Date' });
    await userEvent.clear(field);
    await userEvent.type(field, '5/3/2026{Enter}');
    await waitFor(() => expect(args.onSave).toHaveBeenCalledWith('birth', '2026-03-05'));
  },
};

/** Several choices are confirmed together: Enter in the list picks, it does not save. */
export const SeveralChoices: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('Camille Roux'));
    await userEvent.type(await screen.findByPlaceholderText('Rechercher...'), 'Sacha{Enter}');
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(args.onSave).toHaveBeenCalledWith('owners', ['camille', 'sacha']));
    await expect(await canvas.findByText('Camille Roux, Sacha Morel')).toBeVisible();
  },
};
