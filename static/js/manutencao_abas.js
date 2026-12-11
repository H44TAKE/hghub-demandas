/**
 * Abas da planilha: na tela de Manutenção, uma aba para cada aba VISÍVEL do .xlsx, com o mesmo
 * nome e na mesma ordem (backend/manutencao_abas.py). Cada aba mostra um resumo por status e uma
 * tabela fiel às colunas da planilha, com busca, filtros, ordenação por coluna e "mostrar mais".
 *
 * As abas criadas pelo app (Dashboard, Cadastro de Frota, Agendar Demanda) não passam por aqui.
 * "Revisões e óleo" é a única aba editável: as linhas vêm da lista de veículos que a tela já tem
 * em memória (manutencao.js), para uma edição feita no app aparecer na hora, e clicar na linha abre
 * os campos editáveis logo abaixo dela.
 */

import { api } from './api.js';
import { el, escapar } from './state.js';
import { esqueleto } from './ui.js';
import { badgeDoStatus, iconeDoStatus, rotuloStatus, formatarKm, dataBRSimples } from './manutencao_comum.js';

const LINHAS_POR_PAGINA = 50;
// Ordem de exibição: o que está em dia vem primeiro, depois a vencer, depois vencidos.
const ORDEM_STATUS = { 'EM DIA': 0, 'PROGRAMAR PARADA': 1, 'PARAR URGENTE': 2 };
const ROTULO_CHIP = { todos: 'Todos', em_dia: 'Em dia', a_vencer: 'A vencer', vencidos: 'Vencidos', sem_dado: 'Sem dado' };
const STATUS_DO_CHIP = { vencidos: 'PARAR URGENTE', a_vencer: 'PROGRAMAR PARADA', em_dia: 'EM DIA' };
const CHAVE_REVISOES = 'revisoes';

let listaAbas = null;          // [{chave, titulo, icone, descricao, conhecida}] na ordem da planilha
let promessaLista = null;
const dadosPorAba = new Map(); // chave -> resposta de /api/manutencao/aba/<chave>
let abaAtiva = null;

// Estado da tabela (zerado ao trocar de aba)
let busca = '';
let filtroStatus = 'todos';
let filtroTipo = 'todos';
let ordenacao = null; // { coluna, direcao: 1 | -1 }
let limite = LINHAS_POR_PAGINA;

// Ganchos da tela principal (manutencao.js) para a aba editável "Revisões e óleo".
let contexto = {
  linhasRevisoes: () => null, // linhas montadas da lista de veículos em memória (ou null)
  detalheRevisao: () => '',   // HTML dos campos editáveis de um veículo (por cod)
  revisaoAberta: () => false, // se a linha daquele cod está expandida
};

export function configurarAbasPlanilha(ganchos) {
  contexto = { ...contexto, ...ganchos };
}

/* ==========================================================
 * Lista de abas (botões da barra de navegação)
 * ========================================================== */
/** Esquece os dados das abas (a próxima visita busca de novo). `manterLista` preserva os botões;
 * `manterAba` preserva uma aba (ex.: "Revisões e óleo", cujas linhas vêm da lista em memória). */
export function invalidarAbasPlanilha({ manterLista = false, manterAba = null } = {}) {
  if (!manterLista) {
    listaAbas = null;
    promessaLista = null;
  }
  [...dadosPorAba.keys()].forEach((chave) => {
    if (chave !== manterAba) dadosPorAba.delete(chave);
  });
}

export function abaPlanilhaAtiva() {
  return abaAtiva;
}

/** Busca a lista de abas (uma vez por carga de dados) e desenha os botões na barra. */
/** `abaTela` é a aba aberta na tela agora (ex.: 'dashboard' ou 'planilha:frota'), para marcar o botão ativo. */
export async function carregarBotoesAbasPlanilha(abaTela = '') {
  const alvo = el('manut-tabs-planilha');
  if (!alvo) return;
  if (!promessaLista) {
    promessaLista = api.abasPlanilha()
      .then((resposta) => {
        listaAbas = resposta.configurado === false ? [] : (resposta.abas || []);
        return listaAbas;
      })
      .catch(() => {
        promessaLista = null;
        return null;
      });
  }
  const abas = await promessaLista;
  if (abas === null) {
    alvo.innerHTML = '<span class="mtab mtab--aviso"><i class="ph ph-warning"></i> Abas da planilha indisponíveis</span>';
    return;
  }
  alvo.innerHTML = abas.map((aba) => `
    <button type="button" class="mtab${abaTela === `planilha:${aba.chave}` ? ' is-active' : ''}" data-action="manut-tab" data-tab="planilha:${escapar(aba.chave)}" title="Aba &quot;${escapar(aba.titulo)}&quot; da planilha">
      <i class="ph ${escapar(aba.icone)}"></i> ${escapar(aba.titulo)}
    </button>`).join('');
}

