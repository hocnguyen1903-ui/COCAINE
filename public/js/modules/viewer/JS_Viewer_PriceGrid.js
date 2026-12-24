(function (root) {
    "use strict";
    // Các trang scan có thể hơi nghiêng. Chọn góc có nhiều đường kẻ dài nhất.
    const slopes = [-0.016, -0.012, -0.008, -0.004, 0, 0.004, 0.008, 0.012, 0.016];
    const windows = [
        [0.04, 0.27],
        [0.08, 0.4],
        [0.12, 0.65],
        [0.25, 0.58],
        [0.35, 0.78],
        [0.48, 0.81],
        [0.59, 0.86],
        [0.06, 0.84]
    ];
    const round = (n) => Math.round(n * 1000) / 1000;
    function lineProjection(data, width, height, transpose, start, stop, lower, upper, threshold) {
        let best;
        const sample = 60;
        for (const slope of slopes) {
            const votes = new Uint8Array(upper - lower);
            for (let i = 0; i < sample; i++) {
                const along = Math.round(start + ((stop - start) * i) / (sample - 1));
                const shift = Math.round((along - start) * slope);
                if (transpose) {
                    for (let across = lower; across < upper; across++) {
                        const y = across + shift;
                        if (y >= 0 && y < height && data[y * width + along] < 178) votes[across - lower]++;
                    }
                } else {
                    const offset = along * width;
                    for (let across = lower; across < upper; across++) {
                        const x = across + shift;
                        if (x >= 0 && x < width && data[offset + x] < 178) votes[across - lower]++;
                    }
                }
            }
            const lines = [];
            let score = 0;
            for (let i = 0; i < votes.length; i++) {
                if (votes[i] < sample * threshold) continue;
                const from = i;
                let max = i;
                while (i + 1 < votes.length && votes[i + 1] >= sample * threshold) {
                    i++;
                    if (votes[i] > votes[max]) max = i;
                }
                if (i - from > Math.max(5, upper * 0.009)) continue;
                if (lines.length && max + lower - lines.at(-1) < Math.max(8, upper * 0.008)) {
                    const old = lines.at(-1) - lower;
                    if (votes[old] >= votes[max]) continue;
                    lines.pop();
                    score -= (votes[old] / sample) ** 2;
                }
                lines.push(lower + max);
                score += (votes[max] / sample) ** 2;
            }
            if (lines.length >= (transpose ? 4 : 6) && (!best || best.score < score))
                best = { score, lines, slope, origin: start };
        }
        return best;
    }
    function findPriceGrids(data, width, height, pageWidth, pageHeight, lowContrast = false) {
        if (!data || width < 300 || height < 300 || !Number.isFinite(pageWidth) || !Number.isFinite(pageHeight))
            return [];
        const sx = width / pageWidth,
            sy = height / pageHeight;
        const candidates = [];
        for (const [low, high] of windows) {
            const x = lineProjection(
                data,
                width,
                height,
                false,
                Math.round(low * height),
                Math.round(high * height),
                Math.ceil(width * 0.018),
                Math.floor(width * 0.982),
                lowContrast ? 0.48 : 0.54
            );
            if (!x || x.lines.length > 22 || x.lines.at(-1) - x.lines[0] < width * 0.47) continue;
            const span = x.lines.at(-1) - x.lines[0];
            const left = Math.round(x.lines[0] + span * 0.025),
                right = Math.round(x.lines.at(-1) - span * 0.025);
            const y = lineProjection(
                data,
                width,
                height,
                true,
                left,
                right,
                Math.ceil(height * 0.018),
                Math.floor(height * 0.982),
                lowContrast ? 0.51 : 0.59
            );
            if (!y || y.lines.length > 105 || y.lines.at(-1) - y.lines[0] < height * 0.055) continue;
            const edgesX = x.lines.map((v) => round(v / sx));
            const key = edgesX.map((n) => Math.round(n / 4)).join(",");
            if (candidates.some((c) => c.key === key)) continue;
            candidates.push({
                key,
                score: x.score * Math.min(1, y.lines.length / 9),
                grid: {
                    columns: edgesX,
                    originY: round(x.origin / sy),
                    columnDrift: round((x.slope * sy) / sx),
                    rows: y.lines.map((v) => round(v / sy)),
                    originX: round(y.origin / sx),
                    rowDrift: round((y.slope * sx) / sy),
                    ...(lowContrast ? { lowContrast } : {})
                }
            });
        }
        return candidates
            .sort((a, b) => b.score - a.score)
            .slice(0, 4)
            .map((item) => item.grid);
    }
    function findPreviewCellRows(luminance, width, height, pageWidth, pageHeight, grid) {
        const sx = width / pageWidth;
        const sy = height / pageHeight;
        const top = Math.max(2, Math.ceil(grid.rows[0] * sy));
        const bottom = Math.min(height - 2, Math.floor(grid.rows.at(-1) * sy));
        if (bottom <= top) return [];
        const columns = grid.columns.slice(1).map((right, index) => {
            const left = grid.columns[index];
            if (right - left < 25) return null;
            const light = new Float32Array(bottom - top);
            const dark = new Float32Array(bottom - top);
            for (let y = top; y < bottom; y++) {
                const drift = grid.columnDrift * (y / sy - grid.originY);
                const from = Math.max(1, Math.ceil((left + drift + 2) * sx));
                const to = Math.min(width - 1, Math.floor((right + drift - 2) * sx));
                let ink = 0;
                let darkInk = 0;
                let total = 0;
                for (let x = from; x < to; x += 2) {
                    const dy = y + Math.round(grid.rowDrift * (x / sx - grid.originX) * sy);
                    if (dy <= 0 || dy >= height - 1) continue;
                    total++;
                    const pixel = Math.min(luminance[dy * width + x], luminance[(dy + 1) * width + x]);
                    if (pixel < 166) ink++;
                    if (pixel < 150) darkInk++;
                }
                if (total >= 12) {
                    light[y - top] = ink / total;
                    dark[y - top] = darkInk / total;
                }
            }
            return { light, dark };
        });
        const minColumns = Math.max(4, Math.ceil(columns.filter(Boolean).length * 0.6));
        const sharedRule = new Uint8Array(bottom - top);
        for (let i = 0; i < sharedRule.length; i++) {
            let support = 0;
            for (const column of columns) {
                if (column && Math.max(column.dark[i - 1] || 0, column.dark[i], column.dark[i + 1] || 0) >= 0.55)
                    support++;
            }
            sharedRule[i] = Number(support >= minColumns);
        }
        function ruleCenters(accept) {
            const edges = [];
            let groupStart = -1;
            for (let y = top; y < bottom; y++) {
                if (accept(y - top)) {
                    if (groupStart < 0) groupStart = y;
                } else if (groupStart >= 0) {
                    if (y - groupStart <= Math.max(5, 3 * sy)) edges.push((groupStart + y) / (2 * sy));
                    groupStart = -1;
                }
            }
            return edges;
        }
        function hasPrintedWall(columnX, edgeY) {
            const crossingY = (edgeY + grid.rowDrift * (columnX - grid.originX)) * sy;
            const near = Math.ceil(2 * sy);
            const far = Math.ceil(8 * sy);
            const tolerance = Math.max(2, Math.ceil(2 * sx));
            return [-1, 1].every((direction) => {
                let hits = 0;
                for (let i = near; i <= far; i++) {
                    const y = Math.round(crossingY + direction * i);
                    if (y < 0 || y >= height) continue;
                    const x = Math.round((columnX + grid.columnDrift * (y / sy - grid.originY)) * sx);
                    for (let dx = -tolerance; dx <= tolerance; dx++) {
                        if (x + dx >= 0 && x + dx < width && luminance[y * width + x + dx] < 155) {
                            hits++;
                            break;
                        }
                    }
                }
                return hits >= (far - near + 1) * 0.67;
            });
        }
        return columns.map((column, index) => {
            if (!column) return null;
            const edges = ruleCenters((i) => column.light[i] >= 0.72);
            if (edges.length < 4) return null;
            // Hai vách dọc phải còn in qua giao điểm để loại hàng gộp có chữ trải ngang.
            const additional = ruleCenters((i) => sharedRule[i] && column.light[i] >= 0.55 && column.dark[i] >= 0.3);
            for (const edge of additional) {
                if (
                    !edges.some((existing) => Math.abs(existing - edge) <= 3) &&
                    hasPrintedWall(grid.columns[index], edge) &&
                    hasPrintedWall(grid.columns[index + 1], edge)
                ) {
                    edges.push(edge);
                }
            }
            return [
                grid.rows[0],
                ...edges.filter((y) => y > grid.rows[0] + 2 && y < grid.rows.at(-1) - 2).sort((a, b) => a - b),
                grid.rows.at(-1)
            ];
        });
    }
    function findPreviewMergedRows(luminance, width, height, pageWidth, pageHeight, grid) {
        if (!luminance || !grid?.columns || !grid?.rows || grid.columns.length < 3 || grid.rows.length < 2) return null;
        const sx = width / pageWidth;
        const sy = height / pageHeight;
        const numCols = grid.columns.length - 1;
        const mergedRows = new Array(grid.rows.length - 1).fill(null);
        const rowGroups = new Array(grid.rows.length - 1).fill(-1);
        let foundAny = false;

        function hasContinuousHorizontalRule(edgeY) {
            const xStart = Math.max(0, Math.round(grid.columns[0] * sx));
            const xEnd = Math.min(width - 1, Math.round(grid.columns.at(-1) * sx));
            const totalX = xEnd - xStart + 1;
            if (totalX < 20) return true;
            const yBase = Math.round(edgeY * sy);
            let bestRatio = 0;
            for (let dy = -2; dy <= 2; dy++) {
                const y = yBase + dy;
                if (y < 0 || y >= height) continue;
                let dark = 0;
                for (let x = xStart; x <= xEnd; x++) {
                    if (luminance[y * width + x] < 195) dark++;
                }
                const ratio = dark / totalX;
                if (ratio > bestRatio) bestRatio = ratio;
            }
            return bestRatio >= 0.8;
        }

        for (let r = 0; r < grid.rows.length - 1; r++) {
            const topPt = grid.rows[r];
            const botPt = grid.rows[r + 1];
            const rowH = botPt - topPt;
            // Bỏ qua hàng quá mỏng (viền kép / khe nhiễu)
            if (rowH < 8) continue;
            const pad = Math.min(3, Math.max(1.5, rowH * 0.14));
            const yStart = Math.max(0, Math.ceil((topPt + pad) * sy));
            const yEnd = Math.min(height - 1, Math.floor((botPt - pad) * sy));
            const spanY = yEnd - yStart + 1;
            if (spanY < 5) continue;

            // Đo độ liên tục nét dọc theo từng độ lệch dx cố định (chống chữ nghiêng cộng dồn giả,
            // đồng thời bắt được vách dọc thật bị lệch vài px do trang scan nghiêng/cong nhẹ).
            const scanTol = Math.max(3, Math.ceil(3.5 * sx));
            const wallExists = new Array(numCols).fill(true);
            let rowHasMerge = false;
            for (let c = 1; c < numCols; c++) {
                const colX = grid.columns[c];
                const step = spanY > 36 ? 2 : 1;
                let bestRatio = 0;
                let bestRunRatio = 0;
                for (let dx = -scanTol; dx <= scanTol; dx++) {
                    let hits = 0;
                    let run = 0;
                    let maxRun = 0;
                    let total = 0;
                    for (let y = yStart; y <= yEnd; y += step) {
                        const yPt = y / sy;
                        const xCenter = Math.round((colX + grid.columnDrift * (yPt - grid.originY)) * sx) + dx;
                        const yShifted = Math.round(y + grid.rowDrift * (colX - grid.originX) * sy);
                        if (yShifted < 0 || yShifted >= height) continue;
                        total++;
                        // Chỉ lấy ±1px khử răng cưa quanh đúng 1 trục dọc dx cố định
                        let dark = false;
                        for (let aa = -1; aa <= 1; aa++) {
                            const x = xCenter + aa;
                            if (x >= 0 && x < width && luminance[yShifted * width + x] < 195) {
                                dark = true;
                                break;
                            }
                        }
                        if (dark) {
                            hits++;
                            run++;
                            if (run > maxRun) maxRun = run;
                        } else {
                            run = 0;
                        }
                    }
                    if (total > 0) {
                        const ratio = hits / total;
                        const runRatio = maxRun / total;
                        if (ratio > bestRatio) bestRatio = ratio;
                        if (runRatio > bestRunRatio) bestRunRatio = runRatio;
                    }
                    if (bestRatio >= 0.9 && bestRunRatio >= 0.75) break;
                }
                if (bestRatio < 0.85 && bestRunRatio < 0.72) {
                    wallExists[c] = false;
                    rowHasMerge = true;
                }
            }
            if (rowHasMerge) {
                const spans = new Array(numCols);
                let sid = 0;
                spans[0] = 0;
                for (let c = 1; c < numCols; c++) {
                    if (wallExists[c]) sid++;
                    spans[c] = sid;
                }
                mergedRows[r] = spans;
                // Nếu hai băng liền kề cùng kiểu gộp ngang mà vách ngang giữa chúng không phải
                // đường kẻ liền (đường kẻ giả từ chữ), ghép chung một mã nhóm hàng.
                const prevSpans = r > 0 ? mergedRows[r - 1] : null;
                if (
                    prevSpans &&
                    prevSpans.length === spans.length &&
                    prevSpans.every((val, idx) => val === spans[idx]) &&
                    !hasContinuousHorizontalRule(topPt)
                ) {
                    rowGroups[r] = rowGroups[r - 1];
                } else {
                    rowGroups[r] = r;
                }
                foundAny = true;
            }
        }
        if (!foundAny) return null;
        return mergedRows.map((spans, r) => (spans ? { group: rowGroups[r], spans } : null));
    }
    if (typeof module !== "undefined" && module.exports) {
        module.exports = findPriceGrids;
        module.exports.findPreviewCellRows = findPreviewCellRows;
        module.exports.findPreviewMergedRows = findPreviewMergedRows;
    } else {
        root.__BconsViewer.findPl01PriceGrids = findPriceGrids;
        root.__BconsViewer.findPl01PreviewCellRows = findPreviewCellRows;
        root.__BconsViewer.findPl01PreviewMergedRows = findPreviewMergedRows;
    }
})(globalThis);
