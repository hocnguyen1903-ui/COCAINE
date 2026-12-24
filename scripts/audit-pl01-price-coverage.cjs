function readPageTokens(page) {
  return (page.textItems || []).flatMap((item) => {
    if (!item) return [];
    const [value, left, bottom, width, height] = Array.isArray(item)
      ? item
      : [item.str, item.x, item.y, item.w, item.h];
    const str = String(value ?? "").trim();
    const x = Number(left);
    const y = Number(bottom);
    const w = Number(width) || 0;
    const h = Number(height) || 10;
    if (!str || !Number.isFinite(x) || !Number.isFinite(y)) return [];
    return [{ str, x, w, h, midY: (Number(page.height) || 842) - y - h / 2 }];
  });
}

function readCells(line) {
  const cells = [];
  for (const token of line) {
    const previous = cells.at(-1);
    const gap = previous ? token.x - previous.right : Infinity;
    const numeric = /^[\d.,/]+$/.test(token.str);
    // Nối các mảnh OCR nằm sát nhau. Chừa khe tách giữa hai ô số cạnh nhau.
    if (previous && gap >= -1 && gap <= (numeric ? 2 : 4) && numeric === previous.numeric) {
      previous.tokens.push(token);
      previous.right = Math.max(previous.right, token.x + token.w);
    } else {
      cells.push({ left: token.x, right: token.x + token.w, tokens: [token], numeric });
    }
  }
  return cells.map(({ left, right, tokens }) => ({
    left,
    right,
    x: (left + right) / 2,
    y: tokens.reduce((sum, token) => sum + token.midY, 0) / tokens.length,
    text: tokens.map((token) => token.str).join(" "),
    tokens
  }));
}

function readTableHeaders(lines, pageWidth, parser) {
  const cellLines = lines.map(({ cells }) =>
    cells.map((cell) => ({ text: cell.text, x: cell.left, xEnd: cell.right, items: cell.tokens }))
  );
  const headerLines = cellLines.slice(0, 23);
  const singleLineIndex = headerLines.findIndex((cells) => parser.isTableHeaderLine_Viewer_(cells));
  const groupedHeader = singleLineIndex < 0 ? parser.findPl01GroupedPriceHeader_Viewer_(cellLines, pageWidth) : null;
  const headerIndex = groupedHeader?.index ?? singleLineIndex;
  const layout = groupedHeader?.layout ?? parser.findPl01TotalPriceLayout_Viewer_(headerLines, headerIndex, pageWidth);
  if (!layout) return null;
  const headerPrice = layout.headers.find(([role]) => role === "price")?.[2] || [];
  const headerAmount = layout.headers.find(([role, label]) => role === "total" && label === "thanh tien")?.[2] || [];
  const price = layout.price ?? (!layout.requiresTotal && headerPrice.length === 1 ? headerPrice[0] : undefined);
  const total = layout.groupedAmount ?? layout.total ?? (headerAmount.length === 1 ? headerAmount[0] : undefined);
  if (!Number.isFinite(price) || !Number.isFinite(total) || price >= total) return null;
  return { price, total, tolerance: Math.min(pageWidth * 0.042, (total - price) / 2), layout, headerIndex, cellLines };
}

function readTableColumnBounds(table, width, parser) {
  const { layout, price, total, headerIndex, cellLines } = table;
  const firstDataLine = headerIndex + 1;
  const body = cellLines.slice(firstDataLine);
  const columns = parser.detectColumnsFromCells_Viewer_(body, cellLines[headerIndex], width, null);
  const columnAt = (x) => columns.find((column) => x >= column.boundLeft && x < column.boundRight);
  const roleColumn = (...positions) => {
    if (!positions.length || positions.some((x) => !columnAt(x))) return null;
    const found = [...new Set(positions.map(columnAt))];
    return found.length === 1 ? found[0] : null;
  };
  const anchors = (role, label) =>
    layout.headers.filter(([kind, title]) => kind === role && (!label || title === label)).flatMap(([, , xs]) => xs);
  const volume = anchors("quantity", "khoi luong");
  const work = roleColumn(...anchors("workName"));
  const ref = {
    work,
    unit: roleColumn(...anchors("unit"), ...anchors("unitAbbreviation")),
    quantity: roleColumn(...(volume.length ? volume : anchors("quantity", "so luong"))),
    price: roleColumn(price),
    total: roleColumn(total)
  };
  const required = Object.values(ref);
  if (required.some((column) => !column) || new Set(required).size !== required.length) return null;
  if (
    work.boundRight > ref.quantity.boundLeft ||
    ref.quantity.boundRight > ref.price.boundLeft ||
    ref.price.boundRight > ref.total.boundLeft
  )
    return null;
  return {
    firstDataLine,
    bounds: Object.fromEntries(Object.entries(ref).map(([role, c]) => [role, [c.boundLeft, c.boundRight]]))
  };
}

