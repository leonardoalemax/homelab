import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { KeyCard } from "../KeyCard";

const meta = {
  title: "Jogos/KeyCard",
  component: KeyCard,
  args: { title: "Hollow Knight", platform: "Switch" },
  argTypes: {
    platform: { control: "select", options: ["Switch", "Switch 2", "PS4", "PS5", "PC"] },
  },
  render: (args) => (
    <div style={{ width: 200 }}>
      <KeyCard {...args} />
    </div>
  ),
} satisfies Meta<typeof KeyCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Sem capa: degradê estável a partir do título, com o nome no rótulo. */
export const SemCapa: Story = {};

/** Com capa (no app, a t_cover_big do IGDB): o título sai do rótulo porque a arte já traz o nome. */
export const ComCapa: Story = {
  args: { title: "Jogo de exemplo", platform: "PS5", cover: "/capa-exemplo.svg" },
};

/** Miniatura para tabelas: só o formato. */
export const Compacto: Story = {
  args: { compact: true },
  render: (args) => (
    <div style={{ width: 44 }}>
      <KeyCard {...args} />
    </div>
  ),
};

/** Item da coleção fora do backlog. */
export const Esmaecido: Story = { args: { dimmed: true, title: "Fortnite", platform: "PS5" } };

/** Sem ligação com o IGDB. */
export const SemIGDB: Story = { args: { missing: true, title: "PES 2021 LITE", platform: "PS4" } };

/** Uma cor por plataforma: PS4 e PS5 em azuis diferentes, Switch e Switch 2 em vermelhos diferentes. */
export const Plataformas: Story = {
  render: () => (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 150px)", gap: 20 }}>
      <KeyCard title="Metroid Dread" platform="Switch" />
      <KeyCard title="Bloodborne" platform="PS4" />
      <KeyCard title="Elden Ring" platform="PS5" />
      <KeyCard title="Balatro" platform="PC" />
      <KeyCard title="Zelda: Tears of the Kingdom" platform="Switch 2" />
    </div>
  ),
};