/* ==========================================================
 * Abrir uma aba
 * ========================================================== */
export async function abrirAbaPlanilha(chave) {
  if (abaAtiva !== chave) {
    abaAtiva = chave;
    busca = '';
    filtroStatus = 'todos';
    filtroTipo = 'todos';
    ordenacao = null;
    limite = LINHAS_POR_PAGINA;
  }
  const painel = el('manut-painel-planilha');
  if (!painel) return;

  if (dadosPorAba.has(chave)) {
    renderizarAbaPlanilha();
    return;
  }
  painel.innerHTML = `<div class="maba">${esqueleto(1, 72)}${esqueleto(6, 44)}</div>`;
  try {
    const resposta = await api.abaPlanilha(chave);
    if (abaAtiva !== chave) return; // a pessoa já trocou de aba enquanto carregava
    if (resposta.configurado === false || !resposta.aba) {
      painel.innerHTML = estadoVazio('ph-plug', 'Integração ainda não configurada', resposta.mensagem || '');
      return;
    }
    dadosPorAba.set(chave, resposta.aba);
    renderizarAbaPlanilha();
  } catch (erro) {
    if (abaAtiva !== chave) return;
    painel.innerHTML = estadoVazio('ph-warning', 'Não foi possível carregar esta aba agora.', erro.message || 'Tente atualizar em instantes.');
  }
}

function estadoVazio(icone, titulo, texto) {
  return `<div class="card empty">
    <div class="empty__icon"><i class="ph ${icone}"></i></div>
    <p class="empty__title">${escapar(titulo)}</p>
    ${texto ? `<p class="empty__text">${escapar(texto)}</p>` : ''}
  </div>`;
}

/* ==========================================================
 * Montagem da tela da aba
 * ========================================================== */
function linhasDaAba(dados) {
  if (dados.chave === CHAVE_REVISOES) {
    const locais = contexto.linhasRevisoes();
    if (locais) return locais;
  }
  return dados.linhas || [];
}

/** Colunas que têm algum valor em alguma linha (uma coluna 100% vazia na planilha só ocuparia espaço). */
function colunasVisiveis(dados, linhas) {
  // Status, placa e caixas de seleção (ex.: "Liberado", tudo "Não" ainda é informação) sempre aparecem.
  return (dados.colunas || []).filter((c) => ['status', 'placa', 'bool'].includes(c.tipo)
    || linhas.some((l) => {
      const v = l.valores?.[c.chave];
      return v !== null && v !== undefined && v !== '' && v !== false;
    }));
}

function statusDaLinha(linha) {
  if (linha.fora_cadastro) return null; // placa fora de Frota/info-carretas: não entra na conta de status
  return ORDEM_STATUS[linha.status] !== undefined ? linha.status : null;
}

function contarStatus(linhas) {
  const contagem = { todos: linhas.length, vencidos: 0, a_vencer: 0, em_dia: 0, sem_dado: 0, fora: 0 };
  linhas.forEach((l) => {
    if (l.fora_cadastro) {
      contagem.fora += 1;
      return;
    }
    const s = statusDaLinha(l);
    if (s === 'PARAR URGENTE') contagem.vencidos += 1;
    else if (s === 'PROGRAMAR PARADA') contagem.a_vencer += 1;
    else if (s === 'EM DIA') contagem.em_dia += 1;
    else contagem.sem_dado += 1;
  });
  return contagem;
}

function numeroBR(n) {
  return Number(n).toLocaleString('pt-BR');
}

