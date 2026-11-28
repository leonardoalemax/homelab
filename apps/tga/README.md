# TGA — bolão do The Game Awards 2026

Três peças, um app:

| Peça | Tecnologia | Porta no host | Pasta |
|---|---|---|---|
| Front | Next.js 16 (App Router) | 3100 | `web/` |
| BFF / API | Go (net/http + pgx) | 3101 | `bff/` |
| Banco | Postgres do homelab (`postgres`), banco `tga` | — | — |

Compose: [`services/apps/tga.yml`](../../services/apps/tga.yml) · Proxy: `tga.<domínio>` →
[`tga.conf.template`](../../services/infra/nginx/templates/tga.conf.template) (`/api/*` vai para o BFF, o resto para o front).

Duas áreas: **Bolão** (`/bolao`) e **Bingo** (`/bingo`).

## Como funciona

- **Convite por pessoa.** No admin você cadastra a pessoa pelo **nome**; o convite (`XXXX-XXXX`) nasce junto e a
  mensagem para chamá-la já vai para a área de transferência, com o link `…/entrar?codigo=XXXX-XXXX`. Ao abrir o link,
  a pessoa é cumprimentada pelo nome, escolhe o **username** e a **senha** e entra. O username pode ser trocado depois
  em `/perfil`. Depois disso o login é por username + senha.
- **Senha:** trafega por TLS (Cloudflare → nginx) e é gravada apenas como hash **bcrypt** (custo 12).
  Sessão em cookie `HttpOnly` + `SameSite=Lax`; rate limit de 10 tentativas / 10 min por IP no login/redeem.
- **Palpites:** por categoria, 1 indicado **do coração** (1 ponto) e 1 que **vai ganhar** (2 pontos). Podem ser o mesmo.
- **Peso por categoria:** os pontos da categoria são multiplicados pelo peso (1 a 5). O **Game of the Year vale ×2**
  (configurável em Admin → Bolão → Categorias). Pontuação máxima = soma dos pesos × 3.
- **Trava automática:** os palpites travam **assim que o primeiro vencedor é definido** no admin (e também se você clicar em
  "Encerrar votações"). Limpar o vencedor depois não reabre sozinho; "Reabrir votações" só funciona sem nenhum vencedor definido.
- **Ranking** público em `/bolao/ranking`. Desempate: mais acertos de "vai ganhar".
- **Admin** em `/admin`: **Usuários** (convidar pessoas, editar o modelo da mensagem de convite, copiar a mensagem,
  gerar novo código, renomear, excluir) e a subárea **Bolão** (Vencedores e Categorias).
- **Mensagem de convite:** um modelo único, editável, com as tags `<name>` (nome), `<code>` (código) e `<link>`
  (link de entrada já com o código). Cada pessoa pendente tem um colapse com a mensagem pronta e o botão de copiar.

## Rotas do front

| Rota | O que é |
|---|---|
| `/resultados` | Página pública em duas abas. **Bolão:** classificação dos jogadores. **❤️ Coração:** quem está na frente no voto do coração em cada categoria (só contagens). **Bingo:** lista as cartelas que fecharam bingo (na ordem em que aconteceram, sem pontuação nem desempate) com o botão **ver cartela**; cartelas sem bingo nunca são expostas |
| `/bolao` → `/bolao/palpites` | Área do bolão: **Meus palpites**, **Ranking** (`/bolao/ranking`, público) e **Regras** (`/bolao/regras`, público) |
| `/bingo` → `/bingo/cartelas` | Área do bingo: **Minhas cartelas** (pedir cartela, ver marcações ao vivo) e **Regras** (`/bingo/regras`, público) |
| `/entrar` | Entrada com convite (`?codigo=`) ou login |
| `/perfil` | Trocar o próprio username |
| `/admin` | Admin → **Usuários** (vale para o site todo) |
| `/admin/bingo` → `/admin/bingo/eventos` | Admin → **Bingo**: **Eventos** (cadastrar e marcar o que aconteceu), **Cartelas** (gerar, confirmar pagamento), **Bingos** (avisos) e **Configurações** |
| `/admin/bolao` → `/admin/bolao/vencedores` | Admin → **Bolão**: **Vencedores** (e encerrar votações) e **Categorias** (`/admin/bolao/categorias`) |

As 30 categorias e 155 indicados do TGA 2026 vêm de [`bff/seed/tga2026.json`](bff/seed/tga2026.json)
(fonte: Game Informer, 17/11/2026) e só são importados quando o banco não tem categorias. Os nomes estão em inglês,
como publicados.

## Bingo

- **Eventos:** o admin cadastra coisas que podem acontecer na premiação (um por linha, com descrição opcional depois de ` | `, que vira tooltip na casa da cartela, e **ícone** opcional do Font Awesome escolhido em *editar*, que aparece na casa;  mínimo de 24, de preferência bem
  mais). Marca cada uma como "aconteceu" durante a transmissão.
- **Cartelas:** 24 eventos sorteados em uma grade 5×5; a casa do meio é o coringa **TGA 2026**, sempre marcada. Cada cartela tem um **uuid** (mostrado como `Cartela #<uuid>`, buscável no admin). O admin pode gerar cartelas para alguém (já pagas ou não) e o
  usuário pode **solicitar** a dele em `/bingo/cartelas`.
