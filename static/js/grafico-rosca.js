/**
 * Gráfico de rosca (donut) — porte para Chart.js do "c-chart-19" (shadcn/Recharts).
 *
 * O visual do original, ponto a ponto:
 *  - cada fatia com um degradê vertical da própria cor (opacidade 1 → 0,8)  →  `backgroundColor` scriptable
 *  - cantos arredondados (8) e espaço entre fatias, com contorno de 4px na cor do fundo  →  `borderRadius`,
 *    `spacing`, `borderColor`/`borderWidth`
 *  - sombra suave sob a rosca (`feDropShadow dy=8 σ=5 α=.2`)  →  plugin `sombra`
 *  - total grande no centro com uma legenda embaixo ("4.2k · Total Visits")  →  plugin `centro`
 *  - tooltip em cartão: quadradinho colorido + nome à esquerda, valor em negrito à direita  →  tooltip externo (HTML)
 *
 * Adaptações para o app: cores vêm dos tokens do tema (`--red`, `--surface`…), a legenda do Chart.js
 * continua (o original só tinha tooltip, mas aqui a legenda é o que diz o que cada cor significa sem
 * precisar passar o mouse) e o tooltip mostra também o percentual.
 *
 * Uso:
 *   graficoPrioridade = criarRosca(canvas, {
 *     rotulos: ['Alta', 'Média'], valores: [3, 5], cores: [token('--red'), token('--orange')],
 *     rotuloCentro: 'demandas',
 *   });
 * Devolve a instância do Chart (quem chama cuida do `destroy()`, como nos outros gráficos).
 */

import { escapar } from './state.js';

const RAIO_CANTOS = 8;
const ESPACO_ENTRE_FATIAS = 3;
const CONTORNO = 4;

const token = (nome) => getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
const temaEscuro = () => document.documentElement.getAttribute('data-theme') === 'dark';

/** '#rgb' / '#rrggbb' / 'rgb(...)' + alfa -> 'rgba(...)'. Outro formato volta como veio. */
function comAlfa(cor, alfa) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(cor || '');
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${alfa})`;
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(cor || '');
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alfa})` : cor;
}

/**
 * Degradê vertical da fatia: do topo da caixa que contém o setor até a base (o `objectBoundingBox`
 * do SVG original, que cada fatia calcula pra si). Na primeira passada de layout o elemento ainda não
 * tem geometria: volta a cor lisa, e o desenho seguinte já sai com degradê.
 */
function degradeDaFatia(contexto, cor) {
  const arco = contexto.element;
  if (!arco || !Number.isFinite(arco.outerRadius) || !Number.isFinite(arco.startAngle)) return cor;
  const { x, y, startAngle, endAngle, innerRadius, outerRadius } = arco;
  let minimo = Infinity;
  let maximo = -Infinity;
  const passos = Math.max(2, Math.ceil((endAngle - startAngle) / (Math.PI / 90)));
  for (let i = 0; i <= passos; i++) {
    const angulo = startAngle + ((endAngle - startAngle) * i) / passos;
    [innerRadius, outerRadius].forEach((raio) => {
      const yy = y + Math.sin(angulo) * raio;
      if (yy < minimo) minimo = yy;
      if (yy > maximo) maximo = yy;
    });
  }
  if (!(maximo > minimo)) return cor;
  const degrade = contexto.chart.ctx.createLinearGradient(0, minimo, 0, maximo);
  degrade.addColorStop(0, comAlfa(cor, 1));
  degrade.addColorStop(1, comAlfa(cor, 0.8));
  return degrade;
}

/* ---------- Plugins ---------- */
/** Sombra sob a rosca inteira: desenha as fatias uma vez com sombra e o desenho normal cobre por cima,
 * então sobra só a sombra que vaza para fora (sem uma fatia sombreando a vizinha). */
const sombra = {
  id: 'roscaSombra',
  beforeDatasetDraw(grafico, args) {
    if (args.index !== 0) return;
    const { ctx } = grafico;
    const dpr = grafico.currentDevicePixelRatio || 1; // sombra do canvas é em pixels do dispositivo, não da escala
    ctx.save();
    ctx.shadowColor = temaEscuro() ? 'rgba(0, 0, 0, 0.5)' : 'rgba(0, 0, 0, 0.2)';
    ctx.shadowBlur = 10 * dpr;
    ctx.shadowOffsetY = 8 * dpr;
    args.meta.data.forEach((arco) => arco.draw(ctx));
    ctx.restore();
  },
};

function pluginCentro(rotuloCentro, formatarTotal, total) {
  return {
    id: 'roscaCentro',
    afterDatasetsDraw(grafico) {
      const arco = grafico.getDatasetMeta(0).data[0];
      if (!arco) return;
      const { ctx } = grafico;
      const { x, y, innerRadius } = arco;
      const tamanho = Math.max(18, Math.min(30, innerRadius * 0.46));
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = token('--text');
      ctx.font = `700 ${tamanho}px ${token('--font-display') || 'sans-serif'}`;
      if ('fontVariantNumeric' in ctx) ctx.fontVariantNumeric = 'tabular-nums';
      ctx.fillText(formatarTotal(total), x, y);
      if (rotuloCentro) {
        ctx.fillStyle = token('--text-3');
        ctx.font = `500 12px ${token('--font') || 'sans-serif'}`;
        ctx.fillText(rotuloCentro, x, y + tamanho * 0.73);
      }
      ctx.restore();
    },
  };
}

