"""
agente_sql.py — Agente SQL (DuckDB + LLM gratuito Groq/Gemini/Ollama + Motor Local PT-BR).

Prioridade de IA:
  1. Groq API (gratuito: GROQ_API_KEY -> llama-3.3-70b-versatile)
  2. Google Gemini API (gratuito: GEMINI_API_KEY -> gemini-2.5-flash)
  3. Ollama local (http://localhost:11434)
  4. Motor Local Avançado PT-BR -> DuckDB SQL (sempre ativo, zero dependências)
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any, Callable

import duckdb
import pandas as pd


DEFAULT_OLLAMA_URL = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
DEFAULT_OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5-coder:7b")
DEFAULT_GROQ_KEY = os.environ.get("GROQ_API_KEY", "")
DEFAULT_GROQ_MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")
DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")

_FORBIDDEN_SQL_RE = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|MERGE|ATTACH|DETACH|COPY|EXPORT|IMPORT|PRAGMA|CALL|GRANT|REVOKE)\b",
    re.IGNORECASE,
)

_MESES_PT = {
    "janeiro": 1, "jan": 1,
    "fevereiro": 2, "fev": 2,
    "marco": 3, "mar": 3,
    "abril": 4, "abr": 4,
    "maio": 5, "mai": 5,
    "junho": 6, "jun": 6,
    "julho": 7, "jul": 7,
    "agosto": 8, "ago": 8,
    "setembro": 9, "set": 9,
    "outubro": 10, "out": 10,
    "novembro": 11, "nov": 11,
    "dezembro": 12, "dez": 12,
}

_STOPWORDS_PT = {
    "a", "as", "o", "os", "ao", "aos", "à", "às", "de", "da", "das", "do", "dos",
    "em", "na", "nas", "no", "nos", "para", "pra", "pro", "por", "pelo", "pela",
    "com", "sem", "sobre", "entre", "que", "qual", "quais", "quanto", "quantos",
    "quanta", "quantas", "tem", "tenho", "temos", "há", "ha", "existe", "existem",
    "eu", "voce", "você", "me", "meu", "minha", "nosso", "nossa", "um", "uma",
    "uns", "umas", "e", "ou", "se", "foi", "foram", "sao", "são", "esta", "estao",
    "está", "estão", "mes", "mês", "ano", "competencia", "competência", "dia",
    "lancei", "lancou", "lançou", "lancamos", "lançamos", "lancado", "lançado", "lancados", "lançados",
    "registrado", "registrados", "registrada", "registradas", "pendente", "pendentes",
    "divergente", "divergentes", "titulo", "titulos", "título", "títulos",
    "servico", "servicos", "serviço", "serviços", "mercadoria", "mercadorias",
    "correcao", "correcoes", "correção", "correções", "extrato", "extratos",
    "importacao", "importação", "cambio", "câmbio", "dce", "dc-e", "apuracao",
    "apuração", "cte", "ct-e", "documento", "documentos", "nota", "notas", "nf",
    "nfs", "processo", "processos", "filial", "filiais", "empresa", "empresas",
    "valor", "soma", "total", "listar", "liste", "mostre", "mostrar", "ver",
    "buscar", "busca", "quero", "saber", "por", "exemplo", "realizado", "realizados",
    "lancamento", "lancamentos", "tiveram", "tivemos", "teve", "houve", "havia",
    "desse", "deste", "nesse", "neste", "todo", "toda", "todos", "todas", "atual",
    "corrente", "hoje", "ontem", "agora", "aqui", "ainda", "ja", "já", "ate", "até",
    "fiz", "fez", "fizeram", "fizemos", "fazer", "feito", "feita", "feitos", "feitas",
    "passado", "passada", "ultimo", "ultima", "ultimos", "ultimas", "maior", "menor",
    "mais", "menos", "top", "ranking", "cada", "agrupado", "agrupar", "resumo",
    "tipo", "tipos", "pendencia", "pendencias", "motivo", "motivos", "categoria", "categorias",
    "courier", "currier", "formal", "complementar", "complementares", "erro", "ok",
    "filial_01", "filial_02", "filial_03", "filial_04", "filial_05", "filial_06", "filial_01", "filial_02", "filial_03",
    "filial_04", "filial_05", "filial_06", "filial_07", "filial_08", "filial_09", "filial_10",
}


def _norm_ascii(val: Any) -> str:
    if val is None:
        return ""
    txt = unicodedata.normalize("NFKD", str(val)).encode("ascii", "ignore").decode("ascii")
    return " ".join(txt.lower().split())


@dataclass
class SqlExecutionResult:
    success: bool
    columns: list[str] = field(default_factory=list)
    rows: list[list[Any]] = field(default_factory=list)
    error: str | None = None

    @property
    def row_count(self) -> int:
        return len(self.rows)


def check_ollama_status(base_url: str = DEFAULT_OLLAMA_URL) -> dict[str, Any]:
    url = f"{base_url.rstrip('/')}/api/tags"
    try:
        with urllib.request.urlopen(url, timeout=1.0) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name") for m in payload.get("models", []) if m.get("name")]
        return {"online": True, "url": base_url, "models": models}
    except Exception as exc:
        return {"online": False, "url": base_url, "models": [], "error": str(exc)}


def get_ai_status(base_url: str = DEFAULT_OLLAMA_URL) -> dict[str, Any]:
    groq_ok = bool((os.environ.get("GROQ_API_KEY") or DEFAULT_GROQ_KEY).strip())
    gemini_ok = bool((os.environ.get("GEMINI_API_KEY") or "").strip())
    ollama = check_ollama_status(base_url)
    provider = (
        "groq" if groq_ok
        else "gemini" if gemini_ok
        else "ollama" if ollama.get("online")
        else "local"
    )
    return {
        "provider": provider,
        "groq_configured": groq_ok,
        "gemini_configured": gemini_ok,
        "ollama": ollama,
    }


def _groq_chat(messages: list[dict[str, str]], model: str = DEFAULT_GROQ_MODEL, temperature: float = 0.0) -> str:
    api_key = (os.environ.get("GROQ_API_KEY") or DEFAULT_GROQ_KEY).strip()
    body = json.dumps(
        {
            "model": model or DEFAULT_GROQ_MODEL,
            "messages": messages,
            "temperature": temperature,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.groq.com/openai/v1/chat/completions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "VolumetriaFiscalEmpresa Demo/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL | re.IGNORECASE).strip()
    return content


def _gemini_chat(messages: list[dict[str, str]], model: str = DEFAULT_GEMINI_MODEL, temperature: float = 0.0) -> str:
    api_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    sys_parts = [m["content"] for m in messages if m.get("role") == "system"]
    contents = []
    for m in messages:
        if m.get("role") == "system":
            continue
        role = "model" if m.get("role") == "assistant" else "user"
        contents.append({"role": role, "parts": [{"text": m.get("content", "")}]})
    payload: dict[str, Any] = {
        "contents": contents,
        "generationConfig": {"temperature": temperature},
    }
    if sys_parts:
        payload["systemInstruction"] = {"parts": [{"text": "\n\n".join(sys_parts)}]}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model or DEFAULT_GEMINI_MODEL}:generateContent?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    cands = data.get("candidates") or []
    if not cands:
        return ""
    parts = ((cands[0].get("content") or {}).get("parts") or [])
    return "\n".join(p.get("text", "") for p in parts).strip()


def _ollama_chat(
    messages: list[dict[str, str]],
    model: str,
    base_url: str = DEFAULT_OLLAMA_URL,
    temperature: float = 0.0,
    timeout: int = 90,
) -> str:
    url = f"{base_url.rstrip('/')}/api/chat"
    body = json.dumps(
        {
            "model": model,
            "messages": messages,
            "stream": False,
            "options": {"temperature": temperature},
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return (data.get("message") or {}).get("content", "").strip()


def _build_duckdb_from_state(snapshot: dict[str, Any]) -> tuple[duckdb.DuckDBPyConnection, dict[str, int]]:
    con = duckdb.connect(":memory:")
    pe = snapshot.get("portas_entrada") or {}
    central_gts = pe.get("central_gts") or []
    cte_gt = next((g for g in central_gts if g.get("id") == "02_cte_central_xml"), {})
    nfe_gt = next((g for g in central_gts if g.get("id") == "01_nfe_central_xml"), {})

    base_pendentes = list(snapshot.get("documentos") or [])
    if nfe_gt.get("disponivel") and nfe_gt.get("rows"):
        hoje_comp = f"{date.today().month:02d}{date.today().year % 100:02d}"
        for r in nfe_gt.get("rows") or []:
            doc_txt = str(r.get("documento") or "").strip()
            parc_txt = str(r.get("parceiro") or "").strip()
            fil_raw = str(r.get("filial") or "Central XML").strip().replace(" ", "_")
            base_pendentes.append({
                "filial": fil_raw,
                "tipo": "Mercadorias",
                "subpasta": "Central XML • Operacional 02",
                "documento": f"{doc_txt} — {parc_txt}".strip(" —") if parc_txt else doc_txt,
                "caminho": str(nfe_gt.get("caminho") or ""),
                "competencia": hoje_comp,
                "data_modificacao": str(r.get("data") or nfe_gt.get("atualizado_em") or ""),
            })

    datasets: dict[str, list[dict[str, Any]]] = {
        "documentos_pendentes": base_pendentes,
        "documentos_registrados": snapshot.get("documentos_registrados") or [],
        "documentos_divergentes": snapshot.get("documentos_divergentes") or [],
        "cambio": snapshot.get("cambio") or [],
        "dce": snapshot.get("dce") or [],
        "apuracoes": snapshot.get("apuracoes") or [],
        "correcoes": (pe.get("correcoes") or {}).get("rows") or [],
        "extratos": (pe.get("extratos") or {}).get("rows") or [],
        "importacao_notas": (pe.get("importacao_notas") or {}).get("rows") or [],
        "cte_central_xml": cte_gt.get("rows") or [],
    }

    counts: dict[str, int] = {}
    for table_name, records in datasets.items():
        if records:
            df = pd.DataFrame(records)
            con.register(f"_tmp_{table_name}", df)
            con.execute(f'CREATE TABLE "{table_name}" AS SELECT * FROM "_tmp_{table_name}"')
            con.unregister(f"_tmp_{table_name}")
            counts[table_name] = len(records)
        else:
            con.execute(f'CREATE TABLE "{table_name}" (vazio VARCHAR)')
            con.execute(f'DELETE FROM "{table_name}"')
            counts[table_name] = 0

    return con, counts


def _introspect_schema(con: duckdb.DuckDBPyConnection, counts: dict[str, int]) -> str:
    rows = con.execute(
        """
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'main'
        ORDER BY table_name, ordinal_position
        """
    ).fetchall()
    by_table: dict[str, list[str]] = {}
    for tbl, col, dtype in rows:
        by_table.setdefault(tbl, []).append(f"{col} ({dtype})")

    desc_map = {
        "documentos_pendentes": "Documentos pendentes de registro/lançamento na competência atual.",
        "documentos_registrados": "Documentos já lançados/registrados (OK / pasta Registradas). Contém títulos, serviços e mercadorias.",
        "documentos_divergentes": "Documentos pendentes em pasta de competência diferente da atual.",
        "correcoes": "Planilha de correções fiscais (CC-e, relançamento, ajuste fiscal, complementar). Status: 'PENDENTE' ou 'REALIZADO'.",
        "extratos": "Controle de baixa de extratos de importação (DI). Status: 'OK', 'ERRO', 'PENDENTE'.",
        "importacao_notas": "Notas de importação classificadas (sem duplicatas). Categorias: 'Processo Courier', 'Processo Formal', 'Complementares'.",
        "cte_central_xml": "CT-es da Central XML (Operacional 02).",
        "cambio": "Processos de câmbio por etapa.",
        "dce": "Arquivos PDF de DC-e com status 'OK', 'ERRO' ou 'A FAZER'.",
        "apuracoes": "Processos de apuração fiscal por etapa.",
    }

    lines = [
        "Tabelas disponíveis no DuckDB (somente leitura):",
        "",
        "REGRAS IMPORTANTES DO DOMÍNIO EMPRESA DEMO:",
        "1. competencia nos documentos usa formato MMAA de 4 dígitos: ex. '1226' = Dezembro/2026, '1126' = Novembro/2026, '1026' = Outubro/2026.",
        "2. filial em documentos_pendentes/registrados/divergentes/correcoes usa 'FILIAL_01', 'FILIAL_02', 'FILIAL_03', 'FILIAL_05', 'FILIAL_06', 'FILIAL_07', 'FILIAL_08', 'FILIAL_09', 'FILIAL_10' (com underscore!). Já em importacao_notas usa '01', '02', '03'.",
        "3. tipo em documentos_* usa EXATAMENTE: 'Títulos', 'Serviços', 'Mercadorias' (com acento!).",
        "4. Nomes de fornecedores/clientes ficam dentro da coluna `documento` (ex: 'OK - TI031126A - JPCR - Fornecedor Exemplo SAUDE - BOLETO - NOV 2026.pdf').",
        "5. Como o usuário pode escrever com espaço ('Fornecedor Exemplo') e o arquivo sem espaço ('Fornecedor Exemplo'), SEMPRE busque texto usando: (LOWER(documento) LIKE '%termo%' OR REPLACE(LOWER(documento), ' ', '') LIKE '%termojunto%').",
        "6. data_modificacao e data_retorno são strings no formato 'DD/MM/YYYY HH:MM' ou 'YYYY-MM-DD'. Para 'lançados hoje' / 'feitos hoje', use data_modificacao LIKE '" + date.today().strftime("%d/%m/%Y") + "%'.",
        "7. Quando o usuário perguntar 'pendências do dia' ou 'pendências atuais' sem especificar 'modificados hoje', ele quer TODOS os registros de documentos_pendentes (que já representam o saldo pendente do dia no painel).",
        "8. IMPORTANTE: Se a pergunta mencionar 'apuração', 'apuração fiscal' ou nomes de etapas da apuração ('inclusão do título', 'inclusão da guia', 'agendamento financeiro', 'aguardando comprovante', 'finalizado', 'arquivos auxiliares'), consulte a tabela `apuracoes` (filtrando `etapa`), e NÃO `documentos_pendentes`, mesmo que apareçam as palavras 'pendentes' ou 'título'.",
        "",
    ]
    for tbl, cols in by_table.items():
        cnt = counts.get(tbl, 0)
        lines.append(f"- {tbl} [{cnt} linhas] — {desc_map.get(tbl, '')}")
        lines.append(f"  Colunas: {', '.join(cols)}")
        if cnt > 0:
            try:
                sample = con.execute(f'SELECT * FROM "{tbl}" LIMIT 2').fetchall()
                col_names = [c.split(" (")[0] for c in cols]
                sample_dicts = [dict(zip(col_names, r)) for r in sample]
                lines.append(f"  Exemplo: {json.dumps(sample_dicts, ensure_ascii=False, default=str)[:380]}")
            except Exception:
                pass
    return "\n".join(lines)


def _extract_sql(raw: str) -> str:
    txt = (raw or "").strip()
    m = re.search(r"```(?:sql)?\s*(.*?)```", txt, flags=re.IGNORECASE | re.DOTALL)
    if m:
        txt = m.group(1).strip()
    return txt.rstrip(";").strip()


def validate_readonly_sql(sql: str) -> str | None:
    clean = (sql or "").strip()
    if not clean:
        return "Query SQL vazia."
    if not re.match(r"^(SELECT|WITH)\b", clean, flags=re.IGNORECASE):
        return "Apenas consultas SELECT / WITH são permitidas."
    if _FORBIDDEN_SQL_RE.search(clean):
        return "Comando SQL não permitido (somente leitura)."
    if ";" in clean.rstrip(";"):
        return "Múltiplas instruções SQL não são permitidas."
    return None


def execute_readonly_sql(con: duckdb.DuckDBPyConnection, sql: str, max_rows: int = 200) -> SqlExecutionResult:
    err = validate_readonly_sql(sql)
    if err:
        return SqlExecutionResult(success=False, error=err)
    try:
        cur = con.execute(sql)
        cols = [d[0] for d in (cur.description or [])]
        fetched = cur.fetchmany(max_rows)
        rows = [[("" if v is None else v) for v in r] for r in fetched]
        return SqlExecutionResult(success=True, columns=cols, rows=rows)
    except Exception as exc:
        return SqlExecutionResult(success=False, error=str(exc))


def run_sql_direct(snapshot: dict[str, Any], sql: str) -> dict[str, Any]:
    con, counts = _build_duckdb_from_state(snapshot)
    try:
        clean_sql = _extract_sql(sql)
        res = execute_readonly_sql(con, clean_sql)
        return {
            "ok": res.success,
            "sql": clean_sql,
            "columns": res.columns,
            "rows": res.rows,
            "row_count": res.row_count,
            "counts": counts,
            "error": res.error,
        }
    finally:
        con.close()


# ---------------------------------------------------------------------------
# Motor Local Avançado PT-BR -> DuckDB SQL
# ---------------------------------------------------------------------------

def _detect_competencia_e_ano(q_norm: str) -> tuple[str | None, str, bool]:
    hoje = date.today()
    ano_atual = str(hoje.year)
    m_ano_explicito = re.search(r"\b(20\d{2})\b", q_norm)
    ano_ref = m_ano_explicito.group(1) if m_ano_explicito else ano_atual
    ano_inteiro = bool(re.search(r"\b(no|neste|nesse|deste|desse|do)\s+ano\b|\bano\s+(inteiro|todo)\b", q_norm))

    if re.search(r"\bmes\s+passado\b|\bcompetencia\s+anterior\b", q_norm):
        m_ant = 12 if hoje.month == 1 else hoje.month - 1
        a_ant = hoje.year - 1 if hoje.month == 1 else hoje.year
        return f"{m_ant:02d}{a_ant % 100:02d}", str(a_ant), False

    if re.search(r"\bano\s+passado\b", q_norm):
        return None, str(hoje.year - 1), True

    m_comp4 = re.search(r"\b(0[1-9]|1[0-2])(\d{2})\b", q_norm)
    if m_comp4:
        return f"{m_comp4.group(1)}{m_comp4.group(2)}", f"20{m_comp4.group(2)}", False

    m_slash = re.search(r"\b(0?[1-9]|1[0-2])[./-](20\d{2}|\d{2})\b", q_norm)
    if m_slash:
        mes = int(m_slash.group(1))
        ano_raw = m_slash.group(2)
        ano4 = ano_raw if len(ano_raw) == 4 else f"20{ano_raw}"
        return f"{mes:02d}{ano4[-2:]}", ano4, False

    m_mes_num = re.search(r"\bmes\s+(0?[1-9]|1[0-2])\b", q_norm)
    if m_mes_num:
        mes = int(m_mes_num.group(1))
        return f"{mes:02d}{ano_ref[-2:]}", ano_ref, False

    for nome_mes, mes_num in _MESES_PT.items():
        if re.search(rf"\b{nome_mes}\b", q_norm):
            return f"{mes_num:02d}{ano_ref[-2:]}", ano_ref, False

    if m_ano_explicito:
        ano_inteiro = True

    return None, ano_ref, ano_inteiro


def _detect_filial(q_norm: str) -> str | None:
    m_gb = re.search(r"\bgb[_\s-]?0?([1-9])\b", q_norm)
    if m_gb:
        return f"GB_0{m_gb.group(1)}"
    for emp in ("filial_07", "filial_08", "filial_09", "filial_10"):
        if re.search(rf"\b{emp}\b", q_norm):
            return emp.upper()
    return None


def _extract_keywords(q_norm: str) -> list[str]:
    cleaned = re.sub(r"\bmes\s+\d{1,2}\b", " ", q_norm)
    cleaned = re.sub(r"\b\d{1,2}[./-]\d{2,4}\b", " ", cleaned)
    tokens = re.findall(r"[a-z0-9_-]{2,}", cleaned)
    kws: list[str] = []
    for tok in tokens:
        if tok in _STOPWORDS_PT or tok in _MESES_PT:
            continue
        if tok.isdigit() and len(tok) <= 4:
            continue
        if len(tok) == 2 and not tok.isalnum():
            continue
        kws.append(tok)
    return kws


def _esc_sql_lit(val: str) -> str:
    return val.replace("'", "''")


def _detect_table(q_norm: str) -> tuple[str, bool]:
    if any(w in q_norm for w in ("lancei", "lancou", "lancamos", "lancado", "lancados", "lancament", "registrad", "baixad")):
        return "documentos_registrados", True
    if "divergent" in q_norm:
        return "documentos_divergentes", True
    if "correc" in q_norm or "cc-e" in q_norm or "cce" in q_norm or "ajuste" in q_norm:
        return "correcoes", True
    if "extrato" in q_norm or "dai" in q_norm:
        return "extratos", True
    if "importa" in q_norm or "courier" in q_norm or "currier" in q_norm or "formal" in q_norm or "complementar" in q_norm:
        return "importacao_notas", True
    if "cambio" in q_norm:
        return "cambio", True
    if "dce" in q_norm or "dc-e" in q_norm:
        return "dce", True
    if "apurac" in q_norm or "inclusao do titulo" in q_norm or "inclusao da guia" in q_norm or "agendamento financeiro" in q_norm or "aguardando comprovante" in q_norm:
        return "apuracoes", True
    if "cte" in q_norm or "ct-e" in q_norm:
        return "cte_central_xml", True
    if "pendent" in q_norm or "registrar" in q_norm:
        return "documentos_pendentes", True
    return "documentos_pendentes", False


def _query_table_local(
    con: duckdb.DuckDBPyConnection,
    table: str,
    q_norm: str,
    comp_detectada: str | None,
    ano_detectado: str,
    ano_inteiro: bool,
    filial: str | None,
    keywords: list[str],
) -> tuple[int, str, SqlExecutionResult, str, str]:
    cols_info = con.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='main' AND table_name=?",
        [table],
    ).fetchall()
    table_cols = {c[0] for c in cols_info}
    if "vazio" in table_cols:
        return 0, f'SELECT COUNT(*) AS total FROM "{table}"', SqlExecutionResult(True, ["total"], [[0]]), "", ""

    where_parts: list[str] = []
    if filial and "filial" in table_cols:
        fil_clean = filial.replace("_", " ")
        where_parts.append(f"(UPPER(filial) = '{_esc_sql_lit(filial)}' OR UPPER(filial) = '{_esc_sql_lit(fil_clean)}')")

    if comp_detectada and "competencia" in table_cols:
        where_parts.append(f"competencia = '{_esc_sql_lit(comp_detectada)}'")

    if re.search(r"\bhoje\b", q_norm) and "data_modificacao" in table_cols:
        hoje_str = date.today().strftime("%d/%m/%Y")
        where_parts.append(f"data_modificacao LIKE '{hoje_str}%'")

    if table in ("documentos_pendentes", "documentos_registrados", "documentos_divergentes") and "tipo" in table_cols:
        if "titulo" in q_norm:
            where_parts.append("tipo = 'Títulos'")
        elif "servic" in q_norm:
            where_parts.append("tipo = 'Serviços'")
        elif "mercadoria" in q_norm:
            where_parts.append("tipo = 'Mercadorias'")

    if table == "correcoes":
        if "pendent" in q_norm:
            where_parts.append("status = 'PENDENTE'")
        elif "realizad" in q_norm:
            where_parts.append("status = 'REALIZADO'")

    if table == "importacao_notas":
        if "courier" in q_norm or "currier" in q_norm:
            where_parts.append("categoria = 'Processo Courier'")
        elif "formal" in q_norm:
            where_parts.append("categoria = 'Processo Formal'")
        elif "complementar" in q_norm:
            where_parts.append("categoria = 'Complementares'")

    if table == "extratos":
        if "pendent" in q_norm:
            where_parts.append("status = 'PENDENTE'")
        elif "erro" in q_norm:
            where_parts.append("status = 'ERRO'")
        elif re.search(r"\bok\b", q_norm):
            where_parts.append("status = 'OK'")

    text_cols = [
        c for c in (
            "documento", "observacao", "tipo_correcao", "desc_despesa", "processo",
            "nome_arquivo", "nome_pasta_processo", "processo_apuracao", "subpasta", "parceiro", "etapa",
        )
        if c in table_cols
    ]
    if keywords and text_cols:
        per_kw = [
            "(" + " OR ".join(f"LOWER(CAST({c} AS VARCHAR)) LIKE '%{_esc_sql_lit(kw)}%'" for c in text_cols) + ")"
            for kw in keywords
        ]
        all_kw_clause = "(" + " AND ".join(per_kw) + ")"
        if len(keywords) >= 2:
            joined_kw = "".join(keywords)
            joined_clause = "(" + " OR ".join(
                f"REPLACE(LOWER(CAST({c} AS VARCHAR)), ' ', '') LIKE '%{_esc_sql_lit(joined_kw)}%'"
                for c in text_cols
            ) + ")"
            where_parts.append(f"({all_kw_clause} OR {joined_clause})")
        else:
            where_parts.append(all_kw_clause)

    where_sql = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
    total_cnt = con.execute(f'SELECT COUNT(*) FROM "{table}" {where_sql}').fetchone()[0]

    # Verifica se usuário pediu agrupamento ("por filial", "por mes", "por tipo", "ranking")
    group_col = None
    if re.search(r"\bpor\s+filial\b|\bpor\s+empresa\b", q_norm) and "filial" in table_cols:
        group_col = "filial"
    elif re.search(r"\bpor\s+mes\b|\bpor\s+competencia\b", q_norm) and "competencia" in table_cols:
        group_col = "competencia"
    elif re.search(r"\bpor\s+tipo\b", q_norm):
        group_col = "tipo_correcao" if "tipo_correcao" in table_cols else ("tipo" if "tipo" in table_cols else None)
    elif re.search(r"\bpor\s+status\b", q_norm) and "status" in table_cols:
        group_col = "status"
    elif re.search(r"\bpor\s+categoria\b", q_norm) and "categoria" in table_cols:
        group_col = "categoria"

    if group_col:
        val_expr = ", ROUND(COALESCE(SUM(CAST(valor AS DOUBLE)), 0), 2) AS valor_total" if "valor" in table_cols else ""
        sql = f'SELECT {group_col}, COUNT(*) AS quantidade{val_expr} FROM "{table}" {where_sql} GROUP BY {group_col} ORDER BY quantidade DESC LIMIT 50'
    else:
        preferred = [
            c for c in (
                "filial", "tipo", "competencia", "categoria", "tipo_correcao", "status",
                "processo", "documento", "nf", "desc_despesa", "valor", "data_modificacao",
                "data_proc", "data_retorno", "nome_arquivo", "etapa", "processo_apuracao",
            )
            if c in table_cols
        ]
        sel_cols = ", ".join(preferred[:7]) if preferred else "*"
        sql = f'SELECT {sel_cols} FROM "{table}" {where_sql} LIMIT 100'

    res = execute_readonly_sql(con, sql, max_rows=100)

    extra_sum = ""
    if "valor" in table_cols and total_cnt > 0:
        sum_val = con.execute(f'SELECT COALESCE(SUM(CAST(valor AS DOUBLE)), 0) FROM "{table}" {where_sql}').fetchone()[0]
        if sum_val:
            fmt_val = f"R$ {sum_val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
            extra_sum = f" (valor total: {fmt_val})"

    resumo_filial = ""
    if "filial" in table_cols and total_cnt > 0 and group_col != "filial":
        grp = con.execute(f'SELECT filial, COUNT(*) AS qtd FROM "{table}" {where_sql} GROUP BY filial ORDER BY qtd DESC LIMIT 10').fetchall()
        if grp:
            resumo_filial = "\nPor filial: " + ", ".join(f"{g[0]}: {g[1]}" for g in grp) + "."

    return total_cnt, sql, res, extra_sum, resumo_filial


def _run_local_nlu_sql(
    snapshot: dict[str, Any],
    question: str,
    registrados_loader: Callable[[str, str], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    q_norm = _norm_ascii(question)
    comp_detectada, ano_detectado, ano_inteiro = _detect_competencia_e_ano(q_norm)
    filial = _detect_filial(q_norm)
    keywords = _extract_keywords(q_norm)
    table, table_explicit = _detect_table(q_norm)

    working_snap = dict(snapshot)
    if registrados_loader is not None and (table == "documentos_registrados" or (not table_explicit and keywords)):
        atuais = working_snap.get("documentos_registrados") or []
        if ano_inteiro:
            extra_regs = registrados_loader("", ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs
        elif comp_detectada and not any(str(r.get("competencia", "")) == comp_detectada for r in atuais):
            extra_regs = registrados_loader(comp_detectada, ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs

    con, counts = _build_duckdb_from_state(working_snap)
    try:
        total_cnt, sql, res, extra_sum, resumo_filial = _query_table_local(
            con, table, q_norm, comp_detectada, ano_detectado, ano_inteiro, filial, keywords
        )

        # Se usuário não especificou tabela e não achou nada na tabela padrão, tenta nas demais tabelas!
        if total_cnt == 0 and not table_explicit and keywords:
            for alt_tbl in ("documentos_registrados", "correcoes", "importacao_notas", "extratos", "documentos_divergentes", "cambio", "dce", "apuracoes"):
                if alt_tbl == table or counts.get(alt_tbl, 0) == 0:
                    c2, s2, r2, e2, rf2 = _query_table_local(
                        con, alt_tbl, q_norm, comp_detectada, ano_detectado, ano_inteiro, filial, keywords
                    )
                    if c2 > 0:
                        table, total_cnt, sql, res, extra_sum, resumo_filial = alt_tbl, c2, s2, r2, e2, rf2
                        break

        comp_info = f" na competência {comp_detectada}" if comp_detectada else (f" no ano {ano_detectado}" if ano_inteiro else "")
        kw_info = f" com filtro '{', '.join(keywords)}'" if keywords else ""
        analysis = f"Encontrei {total_cnt} registro(s) em {table}{comp_info}{kw_info}{extra_sum}.{resumo_filial}"

        return {
            "ok": True,
            "mode": "local",
            "model": "Motor Local DuckDB",
            "question": question,
            "sql": sql,
            "columns": res.columns,
            "rows": res.rows,
            "row_count": total_cnt,
            "analysis": analysis,
        }
    finally:
        con.close()


def _call_llm_provider(provider: str, messages: list[dict[str, str]], model: str, base_url: str, temperature: float) -> str:
    if provider == "groq":
        return _groq_chat(messages, model=model or DEFAULT_GROQ_MODEL, temperature=temperature)
    if provider == "gemini":
        return _gemini_chat(messages, model=model or DEFAULT_GEMINI_MODEL, temperature=temperature)
    return _ollama_chat(messages, model=model or DEFAULT_OLLAMA_MODEL, base_url=base_url, temperature=temperature)


# ---------------------------------------------------------------------------
# Integração SQL Server Protheus (view_SA2_Fornecedor & view_SE2_Contas_Pagar)
# Baseado em lançamentos_anteriores.sql
# ---------------------------------------------------------------------------
_PROTHEUS_STOPWORDS = {
    "protheus", "se2", "sa2", "view", "fornecedor", "fornecedores", "anterior",
    "anteriores", "lancamento", "lancamentos", "historico", "historicos",
    "cnpj", "cpf", "razao", "social", "codigo", "loja", "titulo", "titulos",
    "conta", "contas", "pagar", "emissao", "vencimento", "natureza", "ccusto",
    "centro", "custo", "rateio", "buscar", "procurar", "listar", "liste",
    "mostre", "mostrar", "ver", "quais", "qual", "quantos", "quantas",
    "da", "de", "do", "das", "dos", "na", "no", "em", "para", "com", "por",
    "empresa", "filial", "mes", "ano", "dados", "cadastro", "consulta",
}


def _get_protheus_conn_str() -> str | None:
    """Obtém string de conexão ODBC para o SQL Server do Protheus."""
    cfg = {
        "SQL_SERVER": os.environ.get("SQL_SERVER", "").strip(),
        "SQL_DATABASE": os.environ.get("SQL_DATABASE", "").strip(),
        "SQL_USER": os.environ.get("SQL_USER", "").strip(),
        "SQL_PASSWORD": os.environ.get("SQL_PASSWORD", "").strip(),
    }
    if not all(cfg.values()):
        try:
            from dotenv import dotenv_values
            base_dir = Path(__file__).resolve().parent
            for env_path in (base_dir / ".env", base_dir.parent / "rateio" / ".env"):
                if env_path.exists():
                    vals = dotenv_values(env_path)
                    for k in cfg:
                        if not cfg[k] and vals.get(k):
                            cfg[k] = str(vals[k]).strip()
        except Exception:
            pass
    if not all(cfg.values()):
        return None
    return (
        "DRIVER={ODBC Driver 18 for SQL Server};"
        f"SERVER={cfg['SQL_SERVER']};"
        f"DATABASE={cfg['SQL_DATABASE']};"
        f"UID={cfg['SQL_USER']};"
        f"PWD={cfg['SQL_PASSWORD']};"
        "TrustServerCertificate=yes;"
    )


def _query_protheus(sql: str, params: tuple[Any, ...] = (), timeout: int = 8) -> tuple[list[str], list[list[Any]]] | tuple[None, None]:
    """Executa uma consulta SELECT somente leitura no SQL Server do Protheus."""
    conn_str = _get_protheus_conn_str()
    if not conn_str:
        return None, None
    try:
        import pyodbc
    except Exception:
        return None, None
    try:
        with pyodbc.connect(conn_str, timeout=timeout) as conn:
            conn.timeout = timeout
            cur = conn.cursor()
            cur.execute(sql, params)
            cols = [d[0] for d in (cur.description or [])]
            raw_rows = cur.fetchall()
            rows: list[list[Any]] = []
            for r in raw_rows:
                row_vals = []
                for v in r:
                    if isinstance(v, str):
                        row_vals.append(v.strip())
                    elif hasattr(v, "strftime"):
                        row_vals.append(v.strftime("%d/%m/%y"))
                    else:
                        row_vals.append(v)
                rows.append(row_vals)
            return cols, rows
    except Exception:
        return None, None


def _search_protheus_se2_by_value(target_val: float, limit: int = 30) -> list[dict[str, Any]]:
    """Busca títulos na view_SE2_Contas_Pagar do Protheus pelo valor exato (tolerância 0.015)."""
    sql = (
        f"SELECT TOP {int(limit)} "
        "E2_EMPRESA, E2_FILIAL, E2_PREFIXO, E2_NUM, E2_TIPO, "
        "E2_NATUREZ, E2_XDESNAT, E2_FORNECE, E2_LOJA, E2_NOMFOR, "
        "FORMAT(CONVERT(date, E2_EMISSAO, 112), 'dd/MM/yy', 'pt-BR') AS Emissao, "
        "FORMAT(CONVERT(date, E2_VENCTO, 112), 'dd/MM/yy', 'pt-BR') AS Vencimento, "
        "CAST(E2_VALOR AS DECIMAL(15,2)) AS E2_VALOR, "
        "E2_HIST, E2_RATEIO, E2_CCUSTO, E2_XPGTO "
        "FROM view_SE2_Contas_Pagar "
        "WHERE E2_EMPRESA = '01' "
        "AND ABS(CAST(E2_VALOR AS DECIMAL(15,2)) - ?) <= 0.015 "
        "ORDER BY E2_EMISSAO DESC"
    )
    cols, rows = _query_protheus(sql, (round(float(target_val), 2),), timeout=8)
    if not rows or not cols:
        return []
    out: list[dict[str, Any]] = []
    for r in rows:
        rec = dict(zip(cols, r))
        emp = rec.get("E2_EMPRESA") or "01"
        fil = rec.get("E2_FILIAL") or "-"
        pref = rec.get("E2_PREFIXO") or ""
        tipo = rec.get("E2_TIPO") or ""
        num = rec.get("E2_NUM") or ""
        forn_cod = rec.get("E2_FORNECE") or ""
        nomfor = rec.get("E2_NOMFOR") or ""
        emis = rec.get("Emissao") or "-"
        vencto = rec.get("Vencimento") or "-"
        nat = rec.get("E2_NATUREZ") or "-"
        desnat = rec.get("E2_XDESNAT") or ""
        hist = rec.get("E2_HIST") or ""
        nat_lbl = f"{nat} ({desnat})" if desnat else str(nat)
        out.append({
            "origem": "Protheus (SE2)",
            "filial": f"EMP {emp} / FIL {fil}",
            "tipo": f"{pref}-{tipo}".strip("-") or "SE2",
            "arquivo": f"{num} • {nomfor} (Cód {forn_cod})".strip(),
            "contexto": f"Emissão: {emis} | Vencto: {vencto} | Nat: {nat_lbl}" + (f" | Hist: {hist}" if hist else ""),
            "competencia": emis,
        })
    return out


def _extract_title_number(question: str) -> str | None:
    """Extrai número de título (ex.: TIT000123, 000109785) para busca direta no Protheus (E2_NUM) e painel."""
    q = (question or "").strip()
    q_norm = _norm_ascii(q)
    # Não confundir com CNPJ/CPF (11 ou 14 dígitos) ou código de fornecedor
    if re.search(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}", q):
        return None
    if re.search(r"\b(fornecedor|fornecedores|sa2|cnpj|cpf|e2_fornece)\b", q_norm) and not re.search(r"\b(e2_num|numero\s+do\s+titulo)\b", q_norm):
        return None
    # 1. Menção explícita: "titulo 000109785", "e2_num TIT000123", "numero do titulo 12345"
    m_exp = re.search(
        r"\b(?:e2_num|num(?:ero)?\s+(?:do\s+)?titulo|n[°º]?\s*(?:do\s+)?titulo|titulo\s*(?:n[°º]?)?)\s*[:#]?\s*([A-Za-z0-9\-]{4,20})\b",
        q_norm,
    )
    if m_exp:
        cand = m_exp.group(1).strip().upper()
        if any(ch.isdigit() for ch in cand) and cand not in ("MES", "ANO"):
            return cand
    # 2. Código alfanumérico típico de título (ex.: TIT000123, TIT000124, NF12345) — >= 4 dígitos
    m_alpha = re.search(r"\b([A-Za-z]{1,4}\d{4,}[A-Za-z0-9]{0,4})\b", q)
    if m_alpha:
        return m_alpha.group(1).strip().upper()
    # 3. Número puro de 5 a 10 dígitos (ex.: 000109785, 109785)
    m_num = re.search(r"\b(\d{5,10})\b", q_norm)
    if m_num:
        return m_num.group(1).strip()
    return None


def _search_by_title_number(
    snapshot: dict[str, Any],
    question: str,
    title_num: str,
    registrados_loader: Callable[[str, str], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Busca um título pelo número (E2_NUM) no Protheus (view_SE2_Contas_Pagar) e nos arquivos do painel."""
    t_upper = title_num.upper()
    t_lower = title_num.lower()

    # 1. Busca no Protheus (todas as empresas, pois títulos como TIT000123 podem estar em empresa 01, 04, etc.)
    sql_se2 = (
        "SELECT TOP 50 "
        "E2_EMPRESA, E2_FILIAL, E2_PREFIXO, E2_NUM, E2_TIPO, "
        "E2_NATUREZ, E2_XDESNAT, E2_FORNECE, E2_LOJA, E2_NOMFOR, "
        "FORMAT(CONVERT(date, E2_EMISSAO, 112), 'dd/MM/yy', 'pt-BR') AS [Emissão], "
        "FORMAT(CONVERT(date, E2_VENCTO, 112), 'dd/MM/yy', 'pt-BR') AS [Vencimento], "
        "CAST(E2_VALOR AS DECIMAL(15,2)) AS [E2_VALOR], "
        "E2_HIST, E2_RATEIO, E2_CCUSTO, E2_XPGTO "
        "FROM view_SE2_Contas_Pagar "
        "WHERE UPPER(E2_NUM) LIKE ? "
        "ORDER BY E2_EMPRESA ASC, E2_EMISSAO DESC"
    )
    cols, rows = _query_protheus(sql_se2, (f"%{t_upper}%",), timeout=10)

    # 2. Busca também nos documentos locais do painel (Pendentes, Registrados, Divergentes)
    working_snap = dict(snapshot)
    if registrados_loader is not None and not working_snap.get("documentos_registrados"):
        extra_regs = registrados_loader("", "")
        if extra_regs:
            working_snap["documentos_registrados"] = extra_regs

    local_matches: list[list[Any]] = []
    for origem_lbl, key in (
        ("Registrados", "documentos_registrados"),
        ("Pendentes", "documentos"),
        ("Divergentes", "documentos_divergentes"),
    ):
        for d in working_snap.get(key) or []:
            doc_str = str(d.get("documento") or "")
            if t_lower in doc_str.lower():
                local_matches.append([
                    origem_lbl,
                    d.get("filial") or "-",
                    d.get("tipo") or "-",
                    d.get("competencia") or "-",
                    doc_str,
                    d.get("data_modificacao") or "-",
                ])

    if rows:
        total_val = 0.0
        if cols and "E2_VALOR" in cols:
            idx_v = cols.index("E2_VALOR")
            for r in rows:
                try:
                    total_val += float(r[idx_v] or 0)
                except (TypeError, ValueError):
                    pass
        total_fmt = f"R$ {total_val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        local_note = f" Também encontrei **{len(local_matches)}** arquivo(s) no painel." if local_matches else ""
        return {
            "ok": True,
            "mode": "protheus_sql",
            "model": "Protheus SQL (SE2)",
            "question": question,
            "sql": sql_se2,
            "columns": cols,
            "rows": rows,
            "row_count": len(rows),
            "analysis": f"Encontrei **{len(rows)}** título(s) no Protheus (`view_SE2_Contas_Pagar`) para `{t_upper}`, somando **{total_fmt}**.{local_note}",
        }

    if local_matches:
        return {
            "ok": True,
            "mode": "local",
            "model": "Painel Fiscal (Local)",
            "question": question,
            "sql": f"-- Busca por título {t_upper} em Pendentes/Registrados/Divergentes",
            "columns": ["origem", "filial", "tipo", "competencia", "documento", "data_modificacao"],
            "rows": local_matches[:100],
            "row_count": len(local_matches),
            "analysis": f"Encontrei **{len(local_matches)}** documento(s) no painel com o número `{t_upper}`.",
        }

    return {
        "ok": True,
        "mode": "protheus_sql",
        "model": "Protheus SQL (SE2) + Painel",
        "question": question,
        "sql": sql_se2,
        "columns": cols or ["E2_NUM"],
        "rows": [],
        "row_count": 0,
        "analysis": f"Nenhum título encontrado com o número `{t_upper}` no Protheus (`view_SE2_Contas_Pagar`) nem no painel local.",
    }


