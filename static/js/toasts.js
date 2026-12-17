/**
 * Toasts empilhados — porte do `toast.tsx` (Geist/Vercel) para JS puro.
 *
 * O visual e o comportamento do original:
 *  - cartões sólidos no canto inferior direito, o mais novo na frente; só os 3 últimos aparecem, os de trás
 *    ficam menores e escondidos atrás do da frente (escala -5% e +20px por nível)
 *  - passar o mouse na pilha abre todos (escala 1, espaço de 10px) e PAUSA os tempos; ao sair, retoma
 *  - entrada subindo de baixo (translate3d 100%) com a curva cubic-bezier(.25,.75,.6,.98) de .35s
 *  - botão de fechar (X), de desfazer (seta) e, com `acao`, o par "Dispensar" + botão de ação
 *
 * A assinatura antiga `toast(titulo, texto, tipo)` continua valendo para os ~80 pontos de chamada do app;
 * o que é novo vai no 4º argumento:
 *   toast('Excluído', 'Demanda removida', 'success', { aoDesfazer: () => ... })
 *   toast('Nova versão', '', 'info', { fixo: true, acao: { rotulo: 'Atualizar', aoClicar: () => ... } })
 */

import { el, escapar } from './state.js';

const MAX_VISIVEIS = 3;
const MAX_NA_PILHA = 8;
const ALTURA_PADRAO = 63;
const FOLGA_ABERTA = 10; // espaço entre cartões com a pilha aberta
const DEGRAU_FECHADA = 20; // quanto cada cartão de trás aparece acima do da frente

const TIPOS = { success: 'success', error: 'error', warning: 'warning', info: 'message', message: 'message' };

const ICONE_FECHAR = `<svg height="16" viewBox="0 0 16 16" width="16" stroke-linejoin="round" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M12.4697 13.5303L13 14.0607L14.0607 13L13.5303 12.4697L9.06065 7.99999L13.5303 3.53032L14.0607 2.99999L13 1.93933L12.4697 2.46966L7.99999 6.93933L3.53032 2.46966L2.99999 1.93933L1.93933 2.99999L2.46966 3.53032L6.93933 7.99999L2.46966 12.4697L1.93933 13L2.99999 14.0607L3.53032 13.5303L7.99999 9.06065L12.4697 13.5303Z" fill="currentColor"/></svg>`;
const ICONE_DESFAZER = `<svg height="16" viewBox="0 0 16 16" width="16" stroke-linejoin="round" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M13.5 8C13.5 4.96643 11.0257 2.5 7.96452 2.5C5.42843 2.5 3.29365 4.19393 2.63724 6.5H5.25H6V8H5.25H0.75C0.335787 8 0 7.66421 0 7.25V2.75V2H1.5V2.75V5.23347C2.57851 2.74164 5.06835 1 7.96452 1C11.8461 1 15 4.13001 15 8C15 11.87 11.8461 15 7.96452 15C5.62368 15 3.54872 13.8617 2.27046 12.1122L1.828 11.5066L3.03915 10.6217L3.48161 11.2273C4.48831 12.6051 6.12055 13.5 7.96452 13.5C11.0257 13.5 13.5 11.0336 13.5 8Z" fill="currentColor"/></svg>`;

const cartoes = []; // do mais antigo para o mais novo
let proximoId = 0;
let aberta = false;
let pilha = null;

function garantirPilha() {
  const raiz = el('toasts');
  if (!raiz) return null;
  if (!pilha || !raiz.contains(pilha)) {
    raiz.textContent = '';
    pilha = document.createElement('div');
    pilha.className = 'toasts__pilha';
    pilha.addEventListener('mouseenter', () => definirAberta(true));
    pilha.addEventListener('mouseleave', () => definirAberta(false));
    raiz.appendChild(pilha);
  }
  return pilha;
}

function definirAberta(valor) {
  aberta = valor;
  cartoes.forEach((c) => (valor ? c.pausar() : c.retomar()));
  distribuir();
}

/** Posiciona cada cartão: o da frente fica no lugar; os de trás sobem só um pouco (fechada) ou se abrem em lista. */
function distribuir() {
  if (!pilha) return;
  const total = cartoes.length;
  const primeiroVisivel = Math.max(0, total - MAX_VISIVEIS);
  let alturaPilha = 0;

  cartoes.forEach((c, indice) => {
    const visivel = indice >= primeiroVisivel;
    if (visivel) alturaPilha += c.altura + (indice > primeiroVisivel ? (aberta ? FOLGA_ABERTA : 0) : 0);
    c.no.style.opacity = visivel ? '1' : '0';
    c.no.style.pointerEvents = visivel ? '' : 'none';
    c.no.style.zIndex = String(indice + 1);
    if (!c.entrou) return; // ainda no quadro de entrada
    if (indice === total - 1) {
      c.no.style.transform = 'none';
      return;
    }
    const nivel = total - 1 - indice;
    let deslocamento = cartoes[total - 1].altura;
    for (let i = total - 1; i > indice; i--) {
      deslocamento += aberta ? cartoes[i - 1].altura + FOLGA_ABERTA : DEGRAU_FECHADA;
    }
    const escala = aberta ? 1 : 1 - 0.05 * nivel;
    c.no.style.transform = `translate3d(0, calc(100% - ${deslocamento}px), ${-nivel}px) scale(${escala})`;
  });

  if (!aberta) {
    // fechada: a pilha ocupa a altura do cartão da frente mais o que os de trás aparecem por cima
    const frente = cartoes[total - 1];
    alturaPilha = frente ? frente.altura + Math.min(total - 1, MAX_VISIVEIS - 1) * DEGRAU_FECHADA : 0;
  }
  pilha.style.height = `${alturaPilha}px`;
}

