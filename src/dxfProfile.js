import { encodeText } from './shapefile.js';
import { Utils } from './utils.js';

function sanitizeDxfText(v) {
    return String(v ?? '').replace(/[\r\n\0]+/g, ' ');
}

function sanitizeDxfLayer(v) {
    return String(v ?? '0').replace(/[\r\n\0]+/g, '_') || '0';
}

function safeFixed(v, d = 3) {
    const n = Number(v);
    return (Number.isFinite(n) ? n : 0).toFixed(d);
}

function createDxfHelpers(appendFn) {
    const addDxfLine = (x1, y1, x2, y2, layer = "0") => {
        appendFn("0\nLINE\n8\n" + sanitizeDxfLayer(layer) + "\n" +
            "10\n" + safeFixed(x1, 3) + "\n20\n" + safeFixed(y1, 3) + "\n30\n0.0\n" +
            "11\n" + safeFixed(x2, 3) + "\n21\n" + safeFixed(y2, 3) + "\n31\n0.0\n");
    };

    const addDxfText = (txt, x, y, h, rot = 0, layer = "TEXT", align = "center") => {
        let s = "0\nTEXT\n8\n" + sanitizeDxfLayer(layer) + "\n";
        s += "1\n" + sanitizeDxfText(txt) + "\n";
        s += "10\n" + safeFixed(x, 3) + "\n20\n" + safeFixed(y, 3) + "\n30\n0.0\n";
        s += "40\n" + safeFixed(h, 2) + "\n";

        let alignGrp = 0; // 0:Left, 1:Center, 2:Right
        if (align === "center") alignGrp = 1;
        else if (align === "right") alignGrp = 2;

        s += "50\n" + safeFixed(rot, 2) + "\n";

        if (alignGrp > 0) {
            s += "72\n" + alignGrp + "\n";
            s += "11\n" + safeFixed(x, 3) + "\n21\n" + safeFixed(y, 3) + "\n31\n0.0\n";
        }
        appendFn(s);
    };

    return { addDxfLine, addDxfText };
}

