import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { FilterTabs } from "../FilterTabs";
import { SearchField } from "../SearchField";
import { SegmentedControl } from "../SegmentedControl";
import { StatusToggles, type StatusValue } from "../StatusToggles";
import { ThemeToggle } from "../ThemeToggle";

const meta = {
  title: "Controles",
  parameters: { controls: { disable: true } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Status do jogo no backlog: instalado, terminado e abandonado (terminado e abandonado se excluem). */
export const StatusDoJogo: Story = {
  render: function Render() {
    const [v, setV] = useState<StatusValue>({ installed: true, finished: false, abandoned: false });
    return (
      <StatusToggles
        name="Hollow Knight"
        value={v}
        onToggle={(f) =>
          setV((cur) => {
            const next = { ...cur, [f]: !cur[f] };
            if (f === "finished" && next.finished) next.abandoned = false;
            if (f === "abandoned" && next.abandoned) next.finished = false;
            return next;
          })
        }
      />
    );
  },
};

export const AbasDeFiltro: Story = {
  render: function Render() {
    const [v, setV] = useState("todos");
    return (
      <FilterTabs
        label="Status"
        value={v}
        onChange={setV}
        tabs={[
          { value: "todos", label: "Todos" },
          { value: "fila", label: "Na fila" },
          { value: "inst", label: "Instalados" },
          { value: "done", label: "Terminados" },
          { value: "drop", label: "Abandonados" },
          { value: "igdb", label: "Sem IGDB", count: 3, tone: "warn" },
        ]}
      />
    );
  },
};

export const Segmentado: Story = {
  render: function Render() {
    const [v, setV] = useState<"table" | "grid">("table");
    return (
      <SegmentedControl
        label="Visualização"
        value={v}
        onChange={setV}
        options={[
          { value: "table", label: "Lista", icon: "list" },
          { value: "grid", label: "Capas", icon: "grid" },
        ]}
      />
    );
  },
};

/** Troca o tema da página inteira (o mesmo que a barra de ferramentas “Tema”). */
export const SeletorDeTema: Story = { render: () => <ThemeToggle /> };

export const Busca: Story = {
  render: () => (
    <div style={{ maxWidth: 420 }}>
      <SearchField label="Buscar jogo" placeholder="Buscar título…" />
    </div>
  ),
};
