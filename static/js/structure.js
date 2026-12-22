/**
 * Estrutura organizacional: pastas, projetos, tarefas e o editor de demandas.
 * Também exporta as ações de tarefa reaproveitadas pelo calendário.
 */

import { api, carregarDados } from './api.js';
import { criarBotaoGulp } from './botao-gulp.js';
import { desenharMenu } from './menu-projetos.js';
import {
  state, el, qs, valor, definirValor, mostrar, escapar, cortar, plural,
  avatarHTML, dataBR, paraData, venceEm, diasAte, normalizar, todasAsTarefas, buscarTarefa,
  metaPrioridade, nomeDoUsuario, nomeDoAutor, PALETA_PASTAS, marcarInvalido, limparInvalido,
} from './state.js';
import {
  toast, abrirModal, fecharModal, confirmar, atualizarViewAtual, renderNotificacoes,
  registrarGuardaFechamento,
} from './ui.js';
import { preencherSelectSetor, renderPickerEtiquetas } from './admin.js';
import { criarAutocompletePlaca, recarregarDemandas } from './manutencao.js';

/** Recarrega os dados do servidor e redesenha o que está na tela. */
export async function sincronizar() {
  await carregarDados(state);
  renderNotificacoes();
  atualizarViewAtual();
}

/* ============================================================
   FILTROS
   ============================================================ */
const CHAVE_FILTROS = 'hg_filtros';
const DIAS_ARQUIVO = 90;           // concluidas ha mais que isso viram "arquivadas" (somem da lista, nada e apagado)
const CONTROLES = {
  busca: ['filtro-busca'],
  status: ['filtro-status'],
  prioridade: ['filtro-prioridade'],
  responsavel: ['filtro-responsavel'],
  prazo: ['filtro-prazo'],
  etiqueta: ['filtro-etiqueta'],
  concluidas: ['filtro-concluidas'],
};
let filtrosRestaurados = false;

function gravarFiltros() {
  try { localStorage.setItem(CHAVE_FILTROS, JSON.stringify(state.filtros)); } catch (e) { /* modo privado */ }
}

/** Mostra nos controles da lista o que esta em `state.filtros`. */
function sincronizarControles() {
  Object.entries(CONTROLES).forEach(([chave, ids]) => ids.forEach((id) => {
    const campo = el(id);
    if (campo && campo.value !== (state.filtros[chave] ?? '')) campo.value = state.filtros[chave] ?? '';
  }));

  const contador = el('filtros-total');
  if (contador) {
    const { status, prioridade, responsavel, prazo, etiqueta, concluidas } = state.filtros;
    const total = [status, prioridade, responsavel, prazo, etiqueta, concluidas && concluidas !== 'ocultas'].filter(Boolean).length;
    contador.textContent = total || '';
    contador.classList.toggle('hidden', !total);
  }
}

/** Os filtros escolhidos sao lembrados: ao reabrir o app a lista continua como a pessoa deixou. */
export function restaurarFiltros() {
  if (filtrosRestaurados) return;
  filtrosRestaurados = true;
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_FILTROS) || 'null');
    if (salvo && typeof salvo === 'object') state.filtros = { ...state.filtros, ...salvo };
  } catch (e) { /* ignora */ }
  if (!['ocultas', 'recentes', 'todas'].includes(state.filtros.concluidas)) state.filtros.concluidas = 'ocultas';
  sincronizarControles();
}

export function lerFiltros() {
  const lido = {};
  Object.entries(CONTROLES).forEach(([chave, ids]) => {
    const campo = ids.map(el).find((c) => c && document.activeElement === c) || ids.map(el).find(Boolean);
    lido[chave] = campo ? campo.value : state.filtros[chave];
  });
  state.filtros = { ...state.filtros, ...lido, concluidas: lido.concluidas || 'ocultas' };
  sincronizarControles();
  gravarFiltros();
}

/** Abre e fecha o painel com os filtros da Estrutura. */
export function alternarFiltros(botao) {
  const painel = el('filtros-painel');
  if (!painel) return;
  const abrir = painel.classList.contains('hidden');
  painel.classList.toggle('hidden', !abrir);
  botao.setAttribute('aria-expanded', String(abrir));
}

export function aplicarFiltros() {
  lerFiltros();
  renderEstrutura();
}

export function limparFiltros() {
  state.filtros = { busca: '', status: '', prioridade: '', responsavel: '', prazo: '', etiqueta: '',
    concluidas: state.filtros.concluidas };
  sincronizarControles();
  gravarFiltros();
  renderEstrutura();
}

/** Liga/desliga UM filtro da Estrutura (usado pelos círculos da barra de pesquisa e pela pesquisa global). */
export function definirFiltro(chave, valor) {
  state.filtros = { ...state.filtros, [chave]: valor };
  sincronizarControles();
  gravarFiltros();
  renderEstrutura();
}

export function mostrarConcluidas() {
  state.filtros.concluidas = 'recentes';
  sincronizarControles();
  gravarFiltros();
  atualizarViewAtual();
}

function temFiltro() {
  const { busca, status, prioridade, responsavel, prazo, etiqueta } = state.filtros;
  return Boolean(busca || status || prioridade || responsavel || prazo || etiqueta);
}

function arquivada(tarefa) {
  const dias = diasAte(tarefa.data_conclusao);
  return tarefa.concluida && dias !== null && dias < -DIAS_ARQUIVO;
}

/** Uma demanda passa nos filtros? `ctx` leva os nomes do projeto/pasta (tambem entram na busca). */
export function passaNosFiltros(tarefa, ctx = {}, filtros = state.filtros) {
  const { busca, status, prioridade, responsavel, prazo, etiqueta } = filtros;
  const concluidas = filtros.concluidas || 'ocultas';

  if (tarefa.concluida) {
    // pedir o status "Concluida" explicitamente mostra as concluidas mesmo com a lista "ocultando"
    if (concluidas === 'ocultas' && status !== 'Concluída') return false;
    if (concluidas !== 'todas' && arquivada(tarefa)) return false;
  }
  if (busca) {
    const alvo = normalizar([tarefa.titulo, tarefa.descricao, tarefa.responsavel_nome, tarefa.cidade, tarefa.etiqueta?.nome,
      tarefa.status?.nome, tarefa.prioridade, ctx.projeto, ctx.pasta, tarefa.veiculo_placa].filter(Boolean).join(' '));
    // todas as palavras digitadas precisam aparecer (em qualquer ordem)
    if (!normalizar(busca).split(/\s+/).filter(Boolean).every((palavra) => alvo.includes(palavra))) return false;
  }
  if (status && tarefa.status?.nome !== status) return false;
  if (prioridade && tarefa.prioridade !== prioridade) return false;
  if (responsavel && tarefa.responsavel_id !== responsavel) return false;
  if (etiqueta && tarefa.etiqueta?.nome !== etiqueta) return false;
  if (prazo) {
    const dias = diasAte(venceEm(tarefa));
    const aberta = !tarefa.concluida && tarefa.status?.nome !== 'Cancelada';
    if (prazo === 'atrasadas' && !(aberta && dias !== null && dias < 0)) return false;
    if (prazo === 'hoje' && dias !== 0) return false;
    if (prazo === 'semana' && !(dias !== null && dias >= 0 && dias <= 7)) return false;
    if (prazo === 'sem' && dias !== null) return false;
  }
  return true;
}

