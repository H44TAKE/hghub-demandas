# -*- coding: utf-8 -*-
"""Espelho das abas da planilha de manutenção: uma aba no app para cada aba VISÍVEL do .xlsx.

Decisões do setor (ver [[Módulo de Manutenção]] no Segundo Cérebro):
- Só as abas visíveis entram. As ocultas são cópias antigas ou controles por km aposentados.
- "Controle mangote" continua fora do app, mesmo visível na planilha (decisão de negócio).
- Cada aba vira uma tabela fiel às colunas da planilha, com um resumo por status no topo.

Regras de leitura:
- Tudo é SOMENTE LEITURA e usa os mesmos bytes em cache de `manutencao._obter_bytes_planilha`
  (abrir uma aba não baixa a planilha de novo).
- Status, próxima data e "falta" vêm do Prontuário (`montar_prontuario_frota`), não das fórmulas
  da planilha: assim a aba mostra exatamente o mesmo status do Dashboard e do Prontuário, e as
  regras do app (alinhamento semestral, SR-Tanques 180 dias, datas de 1899 descartadas) valem aqui.
- Os demais campos (estabelecimento, chamado, OC/OS, observações...) vêm crus da planilha.
- Uma aba visível que o app ainda não conhece aparece mesmo assim, num modo genérico
  (cabeçalho detectado sozinho), para nenhuma aba nova da equipe ficar de fora.
"""

import io
import re
import unicodedata
import zipfile
from xml.etree import ElementTree as ET

from . import manutencao as m

# Abas visíveis que o app ignora por decisão do setor (comparadas sem acento/caixa/espaços).
ABAS_EXCLUIDAS = ("controle mangote",)
# Colunas removidas por pedido explícito (a coluna "Ipiranga" não tem regra de vencimento).
COLUNAS_EXCLUIDAS = ("ipiranga",)

# Colunas que APARECEM em cada aba (escolha do setor, 11/12/2026, aba por aba). Só estas ficam na
# tela; as demais continuam existindo no dado (`valores` da linha) mas não são mostradas nem buscadas.
# Aba que não está aqui (as abas desconhecidas) mostra todas as colunas.
COLUNAS_VISIVEIS = {
    "quinta-roda": ("placa", "proxima", "status"),
    "integridade": ("placa", "proxima", "status"),
    "preventiva-carretas": ("placa", "proxima", "status"),
    "sr-tanques": ("placa", "proxima", "status"),
    "alinhamento": ("placa", "proxima", "status"),
    "ultimo-km": ("placa", "km_final"),
    "revisoes": ("placa", "revisao_ultima_km", "status", "oleo_motor", "aditivo", "oleo_cambio", "oleo_diferencial"),
    "resumo-analitico": ("placa", "revisao", "quinta_roda", "integridade", "sr_tanques"),
}

LINHAS_MAXIMAS_GENERICO = 2000
COLUNAS_MAXIMAS_GENERICO = 30


def _chave_texto(texto):
    texto = unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", texto).strip()


def _slug(texto):
    return _chave_texto(texto).replace(" ", "-") or "aba"


# ==============================================================
# Colunas: (chave, rotulo, tipo, fonte)
#   tipo  -> como o frontend formata: texto, numero, ano, km, data, dias (situação), periodo_dias,
#            status, bool, placa, tipo_veiculo
#   fonte -> tupla de nomes de cabeçalho alternativos (cru da planilha), ou "app:<campo>" para um
#            valor calculado pelo app a partir do Prontuário (status, proxima, falta, periodicidade)
# ==============================================================
def _col(chave, rotulo, tipo, fonte):
    return {"chave": chave, "rotulo": rotulo, "tipo": tipo, "fonte": fonte}


