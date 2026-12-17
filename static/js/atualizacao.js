/**
 * Atualizações do sistema: tela "Atualizações" (versão, novidades, barra de progresso, restaurar versão anterior),
 * verificação sem travar a interface e a ATUALIZAÇÃO OBRIGATÓRIA: quando existe versão nova, uma tela cobre o app
 * inteiro e a única saída é o botão de download (botao-tide.js), que baixa e instala sozinho. Quem decide se a tela
 * aparece é o servidor (`estado.forcar`): ele já exclui o que viraria beco sem saída (versão que falhou ao
 * instalar ou que a pessoa acabou de desfazer).
 */

import { api } from './api.js';
import { el, escapar } from './state.js';
import { abrirModal, toast } from './ui.js';
import { criarBotaoTide } from './botao-tide.js';

const FASES_ATIVAS = new Set(['verificando', 'baixando', 'aplicando']);
let estado = null;
let temporizador = null;
let avisouInstalacao = false;
let tide = null; // o botão da tela obrigatória (criado uma vez, na primeira vez que ela aparece)
let acaoEmCurso = false; // o clique em "Atualizar" está rodando (baixar -> instalar)
let bloqueados = []; // o que recebeu `inert` enquanto a tela obrigatória está aberta

const requisicao = (caminho, metodo = 'GET') => api.atualizacao(caminho, metodo);

function atualizarAviso() {
  const ponto = el('atualizacao-ponto');
  const ha = estado && ['disponivel', 'pronta', 'adiada'].includes(estado.fase) && estado.versao_nova;
  ponto?.classList.toggle('hidden', !ha);
  atualizarTelaObrigatoria();
}

/* ---------- Tela obrigatória ---------- */
/** Deixa o resto da página fora de alcance (clique, Tab, atalhos, leitor de tela) enquanto a tela está aberta. */
function bloquearPagina(bloquear) {
  const tela = el('atualizacao-obrigatoria');
  if (bloquear) {
    if (bloqueados.length) return;
    bloqueados = [...document.body.children].filter((n) =>
      n !== tela && n.id !== 'toasts' && !['SCRIPT', 'STYLE', 'LINK'].includes(n.tagName));
    bloqueados.forEach((n) => { n.inert = true; });
  } else {
    bloqueados.forEach((n) => { n.inert = false; });
    bloqueados = [];
  }
}

function textoDaTela(e) {
  switch (e.fase) {
    case 'baixando': return ['Baixando a versão ' + e.versao_nova + '…', 'Aguarde: assim que terminar, o sistema se instala sozinho.'];
    case 'aplicando': return ['Instalando a versão ' + e.versao_nova + '…', 'O sistema vai fechar e abrir de novo sozinho. Seus dados não são alterados.'];
    case 'pronta': return ['Versão ' + e.versao_nova + ' pronta para instalar', 'Aperte o botão: o sistema fecha e abre de novo sozinho. Seus dados não são alterados.'];
    case 'erro': return ['Não foi possível atualizar', 'Confira a conexão e tente de novo.'];
    default: return ['Atualização necessária', `Há uma versão nova (${e.versao_nova}). Para continuar usando o sistema, é preciso atualizar. Seus dados não são alterados.`];
  }
}