function appendProfileEntities(drawingData, attrs, offsetY, routeLabel, appendFn) {
    const { results } = drawingData;
    const graphElevBase = Utils.sanitizeFiniteNumber(drawingData.graphElevBase, 0);
    const scaleH = Math.max(1, Utils.sanitizeFiniteNumber(drawingData.scaleH, 1000));
    const scaleV = Math.max(1, Utils.sanitizeFiniteNumber(drawingData.scaleV, 1000));
    const viewW = Utils.sanitizeFiniteNumber(drawingData.viewW, 420);
    const viewH = Utils.sanitizeFiniteNumber(drawingData.viewH, 297);
    const safeOffsetY = Utils.sanitizeFiniteNumber(offsetY, 0);
    const safeAttrs = attrs || {};
    const { addDxfLine, addDxfText } = createDxfHelpers(appendFn);

    const gridLayer = "GRID";
    const graphW = Utils.sanitizeFiniteNumber(results[results.length - 1].cDist, 0) * (1000 / scaleH);
    const elevs = results.map(r => Utils.sanitizeFiniteNumber(r.elev, 0));
    const minElev = Math.min(...elevs);
    const maxElev = Math.max(...elevs);

    let gridMinY = Math.floor(minElev / 5) * 5;
    let gridMaxY = Math.ceil(maxElev / 5) * 5;
    if (gridMaxY === gridMinY) gridMaxY += 5;

    const gridStep = Math.max(5, Math.ceil((gridMaxY - gridMinY) / 200 / 5) * 5);

    if (routeLabel) {
        const topY = safeOffsetY + (gridMaxY - graphElevBase) * (1000 / scaleV) + 8;
        addDxfText(routeLabel, 0, topY, 4.5, 0, "TEXT", "left");
    }

    for (let e = gridMinY; e <= gridMaxY; e += gridStep) {
        const plotY = safeOffsetY + (e - graphElevBase) * (1000 / scaleV);
        addDxfLine(0, plotY, graphW, plotY, gridLayer);
        addDxfText(e.toFixed(2), -2, plotY, 2.5, 0, "TEXT", "right");
        addDxfText(e.toFixed(2), graphW + 2, plotY, 2.5, 0, "TEXT", "left");
    }

    // 地盤線
    let polyStr = "0\nPOLYLINE\n8\nTERRAIN\n66\n1\n";
    for (let i = 0; i < results.length; i++) {
        const r = results[i];
        const px = Utils.sanitizeFiniteNumber(r.cDist, 0) * (1000 / scaleH);
        const py = safeOffsetY + (Utils.sanitizeFiniteNumber(r.elev, 0) - graphElevBase) * (1000 / scaleV);
        polyStr += "0\nVERTEX\n8\nTERRAIN\n10\n" + safeFixed(px, 3) + "\n20\n" + safeFixed(py, 3) + "\n30\n0.0\n";
    }
    polyStr += "0\nSEQEND\n";
    appendFn(polyStr);

    // 縦罫線と測点情報（表）
    const tableBaseY = safeOffsetY - 5;
    const rowH = 8;
    const labels = ["測点", "単距離", "追加距離", "勾配", "地盤高"];
    const rowsCount = labels.length;
    const tableBottom = tableBaseY - rowH * rowsCount;
    const tableTitleWidth = 20;
    const tableTitleX = -tableTitleWidth;

    for (let i = 0; i <= rowsCount; i++) {
        const lineY = tableBaseY - i * rowH;
        addDxfLine(tableTitleX, lineY, graphW, lineY, "TABLE");
    }

    for (let i = 0; i < rowsCount; i++) {
        const lineY = tableBaseY - i * rowH;
        addDxfText(labels[i], tableTitleX + tableTitleWidth / 2, lineY - rowH / 2 - 1.5, 3.5, 0, "TEXT", "center");
    }

    for (let i = 0; i < results.length; i++) {
        const r = results[i];
        const cDist = Utils.sanitizeFiniteNumber(r.cDist, 0);
        const hDist = Utils.sanitizeFiniteNumber(r.hDist, 0);
        const grad = Utils.sanitizeFiniteNumber(r.grad, 0);
        const elev = Utils.sanitizeFiniteNumber(r.elev, 0);
        const px = cDist * (1000 / scaleH);
        const py = safeOffsetY + (elev - graphElevBase) * (1000 / scaleV);

        addDxfLine(px, safeOffsetY, px, py, "GRID_V");
        addDxfLine(px, tableBaseY, px, tableBottom, "TABLE");

        const dx = px;
        const ptTxt = r.pt || i.toString();
        const sDistTxt = i === 0 ? "" : hDist.toFixed(2);
        const cDistTxt = cDist.toFixed(2);
        const gradTxt = i === 0 ? "" : (grad > 0 ? "+" : "") + grad.toFixed(1) + "%";
        const elevTxt = elev.toFixed(2);

        const align = "right";
        const offsetX = -1;

        addDxfText(ptTxt, dx + offsetX, tableBaseY - 0 * rowH - rowH / 2 - 1.5, 2.5, 0, "TEXT", align);
        if (i > 0) addDxfText(sDistTxt, dx + offsetX, tableBaseY - 1 * rowH - rowH / 2 - 1.5, 2.5, 0, "TEXT", align);
        addDxfText(cDistTxt, dx + offsetX, tableBaseY - 2 * rowH - rowH / 2 - 1.5, 2.5, 0, "TEXT", align);
        if (i > 0) addDxfText(gradTxt, dx + offsetX, tableBaseY - 3 * rowH - rowH / 2 - 1.5, 2.5, 0, "TEXT", align);
        addDxfText(elevTxt, dx + offsetX, tableBaseY - 4 * rowH - rowH / 2 - 1.5, 2.5, 0, "TEXT", align);
    }

    // 図面枠 (右下)
    const titleW = 90;
    const titleH = 40;
    const rx = Math.max(viewW - 10, graphW + titleW + 20);
    const ry = safeOffsetY - (viewH - (maxElev - graphElevBase) * (1000 / scaleV) - 40);

    addDxfLine(rx - titleW, ry, rx, ry, "FRAME");
    addDxfLine(rx - titleW, ry + titleH, rx, ry + titleH, "FRAME");
    addDxfLine(rx - titleW, ry, rx - titleW, ry + titleH, "FRAME");
    addDxfLine(rx, ry, rx, ry + titleH, "FRAME");

    const tRows = 5;
    const tRowH = titleH / tRows;
    for (let i = 1; i < tRows; i++) {
        addDxfLine(rx - titleW, ry + i * tRowH, rx, ry + i * tRowH, "FRAME");
    }

    addDxfLine(rx - titleW + 20, ry, rx - titleW + 20, ry + titleH, "FRAME");
    addDxfLine(rx - titleW + 55, ry, rx - titleW + 55, ry + titleH, "FRAME");

    const putT = (txt, cx, cy) => { addDxfText(txt, cx, cy - 2, 3, 0, "FRAME_TEXT", "center"); };

    putT(safeAttrs.year, rx - titleW + 10, ry + 4 * tRowH + tRowH / 2);
    putT(safeAttrs.constName, rx - titleW + 37.5, ry + 4 * tRowH + tRowH / 2);
    putT("名称", rx - titleW + 10, ry + 3 * tRowH + tRowH / 2);
    putT(safeAttrs.title, rx - titleW + 37.5, ry + 3 * tRowH + tRowH / 2);
    putT("施工地", rx - titleW + 10, ry + 2 * tRowH + tRowH / 2);
    putT(safeAttrs.location, rx - titleW + 37.5, ry + 2 * tRowH + tRowH / 2);
    putT(safeAttrs.project, rx - titleW + 37.5, ry + 1 * tRowH + tRowH / 2);
    putT(safeAttrs.office, rx - titleW + 37.5, ry + 0 * tRowH + tRowH / 2);

    putT("図面番号", rx - titleW + 55 + 17.5, ry + 4 * tRowH + tRowH / 2);
    putT(safeAttrs.drawNo, rx - titleW + 55 + 17.5, ry + 3 * tRowH + tRowH / 2);
    putT("縮尺", rx - titleW + 55 + 17.5, ry + 2 * tRowH + tRowH / 2);
    putT(safeAttrs.scaleText, rx - titleW + 55 + 17.5, ry + 1 * tRowH + tRowH / 2);

    const topBound = safeOffsetY + (gridMaxY - graphElevBase) * (1000 / scaleV) + 15;
    const bottomBound = Math.min(tableBottom, ry) - 10;
    return { maxX: Math.max(rx, graphW + 10), topBound, bottomBound };
}