- **Pagamento:** a cartela pedida pelo usuário nasce **aguardando pagamento**: já está gerada, mas **o conteúdo fica
  escondido** (para ninguém pedir várias e pagar só a melhor) e ela não concorre. Quando você marca como **paga** no
  admin, ela fica ativa e aparece. Cada pessoa pode ter até 5 cartelas aguardando pagamento.
- **Marcação automática:** marcar um evento no painel marca todas as cartelas ativas que o têm. A tela do usuário se
  atualiza sozinha a cada 10 s.
- **Bingo:** fechar uma linha ou coluna (diagonais não contam) ou a cartela inteira. Cada cartela avisa **uma vez por tipo de
  linha**; desmarcar e marcar de novo não repete. Ativar uma cartela que já nasce com linha fechada também avisa.
- **Aviso:** configure `TGA_NOTIFY_URL` (webhook do Discord ou tópico do [ntfy](https://ntfy.sh)). A aba **Bingos** tem o
  histórico e um botão de aviso de teste.
- **Prazo:** os pedidos de cartela fecham sozinhos quando o primeiro evento é marcado (ou antes, se você desligar em
  Configurações).
- **Instruções de pagamento:** texto livre (PIX, valor…) em Admin → Bingo → Configurações, mostrado a quem pede cartela.

## Subir no servidor

1. No `.env` do servidor:
   ```
   TGA_ADMIN_USERNAME=admin
   TGA_ADMIN_PASSWORD=<senha forte>
   TGA_NOTIFY_URL=<webhook do Discord ou https://ntfy.sh/seu-topico>   # aviso de bingo (opcional)
   ```
   A conta admin é criada na primeira subida (e não é sobrescrita depois).
2. ```bash
   docker compose up -d --build tga-bff tga-web nginx
   ```
3. O BFF cria o banco `tga` sozinho se ele não existir (o `init.sql` do Postgres só roda na primeira
   inicialização do volume) e roda as migrações ao iniciar.
4. DNS: criar `tga.<domínio>` no Cloudflare, se não houver wildcard.

## Desenvolvimento local

```bash
# Postgres de teste
docker run -d --name tga-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:14

# BFF
cd bff
TGA_DATABASE_URL='postgres://postgres:postgres@localhost:5432/tga?sslmode=disable' \
TGA_ADMIN_USERNAME=admin TGA_ADMIN_PASSWORD=admin-pass-123 TGA_COOKIE_SECURE=false \
go run .

# Front (o Next faz o papel do nginx e encaminha /api para o BFF)
cd web && npm install
TGA_BFF_URL=http://localhost:8080 npm run dev
```

## Variáveis do BFF

| Variável | Padrão | Descrição |
|---|---|---|
| `TGA_DATABASE_URL` | `postgres://postgres:postgres@postgres:5432/tga?sslmode=disable` | Conexão com o Postgres |
| `TGA_ADMIN_USERNAME` / `TGA_ADMIN_PASSWORD` | — | Conta admin criada se não existir |
| `TGA_NOTIFY_URL` | — | Destino do aviso de bingo (Discord ou ntfy) |
| `TGA_COOKIE_SECURE` | `true` | Cookie `Secure`; use `false` só em HTTP local |
| `PORT` | `8080` | Porta interna |

## API (resumo)

Público: `GET /api/auth/invite?code=`, `POST /api/auth/redeem`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/ranking`, `GET /api/results` (bolão, cartelas com bingo e voto do coração por categoria), `GET /api/bingo/events` (todos os eventos, com descrição/ícone e se já aconteceram, usado nas regras do bingo).
Logado: `GET /api/me`, `PUT /api/me/username`, `GET /api/bolao`, `PUT /api/bolao/picks/{categoriaId}`.
Bingo (logado): `GET/POST /api/bingo/cards`, `DELETE /api/bingo/cards/{id}` (o próprio usuário cancela só cartela pendente; ativa exige o admin). Admin: `/api/admin/bingo/{events,cards,alerts,settings,notify-test}`.
Admin: `/api/admin/users` (criar, renomear, novo código, excluir), `/api/admin/invite-template`, `/api/admin/bolao/lock`,
`/api/admin/categories` (inclui `{id}/winner` e `{id}/weight`), `/api/admin/nominees`.

## Exportar cartela em PDF

Cartelas **ativas** têm o botão **Exportar PDF** (na página do usuário e, para o admin, na linha aberta em *ver*). Ele monta uma folha
A4 própria (`web/components/PrintCard.tsx`, estilos `.print-sheet` no `globals.css`) e abre o diálogo de impressão do navegador:
imprima ou escolha *Salvar como PDF*. A folha sai sem marcações, com uma caixinha em cada casa para marcar a lápis, o coringa no meio
e as descrições dos eventos como notas de rodapé numeradas. O nome sugerido do arquivo é `Cartela <uuid>`.

## Ícones (Font Awesome)

O pacote `@fortawesome/fontawesome-free` é servido pelo próprio app (sem CDN). O seletor do admin lê `web/lib/fa-icons.json`, gerado por
`python3 web/scripts/gen-fa-icons.py` (rode de novo ao atualizar a versão do pacote). O ícone é guardado como `estilo:nome`
(ex.: `solid:trophy`, `brands:playstation`) em `bingo_events.icon`.