const formatarTamanho = (bytes) => (bytes > 0 ? `${(bytes / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : '');

function atualizarTelaObrigatoria() {
  const tela = el('atualizacao-obrigatoria');
  if (!tela) return;
  const exigir = Boolean(estado?.forcar);
  const aberta = !tela.classList.contains('hidden');
  if (!exigir && !acaoEmCurso) {
    if (aberta) { tela.classList.add('hidden'); bloquearPagina(false); }
    return;
  }
  if (!estado) return;

  if (!aberta) {
    // Fecha o que estiver aberto por cima (modal "Atualizações", perfil, notificações) antes de bloquear.
    document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    tela.classList.remove('hidden');
    bloquearPagina(true);
  }

  // Já apertou e o arquivo está pronto: o texto de "aperte o botão" ficaria velho, vira o de instalação.
  const instalando = estado.fase === 'pronta' && tide && tide.fase !== 'idle';
  const [titulo, texto] = textoDaTela(instalando ? { ...estado, fase: 'aplicando' } : estado);
  el('atualizacao-obrig-titulo').textContent = titulo;
  el('atualizacao-obrig-texto').textContent = texto;

  const notas = el('atualizacao-obrig-notas');
  notas.innerHTML = (estado.notas || []).slice(0, 5).map((n) => `<li>${escapar(n)}</li>`).join('');
  notas.classList.toggle('hidden', !(estado.notas || []).length);

  const erro = el('atualizacao-obrig-erro');
  erro.textContent = estado.fase === 'erro' ? (estado.erro || '') : '';
  erro.classList.toggle('hidden', !erro.textContent);

  const nome = `HGhub ${estado.versao_nova}`;
  if (!tide) {
    tide = criarBotaoTide(el('atualizacao-obrig-acao'), {
      nome,
      meta: `instalada: ${estado.versao_instalada}`,
      cartao: true, // o cartão horizontal do original: nome à esquerda, botão à direita
      manterConcluido: true, // depois do ok vem a instalação: a seta não volta
      textos: {
        ocioso: 'Aperte para atualizar',
        recebendo: 'Baixando…',
        salvo: (tam) => `Baixado${tam ? ` · ${tam}` : ''} · instalando…`,
      },
      aoPressionar: executarAtualizacao,
      aoConcluir: instalarAtualizacao,
    });
    tide.focar();
  } else if (!tide.ocupado) {
    tide.definirNome(nome);
  }
  // Página recarregada no meio do download: o botão retoma sozinho de onde o servidor está.
  if (estado.fase === 'baixando' && !acaoEmCurso && tide.fase === 'idle') tide.iniciar();
  // Já instalando (sem ninguém ter apertado nesta página): só o andamento, sem botão.
  el('atualizacao-obrig-acao').classList.toggle('hidden', estado.fase === 'aplicando' && !acaoEmCurso && tide.fase === 'idle');
}

/** Ao apertar: baixa (se preciso) acompanhando o servidor e, quando termina, fecha o anel (o `aoConcluir` instala). */
async function executarAtualizacao() {
  acaoEmCurso = true;
  try {
    if (['disponivel', 'adiada', 'erro'].includes(estado.fase)) {
      const r = await requisicao('/baixar', 'POST');
      if (r.fase) estado = r;
    }
    const limite = Date.now() + 20 * 60 * 1000;
    while (estado.fase === 'baixando') {
      if (Date.now() > limite) throw new Error('O download demorou demais. Tente de novo.');
      tide.definirProgresso(estado.progresso / 100);
      atualizarTelaObrigatoria();
      await new Promise((r) => setTimeout(r, 500));
      estado = await requisicao('/estado');
      desenhar();
    }
    if (estado.fase !== 'pronta') throw new Error(estado.erro || 'Não foi possível baixar a atualização.');
    tide.concluir(formatarTamanho(estado.total));
    atualizarTelaObrigatoria();
  } catch (falha) {
    acaoEmCurso = false;
    toast('Não foi possível atualizar', falha?.message || 'Tente novamente.', 'error');
    tide.cancelar('Não foi possível baixar. Tente de novo.');
    try { estado = await requisicao('/estado'); } catch (_) { /* servidor indisponível: o próximo ciclo atualiza */ }
    atualizarAviso();
    desenhar();
  }
}

/** O anel fechou e o ok subiu: pede ao servidor para instalar (ele fecha o app e o instalador reabre). */
async function instalarAtualizacao() {
  try {
    await requisicao('/aplicar', 'POST');
  } catch (falha) {
    acaoEmCurso = false;
    toast('Não foi possível instalar', falha?.message || 'Tente novamente.', 'error');
    tide.cancelar('Não foi possível instalar. Tente de novo.');
    try { estado = await requisicao('/estado'); } catch (_) { /* idem */ }
    atualizarAviso();
    desenhar();
    return;
  }
  // Mantém a tela aberta: quem a fecha é o reinício do app.
  try { estado = await requisicao('/estado'); } catch (_) { /* o servidor já está fechando para instalar */ }
  acaoEmCurso = false;
  atualizarAviso();
  desenhar();
}

function descreverFase(e) {
  switch (e.fase) {
    case 'desligado': return { titulo: 'Atualização automática indisponível', texto: 'Este programa ainda não está ligado a um repositório de atualizações.' };
    case 'verificando': return { titulo: 'Procurando atualizações…', texto: 'Isso leva alguns segundos.' };
    case 'atualizado': return { titulo: 'Você está na versão mais recente', texto: `Versão ${e.versao_instalada}.` };
    case 'disponivel': return { titulo: `Nova versão ${e.versao_nova} disponível`, texto: `Você está na ${e.versao_instalada}.` };
    case 'baixando': return { titulo: `Baixando a versão ${e.versao_nova}…`, texto: 'Pode continuar usando o sistema.' };
    case 'pronta': return { titulo: `Versão ${e.versao_nova} pronta para instalar`, texto: 'O sistema vai fechar e abrir de novo sozinho. Seus dados não são alterados.' };
    case 'aplicando': return { titulo: 'Instalando…', texto: 'O sistema vai reabrir em instantes.' };
    case 'erro': return { titulo: 'Não foi possível atualizar', texto: e.erro || 'Tente novamente.' };
    default: return { titulo: 'Atualizações', texto: 'Clique em "Verificar agora".' };
  }
}

function desenhar() {
  const corpo = el('atualizacao-corpo');
  const acoes = el('atualizacao-acoes');
  if (!corpo || !estado) return;
  const e = estado;
  const d = descreverFase(e);
  el('atualizacao-versao').textContent = `Versão instalada: ${e.versao_instalada}`;
  const notas = (e.notas || []).map((n) => `<li>${escapar(n)}</li>`).join('');
  const barra = e.fase === 'baixando' || e.fase === 'pronta'
    ? `<div class="atualizacao__barra" role="progressbar" aria-valuenow="${e.progresso}" aria-valuemin="0" aria-valuemax="100">
         <i style="width:${e.progresso}%"></i></div><p class="atualizacao__pct">${e.progresso}%</p>` : '';
  corpo.innerHTML = `
    <p class="atualizacao__titulo">${escapar(d.titulo)}</p>
    <p class="atualizacao__texto">${escapar(d.texto)}</p>
    ${barra}
    ${notas ? `<p class="atualizacao__rotulo">Novidades</p><ul class="atualizacao__notas">${notas}</ul>` : ''}`;

  const botoes = [];
  const ocupado = FASES_ATIVAS.has(e.fase);
  if (e.fase === 'disponivel') botoes.push(['atualizacao-baixar', 'Baixar e atualizar', 'btn--primary']);
  if (e.fase === 'pronta') botoes.push(['atualizacao-aplicar', 'Atualizar agora', 'btn--primary']);
  if (e.fase === 'erro' && e.versao_nova) botoes.push(['atualizacao-baixar', 'Tentar de novo', 'btn--primary']);
  if (e.url_novidades && ['disponivel', 'pronta'].includes(e.fase)) botoes.push(['atualizacao-novidades', 'Ver novidades', 'btn--secondary']);
  if (e.configurado) botoes.push(['atualizacao-verificar', 'Verificar agora', 'btn--secondary', ocupado]);
  if (e.pode_restaurar) botoes.push(['atualizacao-restaurar', 'Voltar à versão anterior', 'btn--secondary', ocupado]);
  acoes.innerHTML = botoes.map(([acao, rotulo, classe, off]) =>
    `<button type="button" class="btn ${classe}" data-action="${acao}" ${off ? 'disabled' : ''}>${escapar(rotulo)}</button>`).join('');
}

async function atualizarEstado() {
  try {
    estado = await requisicao('/estado');
  } catch (falha) {
    return;
  }
  atualizarAviso();
  desenhar();
  if (estado.fase === 'aplicando' && !avisouInstalacao) {
    // Instalação automática ao abrir: avisa antes de o sistema fechar e reabrir sozinho.
    avisouInstalacao = true;
    toast('Atualizando o sistema', `Instalando a versão ${estado.versao_nova}. O sistema vai fechar e abrir de novo sozinho.`, 'info');
  }
  clearTimeout(temporizador);
  const modalAberto = !el('modal-atualizacoes')?.classList.contains('hidden');
  if (FASES_ATIVAS.has(estado.fase) || (modalAberto && estado.fase === 'baixando')) {
    temporizador = setTimeout(atualizarEstado, 700);
  }
}

export async function iniciarAtualizacoes() {
  // Espera o servidor fazer a 1ª verificação (acontece em segundo plano ~8 s depois de abrir).
  await atualizarEstado();
  setInterval(atualizarEstado, 5 * 60 * 1000);
  // A verificação automática roda ~8 s depois de abrir: olha de novo logo depois para acompanhar o download e a instalação.
  [12_000, 30_000].forEach((ms) => setTimeout(atualizarEstado, ms));
  try {
    const { novidade } = await requisicao('/novidade');
    if (novidade) toast('Atualização concluída', `O sistema foi atualizado da versão ${novidade.de} para a ${novidade.para}.`, 'success');
  } catch (falha) { /* silencioso */ }
}

export async function abrirAtualizacoes() {
  abrirModal('modal-atualizacoes');
  await atualizarEstado();
}

async function acao(caminho, mensagemErro) {
  try {
    const r = await requisicao(caminho, 'POST');
    if (r.fase) estado = r;
    desenhar();
    atualizarEstado();
    return r;
  } catch (falha) {
    toast(mensagemErro, falha.message, 'error');
    return null;
  }
}

export const verificarAtualizacao = () => acao('/verificar', 'Não foi possível verificar');
export const baixarAtualizacao = () => acao('/baixar', 'Não foi possível baixar');
export async function aplicarAtualizacao() {
  const r = await acao('/aplicar', 'Não foi possível instalar');
  if (r?.message) toast('Instalando', r.message, 'info');
}
export async function restaurarVersaoAnterior() {
  const r = await acao('/restaurar', 'Não foi possível voltar');
  if (r?.message) toast('Voltando', r.message, 'info');
}
export function verNovidades() {
  if (estado?.url_novidades) window.open(estado.url_novidades, '_blank', 'noopener');
}
