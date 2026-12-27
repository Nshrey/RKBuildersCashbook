// UI smoke test against the Vite production preview. Uses a browser-route mock,
// never live Supabase. Requires Playwright and a Chromium installation:
// npm install --no-save playwright && npx playwright install chromium
// npm run build && npm run preview -- --host 127.0.0.1 --port 4173
// node tools/test-ui.cjs
const { chromium }=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const date=new Date().toISOString().slice(0,10);
const month=(n)=>{const d=new Date(); d.setMonth(d.getMonth()-n,1);return d.toISOString().slice(0,10)};
const sample={
  bizName:"RK Builders",
  accounts:[{id:"p1",name:"Riverside Residency",kind:"site"},{id:"p2",name:"Commercial Complex",kind:"site"},{id:"p3",name:"Westgate Renovation",kind:"site"}],
  sources:[{id:"s1",name:"Client advance"},{id:"s2",name:"Business account"}],
  parties:[{id:"v1",name:"Sundar Building Supplies",type:"Supplier"},{id:"v2",name:"Metro Contractors",type:"Contractor"},{id:"v3",name:"Steelworks",type:"Supplier"},{id:"v4",name:"Ravi Electricals",type:"Contractor"},{id:"v5",name:"Pioneer Concrete",type:"Supplier"}],
  team:[{id:"admin",name:"Shrey Rao",role:"admin",phone:"0000000000",active:true},{id:"staff",name:"Site Staff",role:"staff",phone:"0000000001",active:true,projectIds:["p1"]}],
  bills:[{id:"b1",proj:"p1",party:"v1",amt:35000,note:"Cement",date}],
  rejected:[],reqs:[],labour:[{id:"w1",name:"Arjun",rate:800,active:true},{id:"w2",name:"Ravi",rate:750,active:true}],att:{[date]:{w1:"P",w2:"H"}},
  mats:[{id:"m1",name:"Cement",unit:"bags"},{id:"m2",name:"Steel",unit:"tonnes"}],
  mm:[{id:"mm1",mat:"m1",proj:"p1",kind:"in",qty:100,date,note:"Initial stock",by:"Shrey"},{id:"mm2",mat:"m1",proj:"p1",kind:"out",qty:30,date,note:"Foundation",by:"Shrey"}],
  tx:[...Array.from({length:12},(_,i)=>({id:"t"+i,acc:"p"+(i%3+1),type:i%2?"out":"in",amt:[125000,36500,75000,18000,95000,22000][i%6],date:month(Math.floor(i/2)),time:"10:30",note:["Client advance","Cement purchase","Stage payment","Labour wages","Project receipt","Electrical work"][i%6],cat:i%2?["Material","Labour wages","Suppliers payment"][i%3]:"Client payment",mode:i%2?"UPI":"Bank",party:i%2?"v1":"",src:"s1",by:"Shrey",status:"ok",photo:""})),{id:"pending",acc:"p1",type:"out",amt:1500,date,time:"12:00",note:"Pending delivery",cat:"Material",mode:"Cash",party:"v1",by:"Site Staff",status:"pending",photo:""}]
};
const mock=(role,signed)=>`
const testState=${JSON.stringify(sample)};
let testUser=${JSON.stringify(role)}, loggedIn=${signed};
window.mockWrites=[];
const Storage={
  snapshot:()=>structuredClone(testState),
  myId:()=>testUser,loginState:async()=>loggedIn?"in":"out",login:async()=>{loggedIn=true},refreshLogin:async()=>{},load:async()=>{},
  subscribe:()=>{},onSignedOut:()=>{},onOnlineChange:()=>{},logout:()=>{loggedIn=false},
  newId:()=>crypto.randomUUID(),errorText:e=>e.message,
  addTransaction:async(id,t,approved)=>{mockWrites.push({id,t,approved});testState.tx.push({id,...t,status:approved?"ok":"pending",by:testUser})},
  decideTransaction:async(id,ok)=>{mockWrites.push({id,ok});testState.tx.find(t=>t.id===id).status=ok?"ok":"rejected"},
  setAttendance:async(id,d,mark)=>{(testState.att[d]??={})[id]=mark},
  auditLog:async()=>[]
};`;
(async()=>{
 const browser=await chromium.launch({headless:true, ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const issues=[];
 const capture = (page)=>page.on("pageerror",e=>issues.push(e.message));
 const origin="http://127.0.0.1:4173";
 async function context(role="admin",signed=true,viewport={width:1440,height:900}){
  const c=await browser.newContext({viewport});
  await c.route("**/*",route=>{
   const u=new URL(route.request().url());
   if(u.origin!==origin) return route.abort();
   if(u.pathname.endsWith("/js/storage.js")) return route.fulfill({contentType:"text/javascript",body:mock(role,signed)});
   return route.continue();
  });
  const page=await c.newPage();capture(page);await page.goto(origin);
  await page.waitForFunction(()=>Boolean(window.RKUI));
  await page.locator(signed?".workspace-header":".login").waitFor();
  return {c,page};
 }
 async function go(page,tab){await page.evaluate(tab=>go(tab),tab);await page.waitForTimeout(250);}
 async function screenshot(page,name){if(process.env.RK_SCREENSHOTS) await page.screenshot({path:process.env.RK_SCREENSHOTS+"/"+name+".png",fullPage:true});}
 const {c,page}=await context();
 await page.waitForSelector("#rk-cash-chart canvas");
 assert.equal(await page.locator(".metric-card").count(),4);
 assert.equal(await page.locator(".metric-card.attention strong").textContent(),"1");
 await screenshot(page,"desktop-dark");
 await page.getByRole("button",{name:"Switch colour theme"}).click();
 assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
 await page.waitForSelector("#rk-cash-chart canvas");
 await screenshot(page,"desktop-light");
 await page.getByRole("button",{name:"New entry",exact:true}).click();
 await page.locator("#entryProject").selectOption("p1");
 await page.getByRole("button",{name:"Continue",exact:true}).click();
 await page.waitForSelector("#f2");
 await screenshot(page,"entry-form");
 await page.locator("#f2").fill("250");
 await page.locator("#f3").fill("Mock cash receipt");
 await page.getByRole("button",{name:"Save and exit",exact:true}).click();
 await page.waitForFunction(()=>mockWrites.length===1);
 assert.equal(await page.evaluate(()=>mockWrites[0].t.mode),"Cash");
 assert.equal(await page.evaluate(()=>mockWrites[0].t.acc),"p1");
 assert.equal(await page.evaluate(()=>mockWrites[0].approved),true);
 await go(page,"hist");
 await page.waitForSelector(".table-enhanced .tabulator-row");
 await screenshot(page,"ledger");
 const topRows=await page.locator(".tabulator-row").allTextContents();
 assert.ok(topRows.slice(0,2).some(t=>t.includes("Mock cash receipt")));
 const descriptionFilter=page.locator('.tabulator-col[tabulator-field="note"] input');
 await descriptionFilter.pressSequentially("Mock cash receipt",{delay:12});
 await page.waitForTimeout(700);
 assert.equal(await page.locator(".tabulator-row").count(),1);
 assert.ok((await page.locator("#ledger-totals").innerText()).includes("250.00"));
 await descriptionFilter.fill("");
 await descriptionFilter.dispatchEvent("search");
 await page.waitForTimeout(700);
 await page.locator("#fq").fill("Mock cash receipt");
 await page.waitForTimeout(350);
 assert.equal(await page.locator(".tabulator-row").count(),1);
 await page.locator("#fq").fill("");
 await go(page,"reports");
 await page.waitForSelector("#rk-project-chart canvas");
 await screenshot(page,"reports");
 for(const tab of ["projectdash","acc","src","req","party","lab","mat","team","tools","calc","meas"]){
  await go(page,tab);
  assert.equal(await page.locator(".page-view").getAttribute("data-view"),tab);
 }
 await go(page,"projectdash");
 await page.getByRole("button",{name:"Open project"}).first().click();
 assert.equal(await page.locator(".page-view").getAttribute("data-detail"),"true");
 assert.equal(await page.locator(".ledger-summary").count(),1);
 assert.equal(await page.locator(".page-view > .sum").count(),1);
 assert.equal(await page.evaluate(()=>document.querySelector(".ledger-summary").getBoundingClientRect().top<document.querySelector(".ledger-filters").getBoundingClientRect().top),true);
 assert.equal(await page.locator(".page-view .fab").count(),0);
 assert.equal(await page.getByRole("button",{name:"+ Add entry",exact:true}).count(),1);
 await page.setViewportSize({width:980,height:850});
 await page.waitForTimeout(350);
 await page.waitForSelector(".table-enhanced .tabulator-row");
 const collapsed=page.locator(".tabulator-responsive-collapse").first();
 assert.equal(await collapsed.isVisible(),false);
 const collapseButton=page.locator(".tabulator-responsive-collapse-toggle:visible").first();
 await collapseButton.click();
 assert.equal(await collapsed.isVisible(),true);
 await collapseButton.click();
 assert.equal(await collapsed.isVisible(),false);
 await screenshot(page,"compact-desktop-project");
 await page.setViewportSize({width:1440,height:900});

 await go(page,"req");
 await page.getByRole("button",{name:"Approve",exact:true}).first().click();
 await page.waitForFunction(()=>mockWrites.length===2);
 await c.close();
 const mobile=await context("staff",true,{width:390,height:844});
 await mobile.page.waitForSelector("#rk-cash-chart canvas");
 assert.equal(await mobile.page.locator(".project-preview-row").count(),1);
 assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await screenshot(mobile.page,"mobile");
 await mobile.page.getByRole("button",{name:"More navigation"}).click();
 await mobile.page.locator(".sidebar").getByRole("button",{name:"Materials",exact:true}).click();
 assert.equal(await mobile.page.locator(".page-view").getAttribute("data-view"),"mat");
 assert.equal(await mobile.page.getByRole("button",{name:"+ New material"}).count(),0);
 await go(mobile.page,"hist");
 assert.equal(await mobile.page.locator(".tx-groups").isVisible(),true);
 assert.equal(await mobile.page.locator("#rk-ledger").isVisible(),false);
 await go(mobile.page,"acc");
 assert.equal(await mobile.page.locator(".project-card").count(),1);
 assert.equal(await mobile.page.getByRole("button",{name:"+ New project"}).count(),0);
 await mobile.page.locator(".project-card").first().click();
 assert.equal(await mobile.page.locator(".ledger-summary").count(),1);
 assert.equal(await mobile.page.evaluate(()=>document.querySelector(".ledger-summary").getBoundingClientRect().top<document.querySelector(".ledger-filters").getBoundingClientRect().top),true);
 assert.equal(await mobile.page.evaluate(()=>{const day=document.querySelector(".day-heading").innerText;return !document.querySelector(".compact-tx .tx-meta").innerText.includes(day);}),true);
 assert.equal(await mobile.page.locator(".compact-tx").count()>0,true);
 const actionMenu=mobile.page.locator(".tx-menu").first();
 await actionMenu.locator("summary").click();
 assert.equal(await actionMenu.getByRole("button",{name:"Edit",exact:true}).isVisible(),true);
 assert.equal(await actionMenu.getByRole("button",{name:"Copy",exact:true}).isVisible(),true);
 assert.equal(await actionMenu.getByRole("button",{name:"Delete",exact:true}).isVisible(),true);
 await actionMenu.getByRole("button",{name:"Edit",exact:true}).click();
 await mobile.page.waitForSelector("#f2");
 await mobile.page.evaluate(()=>closeSheet());
 await mobile.page.locator("#fq").fill("Client advance");
 assert.equal(await mobile.page.evaluate(()=>document.querySelector("#ledger-totals").innerText.includes(money(sumT(filteredTx(V.acc),"in")))),true);
 await mobile.page.locator("#fq").fill("");
 await screenshot(mobile.page,"compact-mobile-project");
 assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 await mobile.c.close();
 const login=await context("admin",false);
 await login.page.getByRole("button",{name:"Log in",exact:true}).waitFor();
 await screenshot(login.page,"login");
 await login.c.close();
 await browser.close();
 assert.deepEqual(issues,[]);
 console.log("PASS: production preview; dashboard charts; theme; mock entry; Cash mode; desktop ledger search; reports; navigation; project drill-down; approval; mobile staff access; compact ledger order; hidden desktop details; mobile action menu; login; no browser errors.");
})().catch(e=>{console.error(e);process.exit(1)});
