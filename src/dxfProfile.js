function createDxfHelpers(appendFn) {
    const addDxfLine = (x1, y1, x2, y2, layer = "0") => {
        appendFn("0\nLINE\n8\n" + layer + "\n" +
            "10\n" + x1.toFixed(3) + "\n20\n" + y1.toFixed(3) + "\n30\n0.0\n" +
            "11\n" + x2.toFixed(3) + "\n21\n" + y2.toFixed(3) + "\n31\n0.0\n");
    };

    const addDxfText = (txt, x, y, h, rot = 0, layer = "TEXT", align = "center") => {
        let s = "0\nTEXT\n8\n" + layer + "\n";
        s += "1\n" + txt + "\n";
        s += "10\n" + x.toFixed(3) + "\n20\n" + y.toFixed(3) + "\n30\n0.0\n";
        s += "40\n" + h.toFixed(2) + "\n";

        let alignGrp = 0; // 0:Left, 1:Center, 2:Right
        if (align === "center") alignGrp = 1;
        else if (align === "right") alignGrp = 2;

        s += "50\n" + rot.toFixed(2) + "\n";

        if (alignGrp > 0) {
            s += "72\n" + alignGrp + "\n";
            s += "11\n" + x.toFixed(3) + "\n21\n" + y.toFixed(3) + "\n31\n0.0\n";
        }
        appendFn(s);
    };

    return { addDxfLine, addDxfText };
}

function appendProfileEntities(drawingData, attrs, offsetY, routeLabel, appendFn) {
    const { results, graphElevBase, scaleH, scaleV, viewW, viewH } = drawingData;
    const { addDxfLine, addDxfText } = createDxfHelpers(appendFn);

    const gridLayer = "GRID";
    const graphW = results[results.length - 1].cDist * (1000 / scaleH);
    const minElev = Math.min(...results.map(r => r.elev));
    const maxElev = Math.max(...results.map(r => r.elev));

    let gridMinY = Math.floor(minElev / 5) * 5;
    let gridMaxY = Math.ceil(maxElev / 5) * 5;
    if (gridMaxY === gridMinY) gridMaxY += 5;

    if (routeLabel) {
        const topY = offsetY + (gridMaxY - graphElevBase) * (1000 / scaleV) + 8;
        addDxfText(routeLabel, 0, topY, 4.5, 0, "TEXT", "left");
    }

    for (let e = gridMinY; e <= gridMaxY; e += 5) {
        const plotY = offsetY + (e - graphElevBase) * (1000 / scaleV);
        addDxfLine(0, plotY, graphW, plotY, gridLayer);
        addDxfText(e.toFixed(2), -2, plotY, 2.5, 0, "TEXT", "right");
        addDxfText(e.toFixed(2), graphW + 2, plotY, 2.5, 0, "TEXT", "left");
    }

    // 地盤線
    let polyStr = "0\nPOLYLINE\n8\nTERRAIN\n66\n1\n";
    for (let i = 0; i < results.length; i++) {
        const r = results[i];
        const px = r.cDist * (1000 / scaleH);
        const py = offsetY + (r.elev - graphElevBase) * (1000 / scaleV);
        polyStr += "0\nVERTEX\n8\nTERRAIN\n10\n" + px.toFixed(3) + "\n20\n" + py.toFixed(3) + "\n30\n0.0\n";
    }
    polyStr += "0\nSEQEND\n";
    appendFn(polyStr);

    // 縦罫線と測点情報（表）
    const tableBaseY = offsetY - 5;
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
        const px = r.cDist * (1000 / scaleH);
        const py = offsetY + (r.elev - graphElevBase) * (1000 / scaleV);

        addDxfLine(px, offsetY, px, py, "GRID_V");
        addDxfLine(px, tableBaseY, px, tableBottom, "TABLE");

        const dx = px;
        const ptTxt = r.pt || i.toString();
        const sDistTxt = i === 0 ? "" : r.hDist.toFixed(2);
        const cDistTxt = r.cDist.toFixed(2);
        const gradTxt = i === 0 ? "" : (r.grad > 0 ? "+" : "") + r.grad.toFixed(1) + "%";
        const elevTxt = r.elev.toFixed(2);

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
    const ry = offsetY - (viewH - (maxElev - graphElevBase) * (1000 / scaleV) - 40);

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

    putT(attrs.year, rx - titleW + 10, ry + 4 * tRowH + tRowH / 2);
    putT(attrs.constName, rx - titleW + 37.5, ry + 4 * tRowH + tRowH / 2);
    putT("名称", rx - titleW + 10, ry + 3 * tRowH + tRowH / 2);
    putT(attrs.title, rx - titleW + 37.5, ry + 3 * tRowH + tRowH / 2);
    putT("施工地", rx - titleW + 10, ry + 2 * tRowH + tRowH / 2);
    putT(attrs.location, rx - titleW + 37.5, ry + 2 * tRowH + tRowH / 2);
    putT(attrs.project, rx - titleW + 37.5, ry + 1 * tRowH + tRowH / 2);
    putT(attrs.office, rx - titleW + 37.5, ry + 0 * tRowH + tRowH / 2);

    putT("図面番号", rx - titleW + 55 + 17.5, ry + 4 * tRowH + tRowH / 2);
    putT(attrs.drawNo, rx - titleW + 55 + 17.5, ry + 3 * tRowH + tRowH / 2);
    putT("縮尺", rx - titleW + 55 + 17.5, ry + 2 * tRowH + tRowH / 2);
    putT(attrs.scaleText, rx - titleW + 55 + 17.5, ry + 1 * tRowH + tRowH / 2);

    const topBound = offsetY + (gridMaxY - graphElevBase) * (1000 / scaleV) + 15;
    const bottomBound = Math.min(tableBottom, ry) - 10;
    return { maxX: Math.max(rx, graphW + 10), topBound, bottomBound };
}

