# -*- coding: utf-8 -*-
"""Rework das abas da Manutencao: uma aba no app para cada aba VISIVEL da planilha.
Planilha sintetica em memoria (nunca o Drive, nunca Z:/Y:)."""

import importlib
import io
import sys
from datetime import date, timedelta

import pytest

openpyxl = pytest.importorskip("openpyxl")


def _modulos():
    for nome in [m for m in sys.modules if m == "backend" or m.startswith("backend.")]:
        del sys.modules[nome]
    return importlib.import_module("backend.manutencao"), importlib.import_module("backend.manutencao_abas")


def _planilha():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Frota"
    ws.append(["COD", "PLACA", "MARCA", "MODELO", "ANO FAB", "ANO MOD", "Centro Custo", None, None, "PLACA", "MEDIA KM"])
    ws.append(["10", "ABC1D23", "Volvo", "FH", 2020, 2021, "TRANSP", None, None, "ABC1D23", 5000])
    ws.append(["11", "XYZ9K87", "Scania", "R450", 2019, 2019, "TRANSP"])

    oculta = wb.create_sheet("Cópia de Frota")
    oculta.sheet_state = "hidden"
    oculta.append(["PLACA"])

    wb.create_sheet("Controle mangote").append(["PLACA", "MANGOTE", "DATA"])

    nova = wb.create_sheet("Aba nova da equipe")
    nova.append(["Placa", "Serviço", "Status"])
    nova.append(["ABC1D23", "Lavagem", "EM DIA"])

    sr = wb.create_sheet("Preventiva SR - TANQUES")
    sr.append(["PLACA", "MARCA", "Data Revisão", "Estabelecimento", "Chamado TKL"])
    sr.append(["QWE2R34", "RANDON", date.today() - timedelta(days=10), "RETAN", "123"])

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


@pytest.fixture()
def abas(tmp_path, monkeypatch):
    monkeypatch.setenv("HGHUB_ARQUIVO_DADOS", str(tmp_path / "dados" / "dados_sistema_hg.json"))
    monkeypatch.setenv("APPDATA", str(tmp_path / "ap"))
    m, ab = _modulos()
    conteudo = _planilha()
    monkeypatch.setattr(m, "_config_sheets", lambda: ("TESTE", m.ABA_PADRAO))
    monkeypatch.setattr(m, "_obter_servico_drive", lambda: None)
    monkeypatch.setattr(m, "_obter_bytes_planilha", lambda servico, arquivo_id, fresco=False: (conteudo, "2026-01-01T00:00:00Z"))
    monkeypatch.setattr(m, "carregar_ocultos", lambda: {"XYZ9K87": True})
    monkeypatch.setattr(m, "montar_prontuario_frota", lambda: {
        "QWE2R34": {"cadastro": {"tipo": "Carreta"}, "categorias": {"sr_tanques": {
            "status": "EM DIA", "proxima": (date.today() + timedelta(days=170)).isoformat(), "falta": 170, "unidade": "dias"}}},
    })
    return m, ab


def test_so_abas_visiveis_na_ordem_e_sem_o_mangote(abas):
    _, ab = abas
    lista, _ = ab.listar_abas()
    assert [a["titulo"] for a in lista] == ["Aba nova da equipe", "Preventiva SR - TANQUES"]   # sem Frota, mangote e ocultas
    assert [a["chave"] for a in lista] == ["planilha-aba-nova-da-equipe", "sr-tanques"]
    assert lista[0]["conhecida"] is False


def test_aba_por_tempo_usa_o_status_do_app(abas):
    _, ab = abas
    d = ab.dados_aba("sr-tanques")
    linha = d["linhas"][0]
    assert linha["status"] == "EM DIA" and linha["valores"]["falta"] == 170
    assert linha["valores"]["periodicidade"] == 180
    assert linha["valores"]["chamado"] == "123"


