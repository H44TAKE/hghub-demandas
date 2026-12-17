/**
 * Pesquisa "Spotlight" — porte do `apple-spotlight.tsx` (framer-motion) para JS puro. O CSS está em style.css
 * (seção "Spotlight"). Dois pedaços:
 *
 *  1) `iniciarSpotlight()` — a pesquisa global (Ctrl+K ou o botão da barra do topo). Uma pílula com a lupa, o texto
 *     de apoio que troca com desfoque/deslize e, ao digitar, a lista de resultados presa embaixo. Com a barra vazia,
 *     passar o mouse nela estica, "grudento" (filtro SVG gooey), uma fileira de círculos de atalho para as telas.
 *     Passar o mouse num resultado (ou navegar pelas setas) mostra o nome dele no lugar do texto de apoio.
 *  2) `melhorarBarraDePesquisa(input)` — dá o mesmo desenho (pílula, lupa, texto de apoio animado) às barras de
 *     filtro que já existem nas telas, sem trocar o <input>: os ids e os ouvintes continuam valendo.
 *
 * Adaptações para o app: os "atalhos" são as telas da dock (em vez de links externos), os resultados são demandas,
 * projetos, pastas e telas (em vez de apps do Mac), a abertura vem do topo da tela (a lista cresce para baixo sem
 * a pílula pular) e as cores são as do tema.
 */

import { state, el, qsa, escapar, normalizar, todasAsTarefas, dataBR } from './state.js';

const LIMITE_RESULTADOS = 30;
const TEXTO_PADRAO = 'Pesquisar';
const ICONE = { demanda: 'ph-check-square', projeto: 'ph-stack', pasta: 'ph-folder', pagina: 'ph-arrow-bend-down-right' };