function remover(cartao, { animar = true } = {}) {
  const posicao = cartoes.indexOf(cartao);
  if (posicao === -1) return;
  clearTimeout(cartao.temporizador);
  cartoes.splice(posicao, 1);
  const no = cartao.no;
  no.style.pointerEvents = 'none';
  if (animar) {
    no.style.opacity = '0';
    no.style.transform = 'translate3d(0, 40%, 0) scale(.96)';
    setTimeout(() => no.remove(), 360);
  } else {
    no.remove();
  }
  if (!cartoes.length) aberta = false;
  distribuir();
}

/**
 * @param {string} titulo
 * @param {string} [texto]
 * @param {'success'|'error'|'warning'|'info'} [tipo]
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.fixo]         não some sozinho
 * @param {number}  [opcoes.duracao]      ms (padrão: 4000, erro 6000)
 * @param {{rotulo:string, aoClicar?:Function}} [opcoes.acao]  mostra "Dispensar" + botão de ação
 * @param {Function} [opcoes.aoDesfazer]  mostra o botão de desfazer
 */
export function toast(titulo, texto = '', tipo = 'success', opcoes = {}) {
  const base = garantirPilha();
  if (!base) return null;

  const variante = TIPOS[tipo] || 'message';
  const no = document.createElement('div');
  no.className = `toast toast--${variante}`;
  no.style.transform = 'translate3d(0, 100%, 150px) scale(1)'; // quadro de entrada: embaixo, ainda sem lugar
  const { acao, aoDesfazer } = opcoes;

  no.innerHTML = `
    <div class="toast__linha">
      <div class="toast__body">
        <p class="toast__title">${escapar(titulo)}</p>
        ${texto ? `<p class="toast__text">${escapar(texto)}</p>` : ''}
      </div>
      ${acao ? '' : `<div class="toast__botoes">
        ${aoDesfazer ? `<button type="button" class="toast__btn" data-toast="desfazer" aria-label="Desfazer">${ICONE_DESFAZER}</button>` : ''}
        <button type="button" class="toast__btn" data-toast="fechar" aria-label="Fechar aviso">${ICONE_FECHAR}</button>
      </div>`}
    </div>
    ${acao ? `<div class="toast__acoes">
      <button type="button" class="toast__texto-btn" data-toast="fechar">Dispensar</button>
      <button type="button" class="toast__texto-btn toast__texto-btn--forte" data-toast="acao">${escapar(acao.rotulo)}</button>
    </div>` : ''}`;

  const cartao = { id: proximoId++, no, altura: ALTURA_PADRAO, entrou: false, temporizador: null, restante: 0, inicio: 0 };

  if (!opcoes.fixo) {
    cartao.restante = opcoes.duracao || (tipo === 'error' ? 6000 : 4000);
    cartao.inicio = Date.now();
    cartao.temporizador = setTimeout(() => remover(cartao), cartao.restante);
    cartao.pausar = () => {
      if (!cartao.temporizador) return;
      clearTimeout(cartao.temporizador);
      cartao.temporizador = null;
      cartao.restante -= Date.now() - cartao.inicio;
    };
    cartao.retomar = () => {
      if (cartao.temporizador) return;
      cartao.inicio = Date.now();
      cartao.temporizador = setTimeout(() => remover(cartao), Math.max(300, cartao.restante));
    };
  } else {
    cartao.pausar = () => {};
    cartao.retomar = () => {};
  }

  no.addEventListener('click', (evento) => {
    const botao = evento.target.closest('[data-toast]');
    if (!botao) return;
    if (botao.dataset.toast === 'desfazer') aoDesfazer?.();
    if (botao.dataset.toast === 'acao') acao?.aoClicar?.();
    remover(cartao);
  });

  base.appendChild(no);
  cartao.altura = no.offsetHeight || ALTURA_PADRAO; // mede antes de qualquer transform
  cartoes.push(cartao);
  while (cartoes.length > MAX_NA_PILHA) remover(cartoes[0], { animar: false });
  distribuir();

  // Dois quadros: o primeiro pinta o estado de entrada, o segundo dispara a transição até o lugar final.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    cartao.entrou = true;
    distribuir();
  }));
  return cartao;
}

/** Fecha todos (usado quando um aviso fixo perde o sentido, ex.: a ação já foi feita). */
export function limparToasts() {
  [...cartoes].forEach((c) => remover(c, { animar: false }));
}
