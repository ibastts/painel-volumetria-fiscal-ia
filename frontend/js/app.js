// ═══════════════════════════════════════════════════════════════════════
// ESTADO GLOBAL DA APLICAÇÃO
// ═══════════════════════════════════════════════════════════════════════
const state = {
    activeTab: "geral",
    filterFilial: "ALL",
    filterTipo: "ALL",
    filterSearch: "",
    localSearches: {
        titulos: "",
        servicos: "",
        mercadorias: "",
        cambio: "",
        dce: "",
        apuracao: "",
        registrados: "",
        divergentes: "",
        pendentes: "",
        portas_central: "",
        portas_correcoes: "",
        portas_extratos: "",
        portas_importacao: "",
    },
    geralSubtab: "resumo",
    portasSubtab: "resumo",
    portasCentralId: "02_cte_central_xml",
    portasCorrecoesStatus: "PENDENTE",
    portasCorrecoesTipo: "ALL",
    portasCorrecoesFilial: "ALL",
    portasExtratosStatus: "ALL",
    portasImpCat: "ALL",
    portasImpFilial: "ALL",
    registradosFilial: "ALL",
    registradosTipo: "ALL",
    divergentesFilial: "ALL",
    divergentesTipo: "ALL",
    tabFilials: {
        titulos: "ALL",
        servicos: "ALL",
        mercadorias: "ALL",
        registrados: "ALL",
        divergentes: "ALL",
    },
    apuracaoEtapa: "ALL",
    cambioEtapa: "ALL",
    dceStatus: "ALL",
    mercadoriasOnlyCentral: false,
    kpiPage: 0,
    teamModule: "ALL",
    data: {
        documentos: [],
        documentos_registrados: [],
        documentos_divergentes: [],
        cambio: [],
        dce: [],
        apuracoes: [],
        portas_entrada: {},
        timestamps: { docs: null, cambio: null, dce: null, apuracao: null, portas_entrada: null },
    },
    config: {
        filiais_padrao: ["FILIAL_01", "FILIAL_02", "FILIAL_03", "FILIAL_05", "FILIAL_06", "FILIAL_07", "FILIAL_08", "FILIAL_09", "FILIAL_10"],
        tipos_padrao: ["Títulos", "Serviços", "Mercadorias"],
        easter_egg: "Autor",
    },
    refreshTimer: null,
    isRunning: false,
    hasAnimatedKpis: false,
    registradosLivreActive: false,
    tableSort: {},
    tablePage: {},
    tablePageSize: {},
    searchTimers: {},
};

const CORES_TIPO = {
    "Títulos": "#123063",
    "Serviços": "#5787cf",
    "Mercadorias": "#dea712",
};

const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const fmtPct = (n) => `${Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ═══════════════════════════════════════════════════════════════════════
// INICIALIZAÇÃO
// ═══════════════════════════════════════════════════════════════════════
document.addEventListener("DOMContentLoaded", async () => {
    await loadConfig();
    await loadState();
    setupAutoRefresh();
    runAllRoutines();
});

async function loadConfig() {
    try {
        const res = await fetch("/api/config");
        const cfg = await res.json();
        state.config = { ...state.config, ...cfg };

        document.getElementById("inp-comp-docs").value = cfg.competencia;
        document.getElementById("inp-ano-docs").value = cfg.ano_documentos;
        document.getElementById("inp-comp-cambio").value = cfg.competencia_cambio;
        document.getElementById("inp-comp-ap").value = cfg.competencia_apuracao;
        document.getElementById("inp-ano-ap").value = cfg.ano_apuracao;

        document.getElementById("inp-path-docs").value = cfg.paths.documentos;
        document.getElementById("inp-path-cambio").value = cfg.paths.cambio;
        document.getElementById("inp-path-dce").value = cfg.paths.dce;
        document.getElementById("inp-path-ap").value = cfg.paths.apuracoes;
        document.getElementById("inp-path-portas").value = cfg.paths.portas_entrada || "";
        document.getElementById("inp-path-correcoes").value = cfg.paths.correcoes || "";
        document.getElementById("inp-path-extratos").value = cfg.paths.extratos || "";

        renderPathStatuses(cfg.path_status);
        updateHeaderMeta();
        populateFilialSelect();
    } catch (err) {
        showToast("Erro ao carregar configurações iniciais.", "error");
    }
}

async function loadState() {
    try {
        const res = await fetch("/api/state");
        const payload = await res.json();
        state.data = payload;
        renderAll(true);
    } catch (err) {
        console.error(err);
    }
}

// ═══════════════════════════════════════════════════════════════════════
// CONTROLE DO DRAWER & TOASTS
// ═══════════════════════════════════════════════════════════════════════
function toggleCentralMenu(event, forceClose = false) {
    if (event) event.stopPropagation();
    const dd = document.getElementById("central-dropdown");
    if (!dd) return;
    const classes = ["!opacity-100", "!visible", "!translate-y-0", "!scale-100", "!pointer-events-auto"];
    const isOpen = dd.classList.contains("!visible");
    if (forceClose || isOpen) {
        dd.classList.remove(...classes);
    } else {
        dd.classList.add(...classes);
    }
}

document.addEventListener("click", (e) => {
    const wrap = document.getElementById("central-menu-wrap");
    if (wrap && !wrap.contains(e.target)) {
        toggleCentralMenu(null, true);
    }
});

function toggleDrawer(open) {
    toggleCentralMenu(null, true);
    const wrap = document.getElementById("control-drawer-wrap");
    const drawer = document.getElementById("control-drawer");
    const backdrop = document.getElementById("control-drawer-backdrop");
    if (open) {
        backdrop.classList.remove("hidden");
        if (wrap) {
            wrap.classList.remove("hidden");
            wrap.classList.add("flex");
        }
        requestAnimationFrame(() => {
            backdrop.classList.remove("opacity-0");
            drawer.classList.remove("opacity-0", "scale-95");
            drawer.classList.add("opacity-100", "scale-100");
        });
    } else {
        backdrop.classList.add("opacity-0");
        drawer.classList.remove("opacity-100", "scale-100");
        drawer.classList.add("opacity-0", "scale-95");
        setTimeout(() => {
            backdrop.classList.add("hidden");
            if (wrap) {
                wrap.classList.add("hidden");
                wrap.classList.remove("flex");
            }
        }, 360);
    }
}

function setTeamModule(mod) {
    state.teamModule = ["ALL", "op3", "op2"].includes(mod) ? mod : "ALL";
    state.kpiPage = 0;

    const badge = document.getElementById("active-team-badge");
    if (badge) {
        if (state.teamModule === "op3") {
            badge.textContent = "Op. III";
            badge.classList.remove("hidden");
        } else if (state.teamModule === "op2") {
            badge.textContent = "Op. II";
            badge.classList.remove("hidden");
        } else {
            badge.classList.add("hidden");
        }
    }

    document.querySelectorAll("[data-team-opt]").forEach((btn) => {
        const isAct = btn.getAttribute("data-team-opt") === state.teamModule;
        btn.classList.toggle("bg-white/10", isAct);
        const chk = btn.querySelector(".team-check");
        if (chk) chk.classList.toggle("hidden", !isAct);
    });

    const op3Tabs = ["titulos", "servicos", "cambio", "dce", "porta_extratos", "apuracao"];
    const op2Tabs = ["mercadorias", "porta_cte", "porta_imp_courier", "porta_imp_formal", "porta_imp_compl"];
    if (state.teamModule === "op3" && op2Tabs.includes(state.activeTab)) {
        switchTab("geral");
    } else if (state.teamModule === "op2" && op3Tabs.includes(state.activeTab)) {
        switchTab("geral");
    } else {
        renderAll();
    }

    const label = state.teamModule === "op3" ? "Operacional III" : state.teamModule === "op2" ? "Operacional II" : "Todas as Células";
    showToast(`Célula selecionada: ${label}.`, "info");
}

function toggleFullscreen() {
    const icon = document.getElementById("icon-fullscreen");
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
        if (icon) icon.className = "fa-solid fa-compress";
    } else {
        document.exitFullscreen?.().catch(() => {});
        if (icon) icon.className = "fa-solid fa-expand";
    }
}

document.addEventListener("fullscreenchange", () => {
    const icon = document.getElementById("icon-fullscreen");
    if (icon) {
        icon.className = document.fullscreenElement ? "fa-solid fa-compress" : "fa-solid fa-expand";
    }
});

let toastDismissTimer = null;

function showToast(msg, type = "info") {
    if (type !== "error" && type !== "gold") return;
    const container = document.getElementById("toast-container");
    if (!container) return;
    if (toastDismissTimer) clearTimeout(toastDismissTimer);
    container.innerHTML = "";

    const el = document.createElement("div");
    const colors = {
        info: "border-[#123063] text-slate-800",
        success: "border-emerald-500 text-emerald-900",
        error: "border-rose-500 text-rose-900",
        gold: "border-[#ffd30b] text-[#123063]",
    };
    const icons = {
        info: "fa-circle-info text-[#123063]",
        success: "fa-circle-check text-emerald-500",
        error: "fa-triangle-exclamation text-rose-500",
        gold: "fa-wand-magic-sparkles text-[#ffd30b]",
    };
    el.className = `glass px-3.5 py-2.5 border-l-4 ${colors[type] || colors.info} shadow-lg flex items-center gap-2.5 text-xs font-bold min-w-[240px] max-w-sm transition-all duration-200`;
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.innerHTML = `<i class="fa-solid ${icons[type] || icons.info} text-sm"></i><span>${esc(msg)}</span>`;
    container.appendChild(el);
    requestAnimationFrame(() => {
        el.style.opacity = "1";
        el.style.transform = "translateY(0)";
    });

    toastDismissTimer = setTimeout(() => {
        el.style.opacity = "0";
        el.style.transform = "translateY(6px)";
        setTimeout(() => {
            if (el.parentNode === container) el.remove();
        }, 220);
    }, 2400);
}

// ═══════════════════════════════════════════════════════════════════════
// CHAMADAS À API PYTHON
// ═══════════════════════════════════════════════════════════════════════
function getPayloadParams() {
    return {
        base_documentos: document.getElementById("inp-path-docs").value.trim(),
        competencia: document.getElementById("inp-comp-docs").value.trim(),
        ano_documentos: document.getElementById("inp-ano-docs").value.trim(),
        base_cambio: document.getElementById("inp-path-cambio").value.trim(),
        competencia_cambio: document.getElementById("inp-comp-cambio").value.trim(),
        base_dce: document.getElementById("inp-path-dce").value.trim(),
        base_apuracoes: document.getElementById("inp-path-ap").value.trim(),
        competencia_apuracao: document.getElementById("inp-comp-ap").value.trim(),
        ano_apuracao: document.getElementById("inp-ano-ap").value.trim(),
        comp_reg_livre: document.getElementById("inp-comp-reg").value.trim(),
        ano_reg_livre: document.getElementById("inp-ano-reg").value.trim(),
        reg_apenas_atual: document.getElementById("chk-reg-atual").checked,
        base_portas_entrada: (document.getElementById("inp-path-portas")?.value || "").trim(),
        caminho_correcoes: (document.getElementById("inp-path-correcoes")?.value || "").trim(),
        caminho_extratos: (document.getElementById("inp-path-extratos")?.value || "").trim(),
    };
}

function setRunningUI(running) {
    state.isRunning = running;
    const icon = document.getElementById("icon-run-all-top");
    const btn = document.getElementById("btn-run-all-top");
    if (running) {
        icon.className = "fa-solid fa-arrows-rotate spin";
        btn.disabled = true;
    } else {
        icon.className = "fa-solid fa-arrows-rotate";
        btn.disabled = false;
    }
}

async function checkPaths() {
    const params = getPayloadParams();
    try {
        const res = await fetch("/api/check-paths", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(params),
        });
        const status = await res.json();
        renderPathStatuses(status);
    } catch (e) {
        console.error(e);
    }
}

function renderPathStatuses(status) {
    const map = [
        ["st-path-docs", status.documentos],
        ["st-path-cambio", status.cambio],
        ["st-path-dce", status.dce],
        ["st-path-ap", status.apuracoes],
        ["st-path-portas", status.portas_entrada],
        ["st-path-correcoes", status.correcoes],
        ["st-path-extratos", status.extratos],
    ];
    map.forEach(([id, ok]) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = ok
            ? '<span class="text-emerald-300 font-semibold">● Conectada</span>'
            : '<span class="text-rose-300 font-semibold">● Não encontrada</span>';
    });
}

async function fetchJson(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) {
        let detail = `Erro HTTP ${res.status}`;
        try {
            const errBody = await res.json();
            if (errBody?.detail) detail = errBody.detail;
        } catch (_) {
            // mantém mensagem padrão
        }
        throw new Error(detail);
    }
    return res.json();
}

async function runAllRoutines(silent = false) {
    if (state.isRunning) return;
    setRunningUI(true);
    if (!silent) showToast("Executando todas as rotinas em paralelo...", "info");
    try {
        const nextData = await fetchJson("/api/run/all", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        if (silent && state.registradosLivreActive && state.data.documentos_registrados?.length) {
            nextData.documentos_registrados = state.data.documentos_registrados;
        } else if (!silent) {
            state.registradosLivreActive = false;
        }
        state.data = nextData;
        updateHeaderMeta();
        renderAll(false, true);
        if (!silent) showToast("Todas as rotinas foram atualizadas!", "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runVolumetria() {
    if (state.isRunning) return;
    setRunningUI(true);
    showToast("Lendo pastas de volumetria...", "info");
    try {
        const data = await fetchJson("/api/run/volumetria", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.documentos = data.documentos;
        state.data.documentos_registrados = data.documentos_registrados;
        state.data.documentos_divergentes = data.documentos_divergentes;
        state.data.timestamps.docs = data.timestamp;
        updateHeaderMeta();
        renderAll();
        showToast(`Volumetria concluída (${fmt(data.documentos.length)} pendentes).`, "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runRegistradosLivre() {
    if (state.isRunning) return;
    setRunningUI(true);
    showToast("Buscando arquivos em pastas Registradas...", "info");
    try {
        const data = await fetchJson("/api/run/registrados", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.documentos_registrados = data.documentos_registrados;
        state.registradosLivreActive = true;
        state.tablePage.registrados = 1;
        renderAll();
        showToast(`Encontrado(s) ${fmt(data.documentos_registrados.length)} arquivo(s) registrado(s)!`, "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runCambio() {
    if (state.isRunning) return;
    setRunningUI(true);
    try {
        const data = await fetchJson("/api/run/cambio", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.cambio = data.cambio;
        state.data.timestamps.cambio = data.timestamp;
        state.tablePage.cambio = 1;
        updateHeaderMeta();
        renderAll();
        showToast(`Câmbio atualizado (${fmt(data.cambio.length)} processos).`, "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runDce() {
    if (state.isRunning) return;
    setRunningUI(true);
    try {
        const data = await fetchJson("/api/run/dce", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.dce = data.dce;
        state.data.timestamps.dce = data.timestamp;
        state.tablePage.dce = 1;
        updateHeaderMeta();
        renderAll();
        showToast(`DC-e atualizada (${fmt(data.dce.length)} arquivos).`, "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runApuracao() {
    if (state.isRunning) return;
    setRunningUI(true);
    try {
        const data = await fetchJson("/api/run/apuracao", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.apuracoes = data.apuracoes;
        state.data.timestamps.apuracao = data.timestamp;
        state.tablePage.apuracao = 1;
        updateHeaderMeta();
        renderAll();
        showToast(`Apuração atualizada (${fmt(data.apuracoes.length)} processos).`, "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

async function runPortasEntrada() {
    if (state.isRunning) return;
    setRunningUI(true);
    try {
        const data = await fetchJson("/api/run/portas-entrada", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(getPayloadParams()),
        });
        state.data.portas_entrada = data.portas_entrada;
        state.data.timestamps.portas_entrada = data.timestamp;
        renderAll();
        showToast("Portas de Entrada atualizadas.", "success");
    } catch (err) {
        showToast(err.message, "error");
    } finally {
        setRunningUI(false);
    }
}

function setupAutoRefresh() {
    if (state.refreshTimer) clearInterval(state.refreshTimer);
    const active = document.getElementById("chk-autorefresh").checked;
    const secs = parseInt(document.getElementById("sel-interval").value, 10) || 30;
    if (active) {
        state.refreshTimer = setInterval(() => {
            if (!state.isRunning) {
                runAllRoutines(true);
            }
        }, secs * 1000);
    }
}

// ═══════════════════════════════════════════════════════════════════════
// FILTROS E NAVEGAÇÃO
// ═══════════════════════════════════════════════════════════════════════
function populateFilialSelect() {
    const sel = document.getElementById("filter-filial");
    if (!sel) return;
    const current = state.filterFilial || sel.value || "ALL";
    const exist = (state.data.documentos || []).map((d) => d.filial).filter(Boolean);
    const all = Array.from(new Set([...state.config.filiais_padrao, ...exist])).sort();
    sel.innerHTML = `<option value="ALL">Todas as Filiais (${all.length})</option>` +
        all.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
    sel.value = all.includes(current) ? current : "ALL";
    state.filterFilial = sel.value;
}

function setTipoFilter(tipo) {
    state.filterTipo = tipo;
    const selTipo = document.getElementById("filter-tipo");
    if (selTipo && selTipo.value !== tipo) selTipo.value = tipo;
    applyFilters();
}

function matchesDocSearch(d, q) {
    if (!q) return true;
    const ql = q.toLowerCase();
    return (
        String(d.documento || "").toLowerCase().includes(ql) ||
        String(d.subpasta || "").toLowerCase().includes(ql) ||
        String(d.filial || "").toLowerCase().includes(ql) ||
        String(d.competencia || "").toLowerCase().includes(ql)
    );
}

function applyFilters() {
    const sel = document.getElementById("filter-filial");
    if (sel) state.filterFilial = sel.value;
    const inp = document.getElementById("filter-search");
    const busca = inp ? inp.value : state.filterSearch;
    state.filterSearch = busca;

    const clearBtn = document.getElementById("btn-clear-global-search");
    if (clearBtn) clearBtn.classList.toggle("hidden", !busca);

    if (busca && (busca.toLowerCase().includes(state.config.easter_egg.toLowerCase()) || busca.trim().toLowerCase() === "dev")) {
        showToast(`Easter Egg encontrado! Desenvolvido com orgulho por ${state.config.easter_egg}.`, "gold");
    }
    renderAll(false);
}

function clearGlobalSearch() {
    const inp = document.getElementById("filter-search");
    if (inp) {
        inp.value = "";
        inp.focus();
    }
    applyFilters();
}

function resetFilters() {
    const sel = document.getElementById("filter-filial");
    if (sel) sel.value = "ALL";
    const inp = document.getElementById("filter-search");
    if (inp) inp.value = "";
    const clearBtn = document.getElementById("btn-clear-global-search");
    if (clearBtn) clearBtn.classList.add("hidden");
    state.filterFilial = "ALL";
    state.filterSearch = "";
    state.mercadoriasOnlyCentral = false;
    state.tabFilials = { titulos: "ALL", servicos: "ALL", mercadorias: "ALL", registrados: "ALL", divergentes: "ALL" };
    setTipoFilter("ALL");
}

function toggleCentralXmlFilter() {
    state.mercadoriasOnlyCentral = !state.mercadoriasOnlyCentral;
    if (state.mercadoriasOnlyCentral) {
        state.tabFilials.mercadorias = "ALL";
    }
    state.tablePage.mercadorias = 1;
    renderAll(false);
}

function getPortasMercadoriasDocs() {
    const gts = state.data.portas_entrada?.central_gts || [];
    const nfe = gts.find((g) => g.id === "01_nfe_central_xml");
    if (!nfe || !nfe.disponivel || !Array.isArray(nfe.rows) || !nfe.rows.length) return [];
    const comp = state.config.competencia || "Central XML";
    return nfe.rows.map((r) => ({
        filial: (!r.filial || r.filial === "GERAL" || r.filial === "NÃO INF.") ? "Central XML" : r.filial,
        tipo: "Mercadorias",
        subpasta: "Central XML • Operacional 02",
        documento: r.documento || r.parceiro || "-",
        competencia: comp,
        data_modificacao: r.data || nfe.atualizado_em || "-",
        caminho: nfe.caminho || "",
    }));
}

function getFilteredDocs(sourceList = null, ignoreFilial = false) {
    const baseList = sourceList === null
        ? [...(state.data.documentos || []), ...getPortasMercadoriasDocs()]
        : (sourceList || []);
    return baseList.filter((d) => {
        if (!ignoreFilial && state.filterFilial !== "ALL" && d.filial !== state.filterFilial) return false;
        if (state.filterTipo !== "ALL" && d.tipo !== state.filterTipo) return false;
        if (state.filterSearch && !matchesDocSearch(d, state.filterSearch)) return false;
        return true;
    });
}

function getFilteredTipo(tipo, key) {
    const q = state.localSearches[key] || "";
    const tf = state.tabFilials[key] || "ALL";
    return getFilteredDocs().filter((d) => {
        if (d.tipo !== tipo) return false;
        if (tf !== "ALL" && d.filial !== tf) return false;
        if (tipo === "Mercadorias" && state.mercadoriasOnlyCentral && d.subpasta !== "Central XML • Operacional 02") return false;
        return matchesDocSearch(d, q);
    });
}

function getFilteredRegistrados() {
    const q = state.localSearches.registrados || "";
    const tf = state.tabFilials.registrados || "ALL";
    return getFilteredDocs(state.data.documentos_registrados).filter((d) => {
        if (tf !== "ALL" && d.filial !== tf) return false;
        if (state.registradosFilial !== "ALL" && d.filial !== state.registradosFilial) return false;
        if (state.registradosTipo !== "ALL" && d.tipo !== state.registradosTipo) return false;
        if (!matchesDocSearch(d, q)) return false;
        return true;
    });
}

function getFilteredDivergentes() {
    const q = state.localSearches.divergentes || "";
    const tf = state.tabFilials.divergentes || "ALL";
    return getFilteredDocs(state.data.documentos_divergentes).filter((d) => {
        if (tf !== "ALL" && d.filial !== tf) return false;
        if (state.divergentesFilial !== "ALL" && d.filial !== state.divergentesFilial) return false;
        if (state.divergentesTipo !== "ALL" && d.tipo !== state.divergentesTipo) return false;
        if (!matchesDocSearch(d, q)) return false;
        return true;
    });
}

function getFilteredCambio(ignoreEtapa = false) {
    const q = (state.localSearches.cambio || "").toLowerCase();
    return (state.data.cambio || []).filter((c) => {
        if (!ignoreEtapa && state.cambioEtapa !== "ALL" && c.etapa !== state.cambioEtapa) return false;
        if (!q) return true;
        return (
            String(c.nome_pasta_processo || "").toLowerCase().includes(q) ||
            String(c.etapa || "").toLowerCase().includes(q) ||
            String(c.mes || "").toLowerCase().includes(q)
        );
    });
}

function getFilteredDce(ignoreStatus = false) {
    const q = (state.localSearches.dce || "").toLowerCase();
    return (state.data.dce || []).filter((d) => {
        if (!ignoreStatus && state.dceStatus !== "ALL" && d.status !== state.dceStatus) return false;
        if (!q) return true;
        return (
            String(d.nome_arquivo || "").toLowerCase().includes(q) ||
            String(d.status || "").toLowerCase().includes(q)
        );
    });
}

function getFilteredApuracao(ignoreEtapa = false) {
    const q = (state.localSearches.apuracao || "").toLowerCase();
    return (state.data.apuracoes || []).filter((a) => {
        if (!ignoreEtapa && state.apuracaoEtapa !== "ALL" && a.etapa !== state.apuracaoEtapa) return false;
        if (!q) return true;
        return (
            String(a.processo_apuracao || "").toLowerCase().includes(q) ||
            String(a.etapa || "").toLowerCase().includes(q) ||
            String(a.competencia || "").toLowerCase().includes(q)
        );
    });
}

function toggleSimpleBarFilter({ stateKey, tableKey, barsCardId, tableWrapId, countId, csvId, getLista, buildTableHtml, countTextFn, onClickFn, value }) {
    state[stateKey] = state[stateKey] === value ? "ALL" : value;
    state.tablePage[tableKey] = 1;
    const lista = getLista();
    const countEl = document.getElementById(countId);
    if (countEl) countEl.textContent = countTextFn(lista.length);
    const csvBtn = document.getElementById(csvId);
    if (csvBtn) csvBtn.classList.toggle("hidden", !lista.length);

    const barsCard = document.getElementById(barsCardId);
    const tblWrap = document.getElementById(tableWrapId);
    if (barsCard && tblWrap) {
        const hasFilter = state[stateKey] !== "ALL";
        barsCard.querySelectorAll("[data-bar-lbl]").forEach((btn) => {
            const lbl = btn.getAttribute("data-bar-lbl");
            const isActive = hasFilter && lbl === state[stateKey];
            btn.classList.remove("bg-blue-50/90", "ring-1", "ring-[#123063]/40", "opacity-50", "hover:opacity-95", "hover:bg-slate-50", "hover:bg-blue-50/60");
            if (isActive) {
                btn.classList.add("bg-blue-50/90", "ring-1", "ring-[#123063]/40");
            } else if (hasFilter) {
                btn.classList.add("opacity-50", "hover:opacity-95", "hover:bg-slate-50");
            } else {
                btn.classList.add("hover:bg-blue-50/60");
            }
        });
        const actionSlot = barsCard.querySelector("[data-bar-action]");
        if (actionSlot) {
            actionSlot.innerHTML = hasFilter
                ? `<button type="button" onclick="${onClickFn}('ALL')" class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-[#123063] hover:bg-blue-200 cursor-pointer">Limpar (${esc(state[stateKey])}) ×</button>`
                : `<span class="text-xs text-slate-400">Clique em uma etapa para filtrar</span>`;
        }
        tblWrap.outerHTML = buildTableHtml(lista);
        animateResultsFade(document.getElementById(tableWrapId));
    } else {
        renderTabContent();
    }
}