/* ---------------------------------------------------------------------------------------------------------------
   Texto de apoio animado (o <p> troca com desfoque + deslize, como o SpotlightPlaceholder do original)
--------------------------------------------------------------------------------------------------------------- */
const ENTRA = [
  { opacity: 0, transform: 'translateY(10px)', filter: 'blur(5px)' },
  { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
];
const SAI = [
  { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
  { opacity: 0, transform: 'translateY(-10px)', filter: 'blur(5px)' },
];
const OPCOES_ANIM = { duration: 200, easing: 'ease-out', fill: 'both' };
const reduzir = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------------------------------------------------------
   Dica: o que cada círculo faz, num balão que aparece embaixo dele ao passar o mouse (ou focar).
   Fica no <body>, fora do elemento com o filtro "gooey" (senão o filtro deformaria o texto).
--------------------------------------------------------------------------------------------------------------- */
let dica = null;
function mostrarDica(botao, texto) {
  if (!botao || !texto) return;
  if (!dica) {
    dica = document.createElement('div');
    dica.className = 'spot-dica';
    dica.setAttribute('role', 'tooltip');
    document.body.appendChild(dica);
  }
  dica.textContent = texto;
  const r = botao.getBoundingClientRect();
  const w = dica.offsetWidth;
  const h = dica.offsetHeight;
  const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
  let y = r.bottom + 10;
  if (y + h > window.innerHeight - 8) y = r.top - h - 10; // sem espaço embaixo: vai para cima
  dica.style.left = `${Math.round(x)}px`;
  dica.style.top = `${Math.round(y)}px`;
  dica.classList.add('is-visivel');
}

function esconderDica() { dica?.classList.remove('is-visivel'); }

/** Mostra `texto` no `caixa`, animando a troca. `visivel=false` esconde (a pessoa já digitou algo). */
function criarTextoDeApoio(caixa) {
  let atual = null;
  let textoAtual = null;

  function remover(no) {
    if (reduzir()) { no.remove(); return; }
    no.getAnimations().forEach((a) => a.cancel());
    no.animate(SAI, OPCOES_ANIM).finished.then(() => no.remove(), () => no.remove());
  }

  return {
    /** Tira o texto na hora e o recoloca animando (a barra acabou de aparecer na tela). */
    reiniciar(texto) {
      if (atual) { atual.remove(); atual = null; textoAtual = null; }
      this.definir(texto, true);
    },
    definir(texto, visivel = true) {
      if (!visivel || !texto) {
        if (atual) { remover(atual); atual = null; textoAtual = null; }
        return;
      }
      if (atual && textoAtual === texto) return;
      if (atual) remover(atual);
      const no = document.createElement('p');
      no.className = 'spot-ph__texto';
      no.textContent = texto;
      caixa.appendChild(no);
      if (!reduzir()) no.animate(ENTRA, OPCOES_ANIM);
      atual = no;
      textoAtual = texto;
    },
  };
}

/* ---------------------------------------------------------------------------------------------------------------
   2) Barras de pesquisa das telas — o mesmo componente, com TODAS as animações, em cima do <input> que já existe
   (ids e ouvintes de main.js continuam valendo):
     · o texto de apoio troca com desfoque/deslize (ao passar o mouse num atalho ou num resultado);
     · com a barra vazia, passar o mouse estica, "grudento" (filtro gooey), uma fileira de círculos: as telas do app;
     · ao digitar (nas barras com `sugestoes`) abre a lista de resultados — demandas, projetos, pastas e telas —
       com entrada escalonada, destaque por mouse/setas e prévia do nome no lugar do texto;
     · a barra "pousa" (desfoque + subida) toda vez que a tela dela aparece.
--------------------------------------------------------------------------------------------------------------- */
const FILTRO_BARRA = `
<svg width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute">
  <filter id="spot-blob-bar" x="-10%" y="-40%" width="120%" height="180%">
    <feGaussianBlur stdDeviation="6" in="SourceGraphic"/>
    <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -9" result="blob"/>
    <feBlend in="SourceGraphic" in2="blob"/>
  </filter>
</svg>`;

const PASSO_ATALHO_BARRA = 52; // 44 do círculo + 8 de folga

function garantirFiltroDaBarra() {
  if (document.getElementById('spot-blob-bar')) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = FILTRO_BARRA;
  document.body.appendChild(tmp.firstElementChild);
}


/**
 * @param {HTMLInputElement} input
 * @param {{atalhos?: Array<{rotulo: string, icone: string, ativo?: () => boolean, acionar: () => void}>, sugestoes?: boolean}} [opcoes]
 *   atalhos   — círculos que saem da barra ao passar o mouse com ela vazia. São FILTROS e AÇÕES da própria tela
 *               (`ativo()` acende o círculo quando o filtro está ligado; `acionar()` liga/desliga ou executa).
 *               Saem para dentro da própria linha da barra (a pílula encolhe), nunca por cima de outros controles.
 *   sugestoes — lista de resultados ao digitar (demandas, projetos, pastas, telas)
 */
export function melhorarBarraDePesquisa(input, { atalhos = [], sugestoes = false } = {}) {
  if (!input || input.dataset.spotlight === '1') return;
  const caixa = input.closest('.input-icon');
  if (!caixa) return;
  input.dataset.spotlight = '1';
  garantirFiltroDaBarra();
  caixa.classList.add('spot-bar');

  const noModal = Boolean(input.closest('.modal'));
  const listaAtalhos = noModal || !Array.isArray(atalhos) ? [] : atalhos;
  const comAtalhos = listaAtalhos.length > 0;
  const comLista = sugestoes && !noModal;

  const texto = (input.getAttribute('placeholder') || '').trim() || input.getAttribute('aria-label') || TEXTO_PADRAO;
  if (!input.getAttribute('aria-label')) input.setAttribute('aria-label', texto);
  input.setAttribute('placeholder', ' ');

  // O "campo" (lupa + input + texto de apoio) é a pílula; os círculos são irmãos dele na mesma linha.
  const campo = document.createElement('div');
  campo.className = 'spot-bar__campo';
  const lupa = caixa.querySelector(':scope > i');
  input.before(campo);
  if (lupa) campo.appendChild(lupa);
  campo.appendChild(input);
  const caixaPh = document.createElement('div');
  caixaPh.className = 'spot-bar__ph';
  caixaPh.setAttribute('aria-hidden', 'true');
  campo.appendChild(caixaPh);
  const apoio = criarTextoDeApoio(caixaPh);
  apoio.definir(texto, true);

  /* ---- círculos de atalho (filtros e ações da tela) ---- */
  let fileira = null;
  let atalhosAbertos = false;
  let temporizador;
  let listaAberta = false;
  let programatico = false; // o valor foi posto por um círculo, não digitado

  const botoesAtalho = () => qsa('.spot-bar__atalho', fileira);
  const rotuloAtalho = (a) => (a.ativo?.() ? `${a.rotulo} · ligado` : a.rotulo);
  function pintarAtalhos() {
    botoesAtalho().forEach((b, i) => {
      const ligado = Boolean(listaAtalhos[i].ativo?.());
      b.classList.toggle('is-on', ligado);
      b.setAttribute('aria-pressed', String(ligado));
    });
  }

  if (comAtalhos) {
    fileira = document.createElement('div');
    fileira.className = 'spot-bar__atalhos';
    fileira.setAttribute('role', 'group');
    fileira.setAttribute('aria-label', 'Atalhos');
    fileira.innerHTML = listaAtalhos.map((a, i) => `
      <button type="button" class="spot-bar__atalho" data-i="${i}" tabindex="-1" aria-label="${escapar(a.rotulo)}"><i class="ph ${escapar(a.icone)}"></i></button>`).join('');
    campo.after(fileira);

    const mostrarRotulo = (b) => {
      if (!b) { apoio.definir(texto, true); esconderDica(); return; }
      const rotulo = rotuloAtalho(listaAtalhos[Number(b.dataset.i)]);
      apoio.definir(rotulo, true);
      mostrarDica(b, rotulo);
    };
    fileira.addEventListener('mouseover', (e) => mostrarRotulo(e.target.closest('.spot-bar__atalho')));
    fileira.addEventListener('focusin', (e) => mostrarRotulo(e.target.closest('.spot-bar__atalho')));
    fileira.addEventListener('mouseleave', () => mostrarRotulo(null));
    fileira.addEventListener('click', (e) => {
      const b = e.target.closest('.spot-bar__atalho');
      if (!b) return;
      const a = listaAtalhos[Number(b.dataset.i)];
      programatico = true;
      try { a.acionar(); } finally { programatico = false; }
      pintarAtalhos();
      mostrarRotulo(b); // o balão já mostra o novo estado ("· ligado")
    });
  }

  function abrirAtalhos() {
    if (!fileira || atalhosAbertos || listaAberta || (input.value && !programatico && !listaAtalhos.some((a) => a.ativo?.()))) return;
    clearTimeout(temporizador);
    atalhosAbertos = true;
    pintarAtalhos();
    caixa.classList.add('is-gooey', 'is-aberto');
    fileira.style.width = `${listaAtalhos.length * PASSO_ATALHO_BARRA}px`;
    animarAtalhos(botoesAtalho(), true, PASSO_ATALHO_BARRA);
  }

  function fecharAtalhos() {
    if (!fileira || !atalhosAbertos) return;
    atalhosAbertos = false;
    esconderDica();
    fileira.style.width = '0px';
    animarAtalhos(botoesAtalho(), false, PASSO_ATALHO_BARRA);
    apoio.definir(texto, true);
    temporizador = setTimeout(() => {
      if (!atalhosAbertos) caixa.classList.remove('is-gooey', 'is-aberto');
    }, 700);
  }

  if (comAtalhos) {
    caixa.addEventListener('mouseenter', abrirAtalhos);
    caixa.addEventListener('mouseleave', fecharAtalhos);
  }

  /* ---- lista de resultados ---- */
  let lista = null;
  let itens = [];
  let ativo = null;

  function fecharLista() {
    if (!lista || !listaAberta) return;
    listaAberta = false;
    ativo = null;
    lista.classList.add('hidden');
    caixa.classList.remove('lista-aberta', 'is-previa');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    apoio.definir(texto, true);
  }

  function marcar() {
    qsa('.spot__item', lista).forEach((b) => {
      const e = Number(b.dataset.i) === ativo;
      b.classList.toggle('is-ativo', e);
      b.setAttribute('aria-selected', String(e));
      if (e) b.scrollIntoView({ block: 'nearest' });
    });
    const previa = ativo !== null ? itens[ativo] : null;
    caixa.classList.toggle('is-previa', Boolean(previa));
    apoio.definir(previa ? previa.rotulo : texto, true);
    if (previa) input.setAttribute('aria-activedescendant', `${input.id}-op-${ativo}`); else input.removeAttribute('aria-activedescendant');
  }

  function atualizarLista() {
    const consulta = input.value.trim();
    if (!consulta) { fecharLista(); return; }
    paginas = lerPaginas();
    itens = buscarItens(consulta, 8);
    ativo = null;
    lista.innerHTML = itens.length
      ? itens.map((r, i) => `
        <button type="button" class="spot__item" role="option" id="${input.id}-op-${i}" data-i="${i}" tabindex="-1" style="animation-delay:${i * 35}ms">
          <span class="spot__icone"><i class="ph ${ICONE[r.tipo]}"></i></span>
          <span class="spot__texto"><span class="spot__rotulo">${escapar(r.rotulo)}</span><span class="spot__descricao">${escapar(r.descricao)}</span></span>
          <i class="ph ph-caret-right spot__seta" aria-hidden="true"></i>
        </button>`).join('')
      : '<p class="spot__vazio">Nada encontrado para essa pesquisa.</p>';
    if (!listaAberta) {
      listaAberta = true;
      lista.classList.remove('hidden');
      caixa.classList.add('lista-aberta');
      input.setAttribute('aria-expanded', 'true');
      if (!reduzir()) {
        lista.animate([
          { opacity: 0, transform: 'translateY(-8px) scale(0.98)', filter: 'blur(6px)' },
          { opacity: 1, transform: 'none', filter: 'blur(0)' },
        ], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1.05)' });
      }
    }
    caixa.classList.remove('is-previa');
    apoio.definir(texto, true);
  }

  if (comLista) {
    if (!input.id) input.id = `spot-bar-${Math.random().toString(36).slice(2, 7)}`;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    lista = document.createElement('div');
    lista.className = 'spot-bar__sugestoes hidden';
    lista.setAttribute('role', 'listbox');
    caixa.appendChild(lista);

    lista.addEventListener('mousedown', (e) => e.preventDefault()); // o foco fica na barra
    lista.addEventListener('mouseover', (e) => {
      const b = e.target.closest('.spot__item');
      if (!b) return;
      ativo = Number(b.dataset.i);
      marcar();
    });
    lista.addEventListener('mouseleave', () => { ativo = null; marcar(); });
    lista.addEventListener('click', (e) => {
      const b = e.target.closest('.spot__item');
      if (!b) return;
      const item = itens[Number(b.dataset.i)];
      fecharLista();
      executarItem(item);
    });
    input.addEventListener('focus', () => { if (input.value.trim()) atualizarLista(); });
    input.addEventListener('blur', () => setTimeout(fecharLista, 120));
    input.addEventListener('keydown', (e) => {
      if (!listaAberta) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharLista(); return; }
      if (!itens.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = itens.length;
        ativo = ativo === null ? (e.key === 'ArrowDown' ? 0 : n - 1) : (ativo + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        marcar();
      } else if (e.key === 'Enter' && ativo !== null) {
        e.preventDefault();
        const item = itens[ativo];
        fecharLista();
        executarItem(item);
      }
    });
  }

  input.addEventListener('input', () => {
    if (programatico) return;
    if (input.value) fecharAtalhos();
    if (comLista) atualizarLista();
  });

  /* ---- entrada: a barra pousa (e o texto de apoio reaparece) sempre que a tela dela fica visível ---- */
  if ('IntersectionObserver' in window) {
    let visivel = false;
    new IntersectionObserver(([e]) => {
      const agora = e.isIntersecting;
      if (agora && !visivel && !reduzir()) {
        caixa.animate([
          { opacity: 0, transform: 'translateY(10px) scale(0.96)', filter: 'blur(6px)' },
          { opacity: 1, transform: 'none', filter: 'blur(0)' },
        ], { duration: 560, easing: 'cubic-bezier(.2,.9,.25,1.05)' });
        apoio.reiniciar(texto);
      }
      visivel = agora;
    }).observe(caixa);
  }
}

/* ---------------------------------------------------------------------------------------------------------------
   1) Pesquisa global
--------------------------------------------------------------------------------------------------------------- */
let raiz = null;
let aberto = false;
let ganchos = {};
let consulta = '';
let resultados = [];
let ativo = null; // índice do resultado em destaque (mouse ou setas)
let atalhoAtivo = null;
let paginas = [];
let atalhosGlobais = []; // ações rápidas (nova demanda, minhas demandas, atrasadas...) — vêm de main.js
let sobre = false; // mouse sobre a fileira
let tecladoMostraAtalhos = false;
let apoio = null;
let refs = {};

const FILTRO_GOOEY = `
<svg width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute">
  <filter id="spot-blob">
    <feGaussianBlur stdDeviation="10" in="SourceGraphic"/>
    <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -9" result="blob"/>
    <feBlend in="SourceGraphic" in2="blob"/>
  </filter>
</svg>`;

function lerPaginas() {
  return qsa('.dock-tile[data-view]').filter((b) => !b.closest('.hidden')).map((b) => ({
    chave: b.dataset.view,
    rotulo: b.getAttribute('aria-label') || b.dataset.view,
    icone: [...(b.querySelector('i')?.classList || [])].filter((c) => c.startsWith('ph')).join(' ') || 'ph ph-arrow-right',
  }));
}

function montar() {
  raiz = document.createElement('div');
  raiz.className = 'spot hidden';
  raiz.setAttribute('role', 'dialog');
  raiz.setAttribute('aria-modal', 'true');
  raiz.setAttribute('aria-label', 'Pesquisar');
  raiz.innerHTML = `
    ${FILTRO_GOOEY}
    <div class="spot__palco">
      <div class="spot__linha">
        <div class="spot__caixa">
          <div class="spot__entrada">
            <i class="ph ph-magnifying-glass spot__lupa" aria-hidden="true"></i>
            <div class="spot__campo">
              <div class="spot-ph" aria-hidden="true"></div>
              <input type="text" class="spot__input" autocomplete="off" spellcheck="false" role="combobox"
                     aria-expanded="false" aria-autocomplete="list" aria-controls="spot-resultados" aria-label="Pesquisar no sistema">
            </div>
          </div>
          <div class="spot__resultados hidden" id="spot-resultados" role="listbox"></div>
        </div>
        <div class="spot__atalhos" role="group" aria-label="Ir para"></div>
      </div>
    </div>`;
  document.body.appendChild(raiz);

  refs = {
    palco: raiz.querySelector('.spot__palco'),
    linha: raiz.querySelector('.spot__linha'),
    input: raiz.querySelector('.spot__input'),
    resultados: raiz.querySelector('.spot__resultados'),
    atalhos: raiz.querySelector('.spot__atalhos'),
  };
  apoio = criarTextoDeApoio(raiz.querySelector('.spot-ph'));

  raiz.addEventListener('mousedown', (e) => { if (e.target === raiz || e.target === refs.palco) fechar(); });
  refs.linha.addEventListener('mouseenter', () => { sobre = true; atualizarAtalhos(); });
  refs.linha.addEventListener('mouseleave', () => { sobre = false; atalhoAtivo = null; atualizarAtalhos(); atualizarApoio(); });
  refs.input.addEventListener('input', () => { consulta = refs.input.value; buscar(); });
  refs.input.addEventListener('keydown', aoTeclar);

  refs.resultados.addEventListener('mouseleave', () => { ativo = null; marcarAtivo(); });
  refs.resultados.addEventListener('mouseover', (e) => {
    const item = e.target.closest('.spot__item');
    if (!item) return;
    ativo = Number(item.dataset.i);
    marcarAtivo(false);
  });
  refs.resultados.addEventListener('click', (e) => {
    const item = e.target.closest('.spot__item');
    if (item) ativar(resultados[Number(item.dataset.i)]);
  });
  const sobreAtalho = (b) => {
    atalhoAtivo = b ? Number(b.dataset.i) : null;
    atualizarApoio();
    if (b) mostrarDica(b, atalhosGlobais[atalhoAtivo]?.rotulo); else esconderDica();
  };
  refs.atalhos.addEventListener('mouseover', (e) => sobreAtalho(e.target.closest('.spot__atalho')));
  refs.atalhos.addEventListener('mouseleave', () => sobreAtalho(null));
  refs.atalhos.addEventListener('focusin', (e) => sobreAtalho(e.target.closest('.spot__atalho')));
  refs.atalhos.addEventListener('click', (e) => {
    const b = e.target.closest('.spot__atalho');
    if (b) { const a = atalhosGlobais[Number(b.dataset.i)]; esconderDica(); fechar(); a.acionar(); }
  });
}

/* ---- os círculos de atalho: nascem por baixo da pílula e deslizam para fora (grudentos por causa do filtro) ----
   `passo` = largura do círculo + folga: cada um parte de baixo da barra, na posição de quem fica antes dele. */
function animarAtalhos(botoes, mostrar, passo) {
  botoes.forEach((b, i) => {
    b.tabIndex = mostrar ? 0 : -1;
    b.getAnimations().forEach((a) => a.cancel());
    if (reduzir()) { b.style.opacity = mostrar ? '1' : '0'; return; }
    const de = { transform: `translateX(${-passo * (i + 1)}px) scale(.7)`, opacity: 0 };
    const ate = { transform: 'translateX(0) scale(1)', opacity: 1 };
    b.animate(mostrar ? [de, ate] : [ate, de], {
      duration: mostrar ? 620 : 320,
      delay: mostrar ? i * 50 : (botoes.length - 1 - i) * 30,
      easing: mostrar ? 'cubic-bezier(.34,1.35,.64,1)' : 'cubic-bezier(.4,0,.6,1)',
      fill: 'both',
    });
  });
}

const PASSO_ATALHO = 80; // 64 de círculo + 16 de folga
function atualizarAtalhos() {
  if (!refs.atalhos) return;
  const mostrar = (sobre || tecladoMostraAtalhos) && !consulta && atalhosGlobais.length > 0;
  const contem = refs.atalhos.dataset.aberto === '1';
  if (mostrar === contem) return;
  refs.atalhos.dataset.aberto = mostrar ? '1' : '0';
  refs.atalhos.style.width = mostrar ? `${atalhosGlobais.length * PASSO_ATALHO}px` : '0px';
  animarAtalhos(qsa('.spot__atalho', refs.atalhos), mostrar, PASSO_ATALHO);
  if (!mostrar) { tecladoMostraAtalhos = false; atalhoAtivo = null; atualizarApoio(); }
}

/* ---- texto de apoio: o atalho ou o resultado em destaque, ou "Pesquisar" quando a barra está vazia ---- */
function atualizarApoio() {
  if (!apoio) return;
  const previa = ativo !== null && resultados[ativo];
  const texto = atalhoAtivo !== null && !consulta ? atalhosGlobais[atalhoAtivo]?.rotulo
    : previa ? previa.rotulo : TEXTO_PADRAO;
  const visivel = Boolean(previa) || !consulta;
  raiz.querySelector('.spot-ph').classList.toggle('is-previa', Boolean(previa));
  apoio.definir(texto, visivel);
}

/* ---- busca ---- */
function indice() {
  const itens = [];
  const palavraLimpa = (s) => normalizar(s);
  paginas.forEach((p) => itens.push({
    tipo: 'pagina', rotulo: p.rotulo, descricao: 'Ir para esta tela', chave: p.chave, alvo: palavraLimpa(`${p.rotulo} ir tela`), prioridade: 3,
  }));
  state.dados?.pastas?.forEach((pasta) => {
    itens.push({
      tipo: 'pasta', rotulo: pasta.nome, descricao: `Pasta · ${(pasta.projetos || []).length} projeto(s)`, id: pasta.id,
      alvo: palavraLimpa(`${pasta.nome} pasta`), prioridade: 2,
    });
    (pasta.projetos || []).forEach((projeto) => itens.push({
      tipo: 'projeto', rotulo: projeto.nome, descricao: `Projeto em ${pasta.nome}`, id: projeto.id, pastaId: pasta.id,
      alvo: palavraLimpa(`${projeto.nome} projeto ${pasta.nome}`), prioridade: 1,
    }));
  });
  todasAsTarefas().forEach((t) => itens.push({
    tipo: 'demanda', rotulo: t.titulo || 'Demanda sem título', id: t.id,
    descricao: [t.pastaNome && `${t.pastaNome} › ${t.projetoNome}`, t.status?.nome, t.prazo ? dataBR(t.prazo) : null].filter(Boolean).join(' · '),
    alvo: palavraLimpa([t.titulo, t.descricao, t.responsavel_nome, t.cidade, t.etiqueta?.nome, t.status?.nome, t.projetoNome, t.pastaNome, t.veiculo_placa].join(' ')),
    prioridade: 0,
  }));
  return itens;
}

/** Os itens que casam com a consulta (todas as palavras, sem acento/caixa), os que COMEÇAM com ela primeiro. */
function buscarItens(texto, limite = LIMITE_RESULTADOS) {
  const palavras = normalizar(texto).split(/\s+/).filter(Boolean);
  if (!palavras.length) return [];
  return indice()
    .filter((item) => palavras.every((p) => item.alvo.includes(p)))
    .map((item) => ({ item, ponto: normalizar(item.rotulo).startsWith(palavras[0]) ? 0 : 1 }))
    .sort((a, b) => a.ponto - b.ponto || a.item.prioridade - b.item.prioridade)
    .slice(0, limite)
    .map((r) => r.item);
}

function buscar() {
  ativo = null;
  resultados = buscarItens(consulta);
  desenharResultados();
  atualizarAtalhos();
  atualizarApoio();
}

function desenharResultados() {
  const caixa = refs.resultados;
  const tem = Boolean(consulta);
  caixa.classList.toggle('hidden', !tem);
  refs.input.setAttribute('aria-expanded', String(tem));
  if (!tem) { caixa.innerHTML = ''; return; }
  if (!resultados.length) {
    caixa.innerHTML = '<p class="spot__vazio">Nada encontrado para essa pesquisa.</p>';
    return;
  }
  caixa.innerHTML = resultados.map((r, i) => `
    <button type="button" class="spot__item" role="option" id="spot-op-${i}" data-i="${i}" style="animation-delay:${Math.min(i, 8) * 35}ms">
      <span class="spot__icone"><i class="ph ${ICONE[r.tipo]}"></i></span>
      <span class="spot__texto"><span class="spot__rotulo">${escapar(r.rotulo)}</span><span class="spot__descricao">${escapar(r.descricao)}</span></span>
      <i class="ph ph-caret-right spot__seta" aria-hidden="true"></i>
    </button>`).join('');
}

function marcarAtivo(rolar = true) {
  qsa('.spot__item', refs.resultados).forEach((b) => {
    const e = Number(b.dataset.i) === ativo;
    b.classList.toggle('is-ativo', e);
    b.setAttribute('aria-selected', String(e));
    if (e && rolar) b.scrollIntoView({ block: 'nearest' });
  });
  if (ativo !== null) refs.input.setAttribute('aria-activedescendant', `spot-op-${ativo}`); else refs.input.removeAttribute('aria-activedescendant');
  atualizarApoio();
}

function aoTeclar(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!resultados.length) return;
    e.preventDefault();
    const n = resultados.length;
    ativo = ativo === null ? (e.key === 'ArrowDown' ? 0 : n - 1) : (ativo + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    marcarAtivo();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const alvo = resultados[ativo ?? 0];
    if (alvo) ativar(alvo);
  } else if (e.key === 'Tab' && !e.shiftKey && !consulta && atalhosGlobais.length) {
    // Teclado: Tab com a barra vazia abre a fileira de atalhos e entra nela.
    e.preventDefault();
    tecladoMostraAtalhos = true;
    atualizarAtalhos();
    qsa('.spot__atalho', refs.atalhos)[0]?.focus();
  } else if (e.key === 'Tab') {
    e.preventDefault(); // o foco fica preso na barra enquanto a lista está aberta
  }
}

function aoTeclarAtalhos(e) {
  if (!e.target.closest?.('.spot__atalhos')) return;
  const botoes = qsa('.spot__atalho', refs.atalhos);
  const i = botoes.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); }
  else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
    e.preventDefault(); botoes[(i + 1) % botoes.length]?.focus();
  } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
    e.preventDefault();
    if (i <= 0) { tecladoMostraAtalhos = false; atualizarAtalhos(); refs.input.focus(); } else botoes[i - 1].focus();
  }
}

