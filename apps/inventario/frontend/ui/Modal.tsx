"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Diálogo modal nativo (<dialog>): Esc e clique fora fecham. */
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 640,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="ui-modal" style={{ width: `min(${width}px, 94vw)` }} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="ui-modal__body">
        <header className="ui-modal__head">
          <div>
            <h2 className="ui-modal__title">{title}</h2>
            {subtitle ? <div className="ui-modal__subtitle">{subtitle}</div> : null}
          </div>
          <button type="button" className="ui-modal__close" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </header>
        {children}
        {footer ? <footer className="ui-modal__foot">{footer}</footer> : null}
      </div>
    </dialog>
  );
}