function htmlResumo(dados, linhas) {
  const tile = (rotulo, valorTile, sub, classe, icone) => `
    <div class="mdet-kpi mdet-kpi--${classe}">
      <p class="mdet-kpi__valor">${numeroBR(valorTile)}</p>
      <p class="mdet-kpi__rotulo"><i class="ph ${icone}"></i>${rotulo}</p>
      ${sub ? `<p class="mdet-kpi__sub">${sub}</p>` : ''}
    </div>`;

  if (dados.com_status) {
    const c = contarStatus(linhas);
    const conhecidos = c.em_dia + c.a_vencer + c.vencidos;
    const pct = (n) => (conhecidos ? `${Math.round((n / conhecidos) * 100)}%` : '');
    const notas = [c.sem_dado ? `${c.sem_dado} sem status` : '', c.fora ? `+${c.fora} fora do cadastro` : ''].filter(Boolean);
    return `<div class="mdet-kpis maba-kpis">
      ${tile('Linhas', c.todos - c.fora, notas.length ? notas.join(' · ') : 'todas com status', 'brand', 'ph-rows')}
      ${tile('Em dia', c.em_dia, pct(c.em_dia), 'green', 'ph-check-circle')}
      ${tile('A vencer', c.a_vencer, pct(c.a_vencer), 'gold', 'ph-warning')}
      ${tile('Vencidos', c.vencidos, pct(c.vencidos), 'red', 'ph-warning-circle')}
    </div>`;
  }

  const cavalos = linhas.filter((l) => l.tipo === 'Cavalo').length;
  const carretas = linhas.filter((l) => l.tipo === 'Carreta').length;
  const ocultos = linhas.filter((l) => l.oculto).length;
  const semTipo = linhas.length - cavalos - carretas;
  return `<div class="mdet-kpis maba-kpis">
    ${tile('Linhas', linhas.length, '', 'brand', 'ph-rows')}
    ${tile('Cavalos', cavalos, '', 'brand', 'ph-truck')}
    ${tile('Carretas', carretas, '', 'brand', 'ph-truck-trailer')}
    ${tile(ocultos ? 'Ocultos no app' : 'Sem cadastro', ocultos || semTipo, ocultos ? 'desligados em Gerenciar' : 'placa fora de Frota e info-carretas', 'gold', ocultos ? 'ph-eye-slash' : 'ph-question')}
  </div>`;
}

function htmlFiltros(dados, linhas) {
  const partes = [];
  if (dados.com_status) {
    const c = contarStatus(linhas);
    partes.push(Object.keys(ROTULO_CHIP)
      .filter((chave) => chave === 'todos' || c[chave] > 0)
      .map((chave) => `<button type="button" class="chip ${filtroStatus === chave ? 'is-on' : ''}" data-action="maba-filtro-status" data-chave="${chave}">${ROTULO_CHIP[chave]} <span class="mdet-chip__n">${c[chave]}</span></button>`)
      .join(''));
  }
  const tipos = new Set(linhas.map((l) => l.tipo).filter(Boolean));
  if (tipos.size > 1) {
    const qtd = (t) => linhas.filter((l) => l.tipo === t).length;
    const opcoes = [['todos', 'Cavalos e carretas', linhas.length], ['Cavalo', 'Cavalos', qtd('Cavalo')], ['Carreta', 'Carretas', qtd('Carreta')]];
    partes.push(`<span class="maba-filtros__sep" aria-hidden="true"></span>${opcoes.map(([chave, rotulo, n]) => `<button type="button" class="chip ${filtroTipo === chave ? 'is-on' : ''}" data-action="maba-filtro-tipo" data-tipo="${chave}">${rotulo} <span class="mdet-chip__n">${n}</span></button>`).join('')}`);
  }
  return partes.length ? `<div class="maba-filtros">${partes.join('')}</div>` : '';
}