/* ---- ações ---- */
function destacar(no) {
  if (!no) return;
  no.scrollIntoView({ block: 'center', behavior: reduzir() ? 'auto' : 'smooth' });
  no.classList.remove('spot-achado');
  void no.offsetWidth;
  no.classList.add('spot-achado');
  setTimeout(() => no.classList.remove('spot-achado'), 2200);
}

function ativar(item) {
  if (!item) return;
  fechar();
  executarItem(item);
}

/** Abre o item escolhido (a pesquisa global e as barras das telas usam o mesmo caminho). */
function executarItem(item) {
  if (!item) return;
  if (item.tipo === 'pagina') { ganchos.navegar?.(item.chave); return; }
  if (item.tipo === 'demanda') { ganchos.abrirTarefa?.(item.id); return; }
  // Pasta/projeto: abre a tela Estrutura com a pasta (e o projeto) expandidos e leva o olho até ele.
  state.recolhidos.pastas.delete(item.tipo === 'pasta' ? item.id : item.pastaId);
  if (item.tipo === 'projeto') state.recolhidos.projetos.delete(item.id);
  ganchos.navegar?.('pastas');
  ganchos.renderEstrutura?.();
  setTimeout(() => {
    const botao = document.querySelector(`[data-gulp-excluir="${item.tipo === 'pasta' ? 'pasta' : 'projeto'}"][data-id="${item.id}"]`);
    destacar(botao?.closest(item.tipo === 'pasta' ? '.folder' : 'article'));
  }, 120);
}

