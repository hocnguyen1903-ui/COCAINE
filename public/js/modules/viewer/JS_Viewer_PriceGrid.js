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
        return grid.columns.slice(1).map((right, index) => {
            const left = grid.columns[index];
            if (right - left < 25) return null;
            const edges = [];
            let groupStart = -1;
            for (let y = top; y < bottom; y++) {
                const drift = grid.columnDrift * (y / sy - grid.originY);
                const from = Math.max(1, Math.ceil((left + drift + 2) * sx));
                const to = Math.min(width - 1, Math.floor((right + drift - 2) * sx));
                let count = 0;
                let total = 0;
                for (let x = from; x < to; x += 2) {
                    const dy = y + Math.round(grid.rowDrift * (x / sx - grid.originX) * sy);
                    if (dy <= 0 || dy >= height - 1) continue;
                    total++;
                    if (Math.min(luminance[dy * width + x], luminance[(dy + 1) * width + x]) < 166) count++;
                }
                if (count >= 0.72 * total && total >= 12) {
                    if (groupStart < 0) groupStart = y;
                } else if (groupStart >= 0) {
                    if (y - groupStart <= Math.max(5, 3 * sy)) edges.push((groupStart + y) / (2 * sy));
                    groupStart = -1;
                }
            }
            if (edges.length < 4) return null;
            return [
                grid.rows[0],
                ...edges.filter((y) => y > grid.rows[0] + 2 && y < grid.rows.at(-1) - 2),
                grid.rows.at(-1)
            ];
        });
    }
    if (typeof module !== "undefined" && module.exports) {
        module.exports = findPriceGrids;
        module.exports.findPreviewCellRows = findPreviewCellRows;
    } else {
        root.__BconsViewer.findPl01PriceGrids = findPriceGrids;
        root.__BconsViewer.findPl01PreviewCellRows = findPreviewCellRows;
    }
})(globalThis);
