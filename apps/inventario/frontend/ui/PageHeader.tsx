import type { ReactNode } from "react";

/** Título da página, linha de apoio e ações à direita (quebram no celular). */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ui-page-head">
      <div className="ui-page-head__text">
        <h1 className="ui-page-head__title">{title}</h1>
        {subtitle ? <p className="ui-page-head__sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="ui-page-head__actions">{actions}</div> : null}
    </div>
  );
}
