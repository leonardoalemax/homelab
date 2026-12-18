# Extensão do Chrome: sync PSN / Nintendo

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
| `hook.js`       | roda na página (world MAIN): observa as respostas JSON da PSN/Nintendo e busca as páginas seguintes com a sessão do site |
| `sources.js`    | um adaptador por site: como achar a lista, o usuário logado e como mapear cada item (console, demo, free to play) |
| `panel.js`      | a janela (shadow DOM), comparação com o inventário e envio |
| `background.js` | chama a API do inventário (sem CORS) com a chave salva |
| `options.*`     | URL e chave da API |

A PSN usa a GraphQL `getPurchasedGameList` (hash fixo como reserva, mas a URL
que a própria página usa tem prioridade). A Nintendo usa a resposta da GraphQL `getVgcsVgcs`
(`wb.lp1.savanna.srv.nintendo.net/graphql`) que a página de cartões de jogo
virtuais faz: `apparentPlatform` `NX` vira Switch e `OUNCE` vira Switch 2.

Os links para as duas páginas ficam no popup da extensão (clique no ícone).
