# Extensão do Chrome: sync PSN / Nintendo / Xbox

Lê a biblioteca da conta logada no navegador e manda para o inventário via
`POST /api/import/library`. Não guarda senha nem cookie: usa a sessão que você
já tem aberta no site.

## Instalar

1. `chrome://extensions` → ative **Modo do desenvolvedor**.
2. **Carregar sem compactação** → escolha esta pasta (`apps/inventario/extension`).
3. Clique no ícone da extensão → URL da API (`https://inventario-api.alemax.dev.br`)
   e a chave (`INVENTARIO_API_KEY`) → **Salvar e testar**. O Chrome pede
   permissão só para o host da API.

Depois de editar os arquivos, clique em ↻ no card da extensão.

## Usar

- **PSN:** abra <https://library.playstation.com/recently-purchased>. A janela
  aparece no canto inferior direito e já lê a biblioteca inteira (todas as
  páginas, PS4 e PS5).
- **Nintendo:** abra os cartões de jogo virtuais em
  <https://accounts.nintendo.com/portal/vgcs>. A janela lê a lista assim que a
  página carrega (a própria página pede todos os cartões de uma vez).
- **Xbox, jogos comprados**, duas fontes (leia as duas):
  - a biblioteca do Xbox em
    <https://play.xbox.com/library?tab=fullLibrary&view=grid&catalog=owned>
    (Biblioteca → Meus jogos → De propriedade): o catálogo "owned" da conta;
  - o histórico de pedidos da conta Microsoft em
  <https://account.microsoft.com/billing/orders>. A janela lê os pedidos dos
  últimos 7 anos (compras no console, no PC e códigos resgatados; assinaturas,
  Game Pass e pedidos cancelados ficam de fora) e manda como loja Microsoft
  Store. Nome com "Windows"/"(PC)" vira PC; o resto, Xbox Series X|S. Jogos em
  disco não aparecem aí. O **Sincronizar** também grava o preço da última
  cobrança do Game Pass em **Assinaturas**.

  Cada página guarda a lista que leu (no `chrome.storage` da extensão). A
  janela mostra **"na conta e fora das compras"**: jogos da conta escolhida, na
  loja Xbox Store, que não estão em nenhuma das listas lidas. **Remover**
  (com confirmação) chama `POST /api/import/library/remove`: o jogo perde a
  conta e, se ficar sem conta e sem nada marcado por você (terminado,
  abandonado, backlog, instalado, observação), é apagado. Leia as duas fontes
  antes de remover; a janela avisa quando só uma foi lida. Cópias com
  modalidade "Game Pass" nunca entram nessa lista: quem cuida delas é o sync
  do Game Pass.
- **Game Pass:** ao sincronizar qualquer página do Xbox, a extensão pede à API
  `POST /api/sync/gamepass`, que atualiza o catálogo (página **Game Pass** do
  inventário, com a data de saída dos que estão saindo; os outros ficam TBD)
  e, com a assinatura ativa, põe os jogos do plano na coleção como "Game Pass".
- **Xbox, conquistas:** abra o seu perfil em <https://play.xbox.com> (avatar →
  Perfil, ou `play.xbox.com/user/<gamertag>`). A janela espera a lista de
  conquistas carregar (rola a página sozinha se precisar). **Sincronizar** manda
  as conquistas e o gamerscore para `POST /api/import/xbox-achievements` (lotes
  de 100; aparecem em /trofeus, aba Xbox) e o Game Pass ativo para
  **Assinaturas** (serviço "Xbox Game Pass", plano PC/Ultimate/Essential, com
  validade e renovação automática). Daqui não sai nenhum jogo comprado para a
  biblioteca: ter jogado não é ter comprado (os do Game Pass vêm do catálogo).

- **Ids da loja:** junto com cada jogo a extensão manda os ids dele na loja
  (PSN: CUSA/PPSA e produto; Xbox: produto da Microsoft Store, inclusive nas
  conquistas), que a API usa para ligar ao IGDB pelo id em vez do título.
  Jogos já cadastrados sem esses ids aparecem em "já cadastrados" até o
  próximo **Sincronizar**.

Na janela:

- **Conta no inventário:** a extensão tenta casar com o usuário logado; a escolha
  fica lembrada. "Nova conta…" cria a conta no inventário.
- A lista separa **novos**, **já cadastrados que ganham esta conta/console** e
  **já em dia**. Desmarque o que não quiser.
- Apps (Netflix, YouTube, Spotify…) ficam em "ignorados" e não são enviados.
- **Sincronizar** envia os marcados. Jogos existentes só ganham a conta, o console
  e a capa (se não tiverem). Terminado, abandonado, horas e observação não são
  tocados. Com o IGDB configurado, a busca de tempos roda em seguida.

## Como funciona

| Arquivo         | Papel |
|-----------------|-------|
| `hook.js`       | roda na página (world MAIN): observa as respostas JSON da PSN/Nintendo e busca as páginas seguintes com a sessão do site; no Xbox lê o cache do app |
| `sources.js`    | um adaptador por site: como achar a lista, o usuário logado e como mapear cada item (console, demo, free to play) |
| `panel.js`      | a janela (shadow DOM), comparação com o inventário e envio |
| `background.js` | chama a API do inventário (sem CORS) com a chave salva |
| `options.*`     | URL e chave da API |

A PSN usa a GraphQL `getPurchasedGameList` (hash fixo como reserva, mas a URL
que a própria página usa tem prioridade). A Nintendo usa a resposta da GraphQL `getVgcsVgcs`
(`wb.lp1.savanna.srv.nintendo.net/graphql`) que a página de cartões de jogo
virtuais faz: `apparentPlatform` `NX` vira Switch e `OUNCE` vira Switch 2.

O play.xbox.com busca os dados num worker, então não há resposta para observar:
o `hook.js` acha o `QueryClient` do React Query pela árvore do React e lê as
consultas `gameProgressFull` (todos os jogos com conquistas), `people/person`
(gamertag, gamerscore, avatar), `userTitleHistoryWithAchievementsProgress`
(aparelhos dos ~20 jogos recentes: `0` console, `4` PC) e `bulkEntitlements`
(`CFQ7TTC0KGQ8` = PC Game Pass, `CFQ7TTC0KHS0` = Ultimate). Plataforma das
conquistas: versão 1 → Xbox 360; jogado só no PC → PC; o resto → Xbox Series X|S.

O histórico de pedidos vem de `GET /billing/orders/list?period=SevenYears…`
(paginado por `continuationToken`), chamado com a sessão da página; do pedido só
saem título, tipo, produto, estado, preço e imagem (nada de endereço ou pagamento).
`isSubscription` vem `false` até nas assinaturas: o tipo (`itemTypeName`) é que vale.

Os links para as páginas ficam no popup da extensão (clique no ícone).
