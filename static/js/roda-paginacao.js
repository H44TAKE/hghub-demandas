/**
 * Paginação em roda — porte para JS puro do "WheelPagination" (React + framer-motion).
 *
 * Mostra só uma janela de páginas ao redor da atual; a atual cresce (escala 1.3) com uma mola e a
 * janela desliza quando a página muda. A roda do mouse sobre o componente também troca de página.
 *
 * Equivalências com o original:
 *  - `animate={{ scale }}` com `type: "spring", stiffness: 300, damping: 25`  →  `animarMola()`: a MESMA
 *    equação da mola amortecida do framer-motion, amostrada em quadros-chave da Web Animations API.
 *  - `layout` (os números deslizando quando a janela anda)  →  técnica FLIP: mede onde cada número
 *    estava, deixa o DOM no lugar novo e anima só a diferença, também com a mola.
 *
 * Uso:
 *   const roda = criarRodaPaginacao(document.getElementById('minha-roda'), { visiveis: 7, aoMudar: (p) => … });
 *   roda.definir(totalDePaginas, paginaAtual);   // páginas em base 0, como no original
 * `aoMudar` só dispara em ação da pessoa (clique, seta, roda, teclado), nunca em `definir()`.
 */

const MOLA = { rigidez: 300, amortecimento: 25, massa: 1 }; // iguais ao original
const ESCALA_ATIVA = 1.3;
// Um clique de roda de mouse manda ~100 de deltaY; o trackpad manda dezenas de eventos pequenos por gesto.
// Somar até este limiar dá 1 página por clique de mouse e 1 por ~80px de deslize no trackpad (sem isto, voaria).
const LIMIAR_RODA = 80;
const PAUSA_RODA_MS = 250; // parou de girar: o que sobrou do gesto anterior não conta

const reduzirMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Mola amortecida ---------- */
// x(t) = e^(−ζω₀t) · (cos ωd·t + (ζω₀/ωd) · sin ωd·t), indo de 1 até 0 (subamortecida: passa um pouco e volta).
const OMEGA0 = Math.sqrt(MOLA.rigidez / MOLA.massa);
const ZETA = MOLA.amortecimento / (2 * Math.sqrt(MOLA.rigidez * MOLA.massa));
const OMEGA_D = OMEGA0 * Math.sqrt(1 - ZETA * ZETA);
// Quando o envelope cai abaixo de 0,5% o olho já não vê diferença: é a duração da animação.
const DURACAO_MS = Math.ceil((-Math.log(0.005) / (ZETA * OMEGA0)) * 1000);
const PASSOS = 32;
const CURVA = Array.from({ length: PASSOS + 1 }, (_, i) => {
  const t = (i / PASSOS) * (DURACAO_MS / 1000);
  return Math.exp(-ZETA * OMEGA0 * t) * (Math.cos(OMEGA_D * t) + ((ZETA * OMEGA0) / OMEGA_D) * Math.sin(OMEGA_D * t));
});
CURVA[PASSOS] = 0; // termina exatamente no destino

/** Anima `no` de `de` até `ate` na mola. `formatar(valor)` devolve o `transform` daquele valor. */
function animarMola(no, de, ate, formatar) {
  const quadros = CURVA.map((f, i) => ({ offset: i / PASSOS, transform: formatar(ate + (de - ate) * f) }));
  return no.animate(quadros, { duration: DURACAO_MS, easing: 'linear' });
}