export function renderizarAbaPlanilha() {
  const painel = el('manut-painel-planilha');
  const dados = dadosPorAba.get(abaAtiva);
  if (!painel || !dados) return;

  const linhas = linhasDaAba(dados);
  const naoConhecida = dados.conhecida ? '' : '<span class="badge badge--neutral">mostrada como está</span>';
  painel.innerHTML = `
    <div class="maba">
      <header class="maba-topo">
        <div class="maba-topo__texto">
          <p class="maba-topo__eyebrow"><i class="ph ph-table"></i> Aba da planilha ${naoConhecida}</p>
          <h2 class="maba-topo__titulo"><i class="ph ${escapar(dados.icone)}"></i>${escapar(dados.titulo)}</h2>
          <p class="maba-topo__desc">${escapar(dados.descricao || '')}</p>
        </div>
        <button type="button" class="icon-btn icon-btn--bordered" data-action="reload-manutencao" aria-label="Atualizar dados" title="Buscar a versão mais recente da planilha">
          <i class="ph ph-arrow-clockwise"></i>
        </button>
      </header>
      ${htmlResumo(dados, linhas)}
      <section class="maba-tabela-card">
        <div class="maba-barra">
          <div class="input-icon maba-barra__busca">
            <i class="ph ph-magnifying-glass"></i>
            <input type="search" id="maba-busca" class="input" placeholder="Buscar em qualquer coluna..." autocomplete="off" value="${escapar(busca)}">
          </div>
          <p class="maba-barra__conta" id="maba-conta"></p>
        </div>
        <div id="maba-filtros">${htmlFiltros(dados, linhas)}</div>
        <div class="data-table-wrap">
          <table class="data-table maba-tabela">
            <thead id="maba-thead"></thead>
            <tbody id="maba-corpo"></tbody>
          </table>
        </div>
        <div class="mdet-tabela__mais" id="maba-mais"></div>
      </section>
    </div>`;
  renderizarTabela();
}

/* ==========================================================
 * Tabela
 * ========================================================== */
/** Texto pesquisável da linha: só o que está nas colunas visíveis da aba. */
function textoBusca(linha, chaves) {
  const valores = linha.valores || {};
  return chaves.map((c) => valores[c]).filter((v) => v !== null && v !== undefined).join(' ').toLowerCase();
}

function linhasFiltradas(linhas, chaves) {
  const termo = busca.trim().toLowerCase();
  return linhas.filter((l) => {
    const s = statusDaLinha(l);
    if (filtroStatus !== 'todos' && l.fora_cadastro) return false;
    if (filtroStatus === 'sem_dado' ? s !== null : (filtroStatus !== 'todos' && s !== STATUS_DO_CHIP[filtroStatus])) return false;
    if (filtroTipo !== 'todos' && l.tipo !== filtroTipo) return false;
    return !termo || textoBusca(l, chaves).includes(termo);
  });
}

function compararValores(a, b) {
  const vazioA = a === null || a === undefined || a === '';
  const vazioB = b === null || b === undefined || b === '';
  if (vazioA || vazioB) return vazioA - vazioB; // vazios sempre no fim
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
}

function linhasOrdenadas(dados, lista) {
  if (ordenacao) {
    const { coluna, direcao } = ordenacao;
    const tipo = (dados.colunas.find((c) => c.chave === coluna) || {}).tipo;
    return [...lista].sort((x, y) => {
      let a = x.valores?.[coluna];
      let b = y.valores?.[coluna];
      if (tipo === 'status') {
        a = ORDEM_STATUS[a] ?? null;
        b = ORDEM_STATUS[b] ?? null;
      }
      const vazio = (v) => v === null || v === undefined || v === '';
      if (vazio(a) || vazio(b)) return vazio(a) - vazio(b);
      return compararValores(a, b) * direcao;
    });
  }
  if (!dados.com_status) return lista; // sem status: a ordem da planilha
  // Com status: em dia primeiro, depois a vencer, depois vencidos; dentro de cada grupo, o que vence antes.
  const peso = (l) => (l.fora_cadastro ? 4 : (ORDEM_STATUS[l.status] ?? 3)); // fora do cadastro: no fim
  return [...lista].sort((x, y) => peso(x) - peso(y)
    || compararValores(x.valores?.falta ?? x.valores?.revisao_km_falta, y.valores?.falta ?? y.valores?.revisao_km_falta)
    || String(x.placa || '').localeCompare(String(y.placa || '')));
}

function situacaoDias(falta) {
  if (falta === null || falta === undefined) return { texto: '—', classe: 'mdet-neutro' };
  const n = Math.abs(falta);
  if (falta < 0) return { texto: `Vencido há ${numeroBR(n)} dia${n === 1 ? '' : 's'}`, classe: 'mdet-neg' };
  if (falta === 0) return { texto: 'Vence hoje', classe: 'maba-atencao' };
  return { texto: `Faltam ${numeroBR(n)} dia${n === 1 ? '' : 's'}`, classe: '' };
}

