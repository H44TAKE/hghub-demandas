/**
 * Campo de código: um <input> de verdade, invisível, sobre 6 casas desenhadas.
 * Ao aparecer, o campo único se divide nas casas.
 */
const CASAS = 6;

function montar(campo) {
  const caixa = campo.closest('.codigo');
  if (caixa.dataset.pronto) return caixa;
  caixa.dataset.pronto = '1';

  const casas = document.createElement('div');
  casas.className = 'codigo__casas';
  casas.setAttribute('aria-hidden', 'true');
  casas.innerHTML = '<span></span>'.repeat(CASAS);
  caixa.appendChild(casas);

  const desenhar = () => {
    const texto = campo.value;
    const ativa = Math.min(texto.length, CASAS - 1);
    [...casas.children].forEach((casa, i) => {
      const digito = texto[i] || '';
      if (casa.textContent !== digito) casa.textContent = digito;
      casa.classList.toggle('is-cheia', Boolean(digito));
      casa.classList.toggle('is-ativa', i === ativa && document.activeElement === campo);
    });
  };

  campo.addEventListener('input', () => {
    campo.value = campo.value.replace(/\D/g, '').slice(0, CASAS);
    desenhar();
  });
  // colar "123 456" ou "123-456" não pode perder dígito por causa do maxlength
  campo.addEventListener('paste', (evento) => {
    evento.preventDefault();
    campo.value = (evento.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, CASAS);
    desenhar();
  });
  // o cursor fica sempre no fim: as casas não mostram posição no meio do texto
  const irAoFim = () => { campo.setSelectionRange(campo.value.length, campo.value.length); desenhar(); };
  campo.addEventListener('focus', irAoFim);
  campo.addEventListener('click', irAoFim);
  campo.addEventListener('keyup', irAoFim);
  campo.addEventListener('blur', desenhar);
  caixa.desenhar = desenhar;
  return caixa;
}

/** Chamar sempre que a etapa do código aparecer. */
export function mostrarCodigo(id) {
  const campo = document.getElementById(id);
  if (!campo) return;
  const caixa = montar(campo);
  caixa.desenhar();
  caixa.classList.remove('is-dividindo');
  void caixa.offsetWidth; // reinicia a animação
  caixa.classList.add('is-dividindo');
}