function downloadDxfContent(dxf, filename, triggerDownload, showWarning) {
    const rawBase = String(filename || 'profile').replace(/\.dxf$/i, '');
    const safeBase = Utils.sanitizeFileName(rawBase, 'profile');
    const safeName = `${safeBase}.dxf`;
    const utf8Name = `${safeBase}_utf8.dxf`;
    try {
        const uint8Array = encodeText(dxf, 'SJIS');
        const blob = new Blob([uint8Array], { type: 'application/dxf' });

        if (showWarning) showWarning(false);
        triggerDownload(blob, safeName);
    } catch (e) {
        console.warn("Shift-JIS conversion failed, falling back to UTF-8", e);
        if (showWarning) showWarning(true);
        const blob = new Blob([dxf], { type: 'application/dxf' });
        triggerDownload(blob, utf8Name);
    }
}

export function generateProfileDXF(drawingData, attrs, triggerDownload, showWarning, filename = 'profile.dxf') {
    if (!drawingData || !Array.isArray(drawingData.results) || drawingData.results.length === 0) return false;
    const { pw, ph, viewW, viewH } = drawingData;

    let entities = "";
    appendProfileEntities(drawingData, attrs, 0, null, (chunk) => { entities += chunk; });

    let dxf = "";
    dxf += "0\nSECTION\n2\nHEADER\n";
    dxf += "9\n$ACADVER\n1\nAC1015\n";
    dxf += "9\n$DWGCODEPAGE\n3\nANSI_932\n";
    dxf += "9\n$EXTMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$EXTMAX\n10\n" + safeFixed(viewW, 3) + "\n20\n" + safeFixed(viewH, 3) + "\n30\n0.0\n";
    dxf += "9\n$LIMMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$LIMMAX\n10\n" + safeFixed(pw, 3) + "\n20\n" + safeFixed(ph, 3) + "\n30\n0.0\n";
    dxf += "0\nENDSEC\n";
    dxf += "0\nSECTION\n2\nENTITIES\n";
    dxf += entities;
    dxf += "0\nENDSEC\n0\nEOF\n";

    downloadDxfContent(dxf, filename, triggerDownload, showWarning);
    return true;
}

