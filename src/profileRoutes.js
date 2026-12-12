export const ROUTE_COLORS = [
    '#2563eb', // 主線: 青
    '#ea580c', // 枝線1: オレンジ
    '#059669', // 枝線2: 緑
    '#9333ea', // 枝線3: 紫
    '#d97706', // 枝線4: アンバー
    '#0891b2', // 枝線5: シアン
    '#db2777', // 枝線6: ピンク
    '#4f46e5', // 枝線7: インディゴ
];

/**
 * 路線カラーを取得
 */
export function getRouteColor(index) {
    return ROUTE_COLORS[index % ROUTE_COLORS.length];
}

/**
 * 1行の文字列値から数値の水平距離を計算
 */
function calcHorizontalDist(sDistStr, vAngleStr) {
    const sd = parseFloat(sDistStr) || 0;
    const el = parseFloat(vAngleStr) || 0;
    return sd * Math.cos(el * (Math.PI / 180));
}

/**
 * 1行の文字列値から数値の垂直距離を計算
 */
export function calcVerticalDist(sDistStr, vAngleStr) {
    const sd = parseFloat(sDistStr) || 0;
    const el = parseFloat(vAngleStr) || 0;
    return sd * Math.sin(el * (Math.PI / 180));
}

/**
 * compassSurveyApp_State の tableData から PlanRow[] を生成
 */
export function parsePlanRowsFromState(savedState) {
    if (!savedState || !Array.isArray(savedState.tableData)) return [];
    const rows = [];
    savedState.tableData.forEach((row, idx) => {
        if (!Array.isArray(row)) return;
        const pt = (row[0] ?? '').toString().trim();
        const target = (row[1] ?? '').toString().trim();
        const azi = (row[2] ?? '').toString().trim();
        const vAngle = (row[3] ?? '').toString().trim();
        const sDist = (row[4] ?? '').toString().trim();
        if (!pt || !target) return;
        const isAux = row[5] === true || row[5] === 'true';
        const includeProfile = row[6] !== false && row[6] !== 'false';
        rows.push({
            id: `plan-${idx}`,
            rowIndex: idx,
            pt,
            target,
            azi: azi === '' ? '0' : azi,
            vAngle: vAngle === '' ? '0' : vAngle,
            sDist: sDist === '' ? '0' : sDist,
            isAux,
            includeProfile,
        });
    });
    return rows;
}

/**
 * タブ区切りTSVテキスト（ヘッダ行スキップ対応）から PlanRow[] を生成
 */
export function parseRawTsvToRows(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const lines = rawText.trim().split(/\r\n|\n|\r/);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
        const cols = lines[i].split('\t').map(c => c.trim());
        if (cols.length < 2) continue;
        if (i === 0 && (cols[0] === '器械点' || cols[0] === '測点' || (cols.length >= 3 && isNaN(parseFloat(cols[2]))))) {
            continue;
        }
        const pt = cols[0] || '';
        const target = cols[1] || '';
        if (!pt || !target) continue;
        const azi = cols[2] !== undefined && cols[2] !== '' ? cols[2] : '0';
        const vAngle = cols[3] !== undefined && cols[3] !== '' ? cols[3] : '0';
        const sDist = cols[4] !== undefined && cols[4] !== '' ? cols[4] : '0';
        const auxVal = (cols[5] || '').toLowerCase();
        const isAux = ['true', '1', '補助線', 'はい'].includes(auxVal);
        const includeProfile = cols[6] !== undefined ? !['false', '0'].includes(cols[6].toLowerCase()) : true;
        rows.push({
            id: `plan-${rows.length}`,
            rowIndex: rows.length,
            pt,
            target,
            azi,
            vAngle,
            sDist,
            isAux,
            includeProfile,
        });
    }
    return rows;
}

/**
 * 測点座標を計算または提供済み座標から構築
 */
