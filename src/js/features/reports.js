// Financial reports and existing Excel / CSV export.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function downloadBlob(filename, content, type) {
  const blob = new Blob([content], { type }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function csvCell(v) {
  const s = String(v ?? "");
  return '"' + s.replace(/"/g, '""') + '"';
}

function downloadCSV(filename, rows) {
  downloadBlob(
    filename,
    "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
}

function spreadsheetXML(rows) {
  const xml = (v) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Cash Book"><Table>${rows.map((r, i) => "<Row>" + r.map((v) => `<Cell><Data ss:Type="${typeof v === "number" ? "Number" : "String"}">${xml(v)}</Data></Cell>`).join("") + "</Row>").join("")}</Table></Worksheet></Workbook>`;
}

function exportDataRows() {
  const L = { site: "Project / site", person: "Other" };
  return [
    [
      "Project / account",
      "Account type",
      "Date",
      "Time",
      "Direction",
      "Amount",
      "Category",
      "Note",
      "Party",
      "Payment mode",
      "Source",
      "Added by",
      "Status",
    ],
    ...S.tx
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .filter(
        (t) =>
          canAccessProject(t.acc) ||
          S.role === "admin" ||
          S.role === "accountant",
      )
      .map((t) => {
        const a = S.accounts.find((x) => x.id === t.acc) || {};
        return [
          a.name || "",
          L[a.kind] || "Project / site",
          t.date || "",
          t.time || "",
          t.type === "in" ? "In" : "Out",
          Number(t.amt) || 0,
          t.cat || "",
          t.note || "",
          payee(t)?.name || "",
          t.mode || "",
          srcName(t.src) || "",
          t.by || "",
          t.status || "ok",
        ];
      }),
  ];
}

function dataSheet() {
  openSheet(
    `<h2 style="margin-top:0">Export to Excel</h2><button class="btn" style="width:100%" onclick="dl('xls')">Download Excel file (.xls)</button><button class="btn ghost" style="width:100%;margin-top:8px" onclick="dl('csv')">Download CSV</button><div class="mute" id="dlmsg" style="margin-top:8px">Includes every entry you can see.</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button></div>`,
    null,
  );
}

function dl(kind) {
  const rows = exportDataRows();
  if (kind === "csv") downloadCSV("cash-book.csv", rows);
  else
    downloadBlob(
      "cash-book.xls",
      spreadsheetXML(rows),
      "application/vnd.ms-excel;charset=utf-8",
    );
  const m = $("dlmsg");
  if (m) m.textContent = "Export prepared on this device.";
}

let reportRange = "month";

function reportRows() {
  const now = today(),
    from =
      reportRange === "all"
        ? "0000-01-01"
        : reportRange === "year"
          ? now.slice(0, 4) + "-01-01"
          : reportRange === "week"
            ? (() => {
                const d = new Date();
                d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
                return ymd(d);
              })()
            : now.slice(0, 8) + "01";
  return S.tx.filter(
    (t) =>
      inMode(t.acc) &&
      t.status !== "pending" &&
      t.date >= from &&
      t.date <= now,
  );
}

function reportView() {
  const l = reportRows(),
    inc = sumT(l, "in"),
    out = sumT(l, "out"),
    projects = acctsM()
      .map((a) => {
        const rows = l.filter((t) => t.acc === a.id);
        return {
          name: a.name,
          in: sumT(rows, "in"),
          out: sumT(rows, "out"),
          balance: sumT(rows, "in") - sumT(rows, "out"),
          count: rows.length,
        };
      })
      .filter((x) => x.count || x.in || x.out)
      .sort((a, b) => b.out - a.out);
  const cats = {};
  l.filter((t) => t.type === "out").forEach((t) => {
    const k = t.cat || "Uncategorised";
    cats[k] = (cats[k] || 0) + t.amt;
  });
  const max = Math.max(1, ...Object.values(cats));
  return `<div class="card"><div class="row"><div><b>Financial overview</b><div class="mute">Approved entries only · ${l.length} transactions</div></div><select style="width:auto;min-width:110px" onchange="reportRange=this.value;render()"><option value="week" ${reportRange === "week" ? "selected" : ""}>This week</option><option value="month" ${reportRange === "month" ? "selected" : ""}>This month</option><option value="year" ${reportRange === "year" ? "selected" : ""}>This year</option><option value="all" ${reportRange === "all" ? "selected" : ""}>All time</option></select></div></div>
  <div class="report-grid"><div class="kpi"><span>Money in</span><b class="in">${money(inc)}</b></div><div class="kpi"><span>Money out</span><b class="out">${money(out)}</b></div><div class="kpi"><span>Net cash flow</span><b>${money(inc - out)}</b></div><div class="kpi"><span>Transactions</span><b>${l.length}</b></div></div>
  <div class="analytics-grid report-charts"><section class="panel"><div class="panel-heading"><div><h2>Project cash flow</h2><p class="mute">Income and expenditure for selected period</p></div><div class="chart-legend"><span><i class="legend-in"></i> Cash in</span><span><i class="legend-out"></i> Cash out</span></div></div><div id="rk-project-chart" class="chart-host" aria-label="Project income and expenditure chart"></div></section><section class="panel"><div class="panel-heading"><div><h2>Expense distribution</h2><p class="mute">By recorded category</p></div></div><div id="rk-report-expense" class="chart-host" aria-label="Expense category chart"></div></section></div><h2>Project performance</h2>${projects.length ? projects.map((p) => `<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.in)} in</span><span class="out">${money(p.out)} out</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(0, Math.min(100, (p.out / Math.max(1, ...projects.map((x) => x.out))) * 100))}%"></div></div></div>`).join("") : '<div class="empty">No approved transactions in this period.</div>'}
  <h2>Expense categories</h2>${
    Object.keys(cats).length
      ? Object.entries(cats)
          .sort((a, b) => b[1] - a[1])
          .map(
            ([k, v]) =>
              `<div class="card"><div class="row"><b>${esc(k)}</b><b>${money(v)}</b></div><div class="bar-track"><div class="bar-fill" style="width:${(v / max) * 100}%"></div></div></div>`,
          )
          .join("")
      : '<div class="empty">No expense categories yet.</div>'
  }
  <div class="acts"><button class="btn ghost" style="flex:1" onclick="downloadReport()">Export Excel / CSV</button><button class="btn" style="flex:1" onclick="printProgressReport()">Print / Save PDF</button></div>`;
}

function printProgressReport() {
  const rows = reportRows(),
    inc = sumT(rows, "in"),
    out = sumT(rows, "out");
  const projects = acctsM().map((a) => {
    const tx = rows.filter((t) => t.acc === a.id),
      bills = S.bills.filter((b) => b.proj === a.id);
    const paid = S.tx
      .filter(
        (t) =>
          t.acc === a.id &&
          t.party &&
          t.type === "out" &&
          t.status !== "pending",
      )
      .reduce((n, t) => n + t.amt, 0);
    return {
      name: a.name,
      inc: sumT(tx, "in"),
      out: sumT(tx, "out"),
      balance: sumT(tx, "in") - sumT(tx, "out"),
      due: Math.max(0, bills.reduce((n, b) => n + b.amt, 0) - paid),
      count: tx.length,
    };
  });
  const vendors = S.parties
    .map((p) => ({
      name: p.name,
      type: p.type,
      billed: ptBill(p.id),
      paid: ptPaid(p.id),
      due: ptBill(p.id) - ptPaid(p.id),
    }))
    .filter((p) => p.billed || p.paid);
  const mats = S.mats
    .map((m) => {
      const k = matStock(m.id);
      return {
        name: m.name,
        unit: m.unit,
        received: k.r,
        used: k.u,
        stock: k.r - k.u,
      };
    })
    .filter((m) => m.received || m.used);
  const present = Object.values(S.att).reduce(
    (n, d) =>
      n + Object.values(d || {}).filter((v) => v === "P").length,
    0,
  );
  const escH = (x) =>
    String(x ?? "").replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
    );
  const table = (heads, body) =>
    `<table><thead><tr>${heads.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${body || `<tr><td colspan="${heads.length}">No records</td></tr>`}</tbody></table>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Project Progress Report</title><style>
  *{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#17232d;margin:24px}h1{margin:0;color:#176b52}h2{font-size:17px;margin:24px 0 8px;border-bottom:2px solid #dce8e2;padding-bottom:6px}.sub{color:#667784;margin:6px 0 18px}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.k{border:1px solid #dce4ea;border-radius:8px;padding:10px}.k span{display:block;color:#667784;font-size:12px}.k b{font-size:17px}table{width:100%;border-collapse:collapse;margin:8px 0 18px}th,td{border:1px solid #dce4ea;padding:8px;text-align:left}th{background:#e8f2ee}td.num{text-align:right;white-space:nowrap}.foot{margin-top:25px;color:#667784;font-size:11px}@media print{body{margin:12mm}button{display:none}}
  </style></head><body onload="setTimeout(()=>window.print(),350)"><h1>${escH(S.bizName)}</h1><div class="sub">Project Progress & Financial Report · Generated ${new Date().toLocaleString("en-IN")} · Period: ${escH(reportRange)}</div>
  <div class="kpis"><div class="k"><span>Total Cash In</span><b>${money(inc)}</b></div><div class="k"><span>Total Cash Out</span><b>${money(out)}</b></div><div class="k"><span>Net Cash Flow</span><b>${money(inc - out)}</b></div></div>
  <h2>Project-wise financial summary</h2>${table(["Project", "Cash In", "Cash Out", "Balance", "Entries"], projects.map((p) => `<tr><td>${escH(p.name)}</td><td class="num">${money(p.inc)}</td><td class="num">${money(p.out)}</td><td class="num">${money(p.balance)}</td><td>${p.count}</td></tr>`).join(""))}
  ${!canSee("vendors") || !seesAllEntries() ? "" : `<h2>Vendor balances</h2>${table(["Vendor", "Type", "Billed", "Paid", "Outstanding"], vendors.map((v) => `<tr><td>${escH(v.name)}</td><td>${escH(v.type)}</td><td class="num">${money(v.billed)}</td><td class="num">${money(v.paid)}</td><td class="num">${money(v.due)}</td></tr>`).join(""))}`}
  ${!canSee("materials") ? "" : `<h2>Material stock snapshot</h2>${table(["Material", "Received", "Used", "Available"], mats.map((m) => `<tr><td>${escH(m.name)}</td><td>${nf(m.received)} ${escH(m.unit)}</td><td>${nf(m.used)} ${escH(m.unit)}</td><td>${nf(m.stock)} ${escH(m.unit)}</td></tr>`).join(""))}`}
  ${!canSee("labour") ? "" : `<h2>Labour attendance snapshot</h2><p>Full-day marks recorded: <b>${present}</b>. This is a count of attendance marks across saved dates, not a unique worker count.</p>`}
  <div class="foot">This report is generated from records currently saved in this app. Vendor outstanding is calculated from bills less payments and should be reconciled with supplier statements.</div></body></html>`;
  const w = window.open("", "_blank");
  if (!w) {
    toast("Allow pop-ups to print or save the PDF.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

function downloadReport() {
  const l = reportRows(),
    rows = [
      [
        "Project",
        "Date",
        "Time",
        "Type",
        "Amount",
        "Category",
        "Note",
        "Party",
        "Payment mode",
        "Added by",
      ],
      ...l.map((t) => [
        (S.accounts.find((a) => a.id === t.acc) || {}).name || "",
        t.date,
        t.time || "",
        t.type === "in" ? "In" : "Out",
        t.amt,
        t.cat || "",
        t.note || "",
        payee(t)?.name || "",
        t.mode || "",
        t.by || "",
      ]),
    ];
  downloadCSV("cash-book-report.csv", rows);
}
