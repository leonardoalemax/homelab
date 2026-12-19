"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { api, remove, save, type Resource } from "@/lib/api";
import { emptyRecord, FIELDS, LABELS, type Field } from "@/lib/fields";
import { useMeta } from "@/lib/hooks";
import { gamesListPath, listHref } from "@/lib/listQuery";
import { Button, KeyCard } from "@/ui";
import { Img } from "./Img";

type Rec = Record<string, unknown>;

/** Formulário de criação/edição. id = "novo" cria um registro. */
export function EntityForm({ resource, id, defaults }: { resource: Resource; id: string; defaults?: Rec }) {
  const router = useRouter();
  const meta = useMeta();
  const isNew = id === "novo";
  const labels = LABELS[resource];
  // jogos têm duas listas (coleção e backlog): volta para a que estava aberta
  const listPath = resource === "games" ? gamesListPath() : labels.path;
  const [rec, setRec] = useState<Rec | null>(isNew ? { ...emptyRecord(resource), ...defaults } : null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isNew) api<Rec>(`${resource}/${id}`).then(setRec, (e) => setError(e.message));
  }, [resource, id, isNew]);

  if (!rec) return <p className="muted">{error ?? "Carregando…"}</p>;

  const set = (name: string, value: unknown) => setRec((r) => ({ ...r!, [name]: value }));
  const image = (rec.cover_url ?? rec.image_url ?? rec.avatar_url) as string | null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await save(resource, isNew ? null : Number(id), rec);
      router.push(listHref(listPath));
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!confirm(`Excluir "${String(rec!.title ?? rec!.name ?? rec!.service)}"? Não dá pra desfazer.`)) return;
    try {
      await remove(resource, Number(id));
      router.push(listHref(listPath));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <div className="form-head">
        {resource === "games" ? (
          <KeyCard
            title={String(rec.igdb_name ?? rec.title ?? "")}
            cover={(rec.igdb_cover_url ?? rec.cover_url) as string | null}
            platform={(rec.platforms as string[] | undefined)?.[0]}
            compact
          />
        ) : image ? (
          <Img className="form-image" src={image} />
        ) : null}
        <h1>{isNew ? labels.novo : String(rec.title ?? rec.name ?? rec.service ?? "")}</h1>
      </div>

      <div className="form-grid">
        {FIELDS[resource].map((f) => (
          <FieldInput key={f.name} field={f} value={rec[f.name]} onChange={(v) => set(f.name, v)} options={f.options ? meta[f.options] : undefined} />
        ))}
      </div>

      {error ? <p className="error">{error}</p> : null}

      <div className="form-actions">
        <Button type="submit" variant="primary" icon="check" disabled={saving}>
          {saving ? "Salvando…" : "Salvar"}
        </Button>
        <Button variant="ghost" onClick={() => router.push(listHref(listPath))}>
          Cancelar
        </Button>
        {!isNew ? (
          <Button variant="danger" className="push" onClick={onDelete}>
            Excluir
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function FieldInput({ field, value, onChange, options }: { field: Field; value: unknown; onChange: (v: unknown) => void; options?: string[] }) {
  const listId = useId();
  const cls = `field ${field.wide ? "wide" : ""} ${field.kind === "bool" ? "check" : ""}`;

  let input: React.ReactNode;
  switch (field.kind) {
    case "bool":
      return (
        <label className={cls}>
          <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
          <span>{field.label}</span>
        </label>
      );
    case "list":
      input = <TagInput value={(value as string[]) ?? []} onChange={onChange} options={options} />;
      break;
    case "number":
      input = (
        <input
          type="number"
          step={field.step ?? "0.1"}
          min="0"
          value={value == null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
      );
      break;
    case "date":
      input = (
        <input
          type="datetime-local"
          value={toLocalInput(value as string | null)}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
        />
      );
      break;
    case "textarea":
      input = <textarea rows={3} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
      break;
    default:
      input = (
        <>
          <input
            type={field.kind === "url" ? "url" : "text"}
            required={field.required}
            list={field.kind === "suggest" ? listId : undefined}
            value={(value as string) ?? ""}
            onChange={(e) => onChange(e.target.value)}
          />
          {field.kind === "suggest" && options ? (
            <datalist id={listId}>
              {options.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          ) : null}
        </>
      );
  }

  return (
    <label className={cls}>
      <span>
        {field.label}
        {field.required ? " *" : ""}
      </span>
      {input}
      {field.help ? <small className="muted">{field.help}</small> : null}
    </label>
  );
}

/** Lista de strings: sugestões viram chips clicáveis, e dá pra digitar valores novos (Enter ou vírgula). */
function TagInput({ value, onChange, options = [] }: { value: string[]; onChange: (v: string[]) => void; options?: string[] }) {
  const [draft, setDraft] = useState("");
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const add = () => {
    const v = draft.trim().replace(/,$/, "");
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add();
    }
  };
  const all = [...new Set([...options, ...value])];

  return (
    <div className="tags">
      {all.map((o) => (
        <button type="button" key={o} className={`chip ${value.includes(o) ? "on" : ""}`} onClick={() => toggle(o)}>
          {o}
        </button>
      ))}
      <input className="tag-draft" placeholder="adicionar…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={add} />
    </div>
  );
}

function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
