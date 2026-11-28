import { faClass } from "@/lib/icons";

// Ícone do Font Awesome (decorativo). Não renderiza nada se não houver ícone ou o valor for inválido.
export default function FaIcon({ icon, className = "" }: { icon?: string; className?: string }) {
  const cls = icon ? faClass(icon) : null;
  if (!cls) return null;
  return <i className={`${cls} ${className}`.trim()} aria-hidden="true" />;
}
