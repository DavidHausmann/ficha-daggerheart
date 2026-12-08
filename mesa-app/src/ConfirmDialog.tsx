import { useEffect, useRef } from 'react';

interface Props {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Diálogo modal nativo (<dialog> + showModal): foco, Esc e camada superior vêm do navegador. */
export function ConfirmDialog({ open, title, message, confirmLabel, danger, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dialogo" aria-labelledby="dialogo-titulo" onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); onConfirm(); ref.current?.close(); }}>
        <h2 id="dialogo-titulo">{title}</h2>
        <p>{message}</p>
        <div className="acoes">
          <button type="button" className="btn" autoFocus onClick={() => ref.current?.close()}>Cancelar</button>
          <button type="submit" className={danger ? 'btn btn-perigo' : 'btn btn-primario'}>{confirmLabel}</button>
        </div>
      </form>
    </dialog>
  );
}