def _colunas_tempo(*meio, rotulo_ultima, cab_ultima, rotulo_proxima, extras=(), periodicidade_app=False):
    """Colunas comuns às abas controladas por TEMPO (5ª roda, integridade, carretas, SR, alinhamento)."""
    colunas = [_col("placa", "Placa", "placa", ("PLACA",))]
    colunas += list(meio)
    colunas += [
        _col("ultima", rotulo_ultima, "data", cab_ultima),
        _col("estabelecimento", "Estabelecimento", "texto", ("Estabelecimento",)),
    ]
    if periodicidade_app:
        colunas.append(_col("periodicidade", "Periodicidade", "periodo_dias", "app:periodicidade"))
    colunas += [
        _col("proxima", rotulo_proxima, "data", "app:proxima"),
        _col("falta", "Situação", "dias", "app:falta"),
        _col("status", "Status", "status", "app:status"),
    ]
    colunas += list(extras)
    return colunas


_CHAMADO = _col("chamado", "Chamado TKL", "texto", ("Chamado TKL", "CHAMADO TKL", "CHAMADO"))
_OCOS = _col("oc_os", "OC/OS", "texto", ("OC/OS",))
_OBS = _col("observacoes", "Observações", "texto", ("Observações", "OBSERVAÇÕES"))
_OPERACAO = _col("operacao", "Operação", "texto", ("OPERAÇÃO", "OPERAÇÃO]", "OPERACAO"))
_MARCA = _col("marca", "Marca", "texto", ("MARCA",))
_MODELO = _col("modelo", "Modelo", "texto", ("MODELO",))
_EIXO = _col("eixo", "Eixos", "numero", ("EIXO",))
_UF = _col("uf", "UF", "texto", ("UF",))