export function generateCombinedProfileDXF(routeDrawings, triggerDownload, showWarning, filename = 'profile_all.dxf') {
    if (!Array.isArray(routeDrawings) || routeDrawings.length === 0) return false;

    let entities = "";
    let currentOffsetY = 0;
    let globalMaxX = 420;
    let globalMaxY = 297;
    let globalMinY = -100;

    routeDrawings.forEach((item, idx) => {
        const { routeName, drawingData, attrs } = item;
        if (!drawingData || !drawingData.results || drawingData.results.length === 0) return;

        // 2路線目以降は前回の最下部から余白60mmを取り、その路線の最大標高が収まるように下へオフセット
        if (idx > 0) {
            const { results } = drawingData;
            const graphElevBase = Utils.sanitizeFiniteNumber(drawingData.graphElevBase, 0);
            const scaleV = Math.max(1, Utils.sanitizeFiniteNumber(drawingData.scaleV, 1000));
            const maxElev = Math.max(...results.map(r => Utils.sanitizeFiniteNumber(r.elev, 0)));
            const gridMaxY = Math.ceil(maxElev / 5) * 5;
            const upperHeight = (gridMaxY - graphElevBase) * (1000 / scaleV) + 20;
            currentOffsetY = globalMinY - 60 - upperHeight;
        }

        const bounds = appendProfileEntities(
            drawingData,
            attrs,
            currentOffsetY,
            routeName || `路線${idx + 1}`,
            (chunk) => { entities += chunk; }
        );
        if (bounds.maxX > globalMaxX) globalMaxX = bounds.maxX;
        if (bounds.topBound > globalMaxY) globalMaxY = bounds.topBound;
        if (bounds.bottomBound < globalMinY) globalMinY = bounds.bottomBound;
    });

    const firstDrawing = routeDrawings[0].drawingData;
    const pw = firstDrawing ? firstDrawing.pw : 420;
    const ph = firstDrawing ? firstDrawing.ph : 297;

    let dxf = "";
    dxf += "0\nSECTION\n2\nHEADER\n";
    dxf += "9\n$ACADVER\n1\nAC1015\n";
    dxf += "9\n$DWGCODEPAGE\n3\nANSI_932\n";
    dxf += "9\n$EXTMIN\n10\n-30.0\n20\n" + safeFixed(globalMinY, 3) + "\n30\n0.0\n";
    dxf += "9\n$EXTMAX\n10\n" + safeFixed(globalMaxX, 3) + "\n20\n" + safeFixed(globalMaxY, 3) + "\n30\n0.0\n";
    dxf += "9\n$LIMMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$LIMMAX\n10\n" + safeFixed(pw, 3) + "\n20\n" + safeFixed(ph, 3) + "\n30\n0.0\n";
    dxf += "0\nENDSEC\n";
    dxf += "0\nSECTION\n2\nENTITIES\n";
    dxf += entities;
    dxf += "0\nENDSEC\n0\nEOF\n";

    downloadDxfContent(dxf, filename, triggerDownload, showWarning);
    return true;
}