function preencherFiltroEtiquetas() {
  const select = el('filtro-etiqueta');
  if (!select) return;
  const nomes = new Set((state.dados.etiquetas_salvas || []).map((e) => e.nome).filter(Boolean));
  todasAsTarefas().forEach((t) => { if (t.etiqueta?.nome) nomes.add(t.etiqueta.nome); });
  const atual = state.filtros.etiqueta;
  select.innerHTML = '<option value="">Todas as etiquetas</option>'
    + [...nomes].sort((x, y) => x.localeCompare(y, 'pt-BR')).map((n) => `<option value="${escapar(n)}">${escapar(n)}</option>`).join('');
  select.value = atual;
}

function preencherFiltroResponsaveis() {
  const select = el('filtro-responsavel');
  if (!select) return;

  const selecionado = select.value;
  select.innerHTML = '<option value="">Todos os responsáveis</option>'
    + state.dados.usuarios.map((u) =>
      `<option value="${escapar(u.id)}">${escapar(nomeDoUsuario(u))}</option>`).join('');
  select.value = selecionado;
}

/* ============================================================
   RENDERIZAÇÃO
   ============================================================ */
/** Prazo curto da linha: "Hoje", "Amanhã", "12/12" (com o ano só se não for o atual). */
function prazoDaTarefa(tarefa) {
  const curta = (data) => {
    const texto = dataBR(data);
    return texto.endsWith(`/${new Date().getFullYear()}`) ? texto.slice(0, 5) : texto;
  };
  const detalhe = [];
  if (tarefa.data_previsao) detalhe.push(`Previsão: ${dataBR(tarefa.data_previsao)}`);

  if (tarefa.concluida && tarefa.data_conclusao) {
    detalhe.push(`Concluída em ${dataBR(tarefa.data_conclusao)}`);
    return `<span class="task__prazo is-feito" title="${escapar(detalhe.join(' · '))}"><i class="ph ph-check"></i>${curta(tarefa.data_conclusao)}</span>`;
  }

  const vencimento = venceEm(tarefa);
  if (!vencimento) return `<span class="task__prazo" title="${escapar(detalhe.join(' · '))}"></span>`;

  detalhe.push(`Vencimento: ${dataBR(vencimento)}`);
  const dias = diasAte(vencimento);
  const atrasada = tarefa.atrasada && !tarefa.concluida;
  const texto = dias === 0 ? 'Hoje' : (dias === 1 ? 'Amanhã' : curta(vencimento));
  const classe = atrasada ? 'is-atrasado' : (!tarefa.concluida && (dias === 0 || dias === 1) ? 'is-perto' : '');
  return `<span class="task__prazo ${classe}" title="${escapar(detalhe.join(' · '))}">${atrasada ? '<i class="ph ph-warning"></i>' : ''}${texto}</span>`;
}

/** Ao lado do título: selos coloridos de prioridade e etiqueta, depois o resto em cinza. */
function extrasDaTarefa(tarefa) {
  const extras = [];
  if (tarefa.prioridade) {
    const meta = metaPrioridade(tarefa.prioridade);
    extras.push(`<span class="badge ${meta.badge}"><i class="ph ${meta.icone}"></i>${escapar(tarefa.prioridade)}</span>`);
  }
  if (tarefa.etiqueta?.nome) {
    extras.push(`<span class="badge badge--solid" style="background:${escapar(tarefa.etiqueta.cor || '#94A3B8')}">${escapar(tarefa.etiqueta.nome)}</span>`);
  }
  if (tarefa.cidade) extras.push(`<span class="task__extra">${escapar(tarefa.cidade)}</span>`);
  if (tarefa.bloqueada && !tarefa.concluida) extras.push('<span class="task__extra" title="Bloqueada"><i class="ph ph-lock-simple"></i></span>');
  if (tarefa.comentarios?.length) extras.push(`<span class="task__extra" title="Comentários"><i class="ph ph-chat-circle-dots"></i>${tarefa.comentarios.length}</span>`);
  if (tarefa.anexos?.length) extras.push(`<span class="task__extra" title="Anexos"><i class="ph ph-paperclip"></i>${tarefa.anexos.length}</span>`);
  return extras.join('');
}

function htmlTarefa(tarefa, deOnde = '') {
  const classes = [
    'task',
    tarefa.prioridade === 'Alta' ? 'task--alta' : '',
    tarefa.prioridade === 'Média' ? 'task--media' : '',
    tarefa.concluida ? 'is-done' : '',
    tarefa.bloqueada && !tarefa.concluida ? 'is-blocked' : '',
  ].filter(Boolean).join(' ');

  const proximoStatus = tarefa.concluida ? 'Pendente' : 'Concluída';
  const prioridade = tarefa.prioridade ? ` (prioridade ${tarefa.prioridade})` : '';
  const responsavel = tarefa.responsavel_nome || 'Não atribuído';

  return `
    <div class="${classes}" data-task-id="${escapar(tarefa.id)}">
      <button class="check ${tarefa.concluida ? 'is-done' : ''}"
              data-action="toggle-task" data-id="${escapar(tarefa.id)}" data-status="${proximoStatus}"
              title="${escapar((tarefa.concluida ? 'Reabrir' : 'Concluir') + prioridade)}"
              aria-label="${escapar((tarefa.concluida ? 'Reabrir demanda' : 'Concluir demanda') + prioridade)}">
        <i class="ph-fill ph-check"></i>
      </button>

      <div class="task__body">
        <span class="task__title" title="${escapar(tarefa.titulo)}">${escapar(tarefa.titulo)}</span>
        ${deOnde ? `<span class="task__extra">${escapar(deOnde)}</span>` : ''}
        ${extrasDaTarefa(tarefa)}
      </div>

      <div class="task__actions">
        <button class="icon-btn" data-action="edit-task" data-id="${escapar(tarefa.id)}" aria-label="Editar demanda">
          <i class="ph ph-pencil-simple"></i>
        </button>
        <span class="gp-slot" data-gulp-excluir="tarefa" data-id="${escapar(tarefa.id)}"></span>
      </div>

      <span class="task__dono" title="${escapar(responsavel)}">
        ${tarefa.responsavel_id ? avatarHTML(tarefa.responsavel_nome, tarefa.responsavel_foto, 'xs') : ''}
      </span>
      ${prazoDaTarefa(tarefa)}
    </div>`;
}

/* ---------- Estrutura: menu de projetos à esquerda, demandas por urgência à direita ---------- */
const CHAVE_PROJETO = 'hg_projeto_aberto';
let recorte = '';                              // projeto escolhido enquanto há filtro ("" = todos)
const grupos = { depois: false, canceladas: false };  // os demais começam abertos

const GRUPOS = [
  ['atrasadas', 'Atrasadas'], ['semana', 'Esta semana'], ['depois', 'Depois'],
  ['sem', 'Sem prazo'], ['concluidas', 'Concluídas'], ['canceladas', 'Canceladas'],
];