ESPECS = (
    {
        "chave": "ultimo-km", "aba": m.ABA_ULTIMO_KM, "icone": "ph-gauge", "leitor": "ultimo_km",
        "descricao": "KM final de cada placa (é daqui que sai o KM atual dos cavalos).",
    },
    {
        "chave": "revisoes", "aba": None, "icone": "ph-engine", "leitor": "revisoes",
        "descricao": "Revisão geral e trocas de óleo dos cavalos, controladas por km.",
    },
    {
        "chave": "quinta-roda", "aba": m.ABA_QUINTA_RODA_CARRETA, "icone": "ph-steering-wheel", "leitor": "tempo",
        "categoria": "quinta_roda", "cabecalho": 0,
        "descricao": "Inspeção da 5ª roda e do pino-rei, por tempo.",
        "colunas": _colunas_tempo(
            _col("tipo", "Tipo", "tipo_veiculo", ("Tipo",)), _MARCA, _MODELO,
            _col("ano", "Ano fab.", "ano", ("ANO FAB", "ANO FAB.")),
            _col("implemento", "Implemento", "texto", ("TIPO (Implemento)",)),
            rotulo_ultima="Última inspeção", cab_ultima=("DATA ÚLTIMA INSPEÇÃO",),
            rotulo_proxima="Próxima inspeção", extras=(_CHAMADO, _OCOS, _OBS, _OPERACAO),
        ),
    },
    {
        "chave": "integridade", "aba": m.ABA_INTEGRIDADE_TEMPO, "icone": "ph-shield-check", "leitor": "tempo",
        "categoria": "integridade_chassi", "cabecalho": 0,
        "descricao": "Integridade do chassi das carretas, por tempo.",
        "colunas": _colunas_tempo(
            _UF, _MARCA, _MODELO, _col("ano", "Ano fab.", "ano", ("ANO FABRICAÇÃO", "ANO FAB")), _EIXO,
            _col("implemento", "Implemento", "texto", ("TIPO",)),
            rotulo_ultima="Data revisão", cab_ultima=("Data \nRevisão", "Data Revisão"),
            rotulo_proxima="Próxima revisão", extras=(_CHAMADO, _OCOS, _OBS, _OPERACAO),
        ),
    },
    {
        "chave": "preventiva-carretas", "aba": m.ABA_PREVENTIVA_CARRETAS_TEMPO, "icone": "ph-truck-trailer",
        "leitor": "tempo", "categoria": "preventiva_carretas", "cabecalho": 1,
        "descricao": "Revisão preventiva semestral das carretas.",
        "colunas": _colunas_tempo(
            _UF, _MARCA, _MODELO, _col("ano", "Ano fab.", "ano", ("ANO FABRICAÇÃO", "ANO FAB")), _EIXO,
            _col("implemento", "Implemento", "texto", ("TIPO",)),
            rotulo_ultima="Data revisão", cab_ultima=("Data \nRevisão", "Data Revisão"),
            rotulo_proxima="Próxima revisão", extras=(_CHAMADO, _OCOS, _OBS),
        ),
    },
    {
        "chave": "sr-tanques", "aba": m.ABA_SR_TANQUES_TEMPO, "icone": "ph-drop-half-bottom", "leitor": "tempo",
        "categoria": "sr_tanques", "cabecalho": 0, "periodicidade_fixa": m.SR_TANQUES_DIAS_VALIDADE,
        "descricao": "Inspeção dos tanques: próxima = última + 180 dias (calculado pelo app).",
        "colunas": _colunas_tempo(
            _MARCA, _MODELO, _col("ano", "Ano fab.", "ano", ("ANO FABRICAÇÃO", "ANO FAB")), _EIXO,
            _col("implemento", "Implemento", "texto", ("TIPO",)),
            rotulo_ultima="Data revisão", cab_ultima=("Data \nRevisão", "Data Revisão"),
            rotulo_proxima="Próxima revisão", periodicidade_app=True, extras=(_CHAMADO, _OCOS),
        ),
    },
    {
        "chave": "resumo-analitico", "aba": m.ABA_RESUMO_ANALITICO, "icone": "ph-squares-four", "leitor": "resumo",
        "descricao": "Situação de cada carreta em todas as frentes. Os status são os calculados pelo app.",
    },
    {
        "chave": "alinhamento", "aba": m.ABA_ALINHAMENTO, "icone": "ph-arrows-left-right", "leitor": "tempo",
        "categoria": "alinhamento", "cabecalho": 0, "periodicidade_fixa": m.ALINHAMENTO_DIAS_VALIDADE,
        "descricao": "Alinhamento semestral (180 dias) de cavalos e carretas, calculado pelo app.",
        "colunas": _colunas_tempo(
            _col("tipo", "Tipo", "tipo_veiculo", ("Tipo",)), _MARCA, _MODELO,
            _col("ano", "Ano fab.", "ano", ("ANO FAB.", "ANO FAB")),
            _col("implemento", "Implemento", "texto", ("TIPO (Implemento)",)),
            rotulo_ultima="Último alinhamento", cab_ultima=("DATA ÚLTIMO ALINHAMENTO",),
            rotulo_proxima="Próximo alinhamento", periodicidade_app=True, extras=(_CHAMADO, _OCOS, _OBS),
        ),
    },
    # Fora do app por decisão do setor (11/12/2026): continuam na planilha, mas não viram aba aqui.
    # Ficam listadas só para serem reconhecidas e não aparecerem como "aba desconhecida".
    {"chave": "info-carretas", "aba": m.ABA_CADASTRO_CARRETAS, "excluida": True},
    {"chave": "frota", "aba": m.ABA_FROTA, "excluida": True},
)


# ==============================================================
# Quais abas existem (e em que ordem), direto do workbook.xml
# ==============================================================
def _abas_do_arquivo(conteudo):
    """[(nome, visivel)] na ordem em que aparecem na planilha."""
    with zipfile.ZipFile(io.BytesIO(conteudo)) as arquivo:
        raiz = ET.fromstring(arquivo.read("xl/workbook.xml"))
    folhas = raiz.findall(f"{{{m._NS_MAIN}}}sheets/{{{m._NS_MAIN}}}sheet")
    return [(f.get("name"), (f.get("state") or "visible") == "visible") for f in folhas]


class _Nomes:
    """Adaptador mínimo para `manutencao._nome_aba`, que espera algo com `.sheet_names`."""

    def __init__(self, nomes):
        self.sheet_names = list(nomes)


