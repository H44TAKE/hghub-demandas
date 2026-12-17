/**
 * Botão "Tide" — porte do `tide-download-button.tsx` (Code and Chill) para JS puro. O CSS está em style.css
 * (seção "Botão Tide"), copiado do original; aqui fica o motor de animação.
 *
 * Um único traço, do começo ao fim: o glifo nunca é trocado por outro ícone — é uma polilinha aberta redesenhada a
 * cada quadro como ponta de seta, superfície plana, onda em movimento e marca de "ok". As quatro formas são os
 * mesmos três pontos, então cada transformação é um lerp de três pontos.
 *
 * A ondulação é a taxa de transferência, não um laço de "carregando": a altura dela acompanha a velocidade com que o
 * progresso anda — agitada enquanto os bytes chegam, lisa quando o arquivo termina, logo antes do ok se levantar.
 *
 * Fases: idle → dive → run → seal → done → rise → idle
 *
 * Adaptações para o app:
 *  - o original rodava um download SIMULADO. Aqui quem manda no progresso é quem chama (`definirProgresso`) e o fim
 *    vem de `concluir()` — o que permite ligar a download de verdade (a atualização do sistema);
 *  - `cancelar(mensagem)` leva de volta ao início com a seta de novo (o original não tinha estado de falha);
 *  - com `manterConcluido`, o ok fica na tela em vez de a seta voltar depois de `segurarMs`;
 *  - textos em português; cor do disco fixa em safira (como no original), resto pelo tema do app.
 *
 * Uso:
 *   const tide = criarBotaoTide(conteiner, {
 *     nome: 'HGhub 1.4.0', meta: 'instalada: 1.3.0',
 *     aoPressionar: () => baixar(),            // a pessoa apertou: comece o download
 *   });
 *   tide.definirProgresso(0.4);                // 0..1, quantas vezes quiser (só sobe)
 *   tide.concluir('24,6 MB');                  // terminou: a barra fecha e o ok se levanta
 */


/* ---- a geometria -------------------------------------------------------
   viewBox "-50 -50 100 100": o centro do mostrador é a origem. */
const TAU = Math.PI * 2;
const R = 47.6; // o anel é a própria borda do botão
const CIRC = TAU * R;

const ARROW = [[-15.9, 3.4], [0, 22], [15.9, 3.4]];
const SURF = [[-25.8, 4], [0, 4], [25.8, 4]];
const CHECK = [[-18, -0.3], [-3.8, 13.1], [20.4, -9.8]];

const STEM_LEN = 45.4;
const WAVE_LEN = 43;
const AMP_MAX = 4;
const CREST_G = 3; // quão rápido a água se acalma quando a taxa cai
const CREST_AT = 0.3; // fração-do-arquivo por segundo que dá a crista cheia
const SEG = 30;
const PIP_R = 1.85; // metade do traço do anel: o ponto pousa como a ponta arredondada dele
const PIP_SWELL = 1.25;

/* Os tempos, em ms. Calmo e suave: nenhum overshoot. */
const T = { dive: 420, pip: 290, seal: 400, rise: 460 };

/* ---- curvas ------------------------------------------------------------ */
const out = (t) => 1 - (1 - t) ** 3;
const inC = (t) => t * t * t;
const io = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const out25 = (t) => 1 - (1 - t) ** 2.5; // o voo do ponto até o anel

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const mixPt = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const mixSh = (A, B, t) => (t <= 0 ? A : t >= 1 ? B : [mixPt(A[0], B[0], t), mixPt(A[1], B[1], t), mixPt(A[2], B[2], t)]);

/* Um número animável. Captura `from` quando `to()` é chamado. */
class Canal {
  constructor(v) { this.v = this.a = this.b = v; this.t = 1; this.d = 0; this.e = out; }

  to(b, d, e, instantaneo) {
    this.a = this.v; this.b = b; this.d = d; this.e = e;
    if (d > 0 && !instantaneo) this.t = 0; else { this.t = 1; this.v = b; }
  }

  set(v) { this.v = this.a = this.b = v; this.t = 1; }

  tick(dt) {
    if (this.t >= 1) return false;
    this.t = Math.min(1, this.t + dt / this.d);
    this.v = this.a + (this.b - this.a) * this.e(this.t);
    return true;
  }
}

/* Amostra a polilinha. O nó é uma amostra exata, então a junção arredondada tem um vértice de verdade e a quina do
   ok continua sendo quina. */
