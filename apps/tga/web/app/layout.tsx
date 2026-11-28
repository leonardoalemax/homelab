import type { Metadata, Viewport } from "next";
import Nav from "@/components/Nav";
import "@fortawesome/fontawesome-free/css/fontawesome.min.css";
import "@fortawesome/fontawesome-free/css/solid.min.css";
import "@fortawesome/fontawesome-free/css/regular.min.css";
import "@fortawesome/fontawesome-free/css/brands.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "TGA — Bolão",
  description: "Bolão do The Game Awards 2026",
};

export const viewport: Viewport = { themeColor: "#0b0b0f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <Nav />
        <main className="page">{children}</main>
        <footer className="foot muted">TGA · bolão entre amigos · The Game Awards 2026</footer>
      </body>
    </html>
  );
}
