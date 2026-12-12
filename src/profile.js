import { generateProfileDXF, generateCombinedProfileDXF } from './dxfProfile.js';
import { drawProfileSVG } from './svgProfile.js';
import {
    ROUTE_COLORS,
    getRouteColor,
    parsePlanRowsFromState,
    parseRawTsvToRows,
    computePlanNodes,
    reverseSegment,
    reverseSegments,
    planRowToSegment,
    autoSplitRoutes,
    computeGlobalElevations,
    findPathBetweenStations,
    checkContinuity,
} from './profileRoutes.js';

// ------------------------------------------
// 状態管理
// ------------------------------------------
let planSource = {
    rows: [],
    nodes: new Map(),
    attributes: [],
    settings: {},
    sourceType: 'sample',
};

let routes = [];
let activeRouteId = null;
let mainBaseElev = 1000.0;
let currentResults = [];
let currentDrawingData = null;
let selectedRowIndices = new Set();

// メイン縦断図SVG パン・ズーム
let currentZoom = 1;
let translateX = 0;
let translateY = 0;
let isDragging = false;
let startDragX = 0;
let startDragY = 0;
let isUserZoomed = false;

// ミニ平面図・拡大平面図状態
const miniPlanState = {
    mode: 'path', // 'path' | 'edge'
    startStation: null,
    isCollapsed: false,
    small: { zoom: 1, tx: 0, ty: 0, fitted: false },
    modal: { zoom: 1, tx: 0, ty: 0, fitted: false },
};

// 平面図選択モーダル用状態
const pickerState = {
    selectedIds: new Set(),
    lastClickedIndex: -1,
};

// ------------------------------------------
// ユーティリティ
// ------------------------------------------
function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatNum(num, dec = 2) {
    return Number(num).toLocaleString('en-US', {
        minimumFractionDigits: dec,
        maximumFractionDigits: dec,
    });
}

function sanitizeFileName(name) {
    return String(name || 'profile').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'profile';
}

function getActiveRoute() {
    return routes.find(r => r.id === activeRouteId) || routes[0] || null;
}

function getSharedAttrsFromDOM() {
    return {
        year: document.getElementById('attrYear').value,
        constName: document.getElementById('attrConstName').value,
        title: document.getElementById('attrTitle').value,
        location: document.getElementById('attrLocation').value,
        project: document.getElementById('attrProject').value,
        office: document.getElementById('attrOffice').value,
        drawNo: document.getElementById('attrDrawNo').value,
        scaleText: document.getElementById('attrScaleText').value,
    };
}

function getScaleAndPaperFromDOM() {
    const paperSelect = document.getElementById('paperSize');
    const paperOpt = paperSelect.options[paperSelect.selectedIndex];
    const pw = parseFloat(paperOpt.getAttribute('data-w')) || 420;
    const ph = parseFloat(paperOpt.getAttribute('data-h')) || 297;
    const scaleH = Math.max(1, parseFloat(document.getElementById('scaleH').value) || 1000);
    const scaleV = Math.max(1, parseFloat(document.getElementById('scaleV').value) || 1000);
    return { pw, ph, scaleH, scaleV };
}

// ------------------------------------------
// 初期化 & 平面図データ取り込み
// ------------------------------------------
window.onload = () => {
    loadPlanSourceFromStorage();
    applyPlanAttributesToForm();
    routes = autoSplitRoutes(planSource.rows);
    if (routes.length === 0) {
        routes = [createEmptyRoute(true, '主線')];
    }
    activeRouteId = routes[0].id;

    setupUI();
    setupSvgInteractions();
    setupMiniPlanInteractions('miniPlanContainer', 'miniPlanSvg', 'small');
    setupMiniPlanInteractions('miniModalContainer', 'miniModalSvg', 'modal');

    renderAll(true);
};

function createEmptyRoute(isMain = false, customName = null) {
    const idx = routes.length;
    const name = customName || (isMain ? '主線' : `路線${idx + 1}`);
    return {
        id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        isMain,
        segments: [],
        autoLinkElev: !isMain,
        manualBaseElev: mainBaseElev,
        attrTitle: `${name} 縦断図`,
        attrDrawNo: `${idx + 1} / ${idx + 1}`,
        color: getRouteColor(idx),
    };
}

function loadPlanSourceFromStorage() {
    let payload = null;
    let savedState = null;

    try {
        const rawPayload = localStorage.getItem('compassProfilePayload');
        if (rawPayload) payload = JSON.parse(rawPayload);
    } catch (e) {
        console.warn('compassProfilePayload parse failed', e);
    }

    try {
        const rawState = localStorage.getItem('compassSurveyApp_State');
        if (rawState) savedState = JSON.parse(rawState);
    } catch (e) {
        console.warn('compassSurveyApp_State parse failed', e);
    }

    const usePayload = payload && Array.isArray(payload.rows) && payload.rows.length > 0 &&
        (!savedState || !savedState.savedAt || (payload.timestamp || 0) >= savedState.savedAt);

    if (usePayload) {
        const rows = payload.rows.map((r, idx) => ({
            id: r.id || `plan-${idx}`,
            rowIndex: r.rowIndex !== undefined ? r.rowIndex : idx,
            pt: String(r.pt || '').trim(),
            target: String(r.target || '').trim(),
            azi: String(r.azi ?? '0'),
            vAngle: String(r.vAngle ?? '0'),
            sDist: String(r.sDist ?? '0'),
            isAux: !!r.isAux,
            includeProfile: r.includeProfile !== false,
        })).filter(r => r.pt && r.target);

        planSource = {
            rows,
            nodes: computePlanNodes(rows, payload.nodes, payload.settings || {}),
            attributes: Array.isArray(payload.attributes) ? payload.attributes : [],
            settings: payload.settings || {},
            sourceType: 'planPayload',
        };
        updatePlanSourceBadge(`平面図データ取込済 (${rows.length}区間)`);
        return;
    }

    if (savedState && Array.isArray(savedState.tableData) && savedState.tableData.length > 0) {
        const rows = parsePlanRowsFromState(savedState);
        if (rows.length > 0) {
            const settings = savedState.settings || {};
            planSource = {
                rows,
                nodes: computePlanNodes(rows, null, {
                    declination: settings.declination,
                    magDeclinationChecked: settings.magDeclinationChecked,
                }),
                attributes: Array.isArray(savedState.attributes) ? savedState.attributes : [],
                settings,
                sourceType: 'savedState',
            };
            updatePlanSourceBadge(`平面図データ取込済 (${rows.length}区間)`);
            return;
        }
    }

    const legacyTsv = localStorage.getItem('compassProfileData');
    if (legacyTsv && legacyTsv.trim()) {
        const rows = parseRawTsvToRows(legacyTsv);
        if (rows.length > 0) {
            planSource = {
                rows,
                nodes: computePlanNodes(rows),
                attributes: [],
                settings: {},
                sourceType: 'legacyTsv',
            };
            updatePlanSourceBadge(`取込済 (${rows.length}区間)`);
            return;
        }
    }

    // サンプルデータフォールバック
    const sampleTsv = document.getElementById('rawData').value;
    const rows = parseRawTsvToRows(sampleTsv);
    planSource = {
        rows,
        nodes: computePlanNodes(rows),
        attributes: [],
        settings: {},
        sourceType: 'sample',
    };
    updatePlanSourceBadge(`サンプル表示 (${rows.length}区間)`);
}

function updatePlanSourceBadge(text) {
    const badge = document.getElementById('planSourceBadge');
    if (badge) badge.textContent = text;
}

function applyPlanAttributesToForm() {
    const attrs = planSource.attributes || [];
    if (!Array.isArray(attrs) || attrs.length === 0) return;

    const findAttr = (keys) => {
        for (const k of keys) {
            const found = attrs.find(a => a && a.name && a.name.trim().includes(k) && a.value && a.value.trim());
            if (found) return found.value.trim();
        }
        return null;
    };

    const year = findAttr(['年度']);
    const project = findAttr(['事業名', '事業']);
    const constName = findAttr(['工事内容', '施業', '工種']);
    const location = findAttr(['施工地', '森林組合', '所有者', '場所', '林班']);
    const office = findAttr(['事業所', '担当']);

    if (year) document.getElementById('attrYear').value = year;
    if (project) document.getElementById('attrProject').value = project;
    if (constName) document.getElementById('attrConstName').value = constName;
    if (location) document.getElementById('attrLocation').value = location;
    if (office) document.getElementById('attrOffice').value = office;
}

