import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus } from 'lucide-react';
import type { Quotes } from '../hooks/useQuotes';
import type { CalculationInputs, CalculationResult } from '../lib/calculate';
import { MODE_LABELS } from '../lib/quotes';
import { saveState } from '../lib/persistence';
import { markSaveResume, takeSaveResume } from '../lib/save-resume';
import type { IsoDate, Result } from '../lib/repository';
import { RECORD_NAME_MAX, readSaveForm, saveErrorText, type SaveCopy } from '../lib/save-form';

interface Props {
  /** Names this sheet, so it can open again after a sign-in it asked for. */
  sheet: string;
  quotes: Quotes;
  /** Every word the button and sheet show: QUOTE_SAVE_COPY or JOB_SAVE_COPY. */
  copy: SaveCopy;
  triggerClassName: string;
  inputs: CalculationInputs;
  figures: CalculationResult;
  formatMoney: (value: number) => string;
  /** The name field's starting value, e.g. the Quote being changed; blank when omitted. */
  initialName?: string;
  /** The date field's starting value; blank when omitted. */
  initialDate?: () => string;
  /** Saves through the repository; resolves to the saved record's name. */
  save: (form: { name: string; date: IsoDate }) => Promise<Result<{ name: string }>>;
  onSaved: (name: string) => void;
}

/**
 * A Calculator button and its sheet that keep the numbers on screen as a
 * record: a Quote (issue #17) or a Job (issue #28). Signed in, it asks for a
 * name and a date and saves; signed out, it offers sign-in rather than an
 * error, and comes back open once the user is signed in (issue #20).
 * Rendered only when Quotes and Jobs can work.
 */
function SaveSheet({ sheet, quotes, copy, triggerClassName, inputs, figures, formatMoney, initialName, initialDate, save, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initialName ?? '');
  const [date, setDate] = useState(() => initialDate?.() ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Until the user picks a date, the starting value is re-read on every open,
  // so a sheet first opened yesterday doesn't still offer yesterday.
  const dateEdited = useRef(false);

  // Back from a sign-in this sheet asked for: open again, so the user goes on
  // saving the same calculation. Any other answer forgets the request.
  const access = quotes.access;
  useEffect(() => {
    if (access === 'checking') return;
    const waiting = takeSaveResume();
    const dialog = dialogRef.current;
    if (waiting === sheet && access === 'signed-in' && dialog && !dialog.open) dialog.showModal();
  }, [access, sheet]);

  const signIn = () => {
    // Signing in leaves the page. The numbers are written now rather than
    // left to the autosave debounce, and the sheet is noted so it reopens.
    saveState(inputs);
    markSaveResume(sheet);
    quotes.signIn();
  };

  const open = () => {
    setProblem(null);
    if (initialDate && !dateEdited.current) setDate(initialDate());
    dialogRef.current?.showModal();
  };
  const close = () => {
    if (!saving) dialogRef.current?.close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const form = readSaveForm(name, date);
    if (!form.ok) {
      setProblem(copy.problems[form.problem]);
      return;
    }
    setProblem(null);
    setSaving(true);
    // The figures saved are the ones on screen, from src/lib/calculate.ts, so
    // the record stores exactly what the user saw.
    const result = await save({ name: form.name, date: form.date });
    setSaving(false);
    if (!result.ok) {
      setProblem(saveErrorText(result.error, copy.noun));
      return;
    }
    dialogRef.current?.close();
    setName(initialName ?? '');
    setDate(initialDate?.() ?? '');
    dateEdited.current = false;
    onSaved(result.value.name);
  };

  const profitClass = figures.netProfit < 0 ? 'is-loss' : 'is-profit';

  return (
    <>
      <button
        type="button"
        className={`action-btn btn-success save-record-btn ${triggerClassName}`}
        onClick={open}
        disabled={quotes.access === 'checking'}
        aria-busy={quotes.access === 'checking'}
      >
        <BookmarkPlus size={18} />
        <span>{copy.trigger}</span>
      </button>

      <dialog ref={dialogRef} className="quote-sheet" aria-labelledby="quote-sheet-title" onCancel={(e) => saving && e.preventDefault()}>
        {quotes.access === 'signed-in' ? (
          <form className="quote-sheet-body" onSubmit={submit} noValidate>
            <h2 id="quote-sheet-title" className="quote-sheet-title">{copy.title}</h2>
            <p className="quote-sheet-summary">
              {MODE_LABELS[inputs.mode]} · {copy.profitLabel}{' '}
              <strong className={profitClass}>{formatMoney(figures.netProfit)}</strong>
            </p>
            <label className="form-field-group">
              <span className="form-field-label">{copy.nameLabel}</span>
              <input
                className="form-text-input"
                name="record-name"
                value={name}
                maxLength={RECORD_NAME_MAX}
                placeholder={copy.namePlaceholder}
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
                disabled={saving}
              />
            </label>
            <label className="form-field-group">
              <span className="form-field-label">{copy.dateLabel}</span>
              <input
                className="form-text-input"
                type="date"
                name="record-date"
                value={date}
                onChange={(e) => {
                  dateEdited.current = true;
                  setDate(e.target.value);
                }}
                disabled={saving}
              />
            </label>
            {problem && <p className="quote-sheet-problem" role="alert">{problem}</p>}
            <div className="form-actions-row">
              <button type="button" className="form-btn-cancel" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="form-btn-save" disabled={saving}>
                {saving ? 'Saving…' : copy.submit}
              </button>
            </div>
          </form>
        ) : (
          <div className="quote-sheet-body">
            <h2 id="quote-sheet-title" className="quote-sheet-title">{copy.signInTitle}</h2>
            <p className="quote-sheet-text">{copy.signInText}</p>
            <div className="form-actions-row">
              <button type="button" className="form-btn-cancel" onClick={close}>Not now</button>
              <button type="button" className="form-btn-save" onClick={signIn}>Sign in with Google</button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

export default SaveSheet;
