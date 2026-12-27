// Presentation-only enhancements. Business rules, session and network requests stay in the classic scripts.
import { init, use } from "echarts/core";
import { BarChart, PieChart } from "echarts/charts";
import { GridComponent, TooltipComponent, LegendComponent, AriaComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { TabulatorFull as Tabulator } from "tabulator-tables";
import TomSelect from "tom-select";
import { Activity, ArrowDownLeft, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, Building2, Calculator, ChartColumn, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardCheck, Download, Handshake, HardHat, History, LayoutDashboard, LogOut, Menu, Moon, Package, Plus, Settings, Sun, Users, Wallet } from "lucide-static";
import "tabulator-tables/dist/css/tabulator.min.css";
import "tom-select/dist/css/tom-select.css";
import "../css/redesign.css";

use([BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent, AriaComponent, CanvasRenderer]);
const icons = { Activity, ArrowDownLeft, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, Building2, Calculator, ChartColumn, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardCheck, Download, Handshake, HardHat, History, LayoutDashboard, LogOut, Menu, Moon, Package, Plus, Settings, Sun, Users, Wallet };
function fillIcons(root = document) {
  root.querySelectorAll("[data-rk-icon]").forEach(el => {
    const icon = icons[el.dataset.rkIcon];
    if (typeof icon === "string" && el.innerHTML !== icon) el.innerHTML = icon;
  });
}
let charts = [], table = null, selectInstances = [];
let resizeObserver = null;
const desktop = matchMedia("(min-width: 900px)");
const color = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const approved = () => S.tx.filter(t => canAccessProject(t.acc) && t.status !== "pending");
const categoryTotals = rows => {
  const items = new Map();
  for (const t of rows) if (t.type === "out") {
    const label = t.cat || "Uncategorised";
    items.set(label, (items.get(label) || 0) + Number(t.amt || 0));
  }
  return [...items].sort((a,b)=>b[1]-a[1]).map(([name,value])=>({name,value}));
};
const axisMoney = value => new Intl.NumberFormat("en-IN", {notation:"compact", maximumFractionDigits:1}).format(value);
function chart(id, option, hasData = true) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!hasData) {
    el.innerHTML = '<div class="chart-empty"><span class="rk-icon" data-rk-icon="ChartColumn"></span><span>No recorded data for this chart.</span></div>';
    fillIcons(el);
    return;
  }
  try {
    const instance = init(el, null, { renderer: "canvas" });
    instance.setOption({
      animationDuration: 350,
      textStyle: { color:color("--mute"), fontFamily:"Inter, system-ui, sans-serif", fontSize:12 },
      aria: { enabled:true },
      ...option
    });
    charts.push(instance);
    resizeObserver?.observe(el);
  } catch (e) {
    console.warn("Chart unavailable",e);
    el.textContent = "Chart unavailable. Financial totals are shown elsewhere on this page.";
  }
}
function barChart(id, categories, income, expenses, horizontal = false) {
  const categoryAxis = { type:"category", data:categories, axisLine:{show:false}, axisTick:{show:false}, axisLabel:{color:color("--mute"), interval:0, hideOverlap:horizontal, fontSize:innerWidth<640?10:12, formatter:horizontal?undefined:(name=>innerWidth<640?name.split(" ")[0]:name), width:horizontal?110:undefined, overflow:horizontal?"truncate":undefined} };
  const valueAxis = {type:"value", axisLabel:{color:color("--mute"), formatter:axisMoney}, splitLine:{lineStyle:{color:color("--line"), type:"dashed"}}};
  chart(id, {
    grid:{left:horizontal?8:10,right:12,top:18,bottom:8,containLabel:true},
    tooltip:{trigger:"axis",axisPointer:{type:"shadow"},valueFormatter:value=>money(value),confine:true,renderMode:"richText"},
    xAxis:horizontal?valueAxis:categoryAxis,
    yAxis:horizontal?{...categoryAxis,inverse:true}:valueAxis,
    series:[
      {name:"Cash in",type:"bar",data:income,barMaxWidth:26,itemStyle:{color:color("--chart-in"),borderRadius:horizontal?[0,5,5,0]:[5,5,0,0]}},
      {name:"Cash out",type:"bar",data:expenses,barMaxWidth:26,itemStyle:{color:color("--chart-out"),borderRadius:horizontal?[0,5,5,0]:[5,5,0,0]}}
    ]
  },income.some(v=>v!==0)||expenses.some(v=>v!==0));
}
function expenseChart(id, rows) {
  const totals=categoryTotals(rows);
  // Limit legend length, grouping remaining categories without losing their amount.
  const shown=totals.length>5?[...totals.slice(0,5),{name:"Other categories",value:totals.slice(5).reduce((n,x)=>n+x.value,0)}]:totals;
  chart(id,{
    color:[color("--chart-in"),"#6485ad","#ba8d43","#a18aca","#d47a71","#8f9baa"],
    tooltip:{trigger:"item",valueFormatter:value=>money(value),confine:true,renderMode:"richText"},
    legend:{bottom:0,left:"center",type:"scroll",textStyle:{color:color("--mute")},itemWidth:9,itemHeight:9,formatter:name=>name.length>20?name.slice(0,19)+"…":name},
    series:[{name:"Expenses",type:"pie",radius:["47%","72%"],center:["50%","43%"],data:shown,label:{show:false},labelLine:{show:false},itemStyle:{borderColor:color("--card"),borderWidth:3,borderRadius:4}}]
  }, shown.some(x=>x.value>0));
}
function enhanceCharts() {
  if (!document.querySelector(".chart-host")) return;
  resizeObserver = new ResizeObserver(()=>charts.forEach(c=>!c.isDisposed()&&c.resize()));
  if (V.tab === "home") {
    const rows=approved(), months=[];
    const now=new Date();
    for(let n=5;n>=0;n--) {
      const d=new Date(now.getFullYear(),now.getMonth()-n,1);
      months.push({key:ymd(d).slice(0,7),label:d.toLocaleDateString("en-IN",{month:"short",year:"2-digit"})});
    }
    const monthly=months.map(({key})=>rows.filter(t=>dateKey(t.date).startsWith(key)&&dateKey(t.date)<=today()));
    barChart("rk-cash-chart",months.map(m=>m.label),monthly.map(r=>sumT(r,"in")),monthly.map(r=>sumT(r,"out")));
    expenseChart("rk-expense-chart",rows);
  }
  if (V.tab === "reports") {
    const rows=reportRows(), grouped=acctsM().map(a=>({name:a.name,rows:rows.filter(t=>t.acc===a.id)})).filter(x=>x.rows.length);
    grouped.sort((a,b)=>sumT(b.rows,"out")-sumT(a.rows,"out"));
    const top=grouped.slice(0,7);
    if(grouped.length>7) top.push({name:"Other projects",rows:grouped.slice(7).flatMap(x=>x.rows)});
    barChart("rk-project-chart",top.map(x=>x.name),top.map(x=>sumT(x.rows,"in")),top.map(x=>sumT(x.rows,"out")),true);
    expenseChart("rk-report-expense",rows);
  }
}
function disposeTable() {
  if (table) { table.destroy(); table=null; }
}
function textCell(value, cls) {
  const el=document.createElement("span");
  el.textContent=String(value??"");
  if (cls) el.className=cls;
  return el;
}
function enhanceTable() {
  const host=document.getElementById("rk-ledger");
  const shell=host?.closest(".ledger-shell");
  if (!host || !shell) return;
  disposeTable();
  host.hidden=true;
  shell.classList.remove("table-enhanced");
  const acc=V.tab==="acc"?V.acc:null;
  const rows=filteredTx(acc);
  const updateTotals = entries => updateLedgerTotals(entries);
  updateTotals(rows);
  if (!desktop.matches) return;
  if (!rows.length) return;
  const records=rows.map(t=>({
    transaction:t, date:dateKey(t.date),time:t.time||"",note:t.note||t.cat||(t.type==="in"?"Cash in":"Cash out"),
    project:S.accounts.find(a=>a.id===t.acc)?.name||"",
    category:t.cat||"—",mode:t.mode||"—",amount:(t.type==="in"?1:-1)*Number(t.amt),
    by:t.by||"",status:t.status==="pending"?"Pending":S.reqs.some(r=>r.tx===t.id)?"Change requested":"Approved",
  }));
  host.hidden=false;
  try {
    const instance=new Tabulator(host,{
      data:records,layout:"fitColumns",pagination:true,paginationSize:15,paginationSizeSelector:[15,30,60],
      placeholder:"No matching payments",responsiveLayout:"collapse",responsiveLayoutCollapseStartOpen:false,
      paginationCounter:"rows",
      rowFormatter:row=>{
        const toggle=row.getElement().querySelector(".tabulator-responsive-collapse-toggle");
        if (!toggle) return;
        toggle.tabIndex=0;
        toggle.setAttribute("role","button");
        toggle.setAttribute("aria-label","Toggle transaction details");
        toggle.setAttribute("aria-expanded",String(toggle.classList.contains("open")));
        if (!toggle.dataset.accessible) {
          toggle.dataset.accessible="true";
          toggle.addEventListener("click",()=>queueMicrotask(()=>toggle.setAttribute("aria-expanded",String(toggle.classList.contains("open")))),true);
          toggle.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();e.stopPropagation();toggle.click();}});
        }
      },
      columns:[
        {formatter:"responsiveCollapse",width:36,minWidth:36,hozAlign:"center",headerSort:false,resizable:false,responsive:0},
        {title:"Date",field:"date",minWidth:86,responsive:0,formatter:cell=>{const v=cell.getValue(); const el=textCell(v?new Date(v+"T12:00:00").toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"2-digit"}):"Undated","ledger-date"); if(v)el.title=fmtD(v); return el;}},
        {title:"Time",field:"time",minWidth:76,formatter:"plaintext",responsive:3},
        {title:"Description",field:"note",minWidth:122,responsive:0,widthGrow:2,formatter:"plaintext",headerFilter:"input"},
        ...(!acc?[{title:"Project",field:"project",minWidth:115,formatter:"plaintext",headerFilter:"input"}]:[]),
        {title:"Category",field:"category",minWidth:110,formatter:"plaintext",responsive:2},
        {title:"Mode",field:"mode",minWidth:75,formatter:"plaintext",responsive:4},
        {title:"By",field:"by",minWidth:90,formatter:"plaintext",responsive:5},
        {title:"Status",field:"status",minWidth:105,formatter:cell=>textCell(cell.getValue(),"ledger-status "+(cell.getValue()==="Approved"?"approved":"pending"))},
        {title:"Amount",field:"amount",minWidth:108,responsive:0,hozAlign:"right",formatter:cell=>textCell(money(cell.getValue()),cell.getValue()<0?"out ledger-amount":"in ledger-amount")},
        {title:"Actions",field:"transaction",width:140,minWidth:115,responsive:0,headerSort:false,variableHeight:true,formatter:cell=>{
          const t=cell.getValue();
          // Reuse the exact action visibility and approval controls from the legacy card.
          const holder=document.createElement("div");
          holder.innerHTML=txRow(t,!acc);
          const row=holder.querySelector(".tx");
          const actions=document.createElement("div");
          actions.className="ledger-actions";
          const links=row?.querySelector(".tx-action-links");
          if(links) {
            links.removeAttribute("onclick");
            links.className="ledger-action-links";
            actions.append(links);
          }
          if(isAdmin()) {
            const approvedActions=row?.querySelector(".acts");
            if(approvedActions && t.status==="pending") actions.append(approvedActions);
            else if(approvedActions) {
              // Approval details remain available in the dedicated approval screen.
              const button=document.createElement("button");
              button.className="link";button.textContent="Review";
              button.onclick=()=>go("req");
              actions.append(button);
            }
          }
          return actions;
        }}
      ]
    });
    table=instance;
    instance.on("tableBuilt",()=>{ if(table===instance) shell.classList.add("table-enhanced"); });
    instance.on("dataFiltered",(_filters,filtered)=>{ if(table===instance) updateTotals(filtered.map(row=>row.getData().transaction)); });
  } catch(e) {
    console.warn("Table unavailable, using original transaction cards",e);
    host.hidden=true; shell.classList.remove("table-enhanced");
  }
}
function disposeSheet() {
  for(const instance of selectInstances) instance.destroy();
  selectInstances=[];
}
function enhanceSheet() {
  fillIcons(document.getElementById("box"));
  // Only enhance static choice lists that are never reset by application code.
  const candidates=document.querySelectorAll("#box select");
  for(const field of candidates) {
    if(field.tomselect || field.options.length<5 || field.onchange || field.id==="f7pick" || field.id==="f8") continue;
    try { selectInstances.push(new TomSelect(field,{create:false,allowEmptyOption:true,maxOptions:500,dropdownParent:"body",placeholder:"Search options"})); }
    catch(e) { console.warn("Searchable dropdown unavailable",e); }
  }
}
function disposeView() {
  resizeObserver?.disconnect(); resizeObserver=null;
  for(const c of charts) c.dispose();
  charts=[];
  disposeTable();
}
function enhanceView() {
  fillIcons(document);
  enhanceCharts();
  enhanceTable();
  // Fix missing keyboard affordance for legacy clickable cards without altering their actions.
  document.querySelectorAll(".page-view .card[onclick]").forEach(card=>{
    card.tabIndex=0;card.setAttribute("role","button");
    card.addEventListener("keydown",e=>{if(e.target===card && (e.key==="Enter"||e.key===" ")){e.preventDefault();card.click();}});
  });
}
window.RKUI={disposeView,enhanceView,disposeSheet,enhanceSheet,disposeTable,enhanceTable};
desktop.addEventListener("change",enhanceTable);
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"){
    if(!document.getElementById("sheet").hidden) closeSheet();
    else if(document.getElementById("app").classList.contains("nav-open")) toggleNav(false);
  }
});
enhanceView();
