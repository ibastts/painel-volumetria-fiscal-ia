from __future__ import annotations

import io
import os
import re
import socket
import sys
import threading
import time
import unicodedata
import warnings
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from typing import Any

import pandas as pd
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from agente_sql import ask_sql_agent, check_ollama_status, get_ai_status, run_sql_direct

MEU_NOME_EASTER_EGG = "Autor"

if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    BASE_DIR = Path(sys._MEIPASS)
    ENV_DIR = Path(sys.executable).resolve().parent
else:
    BASE_DIR = Path(__file__).resolve().parent
    ENV_DIR = BASE_DIR
FRONTEND_DIR = BASE_DIR / "frontend"


def _load_dotenv_file() -> None:
    env_file = ENV_DIR / ".env"
    if not env_file.exists():
        return
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v
    except OSError:
        pass


_load_dotenv_file()

app = FastAPI(title="Volumetria Fiscal | Empresa Demo")


@app.middleware("http")
async def no_cache_frontend(request: Request, call_next):
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith(("/css/", "/js/")):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response

# Estado em memória da sessão do servidor
SERVER_STATE: dict[str, Any] = {
    "documentos": [],
    "documentos_registrados": [],
    "documentos_divergentes": [],
    "cambio": [],
    "dce": [],
    "apuracoes": [],
    "portas_entrada": {},
    "timestamps": {
        "docs": None,
        "cambio": None,
        "dce": None,
        "apuracao": None,
        "portas_entrada": None,
    },
}
STATE_LOCK = threading.Lock()

# Cache em memória indexado por assinatura de arquivo (mtime_ns, size) para evitar releitura no auto-refresh
_FILE_CACHE: dict[tuple[str, ...], tuple[Any, Any]] = {}
_FILE_CACHE_LOCK = threading.Lock()
_MAX_FILE_CACHE = 64

_RUN_ALL_LOCK = threading.Lock()
_RUN_ALL_LAST: dict[str, Any] = {"key": None, "ts": 0.0}


def _file_sig(path: Path) -> tuple[int, int] | None:
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _cache_get(key: tuple[str, ...], sig: Any) -> Any:
    if sig is None:
        return None
    with _FILE_CACHE_LOCK:
        entry = _FILE_CACHE.get(key)
        if entry is not None and entry[0] == sig:
            return entry[1]
    return None


def _cache_set(key: tuple[str, ...], sig: Any, value: Any) -> None:
    if sig is None:
        return
    with _FILE_CACHE_LOCK:
        if len(_FILE_CACHE) >= _MAX_FILE_CACHE:
            _FILE_CACHE.pop(next(iter(_FILE_CACHE)), None)
        _FILE_CACHE[key] = (sig, value)


def _walk_scandir(root_dir: Path):
    """Percorre diretórios usando os.scandir para reaproveitar metadados sem stat extra por arquivo."""
    stack = [str(root_dir)]
    while stack:
        current = stack.pop()
        dirs: list[str] = []
        files: list[os.DirEntry[str]] = []
        try:
            with os.scandir(current) as it:
                for entry in it:
                    if entry.is_dir(follow_symlinks=False):
                        dirs.append(entry.path)
                    elif entry.is_file(follow_symlinks=False):
                        files.append(entry)
        except (PermissionError, OSError):
            continue
        yield current, files
        if dirs:
            stack.extend(reversed(dirs))


