/**
 * Dock de navegação (barra inferior) — porte para JS puro do componente "Dock" do fancy-ui
 * (https://github.com/RamaHerbin/fancy-ui, MIT, Copyright (c) 2025 RamaHerbin).
 *
 * Os ícones crescem numa curva de cosseno conforme o ponteiro se aproxima, uma poça de luz segue o
 * ponteiro pela prateleira de vidro e a borda acende perto dele. O visual vive em `style.css`
 * (seção "DOCK DE NAVEGAÇÃO"); aqui fica só o cálculo, para não depender de React nem de build.
 *
 * Markup esperado:
 *   <nav class="dock-shelf"> <span class="dock-deco">…</span> <div class="dock-icon">…</div> … </nav>
 */

/** Lado do ícone em repouso, em pixels. Precisa bater com `.dock-icon` no CSS. */
export const DOCK_TAMANHO_BASE = 40;

const CONSULTA_MOVIMENTO_REDUZIDO = '(prefers-reduced-motion: reduce)';
// `any-hover` (e não `hover`): `hover` só descreve o dispositivo PRIMÁRIO, então um notebook-tablet
// híbrido com toque como primário diria "sem hover" mesmo com mouse plugado.
const CONSULTA_SEM_HOVER = '(any-hover: none)';

/**
 * A curva de ampliação: um sino de cosseno, não uma reta. `magnificacao` cheia sob o ponteiro,
 * suavizando até zero em `distancia`, com topo e ombros planos — os vizinhos incham e assentam
 * em vez de formar uma tenda.
 */
export function tamanhoDoIcone(deslocamento, magnificacao, distancia) {
  if (!distancia || !magnificacao || !Number.isFinite(deslocamento)) return DOCK_TAMANHO_BASE;
  const t = Math.min(Math.max(Math.abs(deslocamento) / distancia, 0), 1);
  return DOCK_TAMANHO_BASE + magnificacao * 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * Liga o comportamento a uma prateleira. Devolve `destruir()`.
 * Ícones escondidos (`.hidden`, ex.: itens que dependem de permissão) são ignorados nas contas.
 */
export function iniciarDock(prateleira, { magnificacao = 60, distancia = 140 } = {}) {
  if (!prateleira) return () => {};

  const consultaMovimento = window.matchMedia(CONSULTA_MOVIMENTO_REDUZIDO);
  const consultaSemHover = window.matchMedia(CONSULTA_SEM_HOVER);

  // Ampliar: só com hover real e sem pedido de menos movimento. Rastrear é mais largo: sob
  // movimento reduzido o ponteiro ainda é seguido, para marcar o ícone sob ele (só o tamanho congela).
  const podeAmpliar = () => !consultaMovimento.matches && !consultaSemHover.matches;
  const podeRastrear = () => !consultaSemHover.matches;

  // No máximo um quadro em voo: cada evento sobrescreve o par pendente e o quadro aplica o último.
  // Sair do dock é só um `Infinity` pendente, então mover e sair no mesmo quadro nunca chegam fora de ordem.
  let quadro = 0;
  let pendente = { x: Infinity, y: Infinity };

  const icones = () => [...prateleira.querySelectorAll('.dock-icon')]
    .filter((icone) => icone.getClientRects().length > 0);

  function aplicar() {
    quadro = 0;
    const { x, y } = pendente;
    const dentro = Number.isFinite(x) && Number.isFinite(y);

    if (dentro) {
      const caixa = prateleira.getBoundingClientRect();
      prateleira.style.setProperty('--dock-x', `${x - caixa.left}px`);
      prateleira.style.setProperty('--dock-y', `${y - caixa.top}px`);
      prateleira.setAttribute('data-hover', '');
    } else {
      prateleira.removeAttribute('data-hover');
    }

    // Lê todas as caixas ANTES de escrever qualquer tamanho: sem layout thrashing e com o mesmo
    // resultado do original, que mede todos os ícones contra o layout do quadro anterior.
    const ampliar = podeAmpliar();
    const medidas = icones().map((icone) => {
      if (!dentro) return { icone, deslocamento: Infinity, metade: 0 };
      const caixa = icone.getBoundingClientRect();
      return { icone, deslocamento: x - caixa.x - caixa.width / 2, metade: caixa.width / 2 };
    });

    medidas.forEach(({ icone, deslocamento, metade }) => {
      const tamanho = ampliar ? tamanhoDoIcone(deslocamento, magnificacao, distancia) : DOCK_TAMANHO_BASE;
      icone.style.width = `${tamanho}px`;
      icone.style.height = `${tamanho}px`;
      // O ícone sob o ponteiro (dentro da própria meia-largura) ganha a bolinha e o rótulo.
      icone.toggleAttribute('data-dock-active', metade > 0 && Math.abs(deslocamento) <= metade);
    });
  }

  function enfileirar(x, y) {
    pendente = { x, y };
    if (!quadro) quadro = requestAnimationFrame(aplicar);
  }

  function aoMover(evento) {
    if (!podeRastrear()) return;
    // Toque sintetiza um `mousemove` igual ao de verdade: `pointerType` é o que separa os dois.
    // Ponteiros não primários (um segundo dedo) não têm o que mexer no ampliador.
    if (evento.pointerType === 'touch' || !evento.isPrimary) return;
    enfileirar(evento.clientX, evento.clientY);
  }

  // Sem filtro, de propósito: se a preferência mudar com o ponteiro dentro, a última posição
  // ficaria presa. Voltar a `Infinity` é o que devolve cada ícone ao tamanho de repouso.
  const aoSair = () => enfileirar(Infinity, Infinity);
  const aoMudarPreferencia = () => enfileirar(Infinity, Infinity);

  prateleira.addEventListener('pointermove', aoMover);
  prateleira.addEventListener('pointerleave', aoSair);
  consultaMovimento.addEventListener('change', aoMudarPreferencia);
  consultaSemHover.addEventListener('change', aoMudarPreferencia);

  return function destruir() {
    if (quadro) cancelAnimationFrame(quadro);
    quadro = 0;
    prateleira.removeEventListener('pointermove', aoMover);
    prateleira.removeEventListener('pointerleave', aoSair);
    consultaMovimento.removeEventListener('change', aoMudarPreferencia);
    consultaSemHover.removeEventListener('change', aoMudarPreferencia);
  };
}