def _mapear_abas(conteudo, aba_oleo):
    """Lista as abas visíveis (fora as excluídas) na ordem da planilha, cada uma com sua spec.

    Devolve [{chave, titulo, icone, descricao, spec, conhecida}]."""
    abas = _abas_do_arquivo(conteudo)
    nomes = _Nomes(n for n, _ in abas)
    spec_por_nome = {}
    for spec in ESPECS:
        esperado = spec["aba"] or aba_oleo
        real = m._nome_aba(nomes, esperado)
        if real in nomes.sheet_names and real not in spec_por_nome:
            spec_por_nome[real] = spec

    resultado, usadas = [], set()
    for nome, visivel in abas:
        if not visivel or _chave_texto(nome) in ABAS_EXCLUIDAS:
            continue
        spec = spec_por_nome.get(nome)
        if spec and spec.get("excluida"):
            continue
        chave = spec["chave"] if spec else f"planilha-{_slug(nome)}"
        if chave in usadas:
            continue
        usadas.add(chave)
        resultado.append({
            "chave": chave,
            "titulo": nome,
            "icone": spec["icone"] if spec else "ph-table",
            "descricao": spec["descricao"] if spec else "Aba da planilha mostrada como está (o app ainda não tem regra própria para ela).",
            "conhecida": bool(spec),
            "spec": spec,
        })
    return resultado


# ==============================================================
# Conversão de valores crus
# ==============================================================
def _converter(valor, tipo):
    if tipo in ("data",):
        return m._data_valida(m._data(valor))
    if tipo in ("numero", "km", "ano"):
        numero = m._numero(valor)
        if isinstance(numero, float) and numero.is_integer():
            numero = int(numero)
        return numero
    if tipo == "bool":
        return m._marcado(None if m._vazio(valor) else valor)
    return m._texto(valor)


def _valor_app(campo, item, spec):
    """Valor calculado pelo app para uma linha (vem do item da categoria no Prontuário)."""
    if campo == "periodicidade":
        return spec.get("periodicidade_fixa")
    if not item:
        return None
    if campo == "status":
        return item.get("status") if item.get("status") in m.ORDEM_STATUS else None
    if campo == "proxima":
        return m._data_valida(item.get("proxima")) if item.get("unidade", "dias") == "dias" else None
    if campo == "falta":
        falta = item.get("falta")
        if falta is None or abs(falta) > m.LIMITE_FALTA_DIAS:
            return None
        return int(falta)
    return None


def _coluna_placa(df):
    """A coluna "PLACA"; sem ela (a aba de 5ª roda está com o A1 em branco), a primeira coluna."""
    return m._serie(df, "PLACA") if m._coluna_da_placa(df) == "PLACA" else df.iloc[:, 0]


def _publicas(colunas):
    return [{"chave": c["chave"], "rotulo": c["rotulo"], "tipo": c["tipo"]} for c in colunas]


# ==============================================================
# Leitores por tipo de aba
# ==============================================================
def _ler_tempo(xls, nome_real, spec, prontuario, ocultos):
    import pandas as pd

    df = pd.read_excel(xls, sheet_name=nome_real, header=spec.get("cabecalho", 0))
    colunas = [c for c in spec["colunas"]]
    series = {c["chave"]: m._serie(df, *c["fonte"]) for c in colunas if isinstance(c["fonte"], tuple) and c["chave"] != "placa"}
    placas = _coluna_placa(df)
    categoria = spec["categoria"]

    linhas = []
    for pos in range(len(df)):
        placa = m._placa_normalizada(m._valor_celula_pandas(placas.iloc[pos]))
        if not placa or not m._placa_valida(placa) or placa in ocultos:
            continue
        registro = prontuario.get(placa) or {}
        item = (registro.get("categorias") or {}).get(categoria)
        cadastro = registro.get("cadastro") or {}
        valores = {"placa": placa}
        for c in colunas:
            if c["chave"] == "placa":
                continue
            if isinstance(c["fonte"], str):
                valores[c["chave"]] = _valor_app(c["fonte"].split(":", 1)[1], item, spec)
            else:
                valores[c["chave"]] = _converter(m._valor_celula_pandas(series[c["chave"]].iloc[pos]), c["tipo"])
        linhas.append({
            "placa": placa,
            "tipo": valores.get("tipo") or cadastro.get("tipo"),
            "status": valores.get("status"),
            # Placa que não está em Frota nem em info-carretas: o Dashboard não conta, então aqui
            # ela aparece marcada e fica fora dos contadores e dos filtros de status.
            "fora_cadastro": not cadastro.get("tipo"),
            "valores": valores,
        })
    return {"colunas": _publicas(colunas), "linhas": linhas, "com_status": True}