def _detect_protheus_intent(question: str) -> bool:
    """Detecta se a pergunta pede consulta ao Protheus (lançamentos anteriores, fornecedor SA2/SE2, CNPJ)."""
    q_norm = _norm_ascii(question)
    digits_only = re.sub(r"\D", "", question)
    if re.search(r"\b\d{11,14}\b", digits_only) and re.search(r"\b(cnpj|cpf|fornecedor|protheus|sa2|se2|lancamento|titulo)\b", q_norm):
        return True
    if re.search(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}", question):
        return True
    return bool(re.search(
        r"\b(protheus|view_se2|view_sa2|se2|sa2|fornecedor|fornecedores|"
        r"lancamentos?\s+anteriores?|historico\s+de\s+lancamentos?|"
        r"e2_fornece|e2_hist|e2_naturez|e2_ccusto|e2_xpgto)\b",
        q_norm,
    ))


def _search_protheus_intent(question: str) -> dict[str, Any] | None:
    """Executa consultas baseadas em lançamentos_anteriores.sql (view_SA2_Fornecedor e view_SE2_Contas_Pagar)."""
    if not _get_protheus_conn_str():
        return None

    q_norm = _norm_ascii(question)
    # 1. Extrai CNPJ/CPF (11 ou 14 dígitos)
    cnpj_match = re.search(r"\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}", question)
    if not cnpj_match:
        cnpj_match = re.search(r"\b(\d{11}|\d{14})\b", re.sub(r"[.\-/]", "", question))
    cnpj_digits = re.sub(r"\D", "", cnpj_match.group(0)) if cnpj_match else ""

    # 2. Extrai código de fornecedor explícito (ex.: F00001)
    cod_forn_match = re.search(r"\b([A-Za-z]\d{5})\b", question)
    cod_forn = cod_forn_match.group(1).upper() if cod_forn_match else ""

    # 3. Extrai palavras-chave de busca (ex.: COMPANHIA ELETRICA, Fornecedor Exemplo)
    tokens = [
        t for t in re.findall(r"[a-z0-9]+", q_norm)
        if len(t) >= 3 and t not in _PROTHEUS_STOPWORDS and t != cnpj_digits and t != cod_forn.lower()
    ]
    # Remove tokens de filial / mês / ano
    filial_det = _detect_filial(q_norm)
    comp_det, ano_det, _ = _detect_competencia_e_ano(q_norm)
    tokens = [t for t in tokens if not re.match(r"^(gb_?0\d|202\d|\d{4})$", t)]

    fornecedor_info: dict[str, Any] | None = None
    # Se houver CNPJ ou pedido explícito de fornecedor/SA2, consulta view_SA2_Fornecedor
    if cnpj_digits or re.search(r"\b(fornecedor|fornecedores|sa2|cnpj|cpf)\b", q_norm):
        if cnpj_digits:
            sql_sa2 = (
                "SELECT TOP 10 Codigo, Loja, [Razao Social] AS RazaoSocial, [N Fantasia] AS Fantasia, "
                "[CNPJ/CPF] AS CNPJ_CPF, Municipio, Estado, Bloqueado "
                "FROM view_SA2_Fornecedor WHERE [CNPJ/CPF] = ?"
            )
            sa2_cols, sa2_rows = _query_protheus(sql_sa2, (cnpj_digits,))
        elif cod_forn:
            sql_sa2 = (
                "SELECT TOP 10 Codigo, Loja, [Razao Social] AS RazaoSocial, [N Fantasia] AS Fantasia, "
                "[CNPJ/CPF] AS CNPJ_CPF, Municipio, Estado, Bloqueado "
                "FROM view_SA2_Fornecedor WHERE Codigo = ?"
            )
            sa2_cols, sa2_rows = _query_protheus(sql_sa2, (cod_forn,))
        elif tokens:
            like_clauses = " AND ".join("([Razao Social] LIKE ? OR [N Fantasia] LIKE ?)" for _ in tokens[:3])
            sa2_params: list[Any] = []
            for t in tokens[:3]:
                pat = f"%{t.upper()}%"
                sa2_params.extend([pat, pat])
            sql_sa2 = (
                "SELECT TOP 10 Codigo, Loja, [Razao Social] AS RazaoSocial, [N Fantasia] AS Fantasia, "
                "[CNPJ/CPF] AS CNPJ_CPF, Municipio, Estado, Bloqueado "
                f"FROM view_SA2_Fornecedor WHERE {like_clauses}"
            )
            sa2_cols, sa2_rows = _query_protheus(sql_sa2, tuple(sa2_params))
        else:
            sa2_cols, sa2_rows = None, None

        if sa2_cols and sa2_rows:
            fornecedor_info = dict(zip(sa2_cols, sa2_rows[0]))
            if not cod_forn and fornecedor_info.get("Codigo"):
                cod_forn = str(fornecedor_info["Codigo"]).strip()
            # Se o usuário pediu apenas cadastro do fornecedor (sem mencionar lançamentos/títulos/SE2/histórico)
            only_sa2 = bool(re.search(r"\b(sa2|dados\s+do\s+fornecedor|cadastro|cnpj)\b", q_norm)) and not re.search(
                r"\b(se2|lancamento|lancamentos|titulo|titulos|anteriores|historico|contas\s+a?\s*pagar)\b",
                q_norm,
            )
            if only_sa2:
                return {
                    "ok": True,
                    "mode": "protheus_sql",
                    "model": "Protheus SQL (SA2)",
                    "question": question,
                    "sql": sql_sa2,
                    "columns": sa2_cols,
                    "rows": sa2_rows,
                    "row_count": len(sa2_rows),
                    "analysis": f"Encontrei **{len(sa2_rows)}** fornecedor(es) no Protheus (`view_SA2_Fornecedor`).",
                }

    # Consulta principal na view_SE2_Contas_Pagar (espelhando lançamentos_anteriores.sql)
    where_parts = ["E2_EMPRESA = '01'"]
    params: list[Any] = []

    if filial_det:
        fil_num = re.sub(r"\D", "", filial_det).zfill(2)
        if fil_num and fil_num != "00":
            where_parts.append("E2_FILIAL = ?")
            params.append(fil_num)

    if cod_forn:
        where_parts.append("E2_FORNECE = ?")
        params.append(cod_forn)
    elif tokens:
        for t in tokens[:3]:
            pat = f"%{t.upper()}%"
            where_parts.append("(UPPER(E2_NOMFOR) LIKE ? OR UPPER(E2_HIST) LIKE ? OR UPPER(E2_XDESNAT) LIKE ?)")
            params.extend([pat, pat, pat])

    if comp_det and len(comp_det) == 4:
        mm = comp_det[:2]
        yy = comp_det[2:]
        where_parts.append("CONVERT(varchar(6), E2_EMISSAO, 112) = ?")
        params.append(f"20{yy}{mm}")
    elif ano_det:
        where_parts.append("LEFT(CONVERT(varchar(8), E2_EMISSAO, 112), 4) = ?")
        params.append(ano_det)

    where_sql = " AND ".join(where_parts)
    sql_se2 = (
        "SELECT TOP 100 "
        "E2_EMPRESA, E2_FILIAL, E2_PREFIXO, E2_NUM, E2_TIPO, "
        "E2_NATUREZ, E2_XDESNAT, E2_FORNECE, E2_LOJA, E2_NOMFOR, "
        "FORMAT(CONVERT(date, E2_EMISSAO, 112), 'dd/MM/yy', 'pt-BR') AS [Emissão], "
        "FORMAT(CONVERT(date, E2_VENCTO, 112), 'dd/MM/yy', 'pt-BR') AS [Vencimento], "
        "CAST(E2_VALOR AS DECIMAL(15,2)) AS [E2_VALOR], "
        "E2_HIST, E2_RATEIO, E2_CCUSTO, E2_XPGTO "
        "FROM view_SE2_Contas_Pagar "
        f"WHERE {where_sql} "
        "ORDER BY E2_EMISSAO DESC"
    )
    cols, rows = _query_protheus(sql_se2, tuple(params), timeout=10)
    if cols is None or rows is None:
        return {
            "ok": False,
            "error": "Não foi possível consultar o SQL Server do Protheus (verifique conexão VPN/rede ou credenciais).",
        }

    total_val = 0.0
    if "E2_VALOR" in cols:
        idx_v = cols.index("E2_VALOR")
        for r in rows:
            try:
                total_val += float(r[idx_v] or 0)
            except (TypeError, ValueError):
                pass
    total_fmt = f"R$ {total_val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")

    prefix_forn = ""
    if fornecedor_info:
        prefix_forn = f"Fornecedor **{fornecedor_info.get('RazaoSocial')}** (Cód `{cod_forn}` • CNPJ `{fornecedor_info.get('CNPJ_CPF')}`): "

    if rows:
        analysis = f"{prefix_forn}Encontrei **{len(rows)}** lançamento(s) no Protheus (`view_SE2_Contas_Pagar`), somando **{total_fmt}**."
    else:
        analysis = f"{prefix_forn}Nenhum lançamento encontrado no Protheus (`view_SE2_Contas_Pagar`) para os filtros informados."

    return {
        "ok": True,
        "mode": "protheus_sql",
        "model": "Protheus SQL (SE2/SA2)",
        "question": question,
        "sql": sql_se2,
        "columns": cols,
        "rows": rows,
        "row_count": len(rows),
        "analysis": analysis,
    }