def test_aba_desconhecida_vira_tabela_generica(abas):
    _, ab = abas
    d = ab.dados_aba("planilha-aba-nova-da-equipe")
    assert [c["rotulo"] for c in d["colunas"]] == ["Placa", "Serviço", "Status"]
    assert d["linhas"][0]["status"] == "EM DIA"
    with pytest.raises(ValueError):
        ab.dados_aba("controle-mangote")


def test_resumo_le_liberado_e_data_de_liberacao(tmp_path, monkeypatch):
    """A coluna manual "NO PATIO" virou "LIBERADO" + "DATA DE LIBERAÇAO" (dez/2026);
    antes o Prontuario lia "NO PATIO" e devolvia sempre falso, em silencio."""
    import pandas as pd

    monkeypatch.setenv("HGHUB_ARQUIVO_DADOS", str(tmp_path / "dados" / "dados_sistema_hg.json"))
    m, _ = _modulos()
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "RESUMO ANALITICO"
    ws.append(["PLACA", "REVISAO", "LIBERADO", "DATA DE LIBERAÇAO"])
    ws.append(["ABC1D23", "EM DIA", True, date(2026, 12, 5)])
    ws.append(["XYZ9K87", "EM DIA", False, None])
    buffer = io.BytesIO()
    wb.save(buffer)
    mapa = m._ler_logistica_resumo(pd.ExcelFile(io.BytesIO(buffer.getvalue()), engine="openpyxl"))
    assert mapa["ABC1D23"] == {"liberado": True, "data_liberacao": "2026-12-05"}
    assert mapa["XYZ9K87"] == {"liberado": False, "data_liberacao": None}


def test_aba_mostra_so_as_colunas_escolhidas(abas):
    _, ab = abas
    d = ab.dados_aba("sr-tanques")
    assert [c["chave"] for c in d["colunas"]] == ["placa", "proxima", "status"]
    assert d["linhas"][0]["valores"]["chamado"] == "123"        # o dado continua na linha, só não é mostrado
    with pytest.raises(ValueError):
        ab.dados_aba("frota")                                   # Frota e info-carretas não viram aba


def test_placa_fora_do_cadastro_e_cadastrada_sozinha_na_memoria(abas):
    m, _ = abas
    fonte_5r = {"tipo": "Cavalo", "marca": "SCANIA", "modelo": "R 440", "ano_fab": 2013.0, "eixos": 3.0, "implemento": None}
    auto = m._cadastro_automatico("OUK1548", fontes=[fonte_5r], so_carreta=False, e_cavalo=False)
    assert auto["tipo"] == "Cavalo" and auto["marca"] == "SCANIA" and auto["ano_fab"] == 2013 and auto["automatico"] is True
    # sem coluna Tipo: só aparece em aba de carreta -> Carreta; ano absurdo (0,11) é ignorado
    carreta = m._cadastro_automatico("TZW5J83", fontes=[{"uf": "MG", "ano_fab": 0.1111}], so_carreta=True, e_cavalo=False)
    assert carreta["tipo"] == "Carreta" and carreta["uf"] == "MG" and carreta["ano_fab"] is None
    # sem nenhuma pista do tipo: não inventa
    assert m._cadastro_automatico("AAA0A00", fontes=[{"marca": "X"}], so_carreta=False, e_cavalo=False) is None


def test_aquecer_planilha_baixa_fresco_e_processa_o_prontuario(abas, monkeypatch):
    m, _ = abas
    chamadas = []
    monkeypatch.setattr(m, "_obter_bytes_planilha", lambda servico, arquivo_id, fresco=False: chamadas.append(fresco) or (b"", "v"))
    monkeypatch.setattr(m, "montar_prontuario_frota", lambda: chamadas.append("prontuario") or {})
    assert m.aquecer_planilha() is True
    assert chamadas == [True, "prontuario"]                      # fresco=True: ignora o cache de 5 minutos
    monkeypatch.setattr(m, "_config_sheets", lambda: ("", m.ABA_PADRAO))
    assert m.aquecer_planilha() is False                         # sem integração configurada: não faz nada
