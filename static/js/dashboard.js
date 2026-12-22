/**
 * Visão geral: indicadores, gráficos do Chart.js e prazos em foco.
 */

import { api } from './api.js';
import {
  state, el, escapar, cortar, plural, dataBR, paraData, venceEm, diasAte, todasAsTarefas, normalizar,
} from './state.js';
import { esqueleto, toast, navegar } from './ui.js';
import { criarRosca } from './grafico-rosca.js';

let graficoPastas = null;
let graficoPrioridade = null;
let ultimasMetricas = null;

function token(nome) {
  return getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
}

/* ---------- Indicadores ---------- */
const ATENCAO = [
  { chave: 'atrasadas', rotulo: 'Atrasadas', icone: 'ph-warning', tom: 'red', nota: 'Prazo estourado', ok: 'Nenhuma atrasada' },
  { chave: 'alta_prioridade', rotulo: 'Alta prioridade', icone: 'ph-arrow-up', tom: 'orange', nota: 'Em aberto e urgentes', ok: 'Nenhuma urgente' },
  { chave: 'bloqueadas', rotulo: 'Bloqueadas', icone: 'ph-lock-simple', tom: 'neutral', nota: 'Esperando dependências', ok: 'Nenhuma bloqueada' },
];

const RESUMO = [
  { chave: 'total', rotulo: 'Registradas' },
  { chave: 'pendentes', rotulo: 'Pendentes' },
  { chave: 'andamento', rotulo: 'Em andamento' },
  { chave: 'concluidas', rotulo: 'Concluídas' },
  { chave: 'taxa_cumprimento', rotulo: 'Prazos cumpridos', sufixo: '%' },
];

function renderIndicadores(cards) {
  const container = el('kpis');
  if (!container) return;
  container.classList.add('kpis--v2');

  // O que exige ação vem primeiro e ganha peso; o restante e contexto, em linha (sem 8 cartoes iguais).
  const itens = ATENCAO.map((i) => {
    const n = cards[i.chave] ?? 0;
    return `
      <div class="atencao__item atencao__item--${n > 0 ? i.tom : 'zero'}">
        <span class="atencao__icone"><i class="ph ${n > 0 ? i.icone : 'ph-check-circle'}"></i></span>
        <span class="atencao__numero">${n}</span>
        <span class="atencao__rotulo">${escapar(i.rotulo)}</span>
        <span class="atencao__nota">${escapar(n > 0 ? i.nota : i.ok)}</span>
      </div>`;
  }).join('');

  const resumo = RESUMO.map((i) => `
      <div class="resumo__item">
        <dt>${escapar(i.rotulo)}</dt>
        <dd>${cards[i.chave] ?? 0}${i.sufixo ? `<small>${i.sufixo}</small>` : ''}</dd>
      </div>`).join('');

  container.innerHTML = `
    <section class="atencao" aria-label="Precisa de atenção">${itens}</section>
    <dl class="resumo">${resumo}</dl>`;
}

/* ---------- Gráficos ---------- */
function opcoesBase() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 420, easing: 'easeOutQuart' },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: token('--text'),
        titleColor: token('--surface'),
        bodyColor: token('--surface'),
        padding: 11,
        cornerRadius: 8,
        displayColors: true,
        boxPadding: 4,
        titleFont: { family: 'Inter Tight', size: 12.5, weight: '600' },
        bodyFont: { family: 'Inter', size: 12 },
      },
    },
  };
}

function renderGraficoPastas(dados) {
  const canvas = el('chart-pastas');
  if (!canvas || typeof Chart === 'undefined') return;

  graficoPastas?.destroy();

  const vazio = !dados.length;
  const labels = vazio ? ['Sem pastas'] : dados.map((d) => cortar(d.nome, 14));

  graficoPastas = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Concluídas',
          data: vazio ? [0] : dados.map((d) => d.concluidas),
          backgroundColor: token('--green'),
          borderRadius: 5,
          maxBarThickness: 34,
        },
        {
          label: 'Pendentes',
          data: vazio ? [0] : dados.map((d) => d.pendentes),
          backgroundColor: token('--gold'),
          borderRadius: 5,
          maxBarThickness: 34,
        },
      ],
    },
    options: {
      ...opcoesBase(),
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          border: { display: false },
          ticks: { color: token('--text-2'), font: { family: 'Inter', size: 11.5, weight: '500' } },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: token('--border-soft') },
          border: { display: false },
          ticks: { color: token('--text-3'), font: { family: 'Inter', size: 11.5 }, precision: 0 },
        },
      },
    },
  });
}

