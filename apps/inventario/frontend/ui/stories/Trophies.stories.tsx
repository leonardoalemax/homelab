import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { TrophyCounts } from "../TrophyCounts";

const meta = {
  title: "Troféus/TrophyCounts",
  component: TrophyCounts,
  args: { earned: { platinum: 12, gold: 64, silver: 210, bronze: 905 } },
} satisfies Meta<typeof TrophyCounts>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Total da conta: quantos de cada tipo. */
export const DaConta: Story = {};

/** Um jogo: ganhos/total; os que faltam ficam apagados e tipos que o jogo não tem somem. */
export const DoJogo: Story = {
  args: {
    size: "sm",
    earned: { platinum: 0, gold: 2, silver: 6, bronze: 30 },
    defined: { platinum: 1, gold: 4, silver: 6, bronze: 30 },
  },
};

export const SemPlatina: Story = {
  args: {
    size: "sm",
    earned: { platinum: 0, gold: 0, silver: 1, bronze: 4 },
    defined: { platinum: 0, gold: 1, silver: 3, bronze: 12 },
  },
};
