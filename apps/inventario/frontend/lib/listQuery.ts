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