function renderGraficoPrioridade(distribuicao) {
  const canvas = el('chart-prioridade');
  if (!canvas || typeof Chart === 'undefined') return;

  graficoPrioridade?.destroy();

  const valores = [distribuicao.Alta || 0, distribuicao['Média'] || 0, distribuicao.Baixa || 0];

  // Visual da rosca (degradê, cantos, sombra, total no centro, tooltip): ver grafico-rosca.js.
  graficoPrioridade = criarRosca(canvas, {
    rotulos: ['Alta', 'Média', 'Baixa'],
    valores,
    cores: [token('--red'), token('--orange'), token('--text-3')],
    rotuloCentro: plural(valores.reduce((a, b) => a + b, 0), 'demanda', 'demandas'),
  });
}

/* ---------- Listas ---------- */
function renderRanking(containerId, itens, rotuloVazio) {
  const container = el(containerId);
  if (!container) return;

  if (!itens.length) {
    container.innerHTML = `<div class="empty empty--sm"><p class="empty__text">${escapar(rotuloVazio)}</p></div>`;
    return;
  }

  const maximo = Math.max(...itens.map((i) => i.total));
  container.innerHTML = itens.map((item) => `
    <div class="rank__row">
      <span class="rank__name">${escapar(item.nome)}</span>
      <span class="rank__bar"><span style="width:${Math.round((item.total / maximo) * 100)}%"></span></span>
      <span class="rank__value">${item.total}</span>
    </div>`).join('');
}

function renderPrazos() {
  const container = el('deadline-list');
  if (!container) return;

  const pendentes = todasAsTarefas()
    .filter((tarefa) => !tarefa.concluida && venceEm(tarefa))
    .map((tarefa) => ({ tarefa, dias: diasAte(venceEm(tarefa)) }))
    .filter((item) => item.dias !== null)
    .sort((a, b) => a.dias - b.dias);

  const atrasadas = pendentes.filter((i) => i.dias < 0).slice(0, 4);
  const proximas = pendentes.filter((i) => i.dias >= 0).slice(0, 8);
  const lista = [...atrasadas, ...proximas];

  if (!lista.length) {
    container.innerHTML = `
      <div class="empty empty--sm">
        <div class="empty__icon" style="background:var(--green-soft);color:var(--green)"><i class="ph ph-check-circle"></i></div>
        <p class="empty__title">Tudo em dia</p>
        <p class="empty__text">Nenhuma demanda em aberto com prazo definido.</p>
      </div>`;
    return;
  }

  container.innerHTML = lista.map(({ tarefa, dias }) => {
    let estilo = 'background:var(--surface-3);color:var(--text-2)';
    let cor = 'color:var(--text-3)';
    let icone = 'ph-calendar-blank';
    let texto = `Em ${dias} ${plural(dias, 'dia', 'dias')}`;

    if (dias < 0) {
      const atraso = Math.abs(dias);
      estilo = 'background:var(--red-soft);color:var(--red)';
      cor = 'color:var(--red)';
      icone = 'ph-warning-circle';
      texto = `${atraso} ${plural(atraso, 'dia', 'dias')} de atraso`;
    } else if (dias === 0) {
      estilo = 'background:var(--gold-soft);color:var(--gold-ink)';
      cor = 'color:var(--gold-ink)';
      icone = 'ph-fire';
      texto = 'Vence hoje';
    } else if (dias === 1) {
      estilo = 'background:var(--gold-soft);color:var(--gold-ink)';
      cor = 'color:var(--gold-ink)';
      icone = 'ph-clock';
      texto = 'Vence amanhã';
    } else if (dias <= 3) {
      estilo = 'background:var(--brand-soft);color:var(--brand)';
      cor = 'color:var(--brand)';
      icone = 'ph-calendar-dot';
    }

    return `
      <button class="deadline" data-action="edit-task" data-id="${escapar(tarefa.id)}">
        <span class="deadline__mark" style="${estilo}"><i class="ph ${icone}"></i></span>
        <span class="deadline__body">
          <span class="deadline__title">${escapar(tarefa.titulo)}</span>
          <span class="deadline__meta">${escapar(tarefa.projetoNome)}</span>
          <span class="deadline__when" style="${cor}">
            <i class="ph ph-calendar-blank"></i>${escapar(texto)} · ${dataBR(venceEm(tarefa))}
          </span>
        </span>
      </button>`;
  }).join('');
}

