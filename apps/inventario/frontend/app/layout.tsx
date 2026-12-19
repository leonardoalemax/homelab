import type { Metadata } from "next";
import { Nav } from "@/components/Nav";
import { fontVariables } from "@/ui/fonts";
import { THEME_SCRIPT } from "@/ui/themeScript";
import "./globals.css";

export const metadata: Metadata = {
  title: "Inventário de jogos",
  description: "Coleção de jogos do Switch, da PSN e da Steam",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // o script troca data-theme antes da pintura; o React não deve reclamar disso
    <html lang="pt-BR" data-theme="light" className={fontVariables} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Nav />
        <main>{children}</main>
      </body>
    </html>
  );
}