// ------------------------------------------
// UI イベント初期化
// ------------------------------------------
function setupUI() {
    // プレビュー / 計算結果表 タブ切替
    const tabPreview = document.getElementById('tabPreview');
    const tabTable = document.getElementById('tabTable');
    const previewArea = document.getElementById('previewArea');
    const tableArea = document.getElementById('tableArea');

    tabPreview.addEventListener('click', () => {
        tabPreview.classList.replace('text-gray-500', 'bg-gray-200');
        tabPreview.classList.add('font-semibold');
        tabPreview.classList.remove('hover:bg-gray-100');
        tabTable.classList.replace('bg-gray-200', 'text-gray-500');
        tabTable.classList.remove('font-semibold');
        tabTable.classList.add('hover:bg-gray-100');
        previewArea.classList.remove('hidden');
        tableArea.classList.add('hidden');
    });

    tabTable.addEventListener('click', () => {
        tabTable.classList.replace('text-gray-500', 'bg-gray-200');
        tabTable.classList.add('font-semibold');
        tabTable.classList.remove('hover:bg-gray-100');
        tabPreview.classList.replace('bg-gray-200', 'text-gray-500');
        tabPreview.classList.remove('font-semibold');
        tabPreview.classList.add('hover:bg-gray-100');
        tableArea.classList.remove('hidden');
        previewArea.classList.add('hidden');
    });

    // ヘッダー操作
    document.getElementById('btnReloadPlan').addEventListener('click', () => {
        loadPlanSourceFromStorage();
        applyPlanAttributesToForm();
        routes = autoSplitRoutes(planSource.rows);
        if (routes.length === 0) routes = [createEmptyRoute(true, '主線')];
        activeRouteId = routes[0].id;
        selectedRowIndices.clear();
        miniPlanState.startStation = null;
        miniPlanState.small.fitted = false;
        miniPlanState.modal.fitted = false;
        isUserZoomed = false;
        renderAll(true);
    });

    document.getElementById('btnResetSplit').addEventListener('click', () => {
        routes = autoSplitRoutes(planSource.rows);
        if (routes.length === 0) routes = [createEmptyRoute(true, '主線')];
        activeRouteId = routes[0].id;
        selectedRowIndices.clear();
        miniPlanState.startStation = null;
        isUserZoomed = false;
        renderAll(true);
    });

    document.getElementById('btnAddRoute').addEventListener('click', () => {
        const branchCount = routes.filter(r => !r.isMain).length + 1;
        const newRoute = createEmptyRoute(false, `枝線${branchCount}`);
        routes.push(newRoute);
        activeRouteId = newRoute.id;
        selectedRowIndices.clear();
        miniPlanState.startStation = null;
        isUserZoomed = false;
        renderAll(true);
    });

    // ミニ平面図 UI
    document.getElementById('btnToggleMiniPlan').addEventListener('click', () => {
        miniPlanState.isCollapsed = !miniPlanState.isCollapsed;
        const body = document.getElementById('miniPlanBody');
        const btn = document.getElementById('btnToggleMiniPlan');
        if (miniPlanState.isCollapsed) {
            body.classList.add('hidden');
            btn.textContent = '▶';
        } else {
            body.classList.remove('hidden');
            btn.textContent = '▼';
            fitMiniPlan('miniPlanContainer', 'small');
            renderMiniPlanAll();
        }
    });

    const setMiniMode = (mode) => {
        miniPlanState.mode = mode;
        miniPlanState.startStation = null;
        const updateBtns = (btnPath, btnEdge) => {
            if (mode === 'path') {
                btnPath.className = btnPath.className.replace('bg-white text-gray-700 border-gray-300 hover:bg-gray-100', 'bg-blue-600 text-white border-blue-600');
                if (!btnPath.className.includes('bg-blue-600')) btnPath.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
                btnEdge.classList.remove('bg-blue-600', 'text-white', 'border-blue-600');
                btnEdge.classList.add('bg-white', 'text-gray-700', 'border-gray-300');
            } else {
                btnEdge.classList.remove('bg-white', 'text-gray-700', 'border-gray-300');
                btnEdge.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
                btnPath.classList.remove('bg-blue-600', 'text-white', 'border-blue-600');
                btnPath.classList.add('bg-white', 'text-gray-700', 'border-gray-300');
            }
        };
        updateBtns(document.getElementById('btnMiniModePath'), document.getElementById('btnMiniModeEdge'));
        updateBtns(document.getElementById('btnMiniModalModePath'), document.getElementById('btnMiniModalModeEdge'));
        updateMiniPlanStatus();
        renderMiniPlanAll();
    };

    document.getElementById('btnMiniModePath').addEventListener('click', () => setMiniMode('path'));
    document.getElementById('btnMiniModeEdge').addEventListener('click', () => setMiniMode('edge'));
    document.getElementById('btnMiniModalModePath').addEventListener('click', () => setMiniMode('path'));
    document.getElementById('btnMiniModalModeEdge').addEventListener('click', () => setMiniMode('edge'));

    document.getElementById('btnMiniFit').addEventListener('click', () => {
        fitMiniPlan('miniPlanContainer', 'small');
        renderMiniPlanAll();
    });
    document.getElementById('btnMiniModalFit').addEventListener('click', () => {
        fitMiniPlan('miniModalContainer', 'modal');
        renderMiniPlanAll();
    });

    const clearStartStation = () => {
        miniPlanState.startStation = null;
        updateMiniPlanStatus();
        renderMiniPlanAll();
    };
    document.getElementById('btnClearMiniSelection').addEventListener('click', clearStartStation);
    document.getElementById('btnClearMiniModalSelection').addEventListener('click', clearStartStation);

    // ミニ平面図拡大モーダル
    const miniModal = document.getElementById('miniPlanModal');
    document.getElementById('btnExpandMiniPlan').addEventListener('click', () => {
        miniModal.classList.remove('hidden');
        setTimeout(() => {
            fitMiniPlan('miniModalContainer', 'modal');
            renderMiniPlanAll();
        }, 20);
    });
    document.getElementById('btnCloseMiniModal').addEventListener('click', () => {
        miniModal.classList.add('hidden');
    });

    // Excelペーストモーダル
    const modal = document.getElementById('dataModal');
    const inputTextArea = document.getElementById('rawData');
    let tempData = '';

    document.getElementById('btnOpenModal').addEventListener('click', () => {
        syncRouteToRawText();
        tempData = inputTextArea.value;
        modal.classList.remove('hidden');
    });
    document.getElementById('btnCancelModal').addEventListener('click', () => {
        inputTextArea.value = tempData;
        modal.classList.add('hidden');
    });
    document.getElementById('btnApplyModal').addEventListener('click', () => {
        modal.classList.add('hidden');
        const route = getActiveRoute();
        if (!route) return;
        const parsed = parseRawTsvToRows(inputTextArea.value);
        route.segments = parsed.map(r => planRowToSegment(r, false));
        // 平面図が初期サンプルのままだったらペーストデータで平面図ソースも更新
        if (planSource.sourceType === 'sample' && parsed.length > 0) {
            planSource.rows = parsed;
            planSource.nodes = computePlanNodes(parsed);
            updatePlanSourceBadge(`手動入力 (${parsed.length}区間)`);
            miniPlanState.small.fitted = false;
            miniPlanState.modal.fitted = false;
        }
        selectedRowIndices.clear();
        isUserZoomed = false;
        renderAll(true);
    });

    // 平面図から選択モーダル
    const pickerModal = document.getElementById('planPickerModal');
    document.getElementById('btnOpenPlanPicker').addEventListener('click', () => {
        openPlanPickerModal();
    });
    const closePicker = () => pickerModal.classList.add('hidden');
    document.getElementById('btnClosePlanPicker').addEventListener('click', closePicker);
    document.getElementById('btnCancelPlanPicker').addEventListener('click', closePicker);
    document.querySelectorAll('input[name="planPickerFilter"]').forEach(el => {
        el.addEventListener('change', renderPlanPickerRows);
    });
    document.getElementById('chkPlanPickerShowAux').addEventListener('change', renderPlanPickerRows);
    document.getElementById('btnPlanPickerSelectAll').addEventListener('click', () => {
        const visibleRows = getFilteredPlanPickerRows();
        visibleRows.forEach(r => pickerState.selectedIds.add(r.id));
        renderPlanPickerRows();
    });
    document.getElementById('btnPlanPickerClearAll').addEventListener('click', () => {
        pickerState.selectedIds.clear();
        renderPlanPickerRows();
    });
    document.getElementById('btnApplyPlanPickerReplace').addEventListener('click', () => applyPlanPickerSelection('replace'));
    document.getElementById('btnApplyPlanPickerAppend').addEventListener('click', () => applyPlanPickerSelection('append'));

    // テーブル操作
    document.getElementById('btnAddRowTable').addEventListener('click', () => {
        const route = getActiveRoute();
        if (!route) return;
        const lastTarget = route.segments.length > 0 ? route.segments[route.segments.length - 1].target : '';
        route.segments.push({ sourceId: null, pt: lastTarget, target: '', azi: '0', vAngle: '0', sDist: '0', isAux: false, reversed: false });
        renderRouteTable();
        processData();
        renderMiniPlanAll();
    });

    document.getElementById('btnReverseRoute').addEventListener('click', () => {
        const route = getActiveRoute();
        if (!route || route.segments.length === 0) return;
        route.segments = reverseSegments(route.segments);
        selectedRowIndices.clear();
        isUserZoomed = false;
        renderAll(true);
    });

    document.getElementById('chkAllRouteRows').addEventListener('change', (e) => {
        const route = getActiveRoute();
        if (!route) return;
        if (e.target.checked) {
            route.segments.forEach((_, idx) => selectedRowIndices.add(idx));
        } else {
            selectedRowIndices.clear();
        }
        renderRouteTable();
    });

    document.getElementById('btnBulkDelete').addEventListener('click', () => {
        const route = getActiveRoute();
        if (!route || selectedRowIndices.size === 0) return;
        route.segments = route.segments.filter((_, idx) => !selectedRowIndices.has(idx));
        selectedRowIndices.clear();
        renderAll(false);
    });

    document.getElementById('btnBulkCutTail').addEventListener('click', () => {
        const route = getActiveRoute();
        if (!route || selectedRowIndices.size === 0) return;
        const maxIdx = Math.max(...Array.from(selectedRowIndices));
        route.segments = route.segments.slice(0, maxIdx + 1);
        selectedRowIndices.clear();
        renderAll(false);
    });

    document.getElementById('btnBulkMoveNewTab').addEventListener('click', () => {
        const route = getActiveRoute();
        if (!route || selectedRowIndices.size === 0) return;
        const sortedIdx = Array.from(selectedRowIndices).sort((a, b) => a - b);
        const movedSegs = sortedIdx.map(i => ({ ...route.segments[i] }));
        route.segments = route.segments.filter((_, idx) => !selectedRowIndices.has(idx));
        selectedRowIndices.clear();

        const branchCount = routes.filter(r => !r.isMain).length + 1;
        const newRoute = createEmptyRoute(false, `枝線${branchCount}`);
        newRoute.segments = movedSegs;
        routes.push(newRoute);
        activeRouteId = newRoute.id;
        isUserZoomed = false;
        renderAll(true);
    });

    // 作図設定イベント
    document.getElementById('chkAutoLinkElev').addEventListener('change', (e) => {
        const route = getActiveRoute();
        if (!route || route.isMain) return;
        route.autoLinkElev = e.target.checked;
        if (!route.autoLinkElev) {
            const val = parseFloat(document.getElementById('baseElevation').value);
            route.manualBaseElev = isNaN(val) ? mainBaseElev : val;
        }
        syncElevationControlUI();
        processData();
    });

    document.getElementById('baseElevation').addEventListener('input', (e) => {
        const route = getActiveRoute();
        if (!route) return;
        const val = parseFloat(e.target.value);
        if (isNaN(val)) return;
        if (route.isMain) {
            mainBaseElev = val;
            route.manualBaseElev = val;
        } else {
            route.manualBaseElev = val;
        }
        processData();
    });

    document.getElementById('scaleH').addEventListener('change', () => updateScaleText());
    document.getElementById('scaleV').addEventListener('change', () => updateScaleText());
    document.getElementById('paperSize').addEventListener('change', () => {
        isUserZoomed = false;
        processData();
    });

    // 図面枠属性
    document.getElementById('attrTitle').addEventListener('input', (e) => {
        const route = getActiveRoute();
        if (route) route.attrTitle = e.target.value;
        processData();
    });
    document.getElementById('attrDrawNo').addEventListener('input', (e) => {
        const route = getActiveRoute();
        if (route) route.attrDrawNo = e.target.value;
        processData();
    });
    ['attrYear', 'attrConstName', 'attrLocation', 'attrProject', 'attrOffice', 'attrScaleText'].forEach(id => {
        document.getElementById(id).addEventListener('input', processData);
    });

    // 計算・DXF出力
    document.getElementById('btnCalc').addEventListener('click', () => {
        isUserZoomed = false;
        processData();
    });
    document.getElementById('btnDxf').addEventListener('click', generateDXF);
    document.getElementById('btnDxfAll').addEventListener('click', generateAllDXF);

    updateScaleText(false);
}

