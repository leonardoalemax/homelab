import { Inter, Nunito, Space_Grotesk } from "next/font/google";

// Interface em Inter, títulos e números em Nunito, logotipo em Space Grotesk.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const nunito = Nunito({ subsets: ["latin"], weight: ["700", "800", "900"], variable: "--font-nunito", display: "swap" });
const grotesk = Space_Grotesk({ subsets: ["latin"], weight: ["700"], variable: "--font-grotesk", display: "swap" });

/** Classes que declaram as variáveis das fontes; vão no <html> (ou na raiz do Storybook). */
export const fontVariables = `${inter.variable} ${nunito.variable} ${grotesk.variable}`;
