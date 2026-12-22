/**
 * Menu lateral em árvore: porte do "Sidebar sub-menu" (xevrion, lab.xevrion.dev; ideia de Pranav Patel)
 * para JS puro. Uma pasta aberta por vez, projetos pendurados em galhos, o galho do projeto escolhido
 * na cor da pasta. O DOM é mantido entre os redesenhos para as transições acontecerem.
 */
import { escapar } from './state.js';

// medidas do original, em px
const LINHA = 38;
const TRONCO = 8;
const CURVA = 7;
const ALCANCE = 22;
const TITULO = 44;

const meio = (i) => i * LINHA + LINHA / 2;
const galho = (y) => `M${TRONCO} ${y - CURVA} Q${TRONCO} ${y} ${TRONCO + CURVA} ${y} H${ALCANCE}`;
const aceso = (y) => `M${TRONCO} 0 V${y - CURVA} Q${TRONCO} ${y} ${TRONCO + CURVA} ${y} H${ALCANCE}`;

function htmlSecao(secao) {
  const fim = secao.itens.length - 1;
  const arvore = fim < 0 ? '' : [`M${TRONCO} 0 V${meio(fim) - CURVA}`, ...secao.itens.map((_, i) => galho(meio(i)))].join(' ');
  const itens = secao.itens.map((item, i) => `
    <li style="--i:${i}">
      <button type="button" class="arv__item" data-action="abrir-projeto" data-id="${escapar(item.id)}" data-nav="projeto:${escapar(item.id)}" title="${escapar(item.nome)}">
        <i class="ph ph-list-checks"></i><span class="arv__nome">${escapar(item.nome)}</span><span class="arv__conta num"></span>
      </button>
    </li>`).join('');

  return `
    <div class="arv__secao" data-secao="${escapar(secao.id)}" style="--tom:${escapar(secao.cor)}">
      <div class="arv__topo">
        <button type="button" class="arv__titulo" data-action="abrir-pasta" data-id="${escapar(secao.id)}" data-nav="pasta:${escapar(secao.id)}" title="${escapar(secao.titulo)}">${escapar(secao.titulo)}</button>
        <span class="arv__acoes" data-action="noop">
          <button class="icon-btn icon-btn--gold ${secao.favorito ? 'is-on' : ''}" data-action="toggle-fav" data-item="pasta_${escapar(secao.id)}" aria-label="Favoritar pasta"><i class="${secao.favorito ? 'ph-fill' : 'ph'} ph-star"></i></button>
          <button class="icon-btn" data-action="new-project" data-pasta="${escapar(secao.id)}" aria-label="Novo projeto" title="Novo projeto"><i class="ph ph-plus"></i></button>
          <button class="icon-btn" data-action="edit-folder" data-id="${escapar(secao.id)}" data-nome="${escapar(secao.titulo)}" data-cor="${escapar(secao.cor)}" data-setor="${escapar(secao.setor)}" aria-label="Editar pasta"><i class="ph ph-pencil-simple"></i></button>
          <span class="gp-slot" data-gulp-excluir="pasta" data-id="${escapar(secao.id)}"></span>
        </span>
      </div>
      <div class="arv__dobra">
        <div class="arv__galhos">
          <svg aria-hidden="true" width="${ALCANCE}" height="${secao.itens.length * LINHA}" fill="none">
            <path class="arv__linha" d="${arvore}"></path>
            <path class="arv__aceso" pathLength="1"></path>
          </svg>
          <ul>${itens}</ul>
        </div>
      </div>
    </div>`;
}

/**
 * @param nav      elemento do menu (fica vivo entre redesenhos)
 * @param secoes   [{id, titulo, cor, setor, favorito, itens: [{id, nome, conta, atrasado}]}]
 * @param ativo    id do projeto escolhido ('' = nenhum)
 * @param abertas  ids das pastas abertas
 */
export function desenharMenu(nav, secoes, ativo, abertas) {
  const desenho = JSON.stringify(secoes.map((s) => [s.id, s.titulo, s.cor, s.setor, s.favorito, s.itens.map((i) => [i.id, i.nome])]));
  const novo = nav.dataset.desenho !== desenho;
  if (novo) {
    const rolagem = nav.scrollTop;
    nav.classList.add('is-montando'); // remontagem não repete as animações
    nav.innerHTML = `<div class="arv__trilho"><span class="arv__barra"></span>${secoes.map(htmlSecao).join('')}</div>`;
    nav.dataset.desenho = desenho;
    nav.scrollTop = rolagem;
  }

  const blocos = [...nav.querySelectorAll('.arv__secao')];
  secoes.forEach((secao, s) => {
    const bloco = blocos[s];
    const aberta = abertas.has(secao.id);
    bloco.classList.toggle('is-aberta', aberta);
    bloco.querySelector('.arv__titulo').setAttribute('aria-expanded', String(aberta));
    bloco.querySelector('.arv__dobra').inert = !aberta;

    bloco.querySelectorAll('.arv__item').forEach((botao, i) => {
      const item = secao.itens[i];
      botao.classList.toggle('is-on', item.id === ativo);
      botao.setAttribute('aria-current', String(item.id === ativo));
      const conta = botao.querySelector('.arv__conta');
      conta.textContent = item.conta || '';
      conta.classList.toggle('is-atrasado', item.atrasado);
      conta.title = item.atrasado ? 'Há demandas atrasadas' : '';
    });

    const escolhido = secao.itens.findIndex((item) => item.id === ativo);
    const luz = bloco.querySelector('.arv__aceso');
    luz.style.opacity = escolhido < 0 ? '0' : '1';
    if (escolhido >= 0) luz.style.d = `path('${aceso(meio(escolhido))}')`;
  });

  // com uma pasta aberta, o título dela para sempre em índice × altura: a barra vai direto para lá
  const barra = nav.querySelector('.arv__barra');
  const indice = abertas.size === 1 ? secoes.findIndex((s) => abertas.has(s.id)) : -1;
  barra.style.opacity = indice < 0 ? '0' : '1';
  if (indice >= 0) {
    barra.style.transform = `translateY(${indice * TITULO}px)`;
    barra.style.backgroundColor = secoes[indice].cor;
  }

  if (novo) {
    void nav.offsetWidth;
    requestAnimationFrame(() => nav.classList.remove('is-montando'));
  }
}
