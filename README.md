# Painel de Volumetria Fiscal + Assistente IA (DuckDB & SQL Server)

Portal web de monitoramento operacional e volumetria fiscal desenvolvido em Python, com frontend responsivo em HTML/Tailwind/JavaScript e assistente inteligente de consultas.

## Principais Recursos
- **Dashboard Operacional em Tempo Real**: acompanhamento de documentos pendentes, registrados, divergentes, correções, câmbio, DC-e e apurações fiscais.
- **Assistente Fiscal IA (`agente_sql.py`)**:
  - Conversão de linguagem natural em **DuckDB SQL** sobre os dados em memória (suporte a Groq, Gemini, Ollama local ou motor determinístico PT-BR offline).
  - **Busca por Valor Monetário** dentro de arquivos **PDF** (`pymupdf`/`pypdf`), **XML**, **Excel** (`.xlsx`/`.xlsm`), **CSV/TXT** e tabelas.
  - **Integração opcional com ERP (SQL Server)**: consulta somente leitura parametrizada para histórico de lançamentos (`view_SE2_Contas_Pagar`), fornecedores (`view_SA2_Fornecedor`) e busca por número de título.
- **UI Moderna (Glassmorphism)**: filtros interativos por filial e etapa sem recarregamento brusco, exportação para Excel e auto-atualização configurável.

## Como Executar
1. Instale as dependências:
   ```bash
   pip install -r requirements.txt
   ```
2. Copie `.env.example` para `.env` e configure suas chaves/caminhos (opcional).
3. Inicie o servidor:
   ```bash
   python lev.py
   ```
4. Acesse `http://127.0.0.1:8502` no navegador.
