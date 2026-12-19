import type { ComponentProps } from "react";
import { Icon } from "./Icon";

/** Campo de busca em pílula com lupa. label vira o nome acessível. */
export function SearchField({ label, className = "", ...rest }: { label: string } & Omit<ComponentProps<"input">, "type">) {
  return (
    <label className={`ui-search ${className}`}>
      <Icon name="search" size={16} />
      <span className="ui-sr-only">{label}</span>
      <input type="search" {...rest} />
    </label>
  );
}
