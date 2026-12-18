/**
 * Calendário: um bloco de folhas destacáveis (tear-off-calendar.js). Os adesivos de cada dia SÃO as demandas
 * que vencem nele (dados reais do app, nada é gravado à parte): clicar num adesivo abre a demanda, o botão
 * do dia abre a lista completa no modal de sempre.
 */

import {
  state, el, escapar, cortar, plural, avatarHTML, dataBR, paraData, venceEm,
  todasAsTarefas, metaStatus, metaPrioridade, MESES, DIAS_SEMANA,
} from './state.js';
import { abrirModal } from './ui.js';
import { abrirEdicaoTarefa, abrirNovaTarefa, projetoPadrao, aoCriarDemandaDoCalendario } from './structure.js';
import { createTearOffCalendar } from './tear-off-calendar.js';

const pad2 = (n) => String(n).padStart(2, '0');
const chaveISO = (data) => `${data.getFullYear()}-${pad2(data.getMonth() + 1)}-${pad2(data.getDate())}`;

/** "AAAA-MM-DD" → demandas que vencem naquele dia */
function agruparPorDia() {
  const mapa = new Map();

  todasAsTarefas().forEach((tarefa) => {
    const data = paraData(venceEm(tarefa));
    if (!data) return;
    const chave = chaveISO(data);
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(tarefa);
  });

  return mapa;
}

/**
 * Cor de destaque do bloco (painel lateral, tira, alfinete): o azul da marca. No tema escuro o --brand é um azul
 * claro (bom sobre fundo escuro), mas o painel leva texto branco por cima; por isso lá se usa o azul de marca do
 * tema claro, que dá contraste.
 */
const AZUL_DA_MARCA = '#2563eb';
function corDeDestaque() {
  if (document.documentElement.getAttribute('data-theme') === 'dark') return AZUL_DA_MARCA;
  return getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || AZUL_DA_MARCA;
}

/** Cor do adesivo pelo estado da demanda: atrasada (rosa), concluída (menta), em andamento (azul), o resto amarelo. */
function corDoAdesivo(tarefa) {
  if (tarefa.concluida) return 'mint';
  if (tarefa.atrasada) return 'pink';
  if (tarefa.status?.nome === 'Em Andamento') return 'sky';
  return 'yellow';
}

const PESO_PRIORIDADE = { Alta: 0, Média: 1, Baixa: 2 };

/** Mais importante primeiro: o que ainda está aberto antes do concluído, atrasadas na frente, depois prioridade. */
function porImportancia(a, b) {
  const aberta = (t) => (t.concluida || t.status?.nome === 'Cancelada' ? 1 : 0);
  return aberta(a) - aberta(b)
    || Number(!!b.atrasada) - Number(!!a.atrasada)
    || (PESO_PRIORIDADE[a.prioridade] ?? 1) - (PESO_PRIORIDADE[b.prioridade] ?? 1)
    || String(a.titulo).localeCompare(String(b.titulo), 'pt-BR');
}

let calendario = null;
let observadorDoTema = null;

/** Monta o calendário nos bastidores (tela ainda escondida) para que a primeira visita à aba não precise construí-lo. */
export function aquecerCalendario() {
  if (!calendario) renderCalendario();
  // a fonte dos post-its (Caveat, declarada pelo componente) só seria baixada ao aparecer na tela: pede agora
  ['600 24px Caveat', '400 16px "Phosphor-Bold"'].forEach((fonte) => document.fonts?.load(fonte).catch(() => {}));
}