export function computePlanNodes(planRows, providedNodes = null, settings = {}) {
    const nodes = new Map();
    if (!planRows || planRows.length === 0) return nodes;

    // 必要な全測点名を収集
    const allStationNames = new Set();
    planRows.forEach(r => {
        if (r.pt) allStationNames.add(r.pt);
        if (r.target) allStationNames.add(r.target);
    });

    if (Array.isArray(providedNodes) && providedNodes.length > 0) {
        providedNodes.forEach(n => {
            if (n && n.name !== undefined && !isNaN(n.x) && !isNaN(n.y)) {
                nodes.set(String(n.name), { name: String(n.name), x: Number(n.x), y: Number(n.y) });
            }
        });
        let allCovered = true;
        for (const name of allStationNames) {
            if (!nodes.has(name)) {
                allCovered = false;
                break;
            }
        }
        if (allCovered) return nodes;
    }

    const dec = settings && settings.magDeclinationChecked ? (parseFloat(settings.declination) || 0) : 0;

    // 既存ノードが無ければ最初の測点を (0, 0) に配置
    if (nodes.size === 0 && planRows[0]?.pt) {
        nodes.set(planRows[0].pt, { name: planRows[0].pt, x: 0, y: 0 });
    }

    const deltas = planRows.map(r => {
        const sd = parseFloat(r.sDist) || 0;
        const el = parseFloat(r.vAngle) || 0;
        const az = (parseFloat(r.azi) || 0) - dec;
        const hd = sd * Math.cos(el * (Math.PI / 180));
        const dx = hd * Math.sin(az * (Math.PI / 180));
        const dy = hd * Math.cos(az * (Math.PI / 180));
        return { pt: r.pt, target: r.target, dx, dy };
    });

    // 連結成分ごとに解決し、未接続成分は横にオフセット配置
    let safety = 0;
    while (nodes.size < allStationNames.size && safety < deltas.length + 5) {
        safety++;
        let changed = true;
        while (changed) {
            changed = false;
            for (const d of deltas) {
                const fn = nodes.get(d.pt);
                const tn = nodes.get(d.target);
                if (fn && !tn) {
                    nodes.set(d.target, { name: d.target, x: fn.x + d.dx, y: fn.y + d.dy });
                    changed = true;
                } else if (!fn && tn) {
                    nodes.set(d.pt, { name: d.pt, x: tn.x - d.dx, y: tn.y - d.dy });
                    changed = true;
                }
            }
        }

        // 未解決ノードが残っていれば、既知ノードの最大X+20mに配置して次の連結成分を解決
        if (nodes.size < allStationNames.size) {
            let maxX = 0;
            nodes.forEach(n => { if (n.x > maxX) maxX = n.x; });
            const nextMissing = deltas.find(d => !nodes.has(d.pt))?.pt || Array.from(allStationNames).find(s => !nodes.has(s));
            if (nextMissing) {
                nodes.set(nextMissing, { name: nextMissing, x: maxX + 20, y: 0 });
            } else {
                break;
            }
        }
    }

    return nodes;
}

/**
 * 1区間を逆方向にする（方位角+180°、高低角符号反転、始終点入替）
 */
export function reverseSegment(seg) {
    const aziNum = parseFloat(seg.azi);
    const vAngleNum = parseFloat(seg.vAngle);
    const newAzi = isNaN(aziNum) ? seg.azi : String(Math.round((((aziNum + 180) % 360) + 360) % 360 * 10000) / 10000);
    const newVAngle = isNaN(vAngleNum) ? seg.vAngle : String(vAngleNum === 0 ? 0 : Math.round(-vAngleNum * 10000) / 10000);
    return {
        ...seg,
        pt: seg.target,
        target: seg.pt,
        azi: newAzi,
        vAngle: newVAngle,
        reversed: !seg.reversed,
    };
}

/**
 * 路線の全区間を逆順・逆方向にする
 */
export function reverseSegments(segments) {
    if (!Array.isArray(segments)) return [];
    return [...segments].reverse().map(reverseSegment);
}

/**
 * PlanRow から RouteSegment を生成
 */
