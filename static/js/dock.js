/**
 * Dock de navegação: porte para JS puro do "Animated Dock" (HextaUI, Preet Suthar, MIT).
 * Cada círculo cresce de 40 até 80px conforme o ponteiro chega perto (linear até 150px),
 * seguindo o tamanho com uma mola. O visual vive em style.css.
 */
export const DOCK_TAMANHO_BASE = 40;
const AUMENTO = 40;
const DISTANCIA = 150;
const MOLA = { massa: 0.1, rigidez: 150, amortecimento: 12 };

export function tamanhoDoIcone(deslocamento) {
  if (!Number.isFinite(deslocamento)) return DOCK_TAMANHO_BASE;
  return DOCK_TAMANHO_BASE + AUMENTO * Math.max(0, 1 - Math.abs(deslocamento) / DISTANCIA);
}

export function iniciarDock(prateleira) {
  if (!prateleira) return () => {};
  const menosMovimento = window.matchMedia('(prefers-reduced-motion: reduce)');
  const molas = new WeakMap(); // ícone -> {tamanho, velocidade}
  let ponteiro = Infinity;
  let quadro = 0;
  let antes = 0;

  const icones = () => [...prateleira.querySelectorAll('.dock-icon')].filter((i) => i.getClientRects().length > 0);

  function animar(agora) {
    const dt = Math.min((agora - (antes || agora - 16)) / 1000, 0.032);
    antes = agora;
    let mexendo = false;

    const medidas = icones().map((icone) => {
      const caixa = icone.getBoundingClientRect();
      return { icone, deslocamento: ponteiro - caixa.x - caixa.width / 2, metade: caixa.width / 2 };
    });

    medidas.forEach(({ icone, deslocamento, metade }) => {
      const alvo = menosMovimento.matches ? DOCK_TAMANHO_BASE : tamanhoDoIcone(deslocamento);
      const mola = molas.get(icone) || { tamanho: DOCK_TAMANHO_BASE, velocidade: 0 };
      molas.set(icone, mola);
      // passos curtos: com massa baixa a integração diverge num quadro inteiro
      for (let i = 0; i < 4; i += 1) {
        const forca = MOLA.rigidez * (alvo - mola.tamanho) - MOLA.amortecimento * mola.velocidade;
        mola.velocidade += (forca / MOLA.massa) * (dt / 4);
        mola.tamanho += mola.velocidade * (dt / 4);
      }
      if (Math.abs(alvo - mola.tamanho) < 0.2 && Math.abs(mola.velocidade) < 2) {
        mola.tamanho = alvo;
        mola.velocidade = 0;
      } else {
        mexendo = true;
      }
      icone.style.width = `${mola.tamanho}px`;
      icone.style.height = `${mola.tamanho}px`;
      icone.toggleAttribute('data-dock-active', Math.abs(deslocamento) <= metade);
    });

    quadro = mexendo ? requestAnimationFrame(animar) : 0;
    if (!quadro) antes = 0;
  }

  function seguir(x) {
    ponteiro = x;
    if (!quadro) quadro = requestAnimationFrame(animar);
  }
  const aoMover = (e) => { if (e.pointerType !== 'touch') seguir(e.clientX); };
  const aoSair = () => seguir(Infinity);

  prateleira.addEventListener('pointermove', aoMover);
  prateleira.addEventListener('pointerleave', aoSair);

  return function destruir() {
    cancelAnimationFrame(quadro);
    prateleira.removeEventListener('pointermove', aoMover);
    prateleira.removeEventListener('pointerleave', aoSair);
  };
}