# Cache de texto extraído de arquivos (PDF/XML/Excel/TXT) por (caminho, mtime_ns, size)
_DOC_TEXT_CACHE: dict[str, tuple[tuple[int, int], str]] = {}
_DOC_TEXT_CACHE_LOCK = threading.Lock()
_MAX_DOC_TEXT_CACHE = 800


def _parse_money_target(question: str) -> tuple[float, list[str]] | None:
    """Extrai valor monetário de perguntas como 'procurar valor 1.250,00' ou 'R$ 59051.74'."""
    q_norm = _norm_ascii(question)
    has_val_intent = bool(re.search(r"\b(valor|r\$|rs|reais|custa|custou|pago|paguei|total|procurar|buscar|acha|ache|encontr|onde\s+tem|qual\s+nota|qual\s+documento|qual\s+titulo)\b", q_norm))
    if not has_val_intent and "r$" not in q_norm:
        return None

    # Evita confundir mês/ano (ex: "mes 11", "2026") com valor
    cleaned = re.sub(r"\bmes\s+\d{1,2}\b", " ", q_norm)
    cleaned = re.sub(r"\b20\d{2}\b", " ", cleaned)
    cleaned = re.sub(r"\bgb[_\s-]?\d{1,2}\b", " ", cleaned)

    matches = re.findall(r"(?:r\$\s*)?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})|\d+(?:[.,]\d{1,2})?)", cleaned)
    candidates: list[str] = []
    for m in matches:
        # Ignora inteiros curtos sem separador se não tiver R$ e parecer competência/dia
        if "." not in m and "," not in m and len(m) <= 2 and "r$" not in q_norm:
            continue
        candidates.append(m)
    if not candidates:
        return None

    raw_num = candidates[-1]
    # Converte para float (BR: 1.234,56 ou US: 1234.56)
    if "," in raw_num and "." in raw_num:
        if raw_num.rfind(",") > raw_num.rfind("."):
            num_str = raw_num.replace(".", "").replace(",", ".")
        else:
            num_str = raw_num.replace(",", "")
    elif "," in raw_num:
        parts = raw_num.split(",")
        if len(parts[-1]) == 3 and len(parts[0]) <= 3 and len(raw_num) > 4:
            num_str = raw_num.replace(",", "")
        else:
            num_str = raw_num.replace(",", ".")
    elif "." in raw_num:
        parts = raw_num.split(".")
        if len(parts[-1]) == 3 and len(parts[0]) <= 3 and len(raw_num) > 4:
            num_str = raw_num.replace(".", "")
        else:
            num_str = raw_num
    else:
        num_str = raw_num

    try:
        val = float(num_str)
    except ValueError:
        return None
    if val <= 0:
        return None

    # Gera todas as variantes de formatação (BR, US, sem milhar, 2 casas)
    us_2 = f"{val:.2f}"
    br_2 = f"{val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    br_plain = us_2.replace(".", ",")
    us_comma = f"{val:,.2f}"
    variants = list(dict.fromkeys([
        br_2,
        br_plain,
        us_2,
        us_comma,
        raw_num,
    ]))
    if val.is_integer():
        variants.append(str(int(val)))
    return val, variants