function downloadDxfContent(dxf, filename, triggerDownload, showWarning) {
    const safeName = filename && filename.endsWith('.dxf') ? filename : `${filename || 'profile'}.dxf`;
    const utf8Name = safeName.replace(/\.dxf$/i, '_utf8.dxf');
    try {
        if (typeof Encoding === 'undefined') throw new Error("Encoding.js is not loaded.");
        const unicodeArray = Encoding.stringToCode(dxf);
        const sjisArray = Encoding.convert(unicodeArray, 'SJIS', 'UNICODE');
        const uint8Array = new Uint8Array(sjisArray);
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
    if (!drawingData) return false;
    const { pw, ph, viewW, viewH } = drawingData;

    let entities = "";
    appendProfileEntities(drawingData, attrs, 0, null, (chunk) => { entities += chunk; });

    let dxf = "";
    dxf += "0\nSECTION\n2\nHEADER\n";
    dxf += "9\n$ACADVER\n1\nAC1015\n";
    dxf += "9\n$DWGCODEPAGE\n3\nANSI_932\n";
    dxf += "9\n$EXTMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$EXTMAX\n10\n" + viewW.toFixed(3) + "\n20\n" + viewH.toFixed(3) + "\n30\n0.0\n";
    dxf += "9\n$LIMMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$LIMMAX\n10\n" + pw.toFixed(3) + "\n20\n" + ph.toFixed(3) + "\n30\n0.0\n";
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
            const { results, graphElevBase, scaleV } = drawingData;
            const maxElev = Math.max(...results.map(r => r.elev));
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
    dxf += "9\n$EXTMIN\n10\n-30.0\n20\n" + globalMinY.toFixed(3) + "\n30\n0.0\n";
    dxf += "9\n$EXTMAX\n10\n" + globalMaxX.toFixed(3) + "\n20\n" + globalMaxY.toFixed(3) + "\n30\n0.0\n";
    dxf += "9\n$LIMMIN\n10\n0.0\n20\n-100.0\n30\n0.0\n";
    dxf += "9\n$LIMMAX\n10\n" + pw.toFixed(3) + "\n20\n" + ph.toFixed(3) + "\n30\n0.0\n";
    dxf += "0\nENDSEC\n";
    dxf += "0\nSECTION\n2\nENTITIES\n";
    dxf += entities;
    dxf += "0\nENDSEC\n0\nEOF\n";

    downloadDxfContent(dxf, filename, triggerDownload, showWarning);
    return true;
}