function updateScaleText(shouldProcess = true) {
    const sh = document.getElementById('scaleH').value;
    const sv = document.getElementById('scaleV').value;
    const scaleTextEl = document.getElementById('attrScaleText');
    if (sh === sv) {
        scaleTextEl.value = `1/${Number(sh).toLocaleString()}`;
    } else {
        scaleTextEl.value = `横1/${Number(sh).toLocaleString()} 縦1/${Number(sv).toLocaleString()}`;
    }
    if (shouldProcess) processData();
}

// ------------------------------------------
// 全体再描画・タブ描画
// ------------------------------------------
function renderAll(fitMini = false) {
    renderRouteTabs();
    syncRouteFormFields();
    renderRouteTable();
    processData();
    if (fitMini) {
        fitMiniPlan('miniPlanContainer', 'small');
        if (!document.getElementById('miniPlanModal').classList.contains('hidden')) {
            fitMiniPlan('miniModalContainer', 'modal');
        }
    }
    renderMiniPlanAll();
}

function renderRouteTabs() {
    const list = document.getElementById('routeTabsList');
    if (!list) return;
    list.innerHTML = '';

    routes.forEach(route => {
        const isActive = route.id === activeRouteId;
        const segs = route.segments || [];
        const rangeText = segs.length > 0 ? `${segs[0].pt}→${segs[segs.length - 1].target}` : '空';

        const tab = document.createElement('div');
        tab.className = `shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer transition-colors ${
            isActive
                ? 'bg-blue-50 border-blue-500 text-blue-900 font-bold shadow-sm'
                : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
        }`;
        tab.dataset.routeId = route.id;

        const dot = document.createElement('span');
        dot.className = 'w-2.5 h-2.5 rounded-full shrink-0';
        dot.style.backgroundColor = route.color || '#2563eb';
        tab.appendChild(dot);

        const labelSpan = document.createElement('span');
        labelSpan.textContent = route.name;
        labelSpan.title = 'ダブルクリックで路線名を変更';
        tab.appendChild(labelSpan);

        const rangeSpan = document.createElement('span');
        rangeSpan.className = 'text-[11px] opacity-75 font-normal';
        rangeSpan.textContent = `(${rangeText})`;
        tab.appendChild(rangeSpan);

        const renameBtn = document.createElement('button');
        renameBtn.className = 'text-[11px] text-gray-400 hover:text-blue-600 px-0.5';
        renameBtn.textContent = '✎';
        renameBtn.title = '路線名を変更';
        renameBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            promptRenameRoute(route);
        });
        tab.appendChild(renameBtn);

        if (routes.length > 1) {
            const closeBtn = document.createElement('button');
            closeBtn.className = 'text-[11px] text-gray-400 hover:text-red-600 font-bold px-0.5';
            closeBtn.textContent = '×';
            closeBtn.title = 'このタブを削除';
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteRouteTab(route.id);
            });
            tab.appendChild(closeBtn);
        }

        tab.addEventListener('click', () => {
            if (activeRouteId === route.id) return;
            activeRouteId = route.id;
            selectedRowIndices.clear();
            miniPlanState.startStation = null;
            isUserZoomed = false;
            renderAll(false);
        });
        tab.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            promptRenameRoute(route);
        });

        list.appendChild(tab);
    });

    const active = getActiveRoute();
    const miniLabel = document.getElementById('miniPlanRouteLabel');
    const modalLabel = document.getElementById('miniModalRouteLabel');
    if (active) {
        if (miniLabel) {
            miniLabel.textContent = active.name;
            miniLabel.style.backgroundColor = `${active.color}20`;
            miniLabel.style.color = active.color;
        }
        if (modalLabel) {
            modalLabel.textContent = active.name;
            modalLabel.style.backgroundColor = `${active.color}20`;
            modalLabel.style.color = active.color;
        }
    }
}