function readAnchoredTableRows(lines, table, parser) {
  const number = (text, role) => parser.pl01SignedNumbers_Viewer_(text, role);
  const normalize = (text) => parser.removeDiacriticsLower_Viewer_(text);
  const excluded = (text) =>
    /^(?:[-–—]\s*)?(?:(?:da |khong )?bao gom|khong tinh|khong ap dung)\b/.test(normalize(text));
  return lines.slice(table.firstDataLine).flatMap(({ line, rowBounds }) => {
    const items = Object.fromEntries(
      Object.entries(table.bounds).map(([role, [left, right]]) => {
        const tokens = line.filter(
          (token) => !/^[|│]+$/u.test(token.str) && token.x >= left - 0.5 && token.x + token.w <= right + 0.5
        );
        const textLines = rowBounds ? parser.groupItemsIntoHorizontalLines_Viewer_(tokens) : [tokens];
        return [role, textLines.flatMap((textLine) => textLine.sort((a, b) => a.x - b.x))];
      })
    );
    const cells = Object.fromEntries(
      Object.entries(items).map(([role, tokens]) => [role, tokens.map((token) => token.str).join(" ")])
    );
    const name = cells.work.replace(/^\d{1,4}(?:[.)]\s*|\s+)/, "").trim();
    if (/^(?:stt|hang muc|noi dung cong viec|tong cong|cong tien|thue gtgt|ghi chu)\b/.test(normalize(name))) return [];
    const unit = parser.normalizePl01PriceUnit_Viewer_(cells.unit, items.unit);
    const hasUnit = parser.isSupportedPl01PriceUnit_Viewer_(unit);
    const quantity = number(cells.quantity, "quantity");
    const total = parser.pl01TotalCellNumbers_Viewer_({ text: cells.total, items: items.total });
    const printed = parser.parsePl01UnitPrice_Viewer_(cells.price);
    const reading = printed ?? parser.parsePl01MixedPriceGroups_Viewer_(cells.price);
    if ((!quantity.length && !total.length && printed === null) || (!hasUnit && !name)) return [];
    const pairs =
      reading === null
        ? []
        : quantity.flatMap((qty) =>
            total.filter((sum) => Math.abs(qty * reading - sum) < 1).map((sum) => ({ quantity: qty, total: sum }))
          );
    const amount = printed ?? (pairs.length === 1 ? reading : null);
    const centerY = (items.price[0] || items.quantity[0] || items.total[0]).midY;
    const box = { centerY, columns: table.bounds, ...rowBounds };
    const result = { name, unit, amount, source: cells, box };
    if (excluded(cells.price) || excluded(cells.total))
      return hasUnit && name ? [{ ...result, reason: "includedOrExcluded" }] : [];
    // Ô tên có thể xuống dòng. Chỉ báo thiếu chữ khi các ô số đã nhận đúng một hàng.
    if (!/\p{L}{2}/u.test(name))
      return hasUnit && pairs.length === 1 ? [{ ...result, reason: "workContentNotReadOnPricedLine" }] : [];
    if (!hasUnit) return amount !== null ? [{ ...result, reason: "unitNeedsReview" }] : [];
    const [first] = items.unit;
    const last = items.unit.at(-1);
    const [left, right] = table.bounds.unit;
    // Nếu ranh giới cắt mất một phần cụm ĐVT, bản đọc theo cột chưa đủ để so với chỉ mục.
    const boundaryToken = line.find((token) => {
      const before = token.x < left && parser.pl01UnitTokensAreAdjacent_Viewer_(token, first);
      const after = token.x + token.w > right && parser.pl01UnitTokensAreAdjacent_Viewer_(last, token);
      const joined = before ? `${token.str} ${cells.unit}` : after ? `${cells.unit} ${token.str}` : "";
      const compound = parser.canonicalPl01PriceUnit_Viewer_(joined);
      return compound && compound !== unit;
    });
    if (boundaryToken) return [{ ...result, reason: "uncertainUnitBoundary", adjacentUnitText: boundaryToken.str }];
    if (amount === null)
      return [{ ...result, reason: /^\s*[-–—]?\s*$/.test(cells.price) ? "emptyOrDashedPrice" : "unreadablePrice" }];
    return pairs.length === 1
      ? [{ ...result, ...pairs[0], reason: "reconciled" }]
      : [{ ...result, reason: "priceNeedsCorroboration" }];
  });
}