function grupoDaTarefa(tarefa) {
  if (tarefa.concluida) return 'concluidas';
  if (tarefa.status?.nome === 'Cancelada') return 'canceladas';
  const dias = diasAte(venceEm(tarefa));
  if (tarefa.atrasada || (dias !== null && dias < 0)) return 'atrasadas';
  if (dias === null) return 'sem';
  return dias <= 7 ? 'semana' : 'depois';
}

/** Todos os projetos, com a pasta de cada um; pastas favoritas primeiro. */
function pastasEmOrdem() {
  const favoritos = state.usuario?.favoritos || [];
  const peso = (pasta) => (favoritos.includes(`pasta_${pasta.id}`) ? 0 : 1);
  return [...state.dados.pastas].sort((x, y) => peso(x) - peso(y));
}

function projetoEscolhido() {
  const todos = pastasEmOrdem().flatMap((pasta) => (pasta.projetos || []).map((projeto) => ({ projeto, pasta })));
  let salvo = state.projetoAberto;
  if (!salvo) { try { salvo = localStorage.getItem(CHAVE_PROJETO); } catch (e) { /* modo privado */ } }
  return todos.find((item) => item.projeto.id === salvo)
    || todos.find((item) => item.projeto.tarefas.some((t) => !t.concluida))
    || todos[0] || null;
}

/** Pastas e projetos para o menu em árvore; com filtro, só o que tem resultado. */
function secoesDoMenu(filtrando) {
  return pastasEmOrdem().map((pasta) => ({
    id: pasta.id,
    titulo: pasta.nome,
    cor: pasta.cor_fundo || '#0D3B8C',
    setor: pasta.setor || '',
    favorito: Boolean(state.usuario?.favoritos?.includes(`pasta_${pasta.id}`)),
    itens: (pasta.projetos || []).map((projeto) => {
      const daVez = filtrando
        ? projeto.tarefas.filter((t) => passaNosFiltros(t, { projeto: projeto.nome, pasta: pasta.nome }))
        : projeto.tarefas.filter((t) => !t.concluida && t.status?.nome !== 'Cancelada');
      return {
        id: projeto.id, nome: projeto.nome, conta: daVez.length,
        atrasado: daVez.some((t) => grupoDaTarefa(t) === 'atrasadas'),
      };
    }).filter((item) => !filtrando || item.conta),
  })).filter((secao) => !filtrando || secao.itens.length);
}

function htmlGrupos(itens, mostrarProjeto) {
  const porGrupo = {};
  itens.forEach((item) => (porGrupo[grupoDaTarefa(item.tarefa)] ||= []).push(item));
  const presentes = GRUPOS.filter(([chave]) => porGrupo[chave]);

  return presentes.map(([chave, rotulo]) => {
    const lista = porGrupo[chave];
    if (chave === 'concluidas') lista.sort((x, y) => (paraData(y.tarefa.data_conclusao) || 0) - (paraData(x.tarefa.data_conclusao) || 0));
    else lista.sort((x, y) => (paraData(venceEm(x.tarefa)) || Infinity) - (paraData(venceEm(y.tarefa)) || Infinity));
    const aberto = presentes.length === 1 || grupos[chave] !== false;
    return `
      <section class="grupo grupo--${chave}">
        <button type="button" class="grupo__topo ${aberto ? '' : 'is-collapsed'}" data-action="toggle-grupo" data-grupo="${chave}" aria-expanded="${aberto}">
          <i class="ph ph-caret-down folder__caret"></i>${rotulo}<span class="grupo__conta num">${lista.length}</span>
        </button>
        ${aberto ? `<div class="grupo__lista">${lista.map((i) => htmlTarefa(i.tarefa, mostrarProjeto ? i.projeto.nome : '')).join('')}</div>` : ''}
      </section>`;
  }).join('');
}

function htmlPainel(escolhido, filtrando) {
  const todos = state.dados.pastas.flatMap((pasta) => (pasta.projetos || []).map((projeto) => ({ projeto, pasta })));
  const restrito = filtrando ? todos.find((item) => item.projeto.id === recorte) : escolhido;
  const alvo = restrito ? [restrito] : (filtrando ? todos : []);
  const itens = alvo.flatMap(({ projeto, pasta }) => projeto.tarefas
    .filter((t) => passaNosFiltros(t, { projeto: projeto.nome, pasta: pasta.nome }))
    .map((tarefa) => ({ tarefa, projeto })));
  const ocultas = alvo.reduce((soma, { projeto, pasta }) => soma + projeto.tarefas.filter((t) => t.concluida
    && !passaNosFiltros(t, { projeto: projeto.nome, pasta: pasta.nome })).length, 0);

  let topo;
  if (restrito) {
    const { projeto, pasta } = restrito;
    const concluidas = projeto.tarefas.filter((t) => t.concluida).length;
    topo = `
      <div class="painel__nome">
        <p>${escapar(pasta.nome)}</p>
        <h3>${escapar(projeto.nome)} <span class="num" title="Concluídas">${concluidas}/${projeto.tarefas.length}</span></h3>
      </div>
      <div class="painel__acoes">
        <button class="icon-btn" data-action="edit-project" data-id="${escapar(projeto.id)}" data-nome="${escapar(projeto.nome)}" aria-label="Renomear projeto"><i class="ph ph-pencil-simple"></i></button>
        <span class="gp-slot" data-gulp-excluir="projeto" data-id="${escapar(projeto.id)}"></span>
        <button class="btn btn--primary btn--sm" data-action="new-task" data-projeto="${escapar(projeto.id)}"><i class="ph ph-plus"></i> Demanda</button>
      </div>`;
  } else if (filtrando) {
    topo = `<div class="painel__nome"><p>Todos os projetos</p><h3>Resultados <span class="num">${itens.length}</span></h3></div>`;
  } else {
    return '<div class="empty"><p class="empty__text">Crie um projeto em uma pasta para começar.</p></div>';
  }

  const corpo = itens.length
    ? htmlGrupos(itens, !restrito)
    : `<div class="empty empty--sm">
         <p class="empty__text">${filtrando ? 'Nenhuma demanda corresponde aos filtros.' : (ocultas ? 'Tudo concluído por aqui.' : 'Nenhuma demanda neste projeto ainda.')}</p>
         ${filtrando ? '<button class="btn btn--secondary btn--sm" data-action="clear-filters">Limpar filtros</button>' : ''}
       </div>`;
  const aviso = ocultas
    ? `<button type="button" class="link-btn painel__ocultas" data-action="mostrar-concluidas"><i class="ph ph-eye"></i> ${ocultas} ${plural(ocultas, 'concluída oculta', 'concluídas ocultas')} — mostrar</button>`
    : '';
  return `<header class="painel__topo">${topo}</header>${corpo}${aviso}`;
}

