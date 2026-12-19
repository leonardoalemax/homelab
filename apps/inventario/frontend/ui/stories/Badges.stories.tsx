import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Pill, PlatformBadge } from "../Badge";

const meta = {
  title: "Base/Badges",
  component: Pill,
  args: { children: "vence em 12 dias", tone: "warn" },
  argTypes: { tone: { control: "inline-radio", options: ["neutral", "info", "ok", "warn", "bad", "accent"] } },
} satisfies Meta<typeof Pill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Etiqueta: Story = {};

export const Tons: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      <Pill>Licença</Pill>
      <Pill tone="info">Instalado</Pill>
      <Pill tone="ok">Terminado</Pill>
      <Pill tone="warn">Sem IGDB</Pill>
      <Pill tone="bad">venceu há 3 dias</Pill>
      <Pill tone="accent">Backlog</Pill>
    </div>
  ),
};

export const Plataformas: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {["PS4", "PS5", "Switch", "Switch 2", "Xbox Series X|S", "PC"].map((p) => (
        <PlatformBadge key={p} platform={p} />
      ))}
    </div>
  ),
};