export function planRowToSegment(row, reversed = false) {
    const base = {
        sourceId: row.id || null,
        pt: row.pt,
        target: row.target,
        azi: row.azi,
        vAngle: row.vAngle,
        sDist: row.sDist,
        isAux: !!row.isAux,
        reversed: false,
    };
    return reversed ? reverseSegment(base) : base;
}

/**
 * 未使用辺のみの有向グラフ上で指定開始点（または開始辺）から最長単純パスを探索
 */
function findLongestDirectedPath(adj, startNode, usedEdgeIds, allowCloseToStart = false, forcedFirstEdge = null) {
    let bestPath = [];
    let bestLength = -1;
    let steps = 0;
    const MAX_STEPS = 5000;

    const visitedNodes = new Set([startNode]);
    const currentPath = [];

    const updateBest = () => {
        const len = currentPath.reduce((sum, e) => sum + e.hd, 0);
        // 距離がほぼ同じなら入力順が若いパスや本数が多いパスを優先
        if (len > bestLength + 1e-6 || (Math.abs(len - bestLength) <= 1e-6 && currentPath.length > bestPath.length)) {
            bestLength = len;
            bestPath = [...currentPath];
        }
    };

    function dfs(curr) {
        if (steps >= MAX_STEPS) return;
        steps++;

        const candidates = (curr === startNode && forcedFirstEdge && currentPath.length === 0)
            ? [forcedFirstEdge]
            : (adj.get(curr) || []);

        let extended = false;
        for (const edge of candidates) {
            if (usedEdgeIds.has(edge.id)) continue;
            const next = edge.row.target;
            const isClosing = allowCloseToStart && next === startNode && currentPath.length >= 1;
            if (!isClosing && visitedNodes.has(next)) continue;

            extended = true;
            currentPath.push(edge);
            usedEdgeIds.add(edge.id);

            if (isClosing) {
                updateBest();
            } else {
                visitedNodes.add(next);
                dfs(next);
                visitedNodes.delete(next);
            }

            usedEdgeIds.delete(edge.id);
            currentPath.pop();
        }

        if (!extended && currentPath.length > 0) {
            updateBest();
        }
    }

    dfs(startNode);
    return bestPath;
}

/**
 * 平面図の測量データから主線・枝線を自動切り分け
 */