export function renderEstrutura() {
  const container = el('lista-pastas');
  if (!container) return;

  restaurarFiltros();
  preencherFiltroResponsaveis();
  preencherFiltroEtiquetas();
  sincronizarControles();

  if (!state.dados.pastas.length) {
    container.className = 'folder-list';
    container.innerHTML = `
      <div class="card empty">
        <div class="empty__icon"><i class="ph ph-folder-notch-plus"></i></div>
        <p class="empty__title">Comece pela primeira pasta</p>
        <p class="empty__text">Pastas representam áreas ou setores. Dentro delas ficam os projetos e, neles, as demandas do dia a dia.</p>
        <button class="btn btn--primary" data-action="new-folder"><i class="ph ph-plus"></i> Criar pasta</button>
      </div>`;
    return;
  }

  const filtrando = temFiltro();
  if (!filtrando) recorte = '';
  const escolhido = projetoEscolhido();
  const ativo = filtrando ? recorte : escolhido?.projeto.id;

  if (container.className !== 'estrutura') {
    container.className = 'estrutura';
    container.innerHTML = '<nav class="estrutura__menu arv" aria-label="Pastas e projetos"></nav><div class="estrutura__painel"></div>';
  }
  const secoes = secoesDoMenu(filtrando);
  // filtrando, todas as pastas com resultado ficam abertas
  const abertas = new Set(filtrando ? secoes.map((s) => s.id) : [state.pastaAberta || escolhido?.pasta.id].filter(Boolean));
  desenharMenu(container.querySelector('.estrutura__menu'), secoes, ativo, abertas);
  container.querySelector('.estrutura__painel').innerHTML = htmlPainel(escolhido, filtrando);
}

/* ============================================================
   NAVEGAR / RECOLHER
   ============================================================ */
/** Clique no título: abre a pasta (uma por vez) e já mostra o primeiro projeto dela. */
export function abrirPasta(id) {
  if (temFiltro()) return;
  const pasta = state.dados.pastas.find((p) => p.id === id);
  if (!pasta) return;
  const jaAberta = state.pastaAberta === id || (!state.pastaAberta && projetoEscolhido()?.pasta.id === id);
  if (jaAberta) return;
  if (pasta.projetos.length) abrirProjeto(pasta.projetos[0].id);
  else { state.pastaAberta = id; renderEstrutura(); }
}

export function abrirProjeto(id) {
  if (temFiltro()) recorte = recorte === id ? '' : id;
  state.projetoAberto = id;
  state.pastaAberta = '';
  try { localStorage.setItem(CHAVE_PROJETO, id); } catch (e) { /* modo privado */ }
  renderEstrutura();
}

export function alternarGrupo(chave) {
  grupos[chave] = grupos[chave] === false;
  renderEstrutura();
}

export async function alternarFavorito(item) {
  if (!state.usuario) return;
  try {
    const resposta = await api.alternarFavorito(state.usuario.id, item);
    state.usuario.favoritos = resposta.favoritos;
    renderEstrutura();
  } catch (erro) { /* toast já exibido */ }
}

/* ============================================================
   PASTA
   ============================================================ */
function montarPaleta(corAtual) {
  const container = el('pasta-cores');
  if (!container) return;

  container.innerHTML = PALETA_PASTAS.map((cor) => `
    <button type="button" class="swatch ${cor.toLowerCase() === String(corAtual).toLowerCase() ? 'is-on' : ''}"
            style="background:${cor}" data-cor="${cor}" aria-label="Cor ${cor}"></button>`).join('');

  container.onclick = (evento) => {
    const botao = evento.target.closest('.swatch');
    if (!botao) return;
    definirValor('pasta-cor', botao.dataset.cor);
    container.querySelectorAll('.swatch').forEach((s) => s.classList.remove('is-on'));
    botao.classList.add('is-on');
  };
}

export function abrirModalPasta(id = '', nome = '', cor = '#0D3B8C', setor = '') {
  el('titulo-pasta').textContent = id ? 'Editar pasta' : 'Nova pasta';
  definirValor('pasta-id', id);
  definirValor('pasta-nome', nome);
  definirValor('pasta-cor', cor);
  montarPaleta(cor);

  // Reatribuir o setor de uma pasta já existente é coisa de Conta Mestre; ao
  // criar uma nova, uma conta comum escolhe entre os próprios setores.
  const campoSetor = el('campo-pasta-setor');
  const mestre = Boolean(state.usuario?.conta_mestre);
  if (campoSetor) {
    if (mestre) {
      campoSetor.classList.remove('hidden');
      preencherSelectSetor('pasta-setor', setor);
    } else if (!id) {
      campoSetor.classList.remove('hidden');
      // Sem opção em branco aqui: uma conta comum só pode escolher entre os
      // setores que ela mesma já tem acesso (o backend recusaria qualquer outro).
      preencherSelectSetor('pasta-setor', setor, null, state.usuario?.setores || []);
    } else {
      campoSetor.classList.add('hidden');
    }
  }

  abrirModal('modal-pasta');
}

export async function salvarPasta() {
  const nome = valor('pasta-nome');
  if (!nome) {
    toast('Nome obrigatório', 'Dê um nome para a pasta.', 'warning');
    marcarInvalido('pasta-nome', 'Dê um nome para a pasta.');
    el('pasta-nome').focus();
    return;
  }
  limparInvalido('pasta-nome');

  const id = valor('pasta-id');
  const dados = { id, nome, cor: valor('pasta-cor') };
  const campoSetorVisivel = !el('campo-pasta-setor')?.classList.contains('hidden');
  if (campoSetorVisivel) dados.setor = valor('pasta-setor');

  try {
    await api.salvarPasta(dados);
    fecharModal('modal-pasta');
    await sincronizar();
    toast(id ? 'Pasta atualizada' : 'Pasta criada', nome);
  } catch (erro) { /* toast já exibido */ }
}

/* ============================================================
   PROJETO
   ============================================================ */
export function abrirModalProjeto(pastaId, id = '', nome = '') {
  el('titulo-projeto').textContent = id ? 'Renomear projeto' : 'Novo projeto';
  definirValor('projeto-id', id);
  definirValor('projeto-pasta-id', pastaId || '');
  definirValor('projeto-nome', nome);
  abrirModal('modal-projeto');
}

export async function salvarProjeto() {
  const nome = valor('projeto-nome');
  if (!nome) {
    toast('Nome obrigatório', 'Dê um nome para o projeto.', 'warning');
    marcarInvalido('projeto-nome', 'Dê um nome para o projeto.');
    el('projeto-nome').focus();
    return;
  }
  limparInvalido('projeto-nome');

  const id = valor('projeto-id');
  const idsDosProjetos = () => state.dados.pastas.flatMap((p) => p.projetos.map((j) => j.id));
  const antes = new Set(idsDosProjetos());
  try {
    await api.salvarProjeto({ id, id_pasta: valor('projeto-pasta-id'), nome });
    fecharModal('modal-projeto');
    await sincronizar();
    const novo = idsDosProjetos().find((outro) => !antes.has(outro));
    if (novo) abrirProjeto(novo);
    toast(id ? 'Projeto renomeado' : 'Projeto criado', nome);
  } catch (erro) { /* toast já exibido */ }
}

/* ============================================================
   EDITOR DE DEMANDA
   ============================================================ */