# ───────────────────────── CAMINHOS & COMPETÊNCIAS ─────────────────────────
def caminho_documentos_padrao() -> Path:
    try:
        usuario = os.getlogin()
    except OSError:
        usuario = os.environ.get("USERNAME") or os.environ.get("USER", "")

    caminhos_especificos = {
        "mamatos": Path(r"C:\Users\mamatos\Desktop\Empresa Demo\NF-e Departamento Fiscal - Fiscal\Documentos"),
        "usuario": Path(r".\data_fiscal\Documentos"),
        "jhpereira": Path(r"C:\Users\jhpereira\Empresa Demo\NF-e Departamento Fiscal - Fiscal\Documentos"),
    }
    if usuario in caminhos_especificos:
        return caminhos_especificos[usuario]

    candidatos = [
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Documentos",
        Path.home() / "Desktop" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Documentos",
        Path.home() / "OneDrive - Empresa Demo" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Documentos",
        Path.home() / "Empresa Demo Brasil" / "NF-e Departamento Fiscal - Fiscal" / "Documentos",
    ]
    return next((p for p in candidatos if p.exists()), Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Documentos")


def caminho_cambio_padrao() -> Path:
    try:
        usuario = os.getlogin()
    except OSError:
        usuario = os.environ.get("USERNAME") or os.environ.get("USER", "")

    caminhos_especificos = {
        "mamatos": Path(r"C:\Users\mamatos\Empresa Demo\NF-e Departamento Fiscal - Fiscal\Câmbio e Serviços Importados"),
        "usuario": Path(r".\data_fiscal\Câmbio e Serviços Importados"),
    }
    if usuario in caminhos_especificos:
        return caminhos_especificos[usuario]

    candidatos = [
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Câmbio e Serviços Importados",
        Path.home() / "Desktop" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Câmbio e Serviços Importados",
        Path.home() / "OneDrive - Empresa Demo" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Câmbio e Serviços Importados",
    ]
    return next((p for p in candidatos if p.exists()), Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Câmbio e Serviços Importados")


def caminho_dce_padrao() -> Path:
    try:
        usuario = os.getlogin()
    except OSError:
        usuario = os.environ.get("USERNAME") or os.environ.get("USER", "")

    caminhos_especificos = {
        "mamatos": Path(r"C:\Users\mamatos\Empresa Demo\NF-e Departamento Fiscal - Fiscal\DC-e"),
        "usuario": Path(r".\data_fiscal\DC-e"),
    }
    if usuario in caminhos_especificos:
        return caminhos_especificos[usuario]

    candidatos = [
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "DC-e",
        Path.home() / "Desktop" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "DC-e",
        Path.home() / "OneDrive - Empresa Demo" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "DC-e",
    ]
    return next((p for p in candidatos if p.exists()), Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "DC-e")


def caminho_apuracoes_padrao() -> Path:
    return Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Apurações Fiscais"


def caminho_extratos_importacao_padrao() -> Path:
    candidatos = [
        BASE_DIR.parent / "Import_automat" / "Controle_Documentação-Importação_TRATADA.xlsx",
        Path.home() / "OneDrive - Empresa Demo" / "Documentos" / "Trabalhos_Fiscal" / "Import_automat" / "Controle_Documentação-Importação_TRATADA.xlsx",
    ]
    return next((p for p in candidatos if p.exists()), candidatos[0])


def caminho_correcoes_padrao() -> Path:
    clone_padrao = BASE_DIR / "dados" / "GBs_Registros_Fiscais_para_correcao_clone.xlsx"
    kpi_diarios = Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "KPI´s operacionais fiscais" / "KPI´s diários"
    pastas_explorer = [
        kpi_diarios / "CORREÇÃO",
        kpi_diarios / "CORRECAO",
        kpi_diarios,
        BASE_DIR / "dados",
        BASE_DIR.parent / "CC-e",
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Procedimentos Internos" / "AUTOMAÇÃO" / "CC-e",
        Path.home() / "OneDrive - Empresa Demo" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "Procedimentos Internos" / "AUTOMAÇÃO" / "CC-e",
        Path.home() / "OneDrive - Empresa Demo" / "Arquivos de Microsoft Copilot Chat",
        Path.home() / "Downloads",
    ]
    if kpi_diarios.exists() and kpi_diarios.is_dir():
        try:
            with os.scandir(kpi_diarios) as it:
                for sub in it:
                    if sub.is_dir(follow_symlinks=False) and "corre" in _norm_ascii_upper(sub.name).lower():
                        p_sub = Path(sub.path)
                        if p_sub not in pastas_explorer:
                            pastas_explorer.insert(0, p_sub)
        except OSError:
            pass

    encontrados: list[Path] = []
    if clone_padrao.exists() and clone_padrao.is_file():
        encontrados.append(clone_padrao)

    for pasta in pastas_explorer:
        if not pasta.exists() or not pasta.is_dir():
            continue
        try:
            with os.scandir(pasta) as it:
                for entry in it:
                    if not entry.is_file(follow_symlinks=False):
                        continue
                    nm = entry.name.lower()
                    if entry.name.startswith("~$") or "backup" in nm or not nm.endswith(".xlsx"):
                        continue
                    if ("registros" in nm and "corre" in nm) or ("gb" in nm and "corre" in nm):
                        p = Path(entry.path)
                        if p not in encontrados:
                            encontrados.append(p)
        except OSError:
            continue

    if encontrados:
        # Sempre prioriza o arquivo mais recente no Explorer (por data de modificação),
        # evitando que uma cópia antiga/vazia sobrescreva a planilha principal.
        validos = [p for p in encontrados if p.stat().st_size > 100_000] or encontrados
        return max(validos, key=lambda p: p.stat().st_mtime)
    return clone_padrao


def caminho_portas_entrada_padrao() -> Path:
    candidatos = [
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "KPI´s operacionais fiscais" / "KPI´s diários",
        Path.home() / "OneDrive - Empresa Demo" / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "KPI´s operacionais fiscais" / "KPI´s diários",
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "KPI´s operacionais fiscais" / "Diário",
        Path.home() / "Empresa Demo" / "NF-e Departamento Fiscal - Fiscal" / "KPI´s operacionais fiscais",
    ]
    return next((p for p in candidatos if p.exists()), candidatos[0])


def competencia_atual() -> str:
    hoje = date.today()
    return f"{hoje.month:02d}{hoje.year % 100:02d}"


def competencia_cambio_atual() -> str:
    hoje = date.today()
    return f"{hoje.month:02d}.{hoje.year}"


def competencia_anterior() -> tuple[str, str]:
    hoje = datetime.now()
    if hoje.month == 1:
        mes, ano = 12, hoje.year - 1
    else:
        mes, ano = hoje.month - 1, hoje.year
    return str(ano), f"{mes:02d}{str(ano)[-2:]}"


def competencia_valida(valor: str) -> bool:
    return bool(re.fullmatch(r"(0[1-9]|1[0-2])\d{2}", valor or ""))


def competencia_cambio_valida(valor: str) -> bool:
    return bool(re.fullmatch(r"(0[1-9]|1[0-2])\.\d{4}", valor or ""))


def ano_valido(valor: str) -> bool:
    return bool(re.fullmatch(r"20\d{2}", valor or ""))


def pasta_existe(p: Path) -> bool:
    try:
        return bool(str(p).strip()) and p.exists() and p.is_dir()
    except OSError:
        return False


def caminho_pasta_existe(valor: str) -> bool:
    if not valor or not valor.strip():
        return False
    return pasta_existe(Path(valor.strip()))


def caminho_existe(valor: str) -> bool:
    if not valor or not valor.strip():
        return False
    try:
        return Path(valor.strip()).exists()
    except OSError:
        return False


def _state_snapshot() -> dict[str, Any]:
    return {
        "documentos": list(SERVER_STATE["documentos"]),
        "documentos_registrados": list(SERVER_STATE["documentos_registrados"]),
        "documentos_divergentes": list(SERVER_STATE["documentos_divergentes"]),
        "cambio": list(SERVER_STATE["cambio"]),
        "dce": list(SERVER_STATE["dce"]),
        "apuracoes": list(SERVER_STATE["apuracoes"]),
        "portas_entrada": dict(SERVER_STATE["portas_entrada"]),
        "timestamps": dict(SERVER_STATE["timestamps"]),
    }


# ───────────────────────── LÓGICA DE NEGÓCIO ─────────────────────────
def obter_estrutura_pastas(base_path: Path, ano: str) -> tuple[dict[str, Path], dict[str, Path], dict[str, Path]]:
    titulos = {
        "FILIAL_01": base_path / "1.EMPRESA DEMO" / ano / "outros-documentos" / "0001-76_empresa_demo-brasil-ios",
        "FILIAL_02": base_path / "1.EMPRESA DEMO" / ano / "outros-documentos" / "0002-57_empresa_demo-brasil-sao",
        "FILIAL_03": base_path / "1.EMPRESA DEMO" / ano / "outros-documentos" / "0003-38_empresa_demo-brasil-mao",
        "FILIAL_05": base_path / "1.EMPRESA DEMO" / ano / "outros-documentos" / "0004-19_empresa_demo-brasil-dia",
        "FILIAL_06": base_path / "1.EMPRESA DEMO" / ano / "outros-documentos" / "0005-08_empresa_demo-brasil-dia",
        "FILIAL_07": base_path / "2.FILIAL_07" / "outros-documentos" / ano,
        "FILIAL_08":  base_path / "3.FILIAL_08" / "outros-documentos" / ano,
        "FILIAL_09": base_path / "4.FILIAL_09" / "outros-documentos" / ano,
        "FILIAL_10": base_path / "5.FILIAL_10" / "Documentos" / "outros-documentos" / ano,
    }

    servicos: dict[str, Path] = {}
    for filial, caminho in titulos.items():
        if "outros-documentos" in caminho.parts:
            partes = list(caminho.parts)
            partes[partes.index("outros-documentos")] = "nf-serviços"
            servicos[filial] = Path(*partes)
        else:
            servicos[filial] = caminho

    servicos.update({
        "FILIAL_07": base_path / "2.FILIAL_07" / "nf-servicos" / ano,
        "FILIAL_08":  base_path / "3.FILIAL_08" / "nf-servicos" / ano,
        "FILIAL_09": base_path / "4.FILIAL_09" / "nf-serviços" / ano,
    })

    mercadorias = {
        "FILIAL_01": base_path / "1.EMPRESA DEMO" / ano / "nf-mercadorias" / "0001-76_empresa_demo-brasil-ios",
        "FILIAL_02": base_path / "1.EMPRESA DEMO" / ano / "nf-mercadorias" / "0002-57_empresa_demo-brasil-sao",
        "FILIAL_03": base_path / "1.EMPRESA DEMO" / ano / "nf-mercadorias" / "0003-38_empresa_demo-brasil-mao",
        "FILIAL_05": base_path / "1.EMPRESA DEMO" / ano / "nf-mercadorias" / "0004-19_empresa_demo-brasil-dia",
        "FILIAL_06": base_path / "1.EMPRESA DEMO" / ano / "nf-mercadorias" / "0005-08_empresa_demo-brasil-dia",
        "FILIAL_07": base_path / "2.FILIAL_07" / "nf-mercadorias" / ano,
        "FILIAL_08":  base_path / "3.FILIAL_08" / "nf-mercadorias" / ano,
        "FILIAL_09": base_path / "4.FILIAL_09" / "nf-mercadorias" / ano,
    }

    return titulos, servicos, mercadorias


def _extrair_competencia_caminho(caminho_lower: str) -> str | None:
    matches = list(re.finditer(r"(?<!\d)(0[1-9]|1[0-2])\d{2}(?!\d)", caminho_lower))
    return matches[-1].group(0) if matches else None


def executar_volumetria(base_str: str, competencia: str, ano: str) -> tuple[list[dict], list[dict], list[dict]]:
    if not base_str or not base_str.strip():
        return [], [], []
    base = Path(base_str.strip())
    titulos, servicos, mercadorias = obter_estrutura_pastas(base, ano)
    registros: list[dict] = []
    registrados: list[dict] = []
    divergentes: list[dict] = []

    for tipo_rotulo, estrutura in [("Títulos", titulos), ("Serviços", servicos), ("Mercadorias", mercadorias)]:
        for filial, caminho_base in estrutura.items():
            if not caminho_base.exists():
                continue

            try:
                for raiz, file_entries in _walk_scandir(caminho_base):
                    raiz_lower = raiz.lower()
                    raiz_path = Path(raiz)

                    is_para_registro = ("para" in raiz_lower and "registro" in raiz_lower and "registrada" not in raiz_lower)
                    is_registrada = ("registrad" in raiz_lower and "para" not in raiz_lower)

                    if is_para_registro or is_registrada:
                        comp_encontrada = _extrair_competencia_caminho(raiz_lower) or competencia

                        nome_pasta_base = raiz_path.name.lower()
                        if "fora" in nome_pasta_base and "prazo" in nome_pasta_base:
                            subpasta_padrao = "Fora do prazo"
                        elif nome_pasta_base.strip() in ["para registro", "para_registro", "para-registro"]:
                            subpasta_padrao = "Raiz"
                        else:
                            subpasta_padrao = raiz_path.name

                        for entry in file_entries:
                            f = entry.name
                            if f.startswith("~$") or f.lower() in ("desktop.ini", ".ds_store", "thumbs.db"):
                                continue

                            is_ok = f.upper().lstrip().startswith("OK")

                            try:
                                mtime = entry.stat(follow_symlinks=False).st_mtime
                                data_modificacao = datetime.fromtimestamp(mtime).strftime("%d/%m/%Y %H:%M")
                            except Exception:
                                data_modificacao = "N/D"

                            doc_obj = {
                                "filial": filial,
                                "tipo": tipo_rotulo,
                                "subpasta": subpasta_padrao,
                                "documento": f,
                                "caminho": entry.path,
                                "competencia": comp_encontrada,
                                "data_modificacao": data_modificacao,
                            }

                            if comp_encontrada != competencia:
                                if is_para_registro and not is_ok:
                                    divergentes.append(doc_obj)
                            else:
                                if is_para_registro:
                                    if is_ok:
                                        registrados.append(doc_obj)
                                    else:
                                        registros.append(doc_obj)
                                elif is_registrada:
                                    registrados.append(doc_obj)
            except (PermissionError, OSError):
                pass

    return registros, registrados, divergentes


def executar_busca_registrados_livre(base_str: str, competencia_livre: str = "", ano_livre: str = "", apenas_ano_atual: bool = True) -> list[dict]:
    if not base_str or not base_str.strip():
        return []
    base = Path(base_str.strip())
    registrados: list[dict] = []

    ano_limpo = (ano_livre or "").strip()
    if ano_limpo:
        anos_busca = [ano_limpo]
    elif apenas_ano_atual:
        anos_busca = [str(datetime.now().year)]
    else:
        anos_busca = [str(y) for y in range(2022, datetime.now().year + 2)]

    comp_filtro = competencia_livre.strip().lower() if competencia_livre and competencia_livre.strip() else None

    for ano in anos_busca:
        titulos, servicos, mercadorias = obter_estrutura_pastas(base, ano)
        for rotulo_tipo, estrutura in [("Títulos", titulos), ("Serviços", servicos), ("Mercadorias", mercadorias)]:
            for filial, caminho_base in estrutura.items():
                if not caminho_base.exists():
                    continue
                try:
                    for raiz, file_entries in _walk_scandir(caminho_base):
                        raiz_lower = raiz.lower()
                        if "registrad" in raiz_lower and "para" not in raiz_lower:
                            if comp_filtro and comp_filtro not in raiz_lower:
                                continue

                            raiz_path = Path(raiz)
                            comp_detectada = _extrair_competencia_caminho(raiz_lower) or comp_filtro or "N/D"

                            for entry in file_entries:
                                f = entry.name
                                if f.startswith("~$") or f.lower() in ("desktop.ini", ".ds_store", "thumbs.db"):
                                    continue

                                try:
                                    mtime = entry.stat(follow_symlinks=False).st_mtime
                                    data_modificacao = datetime.fromtimestamp(mtime).strftime("%d/%m/%Y %H:%M")
                                except Exception:
                                    data_modificacao = "N/D"

                                registrados.append({
                                    "filial": filial,
                                    "tipo": rotulo_tipo,
                                    "subpasta": raiz_path.name,
                                    "documento": f,
                                    "caminho": entry.path,
                                    "competencia": comp_detectada,
                                    "data_modificacao": data_modificacao,
                                })
                except (PermissionError, OSError):
                    pass

    return registrados


def executar_cambio(base_str: str, competencia: str) -> list[dict]:
    if not base_str or not base_str.strip():
        return []
    base = Path(base_str.strip())
    try:
        ano = competencia.split(".")[1]
    except IndexError:
        ano = str(date.today().year)

    pasta_mes = base / ano / competencia
    registros: list[dict] = []

    if not pasta_mes.exists() or not pasta_mes.is_dir():
        return registros

    try:
        etapas = sorted([d for d in pasta_mes.iterdir() if d.is_dir()], key=lambda x: x.name)
        for etapa in etapas:
            for p in sorted((d for d in etapa.iterdir() if d.is_dir()), key=lambda x: x.name):
                registros.append({
                    "mes": competencia,
                    "etapa": etapa.name,
                    "nome_pasta_processo": p.name,
                    "caminho_completo": str(p),
                })
    except (PermissionError, OSError):
        pass

    return registros


def classificar_dce(nome_arquivo: str) -> str:
    nome_upper = nome_arquivo.upper().strip()
    if nome_upper.startswith("OK"):
        return "OK"
    if nome_upper.startswith("ERRO"):
        return "ERRO"
    return "A FAZER"


def executar_dce(base_str: str) -> list[dict]:
    if not base_str or not base_str.strip():
        return []
    base = Path(base_str.strip())
    pasta_alvo = base / "PDF - time ADM - CPF incompleto"
    registros: list[dict] = []

    if not pasta_alvo.exists() or not pasta_alvo.is_dir():
        return registros

    try:
        for item in sorted((p for p in pasta_alvo.iterdir() if p.is_file()), key=lambda x: x.name):
            registros.append({
                "status": classificar_dce(item.name),
                "nome_arquivo": item.name,
                "caminho_completo": str(item),
            })
    except (PermissionError, OSError):
        pass

    return registros


def executar_apuracao(base_str: str, ano: str, competencia: str) -> list[dict]:
    if not base_str or not base_str.strip():
        return []
    base = Path(base_str.strip())
    alvo = base / ano / competencia
    registros: list[dict] = []
    if not alvo.exists() or not alvo.is_dir():
        return registros

    grupos_empresas = {"FILIAL_08", "EMPRESA DEMO", "FILIAL_07", "FILIAL_09", "FILIAL_10"}
    try:
        for pasta_etapa in sorted((p for p in alvo.iterdir() if p.is_dir()), key=lambda x: x.name):
            etapa_nome = pasta_etapa.name.upper()
            for item in sorted((p for p in pasta_etapa.iterdir() if p.is_dir()), key=lambda x: x.name):
                item_upper = item.name.strip().upper()
                if item.name.startswith("4.1"):
                    for sub_item in sorted((p for p in item.iterdir() if p.is_dir()), key=lambda x: x.name):
                        registros.append({
                            "etapa": item_upper,
                            "processo_apuracao": sub_item.name,
                            "caminho_completo": str(sub_item),
                            "competencia": competencia,
                        })
                elif item_upper in grupos_empresas:
                    for sub_item in sorted((p for p in item.iterdir() if p.is_dir()), key=lambda x: x.name):
                        registros.append({
                            "etapa": etapa_nome,
                            "processo_apuracao": f"{item_upper} | {sub_item.name}",
                            "caminho_completo": str(sub_item),
                            "competencia": competencia,
                        })
                else:
                    registros.append({
                        "etapa": etapa_nome,
                        "processo_apuracao": item.name,
                        "caminho_completo": str(item),
                        "competencia": competencia,
                    })
    except (PermissionError, OSError):
        pass

    return registros


def _escrever_aba_estilizada(wb, sheet_name: str, titulo: str, subtitulo: str, df: pd.DataFrame) -> None:
    import openpyxl
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    ws = wb.create_sheet(title=sheet_name[:31])
    ws.views.sheetView[0].showGridLines = True

    fill_navy = PatternFill("solid", fgColor="00295D")
    fill_sub = PatternFill("solid", fgColor="E0ECFF")
    fill_zebra = PatternFill("solid", fgColor="F8FAFC")
    fill_white = PatternFill("solid", fgColor="FFFFFF")
    borda_lado = Side(style="thin", color="CBD5E1")
    borda = Border(left=borda_lado, right=borda_lado, top=borda_lado, bottom=borda_lado)

    destaques = {
        "OK": (PatternFill("solid", fgColor="DCFCE7"), Font(name="Calibri", size=10, bold=True, color="166534")),
        "EM DIA": (PatternFill("solid", fgColor="DCFCE7"), Font(name="Calibri", size=10, bold=True, color="166534")),
        "ERRO": (PatternFill("solid", fgColor="FFE4E6"), Font(name="Calibri", size=10, bold=True, color="9F1239")),
        "CRÍTICO": (PatternFill("solid", fgColor="FFE4E6"), Font(name="Calibri", size=10, bold=True, color="9F1239")),
        "A FAZER": (PatternFill("solid", fgColor="FEF3C7"), Font(name="Calibri", size=10, bold=True, color="92400E")),
        "ATENÇÃO": (PatternFill("solid", fgColor="FEF3C7"), Font(name="Calibri", size=10, bold=True, color="92400E")),
        "SERVIÇOS": (PatternFill("solid", fgColor="FEF3C7"), Font(name="Calibri", size=10, bold=True, color="92400E")),
        "TÍTULOS": (PatternFill("solid", fgColor="DBEAFE"), Font(name="Calibri", size=10, bold=True, color="00295D")),
        "MERCADORIAS": (PatternFill("solid", fgColor="D1FAE5"), Font(name="Calibri", size=10, bold=True, color="065F46")),
    }

    rotulos_col = {
        "filial": "Filial",
        "tipo": "Tipo",
        "subpasta": "Subpasta",
        "documento": "Documento",
        "competencia": "Competência",
        "data_modificacao": "Data de Modificação",
        "caminho": "Caminho Completo",
        "caminho_completo": "Caminho Completo",
        "mes": "Mês",
        "etapa": "Etapa",
        "nome_pasta_processo": "Processo / Pasta",
        "status": "Status",
        "nome_arquivo": "Nome do Arquivo",
        "processo_apuracao": "Processo / Apuração",
    }

    if df.empty:
        ws.merge_cells("A1:D1")
        ws["A1"] = f"EMPRESA DEMO • {titulo}"
        ws["A1"].font = Font(name="Calibri", size=12, bold=True, color="FFFFFF")
        ws["A1"].fill = fill_navy
        ws["A1"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws.row_dimensions[1].height = 28
        ws["A3"] = "Sem dados para os filtros selecionados."
        ws["A3"].font = Font(name="Calibri", size=10, italic=True, color="64748B")
        return

    n_cols = len(df.columns)
    last_col = get_column_letter(n_cols)

    # Banner Título (Linha 1) e Subtítulo (Linha 2)
    ws.merge_cells(f"A1:{last_col}1")
    ws["A1"] = f"EMPRESA DEMO • VOLUMETRIA FISCAL — {titulo.upper()}"
    ws["A1"].font = Font(name="Calibri", size=12, bold=True, color="FFFFFF")
    ws["A1"].fill = fill_navy
    ws["A1"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[1].height = 30

    ws.merge_cells(f"A2:{last_col}2")
    agora_str = datetime.now().strftime("%d/%m/%Y às %H:%M")
    ws["A2"] = f"{subtitulo}   •   {len(df)} registro(s)   •   Gerado em {agora_str}"
    ws["A2"].font = Font(name="Calibri", size=9, italic=True, color="00295D")
    ws["A2"].fill = fill_sub
    ws["A2"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[2].height = 20
    ws.row_dimensions[3].height = 8

    # Cabeçalho da Tabela (Linha 4)
    header_row = 4
    ws.row_dimensions[header_row].height = 24
    ws.freeze_panes = f"A{header_row + 1}"
    ws.auto_filter.ref = f"A{header_row}:{last_col}{header_row + len(df)}"

    for col_idx, col_name in enumerate(df.columns, start=1):
        cel = ws.cell(row=header_row, column=col_idx, value=rotulos_col.get(str(col_name), str(col_name)))
        cel.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        cel.fill = fill_navy
        cel.alignment = Alignment(horizontal="left", vertical="center")
        cel.border = borda

    # Dados (Linhas 5+)
    for r_offset, row_vals in enumerate(df.itertuples(index=False, name=None)):
        row_idx = header_row + 1 + r_offset
        ws.row_dimensions[row_idx].height = 19
        fill_row = fill_zebra if r_offset % 2 == 1 else fill_white

        for col_idx, (col_name, val) in enumerate(zip(df.columns, row_vals), start=1):
            val_clean = "" if pd.isna(val) else val
            cel = ws.cell(row=row_idx, column=col_idx, value=val_clean)
            cel.border = borda
            cel.fill = fill_row
            cel.font = Font(name="Calibri", size=10, color="1E293B")
            cel.alignment = Alignment(horizontal="left", vertical="center")

            key_upper = str(val_clean).strip().upper()
            if key_upper in destaques:
                fill_d, font_d = destaques[key_upper]
                cel.fill = fill_d
                cel.font = font_d
                cel.alignment = Alignment(horizontal="center", vertical="center")
            elif str(col_name) in ("caminho", "caminho_completo") and str(val_clean):
                cel.hyperlink = str(val_clean)
                cel.font = Font(name="Calibri", size=9, underline="single", color="0563C1")
            elif isinstance(val_clean, (int, float)) and not isinstance(val_clean, bool):
                cel.alignment = Alignment(horizontal="right", vertical="center")

    # Largura automática
    for col_idx, col_name in enumerate(df.columns, start=1):
        header_len = len(rotulos_col.get(str(col_name), str(col_name)))
        max_data_len = int(df[col_name].astype(str).map(len).max()) if not df.empty else 10
        largura = min(max(header_len, max_data_len) + 4, 58)
        ws.column_dimensions[get_column_letter(col_idx)].width = max(largura, 12)


def gerar_excel_tabela(titulo: str, subtitulo: str, rows: list[dict]) -> bytes:
    import openpyxl

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    _escrever_aba_estilizada(wb, titulo[:31] or "Dados", titulo, subtitulo, pd.DataFrame(rows))
    output = io.BytesIO()
    wb.save(output)
    return output.getvalue()


def exportar_para_excel(df_resumo, df_pendentes, df_registrados, df_divergentes, df_cambio, df_dce, df_apuracao) -> bytes:
    import openpyxl

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    abas = [
        ("Resumo", "Resumo Operacional & SLA", "Consolidado de pendências e metas por filial", df_resumo),
        ("Pendentes", "Documentos Pendentes", "Listagem de documentos aguardando registro", df_pendentes),
        ("Registrados", "Documentos Registrados", "Documentos finalizados na competência", df_registrados),
        ("Comp Divergentes", "Competências Divergentes", "Pendências encontradas em competências anteriores", df_divergentes),
        ("Câmbio", "Câmbio e Importações", "Processos mapeados por etapa", df_cambio),
        ("DC-e", "Volumetria DC-e", "Arquivos mapeados e status", df_dce),
        ("Apuração", "Apuração Fiscal", "Processos de apuração por etapa", df_apuracao),
    ]
    for sheet_name, titulo, subtitulo, df in abas:
        _escrever_aba_estilizada(wb, sheet_name, titulo, subtitulo, df)

    output = io.BytesIO()
    wb.save(output)
    return output.getvalue()


def _normalizar_filial_portas(valor: Any) -> str:
    txt = str(valor or "").strip().upper()
    if not txt or txt in {"NAN", "NONE", "NAT"}:
        return "NÃO INF."
    m = re.match(r"^(GB)[_\-\s]?0?(\d)", txt)
    if m:
        return f"GB_0{m.group(2)}"
    if txt.startswith("FILIAL_07"):
        return "FILIAL_07"
    if txt.startswith("FILIAL_08"):
        return "FILIAL_08"
    if txt.startswith("FILIAL_09"):
        return "FILIAL_09"
    if txt.startswith("FILIAL_10"):
        return "FILIAL_10"
    m_code = re.match(r"^([A-Z0-9]{2,8})", txt)
    return m_code.group(1) if m_code else txt[:12]


def _valor_celula_limpo(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, float) and pd.isna(val):
        return ""
    s = str(val).strip()
    if s.lower() in {"nan", "none", "nat"}:
        return ""
    return s


def executar_extratos_importacao(caminho_str: str) -> dict[str, Any]:
    caminho = Path(caminho_str.strip()) if caminho_str and caminho_str.strip() else caminho_extratos_importacao_padrao()
    if caminho.is_dir():
        caminho = caminho / "Controle_Documentação-Importação_TRATADA.xlsx"

    pdfs_pasta_set: set[str] = set()
    pdfs_log_set: set[str] = set()
    pasta_pdfs = caminho.parent / "extratos_pdf_2026"
    pasta_sig: tuple[tuple[str, int, int], ...] = ()
    if pasta_pdfs.exists() and pasta_pdfs.is_dir():
        try:
            pasta_sig_items: list[tuple[str, int, int]] = []
            with os.scandir(pasta_pdfs) as it:
                for entry in it:
                    if not entry.is_file(follow_symlinks=False):
                        continue
                    st = entry.stat(follow_symlinks=False)
                    pasta_sig_items.append((entry.name, st.st_mtime_ns, st.st_size))
                    suf = os.path.splitext(entry.name)[1].lower()
                    if suf == ".pdf":
                        pdfs_pasta_set.add(entry.name.strip())
                    elif suf in {".txt", ".log"}:
                        txt_log = Path(entry.path).read_text(encoding="utf-8", errors="ignore")
                        for m in re.findall(r"([A-Za-z0-9_.\-\s]+\.pdf)", txt_log, flags=re.IGNORECASE):
                            nome_pdf = m.strip().strip("'\"")
                            if nome_pdf:
                                pdfs_log_set.add(nome_pdf)
            pasta_sig = tuple(sorted(pasta_sig_items))
        except OSError:
            pass

    extratos_sig = (_file_sig(caminho), pasta_sig)
    cache_key = ("extratos", str(caminho))
    cached = _cache_get(cache_key, extratos_sig)
    if cached is not None:
        return cached

    extratos_unicos_set = pdfs_pasta_set | pdfs_log_set
    pdfs_pasta = len(pdfs_pasta_set)
    pdfs_log = len(pdfs_log_set)
    extratos_unicos = len(extratos_unicos_set)

    # Extrai códigos de processo presentes nos nomes dos PDFs (ex: FILIAL_03-A26-136)
    proc_no_pasta_log: set[str] = set()
    for nome_pdf in extratos_unicos_set:
        m_proc = re.search(r"([A-Z]{2,6}\d*-[A-Z]\d{2}-\d+)", nome_pdf.upper())
        if m_proc:
            proc_no_pasta_log.add(m_proc.group(1))

    if not caminho.exists() or not caminho.is_file():
        return {
            "disponivel": extratos_unicos > 0,
            "caminho": str(caminho),
            "atualizado_em": None,
            "resumo": {
                "total": 0,
                "ok": 0,
                "erro": 0,
                "pendente": 0,
                "pdfs_pasta": pdfs_pasta,
                "pdfs_log": pdfs_log,
                "extratos_unicos": extratos_unicos,
            },
            "por_filial": [],
            "rows": [],
        }

    atualizado_em = datetime.fromtimestamp(caminho.stat().st_mtime).strftime("%d/%m/%Y %H:%M")
    try:
        df = pd.read_excel(caminho, sheet_name=0, dtype=str)
    except PermissionError:
        return {
            "disponivel": True,
            "caminho": str(caminho),
            "atualizado_em": atualizado_em,
            "erro_leitura": "Planilha aberta no Excel. Feche o arquivo para atualizar os dados.",
            "resumo": {
                "total": 0,
                "ok": 0,
                "erro": 0,
                "pendente": 0,
                "pdfs_pasta": pdfs_pasta,
                "pdfs_log": pdfs_log,
                "extratos_unicos": extratos_unicos,
            },
            "por_filial": [],
            "rows": [],
        }
    df.columns = [str(c).strip() for c in df.columns]

    rows: list[dict[str, str]] = []
    por_filial_map: dict[str, dict[str, int]] = {}
    ok_cnt = err_cnt = pend_cnt = 0

    for row in df.to_dict("records"):
        processo = _valor_celula_limpo(row.get("PROCESSO"))
        numero_di = _valor_celula_limpo(row.get("N° DI") or row.get("NO DI") or row.get("DI"))
        di_fmt = _valor_celula_limpo(row.get("DI_FORMATADA"))
        status_raw = _valor_celula_limpo(row.get("STATUS_DOWNLOAD")).upper()
        if not processo and not numero_di:
            continue

        proc_up = processo.upper().strip()
        if status_raw == "OK" or proc_up in proc_no_pasta_log:
            status = "OK"
            ok_cnt += 1
        elif "ERRO" in status_raw:
            status = "ERRO"
            err_cnt += 1
        else:
            status = "PENDENTE"
            pend_cnt += 1

        filial = _normalizar_filial_portas(processo)
        if filial not in por_filial_map:
            por_filial_map[filial] = {"filial": filial, "total": 0, "ok": 0, "erro": 0, "pendente": 0}
        por_filial_map[filial]["total"] += 1
        if status == "OK":
            por_filial_map[filial]["ok"] += 1
        elif status == "ERRO":
            por_filial_map[filial]["erro"] += 1
        else:
            por_filial_map[filial]["pendente"] += 1

        rows.append({
            "processo": processo,
            "filial": filial,
            "numero_di": numero_di,
            "di_formatada": di_fmt,
            "status": status,
        })

    por_filial = sorted(por_filial_map.values(), key=lambda x: (-x["pendente"] - x["erro"], -x["total"], x["filial"]))
    res_extratos = {
        "disponivel": True,
        "caminho": str(caminho),
        "atualizado_em": atualizado_em,
        "resumo": {
            "total": len(rows),
            "ok": ok_cnt,
            "erro": err_cnt,
            "pendente": pend_cnt,
            "pdfs_pasta": pdfs_pasta,
            "pdfs_log": pdfs_log,
            "extratos_unicos": extratos_unicos,
        },
        "por_filial": por_filial,
        "rows": rows,
    }
    _cache_set(cache_key, extratos_sig, res_extratos)
    return res_extratos


def _detectar_header_df(df_raw: pd.DataFrame) -> pd.DataFrame:
    keywords = ("DATA DE RETORNO", "FILIAL", "EMPRESA", "DAT. SOLICIT", "SOLICITAÇÃO", "TIPO", "NF")
    header_idx = 0
    for idx in range(min(10, len(df_raw))):
        vals = [str(v).strip().upper() for v in df_raw.iloc[idx].tolist() if pd.notna(v)]
        joined = " | ".join(vals)
        if any(k in joined for k in keywords) and len(vals) >= 3:
            header_idx = idx
            break
    cols = [str(v).strip() if pd.notna(v) and str(v).strip() else f"COL_{i}" for i, v in enumerate(df_raw.iloc[header_idx].tolist())]
    df = df_raw.iloc[header_idx + 1:].copy()
    df.columns = cols
    return df.reset_index(drop=True)


def _achar_coluna(colunas: list[str], *candidatos: str) -> str | None:
    upper_map = {c.upper().strip(): c for c in colunas}
    for cand in candidatos:
        cu = cand.upper()
        if cu in upper_map:
            return upper_map[cu]
    for cand in candidatos:
        cu = cand.upper()
        for k, orig in upper_map.items():
            if cu in k:
                return orig
    return None


def _normalizar_empresa_filial(empresa: str, filial: str) -> str:
    emp = str(empresa or "").strip().upper()
    fil = str(filial or "").strip().upper()
    if emp.startswith("EMPRESA DEMO") and re.fullmatch(r"0?\d", fil):
        return f"GB_0{int(fil)}"
    if fil and re.fullmatch(r"0?\d", fil) and not emp:
        return f"GB_0{int(fil)}"
    if emp and fil and fil not in emp:
        return _normalizar_filial_portas(f"{emp} {fil}")
    return _normalizar_filial_portas(fil or emp)


def executar_correcoes(caminho_str: str, competencia_filtro: str = "") -> dict[str, Any]:
    import openpyxl

    raw_path = (caminho_str or "").strip()
    if not raw_path or raw_path.endswith("GBs_Registros_Fiscais_para_correcao_clone.xlsx"):
        caminho = caminho_correcoes_padrao()
    else:
        caminho = Path(raw_path)
    if caminho.is_dir():
        candidatos = [p for p in caminho.glob("*.xlsx") if not p.name.startswith("~$") and "corre" in p.name.lower()]
        if candidatos:
            caminho = max(candidatos, key=lambda p: p.stat().st_mtime)

    if not caminho.exists() or not caminho.is_file():
        return {
            "disponivel": False,
            "caminho": str(caminho),
            "atualizado_em": None,
            "abas_lidas": [],
            "resumo": {"total": 0, "pendentes": 0, "realizados": 0},
            "por_tipo": [],
            "por_filial": [],
            "por_aba": [],
            "rows": [],
        }

    file_sig = _file_sig(caminho)
    cache_key = ("correcoes", str(caminho), competencia_filtro)
    cached = _cache_get(cache_key, file_sig)
    if cached is not None:
        return cached

    atualizado_em = datetime.fromtimestamp(caminho.stat().st_mtime).strftime("%d/%m/%Y %H:%M")
    try:
        wb = openpyxl.load_workbook(caminho, read_only=True, data_only=True)
    except PermissionError:
        with STATE_LOCK:
            prev = dict((SERVER_STATE.get("portas_entrada") or {}).get("correcoes") or {})
        if prev.get("rows"):
            prev["caminho"] = str(caminho)
            prev["atualizado_em"] = atualizado_em
            prev["erro_leitura"] = "Planilha aberta no Excel. Feche o arquivo para atualizar os dados."
            return prev
        return {
            "disponivel": True,
            "caminho": str(caminho),
            "atualizado_em": atualizado_em,
            "erro_leitura": "Planilha aberta no Excel. Feche o arquivo para atualizar os dados.",
            "abas_lidas": [],
            "resumo": {"total": 0, "pendentes": 0, "realizados": 0},
            "por_tipo": [],
            "por_filial": [],
            "por_aba": [],
            "rows": [],
        }

    try:
        mensais_parsed: list[tuple[tuple[int, int], str]] = []
        especiais: list[str] = []
        for nome in wb.sheetnames:
            nl = nome.strip().lower()
            m_mes = re.fullmatch(r"(\d{2})[-./_](\d{4})", nl)
            if m_mes:
                mes_n, ano_n = int(m_mes.group(1)), int(m_mes.group(2))
                mensais_parsed.append(((ano_n, mes_n), nome))
            elif "complemento" in nl or ("frete" in nl and "ajuste" in nl):
                especiais.append(nome)

        mensais_parsed.sort(key=lambda x: x[0])
        hoje = date.today()
        alvo_atual = [nome for ym, nome in mensais_parsed if ym == (hoje.year, hoje.month)]
        if not alvo_atual and mensais_parsed:
            alvo_atual = [mensais_parsed[-1][1]]
        abas_ler = alvo_atual + especiais
        if not abas_ler:
            abas_ler = [s for s in wb.sheetnames if s.strip().lower() != "planilha1"][:6] or list(wb.sheetnames[:6])

        rows: list[dict[str, str]] = []
        tipo_map: dict[str, dict[str, int]] = {}
        filial_map: dict[str, dict[str, int]] = {}
        aba_map: dict[str, dict[str, int]] = {}
        pend_cnt = real_cnt = 0

        keywords = ("DATA DE RETORNO", "DTA DO RETORNO", "FILIAL", "EMPRESA", "DAT. SOLICIT", "DOC. FISCAL", "TIPO DE CORRE")

        for aba in abas_ler:
            ws = wb[aba]
            raw_rows: list[list[Any]] = []
            for idx, r in enumerate(ws.iter_rows(values_only=True)):
                raw_rows.append(list(r[:30]))
                if idx >= 5000:
                    break
            if not raw_rows:
                continue

            header_idx = 0
            for idx in range(min(10, len(raw_rows))):
                vals = [str(v).strip().upper() for v in raw_rows[idx] if v is not None and str(v).strip()]
                joined = " | ".join(vals)
                if any(k in joined for k in keywords) and len(vals) >= 3:
                    header_idx = idx
                    break

            cols = [str(v).strip() if v is not None and str(v).strip() else f"COL_{i}" for i, v in enumerate(raw_rows[header_idx])]
            col_idx = {c: i for i, c in enumerate(cols)}

            col_ret = _achar_coluna(cols, "DTA DO RETORNO DO OPERACIONAL", "DATA DE RETORNO", "DATA RETORNO", "RETORNO")
            col_trans = _achar_coluna(cols, "TRANSMISSÃO", "TRANSMISSAO", "CONFERÊNCIA FINAL", "CONFERENCIA FINAL")
            col_mon = _achar_coluna(cols, "MONITOR", "RETORNO DA AÇÃO", "RETORNO DA ACAO")
            col_emp = _achar_coluna(cols, "EMPRESA")
            col_filial = _achar_coluna(cols, "FILIAL", "GB")
            col_tipo = _achar_coluna(cols, "TIPO DE CORREÇÃO", "TIPO DE CORRECAO", "TIPO CORREÇÃO", "SOLICITAÇÃO", "SOLICITACAO", "TIPO", "MOTIVO")
            col_nf = _achar_coluna(cols, "DOC. FISCAL", "NF", "NOTA", "DOCUMENTO")
            col_serie = _achar_coluna(cols, "SÉRIE NF", "SÉRIE", "SERIE")
            col_sol = _achar_coluna(cols, "DATA DO APONTAMENTO", "DAT. SOLICIT", "DATA SOLICITAÇÃO", "DATA SOLICITACAO", "DATA ENTRADA", "DATA")
            col_obs = _achar_coluna(cols, "ANALISE", "ANÁLISE", "AÇÃO", "ACAO", "TEXTO CORREÇÃO", "TEXTO CORRECAO", "OBS")

            aba_lower = aba.lower()
            tipo_padrao_aba = (
                "Complemento Entrada/Saída" if "complemento" in aba_lower
                else "Ajustes Tipo Frete" if ("frete" in aba_lower or "ajuste" in aba_lower)
                else f"Competência {aba.strip()}"
            )

            def _get(row_vals: list[Any], cname: str | None) -> str:
                if not cname:
                    return ""
                i = col_idx.get(cname, -1)
                return _valor_celula_limpo(row_vals[i]) if 0 <= i < len(row_vals) else ""

            for r in raw_rows[header_idx + 1:]:
                nf = _get(r, col_nf)
                emp_raw = _get(r, col_emp)
                filial_raw = _get(r, col_filial)
                tipo_raw = _get(r, col_tipo)
                sol = _get(r, col_sol)
                ret = _get(r, col_ret)
                trans = _get(r, col_trans)
                mon = _get(r, col_mon)
                serie = _get(r, col_serie)
                obs = _get(r, col_obs)

                if not any([nf, filial_raw, tipo_raw, sol, obs]):
                    continue

                if col_ret:
                    status = "REALIZADO" if ret else "PENDENTE"
                else:
                    mon_up = mon.upper()
                    status = "REALIZADO" if (trans or any(k in mon_up for k in ("OK", "AUTORIZ", "REALIZ", "TRANSMIT", "CONCLU", "AJUSTAD"))) else "PENDENTE"

                filial = _normalizar_empresa_filial(emp_raw, filial_raw) if (emp_raw or filial_raw) else "GERAL"
                tipo_corr = tipo_raw or tipo_padrao_aba

                if status == "REALIZADO":
                    real_cnt += 1
                else:
                    pend_cnt += 1

                for grp_map, key in ((tipo_map, tipo_corr), (filial_map, filial), (aba_map, aba.strip())):
                    if key not in grp_map:
                        grp_map[key] = {"nome": key, "total": 0, "pendentes": 0, "realizados": 0}
                    grp_map[key]["total"] += 1
                    if status == "REALIZADO":
                        grp_map[key]["realizados"] += 1
                    else:
                        grp_map[key]["pendentes"] += 1

                rows.append({
                    "aba": aba.strip(),
                    "filial": filial,
                    "tipo_correcao": tipo_corr,
                    "nf": nf,
                    "serie": serie,
                    "data_solicitacao": sol[:10] if len(sol) >= 10 and "-" in sol else sol,
                    "data_retorno": (ret or trans)[:10] if len(ret or trans) >= 10 and "-" in (ret or trans) else (ret or trans),
                    "status": status,
                    "observacao": obs[:140],
                })
    finally:
        wb.close()

    res_correcoes = {
        "disponivel": True,
        "caminho": str(caminho),
        "atualizado_em": atualizado_em,
        "abas_lidas": [a.strip() for a in abas_ler],
        "resumo": {"total": len(rows), "pendentes": pend_cnt, "realizados": real_cnt},
        "por_tipo": sorted(tipo_map.values(), key=lambda x: (-x["pendentes"], -x["total"], x["nome"])),
        "por_filial": sorted(filial_map.values(), key=lambda x: (-x["pendentes"], -x["total"], x["nome"])),
        "por_aba": sorted(aba_map.values(), key=lambda x: (-x["pendentes"], x["nome"])),
        "rows": rows,
    }
    _cache_set(cache_key, file_sig, res_correcoes)
    return res_correcoes


def _detectar_header_df_porta(df_raw: pd.DataFrame) -> pd.DataFrame:
    keywords = ("SÉRIE/Nº", "SERIE/N", "STATUS", "FORNECEDOR", "CHAVE", "FILIAL", "EMPRESA", "DOC", "NF", "EMISSÃO", "EMISSAO")
    header_idx = 0
    for idx in range(min(10, len(df_raw))):
        vals = [str(v).strip().upper() for v in df_raw.iloc[idx].tolist() if pd.notna(v)]
        joined = " | ".join(vals)
        if any(k in joined for k in keywords) and len(vals) >= 3:
            header_idx = idx
            break
    cols = [str(v).strip() if pd.notna(v) and str(v).strip() else f"COL_{i}" for i, v in enumerate(df_raw.iloc[header_idx].tolist())]
    df = df_raw.iloc[header_idx + 1:].copy()
    df.columns = cols
    return df.reset_index(drop=True)


def _ler_planilha_porta(arquivo: Path) -> tuple[int, list[dict[str, Any]], list[dict[str, str]]]:
    file_sig = _file_sig(arquivo)
    cache_key = ("porta", str(arquivo))
    cached = _cache_get(cache_key, file_sig)
    if cached is not None:
        return cached

    try:
        if arquivo.suffix.lower() == ".csv":
            sheets_to_read: list[tuple[str | None, pd.DataFrame]] = [(None, pd.read_csv(arquivo, sep=None, engine="python", dtype=str))]
        else:
            with pd.ExcelFile(arquivo) as xl:
                filial_tabs = [
                    s for s in xl.sheet_names
                    if re.match(r"^(GB[_\-\s]?0?\d|FILIAL_07|FILIAL_08|FILIAL_09|FILIAL_10)$", s.strip(), re.I)
                ]
                sheets_to_read = []
                if filial_tabs:
                    for s in filial_tabs:
                        df_raw = xl.parse(s, header=None, dtype=str)
                        if not df_raw.empty:
                            sheets_to_read.append((_normalizar_filial_portas(s), _detectar_header_df_porta(df_raw)))
                else:
                    df_raw = xl.parse(0, header=None, dtype=str)
                    if not df_raw.empty:
                        sheets_to_read.append((None, _detectar_header_df_porta(df_raw)))
    except Exception:
        return 0, [], []

    filial_counts: dict[str, int] = {}
    sample_rows: list[dict[str, str]] = []
    total_valid = 0

    for sheet_filial, df in sheets_to_read:
        if df.empty:
            continue
        cols = [str(c).strip() for c in df.columns]
        col_idx = {c: i for i, c in enumerate(cols)}
        col_filial = _achar_coluna(cols, "FILIAL", "EMPRESA", "CNPJ_DEST", "UNIDADE")
        col_doc = _achar_coluna(cols, "SÉRIE/Nº NF-E", "SERIE/N", "DOC", "NF", "NOTA", "CHAVE", "PROCESSO", "NUMERO", "NÚMERO")
        col_forn = _achar_coluna(cols, "FORNECEDOR/LOJA-NOME", "FORNECEDOR", "RAZAO", "RAZÃO", "EMITENTE", "NOME")
        col_data = _achar_coluna(cols, "EMISSÃO", "EMISSAO", "DATA", "DT_")
        col_status = _achar_coluna(cols, "STATUS", "SITUACAO", "SITUAÇÃO", "ETAPA")

        i_filial = col_idx.get(col_filial, -1) if col_filial else -1
        i_doc = col_idx.get(col_doc, -1) if col_doc else -1
        i_forn = col_idx.get(col_forn, -1) if col_forn else -1
        i_data = col_idx.get(col_data, -1) if col_data else -1
        i_status = col_idx.get(col_status, -1) if col_status else -1

        for row_tuple in df.itertuples(index=False, name=None):
            vals = [_valor_celula_limpo(v) for v in row_tuple]
            if not any(vals):
                continue
            doc_val = vals[i_doc] if i_doc >= 0 else (vals[0] if vals else "")
            status_val = vals[i_status] if i_status >= 0 else ""
            if not doc_val and not status_val:
                continue
            total_valid += 1
            fil = sheet_filial or (_normalizar_filial_portas(vals[i_filial]) if i_filial >= 0 else "Central XML")
            filial_counts[fil] = filial_counts.get(fil, 0) + 1
            data_val = vals[i_data] if i_data >= 0 else ""
            if len(data_val) >= 10 and "-" in data_val:
                data_val = data_val[:10]
            if len(sample_rows) < 5000:
                sample_rows.append({
                    "filial": fil,
                    "documento": doc_val,
                    "parceiro": vals[i_forn] if i_forn >= 0 else "",
                    "data": data_val,
                    "status": status_val or "PENDENTE",
                    "arquivo": arquivo.name,
                })

    por_filial = [{"filial": k, "quantidade": v} for k, v in sorted(filial_counts.items(), key=lambda x: (-x[1], x[0]))]
    result = (total_valid, por_filial, sample_rows)
    _cache_set(cache_key, file_sig, result)
    return result


def _norm_ascii_upper(val: Any) -> str:
    if val is None:
        return ""
    txt = unicodedata.normalize("NFKD", str(val)).encode("ascii", "ignore").decode("ascii")
    return " ".join(txt.upper().split())


def executar_importacao_notas(pasta_base: Path, arquivos_encontrados: list[Path] | None = None) -> dict[str, Any]:
    import openpyxl

    candidatos: list[Path] = []
    subpasta = pasta_base / "IMPORTAÇÃO E CTE - OPERACIONAL 2"
    pool = arquivos_encontrados if arquivos_encontrados is not None else []
    if subpasta.exists() and subpasta.is_dir():
        for p in subpasta.iterdir():
            if p.is_file() and p.suffix.lower() in {".xlsx", ".xlsm"} and not p.name.startswith("~$"):
                pool = [*pool, p] if p not in pool else pool

    for p in pool:
        nm = _norm_ascii_upper(p.name)
        if "IMPORTA" in nm and "LEVANTAMENTO" not in nm and "EXTRATO" not in nm and "DOCUMENTA" not in nm:
            candidatos.append(p)

    if not candidatos:
        return {
            "disponivel": False,
            "status_fonte": "Aguardando Operacional 02",
            "arquivo": None,
            "caminho": str(subpasta if subpasta.exists() else pasta_base),
            "atualizado_em": None,
            "resumo": {"total": 0, "courier": 0, "formal": 0, "complementares": 0, "removidas": 0},
            "quadro_filial": [],
            "rows": [],
        }

    arquivo = max(candidatos, key=lambda p: p.stat().st_mtime)
    file_sig = _file_sig(arquivo)
    cache_key = ("importacao_notas", str(arquivo))
    cached = _cache_get(cache_key, file_sig)
    if cached is not None:
        return cached

    atualizado_em = datetime.fromtimestamp(arquivo.stat().st_mtime).strftime("%d/%m/%Y %H:%M")
    try:
        wb = openpyxl.load_workbook(arquivo, read_only=True, data_only=True)
    except PermissionError:
        return {
            "disponivel": True,
            "status_fonte": "Arquivo aberto no Excel",
            "erro_leitura": "Planilha de Importação aberta no Excel. Feche o arquivo para atualizar.",
            "arquivo": arquivo.name,
            "caminho": str(arquivo),
            "atualizado_em": atualizado_em,
            "resumo": {"total": 0, "courier": 0, "formal": 0, "complementares": 0, "removidas": 0},
            "quadro_filial": [],
            "rows": [],
        }

    rows: list[dict[str, Any]] = []
    filial_map: dict[str, dict[str, Any]] = {}
    cnt_courier = cnt_formal = cnt_compl = cnt_rem = 0

    try:
        ws = wb[wb.sheetnames[0]]
        raw_rows = [list(r[:15]) for idx, r in enumerate(ws.iter_rows(values_only=True)) if idx < 10000]
    finally:
        wb.close()

    if raw_rows:
        header_idx = 0
        for idx in range(min(10, len(raw_rows))):
            joined = " | ".join(_norm_ascii_upper(v) for v in raw_rows[idx] if v is not None)
            if "FILIAL" in joined and "PROCESSO" in joined and "STATUS" in joined:
                header_idx = idx
                break

        cols = [str(v).strip() if v is not None and str(v).strip() else f"COL_{i}" for i, v in enumerate(raw_rows[header_idx])]
        col_idx = {c: i for i, c in enumerate(cols)}

        c_filial = _achar_coluna(cols, "FILIAL", "EMPRESA")
        c_proc = _achar_coluna(cols, "PROCESSO")
        c_desp = _achar_coluna(cols, "DESPESA")
        c_status = _achar_coluna(cols, "STATUS")
        c_desc = _achar_coluna(cols, "DESC. DESPESA", "DESC DESPESA", "DESCRICAO")
        c_gera = _achar_coluna(cols, "GERA COMPL")
        c_data = _achar_coluna(cols, "DATA PROC", "DATA")
        c_valor = _achar_coluna(cols, "VALOR")
        c_adiant = _achar_coluna(cols, "ADIANTA")
        c_docto = _achar_coluna(cols, "DOCTO", "DOC")
        c_currier = _achar_coluna(cols, "CURRIER", "COURIER")

        def _g(rv: list[Any], cname: str | None) -> Any:
            if not cname:
                return None
            i = col_idx.get(cname, -1)
            return rv[i] if 0 <= i < len(rv) else None

        rows_by_proc: dict[tuple[str, str, str], dict[str, Any]] = {}
        cnt_rem = 0

        for r in raw_rows[header_idx + 1:]:
            if not any(v is not None and str(v).strip() for v in r):
                continue
            status_raw = _valor_celula_limpo(_g(r, c_status))
            status_norm = _norm_ascii_upper(status_raw)
            currier_raw = _valor_celula_limpo(_g(r, c_currier))
            currier_norm = _norm_ascii_upper(currier_raw)

            # Regras Notepad:
            # 1) NF NAO CLASSIFICADA -> REMOVER (não temos ação)
            if "NAO CLASSIFICADA" in status_norm:
                cnt_rem += 1
                continue

            # 2) NF ORIGINAL SEM EMISSAO + Currier SIM -> Processo Courier; NAO -> Processo Formal
            # 3) NF COMPLEMENTAR PENDENT* -> Complementares
            if "NF ORIGINAL SEM EMISSAO" in status_norm:
                categoria = "Processo Courier" if currier_norm == "SIM" else "Processo Formal"
            elif "NF COMPLEMENTAR PENDENT" in status_norm:
                categoria = "Complementares"
            else:
                continue

            filial = _normalizar_filial_portas(_g(r, c_filial))
            proc = _valor_celula_limpo(_g(r, c_proc))
            proc_key = (filial, _norm_ascii_upper(proc) or f"_ROW_{len(rows_by_proc)}", categoria)

            data_val = _valor_celula_limpo(_g(r, c_data))
            if len(data_val) >= 10 and "-" in data_val:
                data_val = data_val[:10]

            val_raw = _g(r, c_valor)
            try:
                valor_num = float(val_raw) if val_raw not in (None, "") else 0.0
            except (TypeError, ValueError):
                valor_num = 0.0

            if proc_key in rows_by_proc:
                rows_by_proc[proc_key]["valor"] += valor_num
                continue

            rows_by_proc[proc_key] = {
                "filial": filial,
                "processo": proc,
                "despesa": _valor_celula_limpo(_g(r, c_desp)),
                "desc_despesa": _valor_celula_limpo(_g(r, c_desc)),
                "status": status_raw,
                "categoria": categoria,
                "gera_compl": _valor_celula_limpo(_g(r, c_gera)),
                "data_proc": data_val,
                "valor": valor_num,
                "adiantamento": _valor_celula_limpo(_g(r, c_adiant)),
                "docto": _valor_celula_limpo(_g(r, c_docto)),
                "currier": currier_raw or "NAO",
                "arquivo": arquivo.name,
            }

        for row_item in rows_by_proc.values():
            rows.append(row_item)
            filial = row_item["filial"]
            categoria = row_item["categoria"]
            if filial not in filial_map:
                filial_map[filial] = {"filial": filial, "courier": 0, "formal": 0, "complementares": 0, "total": 0}
            if categoria == "Processo Courier":
                cnt_courier += 1
                filial_map[filial]["courier"] += 1
            elif categoria == "Processo Formal":
                cnt_formal += 1
                filial_map[filial]["formal"] += 1
            else:
                cnt_compl += 1
                filial_map[filial]["complementares"] += 1
            filial_map[filial]["total"] += 1

    res_imp = {
        "disponivel": True,
        "status_fonte": "Ativo",
        "arquivo": arquivo.name,
        "caminho": str(arquivo),
        "atualizado_em": atualizado_em,
        "resumo": {
            "total": len(rows),
            "courier": cnt_courier,
            "formal": cnt_formal,
            "complementares": cnt_compl,
            "removidas": cnt_rem,
        },
        "quadro_filial": sorted(filial_map.values(), key=lambda x: x["filial"]),
        "rows": rows,
    }
    _cache_set(cache_key, file_sig, res_imp)
    return res_imp


def executar_portas_entrada(base_str: str, caminho_extratos: str = "", caminho_correcoes: str = "") -> dict[str, Any]:
    pasta_base = Path(base_str.strip()) if base_str and base_str.strip() else caminho_portas_entrada_padrao()
    pasta_existe_flag = pasta_existe(pasta_base)

    arquivos_encontrados: list[Path] = []
    if pasta_existe_flag:
        exts = {".xlsx", ".xls", ".csv"}
        try:
            for item in pasta_base.rglob("*"):
                if item.is_file() and item.suffix.lower() in exts and not item.name.startswith("~$"):
                    arquivos_encontrados.append(item)
        except OSError:
            pass

    specs = [
        {
            "id": "01_nfe_central_xml",
            "numero": "01",
            "titulo": "Mercadoria (NF-e) Nacional",
            "subtitulo": "Central XML • Operacional 02",
            "match": lambda n: ("nfe" in n or "nf-e" in n or "mercadoria" in n or "central" in n) and "cte" not in n and "ct-e" not in n,
        },
        {
            "id": "02_cte_central_xml",
            "numero": "02",
            "titulo": "CT-e Central XML",
            "subtitulo": "Conhecimentos de Transporte • Operacional 02",
            "match": lambda n: ("cte" in n or "ct-e" in n) and "levantamento" not in n,
        },
    ]

    matched_files: list[tuple[dict[str, Any], Path | None]] = []
    for sp in specs:
        matches = sorted((p for p in arquivos_encontrados if sp["match"](p.name.lower())), key=lambda p: p.stat().st_mtime, reverse=True)
        matched_files.append((sp, matches[0] if matches else None))

    with ThreadPoolExecutor(max_workers=5) as pe_exec:
        f_corr = pe_exec.submit(executar_correcoes, caminho_correcoes)
        f_ext = pe_exec.submit(executar_extratos_importacao, caminho_extratos)
        f_imp = pe_exec.submit(executar_importacao_notas, pasta_base, arquivos_encontrados)
        f_gts = [pe_exec.submit(_ler_planilha_porta, arq) if arq else None for _, arq in matched_files]

        central_gts: list[dict[str, Any]] = []
        for (sp, arq), fut in zip(matched_files, f_gts):
            if arq and fut:
                total_linhas, por_filial, sample_rows = fut.result()
                central_gts.append({
                    "id": sp["id"],
                    "numero": sp["numero"],
                    "titulo": sp["titulo"],
                    "subtitulo": sp["subtitulo"],
                    "disponivel": True,
                    "status_fonte": "Ativo",
                    "arquivo": arq.name,
                    "caminho": str(arq),
                    "atualizado_em": datetime.fromtimestamp(arq.stat().st_mtime).strftime("%d/%m/%Y %H:%M"),
                    "total": total_linhas,
                    "por_filial": por_filial,
                    "rows": sample_rows,
                })
            else:
                central_gts.append({
                    "id": sp["id"],
                    "numero": sp["numero"],
                    "titulo": sp["titulo"],
                    "subtitulo": sp["subtitulo"],
                    "disponivel": False,
                    "status_fonte": "Aguardando Operacional 02",
                    "arquivo": None,
                    "caminho": str(pasta_base),
                    "atualizado_em": None,
                    "total": 0,
                    "por_filial": [],
                    "rows": [],
                })

        correcoes = f_corr.result()
        extratos = f_ext.result()
        importacao_notas = f_imp.result()

    itens_resumo = [
        {
            "numero": c["numero"],
            "id": c["id"],
            "titulo": c["titulo"],
            "subtitulo": c["subtitulo"],
            "disponivel": c["disponivel"],
            "status_fonte": c["status_fonte"],
            "metrica_principal": c["total"],
            "metrica_label": "registros" if c["disponivel"] else "aguardando arquivo",
            "atualizado_em": c["atualizado_em"],
            "subtab": "central",
        }
        for c in central_gts
    ]
    itens_resumo.append({
        "numero": "04",
        "id": "04_importacao_notas",
        "titulo": "Importação • Courier / Formal / Complementares",
        "subtitulo": f"Removidas {importacao_notas['resumo'].get('removidas', 0)} não classificadas",
        "disponivel": importacao_notas["disponivel"],
        "status_fonte": importacao_notas["status_fonte"],
        "metrica_principal": importacao_notas["resumo"].get("total", 0),
        "metrica_label": (
            f"{importacao_notas['resumo'].get('courier', 0)} courier • "
            f"{importacao_notas['resumo'].get('formal', 0)} formal • "
            f"{importacao_notas['resumo'].get('complementares', 0)} compl."
        ),
        "atualizado_em": importacao_notas["atualizado_em"],
        "subtab": "importacao",
    })
    itens_resumo.append({
        "numero": "05",
        "id": "05_correcoes",
        "titulo": "Planilha de Correções (CC-e / Ajustes)",
        "subtitulo": "Base: DATA DE RETORNO • Pendentes x Realizados",
        "disponivel": correcoes["disponivel"],
        "status_fonte": "Ativo" if correcoes["disponivel"] else "Planilha não encontrada",
        "metrica_principal": correcoes["resumo"]["pendentes"],
        "metrica_label": f"pendentes ({correcoes['resumo']['realizados']} realizados)",
        "atualizado_em": correcoes["atualizado_em"],
        "subtab": "correcoes",
    })
    itens_resumo.append({
        "numero": "06",
        "id": "06_extratos_importacao",
        "titulo": "Baixa de Extrato de Importação",
        "subtitulo": "Pasta PDF + Log TXT (sem duplicados)",
        "disponivel": extratos["disponivel"],
        "status_fonte": "Ativo" if extratos["disponivel"] else "Planilha não encontrada",
        "metrica_principal": extratos["resumo"].get("extratos_unicos", 0),
        "metrica_label": f"extratos ({extratos['resumo']['pdfs_pasta']} na pasta • {extratos['resumo']['pendente'] + extratos['resumo']['erro']} pend./erro)",
        "atualizado_em": extratos["atualizado_em"],
        "subtab": "extratos",
    })

    return {
        "itens": itens_resumo,
        "central_gts": central_gts,
        "correcoes": correcoes,
        "extratos": extratos,
        "importacao_notas": importacao_notas,
        "pasta_portas": str(pasta_base),
        "pasta_portas_existe": pasta_existe_flag,
    }


# ───────────────────────── SCHEMAS & ENDPOINTS ─────────────────────────
class RoutineParams(BaseModel):
    base_documentos: str = ""
    competencia: str = ""
    ano_documentos: str = ""
    base_cambio: str = ""
    competencia_cambio: str = ""
    base_dce: str = ""
    base_apuracoes: str = ""
    competencia_apuracao: str = ""
    ano_apuracao: str = ""
    comp_reg_livre: str = ""
    ano_reg_livre: str = ""
    reg_apenas_atual: bool = True
    base_portas_entrada: str = ""
    caminho_extratos: str = ""
    caminho_correcoes: str = ""


class ExportExcelRequest(BaseModel):
    resumo: list[dict] = []
    pendentes: list[dict] = []
    registrados: list[dict] = []
    competencia: str = "geral"


class ExportTabelaRequest(BaseModel):
    titulo: str = "Relatório"
    subtitulo: str = "Exportação de dados"
    rows: list[dict] = []
    filename: str = "relatorio.xlsx"


class SqlAgentAskRequest(BaseModel):
    question: str
    model: str = ""
    base_url: str = "http://localhost:11434"
    history: list[dict[str, str]] = []


class SqlAgentQueryRequest(BaseModel):
    sql: str


class SqlAgentConfigRequest(BaseModel):
    groq_api_key: str = ""
    gemini_api_key: str = ""


@app.get("/")
def serve_index():
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/api/config")
def get_config():
    ano_ap, comp_ap = competencia_anterior()
    p_docs = caminho_documentos_padrao()
    p_cam = caminho_cambio_padrao()
    p_dce = caminho_dce_padrao()
    p_ap = caminho_apuracoes_padrao()
    p_ext = caminho_extratos_importacao_padrao()
    p_corr = caminho_correcoes_padrao()
    p_portas = caminho_portas_entrada_padrao()

    return {
        "competencia": competencia_atual(),
        "ano_documentos": str(date.today().year),
        "competencia_cambio": competencia_cambio_atual(),
        "competencia_apuracao": comp_ap,
        "ano_apuracao": ano_ap,
        "paths": {
            "documentos": str(p_docs),
            "cambio": str(p_cam),
            "dce": str(p_dce),
            "apuracoes": str(p_ap),
            "extratos": str(p_ext),
            "correcoes": str(p_corr),
            "portas_entrada": str(p_portas),
        },
        "path_status": {
            "documentos": pasta_existe(p_docs),
            "cambio": pasta_existe(p_cam),
            "dce": pasta_existe(p_dce),
            "apuracoes": pasta_existe(p_ap),
            "extratos": p_ext.exists(),
            "correcoes": p_corr.exists(),
            "portas_entrada": pasta_existe(p_portas),
        },
        "filiais_padrao": ["FILIAL_01", "FILIAL_02", "FILIAL_03", "FILIAL_05", "FILIAL_06", "FILIAL_07", "FILIAL_08", "FILIAL_09", "FILIAL_10"],
        "tipos_padrao": ["Títulos", "Serviços", "Mercadorias"],
        "easter_egg": MEU_NOME_EASTER_EGG,
    }


@app.post("/api/check-paths")
def check_paths(params: RoutineParams):
    return {
        "documentos": caminho_pasta_existe(params.base_documentos),
        "cambio": caminho_pasta_existe(params.base_cambio),
        "dce": caminho_pasta_existe(params.base_dce),
        "apuracoes": caminho_pasta_existe(params.base_apuracoes),
        "extratos": caminho_existe(params.caminho_extratos),
        "correcoes": caminho_existe(params.caminho_correcoes),
        "portas_entrada": caminho_pasta_existe(params.base_portas_entrada),
    }


@app.get("/api/state")
def get_state():
    with STATE_LOCK:
        return _state_snapshot()


@app.post("/api/run/all")
def run_all(params: RoutineParams):
    docs_ok = competencia_valida(params.competencia) and ano_valido(params.ano_documentos)
    cambio_ok = competencia_cambio_valida(params.competencia_cambio)
    ap_ok = competencia_valida(params.competencia_apuracao) and ano_valido(params.ano_apuracao)

    req_key = (
        params.base_documentos, params.competencia, params.ano_documentos,
        params.base_cambio, params.competencia_cambio,
        params.base_dce, params.base_apuracoes, params.ano_apuracao, params.competencia_apuracao,
        params.base_portas_entrada, params.caminho_extratos, params.caminho_correcoes,
    )

    with _RUN_ALL_LOCK:
        if _RUN_ALL_LAST["key"] == req_key and (time.monotonic() - _RUN_ALL_LAST["ts"]) < 1.5:
            with STATE_LOCK:
                return _state_snapshot()

        with ThreadPoolExecutor(max_workers=5) as executor:
            f_docs = executor.submit(executar_volumetria, params.base_documentos, params.competencia, params.ano_documentos) if docs_ok else None
            f_cam = executor.submit(executar_cambio, params.base_cambio, params.competencia_cambio) if cambio_ok else None
            f_dce = executor.submit(executar_dce, params.base_dce)
            f_ap = executor.submit(executar_apuracao, params.base_apuracoes, params.ano_apuracao, params.competencia_apuracao) if ap_ok else None
            f_pe = executor.submit(executar_portas_entrada, params.base_portas_entrada, params.caminho_extratos, params.caminho_correcoes)

            res_docs = f_docs.result() if f_docs else None
            res_cam = f_cam.result() if f_cam else None
            res_dce = f_dce.result() if f_dce else None
            res_ap = f_ap.result() if f_ap else None
            res_pe = f_pe.result() if f_pe else None

            agora = datetime.now().strftime("%H:%M:%S")
            with STATE_LOCK:
                if res_docs is not None:
                    docs, regs, divs = res_docs
                    SERVER_STATE["documentos"] = docs
                    SERVER_STATE["documentos_registrados"] = regs
                    SERVER_STATE["documentos_divergentes"] = divs
                    SERVER_STATE["timestamps"]["docs"] = agora
                if res_cam is not None:
                    SERVER_STATE["cambio"] = res_cam
                    SERVER_STATE["timestamps"]["cambio"] = agora
                if res_dce is not None:
                    SERVER_STATE["dce"] = res_dce
                    SERVER_STATE["timestamps"]["dce"] = agora
                if res_ap is not None:
                    SERVER_STATE["apuracoes"] = res_ap
                    SERVER_STATE["timestamps"]["apuracao"] = agora
                if res_pe is not None:
                    SERVER_STATE["portas_entrada"] = res_pe
                    SERVER_STATE["timestamps"]["portas_entrada"] = agora
                _RUN_ALL_LAST["key"] = req_key
                _RUN_ALL_LAST["ts"] = time.monotonic()
                return _state_snapshot()


@app.post("/api/run/volumetria")
def run_volumetria(params: RoutineParams):
    if not (competencia_valida(params.competencia) and ano_valido(params.ano_documentos)):
        raise HTTPException(status_code=400, detail="Use competência MMAA e ano de 4 dígitos.")
    docs, regs, divs = executar_volumetria(params.base_documentos, params.competencia, params.ano_documentos)
    agora = datetime.now().strftime("%H:%M:%S")
    with STATE_LOCK:
        SERVER_STATE["documentos"] = docs
        SERVER_STATE["documentos_registrados"] = regs
        SERVER_STATE["documentos_divergentes"] = divs
        SERVER_STATE["timestamps"]["docs"] = agora
    return {
        "documentos": docs,
        "documentos_registrados": regs,
        "documentos_divergentes": divs,
        "timestamp": agora,
    }


@app.post("/api/run/registrados")
def run_registrados(params: RoutineParams):
    ano_livre = (params.ano_reg_livre or "").strip()
    if ano_livre and not ano_valido(ano_livre):
        raise HTTPException(status_code=400, detail="Ano opcional deve ter 4 dígitos (ex.: 2026).")
    regs = executar_busca_registrados_livre(
        params.base_documentos,
        params.comp_reg_livre,
        ano_livre,
        params.reg_apenas_atual,
    )
    with STATE_LOCK:
        SERVER_STATE["documentos_registrados"] = regs
    return {"documentos_registrados": regs}


@app.post("/api/run/cambio")
def run_cambio(params: RoutineParams):
    if not competencia_cambio_valida(params.competencia_cambio):
        raise HTTPException(status_code=400, detail="Use formato MM.AAAA (ex.: 10.2026).")
    cam = executar_cambio(params.base_cambio, params.competencia_cambio)
    agora = datetime.now().strftime("%H:%M:%S")
    with STATE_LOCK:
        SERVER_STATE["cambio"] = cam
        SERVER_STATE["timestamps"]["cambio"] = agora
    return {"cambio": cam, "timestamp": agora}


@app.post("/api/run/dce")
def run_dce(params: RoutineParams):
    dce_list = executar_dce(params.base_dce)
    agora = datetime.now().strftime("%H:%M:%S")
    with STATE_LOCK:
        SERVER_STATE["dce"] = dce_list
        SERVER_STATE["timestamps"]["dce"] = agora
    return {"dce": dce_list, "timestamp": agora}


@app.post("/api/run/apuracao")
def run_apuracao(params: RoutineParams):
    if not (competencia_valida(params.competencia_apuracao) and ano_valido(params.ano_apuracao)):
        raise HTTPException(status_code=400, detail="Use competência MMAA e ano de 4 dígitos.")
    ap = executar_apuracao(params.base_apuracoes, params.ano_apuracao, params.competencia_apuracao)
    agora = datetime.now().strftime("%H:%M:%S")
    with STATE_LOCK:
        SERVER_STATE["apuracoes"] = ap
        SERVER_STATE["timestamps"]["apuracao"] = agora
    return {"apuracoes": ap, "timestamp": agora}


@app.post("/api/run/portas-entrada")
def run_portas_entrada(params: RoutineParams):
    pe = executar_portas_entrada(params.base_portas_entrada, params.caminho_extratos, params.caminho_correcoes)
    agora = datetime.now().strftime("%H:%M:%S")
    with STATE_LOCK:
        SERVER_STATE["portas_entrada"] = pe
        SERVER_STATE["timestamps"]["portas_entrada"] = agora
    return {"portas_entrada": pe, "timestamp": agora}


@app.post("/api/export/excel")
def export_excel(req: ExportExcelRequest):
    with STATE_LOCK:
        divs = list(SERVER_STATE["documentos_divergentes"])
        cam = list(SERVER_STATE["cambio"])
        dce_list = list(SERVER_STATE["dce"])
        ap = list(SERVER_STATE["apuracoes"])

    comp_segura = re.sub(r"[^A-Za-z0-9._-]", "_", req.competencia or "geral") or "geral"
    excel_bytes = exportar_para_excel(
        df_resumo=pd.DataFrame(req.resumo),
        df_pendentes=pd.DataFrame(req.pendentes),
        df_registrados=pd.DataFrame(req.registrados),
        df_divergentes=pd.DataFrame(divs),
        df_cambio=pd.DataFrame(cam),
        df_dce=pd.DataFrame(dce_list),
        df_apuracao=pd.DataFrame(ap),
    )
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="Relatorio_Consolidado_Fiscal_{comp_segura}.xlsx"'},
    )


@app.post("/api/export/tabela")
def export_tabela(req: ExportTabelaRequest):
    excel_bytes = gerar_excel_tabela(req.titulo, req.subtitulo, req.rows)
    fname_safe = re.sub(r"[^A-Za-z0-9._-]", "_", req.filename or "relatorio.xlsx") or "relatorio.xlsx"
    if not fname_safe.lower().endswith(".xlsx"):
        fname_safe += ".xlsx"
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname_safe}"'},
    )


@app.get("/api/sql-agent/status")
def sql_agent_status(base_url: str = "http://localhost:11434"):
    with STATE_LOCK:
        snap = _state_snapshot()
    pe = snap.get("portas_entrada") or {}
    tables = {
        "documentos_pendentes": len(snap.get("documentos") or []),
        "documentos_registrados": len(snap.get("documentos_registrados") or []),
        "documentos_divergentes": len(snap.get("documentos_divergentes") or []),
        "cambio": len(snap.get("cambio") or []),
        "dce": len(snap.get("dce") or []),
        "apuracoes": len(snap.get("apuracoes") or []),
        "correcoes": len((pe.get("correcoes") or {}).get("rows") or []),
        "extratos": len((pe.get("extratos") or {}).get("rows") or []),
        "importacao_notas": len((pe.get("importacao_notas") or {}).get("rows") or []),
    }
    ai = get_ai_status(base_url)
    return {**ai, "tables": tables}


@app.post("/api/sql-agent/config")
def sql_agent_config(req: SqlAgentConfigRequest):
    env_file = ENV_DIR / ".env"
    existing: dict[str, str] = {}
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                existing[k.strip()] = v.strip()

    if req.groq_api_key.strip():
        os.environ["GROQ_API_KEY"] = req.groq_api_key.strip()
        existing["GROQ_API_KEY"] = req.groq_api_key.strip()
    if req.gemini_api_key.strip():
        os.environ["GEMINI_API_KEY"] = req.gemini_api_key.strip()
        existing["GEMINI_API_KEY"] = req.gemini_api_key.strip()

    env_file.write_text("\n".join(f"{k}={v}" for k, v in existing.items()) + "\n", encoding="utf-8")
    return {"ok": True, **get_ai_status()}


@app.post("/api/sql-agent/ask")
def sql_agent_ask(req: SqlAgentAskRequest):
    with STATE_LOCK:
        snap = _state_snapshot()

    def _load_regs(comp: str, ano: str) -> list[dict]:
        return executar_busca_registrados_livre(str(caminho_documentos_padrao()), comp, ano, True)

    return ask_sql_agent(
        snap,
        req.question,
        model=req.model,
        base_url=req.base_url,
        history=req.history,
        registrados_loader=_load_regs,
    )


@app.post("/api/sql-agent/query")
def sql_agent_query(req: SqlAgentQueryRequest):
    with STATE_LOCK:
        snap = _state_snapshot()
    return run_sql_direct(snap, req.sql)


app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")
app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")


if __name__ == "__main__":
    warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
    port = 8502
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            webbrowser.open(f"http://127.0.0.1:{port}")
            sys.exit(0)
    except OSError:
        pass
    threading.Timer(1.0, lambda: webbrowser.open(f"http://127.0.0.1:{port}")).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
