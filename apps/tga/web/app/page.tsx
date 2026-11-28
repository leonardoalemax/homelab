import Link from "next/link";

export default function Home() {
  return (
    <>
      <section className="hero">
        <h1>
          Bolão do <span className="gold">The Game Awards 2026</span>
        </h1>
        <p className="muted">
          Em cada categoria, escolha o indicado <b>do coração</b> e o que você acha que{" "}
          <b>vai ganhar</b>. Acertar quem vence vale o dobro.
        </p>
        <div className="row" style={{ justifyContent: "center" }}>
          <Link href="/entrar" className="btn">
            Entrar com meu código
          </Link>
          <Link href="/resultados" className="btn ghost">
            Ver resultados
          </Link>
        </div>
      </section>

      <section className="card">
        <h2>Como funciona</h2>
        <ol className="muted" style={{ margin: 0, paddingLeft: "1.2rem" }}>
          <li>Você recebe um código de convite e cria seu username e senha.</li>
          <li>
            Em cada categoria, marque ❤️ no indicado do coração e 🏆 no que vai ganhar (podem ser o
            mesmo).
          </li>
          <li>
            Na premiação: <b>1 ponto</b> por acerto do coração e <b>2 pontos</b> por acerto do
            vencedor.
          </li>
        </ol>
      </section>
    </>
  );
}