function toggleApuracaoEtapa(etapa) {
    toggleSimpleBarFilter({
        stateKey: "apuracaoEtapa",
        tableKey: "apuracao",
        barsCardId: "apuracao-bars-card",
        tableWrapId: "apuracao-table-wrap",
        countId: "tab-count-apuracao",
        csvId: "btn-csv-apuracao",
        getLista: () => getFilteredApuracao(),
        buildTableHtml: buildApuracaoTableHtml,
        countTextFn: (n) => `${fmt(n)} processo(s) mapeado(s)`,
        onClickFn: "toggleApuracaoEtapa",
        value: etapa,
    });
}

function toggleCambioEtapa(etapa) {
    toggleSimpleBarFilter({
        stateKey: "cambioEtapa",
        tableKey: "cambio",
        barsCardId: "cambio-bars-card",
        tableWrapId: "cambio-table-wrap",
        countId: "tab-count-cambio",
        csvId: "btn-csv-cambio",
        getLista: () => getFilteredCambio(),
        buildTableHtml: buildCambioTableHtml,
        countTextFn: (n) => `${fmt(n)} processo(s) mapeado(s)`,
        onClickFn: "toggleCambioEtapa",
        value: etapa,
    });
}

function toggleDceStatus(status) {
    toggleSimpleBarFilter({
        stateKey: "dceStatus",
        tableKey: "dce",
        barsCardId: "dce-bars-card",
        tableWrapId: "dce-table-wrap",
        countId: "tab-count-dce",
        csvId: "btn-csv-dce",
        getLista: () => getFilteredDce(),
        buildTableHtml: buildDceTableHtml,
        countTextFn: (n) => `Pasta: PDF - time ADM - CPF incompleto (${fmt(n)} arquivos)`,
        onClickFn: "toggleDceStatus",
        value: status,
    });
}

const DOC_TAB_TIPO_MAP = {
    titulos: "Títulos",
    servicos: "Serviços",
    mercadorias: "Mercadorias",
};

function getRegistradosContextDocs() {
    const regs = getFilteredDocs(state.data.documentos_registrados);
    const tipoCtx = DOC_TAB_TIPO_MAP[state.activeTab];
    if (tipoCtx) {
        const tf = state.tabFilials[state.activeTab] || "ALL";
        return regs.filter((d) => d.tipo === tipoCtx && (tf === "ALL" || d.filial === tf));
    }
    if (state.activeTab === "registrados") {
        return getFilteredRegistrados();
    }
    const rf = state.tabFilials.registrados || "ALL";
    return rf === "ALL" ? regs : regs.filter((d) => d.filial === rf);
}

function switchTab(tab) {
    const prev = state.activeTab;
    if (prev !== tab) {
        if (Object.prototype.hasOwnProperty.call(state.tabFilials, prev)) {
            state.tabFilials[prev] = "ALL";
        }
        state.tabFilials.registrados = "ALL";
        state.registradosTipo = "ALL";
        state.registradosFilial = "ALL";
        if (tab === "registrados") {
            state.localSearches.registrados = "";
            state.tablePage.registrados = 1;
        }
        if (prev === "mercadorias") state.mercadoriasOnlyCentral = false;
        if (prev === "apuracao") state.apuracaoEtapa = "ALL";
        if (prev === "cambio") state.cambioEtapa = "ALL";
        if (prev === "dce") state.dceStatus = "ALL";
        state.filterFilial = "ALL";
        state.filterTipo = "ALL";
        state.filterSearch = "";
    }
    state.activeTab = tab;
    if (tab === "porta_imp_courier") {
        state.portasImpCat = "Processo Courier";
        state.portasImpFilial = "ALL";
        state.tablePage.portas_importacao = 1;
    } else if (tab === "porta_imp_formal") {
        state.portasImpCat = "Processo Formal";
        state.portasImpFilial = "ALL";
        state.tablePage.portas_importacao = 1;
    } else if (tab === "porta_imp_compl") {
        state.portasImpCat = "Complementares";
        state.portasImpFilial = "ALL";
        state.tablePage.portas_importacao = 1;
    }
    if (["porta_cte", "porta_imp_courier", "porta_imp_formal", "porta_imp_compl", "porta_extratos", "portas"].includes(tab)) {
        state.kpiPage = 1;
    } else if (["titulos", "servicos", "mercadorias", "cambio", "dce", "apuracao"].includes(tab)) {
        state.kpiPage = 0;
    }
    document.querySelectorAll(".main-tab").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    renderAll();
}

function openCompConfig() {
    toggleDrawer(true);
    setTimeout(() => document.getElementById("inp-comp-docs")?.focus(), 200);
}

function animateResultsFade(el) {
    if (!el) return;
    el.style.transition = "none";
    el.style.opacity = "0.4";
    el.style.transform = "translateY(4px)";
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            el.style.transition = "opacity 420ms cubic-bezier(0.16, 1, 0.3, 1), transform 420ms cubic-bezier(0.16, 1, 0.3, 1)";
            el.style.opacity = "1";
            el.style.transform = "translateY(0)";
        });
    });
}

function toggleFilialQuick(filial, scopeKey = null) {
    const scope = scopeKey || (Object.prototype.hasOwnProperty.call(state.tabFilials, state.activeTab) ? state.activeTab : null);
    if (scope && Object.prototype.hasOwnProperty.call(state.tabFilials, scope)) {
        const next = state.tabFilials[scope] === filial ? "ALL" : filial;
        state.tabFilials[scope] = next;
        state.tablePage[scope] = 1;
        if (scope === "mercadorias" && next !== "ALL") {
            state.mercadoriasOnlyCentral = false;
        }
        const syncReg = scope === "titulos" || scope === "servicos" || scope === "mercadorias";
        if (syncReg) {
            state.tabFilials.registrados = next;
            state.tablePage.registrados = 1;
        }
        if (next === "ALL") {
            showToast(`Filtro de filial removido em ${scope.toUpperCase()}.`, "info");
        } else {
            showToast(`Filtrando ${next} em ${scope.toUpperCase()}${syncReg ? " e Registrados" : ""}.`, "info");
        }
        if (scope === "registrados" && document.getElementById("tab-results-registrados")) {
            document.querySelectorAll('[data-strip-scope="registrados"]').forEach((btn) => {
                const f = btn.getAttribute("data-strip-filial");
                const isAct = next !== "ALL" && f === next;
                btn.classList.remove("ring-2", "ring-[#123063]", "bg-white", "border-[#123063]/40", "shadow-md", "-translate-y-0.5", "bg-white/65", "hover:bg-white/95", "border-slate-200/70");
                if (isAct) {
                    btn.classList.add("ring-2", "ring-[#123063]", "bg-white", "border-[#123063]/40", "shadow-md", "-translate-y-0.5");
                } else {
                    btn.classList.add("bg-white/65", "hover:bg-white/95", "border-slate-200/70");
                }
            });
            const regBadge = document.getElementById("badge-registrados");
            if (regBadge) regBadge.textContent = fmt(getFilteredRegistrados().length);
            renderActiveFilialPill();
            renderKpiCardsFromState();
            updateTabResults("registrados");
            return;
        }
        renderAll(false);
        return;
    }

    const sel = document.getElementById("filter-filial");
    if (state.filterFilial === filial) {
        if (sel) sel.value = "ALL";
        state.filterFilial = "ALL";
        showToast("Filtro de filial removido (Todas as Filiais).", "info");
    } else {
        if (sel) sel.value = filial;
        state.filterFilial = filial;
        showToast(`Filtrando filial: ${filial} (clique novamente para limpar).`, "info");
    }
    renderAll(false);
}

function handleKpiClick(targetTab) {
    if (targetTab === "geral") {
        setTipoFilter("ALL");
    }
    switchTab(targetTab);
}

function switchKpiPage(delta) {
    const next = (state.kpiPage + delta + 2) % 2;
    setKpiPage(next, delta);
}

function setKpiPage(page, dir = 0) {
    const prev = state.kpiPage;
    state.kpiPage = page === 1 ? 1 : 0;
    const delta = dir || (state.kpiPage >= prev ? 1 : -1);
    const el = document.getElementById("kpi-cards");
    renderKpiCardsFromState();
    if (el) {
        el.style.transition = "none";
        el.style.opacity = "0.25";
        el.style.transform = delta >= 0 ? "translateX(10px)" : "translateX(-10px)";
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                el.style.transition = "opacity 380ms cubic-bezier(0.16, 1, 0.3, 1), transform 380ms cubic-bezier(0.16, 1, 0.3, 1)";
                el.style.opacity = "1";
                el.style.transform = "translateX(0)";
            });
        });
    }
}

function renderKpiCardsFromState() {
    const filtrados = getFilteredDocs();
    const titulos = filtrados.filter((d) => d.tipo === "Títulos").length;
    const servicos = filtrados.filter((d) => d.tipo === "Serviços").length;
    const mercadorias = filtrados.filter((d) => d.tipo === "Mercadorias").length;
    renderKpiCards(filtrados, titulos, servicos, mercadorias);
}

// ═══════════════════════════════════════════════════════════════════════
// RENDERIZAÇÃO PRINCIPAL
// ═══════════════════════════════════════════════════════════════════════
function updateHeaderMeta() {
    const comp = document.getElementById("inp-comp-docs").value || "--";
    const ano = document.getElementById("inp-ano-docs").value || "----";
    const compCam = document.getElementById("inp-comp-cambio").value || "--";
    const compAp = document.getElementById("inp-comp-ap").value || "--";

    document.getElementById("header-comp-badge").textContent = `Comp. ${comp.slice(0, 2)}/${ano}`;
    document.getElementById("header-sub").textContent = `Empresa Demo • Docs (${comp}) • Câmbio (${compCam}) • Apuração (${compAp})`;

    const ts = state.data.timestamps || {};
    const setTs = (id, val) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = val || "--:--:--";
        el.className = val ? "font-mono text-emerald-300 font-bold" : "font-mono text-slate-400";
    };
    setTs("ts-docs", ts.docs);
    setTs("ts-cambio", ts.cambio);
    setTs("ts-dce", ts.dce);
    setTs("ts-apuracao", ts.apuracao);
}

function renderAll(animate = true, skipChartAnim = false) {
    populateFilialSelect();
    const filtrados = getFilteredDocs();
    const applyTabF = (list, key) => {
        const tf = state.tabFilials[key] || "ALL";
        return tf === "ALL" ? list : list.filter((d) => d.filial === tf);
    };
    const regsFiltrados = getRegistradosContextDocs();
    const divsFiltrados = applyTabF(getFilteredDocs(state.data.documentos_divergentes), "divergentes");
    const titulos = applyTabF(filtrados.filter((d) => d.tipo === "Títulos"), "titulos").length;
    const servicos = applyTabF(filtrados.filter((d) => d.tipo === "Serviços"), "servicos").length;
    const mercadorias = applyTabF(filtrados.filter((d) => d.tipo === "Mercadorias"), "mercadorias").length;

    document.getElementById("header-total").textContent = fmt(filtrados.length);
    const setBadge = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = fmt(val); };
    setBadge("badge-titulos", titulos);
    setBadge("badge-servicos", servicos);
    setBadge("badge-mercadorias", mercadorias);
    setBadge("badge-cambio", (state.data.cambio || []).length);
    setBadge("badge-dce", (state.data.dce || []).length);
    setBadge("badge-apuracao", (state.data.apuracoes || []).length);
    setBadge("badge-registrados", regsFiltrados.length);
    setBadge("badge-divergentes", divsFiltrados.length);
    const pe = state.data.portas_entrada || {};
    const peCentral = (pe.central_gts || [])
        .filter((c) => c.id !== "01_nfe_central_xml")
        .reduce((acc, c) => acc + (c.total || 0), 0);
    const peCorrPend = pe.correcoes?.resumo?.pendentes || 0;
    const peExtVal = pe.extratos?.resumo?.extratos_unicos ?? ((pe.extratos?.resumo?.pendente || 0) + (pe.extratos?.resumo?.erro || 0));
    setBadge("badge-portas", peCentral + peCorrPend + peExtVal);

    renderActiveFilialPill();
    renderKpiCards(filtrados, titulos, servicos, mercadorias);
    renderTabContent(animate, skipChartAnim);
}

function renderActiveFilialPill() {
    const el = document.getElementById("active-filial-pill");
    if (!el) return;
    const scope = Object.prototype.hasOwnProperty.call(state.tabFilials, state.activeTab) ? state.activeTab : null;
    const activeF = scope ? state.tabFilials[scope] : state.filterFilial;
    if (!activeF || activeF === "ALL") {
        el.innerHTML = "";
        return;
    }
    el.innerHTML = `<button type="button" onclick="toggleFilialQuick('${esc(activeF)}', '${esc(scope || "")}')" class="text-xs font-bold px-2.5 py-1 rounded-full bg-blue-100 text-[#123063] hover:bg-blue-200 cursor-pointer">Filial: ${esc(activeF)} ×</button>`;
}

function buildFilialStripHtml(sourceDocs, contextLabel, showGroupDots = false, scopeKey = null) {
    if (!sourceDocs || !sourceDocs.length) return "";

    const exist = sourceDocs.map((d) => d.filial).filter(Boolean);
    const ordemBase = state.config.filiais_padrao || [];
    const extras = Array.from(new Set(exist))
        .filter((f) => f !== "GERAL" && f !== "NÃO INF." && f !== "Central XML" && !ordemBase.includes(f))
        .sort();
    const filiais = [...ordemBase, ...extras];

    const stats = {};
    filiais.forEach((f) => { stats[f] = { total: 0, T: 0, S: 0, M: 0 }; });
    sourceDocs.forEach((d) => {
        if (!stats[d.filial]) stats[d.filial] = { total: 0, T: 0, S: 0, M: 0 };
        stats[d.filial].total += 1;
        if (d.tipo === "Títulos") stats[d.filial].T += 1;
        else if (d.tipo === "Serviços") stats[d.filial].S += 1;
        else if (d.tipo === "Mercadorias") stats[d.filial].M += 1;
    });

    const totalGeral = sourceDocs.length;
    const centralCnt = sourceDocs.filter((d) => d.subpasta === "Central XML • Operacional 02").length;
    const totalEmpresa Demo = ["FILIAL_01", "FILIAL_02", "FILIAL_03", "FILIAL_05", "FILIAL_06"].reduce((acc, f) => acc + (stats[f]?.total || 0), 0);
    const totalDemais = filiais.filter((f) => !f.startsWith("GB_")).reduce((acc, f) => acc + (stats[f]?.total || 0), 0);

    const centralCardHtml = contextLabel === "Mercadorias" ? `
        <button type="button" onclick="toggleCentralXmlFilter()" title="Filtrar somente Central XML (${centralCnt})" class="lift rounded-xl border px-3 py-2 text-left cursor-pointer ${state.mercadoriasOnlyCentral ? "ring-2 ring-[#123063] bg-[#ffd30b]/20 border-[#dea712] shadow-md -translate-y-0.5" : "bg-[#ffd30b]/10 hover:bg-[#ffd30b]/20 border-[#dea712]/40"}">
            <div class="flex items-center justify-between gap-1.5">
                <span class="text-xs font-extrabold text-[#123063] truncate">Central XML</span>
                <span class="text-sm font-extrabold tab ${centralCnt > 0 ? "text-[#123063]" : "text-slate-400"}">${fmt(centralCnt)}</span>
            </div>
        </button>
    ` : "";

    const centralPillHtml = contextLabel === "Mercadorias"
        ? `<span class="px-2 py-0.5 rounded-full bg-[#ffd30b]/25 text-[#0a1f3d] font-bold tab">Central XML: ${fmt(centralCnt)}</span>`
        : "";

    const activeFilial = scopeKey ? (state.tabFilials[scopeKey] || "ALL") : state.filterFilial;
    const cardsHtml = filiais.map((f) => {
        const st = stats[f];
        const active = activeFilial === f;
        const ringCls = active
            ? "ring-2 ring-[#123063] bg-white border-[#123063]/40 shadow-md -translate-y-0.5"
            : "bg-white/65 hover:bg-white/95 border-slate-200/70";
        const numCls = st.total > 0 ? "text-[#123063]" : "text-slate-300";
        const dotsHtml = showGroupDots ? `
            <div class="flex items-center gap-2 mt-1 text-xs font-semibold text-slate-500 tab">
                <span title="Títulos"><i class="w-1.5 h-1.5 rounded-full bg-[#123063] inline-block mr-0.5"></i>${st.T}</span>
                <span title="Serviços"><i class="w-1.5 h-1.5 rounded-full bg-[#5787cf] inline-block mr-0.5"></i>${st.S}</span>
                <span title="Mercadorias"><i class="w-1.5 h-1.5 rounded-full bg-[#dea712] inline-block mr-0.5"></i>${st.M}</span>
            </div>` : "";
        return `
            <button type="button" data-strip-scope="${esc(scopeKey || "")}" data-strip-filial="${esc(f)}" onclick="toggleFilialQuick('${esc(f)}', '${esc(scopeKey || "")}')" title="Filtrar ${esc(f)} (${st.total} ${esc(contextLabel.toLowerCase())})" class="lift rounded-xl border px-3 py-2 text-left cursor-pointer ${ringCls}">
                <div class="flex items-center justify-between gap-1.5">
                    <span class="text-xs font-extrabold text-[#123063] truncate">${esc(f)}</span>
                    <span class="text-sm font-extrabold tab ${numCls}">${fmt(st.total)}</span>
                </div>
                ${dotsHtml}
            </button>
        `;
    }).join("");

    return `
        <div class="glass p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-extrabold uppercase tracking-wider text-[#123063]"><i class="fa-solid fa-building mr-1.5 text-blue-600"></i>${esc(contextLabel)} por Filial &amp; Grupo</span>
                <div class="flex flex-wrap items-center gap-1.5 text-xs">
                    <span class="px-2 py-0.5 rounded-full bg-blue-100/80 text-[#123063] font-extrabold tab">Total: ${fmt(totalGeral)}</span>
                    <span class="px-2 py-0.5 rounded-full bg-[#123063]/8 text-[#123063] font-bold tab">EMPRESA DEMO (GBs): ${fmt(totalEmpresa Demo)}</span>
                    <span class="px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-700 font-bold tab">Demais: ${fmt(totalDemais)}</span>
                    ${centralPillHtml}
                </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-5 ${contextLabel === "Mercadorias" ? "lg:grid-cols-10" : "lg:grid-cols-9"} gap-2">${cardsHtml}${centralCardHtml}</div>
        </div>
    `;
}

