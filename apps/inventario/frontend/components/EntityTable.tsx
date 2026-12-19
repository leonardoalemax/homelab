"use client";

import Link from "next/link";
import type { Resource } from "@/lib/api";
import { LABELS } from "@/lib/fields";
import { useFetch } from "@/lib/hooks";
import { ButtonLink, PageHeader } from "@/ui";
import { Img } from "./Img";

export type Column<T> = {
  label: string;
  render: (row: T) => React.ReactNode;
  className?: string;
};

export function EntityTable<T extends { id: number }>({
  resource,
  columns,
  image,
}: {
  resource: Resource;
  columns: Column<T>[];
  image?: (row: T) => string | null;
}) {
  const { data, error } = useFetch<T[]>(resource);
  const labels = LABELS[resource];

  return (
    <>
      <PageHeader
        title={labels.many}
        actions={
          <ButtonLink variant="primary" icon="plus" href={`${labels.path}/novo`}>
            {labels.novo}
          </ButtonLink>
        }
      />
      {error ? <p className="error">{error}</p> : null}
      <div className="table-card">
      <table className="table">
        <thead>
          <tr>
            {image ? <th></th> : null}
            {columns.map((c) => (
              <th key={c.label} className={c.className}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((row) => (
            <tr key={row.id}>
              {image ? <td><Img className="thumb" src={image(row)} /></td> : null}
              {columns.map((c, i) => (
                <td key={c.label} className={c.className}>
                  {i === 0 ? <Link className="row-title" href={`${labels.path}/${row.id}`}>{c.render(row)}</Link> : c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}
