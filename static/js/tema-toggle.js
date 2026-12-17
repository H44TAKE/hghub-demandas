/**
 * Botão de tema (claro/escuro) — porte para JS puro do "SunMoonThemeToggle".
 * A lua se põe e o sol nasce (ou o contrário) ao longo de um arco, sobre um céu que muda de
 * noite para dia, enquanto a página inteira se dissolve de um tema para o outro.
 *
 * Diferença para o original: ele guardava o tema por conta própria; aqui o dono do tema é
 * `ui.js` (`aplicarTema` / `alternarTema`, atributo `data-theme`, persistência por PC e por conta).
 * Este módulo só DESENHA o estado e reage ao evento `tema:alterado`. Importante: não importa
 * `ui.js` (o contrário é que acontece), para não criar dependência circular.
 *
 * Ícones: Lucide (ISC). Animação: Web Animations API, sem biblioteca.
 */

/** Duração da troca inteira, em ms; as cores da página se dissolvem no mesmo tempo. */
export const DURACAO_TEMA = 1740;

const LUA = { lado: -1, giro: 25 };
const SOL = { lado: 1, giro: 120 };
const RAIO_ARCO = 115;
const QUARTO_DE_VOLTA = Math.PI / 2;
const PASSOS = 30;
const CEU_NOITE = 'linear-gradient(180deg, #090f2a 0%, #16204b 60%, #2a2f66 100%)';
const CEU_DIA = 'linear-gradient(180deg, #4ea8ff 0%, #9fd3ff 60%, #e3f3ff 100%)';
const ESTRELAS = [
  { x: 24, y: 22, r: 1.6, t: 2100 },
  { x: 66, y: 16, r: 1.2, t: 2600 },
  { x: 80, y: 42, r: 1.8, t: 1900 },
  { x: 38, y: 58, r: 1.1, t: 2900 },
  { x: 58, y: 74, r: 1.4, t: 2300 },
  { x: 14, y: 72, r: 1.2, t: 2500 },
];
const EASING_CEU = 'cubic-bezier(0.65, 0, 0.35, 1)';

const SVG_LUA = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
const SVG_SOL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';

let transicaoAtual = null;

const reduzirMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Geometria ---------- */
// Os dois corpos andam sobre o mesmo círculo, centrado abaixo do botão, como uma abóbada de céu:
// ângulo 0 é o meio do botão; um quarto de volta é além do canto inferior.
function pontoNoArco(lado, angulo) {
  return { x: lado * RAIO_ARCO * Math.sin(angulo), y: RAIO_ARCO * (1 - Math.cos(angulo)) };
}

const suavizarEntrada = (t) => t * t * t;

function suavizarSaidaComRecuo(t) {
  const excesso = 1.4;
  return 1 + (excesso + 1) * (t - 1) ** 3 + excesso * (t - 1) ** 2;
}

function quadrosDePoente({ lado, giro }) {
  return Array.from({ length: PASSOS + 1 }, (_, i) => {
    const t = i / PASSOS;
    const percorrido = suavizarEntrada(t);
    const { x, y } = pontoNoArco(lado, percorrido * QUARTO_DE_VOLTA);
    return {
      offset: t,
      transform: `translate(${x}%, ${y}%) rotate(${lado * giro * percorrido}deg)`,
      opacity: t < 0.55 ? 1 : (1 - t) / 0.45,
    };
  });
}

function quadrosDeNascer({ lado, giro }) {
  return Array.from({ length: PASSOS + 1 }, (_, i) => {
    const t = i / PASSOS;
    const restante = 1 - suavizarSaidaComRecuo(t);
    const { x, y } = pontoNoArco(lado, restante * QUARTO_DE_VOLTA);
    return {
      offset: t,
      transform: `translate(${x}%, ${y}%) rotate(${lado * giro * restante}deg) scale(${1 - 0.28 * restante})`,
      opacity: Math.min(1, t / 0.3),
    };
  });
}

const QUADROS = {
  luaSePoe: quadrosDePoente(LUA),
  luaNasce: quadrosDeNascer(LUA),
  solSePoe: quadrosDePoente(SOL),
  solNasce: quadrosDeNascer(SOL),
};

/* ---------- Dissolver a página ---------- */
/**
 * Troca o tema com a página inteira se dissolvendo em vez de piscar. `aplicar()` é quem muda o
 * `data-theme`; roda no meio da transição.
 *
 * Usa a View Transitions API: o navegador tira um "retrato" da tela antiga e outro da nova e faz o
 * fade entre os dois na GPU. A versão anterior aplicava `transition` de cor em TODOS os elementos
 * por ~1,7s, o que recalculava o estilo da página inteira a cada quadro (quadros de 40–80ms numa
 * tela cheia = o "lag" ao trocar de tema). Sem suporte (ou com movimento reduzido) a troca é
 * instantânea, que também não trava. O CSS da dissolução está em `style.css` (seção 7b).
 */
export function trocarTemaComDissolucao(aplicar, duracao = DURACAO_TEMA) {
  if (duracao <= 0 || reduzirMovimento() || typeof document.startViewTransition !== 'function') {
    aplicar();
    return;
  }
  // Clique no meio da troca: só aplica; a transição em curso já mostra o estado novo ao vivo.
  if (transicaoAtual) {
    aplicar();
    return;
  }
  document.documentElement.style.setProperty('--tema-fade', `${duracao}ms`);
  const transicao = document.startViewTransition(aplicar);
  transicaoAtual = transicao;
  const limpar = () => { if (transicaoAtual === transicao) transicaoAtual = null; };
  transicao.finished.then(limpar, limpar);
}