/** Cria o calendário na primeira vez; nas seguintes só atualiza os adesivos (não desfaz folhas já destacadas). */
export function renderCalendario() {
  const hospedeiro = el('cal-host');
  if (!hospedeiro) return;

  const porDia = agruparPorDia();
  // cada dia mostra suas demandas como adesivos: até 3 empilhados na célula e o resto no "+N" e na lista do painel
  const adesivos = (chave) => (porDia.get(chave) || [])
    .slice()
    .sort(porImportancia)
    .map((tarefa) => ({ id: tarefa.id, text: tarefa.titulo, color: corDoAdesivo(tarefa) }));

  if (calendario) {
    calendario.update({ stickers: adesivos });
    return;
  }

  calendario = createTearOffCalendar(hospedeiro, {
    accent: corDeDestaque(),
    fit: true, // preenche a tela: o bloco cresce junto (letras e animações também)
    maxScale: 2.2,
    locale: 'pt-BR',
    weekStartsOn: 0,
    stickers: adesivos,
    onOpenSticker: abrirEdicaoTarefa,
    // "Nova demanda": abre o painel de criação de sempre (com o vencimento no dia); ao salvar, o post-it cai e escreve sozinho
    onNewItem: (chave) => abrirNovaTarefa('', undefined, { escolherProjeto: true, vencimento: chave, projetoId: projetoPadrao() }),
    onMonthChange: (mes) => { state.mesCalendario = mes; },
    onOpenDay: abrirDia,
  });

  // a demanda criada pelo painel vira post-it: cai com o alfinete e o título é escrito sozinho
  aoCriarDemandaDoCalendario(({ titulo, vencimento }) => {
    if (!el('view-calendario')?.classList.contains('hidden') && calendario) setTimeout(() => calendario?.showCreated(vencimento, titulo), 350);
  });

  // trocar o tema muda a cor da marca: o destaque acompanha
  observadorDoTema = new MutationObserver(() => calendario?.update({ accent: corDeDestaque() }));
  observadorDoTema.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/* ---------- Detalhe do dia ---------- */
function htmlTarefaDoDia(tarefa) {
  const status = metaStatus(tarefa.status?.nome);
  const prioridade = metaPrioridade(tarefa.prioridade);
  const atrasada = tarefa.atrasada && !tarefa.concluida;

  const linhas = [
    `<span class="day-task__item"><i class="ph ph-folder"></i><span>${escapar(tarefa.pastaNome)}</span></span>`,
    `<span class="day-task__item"><i class="ph ph-stack"></i><span>${escapar(tarefa.projetoNome)}</span></span>`,
    `<span class="day-task__item">${avatarHTML(tarefa.responsavel_nome, tarefa.responsavel_foto, 'xs')}<span>${escapar(tarefa.responsavel_nome || 'Não atribuído')}</span></span>`,
    `<span class="day-task__item"><i class="ph ${prioridade.icone}"></i><span>Prioridade ${escapar(tarefa.prioridade || 'Média')}</span></span>`,
  ];

  if (tarefa.cidade) {
    linhas.push(`<span class="day-task__item"><i class="ph ph-map-pin"></i><span>${escapar(tarefa.cidade)}</span></span>`);
  }
  if (tarefa.data_previsao) {
    linhas.push(`<span class="day-task__item"><i class="ph ph-calendar-plus"></i><span>Previsão ${dataBR(tarefa.data_previsao)}</span></span>`);
  }
  linhas.push(`<span class="day-task__item" ${atrasada ? 'style="color:var(--red)"' : ''}>
      <i class="ph ph-hourglass-medium"></i><span>Vencimento ${dataBR(venceEm(tarefa))}</span></span>`);
  if (tarefa.data_conclusao) {
    linhas.push(`<span class="day-task__item" style="color:var(--green-ink)">
        <i class="ph ph-check-circle"></i><span>Concluída ${dataBR(tarefa.data_conclusao)}</span></span>`);
  }

  return `
    <article class="day-task day-task--${prioridade.classe} ${tarefa.concluida ? 'is-done' : ''}">
      <div class="day-task__head">
        <h4 class="day-task__title">${escapar(tarefa.titulo)}</h4>
        <span class="badge ${status.badge}"><i class="ph ${status.icone}"></i>${escapar(tarefa.status?.nome || 'Pendente')}</span>
      </div>

      ${tarefa.descricao ? `<p class="day-task__desc">${escapar(cortar(tarefa.descricao, 260))}</p>` : ''}

      <div class="day-task__grid">${linhas.join('')}</div>

      ${tarefa.etiqueta?.nome
        ? `<div><span class="badge badge--solid" style="background:${escapar(tarefa.etiqueta.cor || '#94A3B8')}"><i class="ph ph-tag"></i>${escapar(tarefa.etiqueta.nome)}</span></div>`
        : ''}

      <div style="display:flex;justify-content:flex-end">
        <button class="btn btn--secondary btn--sm" data-action="edit-task" data-id="${escapar(tarefa.id)}">
          <i class="ph ph-pencil-simple"></i> Abrir demanda
        </button>
      </div>
    </article>`;
}

/** Abre o detalhe das demandas que vencem em `chave` ("AAAA-MM-DD"). */
export function abrirDia(chave) {
  const [ano, mesNumero, dia] = chave.split('-').map(Number);
  const mes = mesNumero - 1;
  const data = new Date(ano, mes, dia);

  const tarefas = todasAsTarefas().filter((tarefa) => {
    const vencimento = paraData(venceEm(tarefa));
    return vencimento
      && vencimento.getDate() === dia
      && vencimento.getMonth() === mes
      && vencimento.getFullYear() === ano;
  });

  // Em datas por extenso o mês vai em minúscula: "5 de setembro".
  el('titulo-dia').textContent = `${DIAS_SEMANA[data.getDay()]}, ${dia} de ${MESES[mes].toLowerCase()}`;
  el('subtitulo-dia').textContent = tarefas.length
    ? `${tarefas.length} ${plural(tarefas.length, 'demanda vence', 'demandas vencem')} neste dia`
    : 'Nenhuma demanda vence neste dia';

  el('corpo-dia').innerHTML = tarefas.length
    ? tarefas.map(htmlTarefaDoDia).join('')
    : `<div class="empty">
         <div class="empty__icon"><i class="ph ph-calendar-check"></i></div>
         <p class="empty__title">Dia livre</p>
         <p class="empty__text">Nenhuma demanda tem vencimento marcado para esta data.</p>
       </div>`;

  abrirModal('modal-dia');
}