function caminhoLamina(sh, amp, fase) {
  const [p0, p1, p2] = sh;
  let d = 'M';
  const por = ([x, y]) => {
    const yy = amp ? y + amp * Math.sin((TAU * x) / WAVE_LEN - fase) : y;
    d += `${x.toFixed(2)} ${yy.toFixed(2)}L`;
  };
  for (let j = 0; j <= SEG; j++) por(mixPt(p0, p1, j / SEG));
  for (let j = 1; j <= SEG; j++) por(mixPt(p1, p2, j / SEG));
  return d.slice(0, -1);
}

/* A haste pende do ápice e encolhe em torno do próprio meio, então parece engolida pela ponta ao descer. */
function caminhoHaste(apiceY, k, dy) {
  if (k <= 0.012) return '';
  const meio = apiceY + dy - STEM_LEN / 2;
  const metade = (STEM_LEN * k) / 2;
  return `M0 ${(meio - metade).toFixed(2)}L0 ${(meio + metade).toFixed(2)}`;
}

const reduzirMovimento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * @param {HTMLElement} conteiner
 * @param {object} opcoes
 * @param {string} [opcoes.nome]         nome do arquivo/versão, mostrado acima do botão e no nome acessível
 * @param {string} [opcoes.meta]         uma linha discreta sobre ele
 * @param {number} [opcoes.segurarMs]    quanto tempo o ok fica antes da seta voltar
 * @param {boolean} [opcoes.manterConcluido]  o ok fica para sempre (sem a seta voltar)
 * @param {boolean} [opcoes.cartao]      mostra o cartão do original (nome à esquerda, botão à direita)
 * @param {() => void} [opcoes.aoPressionar]  a pessoa apertou (fase idle → dive)
 * @param {() => void} [opcoes.aoConcluir]    o ok já se levantou
 * @param {{ocioso?: string, recebendo?: string, salvo?: (tam: string) => string}} [opcoes.textos]
 */