_COLUNAS_REVISOES = [
    _col("cod", "COD", "texto", None),
    _col("placa", "Placa", "placa", None),
    _col("marca", "Marca", "texto", None),
    _col("modelo", "Modelo", "texto", None),
    _col("ano", "Ano fab.", "ano", None),
    _col("km_atual", "KM atual", "km", None),
    _col("revisao_ultima_data", "Última revisão", "data", None),
    _col("revisao_ultima_km", "KM da última revisão", "km", None),
    _col("revisao_proxima_km", "Próxima revisão (km)", "km", None),
    _col("revisao_km_falta", "Situação", "km_falta", None),
    _col("status", "Status geral", "status", None),
    _col("oleo_motor", "Óleo do motor", "status", None),
    _col("aditivo", "Aditivo", "status", None),
    _col("oleo_cambio", "Óleo do câmbio", "status", None),
    _col("oleo_diferencial", "Óleo do diferencial", "status", None),
    _col("media_km_mes", "Média km/mês", "km", None),
    _col("centro_custo", "Centro de custo", "texto", None),
    _col("observacoes", "Observações", "texto", None),
]


def linha_revisao(v):
    """Uma linha da aba "Revisões e óleo" a partir do veículo já interpretado por `_parse_linha_veiculo`.

    O status da linha é o PIOR entre revisão, aditivo e óleos (pedido de 22/12/2026); cada um
    também aparece na própria coluna. O frontend tem o espelho desta função
    (`linhaRevisaoLocal` em manutencao_abas.js) para refletir na hora uma edição feita no app."""
    revisao = v.get("revisao") or {}
    valores = {
        "cod": v.get("cod"),
        "placa": (v.get("placa") or "").strip().upper(),
        "marca": v.get("marca"),
        "modelo": v.get("modelo"),
        "ano": _converter(v.get("ano_fab"), "ano"),
        "km_atual": v.get("km_atual"),
        "revisao_ultima_data": revisao.get("ultima_data"),
        "revisao_ultima_km": revisao.get("ultima_km"),
        "revisao_proxima_km": revisao.get("proxima_km"),
        "revisao_km_falta": revisao.get("km_falta"),
        "status": v.get("status_geral"),
        "oleo_motor": (v.get("oleo_motor") or {}).get("status"),
        "aditivo": (v.get("aditivo") or {}).get("status"),
        "oleo_cambio": (v.get("oleo_cambio") or {}).get("status"),
        "oleo_diferencial": (v.get("oleo_diferencial") or {}).get("status"),
        "media_km_mes": v.get("media_km_mes"),
        "centro_custo": v.get("centro_custo"),
        "observacoes": v.get("observacoes"),
    }
    return {"placa": valores["placa"], "cod": v.get("cod"), "tipo": "Cavalo", "status": valores["status"], "valores": valores}


def _ler_revisoes(conteudo, arquivo_id, modificado_em, aba_oleo, ocultos):
    veiculos = m._veiculos_memoizados(conteudo, arquivo_id, modificado_em, aba_oleo)
    linhas = [linha_revisao(v) for v in veiculos if (v.get("placa") or "").strip().upper() not in ocultos]
    return {"colunas": _publicas(_COLUNAS_REVISOES), "linhas": linhas, "com_status": True}