function promptRenameRoute(route) {
    const newName = window.prompt('路線名を入力してください:', route.name);
    if (newName && newName.trim()) {
        const oldName = route.name;
        route.name = newName.trim();
        if (!route.attrTitle || route.attrTitle === `${oldName} 縦断図`) {
            route.attrTitle = `${route.name} 縦断図`;
        }
        renderAll(false);
    }
}

function deleteRouteTab(routeId) {
    if (routes.length <= 1) return;
    const idx = routes.findIndex(r => r.id === routeId);
    if (idx === -1) return;
    routes.splice(idx, 1);
    if (activeRouteId === routeId) {
        activeRouteId = routes[Math.max(0, idx - 1)].id;
    }
    // もし主線が無くなったら先頭を主線扱い
    if (!routes.some(r => r.isMain) && routes.length > 0) {
        routes[0].isMain = true;
        routes[0].autoLinkElev = false;
    }
    selectedRowIndices.clear();
    miniPlanState.startStation = null;
    isUserZoomed = false;
    renderAll(false);
}

function syncRouteFormFields() {
    const route = getActiveRoute();
    if (!route) return;
    document.getElementById('attrTitle').value = route.attrTitle || `${route.name} 縦断図`;
    document.getElementById('attrDrawNo').value = route.attrDrawNo || '1 / 1';
    syncElevationControlUI();
    syncRouteToRawText();
}

function syncRouteToRawText() {
    const route = getActiveRoute();
    if (!route) return;
    let tsv = '測点\tターゲット\t方位角\t高低角\t斜距離\n';
    (route.segments || []).forEach(s => {
        tsv += `${s.pt}\t${s.target}\t${s.azi}\t${s.vAngle}\t${s.sDist}\n`;
    });
    document.getElementById('rawData').value = tsv;
}

function syncElevationControlUI() {
    const route = getActiveRoute();
    if (!route) return;
    const labelEl = document.getElementById('baseElevationLabel');
    const wrapperEl = document.getElementById('autoLinkElevWrapper');
    const chkEl = document.getElementById('chkAutoLinkElev');
    const inputEl = document.getElementById('baseElevation');
    const infoEl = document.getElementById('linkedElevInfo');

    if (route.isMain) {
        labelEl.textContent = '基準点(BP)の標高 (m)';
        wrapperEl.classList.add('hidden');
        wrapperEl.classList.remove('flex');
        inputEl.disabled = false;
        inputEl.value = Number(mainBaseElev).toFixed(2);
        infoEl.classList.add('hidden');
    } else {
        const startPt = route.segments?.[0]?.pt || '起点';
        labelEl.textContent = `${startPt} の標高 (m)`;
        wrapperEl.classList.remove('hidden');
        wrapperEl.classList.add('flex');
        chkEl.checked = route.autoLinkElev !== false;

        if (chkEl.checked) {
            const elevMap = computeGlobalElevations(planSource.rows, routes, mainBaseElev);
            const linked = route.segments?.[0]?.pt ? elevMap.get(route.segments[0].pt) : undefined;
            inputEl.disabled = true;
            if (linked !== undefined) {
                inputEl.value = linked.toFixed(2);
                infoEl.textContent = `主線(${mainBaseElev.toFixed(2)}m)から分岐点「${startPt}」の標高を自動計算しました`;
                infoEl.classList.remove('hidden', 'text-amber-700');
                infoEl.classList.add('text-slate-600');
            } else {
                inputEl.value = Number(route.manualBaseElev ?? mainBaseElev).toFixed(2);
                infoEl.textContent = route.segments?.length
                    ? `起点「${startPt}」が主線と未接続のため仮標高を表示しています（手動入力可）`
                    : '区間を追加すると分岐元の標高を自動連動します';
                infoEl.classList.remove('hidden', 'text-slate-600');
                infoEl.classList.add('text-amber-700');
            }
        } else {
            inputEl.disabled = false;
            inputEl.value = Number(route.manualBaseElev ?? mainBaseElev).toFixed(2);
            infoEl.textContent = '手動標高モード（自動連動OFF）';
            infoEl.classList.remove('hidden', 'text-amber-700');
            infoEl.classList.add('text-slate-600');
        }
    }
}

// ------------------------------------------
// 路線データテーブル描画・編集
// ------------------------------------------
function renderRouteTable() {
    const route = getActiveRoute();
    const tbody = document.getElementById('editableTableBody');
    const chkAll = document.getElementById('chkAllRouteRows');
    if (!tbody || !route) return;

    tbody.innerHTML = '';
    const segs = route.segments || [];

    if (chkAll) {
        chkAll.checked = segs.length > 0 && selectedRowIndices.size === segs.length;
    }

    updateBulkActionBar();
    updateContinuityBanner(segs);

    if (segs.length === 0) {
        const emptyTr = document.createElement('tr');
        emptyTr.innerHTML = `<td colspan="7" class="p-3 text-gray-400 text-xs">データがありません。「ミニ平面図」または「平面図から選択」で追加してください。</td>`;
        tbody.appendChild(emptyTr);
        return;
    }

    segs.forEach((seg, idx) => {
        const tr = document.createElement('tr');
        tr.className = selectedRowIndices.has(idx) ? 'bg-blue-50' : '';
        tr.innerHTML = `
            <td class="p-1"><input type="checkbox" class="row-select-chk cursor-pointer" ${selectedRowIndices.has(idx) ? 'checked' : ''}></td>
            <td><input type="text" value="${escapeHtml(seg.pt)}"></td>
            <td><input type="text" value="${escapeHtml(seg.target)}"></td>
            <td><input type="text" value="${escapeHtml(seg.azi)}"></td>
            <td><input type="text" value="${escapeHtml(seg.vAngle)}"></td>
            <td><input type="text" value="${escapeHtml(seg.sDist)}"></td>
            <td>
                <div class="flex items-center justify-center gap-0.5">
                    <button class="text-indigo-600 hover:text-indigo-800 font-bold px-1 split-btn cursor-pointer" title="この行から後ろを新しい枝線タブへ分離">✂</button>
                    <button class="text-green-600 hover:text-green-800 font-bold px-1 ins-btn cursor-pointer" title="下に行を挿入">+</button>
                    <button class="text-red-500 hover:text-red-700 font-bold px-1 del-btn cursor-pointer" title="この行を削除">×</button>
                </div>
            </td>
        `;

        const rowChk = tr.querySelector('.row-select-chk');
        rowChk.addEventListener('change', (e) => {
            if (e.target.checked) selectedRowIndices.add(idx);
            else selectedRowIndices.delete(idx);
            tr.className = e.target.checked ? 'bg-blue-50' : '';
            if (chkAll) chkAll.checked = segs.length > 0 && selectedRowIndices.size === segs.length;
            updateBulkActionBar();
        });

        const fieldKeys = ['pt', 'target', 'azi', 'vAngle', 'sDist'];
        const inputs = tr.querySelectorAll('td input[type="text"]');
        inputs.forEach((inp, colIdx) => {
            inp.addEventListener('input', (e) => {
                seg[fieldKeys[colIdx]] = e.target.value;
                updateContinuityBanner(route.segments);
                renderRouteTabs();
                syncElevationControlUI();
                processData();
                renderMiniPlanAll();
            });
            inp.addEventListener('keydown', (e) => handleTableKeydown(e, tbody));
        });

        tr.querySelector('.split-btn').addEventListener('click', () => splitRouteFromRow(idx));
        tr.querySelector('.ins-btn').addEventListener('click', () => {
            route.segments.splice(idx + 1, 0, {
                sourceId: null,
                pt: seg.target || '',
                target: '',
                azi: '0',
                vAngle: '0',
                sDist: '0',
                isAux: false,
                reversed: false,
            });
            selectedRowIndices.clear();
            renderAll(false);
        });
        tr.querySelector('.del-btn').addEventListener('click', () => {
            route.segments.splice(idx, 1);
            selectedRowIndices.clear();
            renderAll(false);
        });

        tbody.appendChild(tr);
    });
}

function splitRouteFromRow(rowIdx) {
    const route = getActiveRoute();
    if (!route || rowIdx < 0 || rowIdx >= route.segments.length) return;
    const tail = route.segments.splice(rowIdx);
    const branchCount = routes.filter(r => !r.isMain).length + 1;
    const newRoute = createEmptyRoute(false, `枝線${branchCount}`);
    newRoute.segments = tail;
    routes.push(newRoute);
    activeRouteId = newRoute.id;
    selectedRowIndices.clear();
    isUserZoomed = false;
    renderAll(false);
}