/* ---- abrir / fechar ---- */
export function abrirSpotlight() {
  if (aberto || !raiz) return;
  if (el('app-screen')?.classList.contains('hidden')) return; // sem sessão
  if (!el('atualizacao-obrigatoria')?.classList.contains('hidden')) return; // a atualização obrigatória não se pula
  if (ganchos.modalAberto?.()) return;

  paginas = lerPaginas();
  atalhosGlobais = ganchos.atalhos?.() || [];
  refs.atalhos.innerHTML = atalhosGlobais.map((p, i) => `
    <button type="button" class="spot__atalho" data-i="${i}" tabIndex="-1" aria-label="${escapar(p.rotulo)}"><i class="ph ${escapar(p.icone)}"></i></button>`).join('');
  refs.atalhos.dataset.aberto = '0';
  refs.atalhos.style.width = '0px';

  consulta = '';
  resultados = [];
  ativo = null;
  atalhoAtivo = null;
  sobre = false;
  tecladoMostraAtalhos = false;
  refs.input.value = '';
  desenharResultados();

  aberto = true;
  raiz.classList.remove('hidden');
  document.body.classList.add('spot-aberto');
  apoio.definir(TEXTO_PADRAO, true);

  if (!reduzir()) {
    refs.palco.animate([
      { opacity: 0, filter: 'blur(20px)', transform: 'translateY(-10px) scale(1.12, 1.05)' },
      { opacity: 1, filter: 'blur(0)', transform: 'translateY(0) scale(1)' },
    ], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.05)' });
    raiz.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }
  refs.input.focus();
}