function preencherResponsaveis(selecionado = '') {
  const select = el('tarefa-responsavel');
  if (!select) return;
  select.innerHTML = '<option value="">Sem responsável definido</option>'
    + state.dados.usuarios.map((u) =>
      `<option value="${escapar(u.id)}">${escapar(nomeDoUsuario(u))}</option>`).join('');
  select.value = selecionado || '';
}

function preencherCidades() {
  const lista = el('lista-cidades');
  if (!lista) return;
  lista.innerHTML = (state.dados.cidades || [])
    .map((cidade) => `<option value="${escapar(cidade)}"></option>`).join('');
}

export function trocarAba(aba) {
  ['anexos', 'comentarios', 'historico'].forEach((nome) => {
    qs(`.tab[data-tab="${nome}"]`)?.classList.toggle('is-active', nome === aba);
    mostrar(`painel-${nome}`, nome === aba);
  });
}

export function alternarAvancado(forcar) {
  const secao = el('tarefa-avancado');
  if (!secao) return;

  const abrindo = forcar !== undefined ? forcar : secao.classList.contains('hidden');
  secao.classList.toggle('hidden', !abrindo);
  el('icone-avancado').className = abrindo ? 'ph ph-caret-up' : 'ph ph-caret-down';
  el('rotulo-avancado').textContent = abrindo ? 'Menos opções' : 'Mais opções';
}

function renderDependencias() {
  const container = el('tarefa-dependencias-lista');
  if (!container) return;

  const atual = state.tarefaEmEdicao;
  const selecionadas = JSON.parse(valor('tarefa-dependencias') || '[]');
  const busca = valor('tarefa-dependencias-busca').toLowerCase();

  const todas = todasAsTarefas().filter((t) => !t.concluida && t.id !== atual?.id);
  if (!todas.length) {
    container.innerHTML = '<span class="muted-note">Nenhuma outra demanda em aberto para vincular.</span>';
    return;
  }

  // As já vinculadas continuam visíveis mesmo fora do filtro, para não "sumir" uma escolha feita.
  const candidatas = todas.filter((t) => selecionadas.includes(t.id)
    || !busca
    || [t.titulo, t.projetoNome, t.pastaNome].filter(Boolean).join(' ').toLowerCase().includes(busca));

  if (!candidatas.length) {
    container.innerHTML = '<span class="muted-note">Nenhuma demanda encontrada para essa busca.</span>';
    return;
  }

  container.innerHTML = candidatas.map((tarefa) => {
    const ativa = selecionadas.includes(tarefa.id);
    return `<button type="button" class="chip ${ativa ? 'is-on' : ''}" data-action="toggle-dep" data-id="${escapar(tarefa.id)}" title="${escapar(tarefa.pastaNome)} · ${escapar(tarefa.projetoNome)}">
        <i class="ph ${ativa ? 'ph-check' : 'ph-link-simple'}"></i>${escapar(cortar(tarefa.titulo, 28))}
      </button>`;
  }).join('');
}

/** Chamada pelo campo de busca do editor de demanda ao filtrar dependências. */
export function filtrarDependencias() {
  renderDependencias();
}

export function alternarDependencia(id) {
  const selecionadas = JSON.parse(valor('tarefa-dependencias') || '[]');
  const indice = selecionadas.indexOf(id);
  if (indice >= 0) selecionadas.splice(indice, 1); else selecionadas.push(id);
  definirValor('tarefa-dependencias', JSON.stringify(selecionadas));
  renderDependencias();
}

function renderAnexos(anexos = []) {
  const container = el('lista-anexos');
  const contador = el('conta-anexos');
  if (!container) return;

  contador.textContent = anexos.length ? String(anexos.length) : '';
  contador.classList.toggle('hidden', !anexos.length);

  container.innerHTML = anexos.length ? anexos.map((anexo) => `
    <div class="file-row">
      <i class="ph ph-file" style="color:var(--text-3);font-size:16px"></i>
      <span class="file-row__name">${escapar(anexo.nome)}</span>
      <span class="comment-row__time">${escapar(dataBR(anexo.data))}</span>
      <a class="icon-btn" href="${escapar(anexo.caminho)}" target="_blank" rel="noopener" aria-label="Baixar anexo">
        <i class="ph ph-download-simple"></i>
      </a>
    </div>`).join('')
    : '<span class="muted-note">Nenhum anexo ainda.</span>';
}

function renderComentarios(comentarios = []) {
  const container = el('lista-comentarios');
  const contador = el('conta-comentarios');
  if (!container) return;

  contador.textContent = comentarios.length ? String(comentarios.length) : '';
  contador.classList.toggle('hidden', !comentarios.length);

  container.innerHTML = comentarios.length ? comentarios.map((comentario) => `
    <div class="comment-row">
      ${avatarHTML(comentario.usuario_nome, comentario.usuario_foto, 'sm')}
      <div style="min-width:0;flex:1">
        <div class="comment-row__head">
          <span class="comment-row__author">${escapar(comentario.usuario_nome)}</span>
          <span class="comment-row__time">${escapar(dataBR(comentario.data))}</span>
        </div>
        <p class="comment-row__text">${escapar(comentario.texto)}</p>
      </div>
    </div>`).join('')
    : '<span class="muted-note">Nenhum comentário ainda.</span>';
}

function renderHistorico(historico = []) {
  const container = el('lista-historico');
  if (!container) return;

  container.innerHTML = historico.length ? historico.slice().reverse().map((registro) => `
    <div class="history-row">
      <span class="history-row__dot"></span>
      <div>
        <p style="font-size:12.5px"><strong>${escapar(registro.usuario_nome)}</strong>
          <span style="color:var(--text-2)">${escapar(registro.acao)}</span></p>
        <p class="history-row__time">${escapar(registro.data)}</p>
      </div>
    </div>`).join('')
    : '<span class="muted-note">Nenhuma alteração registrada.</span>';
}

/* Campo "Veículo" (opcional): só aparece quando o editor é aberto a partir de
 * "Agendar Demanda" (Frota & Manutenção) ou ao editar uma tarefa que já tem
 * `veiculo_placa` - uma demanda comum de Estrutura nunca precisa disso.
 * Reaproveita a MESMA fábrica de autocomplete do Prontuário/Cadastro de
 * Frota (`criarAutocompletePlaca`, em manutencao.js). */
const autocompleteVeiculoTarefa = criarAutocompletePlaca('tarefa-veiculo-placa', 'tarefa-veiculo-placa-sugestoes', (v) => {
  definirValor('tarefa-veiculo-placa', v.placa);
});

function mostrarCampoVeiculo(mostrarCampo, placaPreenchida = '') {
  mostrar('tarefa-veiculo-grupo', mostrarCampo);
  definirValor('tarefa-veiculo-placa', mostrarCampo ? placaPreenchida : '');
  if (!mostrarCampo) autocompleteVeiculoTarefa.fechar();
}

export function filtrarSugestoesVeiculoTarefa() { autocompleteVeiculoTarefa.filtrar(); }
export function navegarSugestaoVeiculoTarefa(direcao) { autocompleteVeiculoTarefa.navegar(direcao); }
export function confirmarSugestaoAtivaVeiculoTarefa() { return autocompleteVeiculoTarefa.confirmarAtivo(); }