function updateBulkActionBar() {
    const bar = document.getElementById('bulkActionBar');
    const cnt = document.getElementById('bulkSelectedCount');
    if (!bar || !cnt) return;
    if (selectedRowIndices.size > 0) {
        bar.classList.remove('hidden');
        cnt.textContent = `${selectedRowIndices.size}行選択中`;
    } else {
        bar.classList.add('hidden');
    }
}

function updateContinuityBanner(segs) {
    const banner = document.getElementById('continuityWarning');
    if (!banner) return;
    const gaps = checkContinuity(segs);
    if (gaps.length === 0) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
        return;
    }
    const text = gaps.slice(0, 3).map(g => `${g.index + 1}行目(${escapeHtml(g.prevTarget)} ≠ ${escapeHtml(g.nextPt)})`).join('、');
    const extra = gaps.length > 3 ? ` 他${gaps.length - 3}件` : '';
    banner.innerHTML = `<strong>⚠ 測点がつながっていない箇所があります:</strong> ${text}${extra}（縦断図上は順番通りに接続して作図します）`;
    banner.classList.remove('hidden');
}

function handleTableKeydown(e, tbody) {
    const inputs = Array.from(tbody.querySelectorAll('td input[type="text"]'));
    const idx = inputs.indexOf(e.target);
    if (idx === -1) return;

    if (e.key === 'ArrowRight') {
        if (idx + 1 < inputs.length) inputs[idx + 1].focus();
    } else if (e.key === 'ArrowLeft') {
        if (idx - 1 >= 0) inputs[idx - 1].focus();
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
        if (idx + 5 < inputs.length) {
            inputs[idx + 5].focus();
        } else if (e.key === 'Enter') {
            document.getElementById('btnAddRowTable').click();
            setTimeout(() => {
                const newInputs = Array.from(tbody.querySelectorAll('td input[type="text"]'));
                if (idx + 5 < newInputs.length) newInputs[idx + 5].focus();
            }, 10);
        }
    } else if (e.key === 'ArrowUp') {
        if (idx - 5 >= 0) inputs[idx - 5].focus();
    }
}

// ------------------------------------------
// 縦断図計算 & 描画
// ------------------------------------------
function resolveStartElevation(route, elevMap) {
    if (!route) return mainBaseElev;
    if (route.isMain) return mainBaseElev;
    if (route.autoLinkElev !== false && route.segments && route.segments.length > 0) {
        const linked = elevMap.get(route.segments[0].pt);
        if (linked !== undefined && !isNaN(linked)) return linked;
    }
    return isNaN(parseFloat(route.manualBaseElev)) ? mainBaseElev : parseFloat(route.manualBaseElev);
}

function buildDrawingDataForRoute(route, startElev, sharedAttrs, paperScale) {
    const segs = route.segments || [];
    if (segs.length === 0) return null;

    const results = [];
    let currentElev = startElev;
    let currentDist = 0;
    let minElev = currentElev;
    let cvDist = 0;

    results.push({
        pt: segs[0].pt,
        hDist: 0.0,
        cDist: 0.0,
        vDist: 0.0,
        cvDist: 0.0,
        grad: 0.0,
        elev: currentElev,
    });

    for (let i = 0; i < segs.length; i++) {
        const d = segs[i];
        const vAngle = parseFloat(d.vAngle) || 0;
        const sDist = parseFloat(d.sDist) || 0;
        const vRad = vAngle * (Math.PI / 180);
        const hDist = sDist * Math.cos(vRad);
        const vDist = sDist * Math.sin(vRad);

        currentDist += hDist;
        cvDist += vDist;
        currentElev += vDist;
        if (currentElev < minElev) minElev = currentElev;

        const grad = hDist === 0 ? 0 : (vDist / hDist) * 100;
        results.push({
            pt: d.target,
            hDist,
            cDist: currentDist,
            vDist,
            cvDist,
            grad,
            elev: currentElev,
        });
    }

    const graphElevBase = Math.floor(minElev / 5) * 5 - 20;
    const { pw, ph, scaleH, scaleV } = paperScale;

    const attrData = {
        ...sharedAttrs,
        title: route.attrTitle || `${route.name} 縦断図`,
        drawNo: route.attrDrawNo || '1 / 1',
    };

    const pitch = 12;
    const numBands = 5;
    const marginX = 12;
    const labelBoxW = 35;
    const colGap = 2;
    const dataBoxX = 20 + labelBoxW + colGap;
    const startX = dataBoxX + marginX;

    const totalDistCAD = (results[results.length - 1].cDist * 1000) / scaleH;
    const maxDrawX = startX + totalDistCAD + 20;

    let minDrawY = 0;
    const graphBaseY = ph - 30 - numBands * pitch - 5;
    results.forEach(r => {
        const cy = graphBaseY - ((r.elev - graphElevBase) * 1000) / scaleV;
        if (cy < minDrawY) minDrawY = cy;
    });

    const viewX = Math.min(0, -20);
    const viewY = Math.min(0, minDrawY - 20);
    const viewW = Math.max(pw, maxDrawX) - viewX + 20;
    const viewH = Math.max(ph, ph) - viewY + 20;

    return {
        results,
        drawingData: {
            results,
            graphElevBase,
            pw,
            ph,
            scaleH,
            scaleV,
            attrData,
            viewX,
            viewY,
            viewW,
            viewH,
        },
    };
}

function processData() {
    const route = getActiveRoute();
    const emptyMsg = document.getElementById('emptyPreviewMsg');
    const svgEl = document.getElementById('previewSvg');

    syncElevationControlUI();

    if (!route || !route.segments || route.segments.length === 0) {
        currentResults = [];
        currentDrawingData = null;
        if (svgEl) svgEl.innerHTML = '';
        if (emptyMsg) emptyMsg.classList.remove('hidden');
        updateResultTable();
        updateRouteSummaryBadge(route, []);
        return;
    }

    if (emptyMsg) emptyMsg.classList.add('hidden');
    const elevMap = computeGlobalElevations(planSource.rows, routes, mainBaseElev);
    const startElev = resolveStartElevation(route, elevMap);
    const sharedAttrs = getSharedAttrsFromDOM();
    const paperScale = getScaleAndPaperFromDOM();

    const built = buildDrawingDataForRoute(route, startElev, sharedAttrs, paperScale);
    if (!built) return;

    currentResults = built.results;
    currentDrawingData = built.drawingData;

    updateResultTable();
    updateRouteSummaryBadge(route, currentResults);
    drawProfileSVG(currentDrawingData, built.drawingData.attrData, svgEl);

    if (!isUserZoomed) {
        fitSvgToContainer();
    }
}

function updateRouteSummaryBadge(route, res) {
    const badge = document.getElementById('routeSummaryBadge');
    if (!badge || !route) return;
    if (!res || res.length < 2) {
        badge.textContent = `${route.name}: 0区間`;
        return;
    }
    const segCount = route.segments.length;
    const totalH = res[res.length - 1].cDist;
    const startE = res[0].elev;
    const endE = res[res.length - 1].elev;
    const diffE = endE - startE;
    const diffStr = `${diffE >= 0 ? '+' : ''}${diffE.toFixed(2)}m`;
    badge.textContent = `${route.name} | ${segCount}区間 | 水平距離 ${totalH.toFixed(1)}m | 高低差 ${diffStr}`;
}

function updateResultTable() {
    const tbody = document.getElementById('resultTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    currentResults.forEach(r => {
        const tr = document.createElement('tr');
        tr.className = 'border-b hover:bg-gray-50';
        tr.innerHTML = `
            <td class="p-2 border-r font-medium">${escapeHtml(r.pt)}</td>
            <td class="p-2 border-r text-right">${formatNum(r.hDist)}</td>
            <td class="p-2 border-r text-right">${formatNum(r.cDist)}</td>
            <td class="p-2 border-r text-right">${formatNum(r.vDist)}</td>
            <td class="p-2 border-r text-right text-blue-600 font-bold">${formatNum(r.elev)}</td>
            <td class="p-2 text-right">${formatNum(r.grad, 1)}</td>
        `;
        tbody.appendChild(tr);
    });
}