export function autoSplitRoutes(planRows) {
    if (!Array.isArray(planRows) || planRows.length === 0) return [];

    let eligible = planRows.filter(r => !r.isAux && r.includeProfile !== false);
    if (eligible.length === 0) eligible = planRows.filter(r => r.includeProfile !== false);
    if (eligible.length === 0) eligible = [...planRows];
    if (eligible.length === 0) return [];

    const edges = eligible.map((row, order) => ({
        id: row.id || `edge-${order}`,
        order,
        row,
        hd: Math.max(calcHorizontalDist(row.sDist, row.vAngle), 0),
    }));

    const adj = new Map();
    const inDegree = new Map();
    edges.forEach(e => {
        if (!adj.has(e.row.pt)) adj.set(e.row.pt, []);
        adj.get(e.row.pt).push(e);
        inDegree.set(e.row.target, (inDegree.get(e.row.target) || 0) + 1);
        if (!inDegree.has(e.row.pt)) inDegree.set(e.row.pt, 0);
    });

    const usedEdgeIds = new Set();

    // 1. 主線判定
    // まず、先頭行から順番に途切れず辿って始点へ戻る閉合ループがあるか確認（周囲測量など）
    const startNode = edges[0].row.pt;
    const sequentialLoop = [];
    const seqVisited = new Set([startNode]);
    let foundSeqLoop = false;
    let currNode = startNode;
    for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (e.row.pt !== currNode) break;
        sequentialLoop.push(e);
        if (e.row.target === startNode && sequentialLoop.length >= 2) {
            foundSeqLoop = true;
            break;
        }
        if (seqVisited.has(e.row.target)) break;
        seqVisited.add(e.row.target);
        currNode = e.row.target;
    }

    let mainEdges = [];
    if (foundSeqLoop) {
        mainEdges = sequentialLoop;
    } else {
        // 閉合しない場合：startNode からの最長単純パス（閉合ループも許容して比較）
        mainEdges = findLongestDirectedPath(adj, startNode, usedEdgeIds, true);
        if (mainEdges.length === 0) {
            mainEdges = [edges[0]];
        }
    }

    mainEdges.forEach(e => usedEdgeIds.add(e.id));

    const routes = [];
    routes.push({
        id: 'route-main',
        name: '主線',
        isMain: true,
        segments: mainEdges.map(e => planRowToSegment(e.row, false)),
        autoLinkElev: false,
        manualBaseElev: 1000.0,
        attrTitle: '主線 縦断図',
        attrDrawNo: '1 / 1',
        color: getRouteColor(0),
    });

    // 確定済み路線上の測点リスト（重複なし、出現順）
    const knownStations = [];
    const knownSet = new Set();
    const registerRouteStations = (segs) => {
        segs.forEach(s => {
            if (!knownSet.has(s.pt)) { knownSet.add(s.pt); knownStations.push(s.pt); }
            if (!knownSet.has(s.target)) { knownSet.add(s.target); knownStations.push(s.target); }
        });
    };
    registerRouteStations(routes[0].segments);

    // 2. 枝線の切り分け
    let branchIdx = 1;
    while (usedEdgeIds.size < edges.length) {
        let startEdge = null;

        // 既知の路線測点を起点とする未使用辺を優先（主線・既存枝線の出現順）
        for (const st of knownStations) {
            const candidate = (adj.get(st) || []).find(e => !usedEdgeIds.has(e.id));
            if (candidate) {
                startEdge = candidate;
                break;
            }
        }

        // 見つからなければ未使用辺の中で入次数0または最小インデックスの辺を選ぶ
        if (!startEdge) {
            const unusedEdges = edges.filter(e => !usedEdgeIds.has(e.id));
            // 未使用辺のみでの入次数を計算
            const unusedInDeg = new Map();
            unusedEdges.forEach(e => {
                unusedInDeg.set(e.row.target, (unusedInDeg.get(e.row.target) || 0) + 1);
            });
            startEdge = unusedEdges.find(e => (unusedInDeg.get(e.row.pt) || 0) === 0) || unusedEdges[0];
        }

        if (!startEdge) break;

        const branchEdges = findLongestDirectedPath(adj, startEdge.row.pt, usedEdgeIds, true, startEdge);
        const chosen = branchEdges.length > 0 ? branchEdges : [startEdge];
        chosen.forEach(e => usedEdgeIds.add(e.id));

        const bName = `枝線${branchIdx}`;
        const segs = chosen.map(e => planRowToSegment(e.row, false));
        routes.push({
            id: `route-branch-${branchIdx}`,
            name: bName,
            isMain: false,
            segments: segs,
            autoLinkElev: true,
            manualBaseElev: 1000.0,
            attrTitle: `${bName} 縦断図`,
            attrDrawNo: '1 / 1',
            color: getRouteColor(branchIdx),
        });
        registerRouteStations(segs);
        branchIdx++;
    }

    // 図面番号を "1 / N" 形式に整える
    const total = routes.length;
    routes.forEach((r, idx) => {
        r.attrDrawNo = `${idx + 1} / ${total}`;
    });

    return routes;
}

/**
 * 主線の起点標高から平面図全測線（補助線含む）を使って各測点の標高を算出
 */