/** Instantâneo dos campos do editor de demanda, usado para detectar edição não salva. */
const CAMPOS_TAREFA = [
  'tarefa-titulo', 'tarefa-descricao', 'tarefa-status', 'tarefa-prioridade', 'tarefa-responsavel',
  'tarefa-cidade', 'tarefa-previsao', 'tarefa-vencimento', 'tarefa-inicio-real', 'tarefa-fim-real',
  'tarefa-conclusao', 'tarefa-etiqueta-nome', 'tarefa-etiqueta-cor', 'tarefa-dependencias', 'tarefa-veiculo-placa',
];
let instantaneoTarefa = null;

function capturarEstadoTarefa() {
  return CAMPOS_TAREFA.map((id) => valor(id)).join('');
}

function marcarTarefaComoLimpa() {
  instantaneoTarefa = capturarEstadoTarefa();
}

function tarefaTemAlteracoes() {
  return instantaneoTarefa !== null && capturarEstadoTarefa() !== instantaneoTarefa;
}

registrarGuardaFechamento('modal-tarefa', tarefaTemAlteracoes);

function limparEditor() {
  ['tarefa-titulo', 'tarefa-descricao', 'tarefa-cidade', 'tarefa-previsao', 'tarefa-vencimento',
    'tarefa-inicio-real', 'tarefa-fim-real', 'tarefa-conclusao', 'tarefa-etiqueta-nome',
    'tarefa-dependencias-busca'].forEach((id) => definirValor(id, ''));
  definirValor('tarefa-status', 'Pendente');
  definirValor('tarefa-prioridade', 'Média');
  definirValor('tarefa-dependencias', '[]');
  definirValor('tarefa-etiqueta-cor', '#F5B800');
  el('tarefa-etiqueta-preview').style.background = '#F5B800';
  renderPickerEtiquetas();
  mostrar('tarefa-excluir-btn', false); // só existe algo pra excluir depois que a demanda já foi salva uma vez
}

/**
 * @param {string} projetoId  projeto onde a tarefa nasce.
 * @param {string} [veiculoPlaca]  presente (mesmo `''`) só quando aberto a
 *   partir de "Agendar Demanda" (Frota & Manutenção) - revela o campo
 *   "Veículo" e, se vier uma placa, já a preenche (ex.: clicar em "Agendar"
 *   dentro do Prontuário de um veículo específico). `undefined` (omitido) =
 *   fluxo comum de Estrutura/Demandas, sem o campo.
 */
export function abrirNovaTarefa(projetoId, veiculoPlaca, opcoes = {}) {
  state.tarefaEmEdicao = null;
  limparEditor();
  // vindo do Calendário não há projeto definido: a pessoa escolhe num seletor e o vencimento já vem no dia clicado
  const escolherProjeto = Boolean(opcoes.escolherProjeto);
  veioDoCalendario = escolherProjeto;
  if (escolherProjeto && !preencherProjetosParaNova()) {
    toast('Crie um projeto primeiro', 'Uma demanda precisa de um projeto: crie uma pasta e um projeto na Estrutura.', 'warning');
    return;
  }
  mostrar('tarefa-projeto-grupo', escolherProjeto);
  if (escolherProjeto && opcoes.projetoId) el('tarefa-projeto-escolha').value = opcoes.projetoId;
  if (opcoes.vencimento) definirValor('tarefa-vencimento', opcoes.vencimento);
  if (opcoes.titulo) definirValor('tarefa-titulo', opcoes.titulo);
  if (opcoes.descricao) definirValor('tarefa-descricao', opcoes.descricao);

  const ehDemandaDeManutencao = veiculoPlaca !== undefined;
  el('titulo-tarefa').textContent = ehDemandaDeManutencao ? 'Agendar Demanda' : 'Nova demanda';
  el('subtitulo-tarefa').textContent = ehDemandaDeManutencao
    ? 'Vira uma demanda de verdade: aparece no Calendário e no Prontuário do veículo'
    : 'Descreva o que precisa ser feito';
  definirValor('tarefa-id', '');
  definirValor('tarefa-projeto-id', projetoId || '');
  mostrarCampoVeiculo(ehDemandaDeManutencao, veiculoPlaca || '');

  preencherResponsaveis('');
  preencherCidades();
  renderAnexos([]);
  renderComentarios([]);
  renderHistorico([]);
  renderDependencias();
  trocarAba('anexos');
  alternarAvancado(false);

  marcarTarefaComoLimpa();
  abrirModal('modal-tarefa');
  setTimeout(() => el(ehDemandaDeManutencao && !veiculoPlaca ? 'tarefa-veiculo-placa' : 'tarefa-titulo')?.focus(), 120);
}

const CHAVE_ULTIMO_PROJETO = 'hg_ultimo_projeto_demanda';

/** Projetos para escolher (pasta › projeto), com o último usado marcado como padrão. */
export function opcoesDeProjeto() {
  return state.dados.pastas.flatMap((pasta) => (pasta.projetos || [])
    .map((projeto) => ({ value: projeto.id, label: projeto.nome, group: pasta.nome })));
}
export function projetoPadrao() {
  const opcoes = opcoesDeProjeto();
  let ultimo = '';
  try { ultimo = localStorage.getItem(CHAVE_ULTIMO_PROJETO) || ''; } catch { /* sem armazenamento local */ }
  return opcoes.some((o) => o.value === ultimo) ? ultimo : opcoes[0]?.value || '';
}
export function lembrarProjeto(id) {
  try { localStorage.setItem(CHAVE_ULTIMO_PROJETO, id); } catch { /* sem armazenamento local */ }
}

/** Quem quer saber quando uma demanda NOVA, aberta a partir do Calendário, foi salva (o Calendário escreve o post-it). */
let aoCriarDoCalendario = null;
let veioDoCalendario = false;
export function aoCriarDemandaDoCalendario(callback) { aoCriarDoCalendario = callback; }

/** Preenche o seletor "Projeto" (pasta › projeto). Devolve false se não existe nenhum projeto. */
function preencherProjetosParaNova() {
  const select = el('tarefa-projeto-escolha');
  const grupos = state.dados.pastas
    .filter((pasta) => (pasta.projetos || []).length)
    .map((pasta) => `<optgroup label="${escapar(pasta.nome)}">${pasta.projetos
      .map((projeto) => `<option value="${escapar(projeto.id)}">${escapar(projeto.nome)}</option>`).join('')}</optgroup>`);
  if (!grupos.length) return false;
  select.innerHTML = grupos.join('');
  let ultimo = '';
  try { ultimo = localStorage.getItem(CHAVE_ULTIMO_PROJETO) || ''; } catch { /* sem armazenamento local */ }
  if (ultimo && [...select.options].some((o) => o.value === ultimo)) select.value = ultimo;
  return true;
}