function renderKpiCards(filtrados, titulos, servicos, mercadorias) {
    const total = filtrados.length;
    const regsTotal = getRegistradosContextDocs().length;
    const regsSub = DOC_TAB_TIPO_MAP[state.activeTab] ? `Só ${DOC_TAB_TIPO_MAP[state.activeTab]}` : "Finalizados";
    const divsTotal = getFilteredDocs(state.data.documentos_divergentes).length;
    const pctNum = (n) => (total ? (n / total) * 100 : 0);
    const pe = state.data.portas_entrada || {};
    const gts = pe.central_gts || [];
    const getGt = (id) => gts.find((g) => g.id === id) || { total: 0, disponivel: false };
    const gtCte = getGt("02_cte_central_xml");
    const impNotas = pe.importacao_notas || { disponivel: false, resumo: { total: 0, courier: 0, formal: 0, complementares: 0, removidas: 0 } };
    const impRes = impNotas.resumo || { total: 0, courier: 0, formal: 0, complementares: 0, removidas: 0 };
    const corrRes = pe.correcoes?.resumo || { total: 0, pendentes: 0, realizados: 0 };
    const extRes = pe.extratos?.resumo || { total: 0, ok: 0, erro: 0, pendente: 0, pdfs_pasta: 0, extratos_unicos: 0 };

    const cardsFaixa1 = [
        { tab: "titulos", lbl: "Títulos", val: titulos, sub: `${fmtPct(pctNum(titulos))} total`, icon: "fa-file-invoice-dollar", bg: "bg-[#123063]/10 text-[#123063]", bar: "#123063", w: pctNum(titulos).toFixed(1) },
        { tab: "servicos", lbl: "Serviços", val: servicos, sub: `${fmtPct(pctNum(servicos))} total`, icon: "fa-briefcase", bg: "bg-[#5787cf]/15 text-[#123063]", bar: "#5787cf", w: pctNum(servicos).toFixed(1) },
        { tab: "mercadorias", lbl: "Mercadorias", val: mercadorias, sub: `${fmtPct(pctNum(mercadorias))} total`, icon: "fa-boxes-stacked", bg: "bg-[#ffd30b]/25 text-[#0a1f3d]", bar: "#dea712", w: pctNum(mercadorias).toFixed(1) },
        { tab: "cambio", lbl: "Câmbio", val: (state.data.cambio || []).length, sub: "Processos", icon: "fa-globe", bg: "bg-[#5787cf]/15 text-[#123063]", bar: "#5787cf", w: (state.data.cambio || []).length ? 100 : 0 },
        { tab: "dce", lbl: "DC-e", val: (state.data.dce || []).length, sub: "Arquivos PDF", icon: "fa-file-pdf", bg: "bg-[#0a1f3d]/10 text-[#0a1f3d]", bar: "#0a1f3d", w: (state.data.dce || []).length ? 100 : 0 },
        { tab: "apuracao", lbl: "Apuração", val: (state.data.apuracoes || []).length, sub: "Processos", icon: "fa-calculator", bg: "bg-[#123063]/10 text-[#123063]", bar: "#123063", w: (state.data.apuracoes || []).length ? 100 : 0 },
    ];

    const impPct = (n) => (impRes.total ? Math.round((n / impRes.total) * 100) : 0);
    const cardsFaixa2 = [
        { tab: "porta_cte", lbl: "CT-e Central XML", val: gtCte.total || 0, sub: gtCte.disponivel ? "Ativo • Op. 02" : "Aguardando Op. 02", icon: "fa-truck-fast", bg: "bg-[#5787cf]/15 text-[#123063]", bar: "#5787cf", w: gtCte.total ? 100 : 0 },
        { tab: "porta_imp_courier", lbl: "Processo Courier", val: impRes.courier || 0, sub: impNotas.disponivel ? "NF Orig. • Currier SIM" : "Aguardando Op. 02", icon: "fa-plane-arrival", bg: "bg-[#123063]/10 text-[#123063]", bar: "#123063", w: impPct(impRes.courier || 0) },
        { tab: "porta_imp_formal", lbl: "Processo Formal", val: impRes.formal || 0, sub: impNotas.disponivel ? "NF Orig. • Currier NÃO" : "Aguardando Op. 02", icon: "fa-file-signature", bg: "bg-[#0a1f3d]/10 text-[#0a1f3d]", bar: "#0a1f3d", w: impPct(impRes.formal || 0) },
        { tab: "porta_imp_compl", lbl: "Complementares", val: impRes.complementares || 0, sub: impNotas.disponivel ? "NF Compl. Pendente" : "Aguardando Op. 02", icon: "fa-file-circle-plus", bg: "bg-[#ffd30b]/25 text-[#0a1f3d]", bar: "#dea712", w: impPct(impRes.complementares || 0) },
        { tab: "porta_extratos", lbl: "Extratos Imp.", val: extRes.extratos_unicos ?? ((extRes.pendente || 0) + (extRes.erro || 0)), sub: `${fmt(extRes.pdfs_pasta || 0)} pasta • ${fmt((extRes.pendente || 0) + (extRes.erro || 0))} pend.`, icon: "fa-file-import", bg: "bg-[#123063]/10 text-[#123063]", bar: "#123063", w: extRes.total ? Math.min(100, Math.round(((extRes.extratos_unicos || 0) / extRes.total) * 100)) : 100 },
    ];

    const page = state.kpiPage === 1 ? 1 : 0;
    const isAll = state.teamModule === "ALL";
    let cards;
    let gridCls;

    if (state.teamModule === "op3") {
        // Operacional III: Títulos, Serviços, Câmbio, DC-e, Extratos (DAI) e Apuração (+ Correções/CC-e dentro de Visão Geral)
        cards = [
            cardsFaixa1[0], // Títulos
            cardsFaixa1[1], // Serviços
            cardsFaixa1[3], // Câmbio
            cardsFaixa1[4], // DC-e
            { ...cardsFaixa2[4], lbl: "Extratos (DAI)" }, // Extratos
            cardsFaixa1[5], // Apuração
        ];
        gridCls = "flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3";
    } else if (state.teamModule === "op2") {
        // Operacional II: Mercadorias, CT-e Central XML, Processo Courier, Processo Formal e Complementares
        cards = [
            cardsFaixa1[2], // Mercadorias
            cardsFaixa2[0], // CT-e Central XML
            cardsFaixa2[1], // Processo Courier
            cardsFaixa2[2], // Processo Formal
            cardsFaixa2[3], // Complementares
        ];
        gridCls = "flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3";
    } else {
        cards = page === 0 ? cardsFaixa1 : cardsFaixa2;
        gridCls = page === 0
            ? "flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
            : "flex-1 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3";
    }

    const kpiContainer = document.getElementById("kpi-cards");
    kpiContainer.className = gridCls;

    ["btn-kpi-prev", "btn-kpi-next", "kpi-nav-dots"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle("hidden", !isAll);
    });

    [0, 1].forEach((idx) => {
        const dot = document.getElementById(`kpi-dot-${idx}`);
        if (dot) {
            dot.className = `px-2.5 py-0.5 rounded-full font-bold cursor-pointer transition-all ${page === idx ? "bg-[#123063] text-white" : "text-slate-500 hover:text-[#123063]"}`;
        }
    });

    const revealCls = state.hasAnimatedKpis ? "" : "reveal";
    kpiContainer.innerHTML = cards.map((c, i) => {
        const isActive = state.activeTab === c.tab;
        const activeRing = isActive ? "ring-2 ring-[#123063]/75 border-[#123063]/30 bg-white/95" : "";
        return `
        <button type="button" onclick="handleKpiClick('${c.tab}')" title="Abrir aba ${c.lbl}" class="glass lift p-4 ${revealCls} text-left w-full cursor-pointer group ${activeRing}" style="--i:${i}">
            <div class="flex items-center justify-between gap-2 mb-2 min-h-[28px]">
                <span class="text-xs font-bold uppercase tracking-wider text-slate-600 leading-tight">${c.lbl}</span>
                <span class="w-6 h-6 rounded-lg ${c.bg} flex items-center justify-center text-xs shrink-0 transition-transform group-hover:scale-105"><i class="fa-solid ${c.icon}"></i></span>
            </div>
            <div class="font-display text-xl sm:text-2xl font-extrabold text-[#123063] tab leading-none kpi-count" data-target="${c.val}">${fmt(c.val)}</div>
            <div class="flex items-center justify-between gap-1 mt-1.5">
                <span class="text-xs text-slate-500 truncate">${c.sub}</span>
                <i class="fa-solid fa-arrow-right text-xs text-[#123063] opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"></i>
            </div>
            <div class="bar mt-2"><i class="bar-grow" style="width:${c.w}%; background:${c.bar};"></i></div>
        </button>`;
    }).join("");
    animateKpiNumbers();
    state.hasAnimatedKpis = true;
}

function animateKpiNumbers() {
    document.querySelectorAll(".kpi-count").forEach((el) => {
        const target = parseInt(el.dataset.target || "0", 10);
        if (isNaN(target) || target === 0) {
            el.textContent = "0";
            return;
        }
        const duration = 380;
        const start = performance.now();
        function step(now) {
            const p = Math.min((now - start) / duration, 1);
            const ease = 1 - Math.pow(1 - p, 3);
            el.textContent = fmt(Math.round(ease * target));
            if (p < 1) requestAnimationFrame(step);
            else el.textContent = fmt(target);
        }
        requestAnimationFrame(step);
    });
}

