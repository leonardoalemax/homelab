// Guarda a última query string de cada listagem (ex.: /jogos?platform=PS5&view=capas)
// para que voltar do formulário ou clicar no menu reabra a lista com os mesmos filtros.
const key = (path: string) => `list-query:${path}`;

export function rememberListQuery(path: string, query: string) {
  try {
    if (query) sessionStorage.setItem(key(path), query);
    else sessionStorage.removeItem(key(path));
  } catch {
    // sessionStorage indisponível (modo privado etc.): só não lembra.
  }
}

export function listHref(path: string) {
  try {
    const q = sessionStorage.getItem(key(path));
    return q ? `${path}?${q}` : path;
  } catch {
    return path;
  }
}

// Coleção e backlog dividem o formulário de jogo (/jogos/[id]): ele volta
// para a última das duas que foi aberta.
const GAMES_LIST = "games-list";

export function rememberGamesList(path: string) {
  try {
    sessionStorage.setItem(GAMES_LIST, path);
  } catch {}
}

export function gamesListPath() {
  try {
    return sessionStorage.getItem(GAMES_LIST) ?? "/jogos";
  } catch {
    return "/jogos";
  }
}
