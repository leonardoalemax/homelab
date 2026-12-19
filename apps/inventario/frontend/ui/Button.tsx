import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "warn";

type Common = {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: IconName;
  children?: ReactNode;
  className?: string;
};

const cls = ({ variant = "secondary", size = "md", className = "" }: Common) =>
  ["ui-btn", `ui-btn--${variant}`, size === "sm" && "ui-btn--sm", className].filter(Boolean).join(" ");

/** Botão em pílula. Com href vira um link (next/link) com a mesma cara. */
export function Button(props: Common & Omit<ComponentProps<"button">, "className">) {
  const { variant, size, icon, children, className, type = "button", ...rest } = props;
  return (
    <button type={type} className={cls({ variant, size, className })} {...rest}>
      {icon ? <Icon name={icon} size={size === "sm" ? 14 : 16} strokeWidth={2.4} /> : null}
      {children}
    </button>
  );
}

export function ButtonLink(props: Common & { href: string } & Omit<ComponentProps<typeof Link>, "className" | "href">) {
  const { variant, size, icon, children, className, href, ...rest } = props;
  return (
    <Link href={href} className={cls({ variant, size, className })} {...rest}>
      {icon ? <Icon name={icon} size={size === "sm" ? 14 : 16} strokeWidth={2.4} /> : null}
      {children}
    </Link>
  );
}