function situacaoKm(falta) {
  if (falta === null || falta === undefined) return { texto: '—', classe: 'mdet-neutro' };
  return falta < 0
    ? { texto: `Excedeu ${formatarKm(Math.abs(falta))} km`, classe: 'mdet-neg' }
    : { texto: `Faltam ${formatarKm(falta)} km`, classe: '' };
}

function celula(coluna, linha) {
  const v = linha.valores?.[coluna.chave];
  const vazio = v === null || v === undefined || v === '';
  switch (coluna.tipo) {
    case 'placa':
      return vazio ? '<td>—</td>' : `<td><button type="button" class="mdet-placa" data-action="abrir-prontuario" data-placa="${escapar(v)}" title="Abrir o prontuário">${escapar(v)}</button>${linha.oculto ? ' <span class="badge badge--neutral" title="Desligado em Cadastro de Frota > Gerenciar">Oculto</span>' : ''}${linha.fora_cadastro ? ' <span class="badge badge--gold" title="Esta placa não está em Frota nem em info-carretas, então não entra nos contadores nem no Dashboard">Fora do cadastro</span>' : ''}</td>`;
    case 'status':
      return vazio ? '<td><span class="mdet-neutro">—</span></td>'
        : `<td><span class="badge ${badgeDoStatus(v)}"><i class="ph ${iconeDoStatus(v)}"></i>${rotuloStatus(v)}</span></td>`;
    case 'tipo_veiculo':
      return vazio ? '<td><span class="mdet-neutro">—</span></td>'
        : `<td><span class="badge ${v === 'Carreta' ? 'badge--brand' : 'badge--neutral'}">${escapar(v)}</span></td>`;
    case 'data':
      return `<td class="num">${vazio ? '<span class="mdet-neutro">—</span>' : dataBRSimples(v)}</td>`;
    case 'dias': {
      const s = situacaoDias(vazio ? null : v);
      return `<td class="${s.classe}">${s.texto}</td>`;
    }
    case 'km_falta': {
      const s = situacaoKm(vazio ? null : v);
      return `<td class="num ${s.classe}">${s.texto}</td>`;
    }
    case 'km':
      return `<td class="num">${vazio ? '<span class="mdet-neutro">—</span>' : `${formatarKm(v)} km`}</td>`;
    case 'numero':
      return `<td class="num">${vazio ? '<span class="mdet-neutro">—</span>' : numeroBR(v)}</td>`;
    case 'ano':
      return `<td class="num">${vazio ? '<span class="mdet-neutro">—</span>' : escapar(String(v))}</td>`;
    case 'periodo_dias':
      return `<td class="num">${vazio ? '<span class="mdet-neutro">—</span>' : `${numeroBR(v)} dias`}</td>`;
    case 'bool':
      return `<td>${v ? '<span class="badge badge--green"><i class="ph ph-check-circle"></i>Sim</span>' : '<span class="badge badge--neutral">Não</span>'}</td>`;
    default: {
      if (vazio) return '<td><span class="mdet-neutro">—</span></td>';
      const texto = String(v);
      const longo = texto.length > 40 || texto.includes('\n');
      return longo
        ? `<td><span class="maba-texto" title="${escapar(texto)}">${escapar(texto).replace(/\n/g, '<br>')}</span></td>`
        : `<td>${escapar(texto)}</td>`;
    }
  }
}

