// Sem hooks: o layout (componente de servidor) importa daqui.
export const THEME_KEY = "inventario-theme";

/**
 * Roda no <head> antes da pintura para a página já abrir no tema salvo
 * (sem piscar o claro antes do escuro). Claro é o padrão.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");document.documentElement.dataset.theme=t==="dark"?"dark":"light"}catch(e){}`;
