export const $id = id => document.getElementById(id);
export const bindClick = (el, fn) => { if (el) el.addEventListener('click', fn); };

export const CONSTANTS = {
    LAT_DEG_PER_METER: 1 / 111111,
    PAPER_CONFIGS: {
        'A4_portrait': { w: 210, h: 296, expW: 1600, expH: 2262, paddingX: 250, paddingY: 300, shiftY: 150 },
        'A4_landscape': { w: 296, h: 210, expW: 2262, expH: 1600, paddingX: 300, paddingY: 200, shiftY: 50 },
        'A3_portrait': { w: 297, h: 420, expW: 2262, expH: 3200, paddingX: 350, paddingY: 400, shiftY: 200 },
        'A3_landscape': { w: 420, h: 297, expW: 3200, expH: 2262, paddingX: 400, paddingY: 300, shiftY: 100 },
        'A2_portrait': { w: 420, h: 594, expW: 3200, expH: 4526, paddingX: 500, paddingY: 600, shiftY: 300 },
        'A2_landscape': { w: 594, h: 420, expW: 4526, expH: 3200, paddingX: 600, paddingY: 500, shiftY: 200 },
        'A1_portrait': { w: 594, h: 841, expW: 4526, expH: 6408, paddingX: 700, paddingY: 800, shiftY: 400 },
        'A1_landscape': { w: 841, h: 594, expW: 6408, expH: 4526, paddingX: 800, paddingY: 700, shiftY: 300 },
        'A0_portrait': { w: 841, h: 1189, expW: 6408, expH: 9060, paddingX: 1000, paddingY: 1100, shiftY: 550 },
        'A0_landscape': { w: 1189, h: 841, expW: 9060, expH: 6408, paddingX: 1100, paddingY: 1000, shiftY: 450 }
    }
};

