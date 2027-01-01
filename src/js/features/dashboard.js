// Overview, project dashboard and shared metric cards.
// Classic script: inline event handlers and existing shared bindings remain compatible.

function metricCard(label,value,icon,tone="",note="") {
  return `<div class="metric-card ${tone}"><div class="metric-top"><span>${label}</span><span class="metric-icon">${rkIcon(icon)}</span></div><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}</div>`;
}

function projectDashboardView() {
  const projects = acctsM().map((a) => {
    const tx = S.tx.filter((t) => t.acc === a.id && t.status !== "pending");
    const inc = sumT(tx, "in"),
      out = sumT(tx, "out");
    const bills = S.bills.filter((b) => b.proj === a.id);
    const paid = S.tx
      .filter(
        (t) =>
          t.acc === a.id &&
          t.party &&
          t.type === "out" &&
          t.status !== "pending",
      )
      .reduce((n, t) => n + t.amt, 0);
    const outstanding = Math.max(
      0,
      bills.reduce((n, b) => n + b.amt, 0) - paid,
    );
    return {
      id: a.id,
      name: a.name,
      inc,
      out,
      balance: inc - out,
      outstanding,
      count: tx.length,
    };
  });
  const totals = projects.reduce(
    (z, p) => ({
      inc: z.inc + p.inc,
      out: z.out + p.out,
      balance: z.balance + p.balance,
      outstanding: z.outstanding + p.outstanding,
    }),
    { inc: 0, out: 0, balance: 0, outstanding: 0 },
  );
  return `<div class="report-grid"><div class="kpi"><span>Projects</span><b>${projects.length}</b></div><div class="kpi"><span>Total Cash In</span><b class="in">${money(totals.inc)}</b></div><div class="kpi"><span>Total Cash Out</span><b class="out">${money(totals.out)}</b></div>${canSee("vendors") ? `<div class="kpi"><span>Vendor outstanding*</span><b>${money(totals.outstanding)}</b></div>` : ""}</div>
  <div class="card sum"><div class="mute">Net project cash balance</div><div class="big">${money(totals.balance)}</div><div class="mute">Approved transactions only</div></div>
  <div class="section-toolbar"><div><h2>Project-wise summary</h2><p class="mute">Approved cash flow${canSee("vendors") ? " and estimated vendor balances" : ""}</p></div>${canSee("reports") ? `<button class="btn ghost" onclick="go('reports')">Open reports</button>` : ""}</div>
  <div class="project-summary-grid">${projects.length ? projects.map((p) => `<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.inc)} In</span><span class="out">${money(p.out)} Out</span></div><div class="row mute"><span>${p.count} approved entries</span>${canSee("vendors") ? `<span>Vendor due ${money(p.outstanding)}</span>` : ""}</div><div class="acts"><button class="btn ghost" onclick="navigateProject('${p.id}')">Open project</button></div></div>`).join("") : '<div class="empty">No projects available yet.</div>'}</div>
  ${canSee("vendors") ? `<div class="mute" style="margin:10px 2px">*Vendor outstanding is calculated from recorded vendor bills less recorded payments. It is a simple ledger estimate, not a verified supplier statement.</div>` : ""}`;
}

