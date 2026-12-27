(function () {
    "use strict";

    const fileCache = new Map();
    const pendingFiles = new Map();
    const priceIndexes = new Map();
    const batchSize = 5;
    const summaryDelayMs = 700;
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
        selectedUnit: "",
        sortBy: "contract",
        ascending: false,
        loading: false,
        completed: 0,
        unavailable: 0
    };
    let toggle;
    let searchButton;
    let dashboard;
    let priceNote;
    let noteAnchor;
    let summaryAvailable = false;
    let summaryReadyAt = 0;
    let summaryTimer;
    let inputComposing = false;
    let switchingView = false;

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
            const rawName = row.workContent ?? row.name;
            const key = normalizeText_PL(rawName.normalize("NFKC")).replace(
                /\btoi thieu(?: toi thieu)+\b/g,
                "toi thieu"
            );
            if (!groups.has(key)) {
                const formatted = formatPriceName?.(rawName) ?? rawName;
                // Dùng vị trí khớp từ chuỗi OCR gốc khi định dạng giữ nguyên số ký tự.
                const labelName = formatted.length === rawName.length ? formatted : rawName;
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
            const names = sameLabel.map(({ labelName }) => labelName.trim().split(/\s+/).map(comparisonKey));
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

    const workReferenceCode = /^(?:[a-z]|[a-z]*\d+[a-z]*)(?:-(?:[a-z]|[a-z]*\d+[a-z]*))?$/;

    function priceReferenceText(text) {
        return text.replace(/\s*[-\u2010-\u2015\u2212]\s*/g, "-").replace(/\s*[,;]\s*/g, ",");
    }

    function priceListExtension(name) {
        const normalized = name.replace(/\s*,\s*/g, ",").replace(/\s*\.$/, "");
        const segments = normalized.split(",");
        const tail = [];
        while (segments.length > 1 && /^[a-z]$/.test(segments.at(-1))) {
            tail.unshift(segments.pop());
        }
        const head = segments.join(",");
        return /[\s:][a-z]$/.test(head) ? { head, tail } : { head: normalized, tail: [] };
    }

    function anchoredPriceVariant(name, matchedQuery) {
        const parts = name
            .replace(/\s*\.$/, "")
            .match(
                /^(.+?)\s+[-\u2010-\u2015\u2212]\s+([a-z]+(?:\s+[a-z]+)*?)(?:\s+(\d+|(?:x{1,3}(?:ix|iv|v?i{0,3})|ix|iv|vi{0,3}|i{1,3}))(?:\s+([a-z]+(?:\s+[a-z]+)+)\s*:\s*(.+))?)?$/
            );
        if (!parts) return null;

        const [, description, label, ordinal, referenceLabel = "", references] = parts;
        if (references) {
            const codes = priceReferenceText(references).split(",");
            if (!codes.every((code) => workReferenceCode.test(code)) || !codes.some((code) => /[a-z]/.test(code)))
                return null;
        } else if (label.includes(" ")) {
            return null;
        }

        return {
            pattern: JSON.stringify([description, label, referenceLabel]),
            ordinal,
            anchor: priceQueryAnchor(description, matchedQuery)
        };
    }

    function priceQueryAnchor(description, matchedQuery) {
        const query = comparisonKey(matchedQuery);
        if (!query) return "";
        const queryWords = query.split(" ");
        let matched = 0;
        for (const word of comparisonKey(description).split(" ")) {
            if (word === queryWords[matched]) matched++;
        }
        return matched === queryWords.length ? query : "";
    }

    function priceWorkLocation(name, matchedQuery, findLocationLabel) {
        if (!findLocationLabel) return null;
        const parts = name.match(/^(.+?)\s+([a-z][a-z0-9-]*(?:\s*[,;]\s*[a-z0-9-]+)*)\.?$/);
        if (!parts) return null;
        const [, prefix, references] = parts;
        const codes = priceReferenceText(references).split(",");
        if (!codes.every((code) => workReferenceCode.test(code))) return null;

        const label = findLocationLabel(prefix);
        if (!label) return null;
        const description = prefix.slice(0, -label.length).replace(/[\s\p{Pd}:]+$/u, "");
        const anchor = priceQueryAnchor(description, matchedQuery);
        return anchor ? { description, label, anchor } : null;
    }

    function priceWorkProfile(group) {
        const { source } = group;
        const name = normalizeText_PL((source.workContent ?? source.name).normalize("NFKC"));
        return {
            group,
            name,
            list: priceListExtension(name),
            variant: anchoredPriceVariant(name, source.matchedPriceQuery),
            location: source.priceWorkLocation,
            groupingName: source.priceGroupingName ?? name
        };
    }

    function canGroupPriceWork(a, b) {
        if (a.name === b.name) return true;
        if (a.location && b.location) {
            return (
                a.location.description === b.location.description &&
                a.location.label === b.location.label &&
                a.location.anchor === b.location.anchor
            );
        }
        if (a.location || b.location) {
            const [withLocation, plain] = a.location ? [a, b] : [b, a];
            return (
                withLocation.location.description === plain.groupingName &&
                withLocation.location.anchor ===
                    priceQueryAnchor(plain.groupingName, plain.group.source.matchedPriceQuery)
            );
        }
        if (a.variant && b.variant) {
            if (a.variant.pattern !== b.variant.pattern) return false;
            if ((a.variant.ordinal || b.variant.ordinal) && a.variant.anchor && a.variant.anchor === b.variant.anchor)
                return true;
            if (a.variant.ordinal !== b.variant.ordinal) return false;
        }
        if (a.list.head !== b.list.head || (!a.list.tail.length && !b.list.tail.length)) return false;
        const [shorter, longer] =
            a.list.tail.length <= b.list.tail.length ? [a.list.tail, b.list.tail] : [b.list.tail, a.list.tail];
        return shorter.every((code, index) => code === longer[index]);
    }

    function representativePricesWithinContract(matches) {
        const buckets = new Map();
        const representatives = [];
        for (const [index, row] of matches.entries()) {
            const entry = { source: row, projects: new Set(row.project ? [row.project] : []), index };
            const contract = normalizeText_PL(row.parentCode || row.contract) || row.fileId;
            if (row.pct !== 100 || !contract) {
                representatives.push(entry);
                continue;
            }
            const key = JSON.stringify([contract, row.unitKey, row.amount]);
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(entry);
        }
        for (const bucket of buckets.values()) {
            if (bucket.length === 1) {
                representatives.push(bucket[0]);
                continue;
            }
            const candidates = bucket
                .map(priceWorkProfile)
                .sort(
                    (a, b) =>
                        compareNewestContract(a.group.source, b.group.source) ||
                        b.name.length - a.name.length ||
                        a.name.localeCompare(b.name, "vi")
                );
            const groups = [];
            for (const candidate of candidates) {
                let group = groups.find(({ members }) =>
                    members.every((member) => canGroupPriceWork(candidate, member))
                );
                if (!group) {
                    group = { ...candidate.group, projects: new Set(), members: [] };
                    groups.push(group);
                    representatives.push(group);
                }
                group.members.push(candidate);
                group.index = Math.min(group.index, candidate.group.index);
                for (const project of candidate.group.projects) group.projects.add(project);
            }
        }
        return representatives.sort((a, b) => a.index - b.index);
    }

    function groupPrices(matches) {
        const groups = new Map();
        for (const { source: row, projects } of representativePricesWithinContract(matches)) {
            const workName = normalizeText_PL((row.workContent ?? row.name).normalize("NFKC"));
            const key = JSON.stringify([workName, row.unitKey, row.amount]);
            if (!groups.has(key)) {
                groups.set(key, {
                    source: row,
                    projects: new Set()
                });
            }
            const group = groups.get(key);
            for (const project of projects) group.projects.add(project);
            if (
                row.pct > group.source.pct ||
                (row.pct === group.source.pct &&
                    ((!row.priceMismatch && group.source.priceMismatch) ||
                        (Boolean(row.priceMismatch) === Boolean(group.source.priceMismatch) &&
                            compareNewestContract(row, group.source) < 0)))
            ) {
                group.source = row;
            }
        }
        return Array.from(groups.values());
    }

    function formatPriceUnit(unit) {
        return unit.replace(/²/g, "2").replace(/³/g, "3");
    }

    function groupPricesByUnit(prices) {
        const units = new Map();
        for (const price of prices) {
            const { unitKey, unit, pct } = price.source;
            if (!units.has(unitKey)) {
                units.set(unitKey, { key: unitKey, label: formatPriceUnit(unit), exactCount: 0, rows: [] });
            }
            const group = units.get(unitKey);
            group.rows.push(price);
            if (pct === 100) group.exactCount++;
        }
        return Array.from(units.values()).sort(
            (a, b) =>
                b.exactCount - a.exactCount ||
                b.rows.length - a.rows.length ||
                a.label.localeCompare(b.label, "vi", { numeric: true })
        );
    }

    function renderPriceRow({ source: row, projects }, index) {
        const badge = getPl01MatchBadge_PL(row.pct);
        const projectCodes = [...projects].sort().map(html).join("/<wbr>");
        const contractNumber =
            row.parentCode?.match(/^\d+\s*\/\s*\d{4}\b/)?.[0].replace(/\s+/g, "") || row.contract || "—";
        const workContent = (row.workContent ?? row.name).trim();
        const words = workContent.split(/\s+/);
        const shortened = words.length > 10;
        const workLabel = shortened ? words.slice(0, 10).join(" ") + "..." : words.join(" ");
        const mismatch = Boolean(row.priceMismatch && !row.verified);
        const amountCell = mismatch
            ? `<td class="pl-price-amount pl-price-amount-mismatch"><span>${money.format(row.amount)}</span><button type="button" class="pl-price-warn-dot" data-price-warn-source="${index}" data-price-note="Phát hiện đơn giá bất thường" aria-label="Phát hiện đơn giá bất thường, xem vị trí đơn giá"></button></td>`
            : `<td class="pl-price-amount">${money.format(row.amount)}</td>`;
        return `<tr>
            <td class="pl-price-contract">${html(contractNumber)}</td>
            <td class="pl-price-work"><span class="pl-price-work-label"${shortened ? ` data-work-content="${html(workContent)}"` : ""}>${html(workLabel)}</span></td>
            <td>${projectCodes || "—"}</td>
            <td><button type="button" class="pl01-match-badge pl-price-match" data-tier="${row.pct}" data-price-source="${index}"
                style="${badge.style}"
                aria-label="${row.pct}% match, view source PDF">${badge.content}</button></td>
            <td>${html(formatPriceUnit(row.unit))}</td>
            ${amountCell}
        </tr>`;
    }

    function priceSortHeader(key, label) {
        const isActive = state.sortBy === key;
        const direction = isActive ? ` aria-sort="${state.ascending ? "ascending" : "descending"}"` : "";
        const nextAscending = isActive ? !state.ascending : key === "amount";
        const [ascendingNote, descendingNote] = key === "contract" ? ["Oldest", "Newest"] : ["Lowest", "Highest"];
        const note = nextAscending ? ascendingNote : descendingNote;
        return `<th scope="col"${direction}><button type="button" data-price-sort="${key}" data-price-note="${note}" aria-label="${label}">
            <span>${label}</span><span class="pl-price-caret" aria-hidden="true"></span>
        </button></th>`;
    }

    function hidePriceNote() {
        priceNote?.classList.remove("show");
        noteAnchor?.removeAttribute("aria-describedby");
        noteAnchor = null;
    }

    function syncWorkNotes() {
        for (const label of dashboard.querySelectorAll(".pl-price-work-label")) {
            const fullText = label.dataset.workContent;
            if (fullText || label.scrollHeight > label.clientHeight) {
                label.dataset.priceNote = fullText || label.textContent;
                label.tabIndex = 0;
            } else {
                delete label.dataset.priceNote;
                label.removeAttribute("tabindex");
            }
        }
        if (noteAnchor && !noteAnchor.hasAttribute("data-price-note")) hidePriceNote();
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

    function setUnitMenu(open) {
        const trigger = dashboard.querySelector("[data-price-unit-toggle]");
        const menu = dashboard.querySelector("#pl-price-unit-options");
        if (!trigger || !menu) return;
        trigger.setAttribute("aria-expanded", String(open));
        menu.hidden = !open;
        if (open) positionUnitMenu();
    }

    function positionUnitMenu() {
        const menu = dashboard.querySelector("#pl-price-unit-options:not([hidden])");
        if (!menu) return;
        const trigger = dashboard.querySelector("[data-price-unit-toggle]");
        const bounds = trigger.closest(".pl-price-scroll").getBoundingClientRect();
        const anchor = trigger.getBoundingClientRect();
        if (anchor.right <= bounds.left || anchor.left >= bounds.right) {
            setUnitMenu(false);
            return;
        }
        const panel = dashboard.getBoundingClientRect();
        const margin = 8;
        const anchorRight = anchor.right - panel.left - dashboard.clientLeft;
        const rightStart = anchorRight + 6;
        const roomOnRight = dashboard.clientWidth - rightStart - margin;
        const beside = roomOnRight >= 44;
        trigger.classList.toggle("pl-price-unit-below", !beside);
        menu.style.minWidth = beside ? `${Math.min(60, roomOnRight)}px` : "";
        menu.style.maxWidth = beside ? `${Math.min(124, roomOnRight)}px` : "";
        const top = Math.max(margin, (beside ? anchor.top - 4 : anchor.bottom + 4) - panel.top - dashboard.clientTop);
        const menuWidth = menu.offsetWidth;
        const left = beside
            ? rightStart
            : Math.max(margin, Math.min(anchorRight - menuWidth, dashboard.clientWidth - menuWidth - margin));
        menu.style.top = `${top}px`;
        menu.style.left = `${left}px`;
        menu.style.maxHeight = `${Math.max(0, dashboard.clientHeight - top - margin)}px`;
    }

    function render(resetScroll = false) {
        hidePriceNote();
        const tableScrollTop = resetScroll ? 0 : dashboard.querySelector(".pl-price-scroll")?.scrollTop;
        const { exact, near, selectedNear } = state;
        const extras = near.filter((item) => selectedNear.has(item.key)).flatMap((item) => item.rows);
        const units = groupPricesByUnit(groupPrices(exact.concat(extras)));
        const activeUnit = units.find(({ key }) => key === state.selectedUnit) || units[0];
        const rows = activeUnit?.rows || [];
        rows.sort(({ source: a }, { source: b }) => {
            const contractOrder = compareNewestContract(a, b);
            if (state.sortBy === "contract") return state.ascending ? -contractOrder : contractOrder;
            return (state.ascending ? a.amount - b.amount : b.amount - a.amount) || contractOrder;
        });

        const amounts = rows.map(({ source }) => source.amount);
        const average = amounts.length ? amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length : null;
        const minimum = amounts.length ? Math.min(...amounts) : null;
        const maximum = amounts.length ? Math.max(...amounts) : null;
        const projectsAtPrice = (amount) =>
            [...new Set(rows.flatMap(({ source, projects }) => (source.amount === amount ? [...projects] : [])))]
                .sort()
                .join("/");
        const openMenu = dashboard.querySelector(".pl-price-groups[open]");
        const openUnitMenu = dashboard.querySelector("#pl-price-unit-options:not([hidden])");
        const menuScrollTop = (openUnitMenu || openMenu?.querySelector(".pl-price-options"))?.scrollTop || 0;
        const unitControl =
            units.length > 1
                ? `<button type="button" data-price-unit-toggle aria-expanded="${Boolean(openUnitMenu)}" aria-controls="pl-price-unit-options"
                    aria-label="Unit, selected ${html(activeUnit.label)}">
                    <span>Unit</span><span class="pl-price-unit-arrow" aria-hidden="true"></span>
                </button>`
                : "Unit";
        const unitOptions =
            units.length > 1
                ? `<div id="pl-price-unit-options" class="pl-price-options pl-price-unit-options" role="group" aria-label="Units" ${openUnitMenu ? "" : "hidden"}>
                        ${units
                            .map(
                                (unit) =>
                                    `<button type="button" data-price-unit="${html(unit.key)}" aria-pressed="${unit === activeUnit}">${html(unit.label)}</button>`
                            )
                            .join("")}
                    </div>`
                : "";
        const nearControl = near.length
            ? `<details class="pl-price-groups" ${openMenu && !openUnitMenu ? "open" : ""}>
                <summary><span>Include 75%</span><i class="bi bi-chevron-down" aria-hidden="true"></i></summary>
                <div class="pl-price-options pl-price-near">
                    ${near
                        .map(
                            (item, index) => `<label data-price-note="${html(item.name)}">
                                <input type="checkbox" data-price-near="${index}" aria-label="${html(item.name)}" ${selectedNear.has(item.key) ? "checked" : ""}>
                                <span>${item.label.markup}</span>
                                <small>${item.count} ${item.count === 1 ? "row" : "rows"}</small>
                            </label>`
                        )
                        .join("")}
                </div>
            </details>`
            : "";

        const indexMessage = state.idx?.state.syncing
            ? "Syncing the PL01 index…"
            : state.idx?.state.ready
              ? "No PL01 rows with a description, unit and unit price were found."
              : "Could not sync the PL01 index.";
        const message = state.loading
            ? "Loading..."
            : near.length
              ? "No 100% matches. Select items under Include 75% to expand the results."
              : state.unavailable
                ? "Could not load PL01 data."
                : indexMessage;
        const retry =
            state.unavailable && !state.loading
                ? `<button type="button" data-price-retry data-price-note="PL01 data could not be loaded for ${state.unavailable} ${state.unavailable === 1 ? "file" : "files"}">Retry</button>`
                : "";
        const table =
            rows.length || state.loading
                ? `<div class="pl-price-scroll"><table class="pl-price-table">
                <thead><tr>
                    ${priceSortHeader("contract", "Contract No.")}
                    <th scope="col" class="pl-price-work">Description</th>
                    <th scope="col">Project</th><th scope="col">Match/<wbr>View</th><th scope="col">${unitControl}</th>
                    ${priceSortHeader("amount", "Unit Price (VND)")}
                </tr></thead>
                <tbody>${
                    rows.length
                        ? rows.map(renderPriceRow).join("")
                        : `<tr><td colspan="6" class="pl-price-loading-label" role="status">${html(message)}</td></tr>
                            ${`<tr class="pl-price-loading-row" aria-hidden="true">${"<td></td>".repeat(6)}</tr>`.repeat(3)}`
                }</tbody>
            </table></div>`
                : `<div class="pl-price-empty" role="status">${html(message)}</div>`;

        dashboard.innerHTML = `<div class="pl-price-bar"><b><i class="bi bi-bar-chart-fill" aria-hidden="true"></i> PRICE COMPARISON</b><div class="pl-price-tools">${retry}${nearControl}</div></div>
            <div class="pl-price-body">
                <div class="pl-price-summary">
                    ${[
                        ["Min", minimum, projectsAtPrice(minimum)],
                        ["Avg", average, projectsAtPrice(average)],
                        ["Max", maximum, projectsAtPrice(maximum)]
                    ]
                        .map(
                            ([label, value, projects]) =>
                                `<div>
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
            </div>${unitOptions}`;
        const openOptions = dashboard.querySelector(
            "#pl-price-unit-options:not([hidden]), .pl-price-groups[open] .pl-price-options"
        );
        if (menuScrollTop && openOptions) openOptions.scrollTop = menuScrollTop;
        if (tableScrollTop && rows.length) dashboard.querySelector(".pl-price-scroll").scrollTop = tableScrollTop;
        positionUnitMenu();
        syncWorkNotes();
        dashboard.onclick = (event) => {
            const button = event.target.closest("button");
            if (!button) return;
            const sortBy = button.dataset.priceSort;
            if (button.hasAttribute("data-price-unit-toggle")) {
                const open = button.getAttribute("aria-expanded") === "false";
                setUnitMenu(open);
                if (open && event.detail === 0) {
                    dashboard.querySelector("#pl-price-unit-options:not([hidden]) [aria-pressed='true']")?.focus();
                }
            } else if (button.dataset.priceUnit !== undefined) {
                state.selectedUnit = button.dataset.priceUnit;
                setUnitMenu(false);
                render(true);
                dashboard.querySelector("[data-price-unit-toggle]")?.focus({ preventScroll: true });
            } else if (sortBy) {
                state.ascending = state.sortBy === sortBy ? !state.ascending : sortBy === "amount";
                state.sortBy = sortBy;
                render(true);
                dashboard.querySelector(`[data-price-sort="${sortBy}"]`)?.focus({ preventScroll: true });
            } else if (button.hasAttribute("data-price-retry")) {
                startLoad();
            } else if (button.dataset.priceSource !== undefined) {
                const { source: row } = rows[Number(button.dataset.priceSource)];
                viewScanFile_PL(row.fileId, row.fileName, null, row);
            } else if (button.dataset.priceWarnSource !== undefined) {
                const { source: row } = rows[Number(button.dataset.priceWarnSource)];
                viewScanFile_PL(row.fileId, row.fileName, null, { ...row, focusPriceMismatch: true });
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
                (row.verified || row.priceMismatch) &&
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
        return idx.matchPriceRows(printed, queries).map((row) => {
            const result = {
                ...candidate,
                ...row,
                requestedPriceQuery: candidate.queries[queries.indexOf(row.matchedPriceQuery)],
                unitKey: row.unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
            };
            if (row.pct === 100 && idx.findPriceLocationLabel) {
                const work = (row.workContent ?? row.name).normalize("NFKC");
                result.priceGroupingName = normalizeText_PL(idx.normalizePriceGroupingName?.(work) ?? work);
                result.priceWorkLocation = priceWorkLocation(
                    result.priceGroupingName,
                    row.matchedPriceQuery,
                    idx.findPriceLocationLabel
                );
            }
            return result;
        });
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

    function syncSummaryToggle() {
        clearTimeout(summaryTimer);
        const eligible = summaryAvailable && !inputComposing;
        const remaining = summaryReadyAt - performance.now();
        toggle.inert = !state.open && (!eligible || remaining > 0);
        if (!state.open && eligible && remaining > 0) {
            summaryTimer = setTimeout(syncSummaryToggle, remaining);
        }
    }

    function setOpen(open) {
        if (state.open === open) return;
        state.open = open;
        toggle.setAttribute("aria-pressed", String(open));
        searchButton.hidden = !open;
        toggle.innerHTML = open
            ? '<i class="bi bi-list-ul" aria-hidden="true"></i> Contract'
            : '<i class="bi bi-table" aria-hidden="true"></i> Price Summary';
        if (!open) {
            hidePriceNote();
            state.epoch++;
            state.loading = false;
            dashboard.onclick = null;
            dashboard.onchange = null;
        }
        dashboard.classList.toggle("pl-price-active", open);
        dashboard.scrollTop = 0;
        syncSummaryToggle();
    }

    async function switchView(open) {
        if (switchingView || state.open === open) return;
        switchingView = true;
        const animate = dashboard.animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let fadeOut;
        try {
            if (animate) {
                fadeOut = dashboard.animate([{ opacity: 1 }, { opacity: 0.35 }], {
                    duration: 70,
                    easing: "ease-in",
                    fill: "forwards"
                });
                await fadeOut.finished;
            }
            if (state.open !== open && (!open || !toggle.inert)) {
                setOpen(open);
                if (open) startLoad();
                else executeFilter_PL(false, false, false);
            }
            if (fadeOut) {
                const fadeIn = dashboard.animate([{ opacity: 0.35 }, { opacity: 1 }], {
                    duration: 90,
                    easing: "ease-out"
                });
                fadeOut.cancel();
                await fadeIn.finished;
            }
        } finally {
            fadeOut?.cancel();
            switchingView = false;
        }
    }

    function bindControls() {
        if (!toggle || !searchButton || !dashboard) {
            const input = document.getElementById("field0-pl");
            const switchButton = document.getElementById("pl-price-toggle");
            const submitButton = document.getElementById("pl-price-submit");
            const panel = document.getElementById("dropdown-field0-pl");
            if (!input || !switchButton || !submitButton || !panel) return false;
            toggle = switchButton;
            searchButton = submitButton;
            dashboard = panel;
            const deferSummary = () => {
                summaryReadyAt = performance.now() + summaryDelayMs;
                syncSummaryToggle();
            };
            input.addEventListener("input", deferSummary);
            input.addEventListener("compositionstart", () => {
                inputComposing = true;
                syncSummaryToggle();
            });
            input.addEventListener("compositionend", () => {
                inputComposing = false;
                deferSummary();
            });
            searchButton.onclick = submitPriceSearch_PL;
            toggle.onclick = () => {
                if (switchingView) return;
                if (state.open) {
                    switchView(false);
                    return;
                }
                const query = input.value.trim().toLowerCase();
                if (query !== state.query) filterField0_PL(false, true);
                if (toggle.inert) return;
                switchView(true);
            };
            document.addEventListener("click", (event) => {
                hidePriceNote();
                const menu = dashboard.querySelector(".pl-price-groups[open]");
                if (menu && !event.target.closest(".pl-price-groups")) menu.open = false;
                if (!event.target.closest("[data-price-unit-toggle], #pl-price-unit-options")) setUnitMenu(false);
            });
            dashboard.addEventListener("keydown", (event) => {
                if (event.key !== "Escape") return;
                hidePriceNote();
                const unitTrigger = dashboard.querySelector("[data-price-unit-toggle][aria-expanded='true']");
                if (unitTrigger) {
                    event.preventDefault();
                    event.stopPropagation();
                    setUnitMenu(false);
                    unitTrigger.focus({ preventScroll: true });
                    return;
                }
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
                    positionUnitMenu();
                    if (!noteAnchor) return;
                    if (!noteAnchor.contains(document.activeElement) || !positionPriceNote(noteAnchor)) hidePriceNote();
                },
                true
            );
            window.addEventListener("resize", () => {
                hidePriceNote();
                positionUnitMenu();
            });
            new ResizeObserver(() => {
                syncWorkNotes();
                positionUnitMenu();
            }).observe(dashboard);
        }
        return true;
    }

    function update(query, eligible, idx) {
        if (!bindControls()) return false;
        summaryAvailable = Boolean(window.activeHashContext_PL?.query && idx?.matchPriceRows);
        syncSummaryToggle();
        if (!summaryAvailable) {
            setOpen(false);
            state.key = "";
            state.query = "";
            return false;
        }

        const candidates = new Map();
        eligible.forEach(({ item, record, queries }) => {
            const existing = candidates.get(record.fileId);
            if (existing) {
                existing.queries = [...new Set([...existing.queries, ...queries])];
                return;
            }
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
                queries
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
            state.selectedUnit = "";
            state.sortBy = "contract";
            state.ascending = false;
        }
        state.query = query;
        state.idx = idx;
        state.candidates = Array.from(candidates.values());
        state.key = key;
        if (state.open && changed) startLoad();
        return state.open;
    }

    bindControls();
    window.Pl01Prices = { update, isOpen: () => state.open, getActiveQuery: () => (state.open ? state.query : null) };
})();