export function abrirEdicaoTarefa(id) {
  const tarefa = buscarTarefa(id);
  if (!tarefa) {
    toast('Demanda não encontrada', 'Ela pode ter sido removida por outra pessoa.', 'error');
    return;
  }
  mostrar('tarefa-projeto-grupo', false);
  veioDoCalendario = false;

  state.tarefaEmEdicao = tarefa;
  limparEditor();

  el('titulo-tarefa').textContent = 'Editar demanda';
  el('subtitulo-tarefa').textContent = `${tarefa.pastaNome} · ${tarefa.projetoNome}`;

  definirValor('tarefa-id', tarefa.id);
  definirValor('tarefa-projeto-id', '');
  mostrar('tarefa-excluir-btn', true);
  el('tarefa-excluir-btn').dataset.id = tarefa.id;
  definirValor('tarefa-titulo', tarefa.titulo);
  definirValor('tarefa-descricao', tarefa.descricao);
  definirValor('tarefa-status', tarefa.status?.nome || 'Pendente');
  definirValor('tarefa-prioridade', tarefa.prioridade || 'Média');
  definirValor('tarefa-cidade', tarefa.cidade || '');
  definirValor('tarefa-previsao', tarefa.data_previsao || '');
  definirValor('tarefa-vencimento', tarefa.data_vencimento || '');
  definirValor('tarefa-inicio-real', tarefa.data_inicio_real || '');
  definirValor('tarefa-fim-real', tarefa.data_fim_real || '');
  // data_conclusao vem como "AAAA-MM-DD HH:MM:SS"; o campo é só de data.
  definirValor('tarefa-conclusao', tarefa.data_conclusao ? tarefa.data_conclusao.slice(0, 10) : '');
  definirValor('tarefa-etiqueta-nome', tarefa.etiqueta?.nome || '');
  definirValor('tarefa-dependencias', JSON.stringify(tarefa.dependencias || []));
  mostrarCampoVeiculo(Boolean(tarefa.veiculo_placa), tarefa.veiculo_placa || '');

  const cor = tarefa.etiqueta?.cor || '#F5B800';
  definirValor('tarefa-etiqueta-cor', cor);
  el('tarefa-etiqueta-preview').style.background = cor;

  preencherResponsaveis(tarefa.responsavel_id || '');
  preencherCidades();
  renderAnexos(tarefa.anexos);
  renderComentarios(tarefa.comentarios);
  renderHistorico(tarefa.historico);
  renderDependencias();
  trocarAba('anexos');

  const temExtras = Boolean(tarefa.anexos?.length || tarefa.comentarios?.length
    || tarefa.historico?.length || tarefa.dependencias?.length);
  alternarAvancado(temExtras);

  marcarTarefaComoLimpa();
  abrirModal('modal-tarefa');
}

export async function salvarTarefa(botao) {
  const titulo = valor('tarefa-titulo');
  if (!titulo) {
    toast('Título obrigatório', 'Descreva o que precisa ser feito.', 'warning');
    marcarInvalido('tarefa-titulo', 'Descreva o que precisa ser feito.');
    el('tarefa-titulo').focus();
    return;
  }
  limparInvalido('tarefa-titulo');

  const veiculoVisivel = !el('tarefa-veiculo-grupo')?.classList.contains('hidden');
  const veiculoPlaca = veiculoVisivel ? valor('tarefa-veiculo-placa').trim().toUpperCase() : '';
  if (veiculoVisivel && !veiculoPlaca) {
    toast('Selecione o veículo', 'Digite a placa e escolha uma das sugestões da lista.', 'warning');
    marcarInvalido('tarefa-veiculo-placa', 'Selecione o veículo desta demanda.');
    el('tarefa-veiculo-placa').focus();
    return;
  }
  limparInvalido('tarefa-veiculo-placa');

  const vencimento = valor('tarefa-vencimento');
  const previsao = valor('tarefa-previsao');
  const projetoEscolhido = el('tarefa-projeto-grupo')?.classList.contains('hidden') ? '' : valor('tarefa-projeto-escolha');
  if (projetoEscolhido) {
    try { localStorage.setItem(CHAVE_ULTIMO_PROJETO, projetoEscolhido); } catch { /* sem armazenamento local */ }
  }

  if (previsao && vencimento && paraData(previsao) > paraData(vencimento)) {
    toast('Datas invertidas', 'A previsão não pode ser depois do vencimento.', 'warning');
    marcarInvalido('tarefa-vencimento', 'Não pode ser antes da previsão.');
    el('tarefa-vencimento').focus();
    return;
  }
  limparInvalido('tarefa-vencimento');

  const dados = {
    id: valor('tarefa-id'),
    id_projeto: projetoEscolhido || valor('tarefa-projeto-id'),
    titulo,
    descricao: el('tarefa-descricao').value.trim(),
    status: valor('tarefa-status'),
    prioridade: valor('tarefa-prioridade'),
    responsavel_id: valor('tarefa-responsavel'),
    cidade: valor('tarefa-cidade'),
    data_previsao: previsao,
    data_vencimento: vencimento,
    data_limite: vencimento,
    data_inicio_real: valor('tarefa-inicio-real'),
    data_fim_real: valor('tarefa-fim-real'),
    data_conclusao: valor('tarefa-conclusao'),
    etiqueta_nome: valor('tarefa-etiqueta-nome'),
    etiqueta_cor: valor('tarefa-etiqueta-cor'),
    dependencias: JSON.parse(valor('tarefa-dependencias') || '[]'),
    veiculo_placa: veiculoPlaca,
    usuario_nome: nomeDoAutor(),
  };

  if (botao) botao.disabled = true;
  try {
    await api.salvarTarefa(dados);
    instantaneoTarefa = null;
    fecharModal('modal-tarefa');
    await sincronizar();
    toast(dados.id ? 'Demanda atualizada' : 'Demanda criada', titulo);
    state.tarefaEmEdicao = null;
    if (!dados.id && veioDoCalendario) {
      veioDoCalendario = false;
      aoCriarDoCalendario?.({ titulo, vencimento: dados.data_vencimento });
    }
    // Tem placa vinculada (veio de "Agendar Demanda" ou de uma edição
    // que já tinha isso) - a tabela dessa aba e a seção do Prontuário usam
    // um endpoint próprio, fora do `sincronizar()` genérico acima.
    if (veiculoPlaca) recarregarDemandas();
  } catch (erro) { /* toast já exibido */ } finally {
    if (botao) botao.disabled = false;
  }
}

/* ============================================================
   EXCLUSÃO — o botão Gulp (lixeira que expande no hover) é a própria lixeira da interface.
   Fluxo: clicar abre a confirmação normal; confirmando, a animação toda roda NO botão enquanto a API apaga;
   só quando a animação termina a lista é atualizada. Se a API recusar, o botão desenrola de volta (e a API já avisa).
   ============================================================ */