def _ler_resumo(xls, nome_real, prontuario, ocultos):
    """RESUMO ANALITICO: as placas e as colunas manuais (Liberado, Data de liberação) vêm da aba;
    os status de cada frente vêm do app (a aba original só faz VLOOKUP nessas mesmas abas).
    Não existe status geral da linha: a planilha não tem essa coluna."""
    import pandas as pd

    df = pd.read_excel(xls, sheet_name=nome_real, header=0)
    placas = m._serie(df, "PLACA")
    liberado = m._serie(df, "LIBERADO", "NO PATIO")
    data_lib = m._serie(df, "DATA DE LIBERAÇAO", "DATA DE LIBERAÇÃO")
    colunas = [
        _col("placa", "Placa", "placa", None),
        _col("tipo", "Tipo", "tipo_veiculo", None),
        _col("revisao", "Revisão (preventiva)", "status", None),
        _col("quinta_roda", "5ª roda", "status", None),
        _col("integridade", "Integridade", "status", None),
        _col("sr_tanques", "SR - Tanques", "status", None),
        _col("liberado", "Liberado", "bool", None),
        _col("data_liberacao", "Data de liberação", "data", None),
    ]
    linhas, vistas = [], set()
    for pos in range(len(df)):
        placa = m._placa_normalizada(m._valor_celula_pandas(placas.iloc[pos]))
        if not placa or not m._placa_valida(placa) or placa in ocultos or placa in vistas:
            continue
        vistas.add(placa)
        registro = prontuario.get(placa) or {}
        cats = registro.get("categorias") or {}
        status = {
            "revisao": (cats.get("preventiva_carretas") or {}).get("status"),
            "quinta_roda": (cats.get("quinta_roda") or {}).get("status"),
            "integridade": (cats.get("integridade_chassi") or {}).get("status"),
            "sr_tanques": (cats.get("sr_tanques") or {}).get("status"),
        }
        status = {k: (s if s in m.ORDEM_STATUS else None) for k, s in status.items()}
        valores = {
            "placa": placa,
            "tipo": (registro.get("cadastro") or {}).get("tipo"),
            **status,
            "liberado": _converter(m._valor_celula_pandas(liberado.iloc[pos]), "bool"),
            "data_liberacao": _converter(m._valor_celula_pandas(data_lib.iloc[pos]), "data"),
        }
        linhas.append({
            # Sem status geral da linha: a aba da planilha não tem essa coluna, e "o pior dos quatro"
            # deixava a linha toda vermelha por um item só (muito mais urgente do que em dia).
            "placa": placa, "tipo": valores["tipo"], "status": None,
            "fora_cadastro": not valores["tipo"], "valores": valores,
        })
    return {"colunas": _publicas(colunas), "linhas": linhas, "com_status": False}


def _ler_ultimo_km(xls, nome_real, prontuario, ocultos):
    """Último km: dois blocos lado a lado na aba (A:B e D:F, este com a região).
    Vira uma tabela só, com o tipo do veículo vindo do cadastro."""
    import pandas as pd

    df = pd.read_excel(xls, sheet_name=nome_real, header=None)
    colunas = [
        _col("placa", "Placa", "placa", None), _col("tipo", "Tipo", "tipo_veiculo", None),
        _col("km_final", "KM final", "km", None), _col("regiao", "Região", "texto", None),
    ]
    linhas, vistas = [], set()
    for bloco_placa, bloco_km, bloco_regiao in ((0, 1, None), (3, 4, 5)):
        for pos in range(len(df)):
            bruto = [m._valor_celula_pandas(v) for v in df.iloc[pos].tolist()]
            if bloco_placa >= len(bruto):
                continue
            placa = m._placa_normalizada(bruto[bloco_placa])
            if not placa or not m._placa_valida(placa) or (placa, bloco_placa) in vistas:
                continue
            vistas.add((placa, bloco_placa))
            tipo = ((prontuario.get(placa) or {}).get("cadastro") or {}).get("tipo")
            valores = {
                "placa": placa,
                "tipo": tipo,
                "km_final": _converter(bruto[bloco_km] if bloco_km < len(bruto) else None, "km"),
                "regiao": _converter(bruto[bloco_regiao], "texto") if bloco_regiao is not None and bloco_regiao < len(bruto) else None,
            }
            linhas.append({"placa": placa, "tipo": tipo, "status": None, "oculto": placa in ocultos, "valores": valores})
    return {"colunas": _publicas(colunas), "linhas": linhas, "com_status": False}


