"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type RankingData } from "@/lib/api";

export default function Regras() {
  const [r, setR] = useState<RankingData | null>(null);

  // Os números vêm da API, então a página não fica desatualizada se as regras mudarem.
  useEffect(() => {
    api<RankingData>("/ranking").then(setR).catch(() => {});
  }, []);

  const heart = r?.heartPoints ?? 1;
  const predict = r?.predictPoints ?? 2;
  const total = r?.total;
  const bonus = r?.bonusCategories ?? [];

  return (
    <>
      <h1>Regras do bolão</h1>
      <p className="muted">Bolão do The Game Awards 2026. Quanto mais você acerta, mais sobe no ranking.</p>

      <section className="card">
        <h2>Como palpitar</h2>
        <p>
          Em <b>cada categoria</b> você faz até dois palpites:
        </p>
        <ul className="rules">
          <li>
            <span className="pickbtn heart on" aria-hidden>❤</span>
            <div>
              <b>Do coração</b> — o indicado que você mais torce para ganhar, mesmo que não ache que vença.
              Vale <b>{heart} ponto</b> se ele for o vencedor.
            </div>
          </li>
          <li>
            <span className="pickbtn predict on" aria-hidden>🏆</span>
            <div>
              <b>Vai ganhar</b> — o indicado que você acha que realmente vai levar o prêmio.
              Vale <b>{predict} pontos</b> se acertar (o dobro).
            </div>
          </li>
        </ul>
        <p className="muted" style={{ marginBottom: 0 }}>
          Os dois palpites podem ser o <b>mesmo indicado</b>. Se ele ganhar, você leva{" "}
          <b>{heart + predict} pontos</b> naquela categoria. Dá para deixar categorias em branco; elas simplesmente
          não pontuam.
        </p>
      </section>

      <section className="card">
        <h2>Pontuação</h2>
        <div className="scroll">
          <table className="table">
            <thead>
              <tr><th>Situação na categoria</th><th className="num">Pontos</th></tr>
            </thead>
            <tbody>
              <tr><td>❤️ Seu indicado do coração venceu</td><td className="num">+{heart}</td></tr>
              <tr><td>🏆 Seu “vai ganhar” venceu</td><td className="num">+{predict}</td></tr>
              <tr><td>Os dois são o mesmo indicado e ele venceu</td><td className="num">+{heart + predict}</td></tr>
              <tr><td>Seu indicado não venceu</td><td className="num">0</td></tr>
              {bonus.map((b) => (
                <tr key={b.name}>
                  <td>
                    <b>{b.name}</b> vale <b>×{b.weight}</b>: todos os pontos acima são multiplicados por {b.weight}
                  </td>
                  <td className="num">×{b.weight}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total ? (
          <p className="muted" style={{ marginBottom: 0 }}>
            São <b>{total} categorias</b>, então a pontuação máxima é <b>{r?.maxPoints} pontos</b>
            {bonus.length > 0 && <> (contando o peso extra de {bonus.map((b) => b.name).join(", ")})</>}.
          </p>
        ) : null}
      </section>

      <section className="card">
        <h2>Prazo e alterações</h2>
        <ul className="plain">
          <li>Você pode mudar seus palpites quantas vezes quiser, e cada clique é salvo na hora.</li>
          <li>
            Os palpites <b>travam automaticamente assim que o primeiro vencedor for registrado</b> durante a premiação (o
            organizador também pode encerrar antes). Depois disso ninguém altera mais nada. Palpite antes!
          </li>
          <li>Clicar de novo no indicado já marcado remove o palpite daquela opção.</li>
        </ul>
      </section>

      <section className="card">
        <h2>Ranking e desempate</h2>
        <ul className="plain">
          <li>
            O <Link href="/bolao/ranking" className="lnk">ranking</Link> soma seus pontos e é atualizado conforme o
            organizador registra o vencedor de cada categoria, durante a premiação.
          </li>
          <li>
            Em caso de empate, ganha quem tem <b>mais acertos de “vai ganhar”</b> 🏆.
          </li>
          <li>Se ainda assim empatar, os jogadores dividem a mesma posição.</li>
          <li>Você aparece no ranking pelo seu username, que pode ser trocado em <Link href="/perfil" className="lnk">Meu perfil</Link>.</li>
        </ul>
      </section>

      <section className="card">
        <h2>Bom saber</h2>
        <ul className="plain">
          <li>Qualquer pessoa cria a própria conta com username e senha, mas o <b>bolão só é liberado mediante pagamento ao HorisOs</b>: pague e peça para ele ativar o seu acesso. Este é o <b>Evento de TGA de transmissão do Horis</b>. Até lá você vê os indicados, mas não salva palpites nem aparece no ranking.</li>
          <li>O vencedor de cada categoria é o resultado oficial do The Game Awards, registrado pelo organizador.</li>
          <li>Os indicados foram carregados da lista divulgada em 17/11/2026. Se algo estiver errado, avise o organizador.</li>
        </ul>
        <div className="row" style={{ marginTop: ".75rem" }}>
          <Link href="/bolao/palpites" className="btn">Fazer meus palpites</Link>
        </div>
      </section>
    </>
  );
}