def _extract_file_text_cached(path_str: str) -> str:
    """Lê texto de PDF (pymupdf/pypdf), XML, XLSX/XLSM ou TXT/CSV/MSG com cache por mtime."""
    if not path_str:
        return ""
    p = Path(path_str)
    try:
        st = p.stat()
        if not p.is_file() or st.st_size > 25_000_000:
            return ""
        # Evita travar baixando arquivos OneDrive que estão apenas na nuvem
        attrs = getattr(st, "st_file_attributes", 0)
        if attrs & (0x00400000 | 0x00001000):
            return ""
        sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        return ""

    with _DOC_TEXT_CACHE_LOCK:
        cached = _DOC_TEXT_CACHE.get(path_str)
        if cached is not None and cached[0] == sig:
            return cached[1]

    suf = p.suffix.lower()
    text = ""
    try:
        if suf == ".pdf":
            try:
                import pymupdf  # type: ignore
                with pymupdf.open(p) as doc:
                    text = "\n".join(page.get_text("text") or "" for page in doc)
            except Exception:
                try:
                    import pypdf  # type: ignore
                    reader = pypdf.PdfReader(str(p))
                    text = "\n".join(page.extract_text() or "" for page in reader.pages)
                except Exception:
                    text = ""
        elif suf in {".xml", ".txt", ".csv", ".log", ".html", ".htm", ".json"}:
            text = p.read_text(encoding="utf-8", errors="ignore")
        elif suf in {".xlsx", ".xlsm"}:
            import openpyxl
            wb = openpyxl.load_workbook(p, read_only=True, data_only=True)
            chunks: list[str] = []
            try:
                for sname in wb.sheetnames[:8]:
                    ws = wb[sname]
                    for idx, row in enumerate(ws.iter_rows(values_only=True)):
                        if idx >= 2000:
                            break
                        vals = [str(v) for v in row[:25] if v is not None and str(v).strip()]
                        if vals:
                            chunks.append(" | ".join(vals))
            finally:
                wb.close()
            text = "\n".join(chunks)
        elif suf == ".msg":
            raw = p.read_bytes()
            text = raw.decode("utf-8", errors="ignore") + "\n" + raw.decode("latin-1", errors="ignore")
    except Exception:
        text = ""

    with _DOC_TEXT_CACHE_LOCK:
        if len(_DOC_TEXT_CACHE) >= _MAX_DOC_TEXT_CACHE:
            _DOC_TEXT_CACHE.pop(next(iter(_DOC_TEXT_CACHE)), None)
        _DOC_TEXT_CACHE[path_str] = (sig, text)
    return text