def _ler_generico(xls, nome_real, ocultos):
    """Aba visível que o app não conhece: acha o cabeçalho (1ª linha com 3+ textos) e mostra as colunas."""
    import pandas as pd

    df = pd.read_excel(xls, sheet_name=nome_real, header=None)
    linha_cab = None
    for pos in range(min(len(df), 15)):
        textos = [v for v in df.iloc[pos].tolist() if isinstance(v, str) and v.strip()]
        if len(textos) >= 3:
            linha_cab = pos
            break
    if linha_cab is None:
        return {"colunas": [], "linhas": [], "com_status": False}

    cabecalho = df.iloc[linha_cab].tolist()
    indices, colunas, usadas = [], [], set()
    for indice, nome in enumerate(cabecalho):
        if not isinstance(nome, str) or not nome.strip() or _chave_texto(nome) in COLUNAS_EXCLUIDAS:
            continue
        chave = _slug(nome).replace("-", "_")
        while chave in usadas:
            chave += "_"
        usadas.add(chave)
        indices.append(indice)
        tipo = "status" if _chave_texto(nome) == "status" else "texto"
        colunas.append(_col(chave, " ".join(nome.split()), tipo, indice))
        if len(colunas) >= COLUNAS_MAXIMAS_GENERICO:
            break

    chave_status = next((c["chave"] for c in colunas if c["tipo"] == "status"), None)
    linhas = []
    for pos in range(linha_cab + 1, min(len(df), linha_cab + 1 + LINHAS_MAXIMAS_GENERICO)):
        bruto = [m._valor_celula_pandas(v) for v in df.iloc[pos].tolist()]
        valores = {}
        for c in colunas:
            v = bruto[c["fonte"]] if c["fonte"] < len(bruto) else None
            valores[c["chave"]] = m._data(v) if hasattr(v, "strftime") else m._texto(v)
        if sum(1 for v in valores.values() if v not in (None, "")) < 2:
            continue
        placa = next((m._placa_normalizada(v) for v in valores.values() if isinstance(v, str) and m._placa_valida(v.strip().upper())), None)
        if placa and placa in ocultos:
            continue
        status = valores.get(chave_status) if chave_status else None
        linhas.append({"placa": placa, "tipo": None, "status": status if status in m.ORDEM_STATUS else None, "valores": valores})
    return {"colunas": _publicas(colunas), "linhas": linhas, "com_status": bool(chave_status)}


# ==============================================================
# API pública
# ==============================================================
def _bytes_e_config():
    arquivo_id, aba_oleo = m._config_sheets()
    if not arquivo_id:
        raise m.PlanilhaNaoConfigurada(
            "ID do arquivo no Google Drive não configurado (config.json → "
            "google_sheets.planilha_id, ou variável de ambiente HGHUB_SHEETS_ID)."
        )
    servico = m._obter_servico_drive()
    try:
        conteudo, modificado_em = m._obter_bytes_planilha(servico, arquivo_id)
    except m.PlanilhaNaoConfigurada:
        raise
    except Exception as falha:
        raise m.PlanilhaNaoConfigurada(f"Não foi possível baixar o arquivo do Drive: {falha}") from falha
    return conteudo, modificado_em, arquivo_id, aba_oleo


def _abas_memoizadas(conteudo, arquivo_id, modificado_em, aba_oleo):
    return m._memoizado(("abas-planilha", arquivo_id, aba_oleo), modificado_em,
                        lambda: _mapear_abas(conteudo, aba_oleo))