// ------------------------------------------
// ミニ平面図レンダリング＆インタラクション
// ------------------------------------------
function getPlanBounds() {
    const nodes = planSource.nodes;
    if (!nodes || nodes.size === 0) return { minX: -10, maxX: 10, minY: -10, maxY: 10 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    nodes.forEach(n => {
        const sx = n.x;
        const sy = -n.y; // SVG上向きを北(+Y)にするため反転
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
    });
    if (!isFinite(minX)) return { minX: -10, maxX: 10, minY: -10, maxY: 10 };
    if (Math.abs(maxX - minX) < 1) { minX -= 5; maxX += 5; }
    if (Math.abs(maxY - minY) < 1) { minY -= 5; maxY += 5; }
    return { minX, maxX, minY, maxY };
}

function fitMiniPlan(containerId, viewKey) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw === 0 || ch === 0) return;

    const b = getPlanBounds();
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const zoom = Math.min((cw * 0.82) / w, (ch * 0.82) / h);
    const tx = (cw - w * zoom) / 2 - b.minX * zoom;
    const ty = (ch - h * zoom) / 2 - b.minY * zoom;

    miniPlanState[viewKey] = { zoom, tx, ty, fitted: true };
}

function getEdgeAssignmentMap() {
    const map = new Map();
    routes.forEach(r => {
        (r.segments || []).forEach(seg => {
            if (!seg.sourceId) return;
            if (!map.has(seg.sourceId)) map.set(seg.sourceId, []);
            map.get(seg.sourceId).push(r);
        });
    });
    return map;
}

function renderMiniPlanAll() {
    updateMiniPlanStatus();
    if (!miniPlanState.isCollapsed) {
        if (!miniPlanState.small.fitted) fitMiniPlan('miniPlanContainer', 'small');
        renderMiniPlan('miniPlanSvg', 'small');
    }
    const modal = document.getElementById('miniPlanModal');
    if (modal && !modal.classList.contains('hidden')) {
        if (!miniPlanState.modal.fitted) fitMiniPlan('miniModalContainer', 'modal');
        renderMiniPlan('miniModalSvg', 'modal');
    }
}

function updateMiniPlanStatus() {
    const statusSmall = document.getElementById('miniPlanStatus');
    const clearSmall = document.getElementById('btnClearMiniSelection');
    const statusModal = document.getElementById('miniModalStatus');
    const clearModal = document.getElementById('btnClearMiniModalSelection');

    let msg = '';
    let showClear = false;
    const active = getActiveRoute();
    const rName = active ? active.name : '路線';

    if (miniPlanState.mode === 'path') {
        if (miniPlanState.startStation) {
            msg = `始点「${miniPlanState.startStation}」を選択中 → 終点の測点をクリックしてください`;
            showClear = true;
        } else {
            msg = `「${rName}」へ抽出する始点と終点を2回クリックしてください`;
        }
    } else {
        msg = `測線をクリックすると「${rName}」へ追加／除外できます（ドラッグで移動・ホイール拡大）`;
    }

    if (statusSmall) statusSmall.textContent = msg;
    if (statusModal) statusModal.textContent = msg;
    if (clearSmall) clearSmall.classList.toggle('hidden', !showClear);
    if (clearModal) clearModal.classList.toggle('hidden', !showClear);
}

function renderMiniPlan(svgId, viewKey) {
    const svg = document.getElementById(svgId);
    if (!svg) return;
    const view = miniPlanState[viewKey];
    const z = Math.max(view.zoom || 1, 0.0001);
    const inv = 1 / z;

    const nodes = planSource.nodes;
    const rows = planSource.rows || [];
    const active = getActiveRoute();
    const activeEdgeIds = new Set((active?.segments || []).map(s => s.sourceId).filter(Boolean));
    const assignMap = getEdgeAssignmentMap();

    if (!nodes || nodes.size === 0 || rows.length === 0) {
        svg.innerHTML = `<text x="20" y="30" font-size="12" fill="#64748b">平面図データがありません</text>`;
        return;
    }

    let html = `<defs>
        <marker id="arrow-${svgId}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="${escapeHtml(active?.color || '#2563eb')}" />
        </marker>
    </defs>`;

    html += `<g transform="translate(${view.tx.toFixed(2)}, ${view.ty.toFixed(2)}) scale(${z.toFixed(6)})">`;

    // 1. 背景の全測線（補助線・未割当・他タブ）
    rows.forEach(row => {
        const p1 = nodes.get(row.pt);
        const p2 = nodes.get(row.target);
        if (!p1 || !p2) return;

        const isActiveEdge = activeEdgeIds.has(row.id);
        if (isActiveEdge) return; // 後で最前面に描画

        const assignedRoutes = (assignMap.get(row.id) || []).filter(r => r.id !== active?.id);
        let stroke = '#cbd5e1';
        let width = 1.6 * inv;
        let dash = '';
        let opacity = '0.9';

        if (row.isAux) {
            stroke = '#94a3b8';
            width = 1.2 * inv;
            dash = `${4 * inv} ${3 * inv}`;
            opacity = '0.7';
        } else if (assignedRoutes.length > 0) {
            stroke = assignedRoutes[0].color || '#64748b';
            width = 2.2 * inv;
            opacity = '0.45';
        }

        html += `<line x1="${p1.x}" y1="${-p1.y}" x2="${p2.x}" y2="${-p2.y}" stroke="${stroke}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ''} opacity="${opacity}" stroke-linecap="round" />`;
    });

    // 2. アクティブタブの路線（太線 + 方向矢印）
    const activeColor = active?.color || '#2563eb';
    (active?.segments || []).forEach(seg => {
        const p1 = nodes.get(seg.pt);
        const p2 = nodes.get(seg.target);
        if (!p1 || !p2) return;
        html += `<line x1="${p1.x}" y1="${-p1.y}" x2="${p2.x}" y2="${-p2.y}" stroke="${activeColor}" stroke-width="${4.2 * inv}" stroke-linecap="round" marker-end="url(#arrow-${svgId})" />`;
    });

    // 3. 測線クリック用透明ヒットライン（区間クリックモードまたは全般）
    rows.forEach(row => {
        const p1 = nodes.get(row.pt);
        const p2 = nodes.get(row.target);
        if (!p1 || !p2) return;
        const cursor = miniPlanState.mode === 'edge' ? 'pointer' : 'inherit';
        html += `<line class="mini-edge-hit" data-edge-id="${escapeHtml(row.id)}" x1="${p1.x}" y1="${-p1.y}" x2="${p2.x}" y2="${-p2.y}" stroke="transparent" stroke-width="${14 * inv}" style="cursor:${cursor}" />`;
    });

    // 4. 測点・ラベル・始終点ハイライト
    const activeStartPt = active?.segments?.[0]?.pt || null;
    const activeEndPt = active?.segments?.length ? active.segments[active.segments.length - 1].target : null;

    // 接続次数を計算（分岐点や端点を優先してラベル表示）
    const degree = new Map();
    rows.forEach(r => {
        degree.set(r.pt, (degree.get(r.pt) || 0) + 1);
        degree.set(r.target, (degree.get(r.target) || 0) + 1);
    });

    let nodeIndex = 0;
    const totalNodes = nodes.size;
    const labelEvery = totalNodes > 40 && z < 2 ? 3 : totalNodes > 20 && z < 1.2 ? 2 : 1;

    nodes.forEach((n, name) => {
        const isStartSelected = miniPlanState.startStation === name;
        const isActiveStart = activeStartPt === name;
        const isActiveEnd = activeEndPt === name;
        const isBranch = (degree.get(name) || 0) >= 3 || (degree.get(name) || 0) === 1;

        let fill = '#ffffff';
        let stroke = '#475569';
        let r = 3.2 * inv;

        if (isStartSelected) {
            fill = '#10b981';
            stroke = '#065f46';
            r = 5.5 * inv;
        } else if (isActiveStart) {
            fill = '#22c55e';
            stroke = '#14532d';
            r = 4.6 * inv;
        } else if (isActiveEnd) {
            fill = '#ef4444';
            stroke = '#7f1d1d';
            r = 4.6 * inv;
        } else if (isBranch) {
            fill = '#f8fafc';
            stroke = '#1e293b';
            r = 3.8 * inv;
        }

        if (isStartSelected) {
            html += `<circle cx="${n.x}" cy="${-n.y}" r="${9 * inv}" fill="none" stroke="#10b981" stroke-width="${1.8 * inv}" opacity="0.85" />`;
        }

        html += `<circle cx="${n.x}" cy="${-n.y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${1.4 * inv}" />`;

        if (isStartSelected || isActiveStart || isActiveEnd || isBranch || nodeIndex % labelEvery === 0) {
            const labelColor = isStartSelected ? '#047857' : isActiveStart ? '#15803d' : isActiveEnd ? '#b91c1c' : '#334155';
            const fontWeight = (isStartSelected || isActiveStart || isActiveEnd || isBranch) ? 'bold' : 'normal';
            html += `<text x="${n.x + 5 * inv}" y="${-n.y - 4 * inv}" font-size="${10.5 * inv}" font-weight="${fontWeight}" fill="${labelColor}" style="pointer-events:none; paint-order: stroke; stroke: #ffffff; stroke-width: ${2.5 * inv}px;">${escapeHtml(name)}</text>`;
        }

        // クリック用透明ヒット円
        if (miniPlanState.mode === 'path') {
            html += `<circle class="mini-node-hit" data-station="${escapeHtml(name)}" cx="${n.x}" cy="${-n.y}" r="${8 * inv}" fill="transparent" style="cursor:pointer" />`;
        }
        nodeIndex++;
    });

    html += `</g>`;
    svg.innerHTML = html;
}