export function criarBotaoTide(conteiner, {
  nome = '', meta = '', segurarMs = 2000, manterConcluido = false, cartao = false,
  aoPressionar, aoConcluir, textos = {},
} = {}) {
  const txtOcioso = textos.ocioso || 'Aperte para baixar';
  const txtRecebendo = textos.recebendo || 'Recebendo…';
  const txtSalvo = textos.salvo || ((tam) => (tam ? `Salvo · ${tam}` : 'Salvo'));

  const arquivo = `<div class="td-file"><p class="td-name"></p><p class="td-meta"></p></div>`;
  conteiner.innerHTML = `
    <div class="td-root">
      <div class="${cartao ? 'td-card' : 'td-pilha'}">
        ${arquivo}
        <div class="td-tide" data-state="idle">
          <button type="button" class="td-btn">
            <svg class="td-dial" viewBox="-50 -50 100 100" aria-hidden="true" focusable="false">
              <circle class="td-track" cx="0" cy="0" r="${R}"/>
              <circle class="td-arc" cx="0" cy="0" r="${R}" transform="rotate(-90)"/>
              <circle class="td-pip" cx="0" cy="4" r="${PIP_R}" opacity="0"/>
              <path class="td-stem" d="M0 -23.4L0 22"/>
              <path class="td-blade" d="M-15.9 3.4L0 22L15.9 3.4"/>
              <text class="td-pct" x="0" y="25.9" text-anchor="middle"></text>
            </svg>
          </button>
          <span class="td-sr" role="progressbar" aria-valuemin="0" aria-valuemax="100" hidden></span>
          <span class="td-status" role="status" aria-live="polite"></span>
        </div>
      </div>
    </div>`;

  const raiz = conteiner.querySelector('.td-root');
  const tide = raiz.querySelector('.td-tide');
  const botao = raiz.querySelector('.td-btn');
  const lamina = raiz.querySelector('.td-blade');
  const haste = raiz.querySelector('.td-stem');
  const arco = raiz.querySelector('.td-arc');
  const ponto = raiz.querySelector('.td-pip');
  const pct = raiz.querySelector('.td-pct');
  const medidor = raiz.querySelector('[role="progressbar"]');
  const statusEl = raiz.querySelector('.td-status');
  const nomeEl = raiz.querySelector('.td-name');
  const metaEl = raiz.querySelector('.td-meta');

  let nomeAtual = nome;
  let tamanho = '';
  const rotular = () => {
    nomeEl.textContent = nomeAtual;
    metaEl.textContent = meta;
    nomeEl.hidden = !nomeAtual;
    metaEl.hidden = !meta;
    botao.setAttribute('aria-label', fase === 'done' ? `${nomeAtual} concluído` : `Baixar ${nomeAtual}`.trim());
    medidor.setAttribute('aria-label', `Baixando ${nomeAtual}`.trim());
  };
  const status = (texto) => { statusEl.textContent = texto; };

  const aberto = new Canal(0); // 0 ponta de seta → 1 superfície
  const dobra = new Canal(0); // 0 superfície → 1 ok
  const hasteK = new Canal(1); // comprimento da haste, fração do repouso
  const hasteY = new Canal(0); // deslocamento da haste, para a queda de volta
  const hasteO = new Canal(1); // opacidade da haste
  const anel = new Canal(0); // fração do anel desenhada
  const amp = new Canal(0); // altura da crista, em unidades do mostrador
  const voo = new Canal(0); // 0 na corda → 1 no anel
  const todos = [aberto, dobra, hasteK, hasteY, hasteO, anel, amp, voo];

  let fase = 'idle';
  let conta = false; let voando = false; let selando = false; let reduzido = false; let vivo = true;
  let faseOnda = 0; let raf = 0; let ultimo = 0; let mostrado = 0; let taxaS = 0; let respingo = 0; let dito = -1;
  let alvo = 0; // o progresso que quem chamou informou
  let terminou = false; // concluir() foi chamado
  let timers = [];

  const depois = (ms, fn) => {
    const id = window.setTimeout(() => {
      timers = timers.filter((t) => t !== id);
      if (vivo) fn();
    }, reduzido ? 0 : Math.max(0, ms));
    timers.push(id);
  };
  const limparTimers = () => { timers.forEach(clearTimeout); timers = []; };

  const ir = (proxima) => {
    fase = proxima;
    tide.dataset.state = proxima;
    if (proxima === 'idle' || proxima === 'done') rotular();
    acordar();
  };

  /* O motor anda atrás de `alvo`: nunca volta e sempre mostra o arquivo chegando, mesmo que o progresso venha em
     degraus (o servidor só informa de tempos em tempos). */
  function avancar(dt) {
    if (fase !== 'run') return;
    const anterior = mostrado;
    const meta1 = terminou ? 1 : Math.min(alvo, 0.995);
    if (meta1 > mostrado) mostrado = Math.min(meta1, mostrado + Math.max((meta1 - mostrado) * Math.min(1, dt / 220), dt * 0.00004));
    anel.set(mostrado);

    /* taxa → ondulação: ataque rápido, soltura mais lenta */
    const inst = dt > 0 ? ((mostrado - anterior) / dt) * 1000 : 0;
    taxaS += (inst - taxaS) * (inst > taxaS ? 0.14 : 0.1);
    respingo *= 0.94;
    amp.set(reduzido ? 0 : Math.min(AMP_MAX, AMP_MAX * clamp(taxaS / CREST_AT) ** CREST_G + respingo));

    const pc = Math.round(mostrado * 100);
    if (pc !== dito) {
      medidor.setAttribute('aria-valuenow', String(pc));
      dito = pc;
    }
    if (terminou && mostrado >= 0.999 && !selando) selar();
  }

  function desenhar(dt) {
    let movendo = false;
    for (const c of todos) movendo = c.tick(dt) || movendo;

    const a = amp.v;
    if (a > 0.01) {
      faseOnda += (0.9 + 2.6 * (a / AMP_MAX)) * dt * 0.001 * TAU; // bate mais forte, não só mais alto
      movendo = true;
    }

    const sh = mixSh(mixSh(ARROW, SURF, aberto.v), CHECK, dobra.v);
    lamina.setAttribute('d', caminhoLamina(sh, a, faseOnda));
    haste.setAttribute('d', caminhoHaste(sh[1][1], hasteK.v, hasteY.v));
    haste.setAttribute('opacity', hasteO.v.toFixed(3));

    /* enquanto enche, o anel desenha sempre ao menos a ponta arredondada */
    const desenhado = conta ? Math.max(anel.v, 0.0035) : anel.v;
    arco.setAttribute('stroke-dashoffset', (CIRC * (1 - desenhado)).toFixed(3));

    ponto.setAttribute('opacity', voando ? '1' : '0');
    if (voando) {
      ponto.setAttribute('cy', mix(SURF[1][1], -R, voo.v).toFixed(2));
      const inchaco = Math.sin(Math.PI * voo.v) ** 0.55;
      ponto.setAttribute('r', (PIP_R + PIP_SWELL * inchaco).toFixed(2));
    }
    pct.textContent = `${Math.round(anel.v * 100)}%`;
    return movendo;
  }

  function laco(t) {
    const dt = ultimo ? Math.min(64, t - ultimo) : 16.7;
    ultimo = t;
    avancar(dt);
    const movendo = desenhar(dt);
    if (movendo || (fase !== 'idle' && fase !== 'done')) raf = requestAnimationFrame(laco);
    else { raf = 0; ultimo = 0; }
  }
  function acordar() {
    if (!raf && vivo) { ultimo = 0; raf = requestAnimationFrame(laco); }
  }

  /* ---- os tempos ---------------------------------------------------- */
  function pressionar() {
    if (fase === 'done') {
      if (manterConcluido) return;
      limparTimers();
      subir(txtOcioso);
      return;
    }
    if (fase !== 'idle') return;
    iniciar();
  }

  function iniciar() {
    if (fase !== 'idle') return;
    reduzido = reduzirMovimento();
    mostrado = 0; taxaS = 0; dito = -1; selando = false; voando = false; conta = false; terminou = false; alvo = 0;
    anel.set(0); dobra.set(0); voo.set(0); hasteY.set(0); hasteO.set(1);
    medidor.hidden = false;
    medidor.setAttribute('aria-valuenow', '0');

    /* o mergulho: a haste é engolida, a ponta abre plana e bate */
    ir('dive');
    status(txtRecebendo);
    respingo = reduzido ? 0 : 2.8;
    hasteK.to(0, T.dive * 0.62, inC, reduzido);
    aberto.to(1, T.dive, out, reduzido);

    const comecarCorrida = () => {
      voando = false;
      conta = true; // o ponto é a ponta do anel daqui em diante
      ir('run');
    };
    if (reduzido) comecarCorrida(); else {
      /* um ponto sai da corda e sobe reto até pousar no anel */
      depois(T.dive * 0.82, () => {
        voando = true;
        voo.set(0);
        voo.to(1, T.pip, out25, false);
        acordar();
        depois(T.pip, comecarCorrida);
      });
    }
    aoPressionar?.();
  }

  function selar() {
    selando = true;
    ir('seal');
    amp.to(0, 260, out, reduzido);
    anel.to(1, 200, out, reduzido);
    medidor.hidden = true;
    depois(300, () => {
      /* a linha plana se levanta como um ok */
      dobra.to(1, T.seal, out, reduzido);
      status(txtSalvo(tamanho));
      acordar();
      depois(T.seal, () => {
        ir('done');
        aoConcluir?.();
        if (!manterConcluido) depois(segurarMs, () => subir(txtOcioso));
      });
    });
  }

  function subir(textoFinal) {
    ir('rise');
    conta = false; // o anel pode agora rebobinar até o fim
    voando = false;
    amp.to(0, 260, out, reduzido);
    anel.to(0, T.rise * 0.95, io, reduzido);
    dobra.to(0, T.rise * 0.55, out, reduzido);
    depois(T.rise * 0.42, () => {
      /* a haste cai de volta de cima */
      hasteY.set(reduzido ? 0 : -18);
      hasteK.set(1);
      hasteO.set(reduzido ? 1 : 0);
      hasteO.to(1, 180, out, reduzido);
      aberto.to(0, T.rise * 0.72, out, reduzido);
      hasteY.to(0, T.rise * 0.78, out, reduzido);
      acordar();
      depois(T.rise * 0.86, () => {
        status(textoFinal);
        medidor.hidden = true;
        ir('idle');
      });
    });
  }

  botao.addEventListener('click', pressionar);
  arco.setAttribute('stroke-dasharray', CIRC.toFixed(3));
  status(txtOcioso);
  rotular();
  desenhar(0);

  return {
    /** Começa como se a pessoa tivesse apertado (ex.: página recarregada no meio de um download). */
    iniciar,
    /** Progresso real, 0..1. Só sobe. */
    definirProgresso(fracao) { alvo = Math.max(alvo, clamp(fracao)); acordar(); },
    /** O arquivo terminou de chegar: o anel fecha, a linha se levanta como um ok. `tam` aparece no texto final. */
    concluir(tam = '') { tamanho = tam; terminou = true; acordar(); },
    /** Deu errado (em qualquer ponto, até depois do ok): a seta volta e o texto embaixo explica. */
    cancelar(mensagem = txtOcioso) {
      if (!['dive', 'run', 'seal', 'done'].includes(fase)) return;
      limparTimers();
      selando = false;
      terminou = false;
      medidor.hidden = true;
      subir(mensagem);
    },
    definirNome(novoNome) { nomeAtual = novoNome; rotular(); },
    focar() { botao.focus({ preventScroll: true }); },
    get fase() { return fase; },
    get ocupado() { return fase !== 'idle' && fase !== 'done'; },
    destruir() {
      vivo = false;
      limparTimers();
      cancelAnimationFrame(raf);
      conteiner.textContent = '';
    },
  };
}