export function fecharSpotlight() { fechar(); }

function fechar() {
  if (!aberto) return;
  aberto = false;
  esconderDica();
  const terminar = () => {
    raiz.classList.add('hidden');
    document.body.classList.remove('spot-aberto');
  };
  if (reduzir()) { terminar(); } else {
    raiz.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' }).finished.then(() => {
      if (!aberto) terminar();
    }, () => {});
    refs.palco.animate([
      { opacity: 1, filter: 'blur(0)', transform: 'translateY(0) scale(1)' },
      { opacity: 0, filter: 'blur(14px)', transform: 'translateY(8px) scale(1.08, 1.03)' },
    ], { duration: 160, easing: 'ease-in', fill: 'forwards' });
  }
  // devolve o foco a quem estava com ele antes (o botão da barra ou o campo da tela)
  if (ganchos.focoAnterior && document.contains(ganchos.focoAnterior)) ganchos.focoAnterior.focus?.();
}

/**
 * @param {object} g
 * @param {(id: string) => void} g.abrirTarefa
 * @param {(view: string) => void} g.navegar
 * @param {() => void} g.renderEstrutura
 * @param {() => boolean} g.modalAberto
 * @param {() => Array<{rotulo: string, icone: string, acionar: () => void}>} g.atalhos  ações rápidas dos círculos
 */
export function iniciarSpotlight(g) {
  ganchos = g;
  montar();
  raiz.addEventListener('keydown', aoTeclarAtalhos);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (aberto) fechar(); else { ganchos.focoAnterior = document.activeElement; abrirSpotlight(); }
    }
  });
}

export function abrirSpotlightPeloBotao(botao) {
  ganchos.focoAnterior = botao || document.activeElement;
  abrirSpotlight();
}