def listar_abas():
    """Abas visíveis da planilha, na ordem dela: [{chave, titulo, icone, descricao, conhecida}]."""
    conteudo, modificado_em, arquivo_id, aba_oleo = _bytes_e_config()
    try:
        abas = _abas_memoizadas(conteudo, arquivo_id, modificado_em, aba_oleo)
    except Exception as falha:
        raise m.PlanilhaNaoConfigurada(f"Não foi possível ler a lista de abas da planilha: {falha}") from falha
    return [{k: v for k, v in aba.items() if k != "spec"} for aba in abas], modificado_em


def dados_aba(chave):
    """Colunas e linhas de UMA aba da planilha. Levanta ValueError para uma chave desconhecida."""
    conteudo, modificado_em, arquivo_id, aba_oleo = _bytes_e_config()
    abas = _abas_memoizadas(conteudo, arquivo_id, modificado_em, aba_oleo)
    aba = next((a for a in abas if a["chave"] == chave), None)
    if not aba:
        raise ValueError(f"Aba desconhecida: {chave}.")

    def construir():
        import pandas as pd

        spec = aba["spec"] or {}
        leitor = spec.get("leitor")
        try:
            if leitor == "revisoes":
                # As linhas de "Revisões e óleo" dependem dos ocultos: montadas fora do memo (barato).
                return None
            xls = pd.ExcelFile(io.BytesIO(conteudo), engine="openpyxl")
            prontuario = m.montar_prontuario_frota() if leitor in ("tempo", "resumo", "ultimo_km") else {}
            if leitor == "tempo":
                return _ler_tempo(xls, aba["titulo"], spec, prontuario, frozenset())
            if leitor == "resumo":
                return _ler_resumo(xls, aba["titulo"], prontuario, frozenset())
            if leitor == "ultimo_km":
                return _ler_ultimo_km(xls, aba["titulo"], prontuario, frozenset())
            return _ler_generico(xls, aba["titulo"], frozenset())
        except m.PlanilhaNaoConfigurada:
            raise
        except Exception as falha:
            raise m.PlanilhaNaoConfigurada(f"Não foi possível ler a aba '{aba['titulo']}': {falha}") from falha

    ocultos = m.carregar_ocultos()
    if (aba["spec"] or {}).get("leitor") == "revisoes":
        tabela = _ler_revisoes(conteudo, arquivo_id, modificado_em, aba_oleo, ocultos)
    else:
        base = m._memoizado(("aba-planilha", arquivo_id, chave), modificado_em, construir)
        tabela = _aplicar_ocultos(base, aba, ocultos)

    tabela = _aplicar_colunas(tabela, chave)

    return {
        "chave": aba["chave"],
        "titulo": aba["titulo"],
        "icone": aba["icone"],
        "descricao": aba["descricao"],
        "conhecida": aba["conhecida"],
        "modificado_em": modificado_em,
        **tabela,
    }


# A aba de cadastro (Último km) mostra os veículos ocultos (marcados), para a lista bater com a planilha;
# as abas de status escondem, igual ao Dashboard e ao Prontuário.
_ABAS_QUE_MOSTRAM_OCULTOS = ("ultimo_km",)


def _aplicar_ocultos(base, aba, ocultos):
    leitor = (aba["spec"] or {}).get("leitor")
    if leitor in _ABAS_QUE_MOSTRAM_OCULTOS:
        linhas = [{**linha, "oculto": linha.get("placa") in ocultos} for linha in base["linhas"]]
    else:
        linhas = [linha for linha in base["linhas"] if not linha.get("placa") or linha["placa"] not in ocultos]
    return {**base, "linhas": linhas}


def _aplicar_colunas(tabela, chave):
    """Deixa só as colunas escolhidas para a aba (`COLUNAS_VISIVEIS`), na ordem original."""
    escolhidas = COLUNAS_VISIVEIS.get(chave)
    if not escolhidas:
        return tabela
    return {**tabela, "colunas": [c for c in tabela["colunas"] if c["chave"] in escolhidas]}