/* ---------- Filtro por setor (só Conta Mestre) ---------- */
function prepararFiltroSetor() {
  const bloco = el('dash-filtro-setor');
  const select = el('dash-setor');
  if (!bloco || !select) return;

  if (!state.usuario?.conta_mestre) {
    bloco.classList.add('hidden');
    return;
  }

  bloco.classList.remove('hidden');
  const atual = select.value;
  select.innerHTML = '<option value="">Todos os setores</option>'
    + (state.dados.setores || []).map((nome) => `<option value="${escapar(nome)}">${escapar(nome)}</option>`).join('');
  select.value = atual || '';
}

export function mudarSetorDashboard() {
  renderDashboard();
}

/* ---------- Concluídas por mês ---------- */
const chaveDoMes = (data) => `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;
let mesEscolhido = '';

const PREVIA_CONCLUIDAS = 6;

const nomeDoMes = (chave, opcoes) => new Date(`${chave}-01T12:00:00`).toLocaleDateString('pt-BR', opcoes).replace('.', '');
const tituloDoMes = (chave, total) => `${total} ${plural(total, 'concluída', 'concluídas')} em ${nomeDoMes(chave, { month: 'long', year: 'numeric' })}`;

/** Demandas concluídas nos últimos 12 meses, por mês, respeitando o seletor de setor. */
function concluidasPorMes() {
  const setor = state.usuario?.conta_mestre ? (el('dash-setor')?.value || '') : '';
  const porMes = new Map();
  const hoje = new Date();
  for (let i = 11; i >= 0; i -= 1) porMes.set(chaveDoMes(new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)), []);

  state.dados.pastas.filter((pasta) => !setor || pasta.setor === setor).forEach((pasta) => {
    (pasta.projetos || []).forEach((projeto) => (projeto.tarefas || []).forEach((tarefa) => {
      const data = tarefa.concluida && paraData(tarefa.data_conclusao);
      if (data) porMes.get(chaveDoMes(data))?.push({ tarefa, data, onde: `${pasta.nome} › ${projeto.nome}` });
    }));
  });

  porMes.forEach((itens) => itens.sort((a, b) => b.data - a.data));
  if (!porMes.has(mesEscolhido)) mesEscolhido = chaveDoMes(hoje);
  return porMes;
}

const itemConcluido = ({ tarefa, data, onde }) => `
    <button type="button" class="concl__item" data-action="edit-task" data-id="${escapar(tarefa.id)}">
      <i class="ph-fill ph-check-circle"></i>
      <span class="concl__texto"><strong>${escapar(tarefa.titulo)}</strong><span>${escapar(onde)}</span></span>
      <span class="concl__quem">${escapar(tarefa.responsavel_id ? tarefa.responsavel_nome : 'Sem responsável')}</span>
      <span class="concl__data num">${dataBR(data).slice(0, 5)}</span>
    </button>`;

const semConcluidas = (texto) => `<div class="empty empty--sm"><p class="empty__text">${texto}</p></div>`;

/** Barras dos 12 meses; a escolhida mostra uma prévia e o botão para ver todas. */
function renderConcluidasPorMes() {
  const barras = el('concl-barras');
  const lista = el('concl-lista');
  if (!barras || !lista) return;

  const porMes = concluidasPorMes();
  const maximo = Math.max(1, ...[...porMes.values()].map((itens) => itens.length));

  barras.innerHTML = [...porMes].map(([chave, itens]) => `
    <button type="button" class="concl__mes ${chave === mesEscolhido ? 'is-on' : ''}" data-action="concluidas-mes" data-mes="${chave}"
            aria-pressed="${chave === mesEscolhido}" title="${tituloDoMes(chave, itens.length)}">
      <span class="concl__total num">${itens.length}</span>
      <span class="concl__trilho"><span class="concl__barra" style="height:${(itens.length / maximo) * 100}%"></span></span>
      <span class="concl__rotulo">${nomeDoMes(chave, { month: 'short' })}<small>${chave.slice(2, 4)}</small></span>
    </button>`).join('');

  const itens = porMes.get(mesEscolhido);
  el('concl-titulo').textContent = tituloDoMes(mesEscolhido, itens.length);
  lista.innerHTML = itens.length ? itens.slice(0, PREVIA_CONCLUIDAS).map(itemConcluido).join('')
    : semConcluidas('Nenhuma demanda concluída neste mês.');
  const botao = el('concl-todas');
  botao.classList.toggle('hidden', itens.length <= PREVIA_CONCLUIDAS);
  botao.textContent = `Mostrar todas (${itens.length})`;
}

/** Tela com todas as concluídas do mês escolhido, com busca. */
export function renderTelaConcluidas() {
  const lista = el('concl-tela-lista');
  if (!lista) return;
  const busca = el('concl-busca');
  if (!busca.dataset.ligada) {
    busca.dataset.ligada = '1';
    busca.addEventListener('input', renderTelaConcluidas);
  }
  const itens = concluidasPorMes().get(mesEscolhido);
  const termo = normalizar(busca.value);
  const visiveis = itens.filter(({ tarefa, onde }) => normalizar(`${tarefa.titulo} ${onde} ${tarefa.responsavel_nome || ''}`).includes(termo));
  el('concl-tela-titulo').textContent = tituloDoMes(mesEscolhido, itens.length);
  lista.innerHTML = visiveis.length ? visiveis.map(itemConcluido).join('') : semConcluidas('Nada encontrado.');
}

export function abrirTodasConcluidas() {
  el('concl-busca').value = '';
  navegar('concluidas');
}

export function escolherMesConcluidas(chave) {
  mesEscolhido = chave;
  renderConcluidasPorMes();
}

/* ---------- Orquestração ---------- */
export async function renderDashboard() {
  prepararFiltroSetor();
  renderConcluidasPorMes();

  const kpis = el('kpis');
  if (kpis && !kpis.children.length) {
    kpis.innerHTML = Array.from({ length: 8 }, () =>
      '<div class="kpi"><div class="skeleton" style="height:64px"></div></div>').join('');
  }

  try {
    const setor = state.usuario?.conta_mestre ? (el('dash-setor')?.value || null) : null;
    const metricas = await api.dashboard(setor);
    ultimasMetricas = metricas;

    renderIndicadores(metricas.cards || {});
    renderGraficoPastas(metricas.grafico || []);
    renderGraficoPrioridade(metricas.grafico_prioridade || {});
    renderRanking('rank-responsaveis', metricas.grafico_responsaveis || [], 'Nenhuma demanda atribuída ainda.');
    renderRanking('rank-cidades', metricas.grafico_cidades || [], 'Nenhuma cidade informada ainda.');
    renderPrazos();
  } catch (erro) {
    if (kpis) {
      kpis.innerHTML = `<div class="kpi" style="grid-column:1/-1">
        <p class="kpi__label">Não foi possível carregar os indicadores.</p>
      </div>`;
    }
  }
}

/* Os gráficos leem cores dos tokens CSS: ao trocar o tema, precisam ser refeitos. */
document.addEventListener('tema:alterado', () => {
  if (!ultimasMetricas || state.view !== 'dashboard') return;
  renderGraficoPastas(ultimasMetricas.grafico || []);
  renderGraficoPrioridade(ultimasMetricas.grafico_prioridade || {});
});

export { esqueleto };