const EXCLUSOES = {
  setor: {
    contexto: (nome) => ({
      nome,
      pastas: state.dados.pastas.filter((p) => p.setor === nome),
      pessoas: state.dados.usuarios.filter((u) => (u.setores || []).includes(nome)).length,
    }),
    confirmar: ({ nome, pastas, pessoas }) => {
      if (pastas.length) {
        toast('Setor em uso', `Troque o setor ou exclua antes: ${pastas.map((p) => p.nome).join(', ')}.`);
        return Promise.resolve(false);
      }
      return confirmar({
        titulo: 'Excluir setor',
        texto: `O setor "${nome}" será removido permanentemente.`
          + (pessoas ? ` ${pessoas} ${plural(pessoas, 'pessoa deixa', 'pessoas deixam')} de ter esse setor.` : ''),
        acao: 'Excluir',
        perigo: true,
      });
    },
    apagar: (nome) => api.excluirSetor(nome),
    depois: async ({ nome }) => {
      await sincronizar();
      toast('Setor excluído', nome);
    },
  },
  usuario: {
    contexto: (id) => state.dados.usuarios.find((u) => u.id === id),
    confirmar: (usuario) => {
      const demandas = todasAsTarefas().filter((t) => t.responsavel_id === usuario?.id).length;
      return confirmar({
        titulo: 'Excluir usuário',
        texto: `A conta de "${nomeDoUsuario(usuario)}" (${usuario?.email || ''}) será removida permanentemente e a pessoa não entra mais.`
          + (demandas ? ` ${demandas} ${plural(demandas, 'demanda dela fica', 'demandas dela ficam')} sem responsável, com o nome anotado no histórico.` : ''),
        acao: 'Excluir',
        perigo: true,
      });
    },
    apagar: (id) => api.excluirUsuario(id),
    depois: async (usuario) => {
      await sincronizar();
      toast('Usuário excluído', nomeDoUsuario(usuario));
    },
  },
  pasta: {
    contexto: (id) => state.dados.pastas.find((p) => p.id === id),
    confirmar: (pasta) => confirmar({
      titulo: 'Excluir pasta',
      texto: `A pasta "${pasta?.nome || ''}" e todos os projetos e demandas dentro dela serão removidos permanentemente.`,
      acao: 'Excluir',
      perigo: true,
    }),
    apagar: (id) => api.excluirPasta(id),
    depois: async () => {
      await sincronizar();
      toast('Pasta excluída', 'A estrutura foi atualizada.');
    },
  },
  projeto: {
    contexto: (id) => state.dados.pastas.flatMap((p) => p.projetos || []).find((p) => p.id === id),
    confirmar: () => confirmar({
      titulo: 'Excluir projeto',
      texto: 'Todas as demandas deste projeto serão removidas permanentemente.',
      acao: 'Excluir',
      perigo: true,
    }),
    apagar: (id) => api.excluirProjeto(id),
    depois: async () => {
      await sincronizar();
      toast('Projeto excluído', 'A estrutura foi atualizada.');
    },
  },
  tarefa: {
    contexto: (id) => buscarTarefa(id),
    confirmar: (tarefa) => confirmar({
      titulo: 'Excluir demanda',
      texto: `"${tarefa?.titulo || 'Esta demanda'}" será removida permanentemente, junto com anexos, comentários e histórico.`,
      acao: 'Excluir',
      perigo: true,
    }),
    apagar: (id) => api.excluirTarefa(id),
    depois: async (tarefa) => {
      instantaneoTarefa = null;
      fecharModal('modal-tarefa');
      await sincronizar();
      toast('Demanda excluída', 'A lista foi atualizada.');
      if (tarefa?.veiculo_placa) recarregarDemandas();
    },
  },
};

function montarBotaoExcluir(slot) {
  const def = EXCLUSOES[slot.dataset.gulpExcluir];
  if (!def || slot.dataset.pronto) return;
  slot.dataset.pronto = '1';
  let contexto = null;
  criarBotaoGulp(slot, {
    mini: true,
    rotulo: 'Excluir',
    acento: 'var(--red)',
    // o id é lido na hora do clique: o botão do editor é um só e troca de demanda a cada abertura
    confirmarAntes: () => {
      contexto = def.contexto(slot.dataset.id);
      return def.confirmar(contexto);
    },
    aoExecutar: () => def.apagar(slot.dataset.id),
    aoConcluir: () => def.depois(contexto),
  });
}

/** Liga o Gulp em toda lixeira `[data-gulp-excluir]` — as que já existem e as que as telas desenharem depois. */
export function iniciarBotoesExcluir() {
  const varrer = () => document.querySelectorAll('[data-gulp-excluir]:not([data-pronto])').forEach(montarBotaoExcluir);
  varrer();
  let agendado = false;
  new MutationObserver(() => {
    if (agendado) return;
    agendado = true;
    queueMicrotask(() => { agendado = false; varrer(); });
  }).observe(document.body, { childList: true, subtree: true });
}

export async function alternarStatusTarefa(id, novoStatus) {
  const tarefa = buscarTarefa(id);
  if (tarefa?.bloqueada && novoStatus === 'Concluída') {
    toast('Demanda bloqueada', 'Conclua primeiro as dependências vinculadas a ela.', 'warning');
    return;
  }

  try {
    await api.alterarStatus({ id, status: novoStatus, usuario_nome: nomeDoAutor() });
    await sincronizar();
    if (tarefa?.veiculo_placa) recarregarDemandas();
  } catch (erro) { /* toast já exibido */ }
}

/* ---------- Anexos e comentários ---------- */
export function enviarAnexo(evento) {
  const arquivo = evento.target.files?.[0];
  if (!arquivo) return;

  if (!state.tarefaEmEdicao) {
    toast('Salve a demanda antes', 'Anexos só podem ser adicionados depois que a demanda existe.', 'warning');
    evento.target.value = '';
    return;
  }

  if (arquivo.size > 24 * 1024 * 1024) {
    toast('Arquivo muito grande', 'O limite por anexo é de 24 MB.', 'warning');
    evento.target.value = '';
    return;
  }

  const leitor = new FileReader();
  leitor.onload = async (leitura) => {
    try {
      const resposta = await api.anexar(state.tarefaEmEdicao.id, {
        nome_arquivo: arquivo.name,
        conteudo: leitura.target.result,
        usuario_nome: nomeDoAutor(),
      });
      state.tarefaEmEdicao.anexos = [...(state.tarefaEmEdicao.anexos || []), resposta.anexo];
      renderAnexos(state.tarefaEmEdicao.anexos);
      toast('Arquivo anexado', arquivo.name);
    } catch (erro) { /* toast já exibido */ }
  };

  leitor.readAsDataURL(arquivo);
  evento.target.value = '';
}

export async function adicionarComentario() {
  const campo = el('novo-comentario');
  const texto = campo.value.trim();
  if (!texto) return;

  if (!state.tarefaEmEdicao) {
    toast('Salve a demanda antes', 'Comentários só podem ser adicionados depois que a demanda existe.', 'warning');
    return;
  }

  try {
    const resposta = await api.comentar(state.tarefaEmEdicao.id, {
      texto,
      usuario_nome: nomeDoAutor(),
      usuario_foto: state.usuario?.foto_perfil || null,
    });
    state.tarefaEmEdicao.comentarios = [...(state.tarefaEmEdicao.comentarios || []), resposta.comentario];
    renderComentarios(state.tarefaEmEdicao.comentarios);
    campo.value = '';
  } catch (erro) { /* toast já exibido */ }
}