def _find_value_snippet(text: str, variants: list[str]) -> str | None:
    if not text:
        return None
    for v in variants:
        if len(v) < 3:
            continue
        idx = text.find(v)
        if idx != -1:
            start = max(0, idx - 35)
            end = min(len(text), idx + len(v) + 45)
            snippet = " ".join(text[start:end].split())
            return snippet
    return None


def search_value_everywhere(
    snapshot: dict[str, Any],
    question: str,
    target_val: float,
    variants: list[str],
    registrados_loader: Callable[[str, str], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Procura um valor monetário em tabelas em memória e dentro de PDFs, XMLs e planilhas."""
    q_norm = _norm_ascii(question)
    comp_detectada, ano_detectado, ano_inteiro = _detect_competencia_e_ano(q_norm)
    filial_filtro = _detect_filial(q_norm)

    working_snap = dict(snapshot)
    if registrados_loader is not None and (ano_inteiro or comp_detectada):
        atuais = working_snap.get("documentos_registrados") or []
        if ano_inteiro:
            extra_regs = registrados_loader("", ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs
        elif comp_detectada and not any(str(r.get("competencia", "")) == comp_detectada for r in atuais):
            extra_regs = registrados_loader(comp_detectada, ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs

    pe = working_snap.get("portas_entrada") or {}
    matches: list[dict[str, Any]] = []

    # 1. Busca em tabelas em memória que já têm coluna numérica 'valor' (ex.: importacao_notas)
    for r in (pe.get("importacao_notas") or {}).get("rows") or []:
        try:
            v = float(r.get("valor") or 0)
        except (TypeError, ValueError):
            v = 0.0
        if abs(v - target_val) <= 0.015:
            matches.append({
                "origem": "Importação",
                "filial": r.get("filial") or "-",
                "tipo": r.get("categoria") or "Importação",
                "arquivo": f"{r.get('processo', '')} ({r.get('desc_despesa', '')})".strip(),
                "contexto": f"Valor na planilha: R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", "."),
                "competencia": r.get("data_proc") or "-",
            })

    # 2. Monta lista de arquivos locais (PDF, XML, XLSX, etc.) de Pendentes, Registrados, Divergentes e DC-e
    file_jobs: list[tuple[str, dict[str, Any]]] = []
    for origem_lbl, key in (
        ("Pendentes", "documentos"),
        ("Registrados", "documentos_registrados"),
        ("Divergentes", "documentos_divergentes"),
    ):
        for d in working_snap.get(key) or []:
            if comp_detectada and str(d.get("competencia") or "") != comp_detectada:
                continue
            if filial_filtro and str(d.get("filial") or "").upper() != filial_filtro:
                continue
            c = str(d.get("caminho") or "").strip()
            if c:
                file_jobs.append((origem_lbl, d))

    for d in working_snap.get("dce") or []:
        c = str(d.get("caminho_completo") or "").strip()
        if c:
            file_jobs.append(("DC-e", {
                "filial": "-",
                "tipo": d.get("status") or "DC-e",
                "documento": d.get("nome_arquivo") or "",
                "caminho": c,
                "competencia": "-",
            }))

    # Deduplica por caminho para não ler o mesmo arquivo duas vezes
    seen_paths: set[str] = set()
    unique_jobs: list[tuple[str, dict[str, Any]]] = []
    for origem_lbl, d in file_jobs:
        cp = str(d.get("caminho") or "")
        if cp and cp not in seen_paths:
            seen_paths.add(cp)
            unique_jobs.append((origem_lbl, d))

    # Limita a 200 arquivos e orçamento de 12s para manter resposta rápida
    unique_jobs = unique_jobs[:200]
    deadline = time.monotonic() + 12.0

    def _scan_one(job: tuple[str, dict[str, Any]]) -> dict[str, Any] | None:
        origem_lbl, d = job
        cp = str(d.get("caminho") or "")
        doc_name = str(d.get("documento") or Path(cp).name)
        snip = _find_value_snippet(doc_name, variants)
        if not snip and time.monotonic() < deadline:
            txt = _extract_file_text_cached(cp)
            snip = _find_value_snippet(txt, variants)
        if snip:
            return {
                "origem": origem_lbl,
                "filial": d.get("filial") or "-",
                "tipo": d.get("tipo") or "-",
                "arquivo": doc_name,
                "contexto": snip,
                "competencia": d.get("competencia") or "-",
            }
        return None

    if unique_jobs:
        with ThreadPoolExecutor(max_workers=8) as pool:
            for found in pool.map(_scan_one, unique_jobs):
                if found is not None:
                    matches.append(found)

    # 3. Busca também na view_SE2_Contas_Pagar do Protheus (SQL Server)
    protheus_matches = _search_protheus_se2_by_value(target_val, limit=30)
    if protheus_matches:
        matches.extend(protheus_matches)

    val_fmt = f"R$ {target_val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if matches:
        resumo = f"Encontrei **{len(matches)}** documento(s) com o valor **{val_fmt}** (analisados {len(unique_jobs)} arquivos + Protheus SE2)."
    else:
        resumo = f"Não encontrei nenhum documento com o valor **{val_fmt}** nos {len(unique_jobs)} arquivos analisados nem no Protheus SE2."

    cols = ["origem", "filial", "tipo", "arquivo", "contexto", "competencia"]
    rows = [[m[c] for c in cols] for m in matches[:100]]
    return {
        "ok": True,
        "mode": "value_search",
        "model": "Leitor PDF/XML/Excel",
        "question": question,
        "sql": f"-- Busca por valor {val_fmt} em {len(unique_jobs)} arquivos (PDF, XML, XLSX) + tabelas",
        "columns": cols,
        "rows": rows,
        "row_count": len(matches),
        "analysis": resumo,
    }


def _handle_identity_question(question: str) -> dict[str, Any] | None:
    """Responde perguntas sobre a identidade do assistente como FiscalBot."""
    q_norm = _norm_ascii(question)
    if re.search(
        r"\b(qual\s+(?:e\s+)?(?:o\s+)?seu\s+nome|como\s+voce\s+se\s+chama|quem\s+e\s+voce|o\s+que\s+voce\s+e|se\s+apresente|sua\s+identidade)\b",
        q_norm,
    ):
        return {
            "ok": True,
            "mode": "identity",
            "model": "FiscalBot",
            "question": question,
            "sql": "SELECT 'FiscalBot' AS nome, 'Departamento Fiscal - Empresa Demo' AS area",
            "columns": ["nome", "area"],
            "rows": [["FiscalBot", "Departamento Fiscal - Empresa Demo"]],
            "row_count": 1,
            "analysis": (
                "Meu nome é **FiscalBot**! Sou o assistente fiscal do Painel de Volumetria da Empresa Demo. "
                "Posso consultar pendências, lançamentos, títulos por número ou valor (PDF/XML/planilhas) e dados do Protheus (fornecedores SA2 e contas a pagar SE2)."
            ),
        }
    return None


def ask_sql_agent(
    snapshot: dict[str, Any],
    question: str,
    model: str = "",
    base_url: str = DEFAULT_OLLAMA_URL,
    history: list[dict[str, str]] | None = None,
    max_retries: int = 2,
    registrados_loader: Callable[[str, str], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Ciclo analítico: Busca por valor (PDF/XML/XLSX) ou Groq -> Gemini -> Ollama -> Motor Local."""
    q = (question or "").strip()
    if not q:
        return {"ok": False, "error": "Digite uma pergunta para o Agente SQL."}

    identity_res = _handle_identity_question(q)
    if identity_res is not None:
        return identity_res

    parsed_val = _parse_money_target(q)
    if parsed_val is not None:
        target_val, variants = parsed_val
        return search_value_everywhere(snapshot, q, target_val, variants, registrados_loader=registrados_loader)

    title_num = _extract_title_number(q)
    if title_num is not None:
        return _search_by_title_number(snapshot, q, title_num, registrados_loader=registrados_loader)

    if _detect_protheus_intent(q):
        protheus_res = _search_protheus_intent(q)
        if protheus_res is not None:
            return protheus_res

    ai_st = get_ai_status(base_url)
    provider = ai_st["provider"]
    if provider == "local":
        return _run_local_nlu_sql(snapshot, q, registrados_loader=registrados_loader)

    chosen_model = (model or "").strip()
    if chosen_model in ("", "local"):
        if provider == "groq":
            chosen_model = DEFAULT_GROQ_MODEL
        elif provider == "gemini":
            chosen_model = DEFAULT_GEMINI_MODEL
        else:
            avail = ai_st["ollama"].get("models") or []
            chosen_model = DEFAULT_OLLAMA_MODEL if DEFAULT_OLLAMA_MODEL in avail else (avail[0] if avail else DEFAULT_OLLAMA_MODEL)

    # Garante carga de competência anterior ou ano inteiro sempre que houver referência temporal
    q_norm = _norm_ascii(q)
    comp_detectada, ano_detectado, ano_inteiro = _detect_competencia_e_ano(q_norm)
    working_snap = dict(snapshot)
    if registrados_loader is not None and (ano_inteiro or comp_detectada):
        atuais = working_snap.get("documentos_registrados") or []
        if ano_inteiro:
            extra_regs = registrados_loader("", ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs
        elif comp_detectada and not any(str(r.get("competencia", "")) == comp_detectada for r in atuais):
            extra_regs = registrados_loader(comp_detectada, ano_detectado)
            if extra_regs:
                working_snap["documentos_registrados"] = extra_regs

    con, counts = _build_duckdb_from_state(working_snap)
    try:
        schema_txt = _introspect_schema(con, counts)
        sys_sql = (
            "Você é o FiscalBot, especialista em DuckDB SQL para o Departamento Fiscal da Empresa Demo (nunca diga ChatGPT ou outro nome).\n"
            "Converta a pergunta do usuário em UMA ÚNICA query DuckDB SQL válida (somente SELECT ou WITH).\n"
            "Responda APENAS com a query SQL pura (sem explicações, sem markdown).\n\n"
            "EXEMPLOS DE REFERÊNCIA:\n"
            "- 'quantos lançamentos da Fornecedor Exemplo tivemos no ano?' -> SELECT filial, COUNT(*) AS qtd FROM documentos_registrados WHERE (LOWER(documento) LIKE '%fornecedor_exemplo%' OR REPLACE(LOWER(documento), ' ', '') LIKE '%fornecedor_exemplo%') GROUP BY filial ORDER BY qtd DESC\n"
            "- 'quantos títulos da fornecedor_exemplo lancei mês 11?' -> SELECT filial, documento, data_modificacao FROM documentos_registrados WHERE competencia = '1126' AND tipo = 'Títulos' AND REPLACE(LOWER(documento), ' ', '') LIKE '%fornecedor_exemplo%' LIMIT 100\n"
            "- 'quantos documentos pendentes por filial?' -> SELECT filial, COUNT(*) AS qtd FROM documentos_pendentes GROUP BY filial ORDER BY qtd DESC\n"
            "- 'quais correções pendentes?' -> SELECT filial, tipo_correcao, nf, data_solicitacao FROM correcoes WHERE status = 'PENDENTE' LIMIT 100\n"
            "- 'quantos documentos estão na pasta para inclusão do título - apuração fiscal?' -> SELECT etapa, processo_apuracao, competencia FROM apuracoes WHERE UPPER(etapa) LIKE '%INCLUS%' AND UPPER(etapa) LIKE '%T%TULO%'\n\n"
            "Regras:\n"
            "- Sempre inclua colunas descritivas (como filial, documento, tipo, competencia) além de agregações quando útil, ou GROUP BY claro.\n"
            "- Limite listas grandes com LIMIT 100.\n\n"
            f"{schema_txt}"
        )

        msgs: list[dict[str, str]] = [{"role": "system", "content": sys_sql}]
        for h in (history or [])[-4:]:
            if h.get("role") in ("user", "assistant") and h.get("content"):
                msgs.append({"role": h["role"], "content": h["content"]})
        msgs.append({"role": "user", "content": q})

        sql = ""
        res = SqlExecutionResult(success=False, error="Não executado")
        retries = 0
        zero_retried = False

        for attempt in range(max_retries + 2):
            raw_sql = _call_llm_provider(provider, msgs, chosen_model, base_url, temperature=0.0)
            sql = _extract_sql(raw_sql)
            res = execute_readonly_sql(con, sql)
            if res.success and (res.row_count > 0 or zero_retried):
                break
            if res.success and res.row_count == 0 and not zero_retried:
                zero_retried = True
                retries += 1
                msgs.append({"role": "assistant", "content": sql})
                msgs.append({
                    "role": "user",
                    "content": (
                        "A query retornou 0 linhas. Verifique se:\n"
                        "- Usou documentos_registrados (lançados/OK) em vez de documentos_pendentes (ou vice-versa);\n"
                        "- competencia está em MMAA (ex: '1126', '1226');\n"
                        "- filial usa underscore ('FILIAL_01');\n"
                        "- tipo usa acento ('Títulos', 'Serviços', 'Mercadorias');\n"
                        "- texto usou REPLACE(LOWER(documento), ' ', '') LIKE '%termojunto%'.\n"
                        "Retorne APENAS a query SQL corrigida."
                    ),
                })
                continue
            retries += 1
            msgs.append({"role": "assistant", "content": sql or raw_sql})
            msgs.append(
                {
                    "role": "user",
                    "content": f"Erro ao executar no DuckDB: {res.error}\nCorrija a query SQL retornando APENAS o SQL corrigido.",
                }
            )

        if not res.success:
            return _run_local_nlu_sql(working_snap, q, registrados_loader=registrados_loader)

        if res.row_count == 0:
            return {
                "ok": True,
                "mode": provider,
                "model": chosen_model,
                "question": q,
                "sql": sql,
                "columns": res.columns,
                "rows": [],
                "row_count": 0,
                "retries": retries,
                "analysis": "A consulta foi executada com sucesso, mas não retornou registros para os filtros encontrados.",
            }

        preview_rows = res.rows[:25]
        data_ctx = {
            "columns": res.columns,
            "total_rows_returned": res.row_count,
            "sample_rows": preview_rows,
        }
        sys_synth = (
            "Você é o FiscalBot do Departamento Fiscal. Com base EXCLUSIVAMENTE nos dados retornados pela query SQL, "
            "responda em português de forma clara, natural, direta e objetiva (com números em formato pt-BR). "
            "NÃO use tabelas Markdown com barras (|) nem emojis — o painel já exibe a tabela estruturada logo abaixo da sua resposta."
        )
        analysis = _call_llm_provider(
            provider,
            [
                {"role": "system", "content": sys_synth},
                {
                    "role": "user",
                    "content": f"Pergunta: {q}\nSQL executado:\n{sql}\n\nResultado:\n{json.dumps(data_ctx, ensure_ascii=False, default=str)}",
                },
            ],
            chosen_model,
            base_url,
            temperature=0.1,
        )

        return {
            "ok": True,
            "mode": provider,
            "model": chosen_model,
            "question": q,
            "sql": sql,
            "columns": res.columns,
            "rows": res.rows,
            "row_count": res.row_count,
            "retries": retries,
            "analysis": analysis,
        }
    except Exception:
        return _run_local_nlu_sql(working_snap, q, registrados_loader=registrados_loader)
    finally:
        con.close()