function findPriceProof(line, cells, units, pageWidth, parser) {
  // Dò riêng theo tọa độ và phép nhân, kể cả khi bộ đọc index không nhận ra tiêu đề cột.
  const numbers = cells.filter((cell) => cell.x > pageWidth * 0.25 && /^\d[\d.,\s]*$/.test(cell.text));
  const total = numbers.at(-1);
  if (!total || total.x < pageWidth * 0.55 || numbers.length < 3) return null;
  const totals = parser.pl01TotalCellNumbers_Viewer_({ text: total.text, items: total.tokens });
  if (!totals.length) return null;

  const matches = new Map();
  for (const { cell: unitCell, unit, line: unitLine } of units) {
    if (Math.abs(unitCell.y - total.y) > 4.5) continue;
    const nameLines = line === unitLine ? [line] : [line, unitLine].sort((a, b) => a[0].midY - b[0].midY);
    const text = nameLines
      .flatMap((items) => items.filter((token) => token.x + token.w <= unitCell.left + 1))
      .map((token) => token.str)
      .join(" ");
    const name = parser.cleanPl01Punctuation_Viewer_(text.replace(/^\d{1,4}[.)]?\s+/, ""));
    if (!/\p{L}{2}/u.test(name)) continue;

    const eligible = numbers.slice(0, -1).filter((cell) => Math.abs(cell.y - total.y) <= 4.5);
    for (const price of eligible) {
      if (price.left < unitCell.right || total.left - price.right < 4) continue;
      const amount = parser.parsePl01UnitPrice_Viewer_(price.text);
      if (amount === null) continue;
      for (const quantity of eligible) {
        if (quantity.right + 4 > price.left || Math.abs(quantity.x - unitCell.x) > pageWidth * 0.22) continue;
        for (const qty of parser.pl01PositiveNumbers_Viewer_(quantity.text, "quantity")) {
          const reconciled = totals.filter((value) => Math.abs(value - amount * qty) < 1);
          if (reconciled.length !== 1) continue;
          const key = JSON.stringify([unitCell.left, price.left, amount, qty, reconciled[0]]);
          matches.set(key, {
            name,
            unit,
            amount,
            quantity: qty,
            total: reconciled[0],
            source: { unit: unitCell.text, quantity: quantity.text, amount: price.text, total: total.text },
            box: {
              left: Math.min(unitCell.left, quantity.left),
              right: total.right,
              centerY: total.y,
              priceX: price.x,
              totalX: total.x
            }
          });
        }
      }
    }
  }
  // Nếu có nhiều cách ghép ô, giữ hàng đó ở diện cần đối chiếu trang thay vì kết luận chắc chắn.
  return matches.size === 1 ? matches.values().next().value : null;
}

