import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { Pill } from "../Badge";
import { Button } from "../Button";
import { Card, StatCard } from "../Card";
import { KeyCard } from "../KeyCard";
import { Logo } from "../Logo";
import { Modal } from "../Modal";
import { PageHeader } from "../PageHeader";
import { ProgressBar } from "../ProgressBar";

const meta = {
  title: "Estrutura",
  parameters: { controls: { disable: true } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Marca: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <Logo size={96} />
      <Logo size={32} />
      <Logo size={48} wordmark={false} />
    </div>
  ),
};

export const Cabecalho: Story = {
  render: () => (
    <PageHeader
      title="Backlog"
      subtitle="148 jogos · cópias ligadas ao mesmo jogo do IGDB ficam agrupadas"
      actions={
        <>
          <Button icon="sync" variant="primary">
            Sincronizar tudo
          </Button>
          <Button>Novo jogo</Button>
        </>
      }
    />
  ),
};

export const Numeros: Story = {
  render: () => (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
      <StatCard value="97" label="Faltam terminar" note="65,5% do backlog" />
      <StatCard value="6" label="Instalados agora" note="prontos pra jogar" tone="info" />
      <StatCard value="4" label="Abandonados" note="fora da conta de horas" tone="bad" />
      <StatCard value="2.862 h" label="Pra zerar o resto" />
    </div>
  ),
};

export const Progresso: Story = {
  render: () => (
    <Card title="Progresso do backlog">
      <ProgressBar
        height={14}
        legend
        segments={[
          { value: 47, tone: "ok", label: "terminados" },
          { value: 4, tone: "bad", label: "abandonados" },
          { value: 97, tone: "rest", label: "na fila" },
        ]}
      />
    </Card>
  ),
};

export const Painel: Story = {
  render: () => (
    <Card title="Próximos da fila" note="instalados e ainda não terminados" actions={<Button size="sm" variant="ghost">Ver no backlog</Button>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 160px))", gap: 20 }}>
        {[
          ["Celeste", "Switch"],
          ["Animal Well", "PS5"],
          ["Balatro", "PC"],
          ["Elden Ring", "PS5"],
        ].map(([t, p]) => (
          <KeyCard key={t} title={t} platform={p} />
        ))}
      </div>
    </Card>
  ),
};

export const ModalDeLigacao: Story = {
  render: function Render() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Button variant="warn" onClick={() => setOpen(true)}>
          Ligar ao IGDB
        </Button>
        {open ? (
          <Modal
            title="Ligar ao IGDB"
            subtitle="PES 2021 LITE · PS4"
            onClose={() => setOpen(false)}
            footer={
              <>
                <span style={{ color: "var(--text-3)", fontSize: 13 }}>O tempo pra terminar passa a ser o do IGDB.</span>
                <Button variant="primary" onClick={() => setOpen(false)}>
                  Ligar jogo
                </Button>
              </>
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ width: 46 }}>
                <KeyCard title="eFootball PES 2021 LITE" platform="PS4" compact />
              </div>
              <div style={{ flex: 1 }}>
                <strong>eFootball PES 2021 LITE</strong>
                <div style={{ color: "var(--text-3)", fontSize: 13 }}>2020 · PS4, Xbox One, PC</div>
              </div>
              <Pill tone="ok">melhor resultado</Pill>
            </div>
          </Modal>
        ) : null}
      </>
    );
  },
};
