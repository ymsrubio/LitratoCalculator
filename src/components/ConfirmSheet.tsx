import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  open: boolean;
  title: string;
  children: ReactNode;
  /** The safe way out, e.g. "Keep it" or "Not now". */
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  /** While true, both buttons wait and the sheet can't be dismissed. */
  busy?: boolean;
  className?: string;
}

/**
 * A plain two-button question in a native <dialog>, styled like the save
 * sheets: used to confirm deleting a Quote and to explain why a Quote can't
 * be opened yet (issue #27). The Android back button and Escape count as the
 * safe answer.
 */
function ConfirmSheet({ open, title, children, cancelLabel, confirmLabel, onCancel, onConfirm, busy = false, className = '' }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={`quote-sheet ${className}`}
      aria-labelledby="confirm-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="quote-sheet-body">
        <h2 id="confirm-sheet-title" className="quote-sheet-title">{title}</h2>
        {children}
        <div className="form-actions-row">
          <button type="button" className="form-btn-cancel" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button type="button" className="form-btn-save" onClick={onConfirm} disabled={busy}>{confirmLabel}</button>
        </div>
      </div>
    </dialog>
  );
}

export default ConfirmSheet;