function renderizarTabela() {
  const dados = dadosPorAba.get(abaAtiva);
  const corpo = el('maba-corpo');
  if (!dados || !corpo) return;

  const linhas = linhasDaAba(dados);
  const colunas = colunasVisiveis(dados, linhas);
  const editavel = dados.chave === CHAVE_REVISOES;

  el('maba-thead').innerHTML = `<tr>${colunas.map((c) => {
    const ativa = ordenacao?.coluna === c.chave;
    const seta = ativa ? (ordenacao.direcao === 1 ? 'ph-caret-up' : 'ph-caret-down') : 'ph-caret-up-down';
    return `<th aria-sort="${ativa ? (ordenacao.direcao === 1 ? 'ascending' : 'descending') : 'none'}">
      <button type="button" class="maba-th" data-action="maba-ordenar" data-coluna="${escapar(c.chave)}">${escapar(c.rotulo)}<i class="ph ${seta}"></i></button></th>`;
  }).join('')}</tr>`;

  const filtradas = linhasFiltradas(linhas, colunas.map((c) => c.chave));
  const ordenadas = linhasOrdenadas(dados, filtradas);
  const conta = el('maba-conta');
  if (conta) conta.textContent = `${numeroBR(filtradas.length)} de ${numeroBR(linhas.length)} linha${linhas.length === 1 ? '' : 's'}${filtradas.length !== linhas.length ? ' (filtrado)' : ''}`;

  if (!ordenadas.length) {
    corpo.innerHTML = `<tr><td colspan="${colunas.length || 1}"><div class="empty empty--sm"><p class="empty__text">${linhas.length ? 'Nenhuma linha com esse filtro.' : 'Esta aba está vazia na planilha.'}</p></div></td></tr>`;
    mostrarMais(0);
    return;
  }

  corpo.innerHTML = ordenadas.slice(0, limite).map((linha) => {
    const celulas = colunas.map((c) => celula(c, linha)).join('');
    const classeOculto = linha.oculto ? ' is-oculto' : '';
    if (editavel && linha.cod) {
      const aberta = contexto.revisaoAberta(linha.cod);
      const detalhe = aberta
        ? `<tr class="maba-detalhe"><td colspan="${colunas.length}"><div class="maba-detalhe__corpo">${contexto.detalheRevisao(linha.cod)}</div></td></tr>`
        : '';
      return `<tr class="mdet-linha-tabela${aberta ? ' is-aberta' : ''}${classeOculto}" data-action="toggle-manut-card" data-cod="${escapar(linha.cod)}" title="Clique para ver e editar as trocas">${celulas}</tr>${detalhe}`;
    }
    return linha.placa
      ? `<tr class="mdet-linha-tabela${classeOculto}" data-action="abrir-prontuario" data-placa="${escapar(linha.placa)}">${celulas}</tr>`
      : `<tr class="${classeOculto}">${celulas}</tr>`;
  }).join('');

  mostrarMais(Math.max(0, ordenadas.length - limite));
}

function mostrarMais(restantes) {
  const area = el('maba-mais');
  if (!area) return;
  area.innerHTML = restantes > 0
    ? `<button type="button" class="btn btn--secondary" data-action="maba-mais">Mostrar mais ${Math.min(restantes, LINHAS_POR_PAGINA)} <span class="mdet-chip__n">${restantes} restantes</span></button>`
    : '';
}

/** Redesenha só a tabela (e os chips), sem refazer o topo - usado depois de filtrar ou editar. */
export function atualizarTabelaPlanilha() {
  const dados = dadosPorAba.get(abaAtiva);
  if (!dados) return;
  const filtros = el('maba-filtros');
  if (filtros) filtros.innerHTML = htmlFiltros(dados, linhasDaAba(dados));
  renderizarTabela();
}

/* ---------- Ações (registradas em main.js) ---------- */
export function filtrarStatusPlanilha(chave) {
  if (!ROTULO_CHIP[chave]) return;
  filtroStatus = chave;
  limite = LINHAS_POR_PAGINA;
  atualizarTabelaPlanilha();
}

export function filtrarTipoPlanilha(tipo) {
  filtroTipo = tipo || 'todos';
  limite = LINHAS_POR_PAGINA;
  atualizarTabelaPlanilha();
}

export function ordenarPlanilha(coluna) {
  if (ordenacao?.coluna === coluna) {
    ordenacao = ordenacao.direcao === 1 ? { coluna, direcao: -1 } : null; // 3º clique volta à ordem padrão
  } else {
    ordenacao = { coluna, direcao: 1 };
  }
  renderizarTabela();
}

export function mostrarMaisPlanilha() {
  limite += LINHAS_POR_PAGINA;
  renderizarTabela();
}

document.addEventListener('input', (evento) => {
  if (evento.target.id !== 'maba-busca') return;
  busca = evento.target.value;
  limite = LINHAS_POR_PAGINA;
  renderizarTabela();
});
