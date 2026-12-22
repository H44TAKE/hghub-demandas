/**
 * "Event Calendar" do mors-component-library (https://github.com/murad-sinatra/mors-component-library),
 * autor Murad, licença MIT (Copyright (c) 2026 Murad). Portado de React para JS puro e adaptado às demandas:
 * barra com mês e "Hoje", grade começando na segunda, painel do dia com cartões e o formulário de inclusão.
 * O zoom ao clicar num dia veio do calendário anterior do app. Só desenha: os eventos
 * {id, title, date:"AAAA-MM-DD", description, tone} vêm de fora.
 */
const pad2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const deIso = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const texto = (tag, classe, conteudo) => {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (conteudo !== undefined) e.textContent = conteudo;
  return e;
};
const botao = (classe, conteudo, rotulo, aoClicar) => {
  const b = texto('button', classe, conteudo);
  b.type = 'button';
  if (rotulo) b.setAttribute('aria-label', rotulo);
  b.addEventListener('click', aoClicar);
  return b;
};
const extenso = (d, opcoes) => new Intl.DateTimeFormat('pt-BR', opcoes).format(d);
const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']; // a semana começa na segunda, como no original
const icone = (nome) => { const i = document.createElement('i'); i.className = `ph ${nome}`; i.setAttribute('aria-hidden', 'true'); return i; };
const comIcone = (b, nome) => { b.prepend(icone(nome)); return b; };