function setupMiniPlanInteractions(containerId, svgId, viewKey) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.addEventListener('wheel', (e) => {
        e.preventDefault();
        const view = miniPlanState[viewKey];
        const oldZoom = view.zoom;
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        view.zoom = Math.max(0.05, Math.min(view.zoom * factor, 200));

        const rect = container.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        view.tx = mx - (mx - view.tx) * (view.zoom / oldZoom);
        view.ty = my - (my - view.ty) * (view.zoom / oldZoom);

        renderMiniPlan(svgId, viewKey);
    }, { passive: false });

    let dragging = false;
    let moved = false;
    let downX = 0;
    let downY = 0;
    let startTx = 0;
    let startTy = 0;

    container.addEventListener('pointerdown', (e) => {
        dragging = true;
        moved = false;
        downX = e.clientX;
        downY = e.clientY;
        const view = miniPlanState[viewKey];
        startTx = view.tx;
        startTy = view.ty;
        container.setPointerCapture(e.pointerId);
    });

    container.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - downX;
        const dy = e.clientY - downY;
        if (Math.hypot(dx, dy) > 4) moved = true;
        if (moved) {
            const view = miniPlanState[viewKey];
            view.tx = startTx + dx;
            view.ty = startTy + dy;
            renderMiniPlan(svgId, viewKey);
        }
    });

    const onUp = (e) => {
        if (!dragging) return;
        dragging = false;
        if (moved) return;

        // クリック判定
        const rect = container.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;
        const view = miniPlanState[viewKey];

        if (miniPlanState.mode === 'path') {
            let bestStation = null;
            let bestDist = 18;
            planSource.nodes.forEach((n, name) => {
                const sx = n.x * view.zoom + view.tx;
                const sy = -n.y * view.zoom + view.ty;
                const d = Math.hypot(sx - clickX, sy - clickY);
                if (d < bestDist) {
                    bestDist = d;
                    bestStation = name;
                }
            });
            if (bestStation) {
                handleMiniStationClick(bestStation);
            }
            return;
        }

        if (miniPlanState.mode === 'edge') {
            let bestEdgeId = null;
            let bestDist = 14;
            planSource.rows.forEach(row => {
                const p1 = planSource.nodes.get(row.pt);
                const p2 = planSource.nodes.get(row.target);
                if (!p1 || !p2) return;
                const x1 = p1.x * view.zoom + view.tx;
                const y1 = -p1.y * view.zoom + view.ty;
                const x2 = p2.x * view.zoom + view.tx;
                const y2 = -p2.y * view.zoom + view.ty;
                const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
                let t = l2 === 0 ? 0 : ((clickX - x1) * (x2 - x1) + (clickY - y1) * (y2 - y1)) / l2;
                t = Math.max(0, Math.min(1, t));
                const d = Math.hypot(clickX - (x1 + t * (x2 - x1)), clickY - (y1 + t * (y2 - y1)));
                if (d < bestDist) {
                    bestDist = d;
                    bestEdgeId = row.id;
                }
            });
            if (bestEdgeId) {
                handleMiniEdgeClick(bestEdgeId);
            }
        }
    };

    container.addEventListener('pointerup', onUp);
    container.addEventListener('pointercancel', () => { dragging = false; });
}

function handleMiniStationClick(stationName) {
    if (!stationName) return;
    if (!miniPlanState.startStation) {
        miniPlanState.startStation = stationName;
        updateMiniPlanStatus();
        renderMiniPlanAll();
        return;
    }

    if (miniPlanState.startStation === stationName) {
        miniPlanState.startStation = null;
        updateMiniPlanStatus();
        renderMiniPlanAll();
        return;
    }

    const startSt = miniPlanState.startStation;
    const endSt = stationName;
    const extracted = findPathBetweenStations(planSource.rows, startSt, endSt);
    miniPlanState.startStation = null;

    if (!extracted || extracted.length === 0) {
        window.alert(`測点「${startSt}」から「${endSt}」への接続経路が見つかりませんでした。`);
        updateMiniPlanStatus();
        renderMiniPlanAll();
        return;
    }

    const route = getActiveRoute();
    if (!route) return;
    const applyMode = document.getElementById('selPathApplyMode').value;
    if (applyMode === 'append') {
        route.segments.push(...extracted);
    } else {
        route.segments = extracted;
    }

    selectedRowIndices.clear();
    isUserZoomed = false;
    renderAll(false);
}

function handleMiniEdgeClick(edgeId) {
    const route = getActiveRoute();
    const row = planSource.rows.find(r => r.id === edgeId);
    if (!route || !row) return;

    const existingIdx = route.segments.findIndex(s => s.sourceId === edgeId);
    if (existingIdx !== -1) {
        route.segments.splice(existingIdx, 1);
    } else {
        // 現在の末尾測点に接続する向きで自動判定
        const lastTarget = route.segments.length > 0 ? route.segments[route.segments.length - 1].target : null;
        const shouldReverse = !!(lastTarget && row.target === lastTarget && row.pt !== lastTarget);
        route.segments.push(planRowToSegment(row, shouldReverse));
    }

    selectedRowIndices.clear();
    renderAll(false);
}

// ------------------------------------------
// 平面図データから選択モーダル
// ------------------------------------------
function openPlanPickerModal() {
    pickerState.selectedIds.clear();
    pickerState.lastClickedIndex = -1;
    renderPlanPickerRows();
    document.getElementById('planPickerModal').classList.remove('hidden');
}

function getFilteredPlanPickerRows() {
    const filterVal = document.querySelector('input[name="planPickerFilter"]:checked')?.value || 'all';
    const showAux = document.getElementById('chkPlanPickerShowAux').checked;
    const assignMap = getEdgeAssignmentMap();

    return (planSource.rows || []).filter(row => {
        if (!showAux && row.isAux) return false;
        if (filterVal === 'unassigned' && assignMap.has(row.id)) return false;
        return true;
    });
}

