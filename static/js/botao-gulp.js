/**
 * Botão "Gulp" — porte do `gulp-delete-button.tsx` (Code and Chill) para JS puro. O CSS está em style.css
 * (seção "Botão Gulp"), copiado do original; aqui fica só a máquina de estados.
 *
 * Aperte: a tampa da lixeira abre, ela se inclina para a palavra e as letras caem lá dentro, uma a uma,
 * as mais próximas primeiro. Cada letra que cai sobe o nível dentro da lixeira. A pílula então se enrola
 * num disco, a borda se desenha em volta enquanto o pedido roda e fecha num anel completo quando termina.
 * A pílula volta a abrir e a linha de cima oferece um "Desfazer" de verdade.
 *
 * Estados: idle → eat → furl → pending → done → return → idle
 * O único valor contínuo é --gp-p (o nível na lixeira, 0..1), uma propriedade registrada que desliza por CSS.
 *
 * Adaptações para o app:
 *  - o pedido real vem de `aoExecutar` (Promise). Se ele FALHAR, o botão desenrola de volta e chama `aoFalhar`
 *    (o original tratava falha como sucesso porque o servidor da demo nunca recusa);
 *  - o "Desfazer" é opcional: sem `aoDesfazer`, depois de concluir o botão fica travado com a mensagem final;
 *  - cor, fonte e tema seguem os tokens do app (`--brand`, tema escuro por `data-theme` no <html>).
 *
 * Uso:
 *   const gulp = criarBotaoGulp(conteiner, {
 *     rotulo: 'Atualizar', nome: 'Versão 1.4.0', meta: 'instalada: 1.3.0',
 *     aoExecutar: async () => { await baixarEInstalar(); },
 *   });
 */

import { escapar } from './state.js';

/* Menor espera visível: um anel que aparece e some no mesmo instante parece falha de tela. */
const ESPERA_MINIMA = 520;
/* Relógios em ms, espelhados no CSS. */
const T = { voo0: 380, intervalo: 100, voo: 480, nivel: 260, enrolar: 440, feito: 660 };

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const reduzirMovimento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const LIXEIRA = 'M14.5 17H33.5L31.6 38.2A3 3 0 0 1 28.6 41H19.4A3 3 0 0 1 16.4 38.2Z';
let contador = 0;

/**
 * @param {HTMLElement} conteiner
 * @param {object} opcoes
 * @param {string} [opcoes.rotulo]      a palavra que a lixeira engole
 * @param {string} [opcoes.nome]        item mostrado acima do botão
 * @param {string} [opcoes.meta]        texto pequeno ao lado do nome
 * @param {string} [opcoes.acento]      cor da face (padrão: --brand do tema)
 * @param {number} [opcoes.latencia]    tempo simulado quando não há `aoExecutar`
 * @param {number} [opcoes.desfazerMs]  quanto tempo o "Desfazer" fica disponível
 * @param {() => Promise<void>|void} [opcoes.aoExecutar]
 * @param {boolean} [opcoes.mini]             versão compacta (lixeira das listas): só a lixeira, abre no hover mostrando o rótulo
 * @param {() => Promise<boolean>|boolean} [opcoes.confirmarAntes]  pergunta antes de animar (ex.: o popup de confirmação);
 *                                         se devolver falso o botão não faz nada
 * @param {(erro: unknown) => void} [opcoes.aoFalhar]
 * @param {() => void} [opcoes.aoDesfazer]
 * @param {() => void} [opcoes.aoConcluir]  o anel fechou e a linha já mostra o resultado (antes de a pílula voltar)
 * @param {{andamento?: (nome:string)=>string, feito?: (nome:string)=>string}} [opcoes.textos]
 */