/* ---------- O botão ---------- */
function montar(botao) {
  botao.classList.add('tema-toggle');
  botao.innerHTML = `
    <span class="tema-toggle__ceu" data-ceu="noite" aria-hidden="true" style="background:${CEU_NOITE}">
      ${ESTRELAS.map((e) => `<span class="tema-toggle__estrela" data-estrela style="left:${e.x}%;top:${e.y}%;width:${e.r * 2}px;height:${e.r * 2}px"></span>`).join('')}
    </span>
    <span class="tema-toggle__ceu" data-ceu="dia" aria-hidden="true" style="background:${CEU_DIA}"></span>
    <span class="tema-toggle__corpo tema-toggle__corpo--lua" data-corpo="lua" aria-hidden="true">${SVG_LUA}</span>
    <span class="tema-toggle__corpo tema-toggle__corpo--sol" data-corpo="sol" aria-hidden="true">${SVG_SOL}</span>`;
  return {
    lua: botao.querySelector('[data-corpo="lua"]'),
    sol: botao.querySelector('[data-corpo="sol"]'),
    noite: botao.querySelector('[data-ceu="noite"]'),
    dia: botao.querySelector('[data-ceu="dia"]'),
  };
}

/**
 * Liga o botão. `lerTema()` devolve o tema atual ('light' | 'dark'). O botão não decide nada:
 * quem clica dispara `data-action="toggle-theme"` (ver main.js) e este módulo acompanha o
 * evento `tema:alterado`, animando só quando a troca veio de um clique (`detail.persistir`).
 */
export function iniciarTemaToggle(botao, { duracao = DURACAO_TEMA, lerTema } = {}) {
  if (!botao) return () => {};
  const partes = montar(botao);
  let tema = lerTema();
  let voo = []; // animações em andamento (lua, sol, ceu noite, ceu dia)

  const repouso = (corpo, visivel) => {
    partes[corpo === LUA ? 'lua' : 'sol'].style.transform = visivel ? 'none' : `translate(${corpo.lado * RAIO_ARCO}%, ${RAIO_ARCO}%)`;
    partes[corpo === LUA ? 'lua' : 'sol'].style.opacity = visivel ? '1' : '0';
  };

  function pintarRepouso() {
    repouso(LUA, tema === 'dark');
    repouso(SOL, tema === 'light');
    partes.noite.style.opacity = tema === 'dark' ? '1' : '0';
    partes.dia.style.opacity = tema === 'light' ? '1' : '0';
    botao.dataset.state = tema;
    const proximo = tema === 'dark' ? 'claro' : 'escuro';
    botao.setAttribute('aria-label', `Mudar para o tema ${proximo}`);
    botao.title = `Tema ${proximo}`;
  }

  function trocarCorpos(proximo) {
    // Apertar de novo no meio do voo pede o tema anterior: é exatamente a troca em curso, de trás para frente.
    if (voo.length > 0) {
      voo.forEach((animacao) => animacao.reverse());
      return;
    }
    if (typeof partes.lua.animate !== 'function' || reduzirMovimento()) return;

    const paraClaro = proximo === 'light';
    const poente = (paraClaro ? partes.lua : partes.sol).animate(paraClaro ? QUADROS.luaSePoe : QUADROS.solSePoe, {
      duration: duracao * 0.65,
      fill: 'both',
    });
    const nascente = (paraClaro ? partes.sol : partes.lua).animate(paraClaro ? QUADROS.solNasce : QUADROS.luaNasce, {
      duration: duracao * 0.64,
      delay: duracao * 0.36,
      fill: 'both',
    });
    const opcoesCeu = { duration: duracao, easing: EASING_CEU, fill: 'both' };
    const par = [
      poente,
      nascente,
      partes.noite.animate([{ opacity: paraClaro ? 1 : 0 }, { opacity: paraClaro ? 0 : 1 }], opcoesCeu),
      partes.dia.animate([{ opacity: paraClaro ? 0 : 1 }, { opacity: paraClaro ? 1 : 0 }], opcoesCeu),
    ];
    voo = par;
    Promise.all(par.map((animacao) => animacao.finished)).then(
      () => {
        if (voo !== par) return;
        voo = [];
        par.forEach((animacao) => animacao.cancel());
      },
      (erro) => {
        // `cancel()` (ao destruir) rejeita com AbortError: é esperado, o resto é bug de verdade.
        if (!(erro instanceof DOMException && erro.name === 'AbortError')) throw erro;
      },
    );
  }

  // Estrelas que piscam devagar, cada uma no seu compasso.
  const cintilar = [];
  if (!reduzirMovimento() && typeof partes.noite.animate === 'function') {
    partes.noite.querySelectorAll('[data-estrela]').forEach((estrela, i) => {
      cintilar.push(estrela.animate([{ opacity: 0.35 }, { opacity: 1 }, { opacity: 0.35 }], {
        duration: ESTRELAS[i]?.t ?? 2400,
        delay: -i * 530,
        iterations: Infinity,
        easing: 'ease-in-out',
      }));
    });
  }

  function aoMudarTema(evento) {
    const novo = evento.detail?.tema === 'dark' ? 'dark' : 'light';
    if (novo === tema) return;
    tema = novo;
    pintarRepouso(); // o estado final já vale por baixo; a animação só cobre o caminho
    if (evento.detail?.persistir) trocarCorpos(novo);
    else { voo.forEach((animacao) => animacao.cancel()); voo = []; }
  }

  pintarRepouso();
  document.addEventListener('tema:alterado', aoMudarTema);

  return function destruir() {
    document.removeEventListener('tema:alterado', aoMudarTema);
    voo.forEach((animacao) => animacao.cancel());
    cintilar.forEach((animacao) => animacao.cancel());
  };
}