/* ---------- Componente ---------- */
export function criarRodaPaginacao(raiz, { visiveis = 5, aoMudar } = {}) {
  if (!raiz) return null;

  raiz.classList.add('roda');
  raiz.innerHTML = `
    <button type="button" class="icon-btn roda__seta" data-roda="anterior" aria-label="Página anterior"><i class="ph ph-caret-left"></i></button>
    <div class="roda__lista"></div>
    <button type="button" class="icon-btn roda__seta" data-roda="proxima" aria-label="Próxima página"><i class="ph ph-caret-right"></i></button>`;
  raiz.setAttribute('role', 'navigation');
  raiz.setAttribute('aria-label', 'Paginação');

  const lista = raiz.querySelector('.roda__lista');
  const setaAnterior = raiz.querySelector('[data-roda="anterior"]');
  const setaProxima = raiz.querySelector('[data-roda="proxima"]');

  const itens = new Map(); // página (base 0) → { no, num, escala, anim, flip }
  let total = 0;
  let ativa = 0;
  let desenhou = false;
  let ultimaRoda = 0;
  let acumulado = 0;

  const limitar = (p) => Math.min(Math.max(p, 0), Math.max(total - 1, 0));

  // Janela de páginas visíveis ao redor da ativa, encostando nas pontas em vez de encolher (igual ao original).
  function paginasVisiveis() {
    const metade = Math.floor(visiveis / 2);
    let inicio = ativa - metade;
    let fim = ativa + metade;
    if (inicio < 0) { fim += -inicio; inicio = 0; }
    if (fim > total - 1) {
      inicio -= fim - (total - 1);
      fim = total - 1;
      if (inicio < 0) inicio = 0;
    }
    const paginas = [];
    for (let i = inicio; i <= fim; i++) paginas.push(i);
    return paginas;
  }

  function criarItem(pagina) {
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'roda__item';
    no.dataset.pagina = String(pagina);
    no.setAttribute('aria-label', `Página ${pagina + 1}`);
    const num = document.createElement('span');
    num.className = 'roda__num';
    num.textContent = String(pagina + 1);
    no.appendChild(num);
    const item = { no, num, escala: undefined, anim: null, flip: null };
    itens.set(pagina, item);
    return item;
  }

  function escalaAtual(num) {
    return new DOMMatrixReadOnly(getComputedStyle(num).transform).a; // 'none' vira a identidade (1)
  }

  function atualizarEstado(item, pagina, animar) {
    const ehAtiva = pagina === ativa;
    item.no.classList.toggle('is-ativa', ehAtiva);
    if (ehAtiva) item.no.setAttribute('aria-current', 'page');
    else item.no.removeAttribute('aria-current');

    const alvo = ehAtiva ? ESCALA_ATIVA : 1;
    if (item.escala === alvo) return;
    const de = item.escala === undefined ? alvo : escalaAtual(item.num);
    item.anim?.cancel();
    item.anim = null;
    item.num.style.transform = `scale(${alvo})`;
    item.escala = alvo;
    // Item recém-criado já nasce no tamanho certo (no original o `initial` é o próprio `animate`).
    if (animar && de !== alvo && !reduzirMovimento()) item.anim = animarMola(item.num, de, alvo, (v) => `scale(${v})`);
  }

  function desenhar(animar) {
    const paginas = paginasVisiveis();
    const flipar = animar && !reduzirMovimento();

    // FLIP — First: onde cada número está AGORA, na tela (inclui uma animação em curso).
    const antes = new Map();
    if (flipar) itens.forEach((item, p) => antes.set(p, item.no.getBoundingClientRect().left));
    itens.forEach((item) => { item.flip?.cancel(); item.flip = null; });

    // Sai quem deixou a janela (sem animação de saída, como no original).
    for (const [p, item] of itens) {
      if (!paginas.includes(p)) { item.anim?.cancel(); item.no.remove(); itens.delete(p); }
    }

    paginas.forEach((p, i) => {
      const item = itens.get(p) || criarItem(p);
      if (lista.children[i] !== item.no) lista.insertBefore(item.no, lista.children[i] || null);
      atualizarEstado(item, p, animar);
    });

    // Last + Invert + Play: a diferença entre onde estava e onde ficou vira o ponto de partida da mola.
    if (flipar) {
      paginas.forEach((p) => {
        const item = itens.get(p);
        const inicial = antes.get(p);
        if (inicial === undefined) return;
        const dx = inicial - item.no.getBoundingClientRect().left;
        if (Math.abs(dx) > 0.5) item.flip = animarMola(item.no, dx, 0, (v) => `translateX(${v}px)`);
      });
    }

    setaAnterior.disabled = ativa <= 0;
    setaProxima.disabled = ativa >= total - 1;
    desenhou = true;
  }

  /** Muda a página por ação da pessoa e avisa quem usa. */
  function ir(pagina) {
    const alvo = limitar(pagina);
    if (alvo === ativa) return;
    ativa = alvo;
    desenhar(true);
    aoMudar?.(ativa);
  }

  /** Sincroniza com quem manda no estado (nova busca, novo total...). Idempotente e sem `aoMudar`. */
  function definir(novoTotal, pagina = 0) {
    const t = Math.max(0, Math.floor(novoTotal) || 0);
    const alvo = Math.min(Math.max(pagina, 0), Math.max(t - 1, 0));
    if (t === total && alvo === ativa && desenhou) return;
    const totalMudou = t !== total;
    total = t;
    ativa = alvo;
    desenhar(desenhou && !totalMudou);
  }

  /* ---------- Eventos ---------- */
  function aoClicar(evento) {
    const seta = evento.target.closest('[data-roda]');
    if (seta) return ir(ativa + (seta.dataset.roda === 'anterior' ? -1 : 1));
    const item = evento.target.closest('.roda__item');
    if (item) ir(Number(item.dataset.pagina));
  }

  // `passive: false` é obrigatório para poder segurar a rolagem da página enquanto a roda gira aqui.
  function aoRolar(evento) {
    evento.preventDefault();
    const agora = performance.now();
    if (agora - ultimaRoda > PAUSA_RODA_MS) acumulado = 0;
    ultimaRoda = agora;
    // deltaMode 1 = linhas e 2 = páginas (Firefox/alguns drivers): leva tudo para pixels.
    acumulado += evento.deltaY * (evento.deltaMode === 1 ? 16 : evento.deltaMode === 2 ? 100 : 1);
    if (Math.abs(acumulado) < LIMIAR_RODA) return;
    const sentido = acumulado < 0 ? -1 : 1;
    acumulado = 0;
    ir(ativa + sentido);
  }

  function aoTeclar(evento) {
    if (evento.key === 'ArrowLeft') { evento.preventDefault(); ir(ativa - 1); }
    else if (evento.key === 'ArrowRight') { evento.preventDefault(); ir(ativa + 1); }
  }

  raiz.addEventListener('click', aoClicar);
  raiz.addEventListener('wheel', aoRolar, { passive: false });
  raiz.addEventListener('keydown', aoTeclar);

  function destruir() {
    raiz.removeEventListener('click', aoClicar);
    raiz.removeEventListener('wheel', aoRolar);
    raiz.removeEventListener('keydown', aoTeclar);
    itens.forEach((item) => { item.anim?.cancel(); item.flip?.cancel(); });
    itens.clear();
    raiz.innerHTML = '';
  }

  return { definir, destruir, get ativa() { return ativa; } };
}