export function computeGlobalElevations(planRows, routes, mainBaseElev) {
    const elevMap = new Map();
    const baseElev = isNaN(parseFloat(mainBaseElev)) ? 1000.0 : parseFloat(mainBaseElev);

    const mainRoute = (routes || []).find(r => r.isMain) || (routes || [])[0];
    if (mainRoute && mainRoute.segments && mainRoute.segments.length > 0) {
        let currElev = baseElev;
        const firstPt = mainRoute.segments[0].pt;
        elevMap.set(firstPt, currElev);
        for (const seg of mainRoute.segments) {
            const vDist = calcVerticalDist(seg.sDist, seg.vAngle);
            currElev += vDist;
            if (!elevMap.has(seg.target)) {
                elevMap.set(seg.target, currElev);
            }
        }
    } else if (planRows && planRows.length > 0 && planRows[0].pt) {
        elevMap.set(planRows[0].pt, baseElev);
    }

    // 全測線（補助線含む）＋他路線の全区間を使ってBFS的に未登録測点の標高を伝播
    const allLinks = [];
    if (Array.isArray(routes)) {
        routes.forEach(r => {
            (r.segments || []).forEach(seg => {
                allLinks.push({
                    pt: seg.pt,
                    target: seg.target,
                    vDist: calcVerticalDist(seg.sDist, seg.vAngle),
                });
            });
        });
    }
    if (Array.isArray(planRows)) {
        planRows.forEach(row => {
            allLinks.push({
                pt: row.pt,
                target: row.target,
                vDist: calcVerticalDist(row.sDist, row.vAngle),
            });
        });
    }

    let updated = true;
    let guard = 0;
    while (updated && guard < allLinks.length + 10) {
        updated = false;
        guard++;
        for (const link of allLinks) {
            const hasFrom = elevMap.has(link.pt);
            const hasTo = elevMap.has(link.target);
            if (hasFrom && !hasTo) {
                elevMap.set(link.target, elevMap.get(link.pt) + link.vDist);
                updated = true;
            } else if (!hasFrom && hasTo) {
                elevMap.set(link.pt, elevMap.get(link.target) - link.vDist);
                updated = true;
            }
        }
    }

    return elevMap;
}

/**
 * 平面図データ上で始点・終点間の最短ルートを探索（無向・逆走時は方位/高低角反転）
 * 通常測線優先、届かない場合のみ補助線を使用
 */
export function findPathBetweenStations(planRows, startStation, endStation) {
    if (!planRows || planRows.length === 0 || !startStation || !endStation || startStation === endStation) {
        return null;
    }

    const adj = new Map();
    const addAdj = (u, v, seg, cost) => {
        if (!adj.has(u)) adj.set(u, []);
        adj.get(u).push({ to: v, seg, cost });
    };

    planRows.forEach(row => {
        const hd = Math.max(calcHorizontalDist(row.sDist, row.vAngle), 0.1);
        const cost = (row.isAux ? 100000 : 0) + hd;
        addAdj(row.pt, row.target, planRowToSegment(row, false), cost);
        addAdj(row.target, row.pt, planRowToSegment(row, true), cost);
    });

    if (!adj.has(startStation) || !adj.has(endStation)) return null;

    // Dijkstra
    const dist = new Map([[startStation, 0]]);
    const prev = new Map();
    const visited = new Set();
    const queue = [{ node: startStation, d: 0 }];

    while (queue.length > 0) {
        queue.sort((a, b) => a.d - b.d);
        const { node, d } = queue.shift();
        if (visited.has(node)) continue;
        visited.add(node);
        if (node === endStation) break;

        for (const edge of adj.get(node) || []) {
            if (visited.has(edge.to)) continue;
            const nd = d + edge.cost;
            if (nd < (dist.get(edge.to) ?? Infinity)) {
                dist.set(edge.to, nd);
                prev.set(edge.to, { from: node, seg: edge.seg });
                queue.push({ node: edge.to, d: nd });
            }
        }
    }

    if (!prev.has(endStation)) return null;

    const path = [];
    let curr = endStation;
    while (curr !== startStation) {
        const step = prev.get(curr);
        if (!step) break;
        path.push(step.seg);
        curr = step.from;
    }
    path.reverse();
    return path;
}

/**
 * 路線セグメント配列の連続性をチェックし、不連続箇所一覧を返す
 */
export function checkContinuity(segments) {
    const gaps = [];
    if (!Array.isArray(segments) || segments.length < 2) return gaps;
    for (let i = 1; i < segments.length; i++) {
        const prevTarget = (segments[i - 1].target || '').trim();
        const nextPt = (segments[i].pt || '').trim();
        if (prevTarget !== nextPt) {
            gaps.push({ index: i, prevTarget, nextPt });
        }
    }
    return gaps;
}