function homeView() {
  const projects = acctsM();
  const ids = new Set(projects.map(a=>a.id));
  const all = S.tx.filter(t=>ids.has(t.acc));
  const rows = all.filter(t=>t.status !== "pending");
  const i = sumT(rows,"in"), o = sumT(rows,"out");
  const recent = [...all].sort((a,b)=>(dateKey(b.date)+(b.time||"")).localeCompare(dateKey(a.date)+(a.time||""))).slice(0,6);
  const pending = visiblePending();
  const projectList = projects.map(a=> {
    const l = rows.filter(t=>t.acc===a.id), inc=sumT(l,"in"), out=sumT(l,"out");
    return {a,inc,out,count:l.length};
  }).sort((a,b)=>b.out-a.out);
  const date = new Date().toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric"});
  return `<div class="dashboard-intro"><div><h2>Financial overview</h2><p class="mute">${esc(date)} · Approved entries across your projects</p></div><div class="intro-actions">${canSee("reports") ? `<button class="btn ghost" onclick="dataSheet()">${rkIcon("Download")} Export</button>` : ""}<button class="btn" onclick="chooseEntryProject()">${rkIcon("Plus")} New entry</button></div></div>
    <div class="metrics-grid">${metricCard("Net cash balance",money(i-o),"Wallet","balance","All-time approved balance")}${metricCard("Cash in",money(i),"ArrowDownLeft","positive","Approved receipts")}${metricCard("Cash out",money(o),"ArrowUpRight","negative","Approved payments")}${metricCard("Pending approvals",String(pending),"ClipboardCheck","attention",pending ? "Awaiting review" : "No pending items")}</div>
    <div class="analytics-grid">
      <section class="panel"><div class="panel-heading"><div><h2>Cash flow</h2><p class="mute">Approved entries · Last 6 months</p></div><div class="chart-legend"><span><i class="legend-in"></i> Cash in</span><span><i class="legend-out"></i> Cash out</span></div></div><div class="chart-host" id="rk-cash-chart" aria-label="Monthly cash in and cash out chart"></div></section>
      <section class="panel"><div class="panel-heading"><div><h2>Expense breakdown</h2><p class="mute">All-time approved expenses</p></div></div><div class="chart-host" id="rk-expense-chart" aria-label="Expense breakdown by category"></div></section>
    </div>
    <div class="dashboard-lower"><section class="panel"><div class="panel-heading"><div><h2>Recent payments</h2><p class="mute">Latest accessible entries</p></div>${canSee("payments") ? `<button class="link" onclick="go('hist')">View all ${rkIcon("ArrowRight")}</button>` : ""}</div>
    <div class="recent-list">${recent.length ? recent.map(t=>`<button class="recent-row" onclick="navigateProject('${t.acc}')"><span class="recent-icon ${t.type==='in'?'positive':'negative'}">${rkIcon(t.type==="in"?"ArrowDownLeft":"ArrowUpRight")}</span><span class="recent-description"><b>${esc(t.note || t.cat || (t.type === "in" ? "Cash in":"Cash out"))}</b><small>${esc(projects.find(a=>a.id===t.acc)?.name || "")} · ${esc(dateKey(t.date)?fmtD(dateKey(t.date)):"Undated")}${t.status==="pending"?" · Pending":""}</small></span><strong class="${t.type}">${t.type==="in"?"+":"−"}${money(t.amt)}</strong></button>`).join("") : '<div class="empty">No payments recorded yet.</div>'}</div></section>
    <section class="panel"><div class="panel-heading"><div><h2>Projects</h2><p class="mute">${projects.length} accessible projects</p></div><button class="link" onclick="go('acc')">View all ${rkIcon("ArrowRight")}</button></div>
    <div class="project-preview">${projectList.length ? projectList.slice(0,5).map(({a,inc,out,count})=>`<button class="project-preview-row" onclick="navigateProject('${a.id}')"><div class="row"><span class="project-name">${rkIcon("Building2")}<b>${esc(a.name)}</b></span><strong>${money(inc-out)}</strong></div><div class="row mute"><span>${count} approved entries</span><span>${money(out)} spent</span></div><div class="cash-mix" title="Cash in and cash out proportions"><i style="width:${inc+out?inc/(inc+out)*100:0}%"></i><i style="width:${inc+out?out/(inc+out)*100:0}%"></i></div></button>`).join("") : '<div class="empty">No projects available.</div>'}</div></section></div>
    <section class="panel quick-panel"><div class="panel-heading"><h2>Site operations</h2></div><div class="quick-grid">${[["party","Vendors","Handshake"],["lab","Labour attendance","HardHat"],["mat","Material stock","Package"],["req","Approvals","ClipboardCheck"],["reports","Financial reports","ChartNoAxesCombined"]].filter(([id])=>canOpen(id)).map(([id,label,icon])=>`<button onclick="go('${id}')">${rkIcon(icon)}<span>${label}</span>${rkIcon("ChevronRight")}</button>`).join("")}</div></section>`;
}
