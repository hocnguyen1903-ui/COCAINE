(function () {
    "use strict";

    const fileCache = new Map();
    const pendingFiles = new Map();
    const priceIndexes = new Map();
    const batchSize = 5;
    const money = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
    const state = {
        open: false,
        query: "",
        idx: null,
        candidates: [],
        key: "",
        epoch: 0,
        exact: [],
        near: [],
        selectedNear: new Set(),
        ascending: null,
        loading: false,
        completed: 0,
        unavailable: 0
    };
    let toggle;
    let searchButton;
    let dashboard;
    let priceNote;
    let noteAnchor;

    function html(text) {
        return String(text ?? "").replace(
            /[&<>"']/g,
            (character) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;"
                })[character]
        );
    }

    function formatNearName(name) {
        return name
            .normalize("NFKC")
            .trim()
            .replace(/\s+/g, " ")
            .replace(/(^|[^\p{L}])tối thiểu(?: tối thiểu)+(?!\p{L})/giu, "$1tối thiểu");
    }

    function highlightPriceExcerpt(name, matchedRanges, start, end) {
        const display = (from, to) => name.slice(from, to).normalize("NFKC").replace(/\s+/g, " ");
        let markup = "";
        let cursor = start;
        for (const [from, to] of matchedRanges) {
            const matchStart = Math.max(cursor, from);
            const matchEnd = Math.min(end, to);
            if (matchStart >= matchEnd) continue;
            markup += `${html(display(cursor, matchStart))}<strong>${html(display(matchStart, matchEnd))}</strong>`;
            cursor = matchEnd;
        }
        return { text: display(start, end), markup: markup + html(display(cursor, end)) };
    }

    function nearGroupLabel(name, matchedRanges = [], differingWord = -1) {
        const prefixLength = 4;
        const maxWords = 15;
        const words = Array.from(name.matchAll(/\S+/g));
        if (!words.length) return { text: "", markup: "" };
        if (words.length <= maxWords) {
            const last = words.at(-1);
            return highlightPriceExcerpt(name, matchedRanges, words[0].index, last.index + last[0].length);
        }

        const firstMatch = words.findIndex(
            (word, index) =>
                index >= prefixLength &&
                matchedRanges.some(([start, end]) => word.index < end && start < word.index + word[0].length)
        );
        const contextStart = Math.max(prefixLength, firstMatch);
        const contextLength = maxWords - prefixLength;
        const showDetail =
            differingWord >= prefixLength &&
            differingWord < words.length &&
            (differingWord < contextStart || differingWord >= contextStart + contextLength);
        const detailStart = Math.max(prefixLength, differingWord - 2);
        const detailLength = showDetail ? differingWord - detailStart + 1 : 0;
        const contextEnd = Math.min(words.length, contextStart + contextLength - detailLength);
        const sections = [
            [0, prefixLength],
            [contextStart, contextEnd]
        ];
        if (showDetail) sections.push([detailStart, differingWord + 1]);

        const excerpts = sections.map(([from, to]) => {
            const last = words[to - 1];
            return highlightPriceExcerpt(name, matchedRanges, words[from].index, last.index + last[0].length);
        });
        const tail = !showDetail && contextEnd < words.length ? "..." : "";
        return {
            text: excerpts.map((excerpt) => excerpt.text).join("... ") + tail,
            markup: excerpts.map((excerpt) => excerpt.markup).join("... ") + tail
        };
    }

    function comparisonKey(text) {
        return normalizeText_PL(String(text || "").normalize("NFKC"))
            .replace(/[^a-z0-9]+/g, " ")
            .trim();
    }

    function groupNearMatches(rows, formatPriceName) {
        const groups = new Map();
        rows.forEach((row) => {
            const rawName = row.name.normalize("NFKC");
            const key = normalizeText_PL(rawName).replace(/\btoi thieu(?: toi thieu)+\b/g, "toi thieu");
            if (!groups.has(key)) {
                const formatted = formatPriceName?.(row.name) ?? row.name;
                // Dùng vị trí khớp từ chuỗi OCR gốc khi định dạng giữ nguyên số ký tự.
                const labelName = formatted.length === row.name.length ? formatted : row.name;
                groups.set(key, {
                    key,
                    name: formatNearName(formatted),
                    labelName,
                    label: nearGroupLabel(labelName, row.matchedRanges),
                    rows: []
                });
            }
            groups.get(key).rows.push(row);
        });
        const items = Array.from(groups.values()).sort(
            (a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name, "vi")
        );
        const itemsByLabel = new Map();
        for (const item of items) {
            const labelKey = comparisonKey(item.label.text);
            if (!itemsByLabel.has(labelKey)) itemsByLabel.set(labelKey, []);
            itemsByLabel.get(labelKey).push(item);
        }
        for (const sameLabel of itemsByLabel.values()) {
            if (sameLabel.length < 2) continue;
            // Giữ thêm chi tiết khác nhau, ví dụ kích thước bị lược trước cụm khớp.
            const names = sameLabel.map(({ rows: [row] }) => row.name.trim().split(/\s+/).map(comparisonKey));
            const longest = names.reduce((longest, name) => (longest.length >= name.length ? longest : name));
            const differingWord = longest.findIndex((word, index) => names.some((name) => name[index] !== word));
            for (const item of sameLabel) {
                const [row] = item.rows;
                item.label = nearGroupLabel(item.labelName, row.matchedRanges, differingWord);
            }
        }
        return items.map((item) => ({ ...item, count: groupPrices(item.rows).length }));
    }

    function compareNewestContract(a, b) {
        return (
            b.contractYear - a.contractYear ||
            b.contractSeq - a.contractSeq ||
            a.contract.localeCompare(b.contract, "vi", { numeric: true })
        );
    }

    function groupPrices(matches, contractsWithNear) {
        const groups = new Map();
        for (const row of matches) {
            const workName = normalizeText_PL((row.workContent ?? row.name).normalize("NFKC"));
            const key = JSON.stringify([workName, row.unitKey, row.amount]);
            if (!groups.has(key)) {
                groups.set(key, {
                    source: row,
                    sourceCount: 0,
                    projects: new Set(),
                    hasNear: false
                });
            }
            const group = groups.get(key);
            group.sourceCount++;
            if (row.project) group.projects.add(row.project);
            if (row.pct === 100 && contractsWithNear?.has(row.parentCode)) group.hasNear = true;
            if (
                row.pct > group.source.pct ||
                (row.pct === group.source.pct && compareNewestContract(row, group.source) < 0)
            ) {
                group.source = row;
            }
        }
        return Array.from(groups.values());
    }

    function renderPriceRow({ source: row, sourceCount, projects, hasNear }, index) {
        const badge = getPl01MatchBadge_PL(row.pct, sourceCount, hasNear ? 75 : 0);
        const projectCodes = [...projects].sort().map(html).join("/<wbr>");
        const words = (row.workContent ?? row.name).trim().split(/\s+/);
        const workLabel = words.length > 10 ? words.slice(0, 10).join(" ") + "..." : words.join(" ");
        return `<tr>
            <td class="pl-price-work">${html(workLabel)}</td>
            <td>${projectCodes || "—"}</td>
            <td><button type="button" class="pl01-match-badge pl-price-match" data-tier="${row.pct}" data-price-source="${index}"
                style="${badge.style}"
                aria-label="Khớp ${row.pct}%, ${sourceCount} kết quả${hasNear ? ", có kết quả khớp 75%" : ""}, mở bản gốc">${badge.content}</button></td>
            <td>${html(row.unit.replace(/²/g, "2").replace(/³/g, "3"))}</td>
            <td>${money.format(row.amount)}</td>
        </tr>`;
    }

    function priceSortHeader() {
        const direction =
            state.ascending === null ? "" : ` aria-sort="${state.ascending ? "ascending" : "descending"}"`;
        const next = state.ascending ? "Đơn giá giảm dần" : "Đơn giá tăng dần";
        return `<th scope="col"${direction}><button type="button" data-price-sort="amount" data-price-note="${next}">
            <span>Đơn giá (VND)</span><span class="pl-price-caret" aria-hidden="true"></span>
        </button></th>`;
    }

    function hidePriceNote() {
        priceNote?.classList.remove("show");
        noteAnchor?.removeAttribute("aria-describedby");
        noteAnchor = null;
    }

    function positionPriceNote(anchor) {
        const { top, bottom, left, right } = anchor.getBoundingClientRect();
        const scrollParent = anchor.closest(".pl-price-scroll, .pl-price-options") || dashboard;
        const bounds = scrollParent.getBoundingClientRect();
        const visibleTop = Math.max(0, bounds.top);
        if (bottom <= visibleTop || top >= Math.min(window.innerHeight, bounds.bottom)) return false;

        const centerY = (top + bottom) / 2;
        const margin = 10;
        const noteWidth = priceNote.offsetWidth;
        const noteHeight = priceNote.offsetHeight;
        const spaceRight = window.innerWidth - right - 2 * margin;
        const spaceLeft = left - 2 * margin;
        const showLeft = noteWidth > spaceRight && spaceLeft > spaceRight;
        const preferredX = showLeft ? left - margin - noteWidth : right + margin;
        const x = Math.max(margin, Math.min(preferredX, window.innerWidth - noteWidth - margin));
        const y = Math.max(margin, Math.min(centerY - noteHeight / 2, window.innerHeight - noteHeight - margin));
        priceNote.style.left = `${x}px`;
        priceNote.style.top = `${y}px`;
        priceNote.style.setProperty(
            "--price-note-arrow-top",
            `${Math.max(6, Math.min(noteHeight - 15, centerY - y - 4))}px`
        );
        priceNote.classList.toggle("is-left", showLeft);
        return true;
    }

    function showPriceNote(anchor) {
        if (!anchor || anchor === noteAnchor) return;
        hidePriceNote();
        if (!priceNote) {
            priceNote = document.createElement("div");
            priceNote.id = "pl-price-note";
            priceNote.className = "search-favicon-note pl-price-note";
            priceNote.setAttribute("role", "tooltip");
            document.body.appendChild(priceNote);
        }
        priceNote.textContent = anchor.dataset.priceNote;
        if (!positionPriceNote(anchor)) return;
        priceNote.classList.add("show");
        noteAnchor = anchor;
        anchor.setAttribute("aria-describedby", priceNote.id);
    }

    function render(resetScroll = false) {
        hidePriceNote();
        const tableScrollTop = resetScroll ? 0 : dashboard.querySelector(".pl-price-scroll")?.scrollTop;
        const { exact, near, selectedNear } = state;
        const extras = near.filter((item) => selectedNear.has(item.key)).flatMap((item) => item.rows);
        const contractsWithNear = new Set(near.flatMap((item) => item.rows.map((row) => row.parentCode)));
        const rows = groupPrices(exact.concat(extras), contractsWithNear);
        const order = state.ascending === null ? 0 : state.ascending ? 1 : -1;
        rows.sort(({ source: a }, { source: b }) => order * (a.amount - b.amount) || compareNewestContract(a, b));

        const units = new Set(rows.map(({ source }) => source.unitKey));
        const amounts = units.size > 1 ? [] : rows.map(({ source }) => source.amount);
        const average = amounts.length ? amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length : null;
        const minimum = amounts.length ? Math.min(...amounts) : null;
        const maximum = amounts.length ? Math.max(...amounts) : null;
        const projectsAtPrice = (amount) =>
            [...new Set(rows.flatMap(({ source, projects }) => (source.amount === amount ? [...projects] : [])))]
                .sort()
                .join("/");
        const openMenu = dashboard.querySelector(".pl-price-groups[open]");
        const menuScrollTop = openMenu?.querySelector(".pl-price-options")?.scrollTop || 0;
        const nearControl = near.length
            ? `<details class="pl-price-groups" ${openMenu ? "open" : ""}>
                <summary><span>Bổ sung dữ liệu khớp 75%</span><i class="bi bi-chevron-down" aria-hidden="true"></i></summary>
                <div class="pl-price-options pl-price-near">
                    ${near
                        .map(
                            (item, index) => `<label data-price-note="${html(item.name)}">
                                <input type="checkbox" data-price-near="${index}" aria-label="${html(item.name)}" ${selectedNear.has(item.key) ? "checked" : ""}>
                                <span>${item.label.markup}</span>
                                <small>${item.count} dòng</small>
                            </label>`
                        )
                        .join("")}
                </div>
            </details>`
            : "";

        const indexMessage = state.idx?.state.syncing
            ? "Đang đồng bộ chỉ mục PL01…"
            : state.idx?.state.ready
              ? "Chưa tìm thấy dòng PL01 có đủ đầu mục, đơn vị và đơn giá."
              : "Chưa đồng bộ được chỉ mục PL01.";
        const message = state.loading
            ? "Loading..."
            : near.length
              ? "Chưa có kết quả khớp 100%. Có thể chọn thêm đầu mục khớp 75%."
              : state.unavailable
                ? "Chưa tải được dữ liệu PL01."
                : indexMessage;
        const retry =
            state.unavailable && !state.loading
                ? `<button type="button" data-price-retry data-price-note="${state.unavailable} tệp chưa tải được dữ liệu PL01">Thử lại</button>`
                : "";
        const table = rows.length
            ? `<div class="pl-price-scroll"><table class="pl-price-table">
                <colgroup><col class="pl-price-work-column"><col class="pl-price-project-column"><col class="pl-price-match-column"><col class="pl-price-unit-column"><col class="pl-price-amount-column"></colgroup>
                <thead><tr>
                    <th scope="col" class="pl-price-work">Nội dung công việc</th>
                    <th scope="col">Mã dự án</th><th scope="col">Khớp</th><th scope="col">Đơn vị</th>
                    ${priceSortHeader()}
                </tr></thead>
                <tbody>${rows.map(renderPriceRow).join("")}</tbody>
            </table></div>`
            : `<div class="pl-price-empty" role="status">${html(message)}</div>`;

        dashboard.innerHTML = `<div class="pl-price-bar"><b><i class="bi bi-bar-chart-fill" aria-hidden="true"></i> SO SÁNH ĐƠN GIÁ</b>${retry}${nearControl}</div>
            <div class="pl-price-body">
                <div class="pl-price-summary">
                    ${[
                        ["Thấp nhất", minimum, projectsAtPrice(minimum)],
                        ["Trung bình", average],
                        ["Cao nhất", maximum, projectsAtPrice(maximum)]
                    ]
                        .map(
                            ([label, value, projects]) =>
                                `<div${units.size > 1 ? ' data-price-note="Thống kê chỉ áp dụng khi các đơn giá có cùng đơn vị."' : ""}>
                                    <div class="pl-price-summary-heading">
                                        <span>${label}</span>
                                        ${projects ? `<span class="pl-price-summary-project" data-price-note="${html(projects)}">${html(projects)}</span>` : ""}
                                    </div>
                                    <strong>${value === null ? "—" : money.format(value)}</strong>
                                </div>`
                        )
                        .join("")}
                </div>
                ${table}
            </div>`;
        if (menuScrollTop && near.length) dashboard.querySelector(".pl-price-options").scrollTop = menuScrollTop;
        if (tableScrollTop && rows.length) dashboard.querySelector(".pl-price-scroll").scrollTop = tableScrollTop;
        dashboard.onclick = (event) => {
            const button = event.target.closest("button");
            if (!button) return;
            if (button.hasAttribute("data-price-sort")) {
                state.ascending = !state.ascending;
                render(true);
                dashboard.querySelector("[data-price-sort]")?.focus({ preventScroll: true });
            } else if (button.hasAttribute("data-price-retry")) {
                startLoad();
            } else if (button.dataset.priceSource !== undefined) {
                const { source: row } = rows[Number(button.dataset.priceSource)];
                viewScanFile_PL(row.fileId, row.fileName, null, row);
            }
        };
        dashboard.onchange = (event) => {
            if (event.target.dataset.priceNear === undefined) return;
            const index = Number(event.target.dataset.priceNear);
            const key = near[index].key;
            if (event.target.checked) selectedNear.add(key);
            else selectedNear.delete(key);
            render();
            dashboard.querySelector(`[data-price-near="${index}"]`)?.focus({ preventScroll: true });
        };
    }

    function publishRows(results, resetScroll = false) {
        const rows = results.flat();
        state.exact = rows.filter((row) => row.pct === 100);
        state.near = groupNearMatches(
            rows.filter((row) => row.pct === 75),
            state.idx?.formatPriceName
        );
        render(resetScroll);
    }

    function remember(key, rows) {
        fileCache.delete(key);
        fileCache.set(key, { rows, expiresAt: Date.now() + 5 * 60 * 1000 });
        if (fileCache.size > 120) fileCache.delete(fileCache.keys().next().value);
    }

    function cachedRows(candidate) {
        const index = priceIndexes.get(candidate.year);
        const indexed = index?.revision === candidate.revision ? index.files[candidate.fileId] : null;
        if (indexed && indexed.sourceUpdatedAt === candidate.sourceUpdatedAt && Array.isArray(indexed.rows)) {
            return indexed.rows;
        }
        const hit = fileCache.get(candidate.cacheKey);
        return hit?.expiresAt > Date.now() ? hit.rows : null;
    }

    function loadPriceIndex(candidate, idx) {
        const { year, revision } = candidate;
        if (!revision) return;
        const current = priceIndexes.get(year);
        if (current?.revision === revision) return current.pending;

        const index = { revision, files: {} };
        priceIndexes.set(year, index);
        index.pending = callBackend("getPl01PriceIndex", { year, revision })
            .then(async (result) => {
                if (!result?.found) return;
                const shard = await idx.decodeShard(result.data);
                if (shard?.revision === revision && shard.files) index.files = shard.files;
            })
            .catch(() => {
                if (priceIndexes.get(year) === index) priceIndexes.delete(year);
            });
        return index.pending;
    }

    function readPriceFiles(candidates) {
        const missing = candidates.filter(
            (candidate) => !cachedRows(candidate) && !pendingFiles.has(candidate.cacheKey)
        );
        if (missing.length) {
            const request = callBackend("getPl01PriceRows", {
                files: missing.map(({ fileId, year }) => ({ fileId, year }))
            })
                .then((response) => new Map(Array.isArray(response) ? response.map((item) => [item.fileId, item]) : []))
                .catch(() => new Map());
            for (const candidate of missing) {
                const pending = request.then((results) => {
                    pendingFiles.delete(candidate.cacheKey);
                    const result = results.get(candidate.fileId);
                    if (result?.status !== "ok" || !Array.isArray(result.rows)) return null;
                    const index = priceIndexes.get(candidate.year);
                    if (
                        index &&
                        index.revision === result.revision &&
                        result.sourceUpdatedAt === candidate.sourceUpdatedAt
                    ) {
                        index.files[candidate.fileId] = { sourceUpdatedAt: result.sourceUpdatedAt, rows: result.rows };
                    }
                    remember(candidate.cacheKey, result.rows);
                    return result.rows;
                });
                pendingFiles.set(candidate.cacheKey, pending);
            }
        }
        return Promise.all(
            candidates.map((candidate) => cachedRows(candidate) || pendingFiles.get(candidate.cacheKey))
        );
    }

    function rowsForCandidate(candidate, rows, idx) {
        const printed = rows.filter(
            (row) =>
                row.verified &&
                Number.isFinite(row.amount) &&
                row.amount > 0 &&
                row.unit &&
                (row.workContent ?? row.name)
        );
        const queries = candidate.queries.map((query) =>
            typeof resolvePl01WaterPaintQuery_PL === "function"
                ? resolvePl01WaterPaintQuery_PL(query, candidate.packageName)
                : query
        );
        return idx.matchPriceRows(printed, queries).map((row) => ({
            ...candidate,
            ...row,
            unitKey: row.unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
        }));
    }

    async function startLoad() {
        const epoch = ++state.epoch;
        const { candidates, idx } = state;
        const results = candidates.map(() => []);
        const missing = [];
        state.completed = 0;
        state.unavailable = 0;

        const add = (candidate, index, rows) => {
            state.completed++;
            if (!rows) state.unavailable++;
            results[index] = rows ? rowsForCandidate(candidate, rows, idx) : [];
        };

        candidates.forEach((candidate, index) => {
            const rows = cachedRows(candidate);
            if (rows) {
                add(candidate, index, rows);
            } else {
                missing.push({ candidate, index });
            }
        });
        state.loading = missing.length > 0;
        publishRows(results, true);
        if (!missing.length) return;

        const byYear = new Map(missing.map(({ candidate }) => [candidate.year, candidate]));
        await Promise.all(Array.from(byYear.values(), (candidate) => loadPriceIndex(candidate, idx)));
        if (epoch !== state.epoch) return;
        const fallback = missing.filter(({ candidate, index }) => {
            const rows = cachedRows(candidate);
            if (!rows) return true;
            add(candidate, index, rows);
            return false;
        });
        if (fallback.length < missing.length) {
            state.loading = fallback.length > 0;
            publishRows(results);
        }

        let cursor = 0;
        async function readBatch() {
            while (epoch === state.epoch && cursor < fallback.length) {
                const batch = fallback.slice(cursor, cursor + batchSize);
                cursor += batch.length;
                const resultsByFile = await readPriceFiles(batch.map(({ candidate }) => candidate));
                if (epoch !== state.epoch) return;
                batch.forEach(({ candidate, index }, batchIndex) => add(candidate, index, resultsByFile[batchIndex]));
                if (state.completed === candidates.length) state.loading = false;
                publishRows(results);
            }
        }
        await Promise.all([readBatch(), readBatch()]);
    }

    function setOpen(open) {
        if (state.open === open) return;
        state.open = open;
        toggle.setAttribute("aria-pressed", String(open));
        searchButton.hidden = !open;
        toggle.innerHTML = open
            ? '<i class="bi bi-list-ul" aria-hidden="true"></i> Danh sách HĐ'
            : '<i class="bi bi-table" aria-hidden="true"></i> Tổng hợp đơn giá';
        if (!open) {
            hidePriceNote();
            state.epoch++;
            state.loading = false;
            dashboard.onclick = null;
            dashboard.onchange = null;
        }
        dashboard.classList.toggle("pl-price-active", open);
        dashboard.scrollTop = 0;
    }

    function update(query, data, idx) {
        if (!toggle || !searchButton || !dashboard) {
            toggle = document.getElementById("pl-price-toggle");
            searchButton = document.getElementById("pl-price-submit");
            dashboard = document.getElementById("dropdown-field0-pl");
            if (!toggle || !searchButton || !dashboard) return false;
            searchButton.onclick = submitPriceSearch_PL;
            toggle.onclick = () => {
                if (state.open) {
                    setOpen(false);
                    executeFilter_PL(false, false, false);
                    return;
                }
                const query = document.getElementById("field0-pl").value.trim().toLowerCase();
                if (query !== state.query) filterField0_PL(false, true);
                if (toggle.inert) return;
                setOpen(true);
                startLoad();
            };
            document.addEventListener("click", (event) => {
                hidePriceNote();
                const menu = dashboard.querySelector(".pl-price-groups[open]");
                if (menu && !event.target.closest(".pl-price-groups")) menu.open = false;
            });
            dashboard.addEventListener("keydown", (event) => {
                if (event.key !== "Escape") return;
                hidePriceNote();
                const menu = event.target.closest(".pl-price-groups[open]");
                if (!menu) return;
                event.preventDefault();
                event.stopPropagation();
                menu.open = false;
                menu.querySelector("summary").focus();
            });
            for (const type of ["pointerover", "focusin"]) {
                dashboard.addEventListener(type, (event) => showPriceNote(event.target.closest("[data-price-note]")));
            }
            for (const type of ["pointerout", "focusout"]) {
                dashboard.addEventListener(type, (event) => {
                    if (noteAnchor?.contains(event.target) && !noteAnchor.contains(event.relatedTarget))
                        hidePriceNote();
                });
            }
            window.addEventListener(
                "scroll",
                () => {
                    if (!noteAnchor) return;
                    if (!noteAnchor.contains(document.activeElement) || !positionPriceNote(noteAnchor)) hidePriceNote();
                },
                true
            );
            window.addEventListener("resize", hidePriceNote);
        }

        const hasWorkQuery = Boolean(window.activeHashContext_PL?.query && idx?.matchPriceRows);
        toggle.inert = !hasWorkQuery;
        if (!hasWorkQuery) {
            setOpen(false);
            state.key = "";
            state.query = "";
            return false;
        }

        const candidates = new Map();
        data.forEach((item) => {
            const match = item._pl01Match;
            const record = match && idx.state.byFileId.get(match.fileId);
            if (!record || match.bestPct < 75 || candidates.has(record.fileId)) return;
            const source = idx.state.years[record.year];
            candidates.set(record.fileId, {
                fileId: record.fileId,
                year: record.year,
                revision: Number(source?.updatedAt) || 0,
                sourceUpdatedAt: Number(source?.files?.[record.fileId]?.sourceUpdatedAt) || 0,
                cacheKey: `${record.fileId}|${record.jsonId}|${source?.updatedAt || ""}|${source?.files?.[record.fileId]?.sourceUpdatedAt || ""}`,
                contract: item.maHD,
                parentCode: item.parentCode,
                contractYear: item.contractYear || Number(record.year) || 0,
                contractSeq: item.contractSeq || 0,
                project: item.projectCode || item.parentCode.match(/-(.*?)\//)?.[1]?.trim() || "",
                packageName: item.packageI || item.note || "",
                fileName: item.scanId
                    ?.split(";;")
                    .find((entry) => entry.startsWith(record.fileId + "|"))
                    ?.split("|")[1],
                queries: match.sections?.filter((section) => section.matched).map((section) => section.query) || [
                    match.rawQuery
                ]
            });
        });

        const key = JSON.stringify([
            query,
            idx.dictState?.version,
            Array.from(candidates.values(), (item) => [item.cacheKey, item.contract, item.project, item.queries])
        ]);
        const changed = key !== state.key;
        if (query !== state.query) {
            state.selectedNear.clear();
            state.ascending = null;
        }
        state.query = query;
        state.idx = idx;
        state.candidates = Array.from(candidates.values());
        state.key = key;
        if (state.open && changed) startLoad();
        return state.open;
    }

    window.Pl01Prices = { update, isOpen: () => state.open, getActiveQuery: () => (state.open ? state.query : null) };
})();