function renderPlanPickerRows() {
    const tbody = document.getElementById('planPickerBody');
    const info = document.getElementById('planPickerSelectedInfo');
    if (!tbody) return;

    const rows = getFilteredPlanPickerRows();
    const assignMap = getEdgeAssignmentMap();
    tbody.innerHTML = '';

    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="p-4 text-gray-400">該当する測線データがありません</td></tr>`;
    } else {
        rows.forEach((row, visIdx) => {
            const assigned = assignMap.get(row.id) || [];
            const badges = assigned.length > 0
                ? assigned.map(r => `<span class="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold text-white mr-0.5" style="background:${escapeHtml(r.color)}">${escapeHtml(r.name)}</span>`).join('')
                : `<span class="text-gray-400 text-[11px]">未割当</span>`;
            const isChecked = pickerState.selectedIds.has(row.id);

            const tr = document.createElement('tr');
            tr.className = `border-b hover:bg-blue-50 cursor-pointer ${isChecked ? 'bg-blue-50' : ''}`;
            tr.innerHTML = `
                <td class="p-1.5 border-r"><input type="checkbox" ${isChecked ? 'checked' : ''} class="pointer-events-none"></td>
                <td class="p-1.5 border-r text-gray-500">${row.rowIndex + 1}</td>
                <td class="p-1.5 border-r font-medium">${escapeHtml(row.pt)}</td>
                <td class="p-1.5 border-r font-medium">${escapeHtml(row.target)}</td>
                <td class="p-1.5 border-r">${escapeHtml(row.azi)}</td>
                <td class="p-1.5 border-r">${escapeHtml(row.vAngle)}</td>
                <td class="p-1.5 border-r">${escapeHtml(row.sDist)}</td>
                <td class="p-1.5 border-r">${row.isAux ? '<span class="text-amber-600 font-semibold">補助線</span>' : '測線'}</td>
                <td class="p-1.5">${badges}</td>
            `;

            tr.addEventListener('click', (e) => {
                if (e.shiftKey && pickerState.lastClickedIndex >= 0) {
                    const start = Math.min(pickerState.lastClickedIndex, visIdx);
                    const end = Math.max(pickerState.lastClickedIndex, visIdx);
                    for (let i = start; i <= end; i++) {
                        pickerState.selectedIds.add(rows[i].id);
                    }
                } else {
                    if (pickerState.selectedIds.has(row.id)) pickerState.selectedIds.delete(row.id);
                    else pickerState.selectedIds.add(row.id);
                }
                pickerState.lastClickedIndex = visIdx;
                renderPlanPickerRows();
            });

            tbody.appendChild(tr);
        });
    }

    if (info) info.textContent = `${pickerState.selectedIds.size}件選択中`;
}

function applyPlanPickerSelection(mode) {
    const route = getActiveRoute();
    if (!route) return;
    const selectedRows = (planSource.rows || []).filter(r => pickerState.selectedIds.has(r.id));
    if (selectedRows.length === 0) {
        window.alert('測線を1つ以上選択してください。');
        return;
    }

    const segs = selectedRows.map(r => planRowToSegment(r, false));
    if (mode === 'append') {
        route.segments.push(...segs);
    } else {
        route.segments = segs;
    }

    document.getElementById('planPickerModal').classList.add('hidden');
    selectedRowIndices.clear();
    isUserZoomed = false;
    renderAll(false);
}

// ------------------------------------------
// 縦断図SVGズーム・パン
// ------------------------------------------
function setupSvgInteractions() {
    const container = document.getElementById('svgContainer');

    container.addEventListener('wheel', (e) => {
        e.preventDefault();
        isUserZoomed = true;

        const zoomFactor = 1.1;
        const oldZoom = currentZoom;
        if (e.deltaY < 0) currentZoom *= zoomFactor;
        else currentZoom /= zoomFactor;

        currentZoom = Math.max(0.0001, Math.min(currentZoom, 10000));
        const rect = container.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        translateX = mouseX - (mouseX - translateX) * (currentZoom / oldZoom);
        translateY = mouseY - (mouseY - translateY) * (currentZoom / oldZoom);
        applySvgTransform();
    }, { passive: false });

    const activePointers = new Map();
    let initialPinchDist = 0;
    let initialPinchZoom = 1;
    let initialPinchCenter = { x: 0, y: 0 };

    container.addEventListener('pointerdown', (e) => {
        activePointers.set(e.pointerId, e);
        if (activePointers.size === 2) {
            isDragging = false;
            isUserZoomed = true;
            const pts = Array.from(activePointers.values());
            initialPinchDist = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
            initialPinchZoom = currentZoom;
            const rect = container.getBoundingClientRect();
            initialPinchCenter = {
                x: (pts[0].clientX + pts[1].clientX) / 2 - rect.left,
                y: (pts[0].clientY + pts[1].clientY) / 2 - rect.top,
            };
        } else if (activePointers.size === 1) {
            isDragging = true;
            startDragX = e.clientX - translateX;
            startDragY = e.clientY - translateY;
        }
    });

    window.addEventListener('pointermove', (e) => {
        if (activePointers.has(e.pointerId)) {
            activePointers.set(e.pointerId, e);
        }
        if (activePointers.size === 2) {
            e.preventDefault();
            const pts = Array.from(activePointers.values());
            const newDist = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
            if (initialPinchDist > 0) {
                const oldZoom = currentZoom;
                currentZoom = initialPinchZoom * (newDist / initialPinchDist);
                currentZoom = Math.max(0.0001, Math.min(currentZoom, 10000));
                translateX = initialPinchCenter.x - (initialPinchCenter.x - translateX) * (currentZoom / oldZoom);
                translateY = initialPinchCenter.y - (initialPinchCenter.y - translateY) * (currentZoom / oldZoom);
                applySvgTransform();
            }
        } else if (isDragging && activePointers.size === 1) {
            e.preventDefault();
            translateX = e.clientX - startDragX;
            translateY = e.clientY - startDragY;
            applySvgTransform();
        }
    }, { passive: false });

    const handlePointerUp = (e) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) initialPinchDist = 0;
        if (activePointers.size === 1) {
            const pt = Array.from(activePointers.values())[0];
            startDragX = pt.clientX - translateX;
            startDragY = pt.clientY - translateY;
            isDragging = true;
        } else if (activePointers.size === 0) {
            isDragging = false;
        }
    };

    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('pointerleave', handlePointerUp);

    const doZoom = (factor) => {
        isUserZoomed = true;
        const oldZoom = currentZoom;
        currentZoom *= factor;
        currentZoom = Math.max(0.0001, Math.min(currentZoom, 10000));

        const centerX = container.clientWidth / 2;
        const centerY = container.clientHeight / 2;
        translateX = centerX - (centerX - translateX) * (currentZoom / oldZoom);
        translateY = centerY - (centerY - translateY) * (currentZoom / oldZoom);
        applySvgTransform();
    };

    document.getElementById('btnZoomIn').addEventListener('click', () => doZoom(1.2));
    document.getElementById('btnZoomOut').addEventListener('click', () => doZoom(1 / 1.2));
    document.getElementById('btnFit').addEventListener('click', () => {
        isUserZoomed = false;
        fitSvgToContainer();
    });
}

function fitSvgToContainer() {
    if (!currentDrawingData) return;
    const container = document.getElementById('svgContainer');
    const cWidth = container.clientWidth;
    const cHeight = container.clientHeight;

    if (cWidth === 0 || cHeight === 0) {
        setTimeout(fitSvgToContainer, 100);
        return;
    }

    const { viewW, viewH } = currentDrawingData;
    const zoomW = cWidth / viewW;
    const zoomH = cHeight / viewH;
    currentZoom = Math.min(zoomW, zoomH) * 0.95;
    if (isNaN(currentZoom) || currentZoom <= 0 || !isFinite(currentZoom)) currentZoom = 1;

    translateX = (cWidth - viewW * currentZoom) / 2;
    translateY = (cHeight - viewH * currentZoom) / 2;
    applySvgTransform();
}

function applySvgTransform() {
    if (isNaN(translateX) || isNaN(translateY) || isNaN(currentZoom)) return;
    const wrapper = document.getElementById('previewSvg');
    if (!wrapper) return;
    wrapper.style.transform = `translate(${Number(translateX).toFixed(2)}px, ${Number(translateY).toFixed(2)}px) scale(${Number(currentZoom).toFixed(6)})`;
}

// ------------------------------------------
// DXF 出力
// ------------------------------------------
function generateDXF() {
    const route = getActiveRoute();
    if (!currentDrawingData || !route) {
        window.alert('先に計算を実行してください。');
        return;
    }
    const attrs = currentDrawingData.attrData;
    const warningEl = document.getElementById('dxfWarning');
    const showWarning = (show) => {
        if (show) warningEl.classList.remove('hidden');
        else warningEl.classList.add('hidden');
    };
    const fname = `${sanitizeFileName(attrs.project || '縦断図')}_${sanitizeFileName(route.name)}.dxf`;
    generateProfileDXF(currentDrawingData, attrs, triggerDownload, showWarning, fname);
}

function generateAllDXF() {
    const elevMap = computeGlobalElevations(planSource.rows, routes, mainBaseElev);
    const sharedAttrs = getSharedAttrsFromDOM();
    const paperScale = getScaleAndPaperFromDOM();

    const routeDrawings = [];
    routes.forEach(route => {
        if (!route.segments || route.segments.length === 0) return;
        const startElev = resolveStartElevation(route, elevMap);
        const built = buildDrawingDataForRoute(route, startElev, sharedAttrs, paperScale);
        if (built) {
            routeDrawings.push({
                routeName: route.name,
                drawingData: built.drawingData,
                attrs: built.drawingData.attrData,
            });
        }
    });

    if (routeDrawings.length === 0) {
        window.alert('出力できる路線データがありません。');
        return;
    }

    const warningEl = document.getElementById('dxfWarning');
    const showWarning = (show) => {
        if (show) warningEl.classList.remove('hidden');
        else warningEl.classList.add('hidden');
    };
    const fname = `${sanitizeFileName(sharedAttrs.project || '縦断図')}_全路線.dxf`;
    generateCombinedProfileDXF(routeDrawings, triggerDownload, showWarning, fname);
}

function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