function renderTabContent(animate = true, skipChartAnim = false) {
    const container = document.getElementById("tab-content");
    const active = document.activeElement;
    const focusInfo = active && active.id && container.contains(active)
        ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
        : null;

    if (animate) {
        container.classList.remove("no-refresh-anim", "no-chart-anim", "tab-enter");
        void container.offsetWidth;
        container.classList.add("tab-enter");
    } else {
        container.classList.remove("tab-enter");
        container.classList.add("no-refresh-anim");
        container.classList.toggle("no-chart-anim", Boolean(skipChartAnim));
    }

    switch (state.activeTab) {
        case "geral": container.innerHTML = buildGeralView(); break;
        case "titulos": container.innerHTML = buildTipoView("Títulos", "Documentos de títulos pendentes de registro.", "titulos"); break;
        case "servicos": container.innerHTML = buildTipoView("Serviços", "Notas e documentos de serviços pendentes.", "servicos"); break;
        case "mercadorias": container.innerHTML = buildTipoView("Mercadorias", "Inclui Logística Reversa, Mercado Livre, arquivos da Raiz e NF-e Central XML (Porta 01).", "mercadorias"); break;
        case "cambio": container.innerHTML = buildCambioView(); break;
        case "dce": container.innerHTML = buildDceView(); break;
        case "apuracao": container.innerHTML = buildApuracaoView(); break;
        case "registrados": container.innerHTML = buildRegistradosView(); break;
        case "divergentes": container.innerHTML = buildDivergentesView(); break;
        case "portas": container.innerHTML = buildPortasView(); break;
        case "porta_cte": container.innerHTML = buildPortasSingleReportView("02_cte_central_xml"); break;
        case "porta_imp_courier":
        case "porta_imp_formal":
        case "porta_imp_compl":
            container.innerHTML = buildPortasImportacaoView();
            break;
        case "porta_correcoes": container.innerHTML = buildPortasCorrecoesStandaloneView(); break;
        case "porta_extratos": container.innerHTML = buildPortasExtratosStandaloneView(); break;
    }

    if (focusInfo) {
        const el = document.getElementById(focusInfo.id);
        if (el && typeof el.focus === "function") {
            el.focus();
            if (typeof focusInfo.start === "number" && typeof el.setSelectionRange === "function") {
                try { el.setSelectionRange(focusInfo.start, focusInfo.end); } catch (_) {}
            }
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════
// VISÃO GERAL
// ═══════════════════════════════════════════════════════════════════════
function setGeralSubtab(sub) {
    state.geralSubtab = sub;
    if (sub === "registrados") {
        state.tabFilials.registrados = "ALL";
        state.registradosTipo = "ALL";
        state.registradosFilial = "ALL";
        state.localSearches.registrados = "";
        state.tablePage.registrados = 1;
    }
    renderTabContent();
}

function getFilteredPendentes() {
    const q = (state.localSearches.pendentes || "").toLowerCase();
    return getFilteredDocs().filter((d) => !q || matchesDocSearch(d, q));
}

function buildGeralPendentesResultsHtml() {
    const lista = getFilteredPendentes();
    if (!lista.length) {
        return emptyState("Nenhum documento pendente encontrado", "Execute a volumetria ou ajuste a busca.");
    }
    return buildGeralResumoHtml(lista);
}

function clearGeralFilters() {
    state.filterFilial = "ALL";
    state.filterTipo = "ALL";
    state.filterSearch = "";
    state.localSearches.pendentes = "";
    renderAll();
}

function buildGeralPendentesView() {
    const lista = getFilteredPendentes();
    const activeFilters = [
        state.filterFilial !== "ALL" ? state.filterFilial : null,
        state.filterTipo !== "ALL" ? state.filterTipo : null,
        state.localSearches.pendentes ? `"${state.localSearches.pendentes}"` : null,
    ].filter(Boolean);
    const clearPill = activeFilters.length
        ? `<button type="button" onclick="clearGeralFilters()" title="Remover filtros da Visão Geral" class="btn px-2.5 py-1 rounded-full bg-blue-100 hover:bg-blue-200 text-[#123063] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"><span>${esc(activeFilters.join(" • "))}</span><i class="fa-solid fa-xmark"></i></button>`
        : "";
    const header = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-2.5">
                <div>
                    <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-layer-group text-[#123063] mr-2"></i>Todos os Documentos Pendentes</h2>
                    <p id="tab-count-pendentes" class="text-xs text-slate-500">${fmt(lista.length)} documento(s) pendente(s) no total</p>
                </div>
                ${clearPill}
            </div>
            <div class="flex items-center gap-2">
                ${buildLocalSearchInput("pendentes", "Buscar pendente...")}
                <button type="button" id="btn-csv-pendentes" onclick='exportListCsv("pendentes")' class="${lista.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;
    return header + `<div id="tab-results-pendentes" class="space-y-6">${buildGeralPendentesResultsHtml()}</div>`;
}

function buildGeralView() {
    if (state.geralSubtab === "pendentes") state.geralSubtab = "resumo";
    const sub = state.geralSubtab || "resumo";
    const corrCnt = state.data.portas_entrada?.correcoes?.resumo?.pendentes || 0;
    const regCnt = (state.data.documentos_registrados || []).length;
    const divCnt = (state.data.documentos_divergentes || []).length;

    const tabs = [
        { id: "resumo", icon: "fa-chart-pie", label: "Visão Geral", cnt: null },
        { id: "correcoes", icon: "fa-file-pen", label: "Correções", cnt: corrCnt },
        { id: "registrados", icon: "fa-circle-check", label: "Registrados", cnt: regCnt },
        { id: "divergentes", icon: "fa-triangle-exclamation", label: "Divergentes", cnt: divCnt },
    ];

    const subNav = `
        <div class="glass rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
                ${tabs.map((t) => {
                    const active = sub === t.id;
                    const badgeCls = active
                        ? "bg-white/20 text-white"
                        : t.id === "divergentes"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-slate-100 text-[#123063]";
                    return `
                        <button type="button" onclick="setGeralSubtab('${t.id}')" class="sub-tab ${active ? "active" : ""} px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                            <i class="fa-solid ${t.icon}"></i>
                            <span>${t.label}</span>
                            ${t.cnt !== null ? `<span class="px-1.5 py-0.5 rounded-full text-xs font-extrabold tab ${badgeCls}">${fmt(t.cnt)}</span>` : ""}
                        </button>
                    `;
                }).join("")}
            </div>
        </div>
    `;

    let body = "";
    if (sub === "resumo") body = buildGeralPendentesView();
    else if (sub === "correcoes") body = buildPortasCorrecoesHtml(state.data.portas_entrada?.correcoes || {});
    else if (sub === "registrados") body = buildRegistradosView();
    else if (sub === "divergentes") body = buildDivergentesView();

    return `<div class="space-y-4">${subNav}${body}</div>`;
}

function buildGeralResumoHtml(sourceDocs = null) {
    const docs = sourceDocs || getFilteredDocs();
    if (!docs.length) {
        return emptyState("Nenhuma volumetria carregada", "Clique em 'Executar Tudo' no topo ou abra a Central de Controle para ler as pastas.");
    }

    // Agrupamento por filial
    const byFilial = {};
    docs.forEach((d) => {
        if (!byFilial[d.filial]) byFilial[d.filial] = { filial: d.filial, "Títulos": 0, "Serviços": 0, "Mercadorias": 0, total: 0, items: [] };
        byFilial[d.filial][d.tipo] = (byFilial[d.filial][d.tipo] || 0) + 1;
        byFilial[d.filial].total += 1;
        byFilial[d.filial].items.push(d);
    });
    const resumo = Object.values(byFilial).sort((a, b) => b.total - a.total);
    const maxTotal = Math.max(...resumo.map((r) => r.total), 1);

    // Donut SVG
    const tCnt = docs.filter((d) => d.tipo === "Títulos").length;
    const sCnt = docs.filter((d) => d.tipo === "Serviços").length;
    const mCnt = docs.filter((d) => d.tipo === "Mercadorias").length;
    const donutHtml = buildDonutSvg([
        { label: "Títulos", value: tCnt, color: "#123063" },
        { label: "Serviços", value: sCnt, color: "#5787cf" },
        { label: "Mercadorias", value: mCnt, color: "#dea712" },
    ], docs.length, "PENDENTES");

    const barsSource = sourceDocs || getFilteredDocs(null, true);
    const byFilialBars = {};
    barsSource.forEach((d) => {
        if (!byFilialBars[d.filial]) byFilialBars[d.filial] = { filial: d.filial, "Títulos": 0, "Serviços": 0, "Mercadorias": 0, total: 0 };
        byFilialBars[d.filial][d.tipo] = (byFilialBars[d.filial][d.tipo] || 0) + 1;
        byFilialBars[d.filial].total += 1;
    });
    const resumoBars = Object.values(byFilialBars).sort((a, b) => b.total - a.total);
    const maxTotalBars = Math.max(...resumoBars.map((r) => r.total), 1);
    const hasFilialFilter = !sourceDocs && state.filterFilial && state.filterFilial !== "ALL";

    const barsHtml = resumoBars.map((r) => {
        const wT = (r["Títulos"] / maxTotalBars) * 100;
        const wS = (r["Serviços"] / maxTotalBars) * 100;
        const wM = (r["Mercadorias"] / maxTotalBars) * 100;
        const isAct = hasFilialFilter && state.filterFilial === r.filial;
        const rowCls = isAct
            ? "bg-blue-50/90 ring-1 ring-[#123063]/40"
            : hasFilialFilter
                ? "opacity-50 hover:opacity-95 hover:bg-slate-50"
                : "hover:bg-blue-50/60";
        return `
            <button type="button" onclick="toggleFilialQuick('${esc(r.filial)}')" class="w-full grid grid-cols-12 items-center gap-2 text-xs text-left rounded-xl px-2 py-1.5 transition-all duration-200 cursor-pointer ${rowCls}">
                <div class="col-span-3 sm:col-span-2 font-bold text-[#123063] truncate">${esc(r.filial)}</div>
                <div class="col-span-7 sm:col-span-9 bg-slate-200/70 h-3.5 rounded-full overflow-hidden flex bar-grow">
                    <div title="Títulos: ${r["Títulos"]}" style="width:${wT}%; background:#123063;" class="h-full transition-all duration-700"></div>
                    <div title="Serviços: ${r["Serviços"]}" style="width:${wS}%; background:#5787cf;" class="h-full transition-all duration-700"></div>
                    <div title="Mercadorias: ${r["Mercadorias"]}" style="width:${wM}%; background:#dea712;" class="h-full transition-all duration-700"></div>
                </div>
                <div class="col-span-2 sm:col-span-1 text-right font-extrabold text-slate-700 tab">${fmt(r.total)}</div>
            </button>
        `;
    }).join("");

    const clearFilialBtn = hasFilialFilter
        ? `<button type="button" onclick="toggleFilialQuick('${esc(state.filterFilial)}')" class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-[#123063] hover:bg-blue-200 cursor-pointer">Limpar (${esc(state.filterFilial)}) ×</button>`
        : "";

    const tabelaResumoRows = resumo.map((r) => {
        const cellVal = (v) => v > 0
            ? `<span class="font-semibold text-slate-700">${fmt(v)}</span>`
            : `<span class="text-slate-300">0</span>`;
        return `
        <tr onclick="toggleFilialQuick('${esc(r.filial)}')" title="Clique para filtrar ${esc(r.filial)}" class="border-b border-slate-100 text-xs cursor-pointer">
            <td class="px-4 py-2.5 font-bold text-[#123063]">${esc(r.filial)}</td>
            <td class="px-4 py-2.5 text-right tab">${cellVal(r["Títulos"])}</td>
            <td class="px-4 py-2.5 text-right tab">${cellVal(r["Serviços"])}</td>
            <td class="px-4 py-2.5 text-right tab">${cellVal(r["Mercadorias"])}</td>
            <td class="px-4 py-2.5 text-right tab"><span class="peak px-2.5 py-0.5">${fmt(r.total)}</span></td>
            <td class="px-4 py-2.5 w-44">
                <div class="bar"><i style="width:${(r.total / maxTotal) * 100}%; background:#123063;"></i></div>
            </td>
        </tr>`;
    }).join("");

    const accordionsHtml = resumo.map((r, idx) => `
        <div class="glass acc overflow-hidden" id="acc-filial-${idx}">
            <button onclick="toggleAcc('acc-filial-${idx}')" class="hd w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left cursor-pointer">
                <div class="flex items-center gap-3">
                    <span class="badge w-8 h-8 rounded-lg bg-blue-50 text-[#123063] font-extrabold text-xs flex items-center justify-center">${esc(r.filial.slice(0, 3))}</span>
                    <div>
                        <div class="font-extrabold text-sm text-[#123063]">${esc(r.filial)}</div>
                        <div class="text-xs text-slate-500">Títulos: <b>${r["Títulos"]}</b> • Serviços: <b>${r["Serviços"]}</b> • Mercadorias: <b>${r["Mercadorias"]}</b></div>
                    </div>
                </div>
                <div class="flex items-center gap-3">
                    <span class="px-2.5 py-1 rounded-lg bg-blue-50 text-[#123063] text-xs font-extrabold tab">${fmt(r.total)} doc(s)</span>
                    <i class="fa-solid fa-chevron-down chev text-slate-400 text-xs"></i>
                </div>
            </button>
            <div class="panel"><div><div class="inner border-t border-slate-100 p-4 bg-slate-50/50">
                ${buildDocsTableHtml(r.items, false)}
            </div></div></div>
        </div>
    `).join("");

    return `
        <div class="grid lg:grid-cols-5 gap-5">
            <div class="glass p-5 lg:col-span-3 reveal" style="--i:1">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                        <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-chart-column text-blue-500 mr-2"></i>Volume por Filial</h2>
                        <p class="text-xs text-slate-500">Filiais ordenadas do maior para o menor volume pendente</p>
                    </div>
                    <div class="flex items-center gap-3 text-xs font-semibold text-slate-600">
                        ${clearFilialBtn}
                        <span class="flex items-center gap-1.5"><i class="w-2.5 h-2.5 rounded-full bg-[#123063] inline-block"></i>Títulos</span>
                        <span class="flex items-center gap-1.5"><i class="w-2.5 h-2.5 rounded-full bg-[#5787cf] inline-block"></i>Serviços</span>
                        <span class="flex items-center gap-1.5"><i class="w-2.5 h-2.5 rounded-full bg-[#dea712] inline-block"></i>Mercadorias</span>
                    </div>
                </div>
                <div class="space-y-2.5">${barsHtml}</div>
            </div>
            <div class="glass p-5 lg:col-span-2 reveal flex flex-col justify-between" style="--i:2">
                <div>
                    <h2 class="font-bold text-sm text-[#123063] mb-1"><i class="fa-solid fa-chart-pie text-blue-500 mr-2"></i>Participação por Tipo</h2>
                    <p class="text-xs text-slate-500 mb-3">Distribuição proporcional dos documentos filtrados</p>
                </div>
                ${donutHtml}
            </div>
        </div>

        <div class="glass overflow-hidden reveal" style="--i:3">
            <div class="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-table text-blue-500 mr-2"></i>Resumo por Filial</h2>
                <span class="text-xs text-slate-500">${resumo.length} filial(is)</span>
            </div>
            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="bg-slate-50 text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                            <th class="px-4 py-2.5">Filial</th>
                            <th class="px-4 py-2.5 text-right">Títulos</th>
                            <th class="px-4 py-2.5 text-right">Serviços</th>
                            <th class="px-4 py-2.5 text-right">Mercadorias</th>
                            <th class="px-4 py-2.5 text-right">Total</th>
                            <th class="px-4 py-2.5">Proporção</th>
                        </tr>
                    </thead>
                    <tbody>${tabelaResumoRows}</tbody>
                </table>
            </div>
        </div>

        <div class="space-y-2.5 reveal" style="--i:4">
            <div class="flex items-center justify-between px-1">
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-folder-tree text-blue-500 mr-2"></i>Documentos por Filial</h2>
                <span class="text-xs text-slate-500">Clique para expandir a lista de arquivos</span>
            </div>
            ${accordionsHtml}
        </div>
    `;
}

// ═══════════════════════════════════════════════════════════════════════
// DASHBOARD & SLA
// ═══════════════════════════════════════════════════════════════════════
function computeSlaData() {
    const pend = getFilteredDocs(state.data.documentos);
    const regs = getFilteredDocs(state.data.documentos_registrados);

    const filiais = new Set([
        ...pend.map((d) => d.filial),
        ...regs.map((d) => d.filial),
    ]);

    const rows = [];
    filiais.forEach((f) => {
        const pList = pend.filter((d) => d.filial === f);
        const rList = regs.filter((d) => d.filial === f);
        const pCount = pList.length;
        const rCount = rList.length;
        const tot = pCount + rCount;
        if (tot === 0) return;
        const pct = (rCount / tot) * 100;
        const situacao = pct >= 95 ? "Em dia" : pct >= 80 ? "Atenção" : "Crítico";
        const foraPrazo = pList.filter((d) => String(d.subpasta || "").toLowerCase().includes("fora do prazo")).length;
        rows.push({
            filial: f,
            Pendentes: pCount,
            Registrados: rCount,
            "Total Recebido": tot,
            "Concluído (%)": Number(pct.toFixed(1)),
            Situação: situacao,
            "Fora do Prazo": foraPrazo,
        });
    });

    rows.sort((a, b) => b["Concluído (%)"] - a["Concluído (%)"]);
    return { rows, pend, regs };
}

function buildSlaView() {
    const { rows } = computeSlaData();
    const rulesAcc = `
        <div class="glass acc overflow-hidden" id="acc-sla-rules">
            <button onclick="toggleAcc('acc-sla-rules')" class="hd w-full px-5 py-3 flex items-center justify-between text-left cursor-pointer">
                <span class="text-xs font-bold text-[#123063]"><i class="fa-solid fa-circle-info text-blue-500 mr-2"></i>Como são calculados esses indicadores?</span>
                <i class="fa-solid fa-chevron-down chev text-slate-400 text-xs"></i>
            </button>
            <div class="panel"><div><div class="inner border-t border-slate-100 p-4 text-xs text-slate-600 space-y-1.5 bg-slate-50/50">
                <p><b>• Pendentes:</b> Documentos em pastas <i>Para Registro</i> na competência atual que <b>não</b> começam com <code>OK</code>.</p>
                <p><b>• Registrados:</b> Documentos finalizados em subpastas <code>.Registradas</code> ou iniciados com <code>OK</code>.</p>
                <p><b>• Concluído (%):</b> <code>(Registrados / (Pendentes + Registrados)) × 100</code>.</p>
                <p><b>• Situação:</b> <span class="lo px-1.5 py-0.5">Em dia ≥ 95%</span> • <span class="hi px-1.5 py-0.5">Atenção 80%–94,9%</span> • <span class="crit px-1.5 py-0.5">Crítico &lt; 80%</span></p>
                <p><b>• Fora do Prazo:</b> Arquivos localizados em subpastas com nome contendo <code>fora do prazo</code>.</p>
            </div></div></div>
        </div>
    `;

    if (!rows.length) {
        return rulesAcc + emptyState("Sem dados para SLA", "Execute a leitura das pastas ou ajuste os filtros.");
    }

    const totalRec = rows.reduce((s, r) => s + r["Total Recebido"], 0);
    const totalReg = rows.reduce((s, r) => s + r.Registrados, 0);
    const totalPend = rows.reduce((s, r) => s + r.Pendentes, 0);
    const totalFP = rows.reduce((s, r) => s + r["Fora do Prazo"], 0);
    const pctGlobal = totalRec ? (totalReg / totalRec) * 100 : 0;

    const slaColor = pctGlobal >= 95 ? "#10B981" : pctGlobal >= 80 ? "#F59E0B" : "#EF4444";
    const slaTxt = pctGlobal >= 95 ? "text-emerald-600" : pctGlobal >= 80 ? "text-amber-600" : "text-rose-600";

    const maiorVol = [...rows].sort((a, b) => b["Total Recebido"] - a["Total Recebido"])[0];
    const maisPend = [...rows].sort((a, b) => b.Pendentes - a.Pendentes)[0];
    const melhorSla = [...rows].sort((a, b) => b["Concluído (%)"] - a["Concluído (%)"])[0];
    const maisAtr = [...rows].sort((a, b) => b["Fora do Prazo"] - a["Fora do Prazo"])[0];

    const slaBars = rows.map((r) => {
        const c = r["Concluído (%)"] >= 95 ? "#10B981" : r["Concluído (%)"] >= 80 ? "#F59E0B" : "#EF4444";
        return `
            <button type="button" onclick="toggleFilialQuick('${esc(r.filial)}')" title="Filtrar ${esc(r.filial)}" class="w-full grid grid-cols-12 items-center gap-2 text-xs text-left rounded-lg px-1.5 py-1 hover:bg-blue-50/70 transition-colors cursor-pointer">
                <div class="col-span-3 sm:col-span-2 font-bold text-[#123063] truncate">${esc(r.filial)}</div>
                <div class="col-span-7 sm:col-span-8 bg-slate-100 h-4 rounded-full overflow-hidden relative">
                    <div style="width:${r["Concluído (%)"]}%; background:${c};" class="h-full rounded-full bar-grow"></div>
                    <div title="Meta 95%" style="left:95%;" class="absolute top-0 bottom-0 w-0.5 bg-emerald-700/70"></div>
                </div>
                <div class="col-span-2 text-right font-extrabold tab" style="color:${c};">${r["Concluído (%)"].toFixed(1)}%</div>
            </button>
        `;
    }).join("");

    const slaTableRows = rows.map((r) => {
        const badgeCls = r.Situação === "Em dia" ? "lo" : r.Situação === "Atenção" ? "hi" : "crit";
        return `
            <tr class="border-b border-slate-100 text-xs">
                <td class="px-4 py-2.5 font-bold text-[#123063]">${esc(r.filial)}</td>
                <td class="px-4 py-2.5 text-right tab">${fmt(r.Pendentes)}</td>
                <td class="px-4 py-2.5 text-right tab">${fmt(r.Registrados)}</td>
                <td class="px-4 py-2.5 text-right font-bold tab">${fmt(r["Total Recebido"])}</td>
                <td class="px-4 py-2.5 text-right font-extrabold tab">${r["Concluído (%)"].toFixed(1)}%</td>
                <td class="px-4 py-2.5 text-center"><span class="${badgeCls} px-2 py-0.5 text-xs">${r.Situação}</span></td>
            </tr>
        `;
    }).join("");

    return `
        ${rulesAcc}

        <div class="grid sm:grid-cols-3 gap-4">
            <div class="glass lift p-5 reveal" style="--i:0">
                <div class="text-xs font-bold uppercase tracking-wider text-slate-500">SLA Global da Operação</div>
                <div class="text-3xl font-extrabold ${slaTxt} tab mt-1">${pctGlobal.toFixed(1)}%</div>
                <div class="text-xs text-slate-500 mt-1">${fmt(totalReg)} registrado(s) de ${fmt(totalRec)} recebido(s)</div>
                <div class="bar mt-3"><i style="width:${Math.min(pctGlobal, 100)}%; background:${slaColor};"></i></div>
            </div>
            <div class="glass lift p-5 reveal" style="--i:1">
                <div class="text-xs font-bold uppercase tracking-wider text-slate-500">Total Recebido</div>
                <div class="text-3xl font-extrabold text-[#123063] tab mt-1">${fmt(totalRec)}</div>
                <div class="text-xs text-slate-500 mt-1">${fmt(totalPend)} pendente(s) • ${fmt(totalReg)} concluído(s)</div>
                <div class="bar mt-3"><i style="width:100%; background:#123063;"></i></div>
            </div>
            <div class="glass lift p-5 reveal" style="--i:2">
                <div class="text-xs font-bold uppercase tracking-wider text-slate-500">Documentos Fora do Prazo</div>
                <div class="text-3xl font-extrabold ${totalFP > 0 ? "text-rose-600" : "text-emerald-600"} tab mt-1">${fmt(totalFP)}</div>
                <div class="text-xs text-slate-500 mt-1">${totalFP > 0 ? "Pendências em pastas 'fora do prazo'" : "Nenhuma pendência fora do prazo"}</div>
                <div class="bar mt-3"><i style="width:${totalFP > 0 ? 100 : 0}%; background:#EF4444;"></i></div>
            </div>
        </div>

        <div class="grid lg:grid-cols-5 gap-5">
            <div class="glass p-5 lg:col-span-3 reveal" style="--i:3">
                <h2 class="font-bold text-sm text-[#123063] mb-1"><i class="fa-solid fa-bullseye text-emerald-500 mr-2"></i>Desempenho de SLA por Filial</h2>
                <p class="text-xs text-slate-500 mb-4">Barra vertical indica a meta operacional de 95%</p>
                <div class="space-y-3">${slaBars}</div>
            </div>
            <div class="lg:col-span-2 grid grid-cols-2 gap-3 reveal" style="--i:4">
                <button type="button" onclick="toggleFilialQuick('${esc(maiorVol.filial)}')" class="glass lift p-4 border-l-4 border-l-[#123063] text-left cursor-pointer">
                    <div class="text-xs font-bold uppercase text-slate-500">Maior Volume</div>
                    <div class="text-lg font-extrabold text-[#123063] mt-1">${esc(maiorVol.filial)}</div>
                    <div class="text-xs text-slate-500">${fmt(maiorVol["Total Recebido"])} docs</div>
                </button>
                <button type="button" onclick="toggleFilialQuick('${esc(melhorSla.filial)}')" class="glass lift p-4 border-l-4 border-l-emerald-500 text-left cursor-pointer">
                    <div class="text-xs font-bold uppercase text-slate-500">Melhor SLA</div>
                    <div class="text-lg font-extrabold text-emerald-600 mt-1">${esc(melhorSla.filial)}</div>
                    <div class="text-xs text-slate-500">${melhorSla["Concluído (%)"].toFixed(1)}% concluído</div>
                </button>
                <button type="button" onclick="toggleFilialQuick('${esc(maisPend.filial)}')" class="glass lift p-4 border-l-4 border-l-amber-500 text-left cursor-pointer">
                    <div class="text-xs font-bold uppercase text-slate-500">Mais Pendências</div>
                    <div class="text-lg font-extrabold text-amber-600 mt-1">${esc(maisPend.filial)}</div>
                    <div class="text-xs text-slate-500">${fmt(maisPend.Pendentes)} pendente(s)</div>
                </button>
                <button type="button" ${maisAtr["Fora do Prazo"] > 0 ? `onclick="toggleFilialQuick('${esc(maisAtr.filial)}')"` : ""} class="glass lift p-4 border-l-4 ${maisAtr["Fora do Prazo"] > 0 ? "border-l-rose-500 cursor-pointer" : "border-l-slate-400"} text-left">
                    <div class="text-xs font-bold uppercase text-slate-500">Fora do Prazo</div>
                    <div class="text-lg font-extrabold ${maisAtr["Fora do Prazo"] > 0 ? "text-rose-600" : "text-slate-600"} mt-1">${maisAtr["Fora do Prazo"] > 0 ? esc(maisAtr.filial) : "Nenhum"}</div>
                    <div class="text-xs text-slate-500">${maisAtr["Fora do Prazo"] > 0 ? `${fmt(maisAtr["Fora do Prazo"])} atrasado(s)` : "Tudo em dia"}</div>
                </button>
            </div>
        </div>

        <div class="glass overflow-hidden reveal" style="--i:5">
            <div class="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-list-check text-blue-500 mr-2"></i>Painel de Pendências e Conclusão</h2>
                <button onclick="exportExcel()" class="btn px-4 py-2 rounded-xl bg-[#123063] hover:bg-[#0E468C] text-white text-xs font-bold flex items-center gap-2 cursor-pointer">
                    <i class="fa-solid fa-file-excel text-[#ffd30b]"></i>
                    <span>Baixar Relatório Consolidado (.xlsx)</span>
                </button>
            </div>
            <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="bg-slate-50 text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                            <th class="px-4 py-2.5">Filial</th>
                            <th class="px-4 py-2.5 text-right">Pendentes</th>
                            <th class="px-4 py-2.5 text-right">Registrados</th>
                            <th class="px-4 py-2.5 text-right">Total Recebido</th>
                            <th class="px-4 py-2.5 text-right">Concluído (%)</th>
                            <th class="px-4 py-2.5 text-center">Situação</th>
                        </tr>
                    </thead>
                    <tbody>${slaTableRows}</tbody>
                </table>
            </div>
        </div>
    `;
}

// ═══════════════════════════════════════════════════════════════════════
// ABAS DE DOCUMENTOS (TÍTULOS, SERVIÇOS, MERCADORIAS, REGISTRADOS, DIVERGENTES)
// ═══════════════════════════════════════════════════════════════════════
function buildLocalSearchInput(key, placeholder) {
    const q = state.localSearches[key] || "";
    return `
        <div class="relative">
            <i class="fa-solid fa-magnifying-glass text-slate-400 text-xs absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input id="local-search-${key}" type="text" value="${esc(q)}" oninput="setLocalSearch('${key}', this.value)" placeholder="${esc(placeholder)}" class="pl-8 pr-7 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#123063] w-48 sm:w-56">
            <button id="btn-clear-local-${key}" type="button" onclick="clearLocalSearch('${key}')" title="Limpar busca" class="${q ? "" : "hidden"} absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs cursor-pointer">
                <i class="fa-solid fa-xmark"></i>
            </button>
        </div>
    `;
}

function buildTipoResultsHtml(tipo, key) {
    const lista = getFilteredTipo(tipo, key);
    if (!lista.length) {
        return emptyState(`Nenhum documento de ${tipo.toLowerCase()} encontrado`, "Execute a volumetria ou ajuste a pesquisa.");
    }
    return `<div class="glass overflow-hidden p-4">${buildDocsTableHtml(lista, true, key)}</div>`;
}

function buildTipoView(tipo, subtitulo, key) {
    const lista = getFilteredTipo(tipo, key);
    const baseDocs = tipo === "Mercadorias"
        ? [...(state.data.documentos || []), ...getPortasMercadoriasDocs()]
        : (state.data.documentos || []);
    const docsTipo = baseDocs.filter((d) =>
        d.tipo === tipo && (!state.filterSearch || matchesDocSearch(d, state.filterSearch))
    );
    const strip = buildFilialStripHtml(docsTipo, tipo, false, key);
    const header = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-folder-open text-blue-500 mr-2"></i>Documentos de ${esc(tipo)}</h2>
                <p id="tab-count-${key}" class="text-xs text-slate-500">${esc(subtitulo)} (${fmt(lista.length)} registro(s))</p>
            </div>
            <div class="flex items-center gap-2">
                ${buildLocalSearchInput(key, `Buscar ${tipo.toLowerCase()}...`)}
                <button type="button" id="btn-csv-${key}" onclick='downloadCsv(${JSON.stringify(key)}, "${key}")' class="${lista.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;
    return strip + header + `<div id="tab-results-${key}" class="space-y-6">${buildTipoResultsHtml(tipo, key)}</div>`;
}

function buildRegistradosResultsHtml() {
    const filtrados = getFilteredRegistrados();
    if (!filtrados.length) {
        return emptyState("Nenhum registrado para os filtros selecionados", "Ajuste os filtros acima.");
    }
    return `<div class="glass overflow-hidden p-4">${buildDocsTableHtml(filtrados, true, "registrados")}</div>`;
}

function buildRegistradosView() {
    const regs = state.data.documentos_registrados || [];
    if (!regs.length) {
        return emptyState("Nenhum arquivo registrado encontrado", "Clique em 'Buscar Registrados Geral' na Central de Controle para listar os registrados.");
    }
    const filiais = Array.from(new Set([...state.config.filiais_padrao, ...regs.map((r) => r.filial)])).sort();
    const filtrados = getFilteredRegistrados();

    const toolbar = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-circle-check text-emerald-500 mr-2"></i>Consulta de Documentos Registrados</h2>
                <p id="tab-count-registrados" class="text-xs text-slate-500">${fmt(filtrados.length)} documento(s) encontrado(s)</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <select onchange="state.registradosFilial=this.value; state.tablePage.registrados=1; updateTabResults('registrados')" class="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-2.5 py-1.5 cursor-pointer">
                    <option value="ALL">Todas as Filiais</option>
                    ${filiais.map((f) => `<option value="${esc(f)}" ${state.registradosFilial === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
                </select>
                <select onchange="state.registradosTipo=this.value; state.tablePage.registrados=1; updateTabResults('registrados')" class="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-2.5 py-1.5 cursor-pointer">
                    <option value="ALL">Todos os Tipos</option>
                    ${state.config.tipos_padrao.map((t) => `<option value="${esc(t)}" ${state.registradosTipo === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
                </select>
                ${buildLocalSearchInput("registrados", "Buscar registrado...")}
                <button type="button" id="btn-csv-registrados" onclick='exportListCsv("registrados")' class="${filtrados.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;

    const regsBase = regs.filter((d) => {
        if (state.filterTipo !== "ALL" && d.tipo !== state.filterTipo) return false;
        if (state.filterSearch && !matchesDocSearch(d, state.filterSearch)) return false;
        return true;
    });
    const strip = buildFilialStripHtml(regsBase, "Registrados", true, "registrados");

    return strip + toolbar + `<div id="tab-results-registrados" class="space-y-6">${buildRegistradosResultsHtml()}</div>`;
}

function buildDivergentesResultsHtml() {
    const filtrados = getFilteredDivergentes();
    if (!filtrados.length) {
        return emptyState("Nenhum documento divergente para os filtros", "Ajuste os filtros acima.");
    }
    return `<div class="glass overflow-hidden p-4">${buildDocsTableHtml(filtrados, true, "divergentes")}</div>`;
}

function buildDivergentesView() {
    const divs = state.data.documentos_divergentes || [];
    if (!divs.length) {
        return emptyState("Nenhum documento pendente em competências divergentes", "Não foram encontradas pendências sem marcação OK em pastas de competências anteriores.");
    }
    const filiais = Array.from(new Set([...state.config.filiais_padrao, ...divs.map((r) => r.filial)])).sort();
    const filtrados = getFilteredDivergentes();

    const toolbar = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-triangle-exclamation text-rose-500 mr-2"></i>Competências Divergentes (Pendentes)</h2>
                <p id="tab-count-divergentes" class="text-xs text-slate-500">${fmt(filtrados.length)} documento(s) pendente(s) em competências anteriores</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <select onchange="state.divergentesFilial=this.value; state.tablePage.divergentes=1; updateTabResults('divergentes')" class="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-2.5 py-1.5 cursor-pointer">
                    <option value="ALL">Todas as Filiais</option>
                    ${filiais.map((f) => `<option value="${esc(f)}" ${state.divergentesFilial === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
                </select>
                <select onchange="state.divergentesTipo=this.value; state.tablePage.divergentes=1; updateTabResults('divergentes')" class="bg-slate-50 border border-slate-200 text-xs font-bold rounded-xl px-2.5 py-1.5 cursor-pointer">
                    <option value="ALL">Todos os Tipos</option>
                    ${state.config.tipos_padrao.map((t) => `<option value="${esc(t)}" ${state.divergentesTipo === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
                </select>
                ${buildLocalSearchInput("divergentes", "Buscar divergente...")}
                <button type="button" id="btn-csv-divergentes" onclick='exportListCsv("divergentes")' class="${filtrados.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;

    const divsBase = divs.filter((d) => {
        if (state.filterTipo !== "ALL" && d.tipo !== state.filterTipo) return false;
        if (state.filterSearch && !matchesDocSearch(d, state.filterSearch)) return false;
        return true;
    });
    const strip = buildFilialStripHtml(divsBase, "Divergentes", true, "divergentes");

    return strip + toolbar + `<div id="tab-results-divergentes" class="space-y-6">${buildDivergentesResultsHtml()}</div>`;
}

// ═══════════════════════════════════════════════════════════════════════
// CÂMBIO, DC-E, APURAÇÃO
// ═══════════════════════════════════════════════════════════════════════
function buildCambioTableHtml(lista) {
    if (!lista.length) {
        return `<div id="cambio-table-wrap">${emptyState("Nenhum processo nessa etapa", "Clique em outra etapa ou limpe o filtro.")}</div>`;
    }
    const sorted = sortTableData(lista, "cambio");
    const { pageItems, paginationHtml } = paginateItems(sorted, "cambio");
    const rows = pageItems.map((r) => `
        <tr class="border-b border-slate-100 text-xs">
            <td class="px-3 py-2 font-mono text-slate-600">${esc(r.mes)}</td>
            <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.etapa)}</td>
            <td class="px-3 py-2 font-semibold">${esc(r.nome_pasta_processo)}</td>
            <td class="px-3 py-2 text-xs text-slate-500 truncate max-w-xs" title="${esc(r.caminho_completo)}">${esc(r.caminho_completo)}</td>
        </tr>
    `).join("");

    return `
        <div id="cambio-table-wrap" class="glass overflow-hidden p-4"><div class="overflow-x-auto max-h-[440px]">
            <table class="w-full text-left border-collapse">
                <thead><tr class="bg-slate-50 text-xs font-extrabold uppercase text-slate-500 border-b">
                    ${buildSortableTh("cambio", "mes", "Mês")}
                    ${buildSortableTh("cambio", "etapa", "Etapa")}
                    ${buildSortableTh("cambio", "nome_pasta_processo", "Processo / Pasta")}
                    <th class="px-3 py-2">Caminho Completo</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>${paginationHtml}</div>
    `;
}

function buildCambioResultsHtml(animateBars = true) {
    const lista = getFilteredCambio();
    const listaSemEtapa = getFilteredCambio(true);
    if (!listaSemEtapa.length) return emptyState("Nenhum processo de câmbio encontrado", "Execute a rotina de Câmbio na Central Fiscal ou ajuste a busca.");

    const chart = buildSimpleBarGroup(listaSemEtapa, "etapa", "#5787cf", "Processos por Etapa", {
        activeValue: state.cambioEtapa,
        onClickFn: "toggleCambioEtapa",
        animateBars,
        cardId: "cambio-bars-card",
    });
    return chart + buildCambioTableHtml(lista);
}

function buildCambioView() {
    const lista = getFilteredCambio();
    const header = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-globe text-indigo-500 mr-2"></i>Câmbio e Serviços Importados</h2>
                <p id="tab-count-cambio" class="text-xs text-slate-500">${fmt(lista.length)} processo(s) mapeado(s)</p>
            </div>
            <div class="flex items-center gap-2">
                ${buildLocalSearchInput("cambio", "Buscar processo...")}
                <button id="btn-csv-cambio" onclick='exportListCsv("cambio")' class="${lista.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;
    return header + `<div id="tab-results-cambio" class="space-y-6">${buildCambioResultsHtml()}</div>`;
}

function buildDceTableHtml(lista) {
    if (!lista.length) {
        return `<div id="dce-table-wrap">${emptyState("Nenhum arquivo nesse status", "Clique em outro status ou limpe o filtro.")}</div>`;
    }
    const sorted = sortTableData(lista, "dce");
    const { pageItems, paginationHtml } = paginateItems(sorted, "dce");
    const rows = pageItems.map((r) => {
        const cls = r.status === "OK" ? "lo" : r.status === "ERRO" ? "crit" : "hi";
        return `
            <tr class="border-b border-slate-100 text-xs">
                <td class="px-3 py-2"><span class="${cls} px-2 py-0.5 text-xs">${esc(r.status)}</span></td>
                <td class="px-3 py-2 font-semibold text-slate-800">${esc(r.nome_arquivo)}</td>
                <td class="px-3 py-2 text-xs text-slate-500 truncate max-w-md" title="${esc(r.caminho_completo)}">${esc(r.caminho_completo)}</td>
            </tr>
        `;
    }).join("");

    return `
        <div id="dce-table-wrap" class="glass overflow-hidden p-4"><div class="overflow-x-auto max-h-[440px]">
            <table class="w-full text-left border-collapse">
                <thead><tr class="bg-slate-50 text-xs font-extrabold uppercase text-slate-500 border-b">
                    ${buildSortableTh("dce", "status", "Status")}
                    ${buildSortableTh("dce", "nome_arquivo", "Nome do Arquivo")}
                    <th class="px-3 py-2">Caminho Completo</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>${paginationHtml}</div>
    `;
}

function buildDceResultsHtml(animateBars = true) {
    const lista = getFilteredDce();
    const listaSemStatus = getFilteredDce(true);
    if (!listaSemStatus.length) return emptyState("Nenhum arquivo de DC-e encontrado", "Execute a rotina DC-e na Central Fiscal ou ajuste a busca.");

    const chart = buildSimpleBarGroup(listaSemStatus, "status", "#123063", "Arquivos por Status", {
        activeValue: state.dceStatus,
        onClickFn: "toggleDceStatus",
        animateBars,
        cardId: "dce-bars-card",
    });
    return chart + buildDceTableHtml(lista);
}

function buildDceView() {
    const lista = getFilteredDce();
    const header = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-file-pdf text-pink-500 mr-2"></i>Volumetria DC-e</h2>
                <p id="tab-count-dce" class="text-xs text-slate-500">Pasta: PDF - time ADM - CPF incompleto (${fmt(lista.length)} arquivos)</p>
            </div>
            <div class="flex items-center gap-2">
                ${buildLocalSearchInput("dce", "Buscar arquivo DC-e...")}
                <button id="btn-csv-dce" onclick='exportListCsv("dce")' class="${lista.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;
    return header + `<div id="tab-results-dce" class="space-y-6">${buildDceResultsHtml()}</div>`;
}

function buildApuracaoTableHtml(lista) {
    if (!lista.length) {
        return `<div id="apuracao-table-wrap">${emptyState("Nenhum processo nessa etapa", "Clique em outra etapa ou limpe o filtro.")}</div>`;
    }
    const sorted = sortTableData(lista, "apuracao");
    const { pageItems, paginationHtml } = paginateItems(sorted, "apuracao");
    const rows = pageItems.map((r) => `
        <tr class="border-b border-slate-100 text-xs">
            <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.etapa)}</td>
            <td class="px-3 py-2 font-semibold">${esc(r.processo_apuracao)}</td>
            <td class="px-3 py-2 font-mono text-slate-600">${esc(r.competencia)}</td>
            <td class="px-3 py-2 text-xs text-slate-500 truncate max-w-xs" title="${esc(r.caminho_completo)}">${esc(r.caminho_completo)}</td>
        </tr>
    `).join("");

    return `
        <div id="apuracao-table-wrap" class="glass overflow-hidden p-4"><div class="overflow-x-auto max-h-[440px]">
            <table class="w-full text-left border-collapse">
                <thead><tr class="bg-slate-50 text-xs font-extrabold uppercase text-slate-500 border-b">
                    ${buildSortableTh("apuracao", "etapa", "Etapa")}
                    ${buildSortableTh("apuracao", "processo_apuracao", "Processo / Pasta")}
                    ${buildSortableTh("apuracao", "competencia", "Comp.")}
                    <th class="px-3 py-2">Caminho Completo</th>
                </tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>${paginationHtml}</div>
    `;
}

function buildApuracaoResultsHtml(animateBars = true) {
    const lista = getFilteredApuracao();
    const listaSemEtapa = getFilteredApuracao(true);
    if (!listaSemEtapa.length) return emptyState("Nenhum processo de apuração encontrado", "Execute a rotina de Apuração na Central de Controle ou ajuste a busca.");

    const chart = buildSimpleBarGroup(listaSemEtapa, "etapa", "#123063", "Processos por Etapa", {
        activeValue: state.apuracaoEtapa,
        onClickFn: "toggleApuracaoEtapa",
        animateBars,
        cardId: "apuracao-bars-card",
    });
    return chart + buildApuracaoTableHtml(lista);
}

function buildApuracaoView() {
    const lista = getFilteredApuracao();
    const header = `
        <div class="glass p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-calculator text-[#123063] mr-2"></i>Processos de Apuração Fiscal</h2>
                <p id="tab-count-apuracao" class="text-xs text-slate-500">${fmt(lista.length)} processo(s) mapeado(s)</p>
            </div>
            <div class="flex items-center gap-2">
                ${buildLocalSearchInput("apuracao", "Ex: ESTORNO, ISS...")}
                <button id="btn-csv-apuracao" onclick='exportListCsv("apuracao")' class="${lista.length ? "" : "hidden"} btn px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer"><i class="fa-solid fa-file-excel text-emerald-600 mr-1.5"></i>Excel</button>
            </div>
        </div>
    `;
    return header + `<div id="tab-results-apuracao" class="space-y-6">${buildApuracaoResultsHtml()}</div>`;
}

// ═══════════════════════════════════════════════════════════════════════
// COMPONENTES REUTILIZÁVEIS (DONUT SVG, BARRAS, TABELA, EMPTY, ACCORDION)
// ═══════════════════════════════════════════════════════════════════════
function buildDonutSvg(segments, total, centerLabel) {
    const r = 64, c = 2 * Math.PI * r;
    let offset = 0;
    const circles = segments.map((seg) => {
        const len = total ? (seg.value / total) * c : 0;
        const el = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${seg.color}" stroke-width="18" stroke-dasharray="${len} ${c}" stroke-dashoffset="-${offset}" class="donut-seg"></circle>`;
        offset += len;
        return el;
    }).join("");

    const legend = segments.map((seg) => {
        const p = fmtPct(total ? (seg.value / total) * 100 : 0).replace("%", "");
        return `
            <li>
                <button type="button" onclick="setTipoFilter('${esc(seg.label)}')" title="Filtrar por ${esc(seg.label)}" class="w-full flex items-center justify-between text-xs px-2 py-1 rounded-lg hover:bg-blue-50/70 transition-colors cursor-pointer">
                    <span class="flex items-center gap-2 font-semibold text-slate-700">
                        <i class="w-2.5 h-2.5 rounded-full inline-block" style="background:${seg.color};"></i>
                        ${esc(seg.label)}
                    </span>
                    <span class="font-extrabold text-[#123063] tab">${fmt(seg.value)} <span class="text-slate-400 font-medium">(${p}%)</span></span>
                </button>
            </li>
        `;
    }).join("");

    return `
        <div class="flex flex-wrap items-center gap-5 my-auto">
            <div class="relative shrink-0 mx-auto sm:mx-0">
                <svg viewBox="0 0 180 180" class="w-40 h-40 -rotate-90 donut-enter">${circles}</svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <b class="text-xl font-extrabold text-[#123063] tab leading-none">${fmt(total)}</b>
                    <span class="text-xs text-slate-500 uppercase font-bold mt-1">${esc(centerLabel)}</span>
                </div>
            </div>
            <ul class="space-y-2.5 flex-1 min-w-[160px]">${legend}</ul>
        </div>
    `;
}

function buildSimpleBarGroup(items, keyField, color, title, options = {}) {
    const { activeValue = "ALL", onClickFn = null, animateBars = true, cardId = "" } = options;
    const counts = {};
    items.forEach((it) => { counts[it[keyField]] = (counts[it[keyField]] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const max = Math.max(...sorted.map((s) => s[1]), 1);
    const hasFilter = Boolean(onClickFn && activeValue && activeValue !== "ALL");
    const barAnimCls = animateBars ? "bar-grow" : "";

    const bars = sorted.map(([lbl, cnt]) => {
        const isActive = hasFilter && activeValue === lbl;
        const inner = `
            <div class="col-span-4 sm:col-span-3 font-bold text-slate-700 truncate text-left" title="${esc(lbl)}">${esc(lbl)}</div>
            <div class="col-span-6 sm:col-span-8 bg-slate-100 h-4 rounded-full overflow-hidden">
                <div style="width:${(cnt / max) * 100}%; background:${color};" class="h-full rounded-full ${barAnimCls}"></div>
            </div>
            <div class="col-span-2 sm:col-span-1 text-right font-extrabold text-[#123063] tab">${fmt(cnt)}</div>
        `;
        if (!onClickFn) {
            return `<div class="grid grid-cols-12 items-center gap-2 text-xs">${inner}</div>`;
        }
        const cls = isActive
            ? "bg-blue-50/90 ring-1 ring-[#123063]/40"
            : hasFilter
                ? "opacity-50 hover:opacity-95 hover:bg-slate-50"
                : "hover:bg-blue-50/60";
        return `<button type="button" data-bar-lbl="${esc(lbl)}" onclick="${onClickFn}('${esc(lbl)}')" title="Clique para filtrar por ${esc(lbl)}" class="w-full grid grid-cols-12 items-center gap-2 text-xs px-2 py-1.5 rounded-xl transition-all duration-200 cursor-pointer ${cls}">${inner}</button>`;
    }).join("");

    const clearBtn = hasFilter
        ? `<button type="button" onclick="${onClickFn}('ALL')" class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-[#123063] hover:bg-blue-200 cursor-pointer">Limpar (${esc(activeValue)}) ×</button>`
        : (onClickFn ? `<span class="text-xs text-slate-400">Clique em uma etapa para filtrar</span>` : "");

    return `
        <div ${cardId ? `id="${esc(cardId)}"` : ""} class="glass p-5">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">${esc(title)}</h3>
                <div data-bar-action>${clearBtn}</div>
            </div>
            <div class="space-y-1.5">${bars}</div>
        </div>
    `;
}

function sortTableData(items, tableKey) {
    if (!tableKey) return items;
    const sort = state.tableSort[tableKey];
    if (!sort || !sort.col) return items;
    const { col, dir } = sort;
    const mult = dir === "desc" ? -1 : 1;
    return [...items].sort((a, b) => {
        const va = String(a[col] ?? "");
        const vb = String(b[col] ?? "");
        return va.localeCompare(vb, "pt-BR", { numeric: true, sensitivity: "base" }) * mult;
    });
}

function toggleTableSort(tableKey, col) {
    const current = state.tableSort[tableKey] || { col: null, dir: "asc" };
    if (current.col === col) {
        if (current.dir === "asc") {
            state.tableSort[tableKey] = { col, dir: "desc" };
        } else {
            state.tableSort[tableKey] = { col: null, dir: "asc" };
        }
    } else {
        state.tableSort[tableKey] = { col, dir: "asc" };
    }
    state.tablePage[tableKey] = 1;
    refreshTableView(tableKey);
}

function setTablePage(tableKey, page) {
    state.tablePage[tableKey] = Math.max(1, page);
    refreshTableView(tableKey);
}

function setTablePageSize(tableKey, size) {
    state.tablePageSize[tableKey] = Number(size) || 100;
    state.tablePage[tableKey] = 1;
    refreshTableView(tableKey);
}

function refreshTableView(tableKey) {
    const tabKeys = ["titulos", "servicos", "mercadorias", "registrados", "divergentes", "cambio", "dce", "apuracao"];
    if (tabKeys.includes(tableKey)) {
        updateTabResults(tableKey);
    } else {
        renderTabContent();
    }
}

function buildSortableTh(tableKey, col, label) {
    if (!tableKey) return `<th class="px-3 py-2">${esc(label)}</th>`;
    const sort = state.tableSort[tableKey] || {};
    const active = sort.col === col;
    const icon = active
        ? (sort.dir === "desc" ? "fa-sort-down" : "fa-sort-up")
        : "fa-sort";
    return `<th onclick="toggleTableSort('${esc(tableKey)}', '${esc(col)}')" class="sortable ${active ? "sort-active" : ""} px-3 py-2">${esc(label)}<i class="fa-solid ${icon} sort-icon"></i></th>`;
}

function paginateItems(items, tableKey) {
    if (!tableKey || !items.length) {
        return { pageItems: items, paginationHtml: "" };
    }
    const pageSize = state.tablePageSize[tableKey] || 100;
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const currentPage = Math.min(Math.max(1, state.tablePage[tableKey] || 1), totalPages);
    state.tablePage[tableKey] = currentPage;
    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, items.length);
    const pageItems = items.slice(startIdx, endIdx);

    const paginationHtml = items.length > 50 ? `
        <div class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div>Exibindo <b>${fmt(startIdx + 1)}–${fmt(endIdx)}</b> de <b>${fmt(items.length)}</b> registro(s)</div>
            <div class="flex items-center gap-2">
                <select onchange="setTablePageSize('${esc(tableKey)}', this.value)" class="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 cursor-pointer">
                    ${[50, 100, 250, 500].map((n) => `<option value="${n}" ${pageSize === n ? "selected" : ""}>${n} / pág.</option>`).join("")}
                </select>
                <div class="inline-flex items-center gap-1">
                    <button type="button" onclick="setTablePage('${esc(tableKey)}', ${currentPage - 1})" ${currentPage <= 1 ? "disabled" : ""} class="px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-bold text-[#123063] disabled:opacity-40 cursor-pointer disabled:cursor-default">Anterior</button>
                    <span class="px-2 font-semibold tab">${currentPage} / ${totalPages}</span>
                    <button type="button" onclick="setTablePage('${esc(tableKey)}', ${currentPage + 1})" ${currentPage >= totalPages ? "disabled" : ""} class="px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-bold text-[#123063] disabled:opacity-40 cursor-pointer disabled:cursor-default">Próxima</button>
                </div>
            </div>
        </div>
    ` : "";

    return { pageItems, paginationHtml };
}

function buildDocsTableHtml(items, showFilial = true, tableKey = null) {
    const sorted = sortTableData(items, tableKey);
    const { pageItems, paginationHtml } = paginateItems(sorted, tableKey);
    const rows = pageItems.map((d) => `
        <tr class="border-b border-slate-100 text-xs">
            ${showFilial ? `<td class="px-3 py-2 font-bold text-[#123063]">${esc(d.filial)}</td>` : ""}
            <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-md text-xs font-bold bg-slate-100 text-slate-700">${esc(d.tipo)}</span></td>
            <td class="px-3 py-2 text-slate-600">${esc(d.subpasta)}</td>
            <td class="px-3 py-2 font-semibold text-slate-800">${esc(d.documento)}</td>
            <td class="px-3 py-2 font-mono text-slate-500">${esc(d.competencia)}</td>
            <td class="px-3 py-2 font-mono text-xs text-slate-500">${esc(d.data_modificacao)}</td>
        </tr>
    `).join("");

    return `
        <div class="overflow-x-auto max-h-[440px]">
            <table class="w-full text-left border-collapse">
                <thead>
                    <tr class="bg-slate-50 text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                        ${showFilial ? buildSortableTh(tableKey, "filial", "Filial") : ""}
                        ${buildSortableTh(tableKey, "tipo", "Tipo")}
                        ${buildSortableTh(tableKey, "subpasta", "Subpasta")}
                        ${buildSortableTh(tableKey, "documento", "Documento")}
                        ${buildSortableTh(tableKey, "competencia", "Comp.")}
                        ${buildSortableTh(tableKey, "data_modificacao", "Modificação")}
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        ${paginationHtml}
    `;
}

function emptyState(title, msg) {
    return `
        <div class="glass p-10 text-center flex flex-col items-center justify-center gap-2 border-dashed border-2 border-blue-200">
            <div class="w-12 h-12 rounded-2xl bg-blue-50 text-[#123063] flex items-center justify-center text-lg mb-1"><i class="fa-solid fa-folder-open"></i></div>
            <h3 class="font-extrabold text-sm text-[#123063]">${esc(title)}</h3>
            <p class="text-xs text-slate-500 max-w-md">${esc(msg)}</p>
        </div>
    `;
}

function toggleAcc(id) {
    document.getElementById(id)?.classList.toggle("open");
}

function updateTabResults(key) {
    const resultsEl = document.getElementById(`tab-results-${key}`);
    if (!resultsEl) {
        renderTabContent();
        return;
    }

    const countEl = document.getElementById(`tab-count-${key}`);
    const csvBtn = document.getElementById(`btn-csv-${key}`);
    let count = 0;

    switch (key) {
        case "titulos": {
            const lista = getFilteredTipo("Títulos", "titulos");
            count = lista.length;
            resultsEl.innerHTML = buildTipoResultsHtml("Títulos", "titulos");
            if (countEl) countEl.textContent = `Documentos de títulos pendentes de registro. (${fmt(count)} registro(s))`;
            break;
        }
        case "servicos": {
            const lista = getFilteredTipo("Serviços", "servicos");
            count = lista.length;
            resultsEl.innerHTML = buildTipoResultsHtml("Serviços", "servicos");
            if (countEl) countEl.textContent = `Notas e documentos de serviços pendentes. (${fmt(count)} registro(s))`;
            break;
        }
        case "mercadorias": {
            const lista = getFilteredTipo("Mercadorias", "mercadorias");
            count = lista.length;
            resultsEl.innerHTML = buildTipoResultsHtml("Mercadorias", "mercadorias");
            if (countEl) countEl.textContent = `Inclui Logística Reversa, Mercado Livre e arquivos da Raiz. (${fmt(count)} registro(s))`;
            break;
        }
        case "registrados": {
            const lista = getFilteredRegistrados();
            count = lista.length;
            resultsEl.innerHTML = buildRegistradosResultsHtml();
            if (countEl) countEl.textContent = `${fmt(count)} documento(s) encontrado(s)`;
            const regBadge = document.getElementById("badge-registrados");
            if (regBadge) regBadge.textContent = fmt(count);
            renderKpiCardsFromState();
            animateResultsFade(resultsEl);
            break;
        }
        case "divergentes": {
            const lista = getFilteredDivergentes();
            count = lista.length;
            resultsEl.innerHTML = buildDivergentesResultsHtml();
            if (countEl) countEl.textContent = `${fmt(count)} documento(s) pendente(s) em competências anteriores`;
            break;
        }
        case "pendentes": {
            const lista = getFilteredPendentes();
            count = lista.length;
            resultsEl.innerHTML = buildGeralPendentesResultsHtml();
            if (countEl) countEl.textContent = `${fmt(count)} documento(s) pendente(s) no total`;
            animateResultsFade(resultsEl);
            break;
        }
        case "cambio": {
            const lista = getFilteredCambio();
            count = lista.length;
            resultsEl.innerHTML = buildCambioResultsHtml();
            if (countEl) countEl.textContent = `${fmt(count)} processo(s) mapeado(s)`;
            break;
        }
        case "dce": {
            const lista = getFilteredDce();
            count = lista.length;
            resultsEl.innerHTML = buildDceResultsHtml();
            if (countEl) countEl.textContent = `Pasta: PDF - time ADM - CPF incompleto (${fmt(count)} arquivos)`;
            break;
        }
        case "apuracao": {
            const lista = getFilteredApuracao();
            count = lista.length;
            resultsEl.innerHTML = buildApuracaoResultsHtml();
            if (countEl) countEl.textContent = `${fmt(count)} processo(s) mapeado(s)`;
            break;
        }
    }

    if (csvBtn) csvBtn.classList.toggle("hidden", count === 0);
}

function setLocalSearch(key, val) {
    state.localSearches[key] = val;
    state.tablePage[key] = 1;
    const clearBtn = document.getElementById(`btn-clear-local-${key}`);
    if (clearBtn) clearBtn.classList.toggle("hidden", !val);

    if (state.searchTimers[key]) clearTimeout(state.searchTimers[key]);
    state.searchTimers[key] = setTimeout(() => {
        updateTabResults(key);
    }, 90);
}

function clearLocalSearch(key) {
    if (state.searchTimers[key]) clearTimeout(state.searchTimers[key]);
    state.localSearches[key] = "";
    state.tablePage[key] = 1;
    const inp = document.getElementById(`local-search-${key}`);
    if (inp) {
        inp.value = "";
        inp.focus();
    }
    const clearBtn = document.getElementById(`btn-clear-local-${key}`);
    if (clearBtn) clearBtn.classList.add("hidden");
    updateTabResults(key);
}

// ═══════════════════════════════════════════════════════════════════════
// EXPORTAÇÕES (CSV & EXCEL)
// ═══════════════════════════════════════════════════════════════════════
function downloadCsv(key, prefix) {
    const mapTipo = { titulos: "Títulos", servicos: "Serviços", mercadorias: "Mercadorias" };
    const tipo = mapTipo[key];
    const lista = getFilteredTipo(tipo, key);
    const comp = document.getElementById("inp-comp-docs").value || "export";
    triggerStyledExcelDownload(
        lista,
        `Documentos de ${tipo}`,
        `Competência ${comp} • Pendentes de registro`,
        `${prefix}_${comp}.xlsx`
    );
}

function exportListCsv(which) {
    const compDocs = document.getElementById("inp-comp-docs").value || "export";
    const compCam = document.getElementById("inp-comp-cambio").value || "export";
    const compAp = document.getElementById("inp-comp-ap").value || "export";
    const map = {
        cambio: [getFilteredCambio(), "Câmbio e Serviços Importados", `Competência ${compCam}`, `volumetria_cambio_${compCam}.xlsx`],
        dce: [getFilteredDce(), "Volumetria DC-e", "Pasta: PDF - time ADM - CPF incompleto", "volumetria_dce_report.xlsx"],
        apuracao: [getFilteredApuracao(), "Apuração Fiscal", `Competência ${compAp}`, `apuracao_${compAp}.xlsx`],
        registrados: [getFilteredRegistrados(), "Documentos Registrados", `Competência ${compDocs}`, `registrados_${compDocs}.xlsx`],
        divergentes: [getFilteredDivergentes(), "Competências Divergentes", "Pendências de competências anteriores", `competencias_divergentes_${compDocs}.xlsx`],
        pendentes: [getFilteredPendentes(), "Documentos Pendentes", `Competência ${compDocs}`, `pendentes_${compDocs}.xlsx`],
    };
    const [lista, titulo, subtitulo, filename] = map[which] || [[], "Relatório", "Exportação", "relatorio.xlsx"];
    triggerStyledExcelDownload(lista, titulo, subtitulo, filename);
}

async function triggerStyledExcelDownload(rows, titulo, subtitulo, filename) {
    if (!rows.length) {
        showToast("Nenhum registro filtrado para exportar.", "info");
        return;
    }
    try {
        const res = await fetch("/api/export/tabela", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ titulo, subtitulo, rows, filename }),
        });
        if (!res.ok) throw new Error("Falha ao gerar planilha formatada.");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Planilha ${filename} gerada com sucesso!`, "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

async function exportExcel() {
    const { rows, pend, regs } = computeSlaData();
    try {
        const res = await fetch("/api/export/excel", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                resumo: rows,
                pendentes: pend,
                registrados: regs,
                competencia: document.getElementById("inp-comp-docs").value || "geral",
            }),
        });
        if (!res.ok) throw new Error("Falha ao gerar Excel");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Relatorio_Consolidado_Fiscal_${document.getElementById("inp-comp-docs").value || "geral"}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("Relatório Excel gerado com sucesso!", "success");
    } catch (err) {
        showToast(err.message, "error");
    }
}

// ═══════════════════════════════════════════════════════════════════════
// PORTAS DE ENTRADA • OPERACIONAL 02 (KPIs DIÁRIOS)
// ═══════════════════════════════════════════════════════════════════════
function setPortasSubtab(sub) {
    state.portasSubtab = sub;
    renderTabContent();
}

function setPortasCentralId(id) {
    state.portasCentralId = id;
    state.tablePage.portas_central = 1;
    renderTabContent();
}

function setPortasCorrecoesStatus(st) {
    state.portasCorrecoesStatus = st;
    state.tablePage.portas_correcoes = 1;
    updateCorrecoesInteractive();
}

function toggleCorrecoesTipo(tipo) {
    state.portasCorrecoesTipo = state.portasCorrecoesTipo === tipo ? "ALL" : tipo;
    state.tablePage.portas_correcoes = 1;
    updateCorrecoesInteractive();
}

function toggleCorrecoesFilial(filial) {
    state.portasCorrecoesFilial = state.portasCorrecoesFilial === filial ? "ALL" : filial;
    state.tablePage.portas_correcoes = 1;
    updateCorrecoesInteractive();
}

function clearCorrecoesFilters() {
    state.portasCorrecoesTipo = "ALL";
    state.portasCorrecoesFilial = "ALL";
    state.tablePage.portas_correcoes = 1;
    updateCorrecoesInteractive();
}

function updateCorrecoesInteractive() {
    const stripWrap = document.getElementById("corr-strip-wrap");
    const barsWrap = document.getElementById("corr-bars-wrap");
    const resultsWrap = document.getElementById("corr-results-wrap");
    if (!stripWrap || !barsWrap || !resultsWrap) {
        renderTabContent();
        return;
    }

    // Atualiza classes nos elementos existentes para preservar as transições CSS suaves
    stripWrap.querySelectorAll("[data-corr-tipo]").forEach((el) => {
        el.classList.toggle("corr-card-active", el.getAttribute("data-corr-tipo") === state.portasCorrecoesTipo);
    });
    barsWrap.querySelectorAll("[data-corr-bar-tipo]").forEach((el) => {
        el.classList.toggle("corr-bar-active", el.getAttribute("data-corr-bar-tipo") === state.portasCorrecoesTipo);
    });
    barsWrap.querySelectorAll("[data-corr-bar-filial]").forEach((el) => {
        el.classList.toggle("corr-bar-active", el.getAttribute("data-corr-bar-filial") === state.portasCorrecoesFilial);
    });

    const btnClear = document.getElementById("btn-corr-clear");
    if (btnClear) {
        const hasFilter = state.portasCorrecoesTipo !== "ALL" || state.portasCorrecoesFilial !== "ALL";
        btnClear.classList.toggle("hidden", !hasFilter);
    }

    const corr = state.data.portas_entrada?.correcoes || {};
    resultsWrap.innerHTML = buildCorrecoesTableHtml(corr);
    animateResultsFade(resultsWrap);
}

function setPortasExtratosStatus(st) {
    state.portasExtratosStatus = st;
    state.tablePage.portas_extratos = 1;
    renderTabContent();
}

function getFilteredCorrecoesRows() {
    const corr = state.data.portas_entrada?.correcoes || {};
    const q = (state.localSearches.portas_correcoes || "").toLowerCase();
    return (corr.rows || []).filter((r) => {
        if (state.portasCorrecoesStatus !== "ALL" && r.status !== state.portasCorrecoesStatus) return false;
        if (state.portasCorrecoesTipo !== "ALL" && r.tipo_correcao !== state.portasCorrecoesTipo) return false;
        if (state.portasCorrecoesFilial !== "ALL" && r.filial !== state.portasCorrecoesFilial) return false;
        if (!q) return true;
        return (
            String(r.aba || "").toLowerCase().includes(q) ||
            String(r.filial || "").toLowerCase().includes(q) ||
            String(r.tipo_correcao || "").toLowerCase().includes(q) ||
            String(r.nf || "").toLowerCase().includes(q) ||
            String(r.observacao || "").toLowerCase().includes(q)
        );
    });
}

function getFilteredExtratosRows() {
    const ext = state.data.portas_entrada?.extratos || {};
    const q = (state.localSearches.portas_extratos || "").toLowerCase();
    return (ext.rows || []).filter((r) => {
        if (state.portasExtratosStatus !== "ALL" && r.status !== state.portasExtratosStatus) return false;
        if (!q) return true;
        return (
            String(r.processo || "").toLowerCase().includes(q) ||
            String(r.filial || "").toLowerCase().includes(q) ||
            String(r.numero_di || "").toLowerCase().includes(q) ||
            String(r.di_formatada || "").toLowerCase().includes(q) ||
            String(r.status || "").toLowerCase().includes(q)
        );
    });
}

function exportPortasExcel(tipo) {
    if (tipo === "correcoes") {
        triggerStyledExcelDownload(getFilteredCorrecoesRows(), "Correções Fiscais (CC-e / Ajustes)", `Filtro: ${state.portasCorrecoesStatus}`, "portas_correcoes.xlsx");
    } else if (tipo === "extratos") {
        triggerStyledExcelDownload(getFilteredExtratosRows(), "Baixa de Extrato de Importação", `Filtro: ${state.portasExtratosStatus}`, "portas_extratos_importacao.xlsx");
    } else if (tipo === "central") {
        const gts = state.data.portas_entrada?.central_gts || [];
        const sel = gts.find((g) => g.id === state.portasCentralId) || gts[0];
        triggerStyledExcelDownload(sel?.rows || [], sel?.titulo || "Central XML", sel?.arquivo || "Operacional 02", `${state.portasCentralId}.xlsx`);
    } else if (tipo === "importacao") {
        triggerStyledExcelDownload(
            getFilteredImportacaoRows(),
            "Importação — Courier / Formal / Complementares",
            `Categoria: ${state.portasImpCat} • Filial: ${state.portasImpFilial}`,
            "portas_importacao_notas.xlsx"
        );
    }
}

function getFilteredImportacaoRows() {
    const imp = state.data.portas_entrada?.importacao_notas || {};
    const rows = imp.rows || [];
    const q = (state.localSearches.portas_importacao || "").toLowerCase();
    return rows.filter((r) => {
        if (state.portasImpCat !== "ALL" && r.categoria !== state.portasImpCat) return false;
        if (state.portasImpFilial !== "ALL" && r.filial !== state.portasImpFilial) return false;
        if (q && !Object.values(r).some((v) => String(v || "").toLowerCase().includes(q))) return false;
        return true;
    });
}

function setImportacaoCatFilter(cat) {
    state.portasImpCat = state.portasImpCat === cat && cat !== "ALL" ? "ALL" : cat;
    state.tablePage.portas_importacao = 1;
    updateImportacaoInteractive();
}

function setImportacaoFilialFilter(fil) {
    state.portasImpFilial = state.portasImpFilial === fil && fil !== "ALL" ? "ALL" : fil;
    state.tablePage.portas_importacao = 1;
    updateImportacaoInteractive();
}

function setImportacaoCellFilter(fil, cat) {
    const sameCell = state.portasImpFilial === fil && state.portasImpCat === cat;
    if (sameCell) {
        state.portasImpFilial = "ALL";
        state.portasImpCat = "ALL";
    } else {
        state.portasImpFilial = fil;
        state.portasImpCat = cat;
    }
    state.tablePage.portas_importacao = 1;
    updateImportacaoInteractive();
}

function clearImportacaoFilters() {
    state.portasImpFilial = "ALL";
    state.portasImpCat = "ALL";
    state.tablePage.portas_importacao = 1;
    updateImportacaoInteractive();
}

function updateImportacaoInteractive() {
    const quadroWrap = document.getElementById("imp-quadro-wrap");
    const pillsWrap = document.getElementById("imp-cat-pills");
    const resultsWrap = document.getElementById("imp-results-wrap");
    if (!quadroWrap || !pillsWrap || !resultsWrap) {
        renderCurrentTab();
        return;
    }
    const imp = state.data.portas_entrada?.importacao_notas || {};
    quadroWrap.innerHTML = buildImportacaoQuadroHtml(imp);
    pillsWrap.innerHTML = buildImportacaoCatPillsHtml(imp.resumo || {});
    resultsWrap.innerHTML = buildImportacaoTableHtml();
    animateResultsFade(resultsWrap);
}

function buildImportacaoCatPillsHtml(res) {
    return [
        { k: "ALL", lbl: `Todos (${fmt(res.total || 0)})` },
        { k: "Processo Courier", lbl: `Processo Courier (${fmt(res.courier || 0)})` },
        { k: "Processo Formal", lbl: `Processo Formal (${fmt(res.formal || 0)})` },
        { k: "Complementares", lbl: `Complementares (${fmt(res.complementares || 0)})` },
    ].map((c) => {
        const active = state.portasImpCat === c.k;
        return `<button type="button" onclick="setImportacaoCatFilter('${esc(c.k)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all duration-150 ${active ? "bg-[#123063] text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}">${esc(c.lbl)}</button>`;
    }).join("");
}

function buildImportacaoQuadroHtml(imp) {
    const res = imp.resumo || { total: 0, courier: 0, formal: 0, complementares: 0 };
    const quadro = imp.quadro_filial || [];
    const hasFilter = state.portasImpFilial !== "ALL" || state.portasImpCat !== "ALL";

    const thCls = (cat) => {
        const active = state.portasImpCat === cat;
        return `px-3 py-2 text-right cursor-pointer select-none transition hover:text-[#123063] ${active ? "text-[#123063] underline decoration-[#ffd30b] decoration-2 underline-offset-4" : ""}`;
    };
    const cellCls = (fil, cat, isTotal = false) => {
        const activeCell = state.portasImpFilial === fil && (cat === "ALL" ? state.portasImpCat === "ALL" : state.portasImpCat === cat);
        const activeCol = state.portasImpFilial === "ALL" && state.portasImpCat === cat;
        return `px-3 py-2 text-right font-mono cursor-pointer transition ${isTotal ? "font-extrabold text-[#123063]" : ""} ${activeCell ? "bg-[#ffd30b]/45 text-[#0a1f3d] font-extrabold rounded" : activeCol ? "bg-[#123063]/5 font-bold text-[#123063]" : "hover:bg-[#123063]/10"}`;
    };

    const quadroRowsHtml = quadro.map((q) => {
        const activeRow = state.portasImpFilial === q.filial;
        return `
            <tr class="transition ${activeRow ? "bg-[#ffd30b]/15" : "hover:bg-slate-50/70"}">
                <td onclick="setImportacaoFilialFilter('${esc(q.filial)}')" class="px-3 py-2 font-bold text-[#123063] cursor-pointer hover:underline">${esc(q.filial)}</td>
                <td onclick="setImportacaoCellFilter('${esc(q.filial)}', 'Processo Courier')" class="${cellCls(q.filial, "Processo Courier")}">${fmt(q.courier)}</td>
                <td onclick="setImportacaoCellFilter('${esc(q.filial)}', 'Processo Formal')" class="${cellCls(q.filial, "Processo Formal")}">${fmt(q.formal)}</td>
                <td onclick="setImportacaoCellFilter('${esc(q.filial)}', 'Complementares')" class="${cellCls(q.filial, "Complementares")}">${fmt(q.complementares)}</td>
                <td onclick="setImportacaoCellFilter('${esc(q.filial)}', 'ALL')" class="${cellCls(q.filial, "ALL", true)}">${fmt(q.total)}</td>
            </tr>
        `;
    }).join("");

    return `
        <div class="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-[#123063] uppercase tracking-wide">Quadro Resumo por Filial (clique na filial, coluna ou valor para filtrar)</span>
            ${hasFilter ? `<button type="button" onclick="clearImportacaoFilters()" class="text-xs font-bold text-[#123063] hover:underline cursor-pointer">Limpar filtros ×</button>` : ""}
        </div>
        <table class="w-full text-left border-collapse text-xs">
            <thead class="bg-slate-50/70 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                <tr>
                    <th onclick="setImportacaoFilialFilter('ALL')" class="px-3 py-2 cursor-pointer hover:text-[#123063]">Empresa / Filial</th>
                    <th onclick="setImportacaoCatFilter('Processo Courier')" class="${thCls('Processo Courier')}">Processo Courier</th>
                    <th onclick="setImportacaoCatFilter('Processo Formal')" class="${thCls('Processo Formal')}">Processo Formal</th>
                    <th onclick="setImportacaoCatFilter('Complementares')" class="${thCls('Complementares')}">Complementares</th>
                    <th onclick="setImportacaoCatFilter('ALL')" class="${thCls('ALL')}">Total</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
                ${quadroRowsHtml}
                <tr class="bg-slate-100/80 font-extrabold text-[#123063]">
                    <td onclick="clearImportacaoFilters()" class="px-3 py-2 cursor-pointer hover:underline">Total Geral</td>
                    <td onclick="setImportacaoCellFilter('ALL', 'Processo Courier')" class="px-3 py-2 text-right font-mono cursor-pointer hover:bg-[#123063]/10">${fmt(res.courier || 0)}</td>
                    <td onclick="setImportacaoCellFilter('ALL', 'Processo Formal')" class="px-3 py-2 text-right font-mono cursor-pointer hover:bg-[#123063]/10">${fmt(res.formal || 0)}</td>
                    <td onclick="setImportacaoCellFilter('ALL', 'Complementares')" class="px-3 py-2 text-right font-mono cursor-pointer hover:bg-[#123063]/10">${fmt(res.complementares || 0)}</td>
                    <td onclick="clearImportacaoFilters()" class="px-3 py-2 text-right font-mono cursor-pointer hover:bg-[#123063]/10">${fmt(res.total || 0)}</td>
                </tr>
            </tbody>
        </table>
    `;
}

function buildImportacaoTableHtml() {
    const filtered = getFilteredImportacaoRows();
    const sorted = sortTableData(filtered, "portas_importacao");
    const { pageItems: pageRows, paginationHtml } = paginateItems(sorted, "portas_importacao");
    const fmtVal = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    const bodyHtml = pageRows.length
        ? pageRows.map((r) => {
            const badgeCls = r.categoria === "Processo Courier"
                ? "bg-indigo-50 text-indigo-800"
                : r.categoria === "Processo Formal"
                    ? "bg-amber-50 text-amber-800"
                    : "bg-blue-50 text-[#123063]";
            return `
                <tr class="hover:bg-slate-50/80">
                    <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.filial)}</td>
                    <td class="px-3 py-2 font-mono text-slate-700">${esc(r.processo)}</td>
                    <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${badgeCls}">${esc(r.categoria)}</span></td>
                    <td class="px-3 py-2 text-slate-600">${esc(r.desc_despesa || "-")}</td>
                    <td class="px-3 py-2 font-mono text-slate-500">${esc(r.data_proc || "-")}</td>
                    <td class="px-3 py-2 font-mono text-slate-700">${esc(fmtVal(r.valor))}</td>
                    <td class="px-3 py-2 font-mono text-slate-500">${esc(r.docto || "-")}</td>
                    <td class="px-3 py-2 font-bold ${r.currier === "SIM" ? "text-emerald-700" : "text-slate-500"}">${esc(r.currier)}</td>
                </tr>
            `;
        }).join("")
        : `<tr><td colspan="8" class="px-4 py-6 text-center text-xs text-slate-400">Nenhum registro encontrado para este filtro.</td></tr>`;

    return `
        <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
            <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-slate-50 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                    <tr>
                        ${buildSortableTh("portas_importacao", "filial", "Filial")}
                        ${buildSortableTh("portas_importacao", "processo", "Processo")}
                        ${buildSortableTh("portas_importacao", "categoria", "Classificação")}
                        ${buildSortableTh("portas_importacao", "desc_despesa", "Desc. Despesa")}
                        ${buildSortableTh("portas_importacao", "data_proc", "Data Proc.")}
                        ${buildSortableTh("portas_importacao", "valor", "Valor R$")}
                        ${buildSortableTh("portas_importacao", "docto", "Docto")}
                        ${buildSortableTh("portas_importacao", "currier", "Currier")}
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                    ${bodyHtml}
                </tbody>
            </table>
        </div>
        ${paginationHtml}
    `;
}

function buildPortasImportacaoView() {
    const pe = state.data.portas_entrada || {};
    const imp = pe.importacao_notas || {};
    const res = imp.resumo || { total: 0, courier: 0, formal: 0, complementares: 0, removidas: 0 };
    if (!imp.disponivel) {
        return `
            <div class="glass rounded-2xl p-8 text-center space-y-2">
                <i class="fa-solid fa-clock text-2xl text-amber-500"></i>
                <h4 class="text-sm font-extrabold text-[#123063]">Importação — Aguardando Planilha</h4>
                <p class="text-xs text-slate-500 max-w-xl mx-auto">Quando a planilha analítica de importação estiver em <code class="px-1.5 py-0.5 rounded bg-slate-100">${esc(imp.caminho || pe.pasta_portas || "")}</code>, clique em <strong>Atualizar</strong>.</p>
            </div>
        `;
    }

    return `
        <div class="glass rounded-2xl p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
                <p class="text-xs text-slate-500">Arquivo: <strong>${esc(imp.arquivo || "")}</strong> • ${esc(imp.atualizado_em || "-")}${imp.erro_leitura ? ` • <span class="text-red-600 font-bold">${esc(imp.erro_leitura)}</span>` : ""}</p>
                <div class="flex items-center gap-2">
                    <input id="inp-search-portas-importacao" type="text" value="${esc(state.localSearches.portas_importacao)}" oninput="setLocalSearch('portas_importacao', this.value)" placeholder="Filtrar processo, despesa, docto..." class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#123063]">
                    <button type="button" onclick="exportPortasExcel('importacao')" class="btn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"><i class="fa-solid fa-file-excel mr-1"></i>Excel</button>
                </div>
            </div>

            <div id="imp-quadro-wrap" class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
                ${buildImportacaoQuadroHtml(imp)}
            </div>

            <div id="imp-cat-pills" class="flex flex-wrap gap-1.5">
                ${buildImportacaoCatPillsHtml(res)}
            </div>

            <div id="imp-results-wrap" class="results-fade">
                ${buildImportacaoTableHtml()}
            </div>
        </div>
    `;
}

function buildPortasHeaderBar(titulo, subtitulo) {
    const ts = state.data.timestamps?.portas_entrada;
    return `
        <div class="glass rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 class="font-bold text-sm text-[#123063]"><i class="fa-solid fa-door-open text-[#123063] mr-2"></i>${esc(titulo)}</h2>
                <p class="text-xs text-slate-500">${esc(subtitulo)}${ts ? ` • Atualizado às ${esc(ts)}` : ""}</p>
            </div>
            <div class="flex items-center gap-2">
                <button type="button" onclick="switchTab('portas')" class="btn px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-[#123063] cursor-pointer">
                    <i class="fa-solid fa-layer-group mr-1"></i>Todas as Portas
                </button>
                <button type="button" onclick="runPortasEntrada()" class="btn px-3 py-1.5 rounded-lg bg-[#123063] hover:bg-[#0a1f3d] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <i class="fa-solid fa-rotate"></i>
                    <span>Atualizar</span>
                </button>
            </div>
        </div>
    `;
}

function buildPortasSingleReportView(reportId) {
    const pe = state.data.portas_entrada || {};
    const gts = pe.central_gts || [];
    const sel = gts.find((g) => g.id === reportId);
    if (!sel) {
        return emptyState("Dados ainda não carregados", "Clique em 'Executar Tudo' ou 'Atualizar Portas' para carregar.");
    }
    state.portasCentralId = reportId;
    const header = buildPortasHeaderBar(sel.titulo, sel.subtitulo);
    if (!sel.disponivel) {
        return header + `
            <div class="glass rounded-2xl p-8 text-center space-y-2 mt-4">
                <i class="fa-solid fa-clock text-2xl text-amber-500"></i>
                <h4 class="text-sm font-extrabold text-[#123063]">${esc(sel.titulo)} — Aguardando Operacional 02</h4>
                <p class="text-xs text-slate-500 max-w-xl mx-auto">Quando o Time Operacional 02 subir o relatório diário na pasta <code class="px-1.5 py-0.5 rounded bg-slate-100">${esc(pe.pasta_portas || "")}</code>, clique em <strong>Atualizar</strong> para carregar automaticamente.</p>
            </div>
        `;
    }
    const q = (state.localSearches.portas_central || "").toLowerCase();
    const filtered = (sel.rows || []).filter((r) => !q || Object.values(r).some((v) => String(v || "").toLowerCase().includes(q)));
    const sorted = sortTableData(filtered, "portas_central");
    const { pageItems: pageRows, paginationHtml } = paginateItems(sorted, "portas_central");
    const filialChips = (sel.por_filial || []).map((f) => `<span class="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold text-[#123063] tab">${esc(f.filial)}: ${fmt(f.quantidade)}</span>`).join("");

    return header + `
        <div class="glass rounded-2xl p-4 space-y-3 mt-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
                <p class="text-xs text-slate-500">Arquivo: <strong>${esc(sel.arquivo || "")}</strong> • ${esc(sel.atualizado_em || "-")}</p>
                <div class="flex items-center gap-2">
                    <input id="inp-search-portas-central" type="text" value="${esc(state.localSearches.portas_central)}" oninput="setLocalSearch('portas_central', this.value)" placeholder="Filtrar registros..." class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#123063]">
                    <button type="button" onclick="exportPortasExcel('central')" class="btn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"><i class="fa-solid fa-file-excel mr-1"></i>Excel</button>
                </div>
            </div>
            ${filialChips ? `<div class="flex flex-wrap gap-1.5">${filialChips}</div>` : ""}
            <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-slate-50 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                        <tr>
                            ${buildSortableTh("portas_central", "filial", "Filial")}
                            ${buildSortableTh("portas_central", "documento", "Documento / NF")}
                            ${buildSortableTh("portas_central", "parceiro", "Fornecedor / Parceiro")}
                            ${buildSortableTh("portas_central", "data", "Data")}
                            ${buildSortableTh("portas_central", "status", "Status")}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${pageRows.map((r) => `
                            <tr class="hover:bg-slate-50/80">
                                <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.filial)}</td>
                                <td class="px-3 py-2 font-mono text-slate-700">${esc(r.documento)}</td>
                                <td class="px-3 py-2 text-slate-600">${esc(r.parceiro || "-")}</td>
                                <td class="px-3 py-2 font-mono text-slate-500">${esc(r.data || "-")}</td>
                                <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-[#123063]">${esc(r.status)}</span></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
            ${paginationHtml}
        </div>
    `;
}

function buildPortasCorrecoesStandaloneView() {
    const corr = state.data.portas_entrada?.correcoes || {};
    return `<div class="space-y-4">${buildPortasHeaderBar("Planilha de Correções (CC-e / Ajustes)", "Base: Data de Retorno • Pendentes x Realizados")}${buildPortasCorrecoesHtml(corr)}</div>`;
}

function buildPortasExtratosStandaloneView() {
    const ext = state.data.portas_entrada?.extratos || {};
    return `<div class="space-y-4">${buildPortasHeaderBar("Baixa de Extratos de Importação", "Automação DI • OK / Pendente / Erro")}${buildPortasExtratosHtml(ext)}</div>`;
}

function buildPortasView() {
    const pe = state.data.portas_entrada;
    if (!pe || !Array.isArray(pe.itens) || !pe.itens.length) {
        return `
            <div class="glass rounded-2xl p-10 text-center space-y-4">
                <div class="w-12 h-12 mx-auto rounded-2xl bg-[#123063]/10 text-[#123063] flex items-center justify-center text-xl">
                    <i class="fa-solid fa-door-open"></i>
                </div>
                <div>
                    <h3 class="text-base font-extrabold text-[#123063]">Portas de Entrada • Operacional 02</h3>
                    <p class="text-xs text-slate-500 mt-1">Clique abaixo para ler Central XML, Importação (Courier / Formal / Complementares), Correções e Extratos.</p>
                </div>
                <button onclick="runPortasEntrada()" class="btn px-4 py-2 rounded-xl bg-[#123063] hover:bg-[#003b85] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-2">
                    <i class="fa-solid fa-rotate"></i>
                    <span>Carregar Portas de Entrada</span>
                </button>
            </div>
        `;
    }

    const sub = state.portasSubtab || "resumo";
    const ts = state.data.timestamps?.portas_entrada;
    const subtabs = [
        { id: "resumo", icon: "fa-layer-group", label: "Visão Geral (5 Portas)" },
        { id: "central", icon: "fa-file-code", label: "Central XML & GTs (02–04)" },
        { id: "correcoes", icon: "fa-file-pen", label: "Correções (05)" },
        { id: "extratos", icon: "fa-ship", label: "Extratos Importação (06)" },
    ];

    const navHtml = `
        <div class="glass rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5">
                ${subtabs.map((t) => `
                    <button type="button" onclick="setPortasSubtab('${t.id}')" class="sub-tab ${sub === t.id ? "active" : ""} px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                        <i class="fa-solid ${t.icon}"></i>
                        <span>${t.label}</span>
                    </button>
                `).join("")}
            </div>
            <div class="flex items-center gap-2">
                ${ts ? `<span class="text-xs text-slate-500 font-mono">Atualizado às ${esc(ts)}</span>` : ""}
                <button type="button" onclick="runPortasEntrada()" class="btn px-3 py-1.5 rounded-lg bg-[#123063] hover:bg-[#003b85] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <i class="fa-solid fa-rotate"></i>
                    <span>Atualizar Portas</span>
                </button>
            </div>
        </div>
    `;

    let bodyHtml = "";
    if (sub === "resumo") bodyHtml = buildPortasResumoHtml(pe);
    else if (sub === "central") bodyHtml = buildPortasCentralHtml(pe);
    else if (sub === "correcoes") bodyHtml = buildPortasCorrecoesHtml(pe.correcoes || {});
    else if (sub === "extratos") bodyHtml = buildPortasExtratosHtml(pe.extratos || {});

    return `<div class="space-y-4">${navHtml}${bodyHtml}</div>`;
}

function buildPortasResumoHtml(pe) {
    const cards = (pe.itens || []).filter((item) => item.id !== "01_nfe_central_xml").map((item) => {
        const badgeCls = item.disponivel
            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
            : "bg-amber-50 text-amber-700 border-amber-200";
        const clickAction = item.subtab === "central"
            ? `setPortasCentralId('${item.id}'); setPortasSubtab('central')`
            : `setPortasSubtab('${item.subtab}')`;
        return `
            <div onclick="${clickAction}" class="glass lift rounded-2xl p-4 cursor-pointer flex flex-col justify-between gap-3">
                <div class="flex items-start justify-between gap-2">
                    <div class="flex items-center gap-2.5">
                        <span class="w-8 h-8 rounded-xl bg-[#123063] text-[#ffd30b] text-xs font-extrabold flex items-center justify-center shrink-0">${esc(item.numero)}</span>
                        <div>
                            <h4 class="text-sm font-extrabold text-[#123063] leading-tight">${esc(item.titulo)}</h4>
                            <p class="text-xs text-slate-500 mt-0.5">${esc(item.subtitulo)}</p>
                        </div>
                    </div>
                    <span class="text-xs px-2 py-0.5 rounded-full border font-bold whitespace-nowrap ${badgeCls}">${esc(item.status_fonte)}</span>
                </div>
                <div class="flex items-end justify-between pt-2 border-t border-slate-200/70">
                    <div>
                        <p class="text-2xl font-black text-slate-800 tab">${fmt(item.metrica_principal)}</p>
                        <p class="text-xs text-slate-500 font-medium">${esc(item.metrica_label)}${item.id === "01_nfe_central_xml" && item.disponivel ? " • somado em Mercadorias" : ""}</p>
                    </div>
                    <div class="text-right">
                        ${item.atualizado_em ? `<p class="text-xs text-slate-400 font-mono">${esc(item.atualizado_em)}</p>` : ""}
                        <span class="text-xs font-bold text-[#123063] inline-flex items-center gap-1 mt-0.5">Abrir <i class="fa-solid fa-arrow-right text-xs"></i></span>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    return `
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">${cards}</div>
        <div class="glass rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span><i class="fa-solid fa-folder-open text-[#123063] mr-1.5"></i>Pasta monitorada (Operacional 02): <code class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">${esc(pe.pasta_portas || "")}</code></span>
            <span class="${pe.pasta_portas_existe ? "text-emerald-700 font-bold" : "text-amber-700 font-bold"}">${pe.pasta_portas_existe ? "● Pasta conectada" : "● Pasta não encontrada (ajuste na Central de Controle)"}</span>
        </div>
    `;
}

function buildPortasCentralHtml(pe) {
    const gts = (pe.central_gts || []).filter((g) => g.id !== "01_nfe_central_xml");
    const sel = gts.find((g) => g.id === state.portasCentralId) || gts[0];
    if (!sel) return emptyState("Sem relatórios configurados", "");

    const selectorHtml = gts.map((g) => {
        const active = g.id === sel.id;
        return `
            <button type="button" onclick="setPortasCentralId('${g.id}')" class="glass lift rounded-xl p-3 text-left cursor-pointer border ${active ? "ring-2 ring-[#123063] bg-white" : "opacity-85 hover:opacity-100"}">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-extrabold px-2 py-0.5 rounded-full bg-[#123063]/10 text-[#123063]">${esc(g.numero)}</span>
                    <span class="text-xs font-bold ${g.disponivel ? "text-emerald-600" : "text-amber-600"}">${esc(g.status_fonte)}</span>
                </div>
                <p class="text-xs font-extrabold text-[#123063] mt-2 truncate">${esc(g.titulo)}</p>
                <p class="text-lg font-black text-slate-800 tab mt-0.5">${fmt(g.total)}</p>
            </button>
        `;
    }).join("");

    if (!sel.disponivel) {
        return `
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">${selectorHtml}</div>
            <div class="glass rounded-2xl p-8 text-center space-y-2">
                <i class="fa-solid fa-clock text-2xl text-amber-500"></i>
                <h4 class="text-sm font-extrabold text-[#123063]">${esc(sel.titulo)} — Aguardando Operacional 02</h4>
                <p class="text-xs text-slate-500 max-w-xl mx-auto">Quando o Time Operacional 02 subir o relatório diário na pasta <code class="px-1.5 py-0.5 rounded bg-slate-100">${esc(pe.pasta_portas || "")}</code>, clique em <strong>Atualizar Portas</strong> para carregar automaticamente.</p>
            </div>
        `;
    }

    const q = (state.localSearches.portas_central || "").toLowerCase();
    const filtered = (sel.rows || []).filter((r) =>
        !q || Object.values(r).some((v) => String(v || "").toLowerCase().includes(q))
    );
    const sorted = sortTableData(filtered, "portas_central");
    const { pageItems: pageRows, paginationHtml } = paginateItems(sorted, "portas_central");

    const filialChips = (sel.por_filial || []).map((f) => `
        <span class="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold text-[#123063] tab">${esc(f.filial)}: ${fmt(f.quantidade)}</span>
    `).join("");

    return `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">${selectorHtml}</div>
        <div class="glass rounded-2xl p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h4 class="text-sm font-extrabold text-[#123063]">${esc(sel.titulo)}</h4>
                    <p class="text-xs text-slate-500">Arquivo: <strong>${esc(sel.arquivo || "")}</strong> • Atualizado em ${esc(sel.atualizado_em || "-")}</p>
                </div>
                <div class="flex items-center gap-2">
                    <input id="inp-search-portas-central" type="text" value="${esc(state.localSearches.portas_central)}" oninput="setLocalSearch('portas_central', this.value)" placeholder="Filtrar registros..." class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#123063]">
                    <button type="button" onclick="exportPortasExcel('central')" class="btn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"><i class="fa-solid fa-file-excel mr-1"></i>Excel</button>
                </div>
            </div>
            ${filialChips ? `<div class="flex flex-wrap gap-1.5">${filialChips}</div>` : ""}
            <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-slate-50 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                        <tr>
                            ${buildSortableTh("portas_central", "filial", "Filial")}
                            ${buildSortableTh("portas_central", "documento", "Documento / NF")}
                            ${buildSortableTh("portas_central", "parceiro", "Fornecedor / Parceiro")}
                            ${buildSortableTh("portas_central", "data", "Data")}
                            ${buildSortableTh("portas_central", "status", "Status")}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${pageRows.map((r) => `
                            <tr class="hover:bg-slate-50/80">
                                <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.filial)}</td>
                                <td class="px-3 py-2 font-mono text-slate-700">${esc(r.documento)}</td>
                                <td class="px-3 py-2 text-slate-600">${esc(r.parceiro || "-")}</td>
                                <td class="px-3 py-2 font-mono text-slate-500">${esc(r.data || "-")}</td>
                                <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-[#123063]">${esc(r.status)}</span></td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
            ${paginationHtml}
        </div>
    `;
}

function buildCorrecoesProcessStripHtml(corr) {
    const resumo = corr.resumo || { total: 0, pendentes: 0, realizados: 0 };
    const tipos = corr.por_tipo || [];
    const hasFilter = state.portasCorrecoesTipo !== "ALL" || state.portasCorrecoesFilial !== "ALL";

    const cardsHtml = tipos.map((item) => {
        const active = state.portasCorrecoesTipo === item.nome;
        const pend = item.pendentes || 0;
        const real = item.realizados || 0;
        return `
            <button type="button" data-corr-tipo="${esc(item.nome)}" onclick="toggleCorrecoesTipo('${esc(item.nome)}')" title="${esc(item.nome)} (${fmt(pend)} pendentes • ${fmt(real)} realizados)" class="corr-card rounded-xl border px-3 py-2 text-left cursor-pointer ${active ? "corr-card-active" : ""}">
                <div class="flex items-center justify-between gap-1.5">
                    <span class="text-xs font-extrabold text-[#123063] truncate">${esc(item.nome)}</span>
                    <span class="text-sm font-extrabold tab ${pend > 0 ? "text-[#123063]" : "text-slate-300"}">${fmt(pend)}</span>
                </div>
                <div class="flex items-center justify-between gap-1 mt-1 text-xs font-semibold text-slate-500 tab">
                    <span><i class="w-1.5 h-1.5 rounded-full bg-[#5787cf] inline-block mr-1"></i>${fmt(item.total || 0)} total</span>
                    <span class="text-emerald-600">${fmt(real)} real.</span>
                </div>
            </button>
        `;
    }).join("");

    return `
        <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-extrabold uppercase tracking-wider text-[#123063]"><i class="fa-solid fa-layer-group mr-1.5 text-[#5787cf]"></i>Correções por Processo</span>
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
                <span class="px-2.5 py-0.5 rounded-full bg-[#123063]/10 text-[#123063] font-bold tab">Total: ${fmt(resumo.total)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-[#5787cf]/15 text-[#123063] font-bold tab">Pendentes: ${fmt(resumo.pendentes)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold tab">Realizados: ${fmt(resumo.realizados)}</span>
                <button id="btn-corr-clear" type="button" onclick="clearCorrecoesFilters()" class="px-2.5 py-0.5 rounded-full bg-[#123063] text-white font-bold cursor-pointer hover:bg-[#0a1f3d] ${hasFilter ? "" : "hidden"}">Limpar filtros ×</button>
            </div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2">
            ${cardsHtml}
        </div>
    `;
}

function buildCorrecoesBarsHtml(corr) {
    const maxTipo = Math.max(1, ...(corr.por_tipo || []).map((x) => x.pendentes || x.total || 1));
    const maxFilial = Math.max(1, ...(corr.por_filial || []).map((x) => x.pendentes || x.total || 1));

    const barsHtml = (list, maxVal, kind) => list.slice(0, 10).map((item) => {
        const val = item.pendentes || 0;
        const pct = Math.round((val / maxVal) * 100);
        const isAct = kind === "tipo" ? state.portasCorrecoesTipo === item.nome : state.portasCorrecoesFilial === item.nome;
        const clickFn = kind === "tipo" ? `toggleCorrecoesTipo('${esc(item.nome)}')` : `toggleCorrecoesFilial('${esc(item.nome)}')`;
        const dataAttr = kind === "tipo" ? `data-corr-bar-tipo="${esc(item.nome)}"` : `data-corr-bar-filial="${esc(item.nome)}"`;
        return `
            <div ${dataAttr} onclick="${clickFn}" class="corr-bar space-y-1 cursor-pointer rounded-lg px-2.5 py-1.5 -mx-2 ${isAct ? "corr-bar-active" : ""}">
                <div class="flex justify-between text-xs">
                    <span class="font-bold text-[#123063] truncate max-w-[68%]">${esc(item.nome)}</span>
                    <span class="font-mono font-bold text-[#123063]">${fmt(val)} pend. <span class="text-slate-400 font-normal">(${fmt(item.realizados)} real.)</span></span>
                </div>
                <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div class="corr-bar-fill h-full rounded-full bg-gradient-to-r from-[#123063] to-[#5787cf]" style="width:${pct}%"></div>
                </div>
            </div>
        `;
    }).join("") || '<p class="text-xs text-slate-400">Sem registros.</p>';

    return `
        <div class="glass rounded-2xl p-4 space-y-2.5">
            <h4 class="text-xs font-extrabold uppercase tracking-wider text-[#123063]">Pendentes por Processo / Tipo</h4>
            <div class="space-y-1.5">${barsHtml(corr.por_tipo || [], maxTipo, "tipo")}</div>
        </div>
        <div class="glass rounded-2xl p-4 space-y-2.5">
            <h4 class="text-xs font-extrabold uppercase tracking-wider text-[#123063]">Pendentes por Filial / Empresa</h4>
            <div class="space-y-1.5">${barsHtml(corr.por_filial || [], maxFilial, "filial")}</div>
        </div>
    `;
}

function buildCorrecoesTableHtml(corr) {
    const filtered = getFilteredCorrecoesRows();
    const sorted = sortTableData(filtered, "portas_correcoes");
    const { pageItems: pageRows, paginationHtml } = paginateItems(sorted, "portas_correcoes");

    const bodyHtml = pageRows.length
        ? pageRows.map((r) => `
            <tr class="hover:bg-slate-50/80">
                <td class="px-3 py-2 text-slate-500">${esc(r.aba)}</td>
                <td class="px-3 py-2 font-bold text-[#123063]">${esc(r.filial)}</td>
                <td class="px-3 py-2 font-semibold text-slate-700">${esc(r.tipo_correcao)}</td>
                <td class="px-3 py-2 font-mono text-slate-700">${esc(r.nf || "-")}</td>
                <td class="px-3 py-2 font-mono text-slate-500">${esc(r.data_solicitacao || "-")}</td>
                <td class="px-3 py-2 font-mono text-slate-500">${esc(r.data_retorno || "-")}</td>
                <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${r.status === "REALIZADO" ? "bg-emerald-50 text-emerald-700" : "bg-[#5787cf]/15 text-[#123063]"}">${esc(r.status)}</span></td>
            </tr>
        `).join("")
        : `<tr><td colspan="7" class="px-4 py-6 text-center text-xs text-slate-400">Nenhum registro encontrado para este filtro.</td></tr>`;

    return `
        <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
                ${["PENDENTE", "ALL", "REALIZADO"].map((st) => `
                    <button type="button" onclick="setPortasCorrecoesStatus('${st}')" class="px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${state.portasCorrecoesStatus === st ? "bg-[#123063] text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}">${st === "ALL" ? "Todos" : st}</button>
                `).join("")}
                <span class="text-xs text-slate-500 ml-2">Exibindo <strong>${fmt(filtered.length)}</strong> • Abas: <strong>${esc((corr.abas_lidas || []).join(", "))}</strong></span>
            </div>
            <div class="flex items-center gap-2">
                <input id="inp-search-portas-correcoes" type="text" value="${esc(state.localSearches.portas_correcoes)}" oninput="setLocalSearch('portas_correcoes', this.value)" placeholder="Buscar NF, tipo, filial..." class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#123063]">
                <button type="button" onclick="exportPortasExcel('correcoes')" class="btn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"><i class="fa-solid fa-file-excel mr-1"></i>Excel</button>
            </div>
        </div>
        <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
            <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-slate-50 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                    <tr>
                        ${buildSortableTh("portas_correcoes", "aba", "Aba")}
                        ${buildSortableTh("portas_correcoes", "filial", "Filial")}
                        ${buildSortableTh("portas_correcoes", "tipo_correcao", "Tipo de Correção")}
                        ${buildSortableTh("portas_correcoes", "nf", "NF")}
                        ${buildSortableTh("portas_correcoes", "data_solicitacao", "Solicitação")}
                        ${buildSortableTh("portas_correcoes", "data_retorno", "Data Retorno")}
                        ${buildSortableTh("portas_correcoes", "status", "Status")}
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                    ${bodyHtml}
                </tbody>
            </table>
        </div>
        ${paginationHtml}
    `;
}

function buildPortasCorrecoesHtml(corr) {
    if (!corr.disponivel) {
        return emptyState("Planilha de Correções não encontrada", `Verifique o caminho na Central de Controle: ${corr.caminho || ""}`);
    }
    const errBanner = corr.erro_leitura
        ? `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 flex items-center gap-2"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(corr.erro_leitura)}</span></div>`
        : "";
    return `
        ${errBanner}
        <div id="corr-strip-wrap" class="glass p-3.5 space-y-2.5">
            ${buildCorrecoesProcessStripHtml(corr)}
        </div>
        <div id="corr-bars-wrap" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            ${buildCorrecoesBarsHtml(corr)}
        </div>
        <div id="corr-results-wrap" class="glass rounded-2xl p-4 space-y-3 results-fade">
            ${buildCorrecoesTableHtml(corr)}
        </div>
    `;
}

function buildPortasExtratosHtml(ext) {
    if (!ext.disponivel) {
        return emptyState("Planilha de Extratos não encontrada", `Verifique o caminho na Central de Controle: ${ext.caminho || ""}`);
    }
    const r = ext.resumo || { total: 0, ok: 0, erro: 0, pendente: 0, pdfs_pasta: 0, pdfs_log: 0, extratos_unicos: 0 };
    const filtered = getFilteredExtratosRows();
    const sorted = sortTableData(filtered, "portas_extratos");
    const { pageItems: pageRows, paginationHtml } = paginateItems(sorted, "portas_extratos");

    const filialChips = (ext.por_filial || []).map((f) => `
        <div class="px-3 py-2 rounded-xl bg-white/80 border border-slate-200/80 text-xs">
            <span class="font-extrabold text-[#123063]">${esc(f.filial)}</span>
            <span class="ml-2 text-slate-500 tab">${fmt(f.total)} total</span>
            <span class="ml-2 text-amber-600 font-bold tab">${fmt(f.pendente)} pend.</span>
            ${f.erro ? `<span class="ml-1.5 text-rose-600 font-bold tab">${fmt(f.erro)} erro</span>` : ""}
        </div>
    `).join("");

    return `
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-[#123063]">Extratos (Pasta + Log)</p><p class="text-2xl font-black text-[#123063] tab mt-1">${fmt(r.extratos_unicos || 0)}</p></div>
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-slate-500">PDFs na Pasta</p><p class="text-2xl font-black text-slate-700 tab mt-1">${fmt(r.pdfs_pasta)}</p></div>
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-slate-500">Total DIs (Planilha)</p><p class="text-2xl font-black text-[#123063] tab mt-1">${fmt(r.total)}</p></div>
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-emerald-600">Baixados (OK)</p><p class="text-2xl font-black text-emerald-600 tab mt-1">${fmt(r.ok)}</p></div>
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-amber-600">Pendentes</p><p class="text-2xl font-black text-amber-600 tab mt-1">${fmt(r.pendente)}</p></div>
            <div class="glass rounded-2xl p-4"><p class="text-xs font-bold uppercase text-rose-600">Com Erro</p><p class="text-2xl font-black text-rose-600 tab mt-1">${fmt(r.erro)}</p></div>
        </div>
        ${filialChips ? `<div class="flex flex-wrap gap-2">${filialChips}</div>` : ""}
        <div class="glass rounded-2xl p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                    ${["ALL", "PENDENTE", "ERRO", "OK"].map((st) => `
                        <button type="button" onclick="setPortasExtratosStatus('${st}')" class="px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${state.portasExtratosStatus === st ? "bg-[#123063] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}">${st === "ALL" ? "Todos" : st}</button>
                    `).join("")}
                    <span class="text-xs text-slate-500 ml-2">Planilha: <strong>${esc(ext.atualizado_em || "-")}</strong></span>
                </div>
                <div class="flex items-center gap-2">
                    <input id="inp-search-portas-extratos" type="text" value="${esc(state.localSearches.portas_extratos)}" oninput="setLocalSearch('portas_extratos', this.value)" placeholder="Buscar processo, DI, filial..." class="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#123063]">
                    <button type="button" onclick="exportPortasExcel('extratos')" class="btn px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"><i class="fa-solid fa-file-excel mr-1"></i>Excel</button>
                </div>
            </div>
            <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-slate-50 text-slate-600 uppercase text-xs font-extrabold border-b border-slate-200">
                        <tr>
                            ${buildSortableTh("portas_extratos", "processo", "Processo")}
                            ${buildSortableTh("portas_extratos", "filial", "Filial")}
                            ${buildSortableTh("portas_extratos", "numero_di", "Nº DI")}
                            ${buildSortableTh("portas_extratos", "di_formatada", "DI Formatada")}
                            ${buildSortableTh("portas_extratos", "status", "Status Download")}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${pageRows.map((row) => {
                            const stCls = row.status === "OK"
                                ? "bg-emerald-50 text-emerald-700"
                                : row.status === "ERRO"
                                    ? "bg-rose-50 text-rose-700"
                                    : "bg-amber-50 text-amber-700";
                            return `
                                <tr class="hover:bg-slate-50/80">
                                    <td class="px-3 py-2 font-bold text-[#123063]">${esc(row.processo)}</td>
                                    <td class="px-3 py-2 font-semibold text-slate-700">${esc(row.filial)}</td>
                                    <td class="px-3 py-2 font-mono text-slate-600">${esc(row.numero_di)}</td>
                                    <td class="px-3 py-2 font-mono text-slate-500">${esc(row.di_formatada)}</td>
                                    <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${stCls}">${esc(row.status)}</span></td>
                                </tr>
                            `;
                        }).join("")}
                    </tbody>
                </table>
            </div>
            ${paginationHtml}
        </div>
    `;
}

// ═══════════════════════════════════════════════════════════════════════
// AGENTE SQL (DuckDB + Ollama local)
// ═══════════════════════════════════════════════════════════════════════
const sqlAgentHistory = [];

function toggleSqlAgent(forceState) {
    const wrap = document.getElementById("sql-agent-wrap");
    const modal = document.getElementById("sql-agent-modal");
    const callout = document.getElementById("sql-agent-callout");
    if (!wrap || !modal) return;
    const isClosed = wrap.classList.contains("hidden");
    const open = typeof forceState === "boolean" ? forceState : isClosed;

    if (open) {
        if (callout) callout.classList.add("hidden");
        wrap.classList.remove("hidden");
        requestAnimationFrame(() => {
            modal.classList.remove("opacity-0", "translate-y-3", "scale-95");
            modal.classList.add("opacity-100", "translate-y-0", "scale-100");
        });
        refreshSqlAgentStatus();
        setTimeout(() => document.getElementById("inp-sql-agent-question")?.focus(), 200);
    } else {
        modal.classList.remove("opacity-100", "translate-y-0", "scale-100");
        modal.classList.add("opacity-0", "translate-y-3", "scale-95");
        setTimeout(() => {
            wrap.classList.add("hidden");
            if (callout) callout.classList.remove("hidden");
        }, 300);
    }
}

function toggleSqlKeyPanel() {
    document.getElementById("sql-key-panel")?.classList.toggle("hidden");
}

async function saveSqlAgentKeys() {
    const groq_api_key = document.getElementById("inp-groq-key")?.value?.trim() || "";
    const gemini_api_key = document.getElementById("inp-gemini-key")?.value?.trim() || "";
    if (!groq_api_key && !gemini_api_key) {
        showToast("Informe uma chave Groq ou Gemini.", "info");
        return;
    }
    const res = await fetch("/api/sql-agent/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groq_api_key, gemini_api_key }),
    });
    const data = await res.json();
    if (data.ok) {
        document.getElementById("sql-key-panel")?.classList.add("hidden");
        showToast("Chave salva com sucesso.", "success");
        refreshSqlAgentStatus();
    }
}

async function refreshSqlAgentStatus() {
    const badge = document.getElementById("sql-agent-status-badge");
    if (!badge) return;
    try {
        const res = await fetch("/api/sql-agent/status");
        const data = await res.json();
        const prov = data.provider || "local";
        if (prov === "groq") {
            badge.textContent = "Groq AI + DuckDB Ativos";
        } else if (prov === "gemini") {
            badge.textContent = "Gemini AI + DuckDB Ativos";
        } else if (prov === "ollama") {
            badge.textContent = "Ollama + DuckDB Ativos";
        } else {
            badge.textContent = "Motor Local DuckDB Ativo";
        }
        badge.className = "inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/25 text-emerald-100";
    } catch (_) {
        badge.textContent = "Erro ao verificar";
    }
}

function setSqlAgentPreset(text) {
    const inp = document.getElementById("inp-sql-agent-question");
    if (inp) {
        inp.value = text;
        inp.focus();
    }
}

function buildSqlResultTableHtml(columns, rows) {
    if (!columns || !columns.length || !rows || !rows.length) return "";
    const preview = rows.slice(0, 50);
    return `
        <div class="overflow-x-auto max-h-56 rounded-xl border border-slate-200 bg-white mt-2">
            <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-slate-50 text-slate-600 font-extrabold uppercase border-b border-slate-200 sticky top-0">
                    <tr>${columns.map((c) => `<th class="px-2.5 py-1.5 whitespace-nowrap">${esc(c)}</th>`).join("")}</tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                    ${preview.map((r) => `<tr class="hover:bg-slate-50">${r.map((v) => `<td class="px-2.5 py-1.5 font-mono text-slate-700 whitespace-nowrap">${esc(v)}</td>`).join("")}</tr>`).join("")}
                </tbody>
            </table>
        </div>
    `;
}

async function sendSqlAgentQuestion(ev) {
    if (ev) ev.preventDefault();
    const inp = document.getElementById("inp-sql-agent-question");
    const box = document.getElementById("sql-agent-messages");
    const btn = document.getElementById("btn-sql-agent-send");
    const sel = document.getElementById("sql-agent-model");
    const chkDirect = document.getElementById("chk-sql-direct");
    const text = (inp?.value || "").trim();
    if (!text || !box) return;

    const isDirect = Boolean(chkDirect?.checked) || /^(SELECT|WITH)\s/i.test(text);
    box.insertAdjacentHTML("beforeend", `<div class="ml-auto max-w-[85%] rounded-2xl bg-[#123063] text-white px-3.5 py-2.5 font-medium">${esc(text)}</div>`);
    inp.value = "";
    if (btn) btn.disabled = true;

    const loadingId = `sql-load-${Date.now()}`;
    box.insertAdjacentHTML("beforeend", `<div id="${loadingId}" class="rounded-2xl bg-white/85 border border-slate-200 px-3.5 py-2.5 text-slate-500"><i class="fa-solid fa-spinner spin mr-1.5"></i>Analisando...</div>`);
    box.scrollTop = box.scrollHeight;

    try {
        const endpoint = isDirect ? "/api/sql-agent/query" : "/api/sql-agent/ask";
        const body = isDirect
            ? { sql: text }
            : { question: text, model: sel?.value || "", history: sqlAgentHistory.slice(-4) };
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const data = await res.json();
        document.getElementById(loadingId)?.remove();

        if (!data.ok) {
            box.insertAdjacentHTML("beforeend", `<div class="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-700 font-semibold">${esc(data.error || "Falha na consulta.")}${data.sql ? `<pre class="mt-1.5 p-2 rounded bg-white text-xs font-mono text-slate-700 overflow-x-auto">${esc(data.sql)}</pre>` : ""}</div>`);
        } else {
            if (!isDirect) {
                sqlAgentHistory.push({ role: "user", content: text });
                sqlAgentHistory.push({ role: "assistant", content: data.analysis || "" });
            }
            const msgText = isDirect ? `Consulta direta executada (${fmt(data.row_count)} linhas).` : (data.analysis || "");
            const safeMsg = esc(msgText).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
            const sqlBlock = data.sql
                ? `<details class="mt-2"><summary class="cursor-pointer text-[#123063] font-bold">Ver SQL gerado</summary><pre class="mt-1 p-2 rounded-lg bg-slate-900 text-emerald-300 text-xs font-mono overflow-x-auto">${esc(data.sql)}</pre></details>`
                : "";
            const tblBlock = buildSqlResultTableHtml(data.columns, data.rows);
            box.insertAdjacentHTML("beforeend", `
                <div class="rounded-2xl bg-white/90 border border-slate-200 p-3.5 space-y-1 text-slate-700">
                    <div class="whitespace-pre-line leading-relaxed">${safeMsg}</div>
                    ${sqlBlock}
                    ${tblBlock}
                </div>
            `);
        }
    } catch (err) {
        document.getElementById(loadingId)?.remove();
        box.insertAdjacentHTML("beforeend", `<div class="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-700">Erro de comunicação: ${esc(err.message)}</div>`);
    } finally {
        if (btn) btn.disabled = false;
        box.scrollTop = box.scrollHeight;
    }
}