export function createEventCalendar(host, props) {
  let selecionado = iso(new Date());
  let mes = new Date(deIso(selecionado).getFullYear(), deIso(selecionado).getMonth(), 1);
  let eventos = props.events || (() => []);

  const raiz = texto('div', 'evc');
  const principal = texto('section', 'evc__mes');
  const lateral = texto('aside', 'evc__dia');
  raiz.append(principal, lateral);
  host.replaceChildren(raiz);
  principal.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !principal.dataset.zoom) return;
    e.stopPropagation();
    fecharZoom();
  });
  // a janela mudou de tamanho com um dia aberto: as medidas do zoom envelhecem, então refaz no tamanho novo
  let medida = '';
  new ResizeObserver(() => {
    const agora = `${principal.clientWidth}x${principal.clientHeight}`;
    const mudou = medida && agora !== medida;
    medida = agora;
    if (!mudou || !zoom) return;
    const chave = zoom.cela.dataset.dia;
    fecharZoom(true);
    abrirZoom(chave);
  }).observe(principal);

  const irPara = (novoMes) => {
    mes = novoMes;
    const hoje = new Date();
    selecionado = iso(mes.getMonth() === hoje.getMonth() && mes.getFullYear() === hoje.getFullYear() ? hoje : mes);
    props.onMonthChange?.(mes);
    desenhar(true);
  };
  const escolher = (chave, focar) => {
    selecionado = chave;
    const d = deIso(chave);
    mes = new Date(d.getFullYear(), d.getMonth(), 1);
    desenhar();
    if (focar) principal.querySelector(`[data-dia="${chave}"]`)?.focus();
  };

  function desenharMes(animar) {
    zoom = null;
    window.clearTimeout(timerZoom);
    delete principal.dataset.zoom;
    const topo = texto('header', 'evc__topo');
    topo.append(
      comIcone(botao('evc__seta', undefined, 'Mês anterior', () => irPara(new Date(mes.getFullYear(), mes.getMonth() - 1, 1))), 'ph-caret-left'),
      texto('h3', 'evc__titulo', extenso(mes, { month: 'long', year: 'numeric' })),
      comIcone(botao('evc__seta', undefined, 'Próximo mês', () => irPara(new Date(mes.getFullYear(), mes.getMonth() + 1, 1))), 'ph-caret-right'),
      botao('evc__hoje', 'Hoje', '', () => escolher(iso(new Date()))),
    );

    const semana = texto('div', 'evc__semana');
    DIAS.forEach((d) => semana.append(texto('span', '', d)));

    const grade = texto('div', animar ? 'evc__grade evc__grade--entra' : 'evc__grade');
    const recuo = (mes.getDay() + 6) % 7;
    const inicio = new Date(mes.getFullYear(), mes.getMonth(), 1 - recuo);
    const semanas = Math.ceil((recuo + new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate()) / 7);
    const hoje = iso(new Date());
    for (let i = 0; i < semanas * 7; i += 1) {
      const d = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + i);
      const chave = iso(d);
      const lista = eventos(chave);
      const cela = botao('evc__cela', undefined,
        `${extenso(d, { day: 'numeric', month: 'long' })}, ${lista.length} demanda(s)`, () => { escolher(chave); abrirZoom(chave); });
      cela.dataset.dia = chave;
      cela.classList.toggle('is-fora', d.getMonth() !== mes.getMonth());
      cela.classList.toggle('is-hoje', chave === hoje);
      cela.classList.toggle('is-selecionado', chave === selecionado);
      cela.setAttribute('aria-pressed', String(chave === selecionado));
      cela.append(texto('span', 'evc__num', d.getDate()));
      const visiveis = lista.slice(0, lista.length > 3 ? 2 : 3);
      visiveis.forEach((ev) => cela.append(texto('span', `evc__chip evc--${ev.tone}`, ev.title)));
      if (lista.length > 3) cela.append(texto('span', 'evc__mais', `+${lista.length - visiveis.length} mais`));
      grade.append(cela);
    }
    grade.addEventListener('keydown', (e) => {
      const passo = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!passo) return;
      e.preventDefault();
      const d = deIso(selecionado);
      d.setDate(d.getDate() + passo);
      escolher(iso(d), true);
    });
    const camada = texto('div', 'evc__camada');
    camada.append(topo, semana, grade);
    principal.replaceChildren(camada);
  }

  /* ---------- zoom no dia: o mesmo do calendário antigo (de folhas) ----------
     A grade inteira se aproxima do dia (até 1,8x) e o dia cresce o resto do caminho por cima de um vidro fosco,
     mostrando as demandas dentro dele. Mesmos tempos e curvas do componente antigo. */
  let zoom = null;
  let timerZoom = 0;

  function abrirZoom(chave) {
    const camada = principal.querySelector('.evc__camada');
    const grade = principal.querySelector('.evc__grade');
    const cela = principal.querySelector(`[data-dia="${chave}"]`);
    if (!cela || zoom) return;
    window.clearTimeout(timerZoom);
    grade.classList.remove('evc__grade--entra');

    const lista = eventos(chave);
    const cw = cela.offsetWidth;
    const ch = cela.offsetHeight;
    let x = 0;
    let y = 0;
    for (let e = cela; e && e !== camada; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    const topo = 62;
    const sobra = principal.clientHeight - topo - 90;
    const s = Math.min((principal.clientWidth * 0.82) / cw, sobra / ch);
    const perto = Math.min(1.8, s);

    const vidro = texto('div', 'evc__vidro');
    vidro.style.setProperty('--desfoque', `${(7 / perto).toFixed(2)}px`);
    vidro.addEventListener('click', () => fecharZoom());
    grade.append(vidro);

    // a lista do dia fica FORA da folha ampliada, no tamanho real, exatamente onde o dia vai parar: assim ela
    // rola direito e nada vaza para fora do cartão
    const dentro = texto('div', 'evc__dentro');
    dentro.style.width = `${cw * s}px`;
    dentro.style.height = `${ch * s}px`;
    dentro.style.left = `${principal.clientWidth / 2 - (cw * s) / 2}px`;
    dentro.style.top = `${topo + sobra / 2 - (ch * s) / 2}px`;
    const itens = texto('div', 'evc__lista');
    lista.forEach((ev) => {
      const item = botao(`evc__item evc--${ev.tone}`, undefined, '', () => { fecharZoom(true); props.onOpenEvent?.(ev.id); });
      item.append(texto('strong', '', ev.title));
      if (ev.description) item.append(texto('span', '', ev.description));
      itens.append(item);
    });
    if (!lista.length) itens.append(texto('p', 'evc__vazio', 'Nenhuma demanda neste dia.'));
    dentro.append(texto('strong', 'evc__grande', deIso(chave).getDate()), itens);
    principal.append(dentro);

    const rotulo = texto('div', 'evc__rotulo', extenso(deIso(chave), { weekday: 'long', day: 'numeric', month: 'long' }));
    const barra = texto('div', 'evc__barra');
    if (lista.length) {
      barra.append(botao('evc__ferramenta', lista.length === 1 ? '1 demanda' : `${lista.length} demandas`, '', () => { fecharZoom(true); props.onOpenDay?.(chave); }));
    }
    barra.append(
      botao('evc__ferramenta evc__ferramenta--forte', '+ Nova demanda', '', () => { fecharZoom(true); props.onNewEvent?.(chave); }),
      botao('evc__ferramenta', '×', 'Fechar', () => fecharZoom()),
    );
    principal.append(rotulo, barra);

    zoom = { camada, cela, vidro, dentro, rotulo, barra };
    void camada.offsetWidth; // fixa o estado inicial para as transições acontecerem
    principal.dataset.zoom = 'true';
    cela.dataset.ativo = 'true';
    camada.style.transform = `translate(${(principal.clientWidth / 2 - camada.offsetLeft - perto * (x + cw / 2)).toFixed(2)}px, ${(topo + sobra / 2 - camada.offsetTop - perto * (y + ch / 2)).toFixed(2)}px) scale(${perto.toFixed(4)})`;
    cela.style.transform = `scale(${(s / perto).toFixed(4)})`;
    barra.lastElementChild.focus({ preventScroll: true });
  }

  /** @param {boolean} [naHora]  sem animação (quando outra janela vai abrir por cima). */
  function fecharZoom(naHora = false) {
    if (!zoom) return;
    const { camada, cela, vidro, dentro, rotulo, barra } = zoom;
    zoom = null;
    delete principal.dataset.zoom;
    camada.style.transform = '';
    cela.style.transform = '';
    const limpar = () => {
      [vidro, dentro, rotulo, barra].forEach((e) => e.remove());
      delete cela.dataset.ativo;
      cela.focus({ preventScroll: true });
    };
    if (naHora) limpar();
    else timerZoom = window.setTimeout(limpar, 720);
  }

  const rascunho = { titulo: '', descricao: '' }; // sobrevive aos redesenhos

  function campo(rotulo, nome, dica, obrigatorio) {
    const l = texto('label', 'evc__campo');
    const i = document.createElement('input');
    i.type = 'text';
    i.placeholder = dica;
    i.required = obrigatorio;
    i.value = rascunho[nome];
    i.addEventListener('input', () => { rascunho[nome] = i.value; });
    l.append(texto('span', '', rotulo), i);
    return l;
  }

  function desenharDia() {
    const lista = eventos(selecionado);
    const cabeca = texto('header', 'evc__dia-topo');
    cabeca.append(
      texto('h4', 'evc__dia-titulo', extenso(deIso(selecionado), { weekday: 'long', day: 'numeric', month: 'long' })),
      texto('p', 'evc__dia-total', !lista.length ? 'Nenhuma demanda' : lista.length === 1 ? '1 demanda' : `${lista.length} demandas`),
    );
    const itens = texto('ul', 'evc__lista');
    lista.forEach((ev) => {
      const linha = texto('li', 'evc__cartao');
      const corpo = texto('div', 'evc__corpo');
      corpo.append(texto('span', 'evc__nome', ev.title));
      if (ev.description) corpo.append(texto('span', 'evc__nota', ev.description));
      linha.append(
        texto('span', `evc__amostra evc--${ev.tone}`),
        corpo,
        comIcone(botao('evc__seta', undefined, `Editar ${ev.title}`, () => props.onOpenEvent?.(ev.id)), 'ph-pencil-simple'),
      );
      itens.append(linha);
    });

    const form = texto('form', 'evc__incluir');
    const enviar = comIcone(texto('button', 'evc__adicionar', 'Adicionar'), 'ph-plus');
    enviar.type = 'submit';
    form.append(campo('Título', 'titulo', 'Título da demanda', true), campo('Descrição', 'descricao', 'Observação (opcional)', false), enviar);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const titulo = rascunho.titulo.trim();
      if (!titulo) return;
      // abre o painel de criação de sempre, já preenchido (a demanda precisa de um projeto)
      props.onNewEvent?.(selecionado, { titulo, descricao: rascunho.descricao.trim() });
    });
    lateral.replaceChildren(cabeca, itens, form);
  }

  function limparRascunho() {
    rascunho.titulo = '';
    rascunho.descricao = '';
  }

  function desenhar(animar = false) {
    desenharMes(animar);
    desenharDia();
  }
  desenhar(true);

  return {
    update(novas) { if (novas.events) eventos = novas.events; desenhar(); },
    select: escolher,
    clearDraft() { limparRascunho(); desenharDia(); },
  };
}