export function criarBotaoGulp(conteiner, {
  rotulo = 'Apagar', nome = '', meta = '', acento = '', latencia = 560, desfazerMs = 6000,
  aoExecutar, aoFalhar, aoDesfazer, aoConcluir, textos = {}, mini = false, confirmarAntes,
} = {}) {
  const idClip = `gp-clip-${++contador}`;
  const letras = [...rotulo];
  const textoAndamento = textos.andamento || ((n) => `Executando ${n}…`);
  const textoFeito = textos.feito || ((n) => `Concluído: ${n}`);

  let estado = 'idle';
  let modo = 'item'; // item | gone | empty
  let nivel = 0;
  let pousadas = 0;
  let todasDentro = null;
  let vivo = true;
  let temporizadorDesfazer;
  let focarDesfazer = false;
  let nomeAtual = nome;
  let metaAtual = meta;

  conteiner.innerHTML = `
    <div class="gp-root${mini ? ' gp-root--mini' : ''}"${acento ? ` style="--gp-accent:${escapar(acento)}"` : ''}>
      <p class="gp-file" data-mode="item"></p>
      <span class="gp" data-state="idle" data-disabled="false">
        <span class="gp__body">
          <span class="gp__shade gp__shade--pill" aria-hidden="true"></span>
          <span class="gp__shade gp__shade--disc" aria-hidden="true"></span>
          <span class="gp__face" aria-hidden="true"></span>
          <button type="button" class="gp__btn">
            <span class="gp__seat" aria-hidden="true">
              <svg class="gp__icon" viewBox="0 0 48 48" focusable="false">
                <g class="gp__can">
                  <clipPath id="${idClip}"><path d="${LIXEIRA}"/></clipPath>
                  <g clip-path="url(#${idClip})"><path class="gp__fill" d="M-14 0Q-2 -4 10 0T34 0T58 0V64H-14Z"/></g>
                  <path d="${LIXEIRA}"/>
                  <g class="gp__lid"><path d="M11.5 13H36.5"/><path d="M19.5 13a4.5 4.5 0 0 1 9 0"/></g>
                </g>
              </svg>
            </span>
            <span class="gp__label" aria-hidden="true">${letras.map((c, i) =>
    `<span class="gp__ch" style="--i:${i}"><span class="gp__g">${c === ' ' ? ' ' : escapar(c)}</span></span>`).join('')}</span>
            <span class="gp-sr"></span>
          </button>
          <svg class="gp__ring" viewBox="0 0 48 48" focusable="false" aria-hidden="true"><circle cx="24" cy="24" r="22" pathLength="100"/></svg>
        </span>
      </span>
      <p class="gp-sr" role="status" aria-live="polite"></p>
    </div>`;

  const raiz = conteiner.querySelector('.gp-root');
  const linhaArquivo = raiz.querySelector('.gp-file');
  const gp = raiz.querySelector('.gp');
  const botao = raiz.querySelector('.gp__btn');
  const assento = raiz.querySelector('.gp__seat');
  const rotuloLeitor = botao.querySelector('.gp-sr');
  const regiaoStatus = raiz.querySelector('p.gp-sr');
  const chars = [...raiz.querySelectorAll('.gp__ch')];

  const falar = (texto) => {
    regiaoStatus.textContent = '';
    setTimeout(() => { if (vivo) regiaoStatus.textContent = texto; }, 40);
  };

  const ir = (proximo) => {
    estado = proximo;
    gp.dataset.state = proximo;
    atualizarTravas();
  };

  const definirNivel = (n) => {
    nivel = n;
    gp.style.setProperty('--gp-p', String(n));
  };

  function atualizarTravas() {
    const ocupado = estado !== 'idle';
    gp.dataset.disabled = String(modo !== 'item' && !ocupado);
    if (ocupado) botao.setAttribute('aria-busy', 'true'); else botao.removeAttribute('aria-busy');
    if (modo !== 'item' && !ocupado) botao.setAttribute('aria-disabled', 'true'); else botao.removeAttribute('aria-disabled');
    rotuloLeitor.textContent = `${rotulo} ${nomeAtual}`.trim();
  }

  /* A linha acima do botão: o item, o "apagado + Desfazer" ou o "sumiu + Restaurar". */
  function desenharArquivo() {
    linhaArquivo.dataset.mode = modo;
    if (modo === 'item') {
      linhaArquivo.innerHTML = `${nomeAtual ? `<span class="gp-file__name">${escapar(nomeAtual)}</span>` : ''}${metaAtual ? `<span class="gp-file__meta">${escapar(metaAtual)}</span>` : ''}`;
    } else if (modo === 'gone') {
      linhaArquivo.innerHTML = `<span class="gp-file__name">${escapar(textoFeito(nomeAtual))}</span>${aoDesfazer ? '<button type="button" class="gp-file__btn" data-gp="desfazer">Desfazer</button>' : ''}`;
    } else {
      linhaArquivo.innerHTML = `<span class="gp-file__name">${escapar(textoFeito(nomeAtual))}</span><button type="button" class="gp-file__btn" data-gp="restaurar">Restaurar</button>`;
    }
    atualizarTravas();
    if (focarDesfazer) {
      focarDesfazer = false;
      linhaArquivo.querySelector('.gp-file__btn')?.focus({ preventScroll: true });
    }
  }

  const trocarModo = (novo) => { modo = novo; desenharArquivo(); };

  /* --w é a largura real da pílula: toda a geometria do enrolar é CSS em cima dela. */
  const medir = () => {
    if (estado === 'idle') raiz.style.setProperty('--w', `${botao.getBoundingClientRect().width}px`);
  };
  /* Versão compacta: o rótulo abre até a largura real do texto (transição de largura exata, sem "chute" em em). */
  const medirRotulo = () => {
    const w = raiz.querySelector('.gp__label').scrollWidth;
    if (w > 0) raiz.style.setProperty('--rw', `${Math.ceil(w) + 1}px`);
  };
  if (mini) {
    medirRotulo();
    document.fonts?.ready?.then(medirRotulo);
    raiz.addEventListener('pointerenter', medirRotulo);
    raiz.addEventListener('focusin', medirRotulo);
  }
  const observador = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
  observador?.observe(botao);
  medir();

  /* Mira cada letra na boca da lixeira, um pouco à direita do centro porque ela se inclina para a palavra. */
  function mirar() {
    const s = assento.getBoundingClientRect();
    const mx = s.left + s.width * 0.63;
    const my = s.top + s.height * 0.36;
    chars.forEach((ch) => {
      const r = ch.getBoundingClientRect();
      ch.style.setProperty('--dx', (mx - (r.left + r.width / 2)).toFixed(1));
      ch.style.setProperty('--dy', (my - (r.top + r.height / 2)).toFixed(1));
    });
  }

  /* Cada pouso é um animationend próprio; o nível é a contagem. */
  raiz.querySelector('.gp__label').addEventListener('animationend', (e) => {
    if (estado !== 'eat' || e.animationName !== 'gp-fly') return;
    pousadas += 1;
    definirNivel(Math.min(1, pousadas / letras.length));
    if (pousadas >= letras.length) todasDentro?.();
  });

  let aguardando = false;
  async function pressionar() {
    if (estado !== 'idle' || modo !== 'item' || aguardando) return;
    const rm = reduzirMovimento();
    if (confirmarAntes) {
      // O popup de confirmação abre por cima: o botão fica aberto (data-wait) até a resposta, mesmo sem o mouse em cima.
      aguardando = true;
      gp.dataset.wait = '1';
      let ok = false;
      try { ok = await confirmarAntes(); } catch (erro) { ok = false; }
      aguardando = false;
      if (!ok || !vivo) { delete gp.dataset.wait; return; }
      medir();
    }
    const alvo = nomeAtual;
    pousadas = 0;
    definirNivel(0);
    mirar();
    falar(textoAndamento(alvo));

    /* O pedido sai junto com o clique; a "comida" é o que o botão faz enquanto espera. */
    const pedido = Promise.resolve()
      .then(() => (aoExecutar ? aoExecutar() : dormir(latencia)))
      .then(() => ({ ok: true }), (erro) => ({ ok: false, erro }));

    ir('eat');
    delete gp.dataset.wait;
    const tempoComer = T.voo0 + letras.length * T.intervalo + T.voo;
    await new Promise((resolver) => {
      todasDentro = resolver;
      setTimeout(resolver, rm ? 40 : tempoComer + 240);
    });
    todasDentro = null;
    if (!vivo) return;
    definirNivel(1);
    await dormir(rm ? 0 : T.nivel);

    ir('furl');
    await dormir(rm ? 0 : T.enrolar);

    ir('pending');
    const t0 = performance.now();
    const resultado = await pedido;
    await dormir(Math.max(0, (rm ? 0 : ESPERA_MINIMA) - (performance.now() - t0)));
    if (!vivo) return;

    if (!resultado.ok) {
      // Recusado: desenrola de volta e deixa quem chamou explicar o que houve.
      definirNivel(0);
      ir('return');
      await dormir(rm ? 0 : T.enrolar);
      if (vivo) ir('idle');
      aoFalhar?.(resultado.erro);
      return;
    }

    ir('done');
    definirNivel(0);
    focarDesfazer = botao === document.activeElement;
    trocarModo('gone');
    falar(`${textoFeito(alvo)}.${aoDesfazer ? ' Desfazer disponível.' : ''}`);
    clearTimeout(temporizadorDesfazer);
    if (aoDesfazer) {
      temporizadorDesfazer = setTimeout(() => {
        if (!vivo) return;
        focarDesfazer = linhaArquivo.querySelector('.gp-file__btn') === document.activeElement; // mantém o foco do teclado
        trocarModo('empty');
        falar(`A janela de desfazer fechou. ${alvo} foi concluído.`);
      }, desfazerMs);
    }
    await dormir(rm ? 0 : T.feito);
    if (vivo) aoConcluir?.();

    ir('return');
    await dormir(rm ? 0 : T.enrolar);
    if (vivo) ir('idle');
  }

  function restaurar(aviso) {
    clearTimeout(temporizadorDesfazer);
    trocarModo('item');
    aoDesfazer?.();
    falar(aviso);
    botao.focus({ preventScroll: true });
  }

  botao.addEventListener('click', pressionar);
  linhaArquivo.addEventListener('click', (e) => {
    const acao = e.target.closest('[data-gp]')?.dataset.gp;
    if (acao === 'desfazer') restaurar(`${nomeAtual} restaurado.`);
    if (acao === 'restaurar') restaurar(`${nomeAtual} voltou.`);
  });

  desenharArquivo();

  return {
    /** Troca o item mostrado acima do botão (só enquanto parado). */
    definirNome(novoNome, novaMeta = '') {
      nomeAtual = novoNome;
      metaAtual = novaMeta;
      if (estado === 'idle') { clearTimeout(temporizadorDesfazer); modo = 'item'; }
      desenharArquivo();
    },
    /** Dá o foco ao botão (diálogos que exigem uma ação). */
    focar() { botao.focus({ preventScroll: true }); },
    get ocupado() { return estado !== 'idle'; },
    destruir() {
      vivo = false;
      clearTimeout(temporizadorDesfazer);
      observador?.disconnect();
      conteiner.textContent = '';
    },
  };
}