/* ---------- Tooltip (cartão HTML, como o ChartTooltipContent do shadcn) ---------- */
function tooltipExterno({ cores, mostrarPercentual, total }) {
  return ({ chart, tooltip }) => {
    const pai = chart.canvas.parentNode;
    if (getComputedStyle(pai).position === 'static') pai.style.position = 'relative';
    let caixa = pai.querySelector(':scope > .rosca-tip');
    if (!caixa) {
      caixa = document.createElement('div');
      caixa.className = 'rosca-tip';
      caixa.setAttribute('role', 'tooltip');
      pai.appendChild(caixa);
    }
    if (tooltip.opacity === 0 || !tooltip.dataPoints?.length) {
      caixa.style.opacity = '0';
      return;
    }
    const ponto = tooltip.dataPoints[0];
    const valor = Number(ponto.raw);
    const percentual = total > 0 ? Math.round((valor / total) * 100) : 0;
    caixa.innerHTML = `
      <span class="rosca-tip__cor" style="background:${escapar(cores[ponto.dataIndex])}"></span>
      <span class="rosca-tip__rotulo">${escapar(ponto.label)}</span>
      <span class="rosca-tip__valor">${valor.toLocaleString('pt-BR')}${mostrarPercentual ? `<span class="rosca-tip__pct">${percentual}%</span>` : ''}</span>`;
    // Centrado na fatia, sem sair da caixa do gráfico.
    const largura = caixa.offsetWidth;
    const esquerda = Math.min(Math.max(tooltip.caretX, largura / 2), Math.max(pai.clientWidth - largura / 2, largura / 2));
    caixa.style.left = `${esquerda}px`;
    caixa.style.top = `${tooltip.caretY}px`;
    caixa.style.opacity = '1';
  };
}

/* ---------- API ---------- */
/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} cfg
 * @param {string[]} cfg.rotulos
 * @param {number[]} cfg.valores
 * @param {string[]} cfg.cores            uma cor (de token do tema) por fatia
 * @param {string}  [cfg.rotuloCentro]    texto pequeno sob o total ("demandas", "veículos"…)
 * @param {(n:number)=>string} [cfg.formatarTotal]
 * @param {boolean} [cfg.legenda=true]
 * @param {boolean} [cfg.mostrarPercentual=true]
 * @param {string}  [cfg.cutout='68%']    espessura do anel (68% = 65/95 do original)
 */
export function criarRosca(canvas, {
  rotulos, valores, cores, rotuloCentro = '', formatarTotal = (n) => n.toLocaleString('pt-BR'),
  legenda = true, mostrarPercentual = true, cutout = '68%',
}) {
  if (!canvas || typeof Chart === 'undefined') return null;

  const total = valores.reduce((a, b) => a + b, 0);
  const vazio = total === 0;
  const dados = vazio ? [1] : valores;
  const coresFatias = vazio ? [token('--surface-3')] : cores;
  const cor = (i) => coresFatias[i];

  const preenchimento = (contexto) => (vazio ? cor(contexto.dataIndex) : degradeDaFatia(contexto, cor(contexto.dataIndex)));

  return new Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: vazio ? ['Sem dados'] : rotulos,
      datasets: [{
        data: dados,
        backgroundColor: preenchimento,
        hoverBackgroundColor: preenchimento, // sem isto o hover escurece a cor e perde o degradê
        borderColor: token('--surface'),
        borderWidth: vazio ? 0 : CONTORNO,
        borderRadius: vazio ? 0 : RAIO_CANTOS,
        spacing: vazio ? 0 : ESPACO_ENTRE_FATIAS,
        hoverOffset: 0,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout,
      layout: { padding: { top: 4, left: 6, right: 6, bottom: 10 } }, // folga para a sombra que cai 8px
      // Entrada lenta e bem visível: a rosca gira abrindo do topo, fatia a fatia, em ~1,6 s.
      animation: { duration: 1600, easing: 'easeOutCubic', animateRotate: true, animateScale: false },
      plugins: {
        legend: {
          display: legenda && !vazio,
          position: 'bottom',
          labels: {
            padding: 16,
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 7,
            color: token('--text-2'),
            font: { family: 'Inter', size: 12, weight: '500' },
            // Gerador próprio da rosca (um item por FATIA). A legenda desenharia o degradê com as coordenadas da
            // fatia (fora do lugar), então ela usa a cor lisa.
            generateLabels: (grafico) => Chart.overrides.doughnut.plugins.legend.labels.generateLabels(grafico).map((item) => ({
              ...item, fillStyle: cor(item.index), strokeStyle: cor(item.index), lineWidth: 0, borderRadius: 0,
            })),
          },
        },
        tooltip: vazio
          ? { enabled: false }
          : { enabled: false, external: tooltipExterno({ cores: coresFatias, mostrarPercentual, total }) },
      },
    },
    plugins: [...(vazio ? [] : [sombra]), pluginCentro(rotuloCentro, formatarTotal, total)], // anel vazio não projeta sombra
  });
}
