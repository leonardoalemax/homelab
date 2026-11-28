import Link from "next/link";
import RuleEvents from "@/components/RuleEvents";

export default function RegrasBingo() {
  return (
    <>
      <h1>Regras do bingo</h1>
      <p className="muted">Bingo da premiação do The Game Awards 2026.</p>

      <section className="card">
        <h2>Como funciona</h2>
        <ul className="plain">
          <li>
            O organizador cadastra uma lista de <b>coisas que podem acontecer</b> durante a premiação (por exemplo, “um
            vencedor agradece a família”).
          </li>
          <li>
            Cada cartela tem <b>24 dessas coisas</b>, sorteadas, em uma grade 5×5. A casa do <b>meio</b> é o coringa <b>★ TGA 2026</b>: ela já vem marcada em todas as cartelas e vale para a linha e a coluna do meio.
          </li>
          <li>
            Durante a transmissão, o organizador marca o que aconteceu e <b>suas cartelas são marcadas automaticamente</b>.
            Você não precisa fazer nada, só acompanhar.
          </li>
        </ul>
      </section>

      <section className="card">
        <h2>O que é um bingo</h2>
        <ul className="plain">
          <li>
            Fechar uma <b>linha</b> ou uma <b>coluna</b> inteira é um bingo. <b>Diagonais não contam.</b>
          </li>
          <li>
            Fechar a cartela inteira é <b>cartela cheia</b>.
          </li>
          <li>O organizador é avisado na hora em que alguém faz bingo.</li>
        </ul>
      </section>

      <section className="card">
        <h2>Como conseguir sua cartela</h2>
        <ol className="plain">
          <li>
            Em <Link href="/bingo/cartelas" className="lnk">Minhas cartelas</Link>, clique em <b>Solicitar cartela</b>.
          </li>
          <li>
            A cartela é gerada na hora, mas fica <b>aguardando pagamento</b> e o conteúdo dela fica escondido. Enquanto estiver pendente, você pode <b>cancelá-la</b> na própria tela.
          </li>
          <li>
            Pague ao <b>HorisOs</b> e peça para ele liberar o uso. Quando ele confirmar o pagamento, a cartela fica <b>ativa</b> e aparece para você.
            Este é o <b>Evento de TGA de transmissão do Horis</b>.
          </li>
        </ol>
        <p className="muted" style={{ marginBottom: 0 }}>
          Só cartelas ativas valem e concorrem a bingos. Você pode ter várias cartelas, e há um limite de cartelas
          aguardando pagamento ao mesmo tempo.
        </p>
      </section>

      <section className="card">
        <h2>Eventos do bingo</h2>
        <RuleEvents />
      </section>

      <section className="card">
        <h2>Prazo</h2>
        <p style={{ margin: 0 }}>
          Os pedidos de cartela <b>fecham automaticamente quando o primeiro evento acontecer</b> (ou antes, se o organizador
          fechar). Peça a sua com antecedência!
        </p>
      </section>
    </>
  );
}
