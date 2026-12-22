import io
from datetime import date, timedelta

import pandas as pd

from backend import manutencao as m


def test_alinhamento_respeita_a_data_da_planilha():
    """Próximo digitado vale mesmo sem o último (ou antecipado); sem ele, último + 180 dias."""
    hoje = date.today()
    buffer = io.BytesIO()
    pd.DataFrame({
        "PLACA": ["AAA-1A11", "BBB-2B22", "CCC-3C33"],
        "DATA ÚLTIMO ALINHAMENTO": [None, hoje - timedelta(days=60), hoje],
        "PRÓXIMO ALINHAMENTO": [hoje - timedelta(days=3), hoje - timedelta(days=1), None],
    }).to_excel(buffer, sheet_name=m.ABA_ALINHAMENTO, index=False)
    mapa = m._ler_alinhamento(pd.ExcelFile(buffer, engine="openpyxl"))
    status = {placa: item["status"] for placa, item in mapa.items()}
    assert sorted(status.values()) == ["EM DIA", "PARAR URGENTE", "PARAR URGENTE"]