function createPl01PriceAudit(parser) {
  const normalize = (value) => parser.removeDiacriticsLower_Viewer_(String(value ?? "").normalize("NFKC"));
  const normalizeName = (name) =>
    normalize(name)
      .replace(/^\d{1,4}(?:[.)]\s*|\s+)/, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const priceKey = (row) => {
    const unit = parser.canonicalPl01PriceUnit_Viewer_(row.unit) || String(row.unit ?? "");
    return JSON.stringify([unit.normalize("NFKC").toLowerCase().replace(/\s+/g, ""), row.amount]);
  };
  const similarName = (a, b) => {
    const left = normalizeName(a);
    const right = normalizeName(b);
    return (
      left &&
      right &&
      (left === right ||
        (Math.min(left.length, right.length) >= 10 &&
          (` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `))))
    );
  };
  const report = {
    version: 1,
    summary: {
      contracts: 0,
      pages: 0,
      verified: 0,
      rawProofs: 0,
      matchedProofs: 0,
      pagesWithPriceColumn: 0,
      missingUnits: 0,
      unrecognizedUnits: 0,
      pagesWithTableColumns: 0,
      pagesRecoveredFromAdjacentLayout: 0,
      pagesRecoveredFromPrintedGrid: 0,
      pagesWithoutPricedTable: 0,
      rowsReadByTableColumns: 0,
      rowsReconciledByTableColumns: 0,
      rowsMatchingPrintedPriceAndUnit: 0,
      rowsMatchingPartOfWorkContent: 0,
      rowsMarkedIncludedOrExcluded: 0
    },
    missingFromPriceIndex: [],
    priceColumnsToReview: [],
    unverifiedPrices: [],
    rowsWithoutComparableUnit: [],
    excludedWithoutQuantity: [],
    excludedFromComparison: [],
    namesToReview: [],
    tablePricesToReview: [],
    tableWorkContentToReview: [],
    tablePagesToReview: [],
    sourceContractsToReview: [],
    tablePagesRecoveredFromAdjacentLayout: [],
    tablePagesRecoveredFromPrintedGrid: [],
    tablePagesWithoutPricedRows: [],
    pagesToReview: [],
    unindexedPl01: [],
    missingOcr: []
  };

  // Giữ các ký hiệu phân loại trong tên, kể cả khi bỏ dấu tiếng Việt để so chữ OCR.
  const workKey = (text) =>
    normalize(text)
      .replace(/[^a-z0-9<>=≤≥./]+/gu, " ")
      .trim();
  const unitKey = (text) => parser.canonicalPl01PriceUnit_Viewer_(text);
  const includesWords = (full, part) => part.length >= 10 && ` ${full} `.includes(` ${part} `);
  const signature = (name, unit, amount) => JSON.stringify([workKey(name), unitKey(unit), amount]);

  function readWithAdjacentLayout(current, neighbors, verified) {
    if (verified.length < 3) return null;
    const indexed = new Set(verified.map((row) => signature(row.workContent || row.name, row.unit, row.amount)));
    const candidates = [];
    for (const source of neighbors) {
      if (
        !source?.table ||
        Math.abs(current.width - source.width) >= 1 ||
        Math.abs(current.height - source.height) >= 1 ||
        current.rotation !== source.rotation
      )
        continue;
      if (
        current.headers &&
        ["price", "total"].some((role) => {
          const [left, right] = source.table.bounds[role];
          return current.headers[role] < left || current.headers[role] >= right;
        })
      )
        continue;
      const table = { ...source.table, firstDataLine: current.headers ? current.headers.headerIndex + 1 : 0 };
      const rows = readAnchoredTableRows(current.lines, table, parser);
      const proofs = new Map(
        rows
          .filter((row) => row.reason === "reconciled")
          .map((row) => [row.box.centerY, signature(row.name, row.unit, row.amount)])
      );
      const corroborated = new Set([...proofs.values()].filter((key) => indexed.has(key)));
      // Dùng lại bố cục khi trang đang đọc tự khớp nhiều dòng khác nhau đã có trong chỉ mục.
      if (corroborated.size >= 3)
        candidates.push({ table, rows, proofs, corroborated: corroborated.size, from: source.number });
    }
    candidates.sort((a, b) => b.corroborated - a.corroborated);
    const [chosen, alternate] = candidates;
    if (
      !chosen ||
      (alternate && [...chosen.proofs].some(([y, key]) => alternate.proofs.has(y) && alternate.proofs.get(y) !== key))
    )
      return null;
    return chosen;
  }

  function readWithPrintedGrid(current, evidence, verified) {
    if (
      !evidence ||
      !Number.isFinite(evidence.drift) ||
      Math.abs(evidence.drift) > 0.03 ||
      !Number.isFinite(evidence.originY) ||
      evidence.originY < 0 ||
      evidence.originY >= current.height ||
      !Number.isInteger(evidence.firstDataLine) ||
      evidence.firstDataLine < 0
    )
      return null;
    const roles = ["work", "unit", "quantity", "price", "total"];
    const bounds = Object.fromEntries(roles.map((role) => [role, evidence.bounds?.[role]]));
    if (
      Object.values(bounds).some(
        (band) =>
          !Array.isArray(band) ||
          band.length !== 2 ||
          !band.every(Number.isFinite) ||
          band[0] < 0 ||
          band[1] > current.width + 1 ||
          band[1] - band[0] < 4
      )
    )
      return null;
    const ordered = roles.map((role) => bounds[role]).sort((a, b) => a[0] - b[0]);
    if (
      ordered[0] !== bounds.work ||
      ordered[3] !== bounds.price ||
      ordered[4] !== bounds.total ||
      ordered.some((band, i) => i > 0 && ordered[i - 1][1] > band[0])
    )
      return null;

    const projectedTokens = current.tokens.map((token) => ({
      ...token,
      x: token.x - evidence.drift * (token.midY - evidence.originY)
    }));
    const physical = evidence.physicalRows;
    let table = { bounds, firstDataLine: evidence.firstDataLine };
    let projected;
    if (physical) {
      const { edges, originX, drift } = physical;
      if (
        !Array.isArray(edges) ||
        edges.length < 2 ||
        edges.some(
          (edge, index) =>
            !Number.isFinite(edge) || edge < 0 || edge > current.height || (index > 0 && edge - edges[index - 1] < 4)
        ) ||
        !Number.isFinite(originX) ||
        originX < 0 ||
        originX > current.width ||
        !Number.isFinite(drift) ||
        Math.abs(drift) > 0.03
      )
        return null;
      const tokens = projectedTokens.map((token, index) => ({
        ...token,
        midY: token.midY - drift * (current.tokens[index].x + token.w / 2 - originX)
      }));
      // Gom đủ chữ trong ô giữa hai đường kẻ ngang của bảng.
      projected = edges.slice(1).map((bottom, index) => {
        const top = edges[index];
        return { rowBounds: { top, bottom }, line: tokens.filter((token) => token.midY > top && token.midY < bottom) };
      });
      table = { bounds, firstDataLine: 0 };
    } else {
      projected = parser.groupItemsIntoHorizontalLines_Viewer_(projectedTokens).map((line) => ({ line }));
    }
    const rows = readAnchoredTableRows(projected, table, parser);
    const proofs = rows.filter((row) => row.reason === "reconciled");
    const indexed = new Set(verified.map((row) => signature(row.workContent || row.name, row.unit, row.amount)));
    const observed = new Set(proofs.map((row) => signature(row.name, row.unit, row.amount)));
    const matchedRows = [...observed].filter((key) => indexed.has(key)).length;
    const independent =
      evidence.headerAgreement === true && observed.size >= 5 && new Set(proofs.map((row) => row.amount)).size >= 3;
    if (matchedRows < 3 && !independent) return null;
    return { table, rows, matchedRows };
  }

  function auditTableRows(tableRows, verified, ref) {
    const reconciled = tableRows.filter((row) => row.reason === "reconciled");
    const byName = (rows, nameOf) => {
      const result = new Map();
      for (const row of rows) {
        const key = workKey(nameOf(row));
        if (!result.has(key)) result.set(key, []);
        result.get(key).push(row);
      }
      return result;
    };
    const sourceByName = byName(reconciled, (row) => row.name);
    const indexByName = byName(verified, (row) => row.workContent || row.name);
    report.summary.rowsReadByTableColumns += tableRows.length;
    report.summary.rowsReconciledByTableColumns += reconciled.length;
    for (const { reason, ...row } of tableRows) {
      const entry = { ...ref, ...row, reason };
      if (reason === "includedOrExcluded") {
        report.summary.rowsMarkedIncludedOrExcluded++;
        continue;
      }
      if (reason === "workContentNotReadOnPricedLine") {
        report.tableWorkContentToReview.push(entry);
        continue;
      }
      if (reason === "uncertainUnitBoundary") {
        report.tablePricesToReview.push(entry);
        continue;
      }
      const key = workKey(row.name);
      const indexedNames = indexByName.get(key) || [];
      const exact = indexedNames.some(
        (item) => row.amount !== null && item.amount === row.amount && unitKey(item.unit) === unitKey(row.unit)
      );
      if (exact) {
        report.summary.rowsMatchingPrintedPriceAndUnit++;
        continue;
      }
      const sameValue =
        row.amount === null
          ? []
          : verified.filter((item) => item.amount === row.amount && unitKey(item.unit) === unitKey(row.unit));
      if (sameValue.some((item) => includesWords(workKey(item.workContent || item.name), key))) {
        report.summary.rowsMatchingPartOfWorkContent++;
        continue;
      }
      if (reason !== "reconciled") {
        report.tablePricesToReview.push(entry);
        continue;
      }
      if (sourceByName.get(key).length === 1 && indexedNames.length === 1) {
        const [indexed] = indexedNames;
        report.tablePricesToReview.push({
          ...entry,
          // Tên và ô số có thể lệch qua hàng kế bên khi chỉ ghép theo dòng chữ OCR.
          reason:
            !Number.isFinite(row.box.top) || !Number.isFinite(row.box.bottom)
              ? "rowAlignmentNeedsReview"
              : indexed.amount === row.amount
                ? "indexedUnitDiffers"
                : "indexedPriceDiffers",
          indexedAmount: indexed.amount,
          indexedUnit: indexed.unit
        });
        continue;
      }
      const uniqueSourceValue =
        reconciled.filter((item) => item.amount === row.amount && unitKey(item.unit) === unitKey(row.unit)).length ===
        1;
      if (sameValue.length === 1 && uniqueSourceValue) {
        report.tableWorkContentToReview.push({
          ...entry,
          reason: "workContentDiffersFromColumn",
          indexedWorkContent: sameValue[0].workContent || sameValue[0].name
        });
      } else if (!sameValue.length) {
        report.tablePricesToReview.push({ ...entry, reason: "reconciledPriceMissingFromIndex" });
      }
    }
  }

  function auditManifest(manifest, entry, rows, fileName, tablePages = null, reviewedGrids = null) {
    report.summary.contracts++;
    report.summary.verified += parser.getPl01RowsWithUnit_Viewer_(rows).filter((row) => row.verified).length;
    const pageCount = Number(manifest.numPages) || manifest.pages.length;
    const start = Number(manifest.appendixStartPage) || Number(entry.apStart);
    const contract = { contract: entry.maHD, fileName, fileId: manifest.fileId };
    if (!start || start > pageCount) {
      report.pagesToReview.push({ ...contract, reason: "missingAppendixStart" });
      return;
    }
    const referencePattern =
      /(?:\bhop dong(?: thi cong xay dung)?\s+so\s*[:.-]?\s*|(?:^|[^0-9]))(\d{1,4})\s*\/\s*(20\d{2})\s*\/\s*hd(?:tcxd|tv|xd)\b/gu;
    const expected = entry.maHD.match(/\b(\d{1,4})\s*\/\s*(20\d{2})/);
    if (expected) {
      const expectedNumber = `${Number(expected[1])}/${expected[2]}`;
      const references = manifest.pages
        .filter((page) => page.pageNum === start || page.pageNum === 1)
        .flatMap((page) => {
          const text = normalize(
            (page.textItems || []).map((item) => (Array.isArray(item) ? item[0] : item?.str)).join(" ")
          );
          return [...text.matchAll(referencePattern)].map((match) => `${Number(match[1])}/${match[2]}`);
        });
      // Phụ lục có thể dẫn nhiều hợp đồng. Chỉ báo khi tham chiếu duy nhất lặp lại và khác hồ sơ đang đối chiếu.
      if (references.length >= 2 && new Set(references).size === 1 && references[0] !== expectedNumber)
        report.sourceContractsToReview.push({
          ...contract,
          expectedNumber,
          printedNumber: references[0],
          reason: "differentContractReference"
        });
    }
    const pages = new Map(manifest.pages.map((page, i) => [Number(page.pageNum) || i + 1, page]));
    const pageLayouts = new Map();
    const readPage = (number) => {
      if (pageLayouts.has(number)) return pageLayouts.get(number);
      const page = pages.get(number);
      if (number < start || !Array.isArray(page?.textItems) || !page.textItems.length) return null;
      const width = Number(page.width) || 595;
      const height = Number(page.height) || 842;
      const tokens = readPageTokens(page);
      const lines = parser
        .groupItemsIntoHorizontalLines_Viewer_(tokens)
        .map((line) => ({ line, cells: readCells(line) }));
      const headers = readTableHeaders(lines, width, parser);
      const table = headers && readTableColumnBounds(headers, width, parser);
      const result = { number, width, height, rotation: Number(page.rotation) || 0, tokens, lines, headers, table };
      pageLayouts.set(number, result);
      return result;
    };
    let previousTable = null;
    for (let number = start; number <= pageCount; number++) {
      report.summary.pages++;
      const page = pages.get(number);
      const ref = {
        ...contract,
        page: number,
        pdfPage: Number(page?.pdfPageNum) || number,
        pageWidth: Number(page?.width) || 595,
        pageHeight: Number(page?.height) || 842
      };
      if (!Array.isArray(page?.textItems) || !page.textItems.length) {
        report.pagesToReview.push({ ...ref, reason: "missingOcrText" });
        report.tablePagesToReview.push({ ...ref, reason: "missingOcrText" });
        previousTable = null;
        continue;
      }
      const pageRows = rows.filter((row) => row.page === number);
      const verified = parser.getPl01RowsWithUnit_Viewer_(pageRows).filter((row) => row.verified);
      const proofs = [];
      const { pageWidth } = ref;
      const current = readPage(number);
      const { tokens, lines, headers: priceColumn } = current;
      if (priceColumn) report.summary.pagesWithPriceColumn++;
      let table = current.table;
      let tableRows = table ? readAnchoredTableRows(lines, table, parser) : [];
      let printedGrid = null;
      if (!table) {
        const adjacent = readWithAdjacentLayout(current, [previousTable, readPage(number + 1)], verified);
        if (adjacent) {
          table = adjacent.table;
          tableRows = adjacent.rows;
          report.summary.pagesRecoveredFromAdjacentLayout++;
          report.tablePagesRecoveredFromAdjacentLayout.push({
            ...ref,
            fromPage: adjacent.from,
            matchedRows: adjacent.corroborated
          });
        }
      }
      if (!table) {
        const grids = reviewedGrids?.[number] ?? page.priceGrids;
        const detected =
          current.rotation || !Array.isArray(grids)
            ? []
            : grids.slice(0, 8).flatMap((grid) => {
                const layout = parser.readPl01PhysicalGrid_Viewer_(current.tokens, grid, current.width, current.height);
                return layout
                  ? [
                      {
                        drift: grid.columnDrift,
                        originY: grid.originY,
                        bounds: {
                          ...layout.bounds,
                          quantity: layout.bounds.qty
                        },
                        firstDataLine: 0,
                        headerAgreement: true,
                        physicalRows: {
                          originX: grid.originX,
                          drift: grid.rowDrift,
                          edges: grid.rows.filter((edge) => edge >= layout.headerBottom)
                        }
                      }
                    ]
                  : [];
              });
        const layouts = [tablePages?.[number], ...detected];
        printedGrid = layouts
          .map((layout) => readWithPrintedGrid(current, layout, verified))
          .filter(Boolean)
          .sort((a, b) => b.matchedRows - a.matchedRows)[0];
        if (printedGrid) {
          table = printedGrid.table;
          tableRows = printedGrid.rows;
          report.summary.pagesRecoveredFromPrintedGrid++;
          report.tablePagesRecoveredFromPrintedGrid.push({
            ...ref,
            matchedRows: printedGrid.matchedRows,
            checkedRows: tableRows.length
          });
        }
      }
      if (table) {
        report.summary.pagesWithTableColumns++;
        auditTableRows(tableRows, verified, ref);
        // Bố cục theo lưới đã hiệu chỉnh độ nghiêng của trang, không truyền sang trang khác.
        previousTable = printedGrid ? null : { ...current, table };
      } else {
        previousTable = null;
      }
      const units = lines.flatMap(({ line, cells }) =>
        cells.flatMap((cell) => {
          if (cell.x < pageWidth * 0.2 || cell.x > pageWidth * 0.75 || !/\p{L}/u.test(cell.text)) return [];
          const unit = parser.normalizePl01PriceUnit_Viewer_(cell.text, cell.tokens);
          return parser.isSupportedPl01PriceUnit_Viewer_(unit) ? [{ cell, unit, line }] : [];
        })
      );
      const unitRows = new Set(units.map(({ line }) => line)).size;
      for (const { line, cells } of lines) {
        const evidence = findPriceProof(line, cells, units, pageWidth, parser);
        if (evidence) proofs.push(evidence);
      }
      report.summary.rawProofs += proofs.length;

      if (!table) {
        const classification = tablePages?.[number]?.observation;
        if (
          classification?.type === "noPricedTable" &&
          classification.pdfPage === ref.pdfPage &&
          !priceColumn &&
          !verified.length &&
          !proofs.length
        ) {
          report.summary.pagesWithoutPricedTable++;
          report.tablePagesWithoutPricedRows.push({ ...ref, reason: "noPricedTableConfirmedOnPdf" });
        } else {
          report.tablePagesToReview.push({ ...ref, reason: "unresolvedTableColumns" });
        }
      }

      const available = new Map();
      for (const row of verified) {
        const key = priceKey(row);
        if (!available.has(key)) available.set(key, []);
        available.get(key).push(row);
      }
      const unmatched = [];
      for (const proof of proofs) {
        const candidates = available.get(priceKey(proof));
        const match = candidates?.findIndex((row) => similarName(row.name, proof.name)) ?? -1;
        if (match < 0) unmatched.push(proof);
        else {
          candidates.splice(match, 1);
          report.summary.matchedProofs++;
        }
      }
      const missing = [];
      for (const proof of unmatched) {
        const indexed = available.get(priceKey(proof))?.shift();
        if (indexed) report.namesToReview.push({ ...ref, ...proof, indexedName: indexed.name });
        else {
          missing.push(proof);
          if (
            priceColumn &&
            Math.abs(proof.box.priceX - priceColumn.price) <= priceColumn.tolerance &&
            Math.abs(proof.box.totalX - priceColumn.total) <= priceColumn.tolerance
          ) {
            report.missingFromPriceIndex.push({ ...ref, ...proof });
          } else {
            report.priceColumnsToReview.push({ ...ref, ...proof });
          }
        }
      }

      const pending = new Set();
      for (const row of pageRows) {
        if (row.verified || !(row.amount > 0)) continue;
        const key = priceKey(row);
        const label = JSON.stringify([key, normalizeName(row.name)]);
        if (pending.has(label) || verified.some((item) => priceKey(item) === key && similarName(item.name, row.name)))
          continue;
        pending.add(label);
        if (missing.some((item) => priceKey(item) === key && similarName(item.name, row.name))) continue;
        const unit = String(row.unit ?? "").trim();
        let reason = "unverifiedPrice";
        if (!unit) {
          reason = "missingUnit";
          report.summary.missingUnits++;
        } else if (!parser.isSupportedPl01PriceUnit_Viewer_(unit)) {
          reason = "unrecognizedUnit";
          report.summary.unrecognizedUnits++;
        }
        const destination = reason === "unverifiedPrice" ? report.unverifiedPrices : report.rowsWithoutComparableUnit;
        destination.push({
          ...ref,
          name: row.name,
          workContent: row.workContent,
          unit,
          amount: row.amount,
          reason,
          ...(row.reviewBox ? { reviewBox: row.reviewBox } : {})
        });
      }

      if (!verified.length && !proofs.length) {
        report.pagesToReview.push({
          ...ref,
          reason: !tokens.length ? "missingOcrText" : unitRows ? "noReconciledPrice" : "noUnitEvidence",
          unitRows
        });
      }
    }
  }

  return { auditManifest, report };
}

module.exports = { createPl01PriceAudit };
