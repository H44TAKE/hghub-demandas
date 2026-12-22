/**
 * O gato azul do carregamento, com um texto em onda que vai mudando de frase.
 * É sempre a TELA inteira branca (nos dois temas), só com o gato — nunca um cartão/pop-up.
 * Animação Lottie local (static/animacoes/gato.json) tocada pelo lottie-web "light" (static/vendor/lottie), sem internet.
 * Só aparece se passar de ESPERA_MS (resposta rápida não pisca nada) e, uma vez na tela, fica ao menos MINIMO_MS.
 */
const ESPERA_MS = 500;
const MINIMO_MS = 900;
const TROCA_MS = 2600;        // de quanto em quanto tempo a frase muda
const MAXIMO_MS = 60000;      // servidor travado: a tela sai, para não prender ninguém (a barra do topo continua)
const TOCADOR = '/static/vendor/lottie/lottie_light.min.js';
const DESENHO = '/static/animacoes/gato.json';

const FRASES = {
  Carregando: ['Carregando', 'Buscando os dados', 'Organizando tudo', 'Quase lá'],
  Entrando: ['Entrando', 'Preparando suas demandas', 'Quase lá'],
  Salvando: ['Salvando', 'Guardando as alterações', 'Quase lá'],
  Excluindo: ['Excluindo', 'Arrumando a casa', 'Quase lá'],
  Importando: ['Importando', 'Lendo a planilha', 'Conferindo os dados', 'Quase lá'],
  Atualizando: ['Atualizando', 'Conferindo a frota', 'Quase lá'],
  Saindo: ['Saindo', 'Até logo'],
};

let emVoo = 0;
let caixa = null;
let legenda = null;
let animacao = null;
let preparo = null;
let acao = 'Carregando';
let timerMostrar = 0;
let timerEsconder = 0;
let timerFrase = 0;
let timerMaximo = 0;
let visivelDesde = 0;

const semMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const visivel = () => Boolean(caixa?.classList.contains('is-visivel'));

function carregarTocador() {
  if (window.lottie) return Promise.resolve();
  return new Promise((ok, erro) => {
    const s = document.createElement('script');
    s.src = TOCADOR;
    s.onload = ok;
    s.onerror = erro;
    document.head.append(s);
  });
}

/** Baixa o tocador e o desenho uma única vez (chamado cedo, para o gato já estar pronto quando for preciso). */
export function prepararGato() {
  preparo ??= Promise.all([carregarTocador(), fetch(DESENHO).then((r) => r.json())])
    .then(([, dados]) => {
      caixa = document.createElement('div');
      caixa.className = 'gato-carregando';
      caixa.setAttribute('role', 'status');
      const palco = document.createElement('div');
      palco.className = 'gato-carregando__desenho';
      legenda = document.createElement('p');
      legenda.className = 'gato-carregando__texto';
      caixa.append(palco, legenda);
      document.body.append(caixa);
      animacao = window.lottie.loadAnimation({
        container: palco,
        renderer: 'svg',
        loop: true,
        autoplay: false,
        animationData: dados,
        // o gato foi desenhado à direita do centro (o rabo balança): desloca a "câmera" para ele ficar sobre o texto
        rendererSettings: { viewBoxSize: '20 0 280 200' },
      });
    })
    .catch(() => { preparo = null; /* sem o gato o app segue igual: a barra no topo continua */ });
  return preparo;
}

/**
 * Texto em onda ("Shimmer Text" do ShadcnSpace, portado sem React): cada letra, uma depois da outra, sobe, gira um
 * pouco, cresce e acende. Mesmos valores do original: duração 1s, x 2, y -2, z 1, escala 1.1, giro 20°.
 */
