import { useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus } from 'lucide-react';
import type { Quotes } from '../hooks/useQuotes';
import type { CalculationInputs, CalculationResult } from '../lib/calculate';
import {
  FORM_PROBLEM_TEXT,
  MODE_LABELS,
  QUOTE_NAME_MAX,
  readQuoteForm,
  saveErrorText,
} from '../lib/quotes';

interface Props {
  quotes: Quotes;
  inputs: CalculationInputs;
  figures: CalculationResult;
  formatMoney: (value: number) => string;
  onSaved: (name: string) => void;
}

/**
 * The Calculator's Save button and its sheet (issue #17). Signed in, it keeps
 * the current calculation as a Quote with a name and event date. Signed out,
 * it offers sign-in rather than an error. Rendered only when Quotes can work.
 */
function SaveQuote({ quotes, inputs, figures, formatMoney, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const open = () => {
    setProblem(null);
    dialogRef.current?.showModal();
  };
  const close = () => {
    if (!saving) dialogRef.current?.close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const form = readQuoteForm(name, eventDate);
    if (!form.ok) {
      setProblem(FORM_PROBLEM_TEXT[form.problem]);
      return;
    }
    setProblem(null);
    setSaving(true);
    // The figures are the ones on screen, from src/lib/calculate.ts, so the
    // Quote stores exactly what the user saw.
    const result = await quotes.repository.saveQuote({ name: form.name, eventDate: form.eventDate, inputs, figures });
    setSaving(false);
    if (!result.ok) {
      setProblem(saveErrorText(result.error));
      return;
    }
    dialogRef.current?.close();
    setName('');
    setEventDate('');
    onSaved(result.value.name);
  };

  const profitClass = figures.netProfit < 0 ? 'is-loss' : 'is-profit';

  return (
    <>
      <button
        type="button"
        className="action-btn btn-success save-quote-btn"
        onClick={open}
        disabled={quotes.access === 'checking'}
        aria-busy={quotes.access === 'checking'}
      >
        <BookmarkPlus size={18} />
        <span>Save as Quote</span>
      </button>

      <dialog ref={dialogRef} className="quote-sheet" aria-labelledby="quote-sheet-title" onCancel={(e) => saving && e.preventDefault()}>
        {quotes.access === 'signed-in' ? (
          <form className="quote-sheet-body" onSubmit={submit} noValidate>
            <h2 id="quote-sheet-title" className="quote-sheet-title">Save as Quote</h2>
            <p className="quote-sheet-summary">
              {MODE_LABELS[inputs.mode]} · Expected profit{' '}
              <strong className={profitClass}>{formatMoney(figures.netProfit)}</strong>
            </p>
            <label className="form-field-group">
              <span className="form-field-label">Quote name</span>
              <input
                className="form-text-input"
                name="quote-name"
                value={name}
                maxLength={QUOTE_NAME_MAX}
                placeholder="e.g. Cruz wedding"
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
                disabled={saving}
              />
            </label>
            <label className="form-field-group">
              <span className="form-field-label">Event date</span>
              <input
                className="form-text-input"
                type="date"
                name="quote-event-date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                disabled={saving}
              />
            </label>
            {problem && <p className="quote-sheet-problem" role="alert">{problem}</p>}
            <div className="form-actions-row">
              <button type="button" className="form-btn-cancel" onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" className="form-btn-save" disabled={saving}>
                {saving ? 'Saving…' : 'Save Quote'}
              </button>
            </div>
          </form>
        ) : (
          <div className="quote-sheet-body">
            <h2 id="quote-sheet-title" className="quote-sheet-title">Sign in to save Quotes</h2>
            <p className="quote-sheet-text">
              A Quote keeps this calculation for an upcoming event, in your
              Account, so it's there on any phone you sign in on. Your numbers
              stay on this phone while you sign in.
            </p>
            <div className="form-actions-row">
              <button type="button" className="form-btn-cancel" onClick={close}>Not now</button>
              <button type="button" className="form-btn-save" onClick={quotes.signIn}>Sign in with Google</button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

export default SaveQuote;