export const Utils = {
    deg2rad: (deg) => deg * (Math.PI / 180),
    round4: (val) => (Math.round((val + Number.EPSILON) * 10000) / 10000).toFixed(4),
    parseDMS: (str) => {
        const matches = str.match(/-?\d+(\.\d+)?/g);
        if (!matches || matches.length < 3) return null;
        const sign = parseFloat(matches[0]) < 0 ? -1 : 1;
        return sign * (Math.abs(parseFloat(matches[0])) + parseFloat(matches[1])/60 + parseFloat(matches[2])/3600);
    },
    calculatePolygonArea: (points) => {
        if (points.length < 3) return 0;
        let area = 0;
        for (let i = 0; i < points.length; i++) {
            let j = (i + 1) % points.length;
            area += points[i].x * points[j].y - points[j].x * points[i].y;
        }
        return Math.abs(area / 2);
    },
    isPointInPolygon: (point, vs) => {
        let x = point[0], y = point[1];
        let inside = false;
        for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
            let xi = vs[i][0], yi = vs[i][1];
            let xj = vs[j][0], yj = vs[j][1];
            let intersect = ((yi > y) != (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    },
    calculateMagDeclination: (lat, lon) => {
        const dPhi = lat - 37.0;
        const dLam = lon - 138.0;
        const dMin = 501.0 + 22.31 * dPhi - 7.85 * dLam + 0.54 * Math.pow(dPhi, 2) - 0.70 * dPhi * dLam - 0.14 * Math.pow(dLam, 2);
        return (dMin / 60.0);
    },
    estimateTextWidth: (text, fontSize) => {
        let width = 0;
        for (let i = 0; i < text.length; i++) { width += (text.charCodeAt(i) > 255) ? fontSize : fontSize * 0.6; }
        return width;
    },
    pointToLineDistance: (p, p1, p2) => {
        const l2 = Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2);
        if (l2 === 0) return Math.sqrt(Math.pow(p.x - p1.x, 2) + Math.pow(p.y - p1.y, 2));
        let t = ((p.x - p1.x) * (p2.x - p1.x) + (p.y - p1.y) * (p2.y - p1.y)) / l2;
        t = Math.max(0, Math.min(1, t));
        return Math.sqrt(Math.pow(p.x - (p1.x + t * (p2.x - p1.x)), 2) + Math.pow(p.y - (p1.y + t * (p2.y - p1.y)), 2));
    },
    escapeHTML: (str) => String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    isForbiddenKey: (key) => key === '__proto__' || key === 'prototype' || key === 'constructor',
    safeJsonForScript: (val) => JSON.stringify(val ?? '')
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029'),
    sanitizeColor: (color, fallback = '#14533C') => {
        if (typeof color !== 'string') return fallback;
        const trimmed = color.trim();
        if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed;
        if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(trimmed)) return trimmed;
        return fallback;
    },
    sanitizeFiniteNumber: (val, fallback = 0, min = -Infinity, max = Infinity) => {
        if (val === null || val === undefined || val === '' || typeof val === 'boolean') return fallback;
        const num = Number(val);
        if (!Number.isFinite(num)) return fallback;
        return Math.min(max, Math.max(min, num));
    },
    sanitizeFileName: (name, fallback = 'compass_survey_data') => {
        if (name === null || name === undefined) return fallback;
        let s = String(name)
            .replace(/[\x00-\x1f\x7f]/g, '')
            .replace(/^[.\s]+|[.\s]+$/g, '')
            .replace(/[/\\:*?"<>|]/g, '_')
            .replace(/\.{2,}/g, '_')
            .replace(/^[.\s]+|[.\s]+$/g, '')
            .slice(0, 120)
            .replace(/[.\s]+$/g, '');
        if (!s || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) return fallback;
        return s;
    },
    sanitizeImageDataURL: (url) => {
        if (typeof url !== 'string' || url.length > 5 * 1024 * 1024) return null;
        const trimmed = url.trim();
        if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
            return trimmed;
        }
        return null;
    },
    safeCosLat: (lat) => {
        const clamped = Math.max(-85, Math.min(85, Number(lat) || 0));
        return Math.max(0.01, Math.cos(Utils.deg2rad(clamped)));
    },
    sanitizeSurveyData: (raw) => {
        const empty = { tableData: [], attributes: [], annotations: { texts: [], lines: [] }, settings: {}, previewImage: null };
        if (!raw || typeof raw !== 'object') return empty;

        const isFiniteVal = (v) => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));

        const tableData = Array.isArray(raw.tableData)
            ? raw.tableData.slice(0, 50000).filter(Array.isArray).map(r => [
                String(r[0] ?? ''),
                String(r[1] ?? ''),
                String(r[2] ?? ''),
                String(r[3] ?? ''),
                String(r[4] ?? ''),
                r[5] === true || r[5] === 'true',
                r[6] !== false && r[6] !== 'false'
            ])
            : [];

        const attributes = Array.isArray(raw.attributes)
            ? raw.attributes.slice(0, 500).filter(a => a && typeof a === 'object').map(a => ({
                name: String(a.name ?? ''),
                value: String(a.value ?? '')
            }))
            : [];

        const texts = [];
        const lines = [];
        if (raw.annotations && typeof raw.annotations === 'object') {
            if (Array.isArray(raw.annotations.texts)) {
                for (const t of raw.annotations.texts.slice(0, 5000)) {
                    if (!t || typeof t !== 'object' || !isFiniteVal(t.x) || !isFiniteVal(t.y)) continue;
                    const item = {
                        text: String(t.text ?? ''),
                        x: Number(t.x),
                        y: Number(t.y),
                        color: Utils.sanitizeColor(t.color, '#14533C'),
                        fontSize: Utils.sanitizeFiniteNumber(t.fontSize, 14, 4, 200),
                        rotation: Utils.sanitizeFiniteNumber(t.rotation, 0, -100, 100)
                    };
                    if (isFiniteVal(t.baseX)) item.baseX = Number(t.baseX);
                    if (isFiniteVal(t.baseY)) item.baseY = Number(t.baseY);
                    if (isFiniteVal(t.baseRotation)) item.baseRotation = Utils.sanitizeFiniteNumber(t.baseRotation, 0, -100, 100);
                    texts.push(item);
                }
            }
            if (Array.isArray(raw.annotations.lines)) {
                const allowedStyles = ['solid', 'dashed', 'dotted'];
                for (const l of raw.annotations.lines.slice(0, 5000)) {
                    if (!l || typeof l !== 'object' || !Array.isArray(l.points) || l.points.length < 2 || l.points.length > 10000) continue;
                    const pts = [];
                    let valid = true;
                    for (const p of l.points) {
                        if (!p || typeof p !== 'object' || !isFiniteVal(p.x) || !isFiniteVal(p.y)) { valid = false; break; }
                        const pt = { x: Number(p.x), y: Number(p.y) };
                        if (isFiniteVal(p.baseX)) pt.baseX = Number(p.baseX);
                        if (isFiniteVal(p.baseY)) pt.baseY = Number(p.baseY);
                        pts.push(pt);
                    }
                    if (!valid) continue;
                    lines.push({
                        points: pts,
                        color: Utils.sanitizeColor(l.color, '#14533C'),
                        lineWidth: Utils.sanitizeFiniteNumber(l.lineWidth, 2, 1, 50),
                        lineStyle: allowedStyles.includes(l.lineStyle) ? l.lineStyle : 'solid',
                        rotation: Utils.sanitizeFiniteNumber(l.rotation, 0, -100, 100)
                    });
                }
            }
        }

        const settings = {};
        if (raw.settings && typeof raw.settings === 'object') {
            const s = raw.settings;
            if (s.lat !== undefined && isFiniteVal(s.lat)) settings.lat = Utils.sanitizeFiniteNumber(s.lat, 34.097294, -85, 85);
            if (s.lon !== undefined && isFiniteVal(s.lon)) settings.lon = Utils.sanitizeFiniteNumber(s.lon, 135.434808, -180, 180);
            if (s.declination !== undefined && isFiniteVal(s.declination)) settings.declination = Utils.sanitizeFiniteNumber(s.declination, 0, -180, 180);
            if (s.magDeclinationChecked !== undefined) settings.magDeclinationChecked = Boolean(s.magDeclinationChecked);
            if (s.compassAdjustmentChecked !== undefined) settings.compassAdjustmentChecked = Boolean(s.compassAdjustmentChecked);
            if (s.convertEPtoBPChecked !== undefined) settings.convertEPtoBPChecked = Boolean(s.convertEPtoBPChecked);
            if (s.nodeLabelInterval !== undefined && ['0', '1', '2', '5', '10'].includes(String(s.nodeLabelInterval))) {
                settings.nodeLabelInterval = String(s.nodeLabelInterval);
            }
        }

        return {
            tableData,
            attributes,
            annotations: { texts, lines },
            settings,
            previewImage: Utils.sanitizeImageDataURL(raw.previewImage)
        };
    }
};
