import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BUSINESS_COST_COPY as COPY, amountText, businessCostSaveError, readBusinessCostForm } from '../lib/business-costs';
import { localToday } from '../lib/jobs';
import type { BusinessCost, Repository } from '../lib/repository';
import { RECORD_NAME_MAX } from '../lib/save-form';

interface Props {
  repository: Repository;
  /** The Business Cost being changed, or null to add a new one. */
  cost: BusinessCost | null;
  onClose: () => void;
  /** After a good save, with the row as stored and the words to confirm it. */
  onSaved: (cost: BusinessCost, message: string) => void;
  /** Only when changing one: the user tapped Delete, which asks first. */
  onDelete: (cost: BusinessCost) => void;
}

/**
 * Adds or changes one Business Cost (issue #30): a name, one amount and the
 * date paid, with no Mode and no rows. Opens as soon as it is shown; the
 * parent mounts it per Business Cost, so its fields start from that one.
 * Saving writes straight to Neon (ADR-0003); a failure keeps the sheet open
 * and says nothing was saved.
 */
function BusinessCostSheet({ repository, cost, onClose, onSaved, onDelete }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(cost?.name ?? '');
  const [amount, setAmount] = useState(cost ? amountText(cost.amount) : '');
  const [date, setDate] = useState<string>(() => cost?.paidOn ?? localToday());
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const form = readBusinessCostForm(name, amount, date);
    if (!form.ok) {
      setProblem(COPY.problems[form.problem]);
      return;
    }
    setSaving(true);
    setProblem(null);
    const result = cost
      ? await repository.updateBusinessCost(cost.id, form.draft)
      : await repository.saveBusinessCost(form.draft);
    setSaving(false);
    if (!result.ok) {
      setProblem(businessCostSaveError(result.error));
      return;
    }
    onSaved(result.value, (cost ? COPY.updated : COPY.added)(result.value.name));
  };

  return (
    <dialog
      ref={dialogRef}
      className="quote-sheet business-cost-sheet"
      aria-labelledby="business-cost-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
    >
      <form className="quote-sheet-body" onSubmit={submit} noValidate>
        <h2 id="business-cost-sheet-title" className="quote-sheet-title">{cost ? COPY.editTitle : COPY.addTitle}</h2>
        <p className="quote-sheet-text">{COPY.intro}</p>
        <label className="form-field-group">
          <span className="form-field-label">{COPY.nameLabel}</span>
          <input
            className="form-text-input"
            name="business-cost-name"
            value={name}
            maxLength={RECORD_NAME_MAX}
            placeholder={COPY.namePlaceholder}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
          />
        </label>
        <label className="form-field-group">
          <span className="form-field-label">{COPY.amountLabel}</span>
          <input
            className="form-text-input"
            name="business-cost-amount"
            inputMode="decimal"
            value={amount}
            placeholder="0"
            autoComplete="off"
            onChange={(e) => setAmount(e.target.value)}
            disabled={saving}
          />
        </label>
        <label className="form-field-group">
          <span className="form-field-label">{COPY.dateLabel}</span>
          <input
            className="form-text-input"
            type="date"
            name="business-cost-date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={saving}
          />
        </label>
        {problem && <p className="quote-sheet-problem" role="alert">{problem}</p>}
        <div className="form-actions-row">
          <button type="button" className="form-btn-cancel" onClick={onClose} disabled={saving}>{COPY.cancel}</button>
          <button type="submit" className="form-btn-save" disabled={saving}>
            {saving ? 'Saving…' : cost ? COPY.submitEdit : COPY.submitAdd}
          </button>
        </div>
        {cost && (
          <button type="button" className="business-cost-delete" onClick={() => onDelete(cost)} disabled={saving}>
            {COPY.delete}
          </button>
        )}
      </form>
    </dialog>
  );
}

export default BusinessCostSheet;
