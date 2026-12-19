import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Button, ButtonLink } from "../Button";

const meta = {
  title: "Base/Button",
  component: Button,
  args: { children: "Sincronizar tudo", variant: "primary" },
  argTypes: {
    variant: { control: "inline-radio", options: ["primary", "secondary", "ghost", "danger", "warn"] },
    size: { control: "inline-radio", options: ["md", "sm"] },
    icon: { control: "select", options: [undefined, "sync", "plus", "check", "link", "search"] },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Primario: Story = { args: { icon: "sync" } };
export const Secundario: Story = { args: { variant: "secondary", children: "Adicionar da coleção" } };
export const Fantasma: Story = { args: { variant: "ghost", children: "Cancelar" } };
export const Perigo: Story = { args: { variant: "danger", children: "Excluir" } };
export const Aviso: Story = { args: { variant: "warn", children: "Ligar ao IGDB", size: "sm" } };

export const Todos: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
      <Button variant="primary" icon="sync">
        Sincronizar tudo
      </Button>
      <Button variant="secondary">Secundário</Button>
      <Button variant="ghost">Fantasma</Button>
      <Button variant="danger">Excluir</Button>
      <Button variant="warn" size="sm">
        Ligar ao IGDB
      </Button>
      <ButtonLink href="#" variant="secondary" icon="plus">
        Novo jogo (link)
      </ButtonLink>
      <Button variant="primary" disabled>
        Desativado
      </Button>
    </div>
  ),
};