function escrever(frase) {
  const letras = [...`${frase}…`];
  legenda.setAttribute('aria-label', frase);
  legenda.replaceChildren(...letras.map((letra) => {
    const fora = document.createElement('span'); // entrada da frase
    const dentro = document.createElement('span'); // a onda
    fora.setAttribute('aria-hidden', 'true');
    dentro.textContent = letra;
    fora.append(dentro);
    return fora;
  }));
  if (semMovimento()) return;

  const estilo = getComputedStyle(legenda);
  const base = estilo.getPropertyValue('--cor-base').trim();
  const brilho = estilo.getPropertyValue('--cor-brilho').trim();
  const duracao = 1000;
  const pausa = letras.length * 50;
  const total = duracao + pausa;
  const parada = { transform: 'translate3d(0, 0, 0) rotateY(0deg) scale(1)', color: base };

  [...legenda.children].forEach((fora, i) => {
    fora.animate(
      [{ opacity: 0, transform: 'translateY(10px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
      { duration: 420, delay: i * 18, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' },
    );
    fora.firstChild.animate(
      [
        { ...parada, offset: 0, easing: 'ease-in-out' },
        { transform: 'translate3d(2px, -2px, 1px) rotateY(20deg) scale(1.1)', color: brilho, offset: duracao / 2 / total, easing: 'ease-in-out' },
        { ...parada, offset: duracao / total },
        { ...parada, offset: 1 },
      ],
      { duration: total, delay: (i * duracao) / letras.length, iterations: Infinity },
    );
  });
}

/** A frase atual sai para cima e a próxima entra letra por letra. */
function comecarFrases() {
  window.clearTimeout(timerFrase);
  const frases = FRASES[acao] ?? [acao];
  let i = 0;
  escrever(frases[0]);
  const proxima = () => {
    // chega na última ("Quase lá") e fica nela
    if (i >= frases.length - 1 || !visivel()) return;
    timerFrase = window.setTimeout(() => {
      const sair = semMovimento() ? null : legenda.animate(
        [{ opacity: 1, transform: 'none', filter: 'blur(0)' }, { opacity: 0, transform: 'translateY(-8px)', filter: 'blur(4px)' }],
        { duration: 220, easing: 'ease-in', fill: 'forwards' },
      );
      timerFrase = window.setTimeout(() => {
        i += 1;
        escrever(frases[i]);
        sair?.cancel();
        proxima();
      }, sair ? 220 : 0);
    }, TROCA_MS);
  };
  proxima();
}

function exibir() {
  if (!caixa || !emVoo) return;
  visivelDesde = performance.now();
  document.body.classList.add('tem-tela-gato');
  caixa.classList.add('is-visivel');
  window.clearTimeout(timerMaximo);
  timerMaximo = window.setTimeout(ocultar, MAXIMO_MS);
  // quem pede menos movimento vê o gato parado
  if (semMovimento()) animacao.goToAndStop(20, true);
  else animacao.play();
  comecarFrases();
}

/** @param {string} [oQue]  o que está acontecendo: uma das chaves de FRASES. */
export function mostrarGato(oQue = 'Carregando') {
  window.clearTimeout(timerEsconder);
  // um carregamento que venha no meio de uma gravação não apaga o "Salvando"
  const ignora = oQue === 'Carregando' && (emVoo > 0 || visivel());
  if (!ignora && oQue !== acao) {
    acao = oQue;
    if (visivel()) comecarFrases();
  }
  emVoo += 1;
  if (emVoo > 1 || visivel()) return;
  window.clearTimeout(timerMostrar);
  timerMostrar = window.setTimeout(() => prepararGato().then(exibir), ESPERA_MS);
}

function ocultar() {
  window.clearTimeout(timerFrase);
  window.clearTimeout(timerMaximo);
  caixa.classList.remove('is-visivel');
  document.body.classList.remove('tem-tela-gato');
  timerEsconder = window.setTimeout(() => animacao.stop(), 300);
}

export function esconderGato() {
  emVoo = Math.max(0, emVoo - 1);
  if (emVoo) return;
  window.clearTimeout(timerMostrar);
  if (!visivel()) return;
  const falta = Math.max(0, MINIMO_MS - (performance.now() - visivelDesde));
  timerEsconder = window.setTimeout(ocultar, falta);
}
