// =========================================================================
// BCONS DOCUMENT VIEWER - MODULE 2/4: SEARCH ENGINE & HIGHLIGHTING
// =========================================================================

(() => {
    const BV = window.__BconsViewer;
    const S = BV.state;
    const U = BV.utils;
    let searchSequence = 0;
    let highlightMeasureContext;

    function stripSearchBoxAccents(str) {
        if (!str) return "";
        return String(str)
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/đ/g, "d")
            .replace(/Đ/g, "D");
    }

    function isSingleTechnicalCode(query) {
        const trimmed = query.trim();
        if (/\s+/.test(trimmed)) return false;
        const q = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const hasLetter = /[A-Z]/.test(q);
        const hasDigit = /[0-9]/.test(q);
        return (hasLetter && hasDigit) || (/^[A-Z]{2,5}$/.test(q) && trimmed === trimmed.toUpperCase());
    }

    function cleanCodeToken(str) {
        if (!str) return "";
        return str
            .replace(/[đĐ]/g, "d")
            .toLowerCase()
            .replace(/\?/g, "7")
            .replace(/0/g, "o")
            .replace(/1/g, "l")
            .replace(/i/g, "l")
            .replace(/5/g, "s")
            .replace(/8/g, "b")
            .replace(/[^a-z0-9]/g, "");
    }

    function cleanNaturalToken(str) {
        if (!str) return "";
        return str
            .normalize("NFC")
            .replace(/[\u201C\u201D\u2018\u2019"']/g, "")
            .replace(/²/g, "2")
            .replace(/³/g, "3")
            .replace(/[\u00B5\u03BC]/g, "u")
            .replace(/[àáạảãâầấậẩẫăằắặẳẵÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴ]/g, "a")
            .replace(/[èéẹẻẽêềếệểễÈÉẸẺẼÊỀẾỆỂỄ]/g, "e")
            .replace(/[ìíịỉĩÌÍỊỈĨ]/g, "i")
            .replace(/[òóọỏõôồốộổỗơờớợởỡÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠ]/g, "o")
            .replace(/[ùúụủũưừứựửữÙÚỤỦŨƯỪỨỰỬỮ]/g, "u")
            .replace(/[ỳýỵỷỹỲÝỴỶỸ]/g, "y")
            .replace(/[đĐ]/g, "d")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/(\d)[.,](?=\d)/g, "$1\uE001")
            .replace(/[^a-z0-9\uE001]/g, "")
            .replace(/\uE001/g, ".");
    }

    function cleanSentenceNatural(str) {
        if (!str) return "";
        return str
            .replace(/[\u00B5\u03BC]/g, "u")
            .replace(/[àáạảãâầấậẩẫăằắặẳẵÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴ]/g, "a")
            .replace(/[èéẹẻẽêềếệểễÈÉẸẺẼÊỀẾỆỂỄ]/g, "e")
            .replace(/[ìíịỉĩÌÍỊỈĨ]/g, "i")
            .replace(/[òóọỏõôồốộổỗơờớợởỡÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠ]/g, "o")
            .replace(/[ùúụủũưừứựửữÙÚỤỦŨƯỪỨỰỬỮ]/g, "u")
            .replace(/[ỳýỵỷỹỲÝỴỶỸ]/g, "y")
            .replace(/[đĐ]/g, "d")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/(\d)[.,](?=\d)/g, "$1\uE001")
            .replace(/[^a-z0-9\s\uE001]/g, " ")
            .replace(/\uE001/g, ".")
            .replace(/\s+/g, " ")
            .trim();
    }

    // Cache OCR chỉ lưu khung từ. Canh khung con theo vị trí trong chữ gốc và độ rộng kiểu chữ tỉ lệ.
    function highlightBoundsForRawSpan(token, start, end) {
        const [raw, x, y, w, h] = token;
        if (start === 0 && end === raw.length) return { x, y, w, h };
        if (highlightMeasureContext === undefined) {
            highlightMeasureContext = document.createElement?.("canvas")?.getContext?.("2d") ?? null;
            if (highlightMeasureContext) highlightMeasureContext.font = "40px Arial";
        }
        const measure = (text) => highlightMeasureContext?.measureText(text).width ?? Array.from(text).length;
        const total = measure(raw);
        if (total <= 0) return { x, y, w, h };
        const left = start === 0 ? 0 : Math.min(1, measure(raw.slice(0, start)) / total);
        const right = end === raw.length ? 1 : Math.min(1, measure(raw.slice(0, end)) / total);
        return right > left ? { x: x + w * left, y, w: w * (right - left), h } : { x, y, w, h };
    }

    function highlightBoundsForMatch(token, normalized, start, end, clean = cleanNaturalToken) {
        const raw = token[0];
        if (raw === normalized || (start === 0 && end === normalized.length && raw.length === end)) {
            return highlightBoundsForRawSpan(token, start, end);
        }
        const ranges = [];
        let mapped = "";
        const spaced = clean === cleanSentenceNatural;
        for (const part of raw.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
            const glyph = part[0];
            const from = part.index;
            const to = from + glyph.length;
            const decimal = /^[.,]$/.test(glyph) && /\d/.test(raw[from - 1] ?? "") && /\d/.test(raw[to] ?? "");
            const value = decimal && clean !== cleanCodeToken ? "." : clean(glyph);
            if (!value) {
                if (spaced && mapped && !mapped.endsWith(" ")) {
                    mapped += " ";
                    ranges.push([from, to]);
                }
                continue;
            }
            mapped += value;
            for (let i = 0; i < value.length; i++) ranges.push([from, to]);
        }
        if (mapped.trimEnd() !== normalized || !ranges[start] || !ranges[end - 1]) {
            return highlightBoundsForRawSpan(token, 0, raw.length);
        }
        return highlightBoundsForRawSpan(token, ranges[start][0], ranges[end - 1][1]);
    }

    function isEditDistanceOne(a, b) {
        if (!a || !b) return false;
        if (a === b) return true;
        const la = a.length,
            lb = b.length;
        if (Math.abs(la - lb) > 1) return false;

        if (Math.min(la, lb) === 1) {
            return la !== lb && Math.max(la, lb) === 2 && (a.includes(b) || b.includes(a));
        }

        let i = 0,
            j = 0,
            diffs = 0;
        while (i < la && j < lb) {
            if (a[i] === b[j]) {
                i++;
                j++;
            } else {
                diffs++;
                if (diffs > 1) return false;
                if (la > lb) i++;
                else if (lb > la) j++;
                else {
                    i++;
                    j++;
                }
            }
        }
        if (i < la || j < lb) diffs++;
        return diffs <= 1;
    }

    function isSoftOcrTokenMatch(strToken, queryToken) {
        if (!strToken || !queryToken) return false;
        if (strToken === queryToken) return true;
        if (strToken.includes(".") !== queryToken.includes(".")) return false;

        // Bắt buộc chữ cái đầu tiên khớp chính xác
        if (strToken[0] !== queryToken[0]) return false;

        // Không chạy mờ với từ quá ngắn (< 4 ký tự)
        if (strToken.length < 4 || queryToken.length < 4) return false;

        const digitsA = strToken.replace(/[^0-9]/g, "");
        const digitsB = queryToken.replace(/[^0-9]/g, "");
        if (digitsA !== digitsB) return false;

        return isEditDistanceOne(strToken, queryToken);
    }

    let cachedDictVersion = -1;
    let cachedDictEquivMap = new Map();
    function getDictWordFixEquivMap() {
        const dictState = BV.pl01Index?.dictState;
        const fixes = dictState?.ocrWordFixes;
        if (!fixes || !(fixes instanceof Map) || fixes.size === 0) return null;
        const ver = Number(dictState.version || 0);
        if (ver === cachedDictVersion && cachedDictEquivMap.size > 0) return cachedDictEquivMap;
        const map = new Map();
        const addPair = (a, b) => {
            if (!a || !b || a === b) return;
            if (!map.has(a)) map.set(a, new Set());
            if (!map.has(b)) map.set(b, new Set());
            map.get(a).add(b);
            map.get(b).add(a);
        };
        fixes.forEach((toAcc, fromAcc) => {
            const a = cleanNaturalToken(fromAcc);
            const b = cleanNaturalToken(toAcc);
            if (a && b && a !== b) addPair(a, b);
        });
        cachedDictVersion = ver;
        cachedDictEquivMap = map;
        return map;
    }

    function isDictWordFixMatch(strToken, queryToken) {
        if (!strToken || !queryToken || strToken === queryToken) return false;
        const map = getDictWordFixEquivMap();
        if (!map || map.size === 0) return false;
        return Boolean(map.get(strToken)?.has(queryToken));
    }

    // Cách 1: Gộp nét dọc giống nhau (I/i/l <-> 1) chỉ cho token mã/quy cách có số & chữ
    function isVerticalGlyphPairMatch(strToken, queryToken) {
        if (!strToken || !queryToken || strToken === queryToken) return false;
        if (strToken.length < 4 || strToken.length !== queryToken.length) return false;
        if (strToken.includes(".") !== queryToken.includes(".")) return false;
        if (!/[0-9]/.test(strToken) || !/[0-9]/.test(queryToken)) return false;
        if (!/[a-z]/.test(strToken) && !/[a-z]/.test(queryToken)) return false;
        return (
            strToken.replace(/[il]/g, "1").replace(/o/g, "0") === queryToken.replace(/[il]/g, "1").replace(/o/g, "0")
        );
    }

    function isOcrEquivTokenMatch(strToken, queryToken) {
        return isVerticalGlyphPairMatch(strToken, queryToken) || isDictWordFixMatch(strToken, queryToken);
    }

    // Cơ chế A: Ghép 2 token mã chữ-số liền kề bị OCR tách khoảng trắng (VD: "W A07" <-> "WA07")
    function isSplitCodePairMatch(cleanA, xA, yA, wA, hA, cleanB, xB, yB, wB, hB, queryToken) {
        if (!cleanA || !cleanB || !queryToken) return false;
        const aSingleLetter = cleanA.length === 1 && /^[a-z]$/.test(cleanA);
        const bSingleLetter = cleanB.length === 1 && /^[a-z]$/.test(cleanB);
        if (!((aSingleLetter && /[0-9]/.test(cleanB)) || (bSingleLetter && /[0-9]/.test(cleanA)))) return false;
        const merged = cleanA + cleanB;
        if (merged !== queryToken && !isVerticalGlyphPairMatch(merged, queryToken)) return false;
        if (Math.abs(yA - yB) > 5) return false;
        const gap = xB - (xA + wA);
        const avgH = Math.max(6, (hA + hB) / 2);
        return gap >= -3 && gap <= Math.max(4, avgH * 0.55);
    }

    // Cơ chế C: Bỏ qua duy nhất 1 token vạch đơn ("1"/"I"/"|"/"\") do OCR đọc nhầm dấu "/" kẹp giữa 2 từ chữ
    function isSlashMisreadSeparator(rawStr, cleanStr, prevClean, nextClean) {
        const raw = String(rawStr || "").trim();
        if (raw !== "|" && raw !== "\\" && cleanStr !== "1" && cleanStr !== "i") return false;
        if (!prevClean || !nextClean) return false;
        if (prevClean.length < 2 || nextClean.length < 2) return false;
        return !/[0-9]/.test(prevClean) && !/[0-9]/.test(nextClean);
    }

    function isMergedDictFixMatch(rawStr, qTokens, startK, endK) {
        const map = getDictWordFixEquivMap();
        if (!map || map.size === 0 || !rawStr) return false;
        const parts = String(rawStr)
            .split(/[.\-\/\\,:]+/)
            .map(cleanNaturalToken)
            .filter(Boolean);
        const spanLen = endK - startK + 1;
        if (parts.length !== spanLen || parts.length < 2) return false;
        let usedFix = false;
        for (let idx = 0; idx < spanLen; idx++) {
            const qt = qTokens[startK + idx];
            const pt = parts[idx];
            if (pt === qt) continue;
            if (isDictWordFixMatch(pt, qt)) {
                usedFix = true;
                continue;
            }
            return false;
        }
        return usedFix;
    }

    function naturalWordEndRatio(raw, target) {
        const leading = String(raw || "").match(/^[^\p{L}\d]*(?:[\p{L}\d]+(?:[.,](?=\d)\d+)*)/u);
        if (leading && cleanNaturalToken(leading[0]) === target && target !== cleanNaturalToken(raw)) {
            return leading[0].length / raw.length;
        }
        return null;
    }

    function pl01PrintedCell(page, grid, token) {
        if (!grid) return "";
        const x = token[1] + token[3] / 2;
        const y = page.height - token[2] - token[4] / 2;
        const gx = x - grid.columnDrift * (y - grid.originY);
        const gy = y - grid.rowDrift * (x - grid.originX);
        const col = grid.columns.findIndex((pos) => pos > gx) - 1;
        const row = (grid.cellRows?.[col] || grid.rows).findIndex((pos) => pos > gy) - 1;
        return col >= 0 && row >= 0 ? row + ":" + col : "";
    }

    function pl01SearchCell(page, grid, token) {
        if (!grid) return "";
        const x = token[1] + token[3] / 2;
        const y = page.height - token[2] - token[4] / 2;
        const gx = x - grid.columnDrift * (y - grid.originY);
        const gy = y - grid.rowDrift * (x - grid.originX);
        const col = grid.columns.findIndex((pos) => pos > gx) - 1;
        if (col < 0) return "";
        if (grid.mergedRows) {
            const baseRow = grid.rows.findIndex((pos) => pos > gy) - 1;
            const entry = baseRow >= 0 ? grid.mergedRows[baseRow] : null;
            if (entry?.spans && entry.spans[col] !== undefined) {
                return "m:" + entry.group + ":" + entry.spans[col];
            }
        }
        const row = (grid.cellRows?.[col] || grid.rows).findIndex((pos) => pos > gy) - 1;
        return row >= 0 ? row + ":" + col : "";
    }

    function crossesPrintedCell(page, grid, left, right) {
        const leftCell = pl01SearchCell(page, grid, left);
        const rightCell = pl01SearchCell(page, grid, right);
        return leftCell && rightCell && leftCell !== rightCell;
    }

    function canonicalPl01Measurement(value) {
        const match = String(value)
            .trim()
            .match(/^([+-]?)(0|[1-9][0-9]*)(?:,([0-9]+))?$/);
        if (!match) return null;
        const [, sign, integer, fraction = ""] = match;
        const decimals = fraction.replace(/0+$/, "");
        return (sign === "-" && (integer !== "0" || decimals) ? "-" : "") + integer + (decimals ? "," + decimals : "");
    }

    function indexPl01MeasurementCells(page, grid) {
        const measured = new Map();
        if (!grid?.cellRows?.some(Boolean)) return measured;
        const headerY = getPl01TableHeaderBottomY(page);
        if (headerY === null) return measured;
        const headerCells = new Map();
        const cells = new Map();
        for (const item of page.textItems) {
            const raw = String(item[0] || "").trim();
            if (!raw || raw === "|" || !(item[3] > 0 && item[4] > 0)) continue;
            const cell = pl01PrintedCell(page, grid, item);
            if (!cell) continue;
            const column = Number(cell.split(":")[1]);
            if (!grid.cellRows[column]) continue;
            if (item[2] >= headerY - 14 && item[2] <= headerY + 34) {
                const labels = headerCells.get(cell) || [];
                labels.push(item);
                headerCells.set(cell, labels);
            }
            if (item[2] < headerY - 14) {
                const items = cells.get(cell) || [];
                items.push(item);
                cells.set(cell, items);
            }
        }
        const measurementColumns = new Set();
        for (const [cell, labels] of headerCells) {
            const label = cleanSentenceNatural(
                labels
                    .sort((a, b) => (Math.abs(a[2] - b[2]) <= 3 ? a[1] - b[1] : b[2] - a[2]))
                    .map((item) => item[0])
                    .join(" ")
            );
            if (/^(?:(?:chieu )?(?:rong|dai|cao)|so luong(?: bo cai)?)$/.test(label)) {
                measurementColumns.add(Number(cell.split(":")[1]));
            }
        }
        for (const [cell, items] of cells) {
            if (items.length !== 1 || !measurementColumns.has(Number(cell.split(":")[1]))) continue;
            const value = canonicalPl01Measurement(items[0][0]);
            if (value !== null) measured.set(items[0], value);
        }
        return measured;
    }

    const pl01DimensionPattern =
        /(?<![\p{L}\p{N}.,/])[0-9]+(?:[.,][0-9]+)?(?:[ \t]*[x×][ \t]*[0-9]+(?:[.,][0-9]+)?)+(?:[ \t]*(?:mm|cm|m))?(?![\p{L}\p{N}/]|[.,][0-9]|[ \t]*[x×][ \t]*[0-9])/giu;

    function normalizePl01Dimension(text) {
        return text
            .toLowerCase()
            .replace(/×/g, "x")
            .replace(/[ \t]+/g, "");
    }

    function joinPl01LineDimensions(words) {
        const starts = [];
        let text = "";
        for (const word of words) {
            const previous = starts.at(-1)?.word;
            if (previous) {
                const gap = word.x - previous.x - previous.w;
                text += gap > Math.min(previous.h, word.h) * 0.85 ? " | " : " ";
            }
            starts.push({ offset: text.length, word });
            text += word.raw;
        }

        const joined = [];
        let next = 0;
        for (const match of text.matchAll(pl01DimensionPattern)) {
            const start = starts.findIndex(({ offset }) => offset === match.index);
            const end = match.index + match[0].length;
            const last = starts.findIndex(({ offset, word }) => offset + word.raw.length === end);
            if (start < next || last < start) continue;
            joined.push(...words.slice(next, start));
            const first = words[start];
            const right = words[last];
            const y = Math.min(...words.slice(start, last + 1).map((word) => word.y));
            const top = Math.max(...words.slice(start, last + 1).map((word) => word.y + word.h));
            joined.push({
                ...first,
                raw: match[0],
                value: normalizePl01Dimension(match[0]),
                isDimension: true,
                y,
                h: top - y,
                w: right.x + right.w - first.x
            });
            next = last + 1;
        }
        return joined.concat(words.slice(next)).filter((word) => word.value);
    }

    function findBoxedPl01Matches(page, query, grid, dimensionQuery = false) {
        const cellWords = new Map();
        for (const token of page.textItems) {
            const raw = String(token[0] || "");
            if (!raw || !(token[3] > 0 && token[4] > 0)) continue;
            const cell = pl01SearchCell(page, grid, token);
            if (dimensionQuery && !cell) continue;
            if (!cellWords.has(cell)) cellWords.set(cell, []);
            const words = cellWords.get(cell);
            const wordPattern = dimensionQuery
                ? /[\p{L}\d²³]+(?:[.,](?=\d)\d+)*|[^\s]/gu
                : /[\p{L}\d²³]+(?:[.,](?=\d)\d+)*/gu;
            for (const match of raw.matchAll(wordPattern)) {
                const value = cleanNaturalToken(match[0]);
                if (!value && !dimensionQuery) continue;
                const step = token[3] / raw.length;
                words.push({
                    value,
                    raw: match[0],
                    x: token[1] + match.index * step,
                    y: token[2],
                    w: match[0].length * step,
                    h: token[4],
                    token,
                    rawStart: match.index
                });
            }
        }
        const found = [];
        for (const [cell, words] of cellWords) {
            const lines = [];
            for (const word of words.sort((a, b) => b.y - a.y || a.x - b.x)) {
                const previous = lines.at(-1);
                if (!previous || previous.y - word.y > Math.max(3.5, Math.min(previous.h, word.h) * 0.55)) {
                    lines.push({ y: word.y, h: word.h, words: [word] });
                } else {
                    previous.words.push(word);
                }
            }
            const ordered = lines.flatMap((line, index) => {
                line.words.sort((a, b) => a.x - b.x);
                const wordsInLine = dimensionQuery ? joinPl01LineDimensions(line.words) : line.words;
                return wordsInLine.map((word) => ({ ...word, line: index }));
            });
            for (let start = 0; start < ordered.length; start++) {
                let pos = start;
                let qIdx = 0;
                let usedOcrEquiv = false;
                let matchedDimension = false;
                const span = [];
                while (qIdx < query.length && pos < ordered.length) {
                    const cur = ordered[pos];
                    if (cur.value === query[qIdx] && (query[qIdx] !== dimensionQuery || cur.isDimension)) {
                        if (dimensionQuery && query[qIdx] === dimensionQuery) matchedDimension = true;
                        span.push(cur);
                        pos++;
                        qIdx++;
                        continue;
                    }
                    if (dimensionQuery && query[qIdx] === dimensionQuery) break;
                    if (isOcrEquivTokenMatch(cur.value, query[qIdx])) {
                        usedOcrEquiv = true;
                        span.push(cur);
                        pos++;
                        qIdx++;
                        continue;
                    }
                    if (pos + 1 < ordered.length) {
                        const nxt = ordered[pos + 1];
                        if (
                            cur.line === nxt.line &&
                            isSplitCodePairMatch(
                                cur.value,
                                cur.x,
                                cur.y,
                                cur.w,
                                cur.h,
                                nxt.value,
                                nxt.x,
                                nxt.y,
                                nxt.w,
                                nxt.h,
                                query[qIdx]
                            )
                        ) {
                            usedOcrEquiv = true;
                            span.push(cur, nxt);
                            pos += 2;
                            qIdx++;
                            continue;
                        }
                    }
                    if (
                        span.length > 0 &&
                        pos + 1 < ordered.length &&
                        isSlashMisreadSeparator(cur.raw, cur.value, span.at(-1).value, ordered[pos + 1].value)
                    ) {
                        usedOcrEquiv = true;
                        pos++;
                        continue;
                    }
                    break;
                }
                if (qIdx !== query.length || span.length === 0 || (dimensionQuery && !matchedDimension)) continue;
                if (
                    span.some((word, i) => {
                        if (!i) return false;
                        const previous = span[i - 1];
                        const right = previous.x + previous.w;
                        const gap = word.x - right;
                        const height = Math.max(word.h, previous.h);
                        if (word.line === previous.line) {
                            if (gap <= Math.max(9, Math.min(word.h, previous.h) * 1.15)) return false;
                            return (
                                gap > height * 2.2 ||
                                !page.textItems.some(
                                    (token) =>
                                        /^[:+(),-]+$/.test(token[0]?.trim()) &&
                                        Math.abs(token[2] - previous.y) <= 4 &&
                                        token[1] >= right - 1 &&
                                        token[1] + token[3] <= word.x + 1
                                )
                            );
                        }
                        if (
                            !cell ||
                            word.line !== previous.line + 1 ||
                            word.x > previous.x + height * 0.5 ||
                            previous.y - word.y > Math.max(22, word.h * 2.2)
                        )
                            return true;
                        return (
                            previous.y - word.y > height * 1.3 &&
                            page.textItems.some(
                                (token) =>
                                    /^[.!?;]+$/.test(token[0]?.trim()) &&
                                    Math.abs(token[2] - previous.y) <= 4 &&
                                    token[1] >= right - 1 &&
                                    token[1] <= right + 4
                            )
                        );
                    })
                )
                    continue;
                const boxes = [];
                const highlightBoxes = [];
                for (const word of span) {
                    const box = boxes.at(-1);
                    const printed = word.token
                        ? highlightBoundsForRawSpan(word.token, word.rawStart, word.rawStart + word.raw.length)
                        : word;
                    if (box?.line === word.line) {
                        const top = Math.max(box.y + box.h, word.y + word.h);
                        box.w = Math.max(box.w, word.x + word.w - box.x);
                        box.y = Math.min(box.y, word.y);
                        box.h = top - box.y;
                        const highlight = highlightBoxes.at(-1);
                        const left = Math.min(highlight.x, printed.x);
                        highlight.w = Math.max(highlight.x + highlight.w, printed.x + printed.w) - left;
                        highlight.x = left;
                    } else {
                        boxes.push({ line: word.line, x: word.x, y: word.y, w: word.w, h: word.h });
                        highlightBoxes.push({ x: printed.x, w: printed.w });
                    }
                }
                found.push({
                    page: page.pageNum,
                    pageWidth: page.width,
                    pageHeight: page.height,
                    ...boxes[0],
                    boxes,
                    highlightBoxes,
                    ...(usedOcrEquiv || dimensionQuery ? { isOcrEquiv: true } : {})
                });
            }
        }
        return found;
    }

    async function executeSearch(options = {}) {
        const returnRawOnly = Boolean(options && options.returnRawOnly);
        const sequence = returnRawOnly ? null : ++searchSequence;
        if (!returnRawOnly && S.isDocumentReady === false) return [];
        const rawQuery =
            options && options.overrideQuery !== undefined
                ? options.overrideQuery
                : document.getElementById("ai-search-input").value;
        if (!rawQuery || !rawQuery.trim() || !S.currentFileId || !S.currentManifest) return [];

        const preferPl01 = Boolean(options && options.preferPl01);
        const pl01Only = Boolean(options && options.pl01Only);
        const preferPage = options && options.preferPage ? Number(options.preferPage) : 0;
        const preferKeyText = options && options.preferKeyText ? String(options.preferKeyText) : "";
        const preferContext = options && options.preferContext ? String(options.preferContext) : "";
        const silentNotFound = Boolean(options && options.silentNotFound);
        const excludeKeys = options && Array.isArray(options.excludeKeys) ? options.excludeKeys : [];

        if (!returnRawOnly) {
            S.lastSearchedQuery = "";
            clearSearchState();
        }

        const tokenizeQuery = (text) =>
            text
                .replace(/(\d)[.,](?=\d)/g, "$1\uE001")
                .replace(/[\(\)\[\]\{\}\-\|\/\\,;:\.\?\!\<\>+=_]/g, " ")
                .replace(/\uE001/g, ".")
                .split(/\s+/)
                .map(cleanNaturalToken)
                .filter(Boolean);
        const qTokens = tokenizeQuery(rawQuery);
        const dimensionMatches = [...rawQuery.matchAll(pl01DimensionPattern)];
        const dimensionMatch = dimensionMatches.length === 1 ? dimensionMatches[0] : null;
        const dimensionQuery = dimensionMatch ? normalizePl01Dimension(dimensionMatch[0]) : "";
        const dimensionTokens = dimensionQuery
            ? [
                  ...tokenizeQuery(rawQuery.slice(0, dimensionMatch.index)),
                  dimensionQuery,
                  ...tokenizeQuery(rawQuery.slice(dimensionMatch.index + dimensionMatch[0].length))
              ]
            : [];
        const dimensionAnchor = dimensionQuery.split("x")[0].split(/[.,]/)[0];
        const numTokens = qTokens.length;
        if (numTokens === 0) return [];

        const measurementQuery = numTokens === 1 ? canonicalPl01Measurement(rawQuery) : null;
        const lastMeasurement =
            numTokens > 1
                ? canonicalPl01Measurement(rawQuery.match(/(?:^|\s)([+-]?\d+(?:,\d+)?)[\s)\]]*$/)?.[1])
                : null;
        const literalWordQuery = numTokens === 1 ? rawQuery.trim().normalize("NFC").toLowerCase() : "";
        const isCodeMode = isSingleTechnicalCode(rawQuery);
        const matches = [];
        const ocrEquivMatches = [];
        const ocrFallbackMatches = [];

        function isOverlapping(m1, m2) {
            if (m1.page !== m2.page) return false;
            const b1 = m1.boxes ? m1.boxes[0] : m1;
            const b2 = m2.boxes ? m2.boxes[0] : m2;
            const yDiff = Math.abs(b1.y - b2.y);
            const maxHeight = Math.max(b1.h, b2.h);
            if (yDiff > maxHeight * 0.7) return false;

            const xOverlap = Math.min(b1.x + b1.w, b2.x + b2.w) - Math.max(b1.x, b2.x);
            const minWidth = Math.min(b1.w, b2.w);
            return xOverlap > minWidth * 0.35;
        }

        function addMatch(newMatch) {
            newMatch.isCode = isCodeMode;
            const group = newMatch.isOcrFallback ? ocrFallbackMatches : newMatch.isOcrEquiv ? ocrEquivMatches : matches;
            for (let i = 0; i < group.length; i++) {
                if (isOverlapping(group[i], newMatch)) return;
            }
            group.push(newMatch);
        }

        function isStrictTokenMatch(strToken, queryToken) {
            return strToken === queryToken;
        }
        function isPrefixTokenMatch(strToken, queryToken) {
            if (isStrictTokenMatch(strToken, queryToken)) return true;
            return strToken.startsWith(queryToken);
        }
        function isFuzzyTokenMatch(strToken, queryToken) {
            if (strToken === queryToken) return true;
            if (strToken.includes(".") !== queryToken.includes(".")) return false;
            const qLen = queryToken.length;
            const sLen = strToken.length;
            // Bug fix: yêu cầu cả 2 token đủ dài (>= 3 ký tự) trước khi áp fuzzy match số
            // tránh "1" khớp sai với "12", "23" v.v.
            if (qLen >= 3 && sLen >= 3 && /[0-9]/.test(queryToken) && /[0-9]/.test(strToken)) {
                if (qLen - sLen === 1 && (queryToken.endsWith(strToken) || queryToken.startsWith(strToken)))
                    return true;
            }
            if (qLen >= 4 && sLen === qLen - 1 && queryToken.startsWith(strToken)) return true;
            return false;
        }

        function matchMergedTokensAt(clean, rawStr, startK, isAppendixPage) {
            if (!clean || startK >= numTokens - 1) return null;
            const hasSep = /[a-zA-ZÀ-ỹ0-9][.\-\/\\,:][a-zA-ZÀ-ỹ0-9]/.test(rawStr || "");
            if (!hasSep) {
                // Mã trục/vị trí mất dấu phân cách (VD: query "A1.A"/"A1.C" <-> OCR "A1A"/"A1C");
                // chỉ nhận chữ cái đơn sau cụm [chữ + 1-2 số] để tránh đụng mác số như M7.5 <-> M75.
                const t0 = qTokens[startK];
                const t1 = qTokens[startK + 1];
                if (/^[a-z][0-9]{1,2}$/.test(t0) && /^[a-z]$/.test(t1) && clean === t0 + t1) {
                    return { span: 2, target: t0 + t1, isOcrEquiv: true };
                }
                return null;
            }
            let merged = qTokens[startK];
            const maxEnd = Math.min(numTokens - 1, startK + 3);
            for (let endK = startK + 1; endK <= maxEnd; endK++) {
                merged += qTokens[endK];
                const isLast = endK === numTokens - 1;
                const ok = isLast ? isPrefixTokenMatch(clean, merged) : isStrictTokenMatch(clean, merged);
                if (ok) return { span: endK - startK + 1, target: merged, isOcrEquiv: false };
                if (isOcrEquivTokenMatch(clean, merged) || isMergedDictFixMatch(rawStr, qTokens, startK, endK)) {
                    return { span: endK - startK + 1, target: merged, isOcrEquiv: true };
                }
            }
            return null;
        }

        const totalPages = S.currentManifest.numPages || S.currentManifest.pages.length;
        const fallbackAppendixStart = Math.max(1, totalPages - 6);
        const appendixStart = S.currentManifest.appendixStartPage || fallbackAppendixStart;
        const searchManifest = S.currentManifest;
        const localGrids = new Map();
        if (
            (numTokens >= 2 || measurementQuery !== null || dimensionQuery) &&
            S.currentPdfDoc &&
            BV.pipeline?.getPreviewSearchGrids
        ) {
            const gridPages = searchManifest.pages
                .filter(
                    (page) =>
                        page.pageNum >= appendixStart &&
                        !page.rotation &&
                        !page.priceGrids?.some((grid) => grid.cellRows) &&
                        (dimensionQuery
                            ? page.textItems?.some((item) => String(item[0]).includes(dimensionAnchor))
                            : measurementQuery !== null
                              ? page.textItems?.some(
                                    (item) =>
                                        canonicalPl01Measurement(item[0]) !== null &&
                                        (canonicalPl01Measurement(item[0]) === measurementQuery ||
                                            cleanNaturalToken(item[0]).startsWith(qTokens[0]))
                                )
                              : page.textItems?.some((item) =>
                                    cleanSentenceNatural(item[0]).split(" ").includes(qTokens[0])
                                ) &&
                                page.textItems.some((item) => cleanSentenceNatural(item[0]).includes(qTokens.at(-1))))
                )
                .sort((a, b) => Number(b.pageNum === preferPage) - Number(a.pageNum === preferPage));
            for (let i = 0; i < gridPages.length; i += 4) {
                await Promise.all(
                    gridPages
                        .slice(i, i + 4)
                        .map(async (page) => localGrids.set(page, await BV.pipeline.getPreviewSearchGrids(page)))
                );
                if (S.currentManifest !== searchManifest || (sequence !== null && sequence !== searchSequence))
                    return [];
            }
        }

        // Kiểm tra ranh giới cột bảng (chặn nối từ xuyên vách ngăn cột)
        function isCrossColumnBoundary(items, leftIt, rightIt, isAppendix) {
            const leftEnd = leftIt[1] + leftIt[3];
            const rightStart = rightIt[1];
            const gap = rightStart - leftEnd;
            const avgH = Math.max(6, (leftIt[4] + rightIt[4]) / 2);

            const hardMaxGap = isAppendix ? Math.max(18, avgH * 1.9) : 65;
            if (gap > hardMaxGap) return true;

            if (gap <= Math.max(3.5, avgH * 0.42)) return false;

            const midX = (leftEnd + rightStart) / 2;
            const yCenter = (leftIt[2] + rightIt[2]) / 2;

            let crossingWords = 0;
            let alignedRightColCount = 0;
            const distinctY = new Set();

            for (let idx = 0; idx < items.length; idx++) {
                const t = items[idx];
                if (!t[0] || !t[0].trim()) continue;

                const yDiff = Math.abs(t[2] - yCenter);
                if (yDiff > 5 && yDiff <= 120) {
                    distinctY.add(Math.round(t[2] / 6));
                    if (t[1] < midX - 1.5 && t[1] + t[3] > midX + 1.5) crossingWords++;
                    if (Math.abs(t[1] - rightStart) <= 3.5) alignedRightColCount++;
                }
            }

            if (!isAppendix) {
                return distinctY.size >= 2 && crossingWords === 0 && alignedRightColCount >= 2;
            }

            if (distinctY.size >= 2) {
                if (crossingWords === 0 && (alignedRightColCount >= 1 || gap > avgH * 0.85)) return true;
                if (crossingWords <= 1 && alignedRightColCount >= 2 && gap > avgH * 0.65) return true;
            }

            if (gap > Math.max(12, avgH * 1.25)) return true;

            return false;
        }

        S.currentManifest.pages.forEach(function (p) {
            if (!p.textItems || p.textItems.length === 0) return;
            if (pl01Only && p.pageNum < appendixStart) return;
            const isAppendixPage = p.pageNum >= appendixStart || p.textItems.length > 250;
            const matchedIndicesInA = new Set();
            let printedGrid;
            if ((isAppendixPage && numTokens >= 2) || (dimensionQuery && p.pageNum >= appendixStart)) {
                const grids = (localGrids.get(p)?.length ? localGrids.get(p) : p.priceGrids || [])
                    .filter(
                        (grid) =>
                            !p.rotation && !grid.lowContrast && grid.columns?.length >= 6 && grid.rows?.length >= 5
                    )
                    .slice(0, 1);
                [printedGrid] = grids;
                if (numTokens >= 2) {
                    for (const result of findBoxedPl01Matches(p, qTokens, printedGrid)) addMatch(result);
                }
                if (printedGrid && dimensionQuery && p.pageNum >= appendixStart) {
                    for (const result of findBoxedPl01Matches(p, dimensionTokens, printedGrid, dimensionQuery)) {
                        addMatch(result);
                    }
                }
            }

            if (numTokens === 1) {
                const numericGrid =
                    measurementQuery !== null && p.pageNum >= appendixStart && !p.rotation
                        ? (localGrids.get(p)?.length ? localGrids.get(p) : p.priceGrids || []).find(
                              (grid) => !grid.lowContrast && grid.cellRows?.some(Boolean)
                          )
                        : null;
                const measurementCells = numericGrid ? indexPl01MeasurementCells(p, numericGrid) : null;
                const targetWord = qTokens[0];
                p.textItems.forEach(function (it) {
                    if (!it[0]) return;
                    if (measurementCells?.has(it)) {
                        if (measurementCells.get(it) === measurementQuery) {
                            const b = { x: it[1], y: it[2], w: it[3], h: it[4] };
                            addMatch({
                                ...b,
                                page: p.pageNum,
                                pageWidth: p.width,
                                pageHeight: p.height,
                                boxes: [b],
                                isOcrEquiv: String(it[0]).trim() !== rawQuery.trim()
                            });
                        }
                        return;
                    }
                    const itClean = cleanSentenceNatural(it[0]);
                    if (itClean && itClean.includes(" ")) {
                        let startPos = 0;
                        while ((startPos = itClean.indexOf(targetWord, startPos)) !== -1) {
                            const beforeChar = startPos > 0 ? itClean[startPos - 1] : " ";
                            if (beforeChar === " ") {
                                const startRatio = startPos / Math.max(1, itClean.length);
                                const widthRatio = targetWord.length / Math.max(1, itClean.length);
                                const b = {
                                    x: it[1] + startRatio * it[3],
                                    y: it[2],
                                    w: Math.max(14, widthRatio * it[3]),
                                    h: it[4]
                                };
                                addMatch({
                                    page: p.pageNum,
                                    pageWidth: p.width,
                                    pageHeight: p.height,
                                    x: b.x,
                                    y: b.y,
                                    w: b.w,
                                    h: b.h,
                                    boxes: [b],
                                    highlightBoxes: [
                                        highlightBoundsForMatch(
                                            it,
                                            itClean,
                                            startPos,
                                            startPos + targetWord.length,
                                            cleanSentenceNatural
                                        )
                                    ]
                                });
                            }
                            startPos += targetWord.length;
                        }
                        return;
                    }

                    const pure = cleanNaturalToken(it[0]);
                    if (!pure) return;
                    const solidPure = pure.replace(/\s+/g, "");

                    const isMatched = isPrefixTokenMatch(solidPure, targetWord);
                    const isEquivMatched = !isMatched && isOcrEquivTokenMatch(solidPure, targetWord);

                    if (isMatched || isEquivMatched) {
                        let widthRatio = 1;
                        if (!isAppendixPage || !/[0-9]/.test(solidPure)) {
                            widthRatio = targetWord.length / Math.max(1, solidPure.length);
                        }
                        const b = { x: it[1], y: it[2], w: Math.max(10, widthRatio * it[3]), h: it[4] };
                        const sameMeasurement =
                            measurementQuery !== null && canonicalPl01Measurement(it[0]) === measurementQuery;
                        const sameLiteral =
                            targetWord.length === solidPure.length &&
                            it[0].trim().normalize("NFC").toLowerCase() === literalWordQuery;
                        const highlight =
                            sameMeasurement || sameLiteral
                                ? highlightBoundsForRawSpan(it, 0, it[0].length)
                                : highlightBoundsForMatch(
                                      it,
                                      solidPure,
                                      0,
                                      isMatched ? targetWord.length : solidPure.length
                                  );
                        addMatch({
                            page: p.pageNum,
                            pageWidth: p.width,
                            pageHeight: p.height,
                            x: b.x,
                            y: b.y,
                            w: b.w,
                            h: b.h,
                            boxes: [b],
                            highlightBoxes: [highlight],
                            ...(isEquivMatched ? { isOcrEquiv: true } : {})
                        });
                    } else if (solidPure.length > targetWord.length) {
                        let startIdx = 0;
                        while ((startIdx = solidPure.indexOf(targetWord, startIdx)) !== -1) {
                            const isNumeric = /[0-9]/.test(solidPure);
                            const prevSolidChar = startIdx > 0 ? solidPure[startIdx - 1] : "";
                            // Bug fix: dùng solidPure (đã clean) thay vì it[0] (gốc) để tránh lệch index
                            const beforeSolidChar = startIdx > 0 ? solidPure[startIdx - 1] : " ";
                            const isStartOfWord = !/[a-zA-Z]/.test(beforeSolidChar);

                            if ((isStartOfWord || isNumeric) && prevSolidChar !== ".") {
                                const startRatio = startIdx / Math.max(1, solidPure.length);
                                let widthRatio = targetWord.length / Math.max(1, solidPure.length);
                                if (isAppendixPage && isNumeric && startIdx + targetWord.length === solidPure.length) {
                                    widthRatio = 1 - startRatio;
                                }
                                const b = {
                                    x: it[1] + startRatio * it[3],
                                    y: it[2],
                                    w: Math.max(14, widthRatio * it[3]),
                                    h: it[4]
                                };
                                addMatch({
                                    page: p.pageNum,
                                    pageWidth: p.width,
                                    pageHeight: p.height,
                                    x: b.x,
                                    y: b.y,
                                    w: b.w,
                                    h: b.h,
                                    boxes: [b],
                                    highlightBoxes: [
                                        highlightBoundsForMatch(it, solidPure, startIdx, startIdx + targetWord.length)
                                    ]
                                });
                            }
                            startIdx += targetWord.length;
                        }
                    }
                });
            } else {
                const cleanQuery = cleanSentenceNatural(rawQuery);

                p.textItems.forEach(function (it, idx) {
                    if (!it[0]) return;
                    const itClean = cleanSentenceNatural(it[0]);
                    let startPos = 0;
                    while ((startPos = itClean.indexOf(cleanQuery, startPos)) !== -1) {
                        const beforeChar = startPos > 0 ? itClean[startPos - 1] : " ";
                        if (beforeChar === " ") {
                            const startRatio = startPos / Math.max(1, itClean.length);
                            const widthRatio = cleanQuery.length / Math.max(1, itClean.length);
                            const b = {
                                x: it[1] + startRatio * it[3],
                                y: it[2],
                                w: Math.max(20, widthRatio * it[3]),
                                h: it[4]
                            };
                            addMatch({
                                page: p.pageNum,
                                pageWidth: p.width,
                                pageHeight: p.height,
                                x: b.x,
                                y: b.y,
                                w: b.w,
                                h: b.h,
                                boxes: [b],
                                highlightBoxes: [
                                    highlightBoundsForMatch(
                                        it,
                                        itClean,
                                        startPos,
                                        startPos + cleanQuery.length,
                                        cleanSentenceNatural
                                    )
                                ]
                            });
                            matchedIndicesInA.add(idx);
                        }
                        startPos += cleanQuery.length;
                    }
                });

                for (let i = 0; i < p.textItems.length; i++) {
                    if (matchedIndicesInA.has(i)) continue;

                    const firstIt = p.textItems[i];
                    if (!firstIt[0]) continue;
                    const firstClean = cleanNaturalToken(firstIt[0]).replace(/\s+/g, "");
                    if (!firstClean) continue;

                    let isFirstMatch = false;
                    let firstIsFuzzy = false;
                    let firstIsOcrEquiv = false;
                    let firstStartRatio = 0;
                    let highlightStart = 0;
                    let firstSpan = 1;
                    let firstTargetToken = qTokens[0];

                    if (isStrictTokenMatch(firstClean, qTokens[0])) {
                        isFirstMatch = true;
                    } else if (isAppendixPage && firstClean.endsWith(qTokens[0]) && /[0-9]/.test(firstClean)) {
                        isFirstMatch = true;
                        firstStartRatio = firstClean.indexOf(qTokens[0]) / firstClean.length;
                        highlightStart = firstClean.length - qTokens[0].length;
                    } else if (isOcrEquivTokenMatch(firstClean, qTokens[0])) {
                        isFirstMatch = true;
                        firstIsOcrEquiv = true;
                    }

                    if (!isFirstMatch) {
                        const mergedFirst = matchMergedTokensAt(firstClean, firstIt[0], 0, isAppendixPage);
                        if (mergedFirst) {
                            isFirstMatch = true;
                            firstSpan = mergedFirst.span;
                            firstTargetToken = mergedFirst.target;
                            firstIsOcrEquiv = Boolean(mergedFirst.isOcrEquiv);
                        }
                    }

                    if (!isFirstMatch) continue;

                    let matchedList = [
                        {
                            it: firstIt,
                            clean: firstClean,
                            sR: firstStartRatio,
                            highlightStart,
                            isWrap: false,
                            targetToken: firstTargetToken
                        }
                    ];
                    let consumedTokens = firstSpan;
                    let currentItemIdx = i;
                    let sequenceValid = true;
                    let lineBreakCount = 0;
                    let fuzzyUsed = firstIsFuzzy ? 1 : 0;
                    let ocrEquivUsed = firstIsOcrEquiv;
                    let strictCount = firstIsFuzzy ? 0 : firstSpan;
                    let maxStrictLen = firstIsFuzzy ? 0 : firstClean.length;
                    const maxFuzzy = 1;

                    for (let k = firstSpan; k < numTokens; k++) {
                        let foundNext = false;
                        const isLastSearchToken = k === numTokens - 1;
                        const prevItem = matchedList[matchedList.length - 1].it;
                        const canCorrectName = (item, clean) =>
                            isAppendixPage &&
                            numTokens >= 4 &&
                            fuzzyUsed === 0 &&
                            strictCount >= 2 &&
                            /^\d{2,}$/.test(qTokens[k + 1] || "") &&
                            /^[a-z]{5,}$/u.test(qTokens[k]) &&
                            /^\p{Lu}\p{Ll}{4,}$/u.test(item[0].trim()) &&
                            clean.length === qTokens[k].length &&
                            isSoftOcrTokenMatch(clean, qTokens[k]);

                        // 1. Quét tìm trên cùng một dòng ngang
                        let tempIdx = currentItemIdx;
                        let lastSameLineIt = prevItem;
                        const maxStep = 5;

                        while (++tempIdx < p.textItems.length && tempIdx <= currentItemIdx + maxStep) {
                            const it = p.textItems[tempIdx];
                            const rawTrim = (it[0] || "").trim();
                            const clean = cleanNaturalToken(it[0]).replace(/\s+/g, "");
                            if (!clean) {
                                if (!rawTrim) continue;
                                if (rawTrim === "|") break;
                                const pYDiff = Math.abs(it[2] - lastSameLineIt[2]);
                                const pGap = it[1] - (lastSameLineIt[1] + lastSameLineIt[3]);
                                const pAvgH = Math.max(6, (lastSameLineIt[4] + it[4]) / 2);
                                const maxPunctGap = isAppendixPage ? Math.max(4.5, pAvgH * 0.6) : 12;
                                if (
                                    pGap >= -5 &&
                                    pGap <= maxPunctGap &&
                                    pYDiff <= 6 &&
                                    !isCrossColumnBoundary(p.textItems, lastSameLineIt, it, isAppendixPage)
                                ) {
                                    lastSameLineIt = it;
                                    continue;
                                }
                                break;
                            }

                            let isStrictOrPrefix = false;
                            let stepSpan = 1;
                            let stepTarget = qTokens[k];
                            let stepOcrEquiv = false;

                            isStrictOrPrefix = isLastSearchToken
                                ? isPrefixTokenMatch(clean, qTokens[k])
                                : isStrictTokenMatch(clean, qTokens[k]);

                            if (!isStrictOrPrefix) {
                                const mergedMatch = matchMergedTokensAt(clean, it[0], k, isAppendixPage);
                                if (mergedMatch) {
                                    isStrictOrPrefix = true;
                                    stepSpan = mergedMatch.span;
                                    stepTarget = mergedMatch.target;
                                    stepOcrEquiv = Boolean(mergedMatch.isOcrEquiv);
                                }
                            }

                            if (!isStrictOrPrefix && isOcrEquivTokenMatch(clean, qTokens[k])) {
                                isStrictOrPrefix = true;
                                stepOcrEquiv = true;
                            }

                            // Cơ chế A: kiểm tra ghép 2 token mã bị tách khoảng trắng (VD: "W A07" <-> "WA07")
                            let stepSecondIt = null;
                            if (!isStrictOrPrefix && tempIdx + 1 < p.textItems.length) {
                                const nxtIt = p.textItems[tempIdx + 1];
                                const nxtClean = cleanNaturalToken(nxtIt[0]);
                                if (
                                    nxtClean &&
                                    isSplitCodePairMatch(
                                        clean,
                                        it[1],
                                        it[2],
                                        it[3],
                                        it[4],
                                        nxtClean,
                                        nxtIt[1],
                                        nxtIt[2],
                                        nxtIt[3],
                                        nxtIt[4],
                                        qTokens[k]
                                    )
                                ) {
                                    isStrictOrPrefix = true;
                                    stepOcrEquiv = true;
                                    stepSecondIt = nxtIt;
                                    tempIdx = tempIdx + 1;
                                }
                            }

                            // Cơ chế C: bỏ qua token vạch đơn ("1"/"I"/"|"/"\") kẹp giữa 2 từ chữ khớp truy vấn kế tiếp
                            if (!isStrictOrPrefix && k > 0 && tempIdx + 1 < p.textItems.length) {
                                const nxtIt = p.textItems[tempIdx + 1];
                                const nxtClean = cleanNaturalToken(nxtIt[0]);
                                if (
                                    isSlashMisreadSeparator(it[0], clean, matchedList.at(-1)?.clean || "", nxtClean) &&
                                    (isLastSearchToken
                                        ? isPrefixTokenMatch(nxtClean, qTokens[k])
                                        : isStrictTokenMatch(nxtClean, qTokens[k]))
                                ) {
                                    lastSameLineIt = it;
                                    ocrEquivUsed = true;
                                    continue;
                                }
                            }

                            const isSoft = !isStrictOrPrefix && canCorrectName(it, clean);

                            if (isStrictOrPrefix || isSoft) {
                                const yDiff = Math.abs(it[2] - lastSameLineIt[2]);
                                const gap = it[1] - (lastSameLineIt[1] + lastSameLineIt[3]);
                                const avgH = Math.max(6, (lastSameLineIt[4] + it[4]) / 2);
                                const bridgedViaPunct = lastSameLineIt !== prevItem;
                                const maxWordGap =
                                    isAppendixPage && bridgedViaPunct ? Math.max(5.5, avgH * 0.75) : Infinity;

                                if (
                                    gap >= -5 &&
                                    gap <= maxWordGap &&
                                    yDiff <= 6 &&
                                    !isCrossColumnBoundary(p.textItems, lastSameLineIt, it, isAppendixPage)
                                ) {
                                    foundNext = true;
                                    currentItemIdx = tempIdx;
                                    matchedList.push({
                                        it: it,
                                        clean: clean,
                                        sR: 0,
                                        isWrap: false,
                                        targetToken: stepTarget
                                    });
                                    if (stepSecondIt) {
                                        matchedList.push({
                                            it: stepSecondIt,
                                            clean: cleanNaturalToken(stepSecondIt[0]),
                                            sR: 0,
                                            isWrap: false,
                                            targetToken: ""
                                        });
                                    }
                                    consumedTokens += stepSpan;
                                    if (stepOcrEquiv) ocrEquivUsed = true;
                                    if (!isSoft) {
                                        strictCount += stepSpan;
                                        if (clean.length > maxStrictLen) maxStrictLen = clean.length;
                                    } else {
                                        fuzzyUsed++;
                                    }
                                    if (stepSpan > 1) k += stepSpan - 1;
                                    break;
                                } else {
                                    break;
                                }
                            } else {
                                break;
                            }
                        }

                        // 2. Ngoại lệ xuống dòng
                        if (!foundNext && lineBreakCount < 2 && isAppendixPage) {
                            const maxOffset = 120;
                            const candidateIndices = [];
                            for (let off = 1; off <= maxOffset; off++) {
                                if (currentItemIdx + off < p.textItems.length)
                                    candidateIndices.push(currentItemIdx + off);
                            }
                            for (let off = 1; off <= maxOffset; off++) {
                                if (currentItemIdx - off >= 0) candidateIndices.push(currentItemIdx - off);
                            }

                            for (let cIdx = 0; cIdx < candidateIndices.length; cIdx++) {
                                tempIdx = candidateIndices[cIdx];
                                const it = p.textItems[tempIdx];
                                const clean = cleanNaturalToken(it[0]).replace(/\s+/g, "");
                                if (!clean) continue;

                                let isStrictOrPrefix = isLastSearchToken
                                    ? isPrefixTokenMatch(clean, qTokens[k])
                                    : isStrictTokenMatch(clean, qTokens[k]);
                                let stepSpan = 1;
                                let stepTarget = qTokens[k];
                                let stepOcrEquiv = false;

                                if (!isStrictOrPrefix) {
                                    const mergedMatch = matchMergedTokensAt(clean, it[0], k, isAppendixPage);
                                    if (mergedMatch) {
                                        isStrictOrPrefix = true;
                                        stepSpan = mergedMatch.span;
                                        stepTarget = mergedMatch.target;
                                        stepOcrEquiv = Boolean(mergedMatch.isOcrEquiv);
                                    }
                                }

                                if (!isStrictOrPrefix && isOcrEquivTokenMatch(clean, qTokens[k])) {
                                    isStrictOrPrefix = true;
                                    stepOcrEquiv = true;
                                }

                                const isSoft = !isStrictOrPrefix && canCorrectName(it, clean);

                                if (isStrictOrPrefix || isSoft) {
                                    const yDrop = prevItem[2] - it[2];
                                    const isWrapLeft = it[1] < prevItem[1] + prevItem[3] - 10;
                                    if (crossesPrintedCell(p, printedGrid, prevItem, it)) continue;

                                    const scanMin = Math.max(0, Math.min(currentItemIdx, tempIdx) - 35);
                                    const scanMax = Math.min(
                                        p.textItems.length - 1,
                                        Math.max(currentItemIdx, tempIdx) + 35
                                    );

                                    let isLastWordOfLine1 = true;
                                    for (let m = scanMin; m <= scanMax; m++) {
                                        if (m === currentItemIdx) continue;
                                        const midIt = p.textItems[m];
                                        const midClean = cleanNaturalToken(midIt[0]);
                                        if (!midClean) continue;

                                        const gapRight = midIt[1] - (prevItem[1] + prevItem[3]);
                                        if (
                                            Math.abs(midIt[2] - prevItem[2]) <= 4 &&
                                            gapRight >= -3 &&
                                            gapRight <= 8.5 &&
                                            !isCrossColumnBoundary(p.textItems, prevItem, midIt, isAppendixPage)
                                        ) {
                                            isLastWordOfLine1 = false;
                                            break;
                                        }
                                    }

                                    let isFirstWordOfLine2 = true;
                                    for (let prevIdx = scanMax; prevIdx >= scanMin; prevIdx--) {
                                        if (prevIdx === tempIdx) continue;
                                        const pIt = p.textItems[prevIdx];
                                        const pClean = cleanNaturalToken(pIt[0]);
                                        if (!pClean) continue;

                                        const isSttFormat = /^(?:[0-9]{1,4}|[a-z]|[ivx]{1,5})$/i.test(pClean);
                                        const isLeftMargin = pIt[1] < p.width * 0.25;
                                        if (isSttFormat && isLeftMargin) continue;

                                        const gapLeft = it[1] - (pIt[1] + pIt[3]);
                                        if (
                                            Math.abs(pIt[2] - it[2]) <= 4 &&
                                            gapLeft >= -5 &&
                                            gapLeft <= 15 &&
                                            !isCrossColumnBoundary(p.textItems, pIt, it, isAppendixPage)
                                        ) {
                                            isFirstWordOfLine2 = false;
                                            break;
                                        }
                                    }

                                    const lineH = Math.max(prevItem[4] || 0, it[4] || 0, 8);
                                    const maxYDrop = isAppendixPage ? Math.max(22, lineH * 2.4) : 45;

                                    if (
                                        yDrop >= 3 &&
                                        yDrop <= maxYDrop &&
                                        isWrapLeft &&
                                        isLastWordOfLine1 &&
                                        isFirstWordOfLine2
                                    ) {
                                        let hasInterveningLine = false;
                                        const colLeft = Math.min(it[1], prevItem[1]) - 10;
                                        const colRight = Math.max(it[1] + it[3], prevItem[1] + prevItem[3]) + 10;
                                        for (let interIdx = scanMin; interIdx <= scanMax; interIdx++) {
                                            const interIt = p.textItems[interIdx];
                                            if (!interIt[0] || !interIt[0].trim()) continue;
                                            const interLeft = interIt[1];
                                            const interRight = interIt[1] + interIt[3];
                                            if (interRight < colLeft || interLeft > colRight) continue;
                                            if (interIt[2] < prevItem[2] - 5 && interIt[2] > it[2] + 5) {
                                                hasInterveningLine = true;
                                                break;
                                            }
                                        }

                                        let isCrossRowCell = false;

                                        // Chốt chặn 1: Nếu dòng dưới kéo dài vượt xa cuối dòng trên -> dòng trên đã kết thúc ô
                                        const prevEndX = prevItem[1] + prevItem[3];
                                        const prevLastChar = (prevItem[0] || "").trim().slice(-1);
                                        let prevEndedJoiner = /[-–—,(/:+]$/.test(prevLastChar);
                                        if (!prevEndedJoiner) {
                                            for (
                                                let jOff = 1;
                                                jOff <= 2 && currentItemIdx + jOff < p.textItems.length;
                                                jOff++
                                            ) {
                                                const jIt = p.textItems[currentItemIdx + jOff];
                                                const jRaw = (jIt[0] || "").trim();
                                                if (!jRaw) continue;
                                                const jGap = jIt[1] - prevEndX;
                                                if (Math.abs(jIt[2] - prevItem[2]) <= 5 && jGap >= -3 && jGap <= 6) {
                                                    if (!cleanNaturalToken(jRaw) && /[-–—,(/:+]$/.test(jRaw)) {
                                                        prevEndedJoiner = true;
                                                        break;
                                                    }
                                                }
                                                break;
                                            }
                                        }
                                        if (!prevEndedJoiner) {
                                            let line2EndX = it[1] + it[3];
                                            let walkIt = it;
                                            for (
                                                let wIdx = tempIdx + 1;
                                                wIdx < p.textItems.length && wIdx <= tempIdx + 40;
                                                wIdx++
                                            ) {
                                                const nxt = p.textItems[wIdx];
                                                if (!nxt[0] || !nxt[0].trim()) continue;
                                                if (Math.abs(nxt[2] - it[2]) > 5) continue;
                                                if (nxt[1] < walkIt[1]) continue;
                                                if (isCrossColumnBoundary(p.textItems, walkIt, nxt, isAppendixPage))
                                                    break;
                                                line2EndX = Math.max(line2EndX, nxt[1] + nxt[3]);
                                                walkIt = nxt;
                                            }
                                            if (line2EndX - prevEndX > it[3] + Math.max(14, lineH * 1.6)) {
                                                isCrossRowCell = true;
                                            }
                                        }

                                        // Chốt chặn 2: Dòng trên và dòng dưới có 2 STT khác nhau ở cột lề trái -> khác ô
                                        if (!isCrossRowCell) {
                                            const findLeftStt = (targetY, maxYDist) => {
                                                let best = null,
                                                    bestD = maxYDist + 1;
                                                for (let sIdx = scanMin; sIdx <= scanMax; sIdx++) {
                                                    const sIt = p.textItems[sIdx];
                                                    if (sIt[1] >= p.width * 0.16) continue;
                                                    if (sIt[1] + sIt[3] >= it[1] - 4) continue;
                                                    const sClean = cleanNaturalToken(sIt[0]);
                                                    if (!/^(?:[0-9]{1,4}|[a-z]|[ivx]{1,5})$/i.test(sClean)) continue;
                                                    const d = Math.abs(sIt[2] - targetY);
                                                    if (d <= maxYDist && d < bestD) {
                                                        bestD = d;
                                                        best = { idx: sIdx, val: sClean };
                                                    }
                                                }
                                                return best;
                                            };
                                            const sttMaxDist = Math.max(4.5, lineH * 0.45);
                                            const stt1 = findLeftStt(prevItem[2], sttMaxDist);
                                            const stt2 = findLeftStt(it[2], sttMaxDist);
                                            if (stt1 && stt2 && stt1.idx !== stt2.idx) {
                                                isCrossRowCell = true;
                                            }
                                        }

                                        if (!hasInterveningLine && !isCrossRowCell) {
                                            foundNext = true;
                                            lineBreakCount++;
                                            currentItemIdx = tempIdx;
                                            matchedList.push({
                                                it: it,
                                                clean: clean,
                                                sR: 0,
                                                isWrap: true,
                                                targetToken: stepTarget
                                            });
                                            consumedTokens += stepSpan;
                                            if (stepOcrEquiv) ocrEquivUsed = true;
                                            if (!isSoft) {
                                                strictCount += stepSpan;
                                                if (clean.length > maxStrictLen) maxStrictLen = clean.length;
                                            } else {
                                                fuzzyUsed++;
                                            }
                                            if (stepSpan > 1) k += stepSpan - 1;
                                            break;
                                        }
                                    }
                                }
                            }
                        }

                        if (!foundNext) {
                            sequenceValid = false;
                            break;
                        }
                    }

                    const isPairSafe = numTokens > 2 || fuzzyUsed === 0 || maxStrictLen >= 2;

                    if (
                        sequenceValid &&
                        consumedTokens === numTokens &&
                        strictCount >= 1 &&
                        fuzzyUsed <= maxFuzzy &&
                        isPairSafe
                    ) {
                        const lines = [];
                        let currentLine = [];
                        matchedList.forEach((item) => {
                            if (item.isWrap && currentLine.length > 0) {
                                lines.push(currentLine);
                                currentLine = [];
                            }
                            currentLine.push(item);
                        });
                        if (currentLine.length > 0) lines.push(currentLine);

                        const highlightBoxes = [];
                        const boxes = lines.map((lineTokens, lIdx) => {
                            const isLastLine = lIdx === lines.length - 1;
                            const startItem = lineTokens[0];
                            const endItem = lineTokens[lineTokens.length - 1];

                            const exactX = startItem.it[1] + startItem.sR * startItem.it[3];
                            let exactEndX = endItem.it[1] + endItem.it[3];

                            if (isLastLine) {
                                const lastTargetToken = endItem.targetToken || qTokens[numTokens - 1];
                                let endRatio = Math.min(1, lastTargetToken.length / Math.max(1, endItem.clean.length));
                                if (isAppendixPage && /[0-9]/.test(endItem.clean)) {
                                    endRatio = naturalWordEndRatio(endItem.it[0], lastTargetToken) ?? 1;
                                }
                                exactEndX = endItem.it[1] + endRatio * endItem.it[3];
                            }

                            const minY = Math.min(...lineTokens.map((t) => t.it[2]));
                            const maxTop = Math.max(...lineTokens.map((t) => t.it[2] + t.it[4]));
                            const boxH = maxTop - minY;

                            const firstPrint = highlightBoundsForMatch(
                                startItem.it,
                                startItem.clean,
                                startItem.highlightStart ?? 0,
                                startItem.clean.length
                            );
                            const target = endItem.targetToken;
                            const sameMeasurement =
                                lastMeasurement !== null && canonicalPl01Measurement(endItem.it[0]) === lastMeasurement;
                            const end =
                                isLastLine && target && !sameMeasurement && endItem.clean.startsWith(target)
                                    ? target.length
                                    : endItem.clean.length;
                            const lastPrint =
                                isLastLine && sameMeasurement
                                    ? highlightBoundsForRawSpan(endItem.it, 0, endItem.it[0].length)
                                    : highlightBoundsForMatch(endItem.it, endItem.clean, 0, end);
                            highlightBoxes.push({ x: firstPrint.x, w: lastPrint.x + lastPrint.w - firstPrint.x });
                            return { x: exactX, y: minY, w: Math.max(16, exactEndX - exactX), h: boxH };
                        });

                        addMatch({
                            page: p.pageNum,
                            pageWidth: p.width,
                            pageHeight: p.height,
                            x: boxes[0].x,
                            y: boxes[0].y,
                            w: boxes[0].w,
                            h: boxes[0].h,
                            boxes: boxes,
                            highlightBoxes,
                            ...(fuzzyUsed ? { isOcrFallback: true } : ocrEquivUsed ? { isOcrEquiv: true } : {})
                        });
                    }
                }
            }

            if (isCodeMode) {
                const targetCode = cleanCodeToken(rawQuery);
                for (let i = 0; i < p.textItems.length - 1; i++) {
                    const it1 = p.textItems[i];
                    const it2 = p.textItems[i + 1];
                    const c1 = cleanCodeToken(it1[0]);
                    const c2 = cleanCodeToken(it2[0]);

                    const gap = it2[1] - (it1[1] + it1[3]);
                    const yDiff = Math.abs(it2[2] - it1[2]);

                    if (
                        gap >= -3 &&
                        gap <= 14 &&
                        yDiff <= 5 &&
                        c1 + c2 === targetCode &&
                        !isCrossColumnBoundary(p.textItems, it1, it2, isAppendixPage)
                    ) {
                        let startX = it1[1];
                        if (it1[0].startsWith("(") || it1[0].startsWith("[")) startX += it1[3] * 0.18;
                        let endX = it2[1] + it2[3];
                        if (it2[0].endsWith(")") || it2[0].endsWith("]") || it2[0].includes(" ")) {
                            endX = it2[1] + it2[3] * (c2.length / Math.max(c2.length, it2[0].length));
                        }

                        const minY = Math.min(it1[2], it2[2]);
                        const maxTop = Math.max(it1[2] + it1[4], it2[2] + it2[4]);
                        const b = {
                            x: startX,
                            y: minY,
                            w: Math.max(14, endX - startX),
                            h: maxTop - minY
                        };
                        const first = highlightBoundsForMatch(it1, c1, 0, c1.length, cleanCodeToken);
                        const last = highlightBoundsForMatch(it2, c2, 0, c2.length, cleanCodeToken);
                        addMatch({
                            page: p.pageNum,
                            pageWidth: p.width,
                            pageHeight: p.height,
                            x: b.x,
                            y: b.y,
                            w: b.w,
                            h: b.h,
                            boxes: [b],
                            highlightBoxes: [{ x: first.x, w: last.x + last.w - first.x }]
                        });
                        i++;
                    }
                }
            }
        });

        for (const em of ocrEquivMatches) {
            if (!matches.some((m) => isOverlapping(m, em))) matches.push(em);
        }
        if (!matches.length) matches.push(...ocrFallbackMatches);
        if (returnRawOnly) {
            return matches;
        }

        let preferredMatches = matches;
        if (excludeKeys.length > 0 && matches.length > 0) {
            const excludedMatches = [];
            for (let eIdx = 0; eIdx < excludeKeys.length; eIdx++) {
                const exRes = await executeSearch({
                    overrideQuery: excludeKeys[eIdx],
                    returnRawOnly: true,
                    pl01Only: true
                });
                if (exRes && exRes.length > 0) excludedMatches.push(...exRes);
            }

            if (excludedMatches.length > 0) {
                const isCoveredByHigherTier = (m, em) => {
                    if (m.page !== em.page) return false;
                    const mBoxes = m.boxes && m.boxes.length > 0 ? m.boxes : [m];
                    const emBoxes = em.boxes && em.boxes.length > 0 ? em.boxes : [em];
                    return mBoxes.every((b1) =>
                        emBoxes.some((b2) => {
                            if (Math.abs(b1.y - b2.y) > Math.max(b1.h, b2.h) * 0.7) return false;
                            const xOverlap = Math.min(b1.x + b1.w, b2.x + b2.w) - Math.max(b1.x, b2.x);
                            return xOverlap > Math.min(b1.w, b2.w) * 0.35;
                        })
                    );
                };

                const filtered = matches.filter((m) => !excludedMatches.some((em) => isCoveredByHigherTier(m, em)));
                if (filtered.length > 0) preferredMatches = filtered;
            }
        }

        if (S.currentManifest !== searchManifest || sequence !== searchSequence) return [];
        S.lastSearchedQuery = stripSearchBoxAccents(rawQuery).trim();
        const hasPl01Variants = BV.ui?.syncPl01VariantsForQuery?.(rawQuery, matches.length === 0 && !silentNotFound);

        if (matches.length > 0) {
            S.searchResults = matches;
            onSearchReady(preferPl01, preferPage, { preferKeyText, preferContext, preferredMatches });
            return S.searchResults;
        } else {
            document.getElementById("search-counter").textContent = "0/0";
            if (!silentNotFound && !hasPl01Variants) {
                if (typeof showToast_PL === "function") {
                    showToast_PL('Không tìm thấy từ khóa: "' + rawQuery + '"', "error");
                } else {
                    alert('Không tìm thấy từ khóa: "' + rawQuery + '"');
                }
            }
            return [];
        }
    }

    const LIVE_SEARCH_DEBOUNCE_MS = 120;
    let liveSearchTimer = null;
    let isSearchComposing = false;

    function cancelLiveSearchTimer() {
        if (liveSearchTimer) {
            clearTimeout(liveSearchTimer);
            liveSearchTimer = null;
        }
    }

    function setSearchBoxEnabled(enabled) {
        const isEnabled = Boolean(enabled);
        S.isDocumentReady = isEnabled;

        const input = document.getElementById("ai-search-input");
        const wrap = input
            ? input.closest(".search-box-wrap")
            : document.querySelector("#pl-dock-preview-panel .search-box-wrap");
        if (wrap) {
            wrap.classList.toggle("is-disabled", !isEnabled);
        }
        if (input) {
            input.disabled = !isEnabled;
            input.tabIndex = isEnabled ? 0 : -1;
            if (!isEnabled && document.activeElement === input) {
                input.blur();
            }
        }
        if (!isEnabled) {
            searchSequence++;
            isSearchComposing = false;
            cancelLiveSearchTimer();
        } else {
            focusSearchBox();
        }
    }

    function focusSearchBox() {
        requestAnimationFrame(() => {
            if (!S.isDocumentReady) return;
            const panel = document.getElementById("pl-dock-preview-panel");
            if (!panel) return;
            const cs = window.getComputedStyle(panel);
            if (cs.display === "none" || cs.visibility === "hidden") return;
            const input = document.getElementById("ai-search-input");
            if (!input || input.disabled) return;
            input.focus({ preventScroll: true });
            const len = input.value.length;
            if (typeof input.setSelectionRange === "function") {
                input.setSelectionRange(len, len);
            }
        });
    }

    function handleSearchInput() {
        if (!S.isDocumentReady || isSearchComposing) return;
        const input = document.getElementById("ai-search-input");
        if (!input || input.disabled) return;
        const raw = input.value.trim();

        cancelLiveSearchTimer();

        if (raw.length < 2) {
            searchSequence++;
            S.lastSearchedQuery = "";
            S.activePl01Context = null;
            clearSearchState();
            BV.ui?.resetPl01VariantsUI?.(true);
            return;
        }

        const strippedRaw = stripSearchBoxAccents(raw);
        if (strippedRaw === stripSearchBoxAccents(S.lastSearchedQuery)) return;

        searchSequence++;
        liveSearchTimer = setTimeout(() => {
            liveSearchTimer = null;
            const latestInput = document.getElementById("ai-search-input");
            if (!latestInput) return;
            const latestRaw = latestInput.value.trim();
            if (latestRaw.length < 2) {
                S.lastSearchedQuery = "";
                S.activePl01Context = null;
                clearSearchState();
                BV.ui?.resetPl01VariantsUI?.(true);
                return;
            }
            if (stripSearchBoxAccents(latestRaw) === stripSearchBoxAccents(S.lastSearchedQuery)) return;
            executeSearch({ silentNotFound: true, overrideQuery: latestRaw });
        }, LIVE_SEARCH_DEBOUNCE_MS);
    }

    function handleSearchSubmit(isShift = false) {
        if (!S.isDocumentReady || isSearchComposing) return;
        cancelLiveSearchTimer();
        const inputEl = document.getElementById("ai-search-input");
        if (!inputEl) return;
        const normalizedValue = stripSearchBoxAccents(inputEl.value);
        if (inputEl.value !== normalizedValue) {
            inputEl.value = normalizedValue;
            if (typeof inputEl.setSelectionRange === "function") {
                const len = normalizedValue.length;
                inputEl.setSelectionRange(len, len);
            }
        }
        const currentInput = normalizedValue.trim();
        const lastNormalized = stripSearchBoxAccents(S.lastSearchedQuery).trim();
        if (currentInput && currentInput.toLowerCase() === lastNormalized.toLowerCase() && S.searchResults.length > 0) {
            S.lastSearchedQuery = currentInput;
            navigateMatch(isShift ? -1 : 1);
        } else {
            executeSearch();
        }
    }

    function handleSearchKey(e) {
        if (e.key === "Enter" && !e.isComposing && !isSearchComposing) {
            const isShift = Boolean(e.shiftKey);
            e.preventDefault();
            // Đợi sự kiện keydown và commit IME của trình duyệt kết thúc trước khi sửa input.value
            setTimeout(() => {
                handleSearchSubmit(isShift);
            }, 0);
        }
    }

    function getPl01TableHeaderBottomY(page) {
        if (!page || !Array.isArray(page.textItems) || page.textItems.length === 0) return null;
        const items = page.textItems;
        const pageW = page.width || 595;
        const pageH = page.height || 842;

        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            if (!it[0] || it[1] >= pageW * 0.16 || it[2] < pageH * 0.35) continue;
            if (cleanNaturalToken(it[0]) !== "stt") continue;

            const tolY = Math.max(12, (it[4] || 10) * 1.5);
            let rowText = "";
            let minY = it[2];
            for (let j = 0; j < items.length; j++) {
                const other = items[j];
                if (!other[0]) continue;
                if (Math.abs(other[2] - it[2]) <= tolY) {
                    rowText += " " + cleanSentenceNatural(other[0]);
                    if (other[2] < minY) minY = other[2];
                }
            }
            if (/(noi dung|hang muc|dien giai|ten vat tu|don vi|khoi luong)/.test(rowText)) {
                return minY - Math.max(4, (it[4] || 10) * 0.6);
            }
        }
        return null;
    }

    function onSearchReady(preferPl01 = false, preferPage = 0, preferOpts = null) {
        document.getElementById("btn-prev").disabled = false;
        document.getElementById("btn-next").disabled = false;
        if (preferOpts?.scrollToMatch === false) {
            S.currentMatchIndex = -1;
            updateNavigationUI();
            redrawAllHighlights();
            return;
        }
        const candidates = preferOpts?.preferredMatches || S.searchResults;

        const apStart =
            S.currentManifest && S.currentManifest.appendixStartPage ? S.currentManifest.appendixStartPage : 0;
        let apHeaderBottomY = null;
        if ((preferPl01 || preferPage > 0) && apStart && S.currentManifest && Array.isArray(S.currentManifest.pages)) {
            const apPageObj = S.currentManifest.pages.find((pg) => pg.pageNum === apStart);
            if (apPageObj) apHeaderBottomY = getPl01TableHeaderBottomY(apPageObj);
        }

        const isInPl01TitleHeader = (m) =>
            apStart > 0 && apHeaderBottomY !== null && m.page === apStart && m.y >= apHeaderBottomY;

        let startIdx = 0;
        if (preferPage > 0) {
            let bestPreferIdx = -1;
            const preferKeyText = preferOpts && preferOpts.preferKeyText ? String(preferOpts.preferKeyText).trim() : "";
            const preferContext = preferOpts && preferOpts.preferContext ? String(preferOpts.preferContext).trim() : "";
            if ((preferKeyText || preferContext) && S.currentManifest && Array.isArray(S.currentManifest.pages)) {
                const pageObj = S.currentManifest.pages.find((pg) => pg.pageNum === preferPage);
                if (pageObj && Array.isArray(pageObj.textItems)) {
                    const normAcc = (s) =>
                        String(s || "")
                            .normalize("NFC")
                            .toLowerCase()
                            .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/g, " ")
                            .replace(/\s+/g, " ")
                            .trim();
                    const targetKeyAcc = normAcc(preferKeyText);
                    const targetCtxTokens = cleanSentenceNatural(preferContext).split(" ").filter(Boolean);
                    let bestRank = 0;

                    for (let i = 0; i < candidates.length; i++) {
                        const m = candidates[i];
                        if (m.page !== preferPage || isInPl01TitleHeader(m)) continue;
                        const boxes = m.boxes && m.boxes.length > 0 ? m.boxes : [m];
                        const b0 = boxes[0];
                        const tolY = Math.max(8, (b0.h || 10) * 0.9);
                        const ctxTolY = Math.max(24, (b0.h || 10) * 2.5);
                        const rowIts = pageObj.textItems
                            .filter((it) => it[0] && Math.abs(it[2] - b0.y) <= tolY)
                            .sort((a, b) => a[1] - b[1]);
                        const ctxIts = pageObj.textItems
                            .filter((it) => it[0] && Math.abs(it[2] - b0.y) <= ctxTolY)
                            .sort((a, b) => a[1] - b[1]);
                        const rowAcc = normAcc(rowIts.map((it) => it[0]).join(" "));
                        const ctxClean = cleanSentenceNatural(ctxIts.map((it) => it[0]).join(" "));
                        const boxIts = pageObj.textItems
                            .filter((it) =>
                                boxes.some(
                                    (b) =>
                                        it[0] &&
                                        Math.abs(it[2] - b.y) <= tolY &&
                                        it[1] + it[3] >= b.x - 2 &&
                                        it[1] <= b.x + b.w + 2
                                )
                            )
                            .sort((a, b) => a[1] - b[1]);
                        const boxAcc = normAcc(boxIts.map((it) => it[0]).join(" "));

                        const keyMatch =
                            targetKeyAcc &&
                            (boxAcc === targetKeyAcc ||
                                boxAcc.includes(targetKeyAcc) ||
                                (" " + rowAcc + " ").includes(" " + targetKeyAcc + " "));
                        const ctxHits =
                            targetCtxTokens.length > 0
                                ? targetCtxTokens.filter((t) => (" " + ctxClean + " ").includes(" " + t + " ")).length
                                : 0;
                        const ctxRatio = targetCtxTokens.length > 0 ? ctxHits / targetCtxTokens.length : 0;
                        const ctxMatch = ctxRatio >= 0.7;
                        const rank = (ctxMatch ? 1000 : 0) + ctxHits * 10 + (keyMatch ? 5 : 0);
                        if (rank > bestRank && (ctxHits >= 2 || keyMatch)) {
                            bestRank = rank;
                            bestPreferIdx = i;
                            if (ctxRatio >= 0.95 && keyMatch) break;
                        }
                    }
                }
            }

            if (bestPreferIdx !== -1) {
                startIdx = bestPreferIdx;
            } else {
                const exactTableIdx = candidates.findIndex((m) => m.page === preferPage && !isInPl01TitleHeader(m));
                if (exactTableIdx !== -1) {
                    startIdx = exactTableIdx;
                } else {
                    const exactIdx = candidates.findIndex((m) => m.page === preferPage);
                    if (exactIdx !== -1) {
                        startIdx = exactIdx;
                    } else {
                        const afterIdx = candidates.findIndex((m) => m.page > preferPage);
                        if (afterIdx !== -1) startIdx = afterIdx;
                    }
                }
            }
        } else if (preferPl01 && apStart > 0) {
            const pl01TableIdx = candidates.findIndex((m) => m.page >= apStart && !isInPl01TitleHeader(m));
            if (pl01TableIdx !== -1) {
                startIdx = pl01TableIdx;
            } else {
                const pl01Idx = candidates.findIndex((m) => m.page >= apStart);
                if (pl01Idx !== -1) startIdx = pl01Idx;
            }
        }

        const firstMatchIdx = S.searchResults.indexOf(candidates[startIdx]);
        if (preferPl01 && firstMatchIdx > 0) {
            S.searchResults = [...S.searchResults.slice(firstMatchIdx), ...S.searchResults.slice(0, firstMatchIdx)];
            S.currentMatchIndex = 0;
        } else {
            S.currentMatchIndex = Math.max(0, firstMatchIdx);
        }
        updateNavigationUI();
        redrawAllHighlights();
        jumpToMatch(S.currentMatchIndex);
    }

    function redrawAllHighlights() {
        document.querySelectorAll(".ai-highlight-box").forEach((el) => el.remove());

        function docPx(n) {
            return "calc(" + Math.round(n * 100) / 100 + "px * var(--doc-scale))";
        }

        S.searchResults.forEach((m, idx) => {
            const pageEl = document.getElementById("page-wrapper-" + m.page);
            if (!pageEl) return;

            const boxes = m.boxes && m.boxes.length > 0 ? m.boxes : [m];
            const isMultiLine = boxes.length > 1;

            // width/height trong manifest đã được chuẩn hóa theo góc xoay thực tế từ pipeline
            const effectivePageHeight = m.pageHeight;

            boxes.forEach((box, bIdx) => {
                const painted = m.highlightBoxes?.[bIdx];
                const ink = painted?.w > 0 ? painted : box;
                const pad = Math.min(m.isCode ? 1.2 : 0.8, ink.w * 0.12, box.h * 0.13);
                const left = Math.max(0, ink.x - pad);
                const right = Math.min(m.pageWidth || Infinity, ink.x + ink.w + pad);
                const highlight = document.createElement("div");
                highlight.id = "highlight-match-" + idx + "-" + bIdx;

                let wrapClass = "";
                if (isMultiLine) {
                    if (bIdx === 0) wrapClass = " wrap-start";
                    else if (bIdx === boxes.length - 1) wrapClass = " wrap-end";
                }

                highlight.className =
                    "ai-highlight-box match-group-" +
                    idx +
                    wrapClass +
                    (m.isVariant ? " variant-match" : "") +
                    (idx === S.currentMatchIndex ? " active-match" : "");
                const padY = Math.max(1.3, Math.min(2.0, box.h * 0.16));
                highlight.style.left = docPx(left);
                highlight.style.top = docPx(effectivePageHeight - box.y - box.h - padY);
                highlight.style.width = docPx(Math.max(0, right - left));
                highlight.style.height = docPx(box.h + padY * 2);
                pageEl.appendChild(highlight);
            });
        });
    }

    function jumpToMatch(index) {
        document.querySelectorAll(".ai-highlight-box").forEach((el) => el.classList.remove("active-match"));
        const match = S.searchResults[index];
        if (!match) return;

        BV.ui?.updatePl01VariantsForMatch?.();

        const pageEl = document.getElementById("page-wrapper-" + match.page);
        if (!pageEl) return;
        document.querySelectorAll(".match-group-" + index).forEach((el) => el.classList.add("active-match"));

        BV.ui.buildTextLayerForWrapper(pageEl);
        const targetCanvas = pageEl.querySelector("canvas.page-img");
        const targetPdfPage = parseInt(pageEl.dataset.pdfPage || match.page, 10);
        if (targetCanvas && !U.scalesEqual(targetCanvas.dataset.renderedScale, S.currentScale)) {
            BV.ui.renderPageToCanvas(targetCanvas, targetPdfPage);
        }

        const vp = document.getElementById("viewport-container");
        const mark = document.getElementById("highlight-match-" + index + "-0");
        const markTop = mark && mark.offsetParent === pageEl ? mark.offsetTop : 0;
        const markH = mark && mark.offsetParent === pageEl ? mark.offsetHeight : 0;
        const dest = pageEl.offsetTop + markTop - (vp.clientHeight - markH) / 2;
        const maxTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
        vp.scrollTo({ top: Math.max(0, Math.min(dest, maxTop)), behavior: "smooth" });
        BV.ui.updatePageIndicatorUI(match.page);
    }

    function navigateMatch(direction) {
        if (S.searchResults.length === 0) return;
        S.currentMatchIndex += direction;
        if (S.currentMatchIndex >= S.searchResults.length) S.currentMatchIndex = 0;
        if (S.currentMatchIndex < 0) S.currentMatchIndex = S.searchResults.length - 1;
        updateNavigationUI();
        jumpToMatch(S.currentMatchIndex);
    }

    function updateNavigationUI() {
        const counter = document.getElementById("search-counter");
        if (counter)
            counter.textContent =
                S.searchResults.length > 0 ? `${S.currentMatchIndex + 1}/${S.searchResults.length}` : "0/0";
    }

    function clearSearchState() {
        cancelLiveSearchTimer();
        S.searchResults = [];
        S.currentMatchIndex = -1;
        document.querySelectorAll(".ai-highlight-box").forEach((el) => el.remove());
        const btnP = document.getElementById("btn-prev"),
            btnN = document.getElementById("btn-next");
        if (btnP) btnP.disabled = true;
        if (btnN) btnN.disabled = true;
        const counter = document.getElementById("search-counter");
        if (counter) counter.textContent = "0/0";
    }

    let isSearchShortcutBound = false;
    function setupSearchShortcut() {
        if (isSearchShortcutBound) return;
        isSearchShortcutBound = true;

        const searchInputEl = document.getElementById("ai-search-input");
        if (searchInputEl) {
            searchInputEl.addEventListener("compositionstart", () => {
                isSearchComposing = true;
                cancelLiveSearchTimer();
            });
            searchInputEl.addEventListener("compositionend", () => {
                isSearchComposing = false;
                handleSearchInput();
            });
            searchInputEl.addEventListener("input", handleSearchInput);
            searchInputEl.addEventListener("keydown", handleSearchKey);
        }
        setSearchBoxEnabled(Boolean(S.isDocumentReady));

        window.addEventListener("keydown", function (e) {
            if ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F")) {
                if (!S.currentFileId && !S.currentManifest) return;

                const panel = document.getElementById("pl-dock-preview-panel");
                const vp = document.getElementById("viewport-container");
                const isViewerActive = (panel && panel.offsetParent !== null) || (vp && vp.offsetParent !== null);
                if (!isViewerActive) return;

                const input = document.getElementById("ai-search-input");
                if (!input) return;

                e.preventDefault();
                if (!S.isDocumentReady || input.disabled) return;
                input.focus();
                input.select();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupSearchShortcut);
    } else {
        setupSearchShortcut();
    }

    BV.search = {
        stripSearchBoxAccents,
        isSingleTechnicalCode,
        cleanCodeToken,
        cleanNaturalToken,
        cleanSentenceNatural,
        isEditDistanceOne,
        isSoftOcrTokenMatch,
        executeSearch,
        setSearchBoxEnabled,
        focusSearchBox,
        handleSearchInput,
        handleSearchSubmit,
        handleSearchKey,
        onSearchReady,
        redrawAllHighlights,
        jumpToMatch,
        navigateMatch,
        updateNavigationUI,
        clearSearchState,
        setupSearchShortcut
    };
})();
