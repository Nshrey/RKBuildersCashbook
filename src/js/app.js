// Cash Book Pro app logic. Loaded as a classic script (not a module):
// functions stay global because the HTML uses inline onclick handlers.
const KEY='cashbook-v1';
let DL=null;
try{window.claude.use('downloads').then(d=>{DL=d}).catch(()=>{})}catch(e){}
let S={role:'admin',name:'',accounts:[],sources:[],tx:[],reqs:[],log:[],setup:false,theme:'dark',cur:'₹',code:'INR',rates:{},mode:'biz',parties:[],bills:[],labour:[],att:{},team:[],me:'',mats:[],mm:[],bizAuth:null,audit:[],businesses:[],activeBizId:null};
try{const r=localStorage.getItem(KEY);if(r)S=Object.assign(S,JSON.parse(r))}catch(e){}
// Night mode is the default for existing installations until the user explicitly chooses a theme.
if(!S.themeChosen){S.theme='dark';document.documentElement.setAttribute('data-theme','dark')}
let V={tab:'home',acc:null,party:null};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const uid=()=>Math.random().toString(36).slice(2,9);
const money=n=>(n<0?'−':'')+(S.cur||'')+Math.abs(Number(n)||0).toLocaleString(S.code==='INR'?'en-IN':undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const isAdmin=()=>S.role==='admin'||S.role==='accountant';const isOwner=()=>S.role==='admin';const RL={admin:'Admin',accountant:'Accountant',manager:'Manager',staff:'Staff'};const canManage=()=>S.role!=='staff';
function toast(m){const e=$('toast');e.textContent=m;e.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>e.hidden=true,6000)}
window.addEventListener('error',e=>{console.error('Cash Book error',e.error||e.message);const t=$('toast');if(t){t.textContent='Something went wrong. Your saved entries should remain safe; please reopen the app and try again.';t.hidden=false}});
window.addEventListener('unhandledrejection',e=>{console.error('Cash Book async error',e.reason);const t=$('toast');if(t){t.textContent='A background task failed. Please retry; your existing entries have not been intentionally changed.';t.hidden=false}});

const DB_NAME='cashbook-offline-db',DB_STORE='app-state';
let dbPromise=null;
function openDB(){
  if(!('indexedDB' in window))return Promise.resolve(null);
  if(!dbPromise)dbPromise=new Promise(resolve=>{
    const req=indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(DB_STORE))req.result.createObjectStore(DB_STORE)};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve(null);
  });
  return dbPromise;
}
async function persistDB(){
  try{const db=await openDB();if(!db)return;await new Promise((resolve,reject)=>{
    const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).put(JSON.stringify(S),'state');
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });}catch(e){console.warn('IndexedDB save failed',e)}
}
async function hydrateDB(){
  try{const db=await openDB();if(!db)return;const raw=await new Promise(resolve=>{
    const tx=db.transaction(DB_STORE,'readonly'),r=tx.objectStore(DB_STORE).get('state');
    r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>resolve(null);
  });
  if(raw){const stored=JSON.parse(raw);if((stored.updatedAt||0)>(S.updatedAt||0)){S=Object.assign(S,stored);render();}}
  else persistDB();
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
  }catch(e){console.warn('Offline storage restore failed',e)}
}
function save(){
  recordAuditChanges();
  if(S.mode==='me')savePersonalWorkspace();
  saveActiveBusiness();
  S.updatedAt=Date.now();
  try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){toast('Local storage is full. Remove some bill photos or export a backup.')}
  persistDB();render();
}

const bal=a=>S.tx.filter(t=>t.acc===a&&t.status!=='pending').reduce((s,t)=>s+(t.type==='in'?t.amt:-t.amt),0);
const srcName=id=>(S.sources.find(s=>s.id===id)||{}).name;
const kindLabel={site:'Site',personal:'Personal',person:'Person'};

function openSheet(html,onSave){$('box').innerHTML=html;$('sheet').hidden=false;S._cb=onSave}
function closeSheet(){if(AUTH_REQUIRED){toast('Please sign in to continue.');return} $('sheet').hidden=true;$('sheet').classList.remove('full')}
$('sheet').addEventListener('click',e=>{if(e.target.id==='sheet')closeSheet()});
function formSheet(title,fields,saveLabel,cb,extra=''){
  openSheet(`<h2 style="margin-top:0">${title}</h2>${fields}${extra}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="S._cb()">${saveLabel}</button></div>`,cb);
}

function setRole(r){S.role=r;save()}
function openAcc(id){if(!canAccessProject(id))return toast('You are not assigned to this project.');V.acc=id;pushRoute();render();window.scrollTo(0,0)}
function addAcc(){if(!canManage())return toast('Only managers and above can add this.');
  const teamOpts=S.team.filter(m=>m.role!=='admin').map(m=>`<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="newprojmember" value="${m.id}" style="width:auto">${esc(m.name)} <span class="mute">· ${RL[m.role]}</span></label>`).join('');
  formSheet('New project',`<label>Project name</label><input id="f1" placeholder="Enter project name"><label>Type</label><select id="f2">${kindOpts()}</select><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="f3" style="width:auto"> Keep an activity log</label>${S.mode!=='me'?`<h3>Assign team members</h3><div class="mute">Choose who can view and work in this project. A person can be assigned to several projects.</div>${teamOpts||'<div class="mute">Add team members first.</div>'}`:''}`,'Create project',()=>{
    const n=$('f1').value.trim();if(!n)return $('f1').focus();
    const a={id:uid(),name:n,kind:$('f2').value,shared:$('f3').checked};
    S.accounts.push(a);
    const creator=currentMember();if(creator&&creator.role!=='admin'){if(!Array.isArray(creator.projectIds))creator.projectIds=[];creator.projectIds.push(a.id)}
    document.querySelectorAll('.newprojmember:checked').forEach(el=>{const m=S.team.find(x=>x.id===el.value);if(m){if(!Array.isArray(m.projectIds))m.projectIds=[];if(!m.projectIds.includes(a.id))m.projectIds.push(a.id)}});
    closeSheet();save()});
}
function delTx(id){
  const target=S.tx.find(x=>x.id===id);if(target&&!canAccessProject(target.acc))return toast('You are not assigned to this project.');
  openSheet(`<h2 style="margin-top:0">Delete this entry?</h2><div class="mute">${isAdmin()?'This can’t be undone.':'The admin has to approve this before it is removed.'}</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">${isAdmin()?'Delete':'Ask admin'}</button></div>`,()=>{
    const t0=S.tx.find(t=>t.id===id);
    if(isAdmin()){if(t0)logIt(t0.acc,'Deleted',desc(t0));S.tx=S.tx.filter(t=>t.id!==id)}
    else{S.reqs.push({id:uid(),tx:id,action:'delete',by:S.role,who:who(),date:today()});if(t0)logIt(t0.acc,'Asked to delete',desc(t0))}
    closeSheet();save()});
}
function delAcc(id){
  if(!canAccessProject(id))return toast('You are not assigned to this project.');
  if(!isOwner())return openSheet(`<h2 style="margin-top:0">Admin only</h2><div class="mute">Switch to Admin to delete an account.</div><div class="acts"><button class="btn" onclick="closeSheet()">OK</button></div>`);
  openSheet(`<h2 style="margin-top:0">Delete account and all its entries?</h2><div class="mute">This can’t be undone.</div><div class="acts"><button class="btn ghost" onclick="closeSheet()">Keep it</button><button class="btn bad" onclick="S._cb()">Delete</button></div>`,()=>{
    S.accounts=S.accounts.filter(a=>a.id!==id);S.tx=S.tx.filter(t=>t.acc!==id);S.log=S.log.filter(l=>l.acc!==id);S.reqs=S.reqs.filter(r=>S.tx.some(t=>t.id===r.tx));S.bills=S.bills.filter(b=>b.proj!==id);S.mm.forEach(x=>{if(x.proj===id)x.proj=''});S.team.forEach(m=>{if(Array.isArray(m.projectIds))m.projectIds=m.projectIds.filter(pid=>pid!==id)});V.acc=null;closeSheet();save()});
}

function srcView(){
  let h=`<div class="mute" style="margin:6px 0">Where money comes from. Link an entry to a source, or leave it unlinked.</div>`;
  if(!S.sources.length)h+=`<div class="empty">No sources yet.</div>`;
  S.sources.forEach(s=>{
    const l=S.tx.filter(t=>t.src===s.id&&canAccessProject(t.acc));const tot=l.reduce((a,t)=>a+(t.type==='in'?t.amt:-t.amt),0);
    const accs=new Set(l.map(t=>t.acc)).size;
    h+=`<div class="card"><div class="row"><div><b>${esc(s.name)}</b><div class="mute">${l.length} entries in ${accs} account${accs===1?'':'s'}</div></div><div><b>${money(tot)}</b></div></div>${isAdmin()?`<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delSrc('${s.id}')">Remove</button></div>`:''}</div>`});
  h+=`<div style="margin-top:18px"><button class="btn ghost" onclick="backup()">Backup / move to another phone</button></div><div class="mute" style="margin-top:8px">All data stays on this device. Nothing is sent anywhere.</div>`;
  return h+`<button class="btn fab" onclick="addSrc()">+ New source</button>`;
}
function addSrc(){
  if(!canManage())return toast('Only managers and above can add a source.');
  formSheet('New source',`<label>Name</label><input id="f1" placeholder="Salary, Shop sales, Gift…">`,'Add source',()=>{
    const n=$('f1').value.trim();if(!n)return $('f1').focus();S.sources.push({id:uid(),name:n});closeSheet();save()});
}
function delSrc(id){if(!isAdmin())return toast('Only an admin can remove a source.');S.sources=S.sources.filter(s=>s.id!==id);S.tx.forEach(t=>{if(t.src===id)t.src=''});save()}

function reqView0(){
  const visibleReqs=S.reqs.filter(r=>{const t=S.tx.find(x=>x.id===r.tx);return t&&canAccessProject(t.acc)});
  if(!visibleReqs.length)return `<div class="empty">Nothing waiting for approval.<br>Staff changes to existing entries show up here.</div>`;
  let h=isAdmin()?'':`<div class="mute" style="margin:6px 0">Only the admin can approve or decline.</div>`;
  visibleReqs.forEach(r=>{
    const t=S.tx.find(x=>x.id===r.tx);if(!t)return;
    const a=S.accounts.find(x=>x.id===t.acc);
    h+=`<div class="card"><div class="row"><b>${r.action==='delete'?'Delete entry':'Edit entry'}</b><span class="tag">${r.date}</span></div><div class="mute">${esc(a?a.name:'')} · ${esc(t.note||'No note')} · ${t.type==='in'?'+':'−'}${money(t.amt)}</div>${r.action==='edit'?`<div style="margin-top:6px">Change to: ${r.data.type==='in'?'+':'−'}${money(r.data.amt)}${r.data.note?' · '+esc(r.data.note):''} · ${r.data.date}</div>`:''}${isAdmin()?`<div class="acts"><button class="btn ghost sm" onclick="resolve('${r.id}',false)">Decline</button><button class="btn sm" onclick="resolve('${r.id}',true)">Approve</button></div>`:''}</div>`});
  return h;
}
function resolve(id,ok){
  if(!isAdmin())return toast('Only an admin or accountant can approve changes.');
  const r=S.reqs.find(x=>x.id===id);if(!r)return;
  const t=S.tx.find(x=>x.id===r.tx);
  if(t){
    logIt(t.acc,(ok?'Approved ':'Declined ')+(r.action==='delete'?'delete':'edit'),desc(t)+(r.action==='edit'?' → '+desc(r.data):'')+' (asked by '+(r.who||r.by)+')');
    if(ok){if(r.action==='delete')S.tx=S.tx.filter(x=>x.id!==t.id);else Object.assign(t,r.data)}
  }
  S.reqs=S.reqs.filter(x=>x.id!==id);save();
}

const validTx=t=>t&&typeof t==='object'&&t.acc&&['in','out'].includes(t.type)&&Number.isFinite(Number(t.amt))&&Number(t.amt)>=0&&t.date;
const restoreQuestion=d=>d&&d.backupKind==='personal'?'Replace your Personal transactions with this backup? Business data will not be touched.':'Replace all current Cash Book data with this backup? Export a backup of the current data first if you may need it.';
function applyPersonalBackup(d){
  for(const k of ['accounts','sources','tx','reqs','log'])if(d[k]!==undefined&&!Array.isArray(d[k]))throw new Error('Backup data is damaged: '+k+'.');
  const accounts=(d.accounts||[]).filter(a=>a&&a.kind==='personal'),ids=new Set(accounts.map(a=>a.id));
  const tx=(d.tx||[]).filter(t=>t&&ids.has(t.acc));
  if(tx.some(t=>!validTx(t)))throw new Error('Backup contains an invalid transaction. No data was changed.');
  S.personalData={accounts,sources:d.sources||[],tx,reqs:d.reqs||[],log:d.log||[],name:d.personalName||''};
  if(S.mode==='me'){loadPersonalWorkspace();ensurePersonalLedger()}
  S.updatedAt=Date.now();
}
function applyBackupData(d){
  if(d&&d.backupKind==='personal')return applyPersonalBackup(d);
  if(!d||typeof d!=='object'||!Array.isArray(d.accounts)||!Array.isArray(d.tx))throw new Error('This is not a valid Cash Book backup.');
  const arrayKeys=['accounts','sources','tx','reqs','log','parties','bills','labour','team','mats','mm'];
  for(const k of arrayKeys)if(d[k]!==undefined&&!Array.isArray(d[k]))throw new Error('Backup data is damaged: '+k+'.');
  if(d.att!==undefined&&(!d.att||typeof d.att!=='object'||Array.isArray(d.att)))throw new Error('Backup data is damaged: attendance.');
  const next=Object.assign({},S,d);
  arrayKeys.forEach(k=>{next[k]=Array.isArray(d[k])?d[k]:[]});
  next.att=d.att&&typeof d.att==='object'?d.att:{};
  if(next.tx.some(t=>!validTx(t)))throw new Error('Backup contains an invalid transaction. No data was changed.');
  S=next;S.updatedAt=Date.now();
}
// Who may back up what. A full backup holds every business, its team and PINs,
// so it needs a signed-in Admin (S.role alone can be left over from an old session).
// Personal mode needs no login, so it only ever sees Personal data.
const hasBusinesses=()=>!!((S.businesses||[]).length||S.bizAuth);
const canFullBackup=()=>!hasBusinesses()||(S.mode!=='me'&&BIZ_UNLOCKED&&isOwner());
function personalBackupData(){
  const d=S.mode==='me'?makePersonalWorkspaceFromCurrent():(S.personalData||{});
  return {backupFormat:'cashbook-offline',backupKind:'personal',backupVersion:2,backupCreatedAt:new Date().toISOString(),
    personalName:S.personalName||'',cur:S.cur,code:S.code,theme:S.theme,
    accounts:d.accounts||[],sources:d.sources||[],tx:d.tx||[],reqs:d.reqs||[],log:d.log||[]};
}
function backupPayload(){
  if(canFullBackup()){const data=JSON.parse(JSON.stringify(S));delete data._cb;delete data._importRows;delete data._importSheets;
    return Object.assign(data,{backupFormat:'cashbook-offline',backupKind:'full',backupVersion:2,backupCreatedAt:new Date().toISOString()})}
  if(S.mode==='me')return personalBackupData();
  return null;
}
// Restoring a full backup replaces everything; a Personal backup only replaces Personal data.
const canRestore=d=>d&&d.backupKind==='personal'?true:canFullBackup();
function backup(){
  const payload=backupPayload();
  if(!payload)return toast('Only the business Admin, signed in, can open backups.');
  const personal=payload.backupKind==='personal';
  const data=JSON.stringify(payload);
  openSheet(`<h2 style="margin-top:0">${personal?'Personal backup':'Backup / restore'}</h2><div class="mute">${personal?'This backup contains only your Personal transactions. Business data is backed up by the business Admin.':'Keep a copy of this backup somewhere safe. It contains your projects, transactions, team assignments and settings.'}</div><label>Backup JSON</label><textarea id="f1" spellcheck="false">${esc(data)}</textarea><div class="acts"><button class="btn ghost" onclick="downloadBackup();closeSheet()">Download backup</button><button class="btn" onclick="S._cb()">Restore this backup</button></div>`,()=>{
    try{const d=JSON.parse($('f1').value);if(!canRestore(d))return toast('Only the business Admin, signed in, can restore a full backup.');if(!confirm(restoreQuestion(d)))return;applyBackupData(d);closeSheet();save();toast('Backup restored successfully.')}
    catch(e){$('f1').style.borderColor='var(--bad)';toast(e.message||'Could not restore this backup.')}
  });
  $('f1').select();
}

function safeMath(expression){
  const s=String(expression).replace(/,/g,'').replace(/[×]/g,'*').replace(/[÷]/g,'/').replace(/[−]/g,'-').replace(/%/g,'/100').trim();
  if(!s||!/^[0-9+\-*/().\s]+$/.test(s))return NaN;
  let i=0;
  function ws(){while(/\s/.test(s[i]||''))i++}
  function primary(){
    ws();if(s[i]==='+'){i++;return primary()}if(s[i]==='-'){i++;return -primary()}
    if(s[i]==='('){i++;const v=expr();ws();if(s[i++]!==')')throw 0;return v}
    const m=s.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);if(!m)throw 0;i+=m[0].length;return Number(m[0]);
  }
  function term(){let v=primary();for(;;){ws();const op=s[i];if(op!=='*'&&op!=='/')break;i++;const b=primary();if(op==='/'&&b===0)throw 0;v=op==='*'?v*b:v/b;}return v}
  function expr(){let v=term();for(;;){ws();const op=s[i];if(op!=='+'&&op!=='-')break;i++;const b=term();v=op==='+'?v+b:v-b;}return v}
  try{const v=expr();ws();return i===s.length&&Number.isFinite(v)?Math.round(v*100000000)/100000000:NaN}catch(e){return NaN}
}

let E={};
const ymd=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function setT(ty){E.type=ty;$('pin').className='pill'+(ty==='in'?' on-in':'');$('pout').className='pill'+(ty==='out'?' on-out':'');$('etitle').textContent=ty==='in'?'Cash In':'Cash Out';$('alab').textContent=ty==='in'?'Cash In':'Cash Out';$('alab').style.color=ty==='in'?'var(--acc)':'var(--bad)'}
function setCatFromList(value){const field=$('f7');if(value==='__custom__'){field.value='';field.placeholder='Type a new category';field.focus();return}if(value){field.value=value}else{field.value='';field.placeholder='Selected category or type your own'}}
function stepD(n){const el=$('f5');const d=new Date((el.value||today())+'T12:00:00');d.setDate(d.getDate()+n);el.value=ymd(d)}
function evalAmt(){const v=safeMath($('f2').value);return Number.isFinite(v)?Math.round(v*100)/100:NaN}
function calcShow(){const v=evalAmt();$('acalc').textContent=/[+*\/()]|\d\s*-/.test($('f2').value)&&v>0?'= '+money(v):''}
function editTx(id){
  const t=id?S.tx.find(x=>x.id===id):null;
  if(t&&!canAccessProject(t.acc))return toast('You are not assigned to this project.');
  if(!t&&V.acc&&!canAccessProject(V.acc))return toast('You are not assigned to this project.');
  const n=new Date();const hm=String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0');
  E={type:t?t.type:'in',t,photo:t&&t.photo?t.photo:''};
  const cats=[...new Set(S.tx.map(x=>x.cat).filter(Boolean))];
  const srcs=`<option value="">No source</option>`+S.sources.map(s=>`<option value="${s.id}" ${t&&t.src===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  const staffEdit=t&&!isAdmin();
  openSheet(`<div class="ebar"><button class="link" style="font-size:26px" onclick="closeSheet()" aria-label="Back">←</button><h2 id="etitle" style="margin:0"></h2></div>
  <div class="card"><div class="pills"><button class="pill" id="pin" onclick="setT('in')">Cash In</button><button class="pill" id="pout" onclick="setT('out')">Cash Out</button></div>
  <div class="drow"><button class="link" onclick="stepD(-1)" aria-label="Previous day">‹</button><input id="f5" type="date" value="${t?t.date:today()}"><button class="link" onclick="stepD(1)" aria-label="Next day">›</button><input id="f6" type="time" value="${t&&t.time?t.time:hm}"></div>
  <label id="alab"></label><input id="f2" inputmode="decimal" placeholder="Amount, or type 500+250" oninput="calcShow()" value="${t?t.amt:''}"><div class="mute" id="acalc"></div>
  <label>Notes</label><input id="f3" value="${esc(t?t.note:'')}" placeholder="What was it for?">
  <label>Description / Category</label><select id="f7pick" onchange="setCatFromList(this.value)"><option value="">Choose a category…</option>${[...new Set([...DC(),...cats,...(t&&t.cat?[t.cat]:[])])].map(c=>`<option value="${esc(c)}" ${t&&t.cat===c?'selected':''}>${esc(c)}</option>`).join('')}<option value="__custom__">＋ Enter a different category</option></select><input id="f7" value="${esc(t?t.cat:'')}" placeholder="Selected category or type your own" autocomplete="off" style="margin-top:8px">
  ${bizFields(t)}<label>Source (optional)</label><select id="f4">${srcs}</select>
  <label>Bill photo (optional)</label><div class="row" style="justify-content:flex-start"><button class="btn ghost sm" onclick="$('pfile').click()">Add photo</button><input type="file" id="pfile" accept="image/*" hidden onchange="pickPhoto(this.files[0])"><img id="pprev" alt="Bill" src="${E.photo}" style="height:56px;border-radius:8px;${E.photo?'':'display:none'}"><button class="link" id="prm" onclick="setPhoto('')" style="${E.photo?'':'display:none'}">Remove</button></div></div>
  ${staffEdit?`<div class="mute">Staff can’t change entries directly. The admin will review this change.</div>`:''}
  <div class="mute" id="emsg" style="text-align:center"></div>
  <div class="acts ebtns">${t?`<button class="btn" onclick="doSave(false)">${staffEdit?'Send for approval':'Save'}</button>`:`<button class="btn ghost" onclick="doSave(false)">Save and exit</button><button class="btn" onclick="doSave(true)">Save and continue</button>`}</div>`,null);
  $('sheet').classList.add('full');setT(E.type);setPayMode(t&&t.mode?t.mode:'Cash');if(!t)$('f2').focus();
}
function doSave(cont){
  if(!E.t&&V.acc&&!canAccessProject(V.acc))return toast('You are not assigned to this project.');
  if(E.t&&!canAccessProject(E.t.acc))return toast('You are not assigned to this project.');
  const amt=evalAmt();if(!(amt>0)){$('emsg').textContent='Enter an amount greater than 0.';return $('f2').focus()}
  const d={type:E.type,amt,note:$('f3').value.trim(),cat:$('f7').value.trim(),src:$('f4').value,date:$('f5').value||today(),time:$('f6').value,photo:E.photo,mode:($('f8')||{}).value||'',party:($('f9')||{}).value||''};
  const t=E.t;
  if(!t){S.tx.push(Object.assign({id:uid(),acc:V.acc,by:who(),status:(S.mode!=='me'&&!isAdmin()&&d.type==='out')?'pending':'ok'},d));logIt(V.acc,'Added',desc(d))}
  else if(isAdmin()){logIt(t.acc,'Edited',desc(t)+' → '+desc(d));Object.assign(t,d)}
  else{S.reqs.push({id:uid(),tx:t.id,action:'edit',data:d,by:S.role,who:who(),date:today()});logIt(t.acc,'Asked to edit',desc(t)+' → '+desc(d))}
  if(cont){save();['f2','f3','f7','f7pick'].forEach(i=>$(i).value='');setPhoto('');$('acalc').textContent='';$('emsg').textContent='Saved. Add the next entry.';$('f2').focus()}
  else{closeSheet();save()}
}
const who=()=>S.name||RL[S.role];
const desc=t=>(t.type==='in'?'In ':'Out ')+money(t.amt)+(t.note?' · '+t.note:'');
function logIt(acc,action,detail){
  const a=S.accounts.find(x=>x.id===acc);if(!a||!a.shared)return;
  S.log.push({id:uid(),acc,at:new Date().toISOString(),who:who(),role:S.role,action,detail});
  if(S.log.length>1500)S.log=S.log.slice(-1500);
}
function nameSheet(){
  formSheet('Your name',`<div class="mute">Shown in the log when you add or change entries.</div><label>Name</label><input id="f1" value="${esc(S.name)}" placeholder="Enter your name">`,'Save name',()=>{S.name=$('f1').value.trim();closeSheet();save()});
}
function toggleShared(id){if(!isOwner())return;const a=S.accounts.find(x=>x.id===id);a.shared=!a.shared;save()}
function logSheet(id){
  if(!isOwner())return;
  const a=S.accounts.find(x=>x.id===id);
  const l=S.log.filter(x=>x.acc===id).slice().reverse().slice(0,200);
  openSheet(`<h2 style="margin-top:0">Log: ${esc(a.name)}</h2><div class="mute">Only the admin can see this.</div>${l.length?l.map(x=>`<div class="tx"><div class="row"><b>${esc(x.action)}</b><span class="mute">${new Date(x.at).toLocaleString()}</span></div><div>${esc(x.detail)}</div><div class="mute">by ${esc(x.who)} (${RL[x.role]||x.role})</div></div>`).join(''):'<div class="empty">Nothing logged yet.</div>'}<div class="acts"><button class="btn" onclick="closeSheet()">Close</button></div>`,null);
}
function pickPhoto(f){
  if(!f)return;const r=new FileReader();
  r.onload=()=>{const im=new Image();im.onload=()=>{const k=Math.min(1,700/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);setPhoto(c.toDataURL('image/jpeg',0.5))};im.src=r.result};
  r.readAsDataURL(f);
}
function setPhoto(u){E.photo=u;const p=$('pprev');if(!p)return;p.src=u;p.style.display=u?'':'none';$('prm').style.display=u?'':'none'}
function viewBill(id){const t=S.tx.find(x=>x.id===id);if(!t||!t.photo)return;openSheet(`<img src="${t.photo}" alt="Bill" style="width:100%;border-radius:10px"><div class="acts"><button class="btn" onclick="closeSheet()">Close</button></div>`,null)}
function exportRows(){
  const L={site:'Site',personal:'Personal',person:'Person'};
  const r=S.tx.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(t=>{const a=S.accounts.find(x=>x.id===t.acc)||{};
    return {Account:a.name||'','Account type':L[a.kind]||'Site',Date:t.date,Type:t.type==='in'?'In':'Out',Amount:t.amt,Note:t.note,Category:t.cat||'',Time:t.time||'',Party:(S.parties.find(p=>p.id===t.party)||{}).name||'',Mode:t.mode||'',Source:srcName(t.src)||'','Added by':t.by}});
  return r.length?r:[{Account:'Site 1','Account type':'Site',Date:today(),Type:'In',Amount:100,Note:'Example row, delete it',Category:'',Time:'',Source:'',"Added by":'admin'}];
}

function downloadBlob(filename,content,type){
  const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function csvCell(v){const s=String(v??'');return '"'+s.replace(/"/g,'""')+'"'}
function downloadCSV(filename,rows){downloadBlob(filename,'\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8')}
function spreadsheetXML(rows){
  const xml=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Cash Book"><Table>${rows.map((r,i)=>'<Row>'+r.map(v=>`<Cell><Data ss:Type="${typeof v==='number'?'Number':'String'}">${xml(v)}</Data></Cell>`).join('')+'</Row>').join('')}</Table></Worksheet></Workbook>`;
}
function exportDataRows(){
  const L={site:'Project / site',personal:'Personal',person:'Other'};
  return [['Project / account','Account type','Date','Time','Direction','Amount','Category','Note','Party','Payment mode','Source','Added by','Status'],
    ...S.tx.slice().sort((a,b)=>a.date.localeCompare(b.date)).filter(t=>canAccessProject(t.acc)||S.role==='admin'||S.role==='accountant').map(t=>{
      const a=S.accounts.find(x=>x.id===t.acc)||{};
      return [a.name||'',L[a.kind]||'Project / site',t.date||'',t.time||'',t.type==='in'?'In':'Out',Number(t.amt)||0,t.cat||'',t.note||'',(S.parties.find(p=>p.id===t.party)||{}).name||'',t.mode||'',srcName(t.src)||'',t.by||'',t.status||'ok'];
    })];
}

function downloadImportTemplate(){
  const b64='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';
  const raw=atob(b64),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='Cash_Book_Import_Template.xlsx';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function dataSheet(){
  const payload=backupPayload(),personal=payload&&payload.backupKind==='personal',canRestoreHere=!!payload;
  openSheet(`<h2 style="margin-top:0">Export & backup</h2><button class="btn" style="width:100%" onclick="dl('xls')">Download Excel file (.xls)</button><button class="btn ghost" style="width:100%;margin-top:8px" onclick="dl('csv')">Download CSV</button><button class="btn ghost" style="width:100%;margin-top:8px" onclick="downloadBackup()" ${payload?'':'disabled'}>${personal?'Download Personal backup (.json)':'Download full backup (.json)'}</button><div class="mute" id="dlmsg" style="margin-top:8px">Exports work without an internet connection. Excel file uses the Excel-compatible Spreadsheet format.</div><h2>Restore backup</h2><div class="mute">${personal?'Restoring a Personal backup replaces only your Personal transactions. Business data is never touched from Personal mode.':'Restoring replaces the current data. Export a backup first. JSON backups include projects, assignments, transactions, attendance, stock and settings.'}</div>${canRestoreHere?`<input type="file" id="backupfile" accept=".json,application/json" style="margin-top:10px" onchange="restoreBackupFile(this.files[0])"><div id="backupmsg" class="mute"></div>`:`<div class="mute"><b>Only the business Admin, signed in, can back up or restore.</b></div>`}<h2>Import Excel / CSV</h2><button class="btn ghost" style="width:100%;margin:8px 0" onclick="downloadImportTemplate()">Download sample Excel template (.xlsx)</button><div class="mute">Import .xlsx workbooks directly, including multiple sheets. Preview each sheet and assign it to a project. The app warns about possible duplicates before importing. CSV is also supported. Older .xls files must first be saved as .xlsx in Excel or LibreOffice.</div>${isOwner()?`<input type="file" id="imp" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="margin-top:10px" onchange="readImportFile(this.files[0])"><div class="mute" id="impmsg" style="margin-top:6px"></div><div id="imptarget" style="margin-top:8px"></div>`:''}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button><button class="btn" id="impbtn" disabled onclick="commitImport()">Import transactions</button></div>`,null);
}
function dl(kind){
  const rows=exportDataRows();
  if(kind==='csv')downloadCSV('cash-book.csv',rows);
  else downloadBlob('cash-book.xls',spreadsheetXML(rows),'application/vnd.ms-excel;charset=utf-8');
  const m=$('dlmsg');if(m)m.textContent='Export prepared on this device.';
}
function downloadBackup(){
  const data=backupPayload();
  if(!data)return toast('Only the business Admin, signed in, can download backups.');
  downloadBlob(data.backupKind==='personal'?'cash-book-personal-backup.json':'cash-book-backup.json',JSON.stringify(data,null,2),'application/json');
}
function restoreBackupFile(file){
  if(!file)return;const m=$('backupmsg'),reader=new FileReader();
  reader.onload=()=>{try{const d=JSON.parse(reader.result);if(!canRestore(d)){m.textContent='Only the business Admin, signed in, can restore a full backup.';return}if(!confirm(restoreQuestion(d)))return;applyBackupData(d);save();m.textContent='Backup restored successfully.'}
    catch(e){m.textContent=e.message||'Could not restore this backup.'}};
  reader.onerror=()=>{m.textContent='Could not read this backup file.'};reader.readAsText(file);
}

function parseCSV(text){
  text=String(text||'').replace(/^\uFEFF/,'');const rows=[];let row=[],cell='',q=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(q&&c==='"'&&text[i+1]==='"'){cell+='"';i++}else if(c==='"')q=!q;else if(c===','&&!q){row.push(cell);cell=''}else if((c==='\n'||c==='\r')&&!q){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x!==''))rows.push(row);row=[];cell=''}else cell+=c}
  row.push(cell);if(row.some(x=>x!==''))rows.push(row);return rows;
}
async function unzipXlsx(buf,onProgress=()=>{}){
  if(!buf||buf.byteLength<22)throw new Error('The Excel workbook is empty or incomplete.');
  if(buf.byteLength>20*1024*1024)throw new Error('This workbook is larger than 20 MB. Please remove embedded images or split it into smaller workbooks before importing on Android.');
  const dv=new DataView(buf),u8=new Uint8Array(buf),dec=new TextDecoder('utf-8');let eocd=-1;
  for(let i=u8.length-22;i>=Math.max(0,u8.length-65558);i--){if(dv.getUint32(i,true)===0x06054b50){eocd=i;break}}
  if(eocd<0)throw new Error('This is not a valid .xlsx workbook. Please open it in Excel and save it again as .xlsx.');
  const count=dv.getUint16(eocd+10,true),cd=dv.getUint32(eocd+16,true);
  if(count>600)throw new Error('This workbook contains too many internal files to process safely on this phone.');
  const files={};let pos=cd,totalInflated=0,seen=0;
  const wanted=n=>n==='xl/workbook.xml'||n==='xl/_rels/workbook.xml.rels'||n==='xl/sharedStrings.xml'||(/^xl\/worksheets\/[^/]+\.xml$/i.test(n));
  for(let n=0;n<count;n++){
    if(n%2===0){onProgress(`Reading Excel archive… ${n+1} of ${count}`);await new Promise(resolve=>setTimeout(resolve,0));}
    if(pos+46>u8.length||dv.getUint32(pos,true)!==0x02014b50)throw new Error('The Excel workbook archive is damaged.');
    const method=dv.getUint16(pos+10,true),csize=dv.getUint32(pos+20,true),usize=dv.getUint32(pos+24,true),nlen=dv.getUint16(pos+28,true),elen=dv.getUint16(pos+30,true),clen=dv.getUint16(pos+32,true),off=dv.getUint32(pos+42,true),name=dec.decode(u8.slice(pos+46,pos+46+nlen));
    const next=pos+46+nlen+elen+clen;if(next>u8.length)throw new Error('The Excel workbook archive is damaged.');
    // Ignore images, thumbnails, themes, and other binary parts. They are not needed to read transaction cells.
    if(wanted(name)){
      if(usize>20*1024*1024||totalInflated+usize>35*1024*1024)throw new Error('The workbook has too much worksheet data to safely import on this phone. Split it into smaller files.');
      if(off+30>u8.length||dv.getUint32(off,true)!==0x04034b50)throw new Error('The Excel workbook archive is damaged.');
      const lo=off+30+dv.getUint16(off+26,true)+dv.getUint16(off+28,true);
      if(lo+csize>u8.length)throw new Error('The Excel workbook archive is damaged.');
      const compressed=u8.slice(lo,lo+csize);let data;
      if(method===0)data=compressed;
      else if(method===8){
        if(!('DecompressionStream'in window))throw new Error('This Android browser does not include the Excel decompression feature. Please update Chrome or Android System WebView, then try again.');
        let ds;try{ds=new DecompressionStream('deflate-raw')}catch(e){throw new Error('This Android browser cannot decompress this Excel workbook. Please update Chrome or Android System WebView, then try again.')}
        const stream=new Blob([compressed]).stream().pipeThrough(ds);data=new Uint8Array(await new Response(stream).arrayBuffer());
      }else throw new Error('This workbook uses an unsupported compression method. Save it again as a standard .xlsx file.');
      if(usize&&data.byteLength!==usize)throw new Error('One part of the Excel workbook could not be decompressed correctly.');
      totalInflated+=data.byteLength;files[name]=dec.decode(data);seen++;
    }
    pos=next;
  }
  if(!files['xl/workbook.xml']||!files['xl/_rels/workbook.xml.rels'])throw new Error('This file is not a standard Excel .xlsx workbook.');
  return files;
}
function xmlDoc(t,label){
  const d=new DOMParser().parseFromString(t||'','application/xml');
  if(d.querySelector('parsererror'))throw new Error('Excel '+(label||'worksheet')+' XML is damaged. Open the workbook in Excel and save it again.');
  return d;
}
function resolveSheetPath(target){
  if(!target)return '';
  const parts=(target.startsWith('/')?target.slice(1):'xl/'+target).split('/'),out=[];
  for(const part of parts){if(!part||part==='.')continue;if(part==='..')out.pop();else out.push(part)}
  return out.join('/');
}
async function parseXlsx(file,onProgress=()=>{}){
  onProgress('Opening Excel workbook…');
  const z=await unzipXlsx(await file.arrayBuffer(),onProgress),wb=xmlDoc(z['xl/workbook.xml'],'workbook'),rels=xmlDoc(z['xl/_rels/workbook.xml.rels'],'relationships'),shared=[];
  if(z['xl/sharedStrings.xml']){const d=xmlDoc(z['xl/sharedStrings.xml'],'shared strings');d.querySelectorAll('si').forEach(si=>shared.push([...si.querySelectorAll('t')].map(t=>t.textContent).join('')))}
  const relmap={};rels.querySelectorAll('Relationship').forEach(r=>relmap[r.getAttribute('Id')]=r.getAttribute('Target'));
  const sheets=[];
  const sheetNodes=wb.getElementsByTagNameNS('*','sheet');
  for(const sh of sheetNodes){
    const name=sh.getAttribute('name')||'Sheet '+(sheets.length+1),rid=sh.getAttribute('r:id')||sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
    const path=resolveSheetPath(relmap[rid]||'');const xml=z[path];if(!xml)continue;
    const doc=xmlDoc(xml,'worksheet '+name),rows=[];
    const rowNodes=doc.getElementsByTagNameNS('*','row');
    Array.from(rowNodes).forEach(row=>{
      const cells=[];Array.from(row.getElementsByTagNameNS('*','c')).forEach(c=>{
        const ref=c.getAttribute('r')||'',letters=(ref.match(/[A-Z]+/i)||['A'])[0].toUpperCase();let col=0;
        for(const ch of letters)col=col*26+ch.charCodeAt(0)-64;col--;
        let v=c.querySelector('v')?.textContent??'';const typ=c.getAttribute('t');
        if(typ==='s')v=shared[Number(v)]??'';
        else if(typ==='inlineStr')v=[...c.querySelectorAll('is t')].map(t=>t.textContent).join('');
        else if(typ==='b')v=v==='1';
        else if(typ!=='str'&&v!==''&&Number.isFinite(Number(v)))v=Number(v);
        cells[col]=v;
      });rows.push(cells.map(x=>x??''));
    });
    sheets.push({name,rows});
    onProgress(`Reading worksheet ${sheets.length} of ${sheetNodes.length}: ${name}`);
    // Yield between worksheets so lower-memory Android devices can paint and reclaim temporary memory.
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  onProgress(`Finished reading ${sheets.length} worksheets. Preparing preview…`);
  return sheets;
}
function rowsToEntries(rows,sheetName){
  if(!Array.isArray(rows)||rows.length<2)return {entries:[],skipped:0,hasProjectColumn:false};
  const norm=x=>String(x??'').replace(/^\uFEFF/,'').trim().toLowerCase().replace(/[\s_\-]+/g,' ');
  const aliases={
    project:['project','project name','project / account','account','account name','site','site name'],
    amount:['amount','amt','value','transaction amount','total amount'],
    date:['date','transaction date','voucher date','entry date','payment date'],
    type:['type','direction','transaction type','dr/cr','dr cr','in/out'],
    note:['note','notes','details','particulars','narration','remark','remarks','description of transaction'],
    category:['category','description','description / category','expense head','ledger head','account head','particulars category'],
    cashin:['cash in','cashin','received','credit','deposit','income','receipt','amount received','money in'],
    cashout:['cash out','cashout','paid','debit','withdrawal','expense','payment','amount paid','money out'],
    time:['time','transaction time'],mode:['payment mode','mode'],party:['party','vendor','paid to','received from','name of party'],source:['source','source name','payment source']
  };
  let hi=-1,heads=[];
  for(let i=0;i<Math.min(rows.length,50);i++){
    const h=(rows[i]||[]).map(norm),hasDate=h.some(x=>aliases.date.includes(x));
    const hasAmount=h.some(x=>aliases.amount.includes(x)),hasIn=h.some(x=>aliases.cashin.includes(x)),hasOut=h.some(x=>aliases.cashout.includes(x));
    if(hasDate&&(hasAmount||hasIn||hasOut)){hi=i;heads=h;break}
  }
  if(hi<0)return {entries:[],skipped:Math.max(0,rows.length-1),hasProjectColumn:false};
  const idx=k=>heads.findIndex(h=>aliases[k].includes(h));
  const pi=idx('project'),mi=idx('amount'),di=idx('date'),ti=idx('type'),ni=idx('note'),ci=idx('category'),ii=idx('cashin'),oi=idx('cashout'),timei=idx('time'),modei=idx('mode'),partyi=idx('party'),sourcei=idx('source');
  const num=v=>{
    if(v==null||v==='')return 0;let s=String(v).trim(),neg=/^\(.*\)$/.test(s)||/^−/.test(s)||/^-/.test(s);
    s=s.replace(/[()]/g,'').replace(/[₹$€£,\s]/g,'').replace(/[−]/g,'-').replace(/[^0-9.\-]/g,'');
    const n=Number(s);return Number.isFinite(n)?(neg?-1:1)*Math.abs(n):0;
  };
  const out=[];let skipped=0;
  for(const r of rows.slice(hi+1)){
    if(!r||!r.some(v=>String(v??'').trim()!==''))continue;
    const date=cellDate(r[di]);if(!date){skipped++;continue}
    const base={name:pi>=0?String(r[pi]??'').trim():'',note:ni>=0?String(r[ni]??'').trim():'',cat:ci>=0?String(r[ci]??'').trim():'',time:timei>=0?String(r[timei]??'').trim():'',mode:modei>=0?String(r[modei]??'').trim():'',party:partyi>=0?String(r[partyi]??'').trim():'',source:sourcei>=0?String(r[sourcei]??'').trim():''};
    if(ii>=0||oi>=0){
      const inc=ii>=0?num(r[ii]):0,paid=oi>=0?num(r[oi]):0;
      if(inc>0)out.push({...base,amt:r2(inc),date,type:'in'});
      if(paid>0)out.push({...base,amt:r2(paid),date,type:'out'});
    }else{
      const raw=mi>=0?num(r[mi]):0;if(!raw){skipped++;continue}
      const direction=ti>=0?norm(r[ti]):'';
      const isOut=/^(out|expense|debit|dr|paid|payment|cash out)$/.test(direction);
      const isIn=/^(in|income|credit|cr|received|receipt|cash in)$/.test(direction);
      const type=isOut?'out':isIn?'in':raw<0?'out':'in';
      out.push({...base,amt:r2(Math.abs(raw)),date,type});
    }
  }
  return {entries:out,skipped,hasProjectColumn:pi>=0};
}
function cellDate(v){
  if(typeof v==='number'&&Number.isFinite(v)&&v>0&&v<2958466){const d=new Date(Date.UTC(1899,11,30)+v*86400000);return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0')}
  if(v instanceof Date&&!isNaN(v)){const d=new Date(v.getTime());return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
  const s=String(v??'').trim();if(!s)return '';
  let m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);if(m){const y=+m[1],mo=+m[2],d=+m[3];if(mo>=1&&mo<=12&&d>=1&&d<=31)return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;return ''}
  // Indian ledgers commonly use DD/MM/YYYY or DD-MM-YYYY.
  m=s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);if(m){const d=+m[1],mo=+m[2],y=+m[3];if(d>=1&&d<=31&&mo>=1&&mo<=12)return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;return ''}
  const p=new Date(s);if(!isNaN(p))return p.getFullYear()+'-'+String(p.getMonth()+1).padStart(2,'0')+'-'+String(p.getDate()).padStart(2,'0');return '';
}

async function readImportFile(file){
  if(!isOwner())return toast('Only the admin can import transactions.');
  if(!file)return;const m=$('impmsg'),b=$('impbtn'),target=$('imptarget');
  b.disabled=true;target.innerHTML='';S._importRows=null;S._importSheets=[];
  m.textContent='Starting import… please keep the app open.';
  await new Promise(resolve=>setTimeout(resolve,30));
  try{
    if(file.size>20*1024*1024)throw new Error('This file is larger than 20 MB. On Android, split large workbooks into smaller files and try again.');
    const ext=(file.name.split('.').pop()||'').toLowerCase();let sheets=[];
    if(ext==='csv')sheets=[{name:file.name.replace(/\.csv$/i,''),rows:parseCSV((await file.text()).replace(/^\uFEFF/,''))}];
    else if(ext==='xlsx')sheets=await parseXlsx(file,msg=>{m.textContent=msg;});
    else if(ext==='xls')throw new Error('This is the older .xls format. Please open it in Excel or LibreOffice and use Save As → .xlsx. The app can then import it directly without CSV conversion.');
    else throw new Error('Choose an Excel .xlsx workbook or a .csv file.');
    if(!sheets.length)throw new Error('No worksheets were found in this workbook.');
    const usable=sheets.map(sh=>{const parsed=rowsToEntries(sh.rows,sh.name);return{name:sh.name,rows:parsed.entries,skipped:parsed.skipped,hasProjectColumn:parsed.hasProjectColumn}}).filter(sh=>sh.rows.length);
    if(!usable.length)throw new Error('No transactions were found. Each sheet needs a date and either an Amount column or Cash In / Cash Out columns.');
    const total=usable.reduce((n,sh)=>n+sh.rows.length,0),skipped=usable.reduce((n,sh)=>n+sh.skipped,0);
    if(total>20000)throw new Error('This workbook contains more than 20,000 transaction rows. Split it into smaller workbooks to keep Android responsive.');
    S._importSheets=usable;S._importRows=usable.flatMap(sh=>sh.rows.map(x=>({...x,_sheet:sh.name})));
    const opts=S.accounts.filter(a=>canAccessProject(a.id)).map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('');
    target.innerHTML=usable.map((sh,i)=>`<div class="card" style="padding:10px;margin:8px 0"><b>${esc(sh.name)}</b><div class="mute">${sh.rows.length} transaction entries${sh.skipped?` · ${sh.skipped} rows skipped (blank or invalid date/amount)`:''}</div>${sh.hasProjectColumn?'<div class="mute">A Project column was found; its row values will determine the destination project.</div>':`<label>Import this sheet into project</label><select class="impsheetproj" data-sheet="${i}" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:10px"><option value="__new__" selected>Create or reuse project “${esc(sh.name)}”</option>${opts}</select>`}</div>`).join('');
    const sample=S._importRows.slice(0,5).map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x._sheet)}</td><td>${esc(x.type==='in'?'Cash In':'Cash Out')}</td><td style="text-align:right">${money(x.amt)}</td><td>${esc(x.cat||x.note||'')}</td></tr>`).join('');
    target.insertAdjacentHTML('beforeend',`<div class="card" style="overflow:auto"><b>Preview · first ${Math.min(5,total)} entries</b><table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:8px"><thead><tr><th align="left">Date</th><th align="left">Sheet</th><th align="left">Type</th><th align="right">Amount</th><th align="left">Description</th></tr></thead><tbody>${sample}</tbody></table></div>`);
    m.textContent=`Ready: ${usable.length} worksheet(s), ${total} transactions${skipped?`, ${skipped} rows skipped`:''}. Review the preview and project assignments before importing.`;b.disabled=false;
  }catch(e){m.textContent=e?.message||'Could not read this file. Try saving it again as .xlsx.';b.disabled=true;console.warn('Import failed',e)}
}
function commitImport(){
  if(!isOwner())return toast('Only the admin can import transactions.');
  const importButton=$('impbtn');
  if(importButton?.dataset.busy==='1')return;
  if(importButton){importButton.dataset.busy='1';importButton.disabled=true;importButton.textContent='Importing…';}
  const parsed=S._importRows;
  if(!Array.isArray(parsed)||!parsed.length){if(importButton){importButton.dataset.busy='';importButton.disabled=true;importButton.textContent='Import transactions';}return toast('No transactions are ready to import. Please select the workbook again.');}
  try{
    const selects=[...document.querySelectorAll('.impsheetproj')],mapping={};
    S._importSheets.forEach(sh=>{const sel=selects.find(x=>Number(x.dataset.sheet)===S._importSheets.indexOf(sh));mapping[sh.name]=sel?.value||'__new__'});
    const stagedProjects=[],stagedTx=[],projectCache={};
    const findOrCreate=name=>{
      const clean=String(name||'').trim()||'Imported Project';const key=clean.toLowerCase();
      let a=projectCache[key]||S.accounts.find(z=>z.name.toLowerCase()===key)||stagedProjects.find(z=>z.name.toLowerCase()===key);
      if(!a){a={id:uid(),name:clean,kind:/^personal$/i.test(clean)?'personal':'site'};stagedProjects.push(a)}projectCache[key]=a;return a;
    };
    const sheetMap={};
    for(const sh of S._importSheets){
      if(sh.hasProjectColumn)continue;
      const choice=mapping[sh.name];
      if(choice&&choice!=='__new__'){
        const a=S.accounts.find(z=>z.id===choice);if(!a||!canAccessProject(a.id))throw new Error('One selected destination project is no longer available. Please choose it again.');sheetMap[sh.name]=a;
      }else sheetMap[sh.name]=findOrCreate(sh.name);
    }
    const existing=new Set(S.tx.map(t=>{
      const a=S.accounts.find(x=>x.id===t.acc);return [t.acc,t.date,t.time||'',t.type,Number(t.amt).toFixed(2),(t.note||'').trim().toLowerCase(),(t.cat||'').trim().toLowerCase(),(t.mode||'').trim().toLowerCase()].join('|')
    }));
    const stagedKeys=new Set();let duplicates=0;
    for(const x of parsed){
      const sh=S._importSheets.find(z=>z.name===x._sheet);
      const a=sh?.hasProjectColumn?findOrCreate(x.name||x._sheet):(sheetMap[x._sheet]||findOrCreate(x._sheet));
      if(!canAccessProject(a.id)&&!stagedProjects.some(z=>z.id===a.id))throw new Error('You do not have access to one of the selected projects.');
      const key=[a.id,x.date,x.time||'',x.type,Number(x.amt).toFixed(2),(x.note||'').trim().toLowerCase(),(x.cat||'').trim().toLowerCase(),(x.mode||'').trim().toLowerCase()].join('|');
      if(existing.has(key)||stagedKeys.has(key)){duplicates++;continue}
      stagedKeys.add(key);
      stagedTx.push({id:uid(),acc:a.id,amt:Number(x.amt),type:x.type,date:x.date,note:x.note||'',cat:x.cat||'',time:x.time||'',mode:x.mode||'',by:who(),status:'ok',_importParty:x.party||'',_importSource:x.source||''});
    }
    if(!stagedTx.length){toast('There are no valid transactions to import.');return}
    S.accounts.push(...stagedProjects);
    const partyMap=new Map(S.parties.map(p=>[String(p.name||'').toLowerCase(),p]));
    const sourceMap=new Map(S.sources.map(x=>[String(x.name||'').toLowerCase(),x]));
    stagedTx.forEach(t=>{if(t._importParty){const k=t._importParty.toLowerCase();let p=partyMap.get(k);if(!p){p={id:uid(),name:t._importParty,type:'Other'};S.parties.push(p);partyMap.set(k,p)}t.party=p.id}if(t._importSource){const k=t._importSource.toLowerCase();let src=sourceMap.get(k);if(!src){src={id:uid(),name:t._importSource};S.sources.push(src);sourceMap.set(k,src)}t.src=src.id}delete t._importParty;delete t._importSource});
    S.tx.push(...stagedTx);
    delete S._importRows;delete S._importSheets;
    closeSheet();save();
    toast(`Imported ${stagedTx.length} transactions into ${new Set(stagedTx.map(t=>t.acc)).size} project(s)${duplicates?`; skipped ${duplicates} possible duplicate(s)`:''}.`);
  }catch(e){
    if(importButton){importButton.dataset.busy='';importButton.disabled=false;importButton.textContent='Try import again';}
    toast(e?.message||'Import could not be completed. No new entries were saved.');console.warn('Import commit failed',e)
  }
}

const CUR=[['₹','INR','Indian rupee'],['$','USD','US dollar'],['€','EUR','Euro'],['£','GBP','British pound'],['AED ','AED','UAE dirham'],['SAR ','SAR','Saudi riyal'],['Rs ','PKR','Pakistani rupee'],['৳','BDT','Bangladeshi taka'],['Rs ','NPR','Nepali rupee'],['Rs ','LKR','Sri Lankan rupee'],['¥','JPY','Japanese yen'],['C$','CAD','Canadian dollar'],['A$','AUD','Australian dollar']];
const _todayISO=ymd(new Date());
const F={q:'',p:'all',dayDate:_todayISO,weekDate:_todayISO,monthValue:_todayISO.slice(0,7),yearValue:String(new Date().getFullYear())};let SF=false,CE='';
const r2=x=>Math.round(x*100)/100;
function ev(s){return safeMath(s)}
const n0=s=>String(s).trim()===''?0:ev(s);
const fmtD=d=>new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});
const sumT=(l,ty)=>l.filter(t=>t.type===ty&&t.status!=='pending').reduce((s,t)=>s+t.amt,0);
const three=(i,o,b)=>`<div class="three"><div><b class="in">${money(i)}</b><div class="mute">In</div></div><div><b class="out">${money(o)}</b><div class="mute">Out</div></div>${b===undefined?'':`<div><b>${money(b)}</b><div class="mute">Balance</div></div>`}</div>`;

function dateKey(value){
  if(value instanceof Date&&!isNaN(value))return ymd(value);
  const s=String(value??'').trim();
  let m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if(m)return `${m[1]}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}`;
  m=s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if(m)return `${m[3]}-${String(m[2]).padStart(2,'0')}-${String(m[1]).padStart(2,'0')}`;
  const d=new Date(s);
  return isNaN(d)?'':ymd(d);
}
function periodRange(){
  if(F.p==='day'&&/^\d{4}-\d{2}-\d{2}$/.test(F.dayDate||''))return [F.dayDate,F.dayDate];
  if(F.p==='week'){
    const d=new Date((F.weekDate||ymd(new Date()))+'T12:00:00');
    if(isNaN(d))return ['', ''];
    d.setDate(d.getDate()-(d.getDay()+6)%7);
    const end=new Date(d);end.setDate(end.getDate()+6);
    return [ymd(d),ymd(end)];
  }
  if(F.p==='month'&&/^\d{4}-\d{2}$/.test(F.monthValue||'')){
    const [y,m]=F.monthValue.split('-').map(Number);
    return [`${F.monthValue}-01`,ymd(new Date(y,m,0))];
  }
  if(F.p==='year'&&/^\d{4}$/.test(F.yearValue||''))return [`${F.yearValue}-01-01`,`${F.yearValue}-12-31`];
  return ['', ''];
}
function filteredTx(acc){
  const q=String(F.q||'').trim().toLowerCase(),[from,to]=periodRange();
  return S.tx.filter(t=>{
    const belongs=acc?t.acc===acc:inMode(t.acc);
    const key=dateKey(t.date);
    const inPeriod=!from||(key&&key>=from&&key<=to);
    const matches=!q||[t.note,t.cat,(S.accounts.find(a=>a.id===t.acc)||{}).name,srcName(t.src),t.date,key,key?fmtD(key):'',String(t.amt),t.by].join(' ').toLowerCase().includes(q);
    return belongs&&inPeriod&&matches;
  }).sort((a,b)=>(dateKey(b.date)+(b.time||'')).localeCompare(dateKey(a.date)+(a.time||'')));
}
function accView(){
  const a=S.accounts.find(x=>x.id===V.acc),l=filteredTx(a.id),i=sumT(l,'in'),o=sumT(l,'out');
  return `<div class="card sum"><div class="mute">${kindLabel[a.kind]} balance · ${F.p==='all'?'All data':F.p==='day'?'Selected day':F.p==='week'?'Selected week':F.p==='month'?'Selected month':'Selected year'}</div><div class="big">${money(i-o)}</div>${three(i,o)}</div>${listBlock(a.id)}<div class="card"><div class="row"><b>Project team</b>${isOwner()?`<button class="link" onclick="manageProjectTeam('${a.id}')">Manage</button>`:''}</div><div class="project-members">${projectMembers(a.id).map(m=>`<span class="tag">${esc(m.name)} · ${RL[m.role]}</span>`).join('')||'<span class="mute">No assigned members</span>'}</div></div><div style="text-align:center">${isOwner()?`<button class="link" onclick="toggleShared('${a.id}')">${a.shared?'Log is on (turn off)':'Log is off (turn on)'}</button>${a.shared?`<button class="link" onclick="logSheet('${a.id}')">View log</button>`:''}`:''}<button class="link" style="color:var(--bad)" onclick="delAcc('${a.id}')">Delete this account</button></div><button class="btn fab" onclick="editTx()">+ Add entry</button>`;
}
function setP(p){F.p=p;render()}
function setFilterValue(k,v){F[k]=v;render()}
function drawList(){const l=$('lst');if(l)l.innerHTML=listHtml(V.tab==='acc'?V.acc:null)}
function listBlock(acc){
  const periodPicker=F.p==='day'?`<label>Select date</label><input type="date" value="${esc(F.dayDate)}" onchange="setFilterValue('dayDate',this.value)">`:F.p==='week'?`<label>Choose any date in the week</label><input type="date" value="${esc(F.weekDate)}" onchange="setFilterValue('weekDate',this.value)"><div class="mute">The full Monday–Sunday week will be shown.</div>`:F.p==='month'?`<label>Select month</label><input type="month" value="${esc(F.monthValue)}" onchange="setFilterValue('monthValue',this.value)">`:F.p==='year'?`<label>Select year</label><input type="number" inputmode="numeric" min="1900" max="2100" step="1" value="${esc(F.yearValue)}" onchange="setFilterValue('yearValue',this.value)">`:'';
  return `<div class="card"><input id="fq" type="search" placeholder="Search name, note or date" value="${esc(F.q)}" oninput="F.q=this.value;drawList()"><div class="chips">${[['day','Daily'],['week','Weekly'],['month','Monthly'],['year','Yearly'],['all','All data']].map(p=>`<button class="${F.p===p[0]?'on':''}" onclick="setP('${p[0]}')">${p[1]}</button>`).join('')}</div>${periodPicker}</div><div id="lst">${listHtml(acc)}</div>`;
}
function listHtml(acc){
  const l=filteredTx(acc),i=sumT(l,'in'),o=sumT(l,'out');
  const grouped={};
  l.forEach(t=>{const k=dateKey(t.date)||'Undated';(grouped[k]||(grouped[k]=[])).push(t)});
  const rows=Object.keys(grouped).sort((a,b)=>b.localeCompare(a)).map(day=>
    `<div class="day-heading">${day==='Undated'?'Undated':fmtD(day)}</div>${grouped[day].map(t=>txRow(t,!acc)).join('')}`
  ).join('');
  return `<div class="card sum" style="padding:10px">${three(i,o,i-o).replace('class="three"','class="three" style="margin:0;padding:0;border:0"')}</div><div class="card tx-groups">${l.length?rows:'<div class="empty">No entries found for this period.</div>'}</div>`;
}

function splitView(){
  if(!acctsM().length)return `<div class="empty">Create an account first, then come back to split money.</div>`;
  const ao=acctsM().map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('');
  return `<div class="card sticky"><div class="mute" id="spll">Left to give</div><div class="big" id="spl"></div></div><div class="card"><label>Amount received</label><input id="spt" inputmode="decimal" placeholder="e.g. 5000" oninput="splitCalc()"><label>From (who gave it)</label><input id="spf" list="srcl" placeholder="e.g. Dad"><datalist id="srcl">${S.sources.map(s=>`<option value="${esc(s.name)}">`).join('')}</datalist></div><h2>Give to</h2><div class="card">${acctsM().map(a=>`<div class="row" style="margin:8px 0"><span>${esc(a.name)}</span><input class="amt" data-a="${a.id}" inputmode="decimal" placeholder="0" oninput="splitCalc()" style="width:42%"></div>`).join('')}</div><div class="card"><label>Put what is left in</label><select id="spr"><option value="">Don’t record it</option>${ao}</select></div><div class="mute" id="spm" style="text-align:center;margin:8px 0"></div><button class="btn" style="width:100%" onclick="splitSave()">Split money</button>`;
}
function splitVals(){const rows=[...document.querySelectorAll('.amt')].map(e=>({acc:e.dataset.a,amt:n0(e.value)}));return{total:n0($('spt').value),rows}}
function splitCalc(){
  const{total,rows}=splitVals(),left=r2((isNaN(total)?0:total)-rows.reduce((s,r)=>s+(r.amt||0),0));
  $('spll').textContent=left<0?'Over by':'Left to give';$('spl').textContent=money(Math.abs(left));$('spl').className='big '+(left<0?'out':'');
}
function splitSave(){
  const{total,rows}=splitVals(),m=$('spm');
  if(!(total>0)){m.textContent='Enter the amount you received.';return $('spt').focus()}
  if(rows.some(r=>isNaN(r.amt)||r.amt<0)){m.textContent='Check the amounts. Use numbers only.';return}
  const list=rows.filter(r=>r.amt>0).map(r=>({acc:r.acc,amt:r2(r.amt)})),left=r2(total-list.reduce((s,r)=>s+r.amt,0));
  if(left<0){m.textContent='You gave out more than you received.';return}
  const rest=$('spr').value;if(rest&&left>0){const e=list.find(x=>x.acc===rest);if(e)e.amt=r2(e.amt+left);else list.push({acc:rest,amt:left})}
  if(!list.length){m.textContent='Add an amount for at least one account.';return}
  const from=$('spf').value.trim();let sid='';
  if(from){let s=S.sources.find(z=>z.name.toLowerCase()===from.toLowerCase());if(!s){s={id:uid(),name:from};S.sources.push(s)}sid=s.id}
  const n=new Date(),hm=String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0');
  list.forEach(x=>{const t={id:uid(),acc:x.acc,type:'in',amt:x.amt,note:from?'From '+from:'Split',cat:'Split',src:sid,date:today(),time:hm,by:who()};S.tx.push(t);logIt(x.acc,'Added',desc(t))});
  toast(left>0&&!rest?money(left)+' was not recorded.':'Money split.');save();go('hist');
}


let reportRange='month';
function reportRows(){
  const now=today(),from=reportRange==='all'?'0000-01-01':reportRange==='year'?now.slice(0,4)+'-01-01':reportRange==='week'?(()=>{const d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);return ymd(d)})():now.slice(0,8)+'01';
  return S.tx.filter(t=>inMode(t.acc)&&t.status!=='pending'&&t.date>=from&&t.date<=now);
}
function reportView(){
  const l=reportRows(),inc=sumT(l,'in'),out=sumT(l,'out'),projects=acctsM().map(a=>{const rows=l.filter(t=>t.acc===a.id);return{name:a.name,in:sumT(rows,'in'),out:sumT(rows,'out'),balance:sumT(rows,'in')-sumT(rows,'out'),count:rows.length}}).filter(x=>x.count||x.in||x.out).sort((a,b)=>b.out-a.out);
  const cats={};l.filter(t=>t.type==='out').forEach(t=>{const k=t.cat||'Uncategorised';cats[k]=(cats[k]||0)+t.amt});
  const max=Math.max(1,...Object.values(cats));
  return `<div class="card"><div class="row"><div><b>Financial overview</b><div class="mute">Approved entries only · ${l.length} transactions</div></div><select style="width:auto;min-width:110px" onchange="reportRange=this.value;render()"><option value="week" ${reportRange==='week'?'selected':''}>This week</option><option value="month" ${reportRange==='month'?'selected':''}>This month</option><option value="year" ${reportRange==='year'?'selected':''}>This year</option><option value="all" ${reportRange==='all'?'selected':''}>All time</option></select></div></div>
  <div class="report-grid"><div class="kpi"><span>Money in</span><b class="in">${money(inc)}</b></div><div class="kpi"><span>Money out</span><b class="out">${money(out)}</b></div><div class="kpi"><span>Net cash flow</span><b>${money(inc-out)}</b></div><div class="kpi"><span>Transactions</span><b>${l.length}</b></div></div>
  <h2>Project performance</h2>${projects.length?projects.map(p=>`<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.in)} in</span><span class="out">${money(p.out)} out</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2,Math.min(100,p.out/Math.max(1,...projects.map(x=>x.out))*100))}%"></div></div></div>`).join(''):'<div class="empty">No approved transactions in this period.</div>'}
  <h2>Expense categories</h2>${Object.keys(cats).length?Object.entries(cats).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="card"><div class="row"><b>${esc(k)}</b><b>${money(v)}</b></div><div class="bar-track"><div class="bar-fill" style="width:${v/max*100}%"></div></div></div>`).join(''):'<div class="empty">No expense categories yet.</div>'}
  <div class="acts"><button class="btn ghost" style="flex:1" onclick="downloadReport()">Export Excel / CSV</button><button class="btn" style="flex:1" onclick="printProgressReport()">Print / Save PDF</button></div>`;
}
function printProgressReport(){
  const rows=reportRows(),inc=sumT(rows,'in'),out=sumT(rows,'out');
  const projects=acctsM().filter(a=>a.kind!=='personal').map(a=>{
    const tx=rows.filter(t=>t.acc===a.id),bills=S.bills.filter(b=>b.proj===a.id);
    const paid=S.tx.filter(t=>t.acc===a.id&&t.party&&t.type==='out'&&t.status!=='pending').reduce((n,t)=>n+t.amt,0);
    return {name:a.name,inc:sumT(tx,'in'),out:sumT(tx,'out'),balance:sumT(tx,'in')-sumT(tx,'out'),due:Math.max(0,bills.reduce((n,b)=>n+b.amt,0)-paid),count:tx.length};
  });
  const vendors=S.parties.map(p=>({name:p.name,type:p.type,billed:ptBill(p.id),paid:ptPaid(p.id),due:ptBill(p.id)-ptPaid(p.id)})).filter(p=>p.billed||p.paid);
  const mats=S.mats.map(m=>{const k=matStock(m.id);return {name:m.name,unit:m.unit,received:k.r,used:k.u,stock:k.r-k.u}}).filter(m=>m.received||m.used);
  const present=Object.values(S.att).reduce((n,d)=>n+Object.values(d||{}).filter(v=>v==='P'||v==='OT').length,0);
  const escH=x=>String(x??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const table=(heads,body)=>`<table><thead><tr>${heads.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td colspan="${heads.length}">No records</td></tr>`}</tbody></table>`;
  const html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Project Progress Report</title><style>
  *{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#17232d;margin:24px}h1{margin:0;color:#176b52}h2{font-size:17px;margin:24px 0 8px;border-bottom:2px solid #dce8e2;padding-bottom:6px}.sub{color:#667784;margin:6px 0 18px}.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.k{border:1px solid #dce4ea;border-radius:8px;padding:10px}.k span{display:block;color:#667784;font-size:12px}.k b{font-size:17px}table{width:100%;border-collapse:collapse;margin:8px 0 18px}th,td{border:1px solid #dce4ea;padding:8px;text-align:left}th{background:#e8f2ee}td.num{text-align:right;white-space:nowrap}.foot{margin-top:25px;color:#667784;font-size:11px}@media print{body{margin:12mm}button{display:none}}
  </style></head><body onload="setTimeout(()=>window.print(),350)"><h1>${escH(S.name||'Cash Book')}</h1><div class="sub">Project Progress & Financial Report · Generated ${new Date().toLocaleString('en-IN')} · Period: ${escH(reportRange)}</div>
  <div class="kpis"><div class="k"><span>Total Cash In</span><b>${money(inc)}</b></div><div class="k"><span>Total Cash Out</span><b>${money(out)}</b></div><div class="k"><span>Net Cash Flow</span><b>${money(inc-out)}</b></div></div>
  <h2>Project-wise financial summary</h2>${table(['Project','Cash In','Cash Out','Balance','Entries'],projects.map(p=>`<tr><td>${escH(p.name)}</td><td class="num">${money(p.inc)}</td><td class="num">${money(p.out)}</td><td class="num">${money(p.balance)}</td><td>${p.count}</td></tr>`).join(''))}
  <h2>Vendor balances</h2>${table(['Vendor','Type','Billed','Paid','Outstanding'],vendors.map(v=>`<tr><td>${escH(v.name)}</td><td>${escH(v.type)}</td><td class="num">${money(v.billed)}</td><td class="num">${money(v.paid)}</td><td class="num">${money(v.due)}</td></tr>`).join(''))}
  <h2>Material stock snapshot</h2>${table(['Material','Received','Used','Available'],mats.map(m=>`<tr><td>${escH(m.name)}</td><td>${nf(m.received)} ${escH(m.unit)}</td><td>${nf(m.used)} ${escH(m.unit)}</td><td>${nf(m.stock)} ${escH(m.unit)}</td></tr>`).join(''))}
  <h2>Labour attendance snapshot</h2><p>Present / overtime marks recorded: <b>${present}</b>. This is a count of attendance marks across saved dates, not a unique worker count.</p>
  <div class="foot">This report is generated from records currently saved in this app. Vendor outstanding is calculated from bills less payments and should be reconciled with supplier statements.</div></body></html>`;
  const w=window.open('','_blank');
  if(!w){toast('Allow pop-ups to print or save the PDF.');return}
  w.document.open();w.document.write(html);w.document.close();
}
function downloadReport(){
  const l=reportRows(),rows=[['Project','Date','Time','Type','Amount','Category','Note','Party','Payment mode','Added by'],...l.map(t=>[(S.accounts.find(a=>a.id===t.acc)||{}).name||'',t.date,t.time||'',t.type==='in'?'In':'Out',t.amt,t.cat||'',t.note||'',(S.parties.find(p=>p.id===t.party)||{}).name||'',t.mode||'',t.by||''])];
  downloadCSV('cash-book-report.csv',rows);
}

function toolsView(){
  const tile=(ic,l,t)=>`<button class="tile" onclick="go('${t}')"><span class="ti">${appIcon(ic)}</span><span>${l}</span></button>`;
  return `<div class="grid">${tile('calculator','Calculator','calc')}${tile('measure','Measurements','meas')}</div>`;
}
function calcView(){CE='';return `<div class="card"><div class="mute" id="cexp">&nbsp;</div><div class="big" id="cd" style="text-align:right">0</div></div><div class="kp">${['C','⌫','%','÷','7','8','9','×','4','5','6','−','1','2','3','+','0','.','(',')'].map(k=>`<button class="key ${'÷×−+'.includes(k)?'op':''}" onclick="calcKey('${k}')">${k}</button>`).join('')}<button class="key eq" style="grid-column:span 4" onclick="calcKey('=')">=</button></div>`}
function calcKey(k){
  if(k==='C'){CE='';$('cexp').innerHTML='&nbsp;'}else if(k==='⌫')CE=CE.slice(0,-1);
  else if(k==='='){const v=ev(CE.replace(/×/g,'*').replace(/÷/g,'/').replace(/−/g,'-').replace(/%/g,'/100'));if(!isNaN(v)){$('cexp').textContent=CE+' =';CE=String(+v.toFixed(8))}}
  else CE+=k;
  $('cd').textContent=CE||'0';
}
const UN={Length:{mm:.001,cm:.01,m:1,km:1000,inch:.0254,ft:.3048,yard:.9144,mile:1609.344},Weight:{g:.001,kg:1,quintal:100,tonne:1000,lb:.45359237,oz:.028349523},Area:{'sq ft':.09290304,'sq yd':.83612736,'sq m':1,acre:4046.8564224,hectare:10000},Volume:{ml:.001,litre:1,'m³':1000,'cu ft':28.316846592,'gallon (US)':3.785411784},Temperature:{'°C':1,'°F':1,K:1}};
function measView(){return `<div class="card"><label>Type</label><select id="mc" onchange="measInit()">${Object.keys(UN).map(k=>`<option>${k}</option>`).join('')}</select><label>Value</label><input id="mv" inputmode="decimal" value="1" oninput="measCalc()"><label>From</label><select id="mf" onchange="measCalc()"></select><label>To</label><select id="mt" onchange="measCalc()"></select><div class="big" id="mr" style="margin-top:12px"></div></div>`}
function measInit(){const u=Object.keys(UN[$('mc').value]),o=u.map(x=>`<option>${x}</option>`).join('');$('mf').innerHTML=o;$('mt').innerHTML=o;$('mt').selectedIndex=Math.min(1,u.length-1);measCalc()}
function measCalc(){
  const c=$('mc').value,f=$('mf').value,t=$('mt').value,v=ev($('mv').value);let r;
  if(isNaN(v)){$('mr').textContent='Enter a number';return}
  if(c==='Temperature'){const C=f==='°C'?v:f==='°F'?(v-32)*5/9:v-273.15;r=t==='°C'?C:t==='°F'?C*9/5+32:C+273.15}
  else r=v*UN[c][f]/UN[c][t];
  $('mr').textContent=r.toLocaleString(undefined,{maximumFractionDigits:6})+' '+t;
}

function keepName(){const e=$('snm');if(e){S.name=e.value.trim();const m=S.team.find(x=>x.id===S.me);if(m&&S.name)m.name=S.name}}
function settingsSheet(first){
  SF=!!first;
  const opts=CUR.map(c=>`<option value="${c[1]}" ${S.code===c[1]?'selected':''}>${c[0].trim()} ${c[2]} (${c[1]})</option>`).join('');
  openSheet(`<h2 style="margin-top:0">${first?'Welcome':'Settings'}</h2>${first?'<div class="mute">Pick how the app looks and the money you use. You can change both later.</div>':''}<label>Theme</label><div class="seg" style="display:flex"><button style="flex:1" class="${S.theme!=='dark'?'on':''}" onclick="setTheme('light')">Day</button><button style="flex:1" class="${S.theme==='dark'?'on':''}" onclick="setTheme('dark')">Night</button></div><label>Currency</label><select id="scur" onchange="setCur(this.value)">${opts}</select><label>Your name (shown in the log)</label><input id="snm" value="${esc(S.name)}" placeholder="Enter your name">${first?'':`<label>Using as</label><div class="row"><span><b>${esc(S.name||'Owner')}</b> · ${S.mode==='me'?'Personal':(RL[S.role]||'Member')}</span><button class="btn ghost sm" onclick="switchSheet()">Switch user</button></div>`}<div class="acts"><button class="btn" onclick="settingsDone()">${first?'Get started':'Done'}</button></div>`,null);
  if(first)$('sheet').classList.add('full');
}
function setTheme(t){keepName();S.theme=t==='dark'?'dark':'light';S.themeChosen=true;document.documentElement.setAttribute('data-theme',S.theme);save();settingsSheet(SF)}
function setCur(code){const c=CUR.find(x=>x[1]===code);keepName();S.cur=c[0];S.code=c[1];save();settingsSheet(SF)}
function setRole2(r){keepName();S.role=r;save();settingsSheet(SF)}
function settingsDone(){keepName();S.setup=true;closeSheet();save();openChooser()}
const currentMember=()=>S.team.find(m=>m.id===S.me);
const canAccessProject=id=>{
  // Personal mode is independent of Business team roles and project assignments.
  if(S.mode==='me')return true;
  if(S.role==='admin')return true;
  const m=currentMember();if(!m)return false;
  if(!Array.isArray(m.projectIds))return true; // legacy members retain access until assigned explicitly
  return m.projectIds.includes(id);
};
const projectMembers=id=>S.team.filter(m=>Array.isArray(m.projectIds)&&m.projectIds.includes(id));
const acctsM=()=>S.accounts.filter(a=>(S.mode==='me'?a.kind==='personal':a.kind!=='personal')&&(S.mode==='me'||canAccessProject(a.id)));
const inMode=id=>acctsM().some(a=>a.id===id);
const pendT=()=>S.tx.filter(t=>t.status==='pending');
const kindOpts=()=>S.mode==='me'?'<option value="personal">Personal</option>':'<option value="site">Project / site</option><option value="person">Other</option>';
const DC=()=>S.mode==='me'?['Food','Rent','Travel','Bills','Shopping','Health','Savings']:['Contractor’s payment','Suppliers payment','Petty cash','Labour wages','Material','Client payment'];
const MODES=['Cash','Cheque','UPI','Bank'];
let LD=today();const LW={P:1,H:.5,OT:1.5,A:0};
const wage=(l,c)=>c?l.rate*LW[c]:0;
const ptPaid=id=>S.tx.filter(t=>t.party===id&&t.type==='out'&&t.status!=='pending'&&canAccessProject(t.acc)).reduce((s,t)=>s+t.amt,0);
const ptBill=id=>S.bills.filter(b=>b.party===id&&(!b.proj||canAccessProject(b.proj))).reduce((s,b)=>s+b.amt,0);
function setPayMode(mode){
  const online=mode!=='Cash';
  const cashBtn=$('paycash'),onlineBtn=$('payonline'),wrap=$('onlineMethods');
  if(cashBtn)cashBtn.className=''+(!online?'active cash-active':'');
  if(onlineBtn)onlineBtn.className=''+(online?'active online-active':'');
  if(wrap)wrap.style.display=online?'':'none';
  const field=$('f8');
  if(field){
    if(!online)field.value='Cash';
    else if(mode!=='Online'&&MODES.includes(mode))field.value=mode;
    else if(!['UPI','Bank','Cheque'].includes(field.value))field.value='UPI';
  }
}
function bizFields(t){
  const par=S.mode==='me'?'':`<label>Paid to / received from</label><select id="f9"><option value="">Nobody</option>${S.parties.map(p=>`<option value="${p.id}" ${t&&t.party===p.id?'selected':''}>${esc(p.name)} (${p.type})</option>`).join('')}</select>`;
  const current=t&&MODES.includes(t.mode)?t.mode:'Cash';
  const online=current!=='Cash';
  return par+`<label>Payment type</label><div class="pay-type-switch"><button type="button" id="paycash" class="${online?'':'active cash-active'}" onclick="setPayMode('Cash')"><span class="pay-ico">₹</span> Cash</button><button type="button" id="payonline" class="${online?'active online-active':''}" onclick="setPayMode('Online')"><span class="pay-ico">↗</span> Online</button></div><div id="onlineMethods" style="${online?'':'display:none'}"><label>Online payment method</label><select id="f8">${MODES.filter(m=>m!=='Cash').map(m=>`<option ${t&&t.mode===m?'selected':''}>${m}</option>`).join('')}</select></div><input type="hidden" id="f8cash" value="Cash">`;
}
function routeSnapshot(){return {cashBookRoute:true,tab:V.tab,acc:V.acc||null,party:V.party||null,mat:V.mat||null}}
function pushRoute(){try{history.pushState(routeSnapshot(),'','#cashbook')}catch(e){console.warn('Navigation history unavailable',e)}}
function restoreRoute(st){
  if(st&&st.cashBookRoute){V.tab=st.tab||'home';V.acc=st.acc||null;V.party=st.party||null;V.mat=st.mat||null;}
  else{V.tab='home';V.acc=null;V.party=null;V.mat=null;}
  render();window.scrollTo(0,0);
}
function go(t){V.tab=t;V.acc=null;V.party=null;V.mat=null;pushRoute();render();window.scrollTo(0,0)}
function setMode(m){if(m==='me')return enterPersonal();if(!BIZ_UNLOCKED)return businessGate();S.mode='biz';V.tab='home';V.acc=null;V.party=null;save()}

let BIZ_UNLOCKED=false, BIZ_LOCK_TIMER=null, AUDIT_SNAPSHOT=null, AUTH_REQUIRED=false;

const BIZ_DATA_KEYS=['accounts','sources','tx','reqs','log','parties','bills','labour','att','team','mats','mm','bizAuth','audit','bizName','name','role','me'];
const PERSONAL_DATA_KEYS=['accounts','sources','tx','reqs','log','name'];
function makePersonalWorkspaceFromCurrent(){
  const accounts=(S.accounts||[]).filter(a=>a.kind==='personal');
  const ids=new Set(accounts.map(a=>a.id));
  return {
    accounts:accounts.map(a=>({...a})),
    sources:(S.sources||[]).map(x=>({...x})),
    tx:(S.tx||[]).filter(t=>ids.has(t.acc)).map(t=>({...t})),
    reqs:(S.reqs||[]).filter(x=>!x.acc||ids.has(x.acc)).map(x=>({...x})),
    log:(S.log||[]).filter(x=>!x.acc||ids.has(x.acc)).map(x=>({...x})),
    name:S.personalName||''
  };
}
function savePersonalWorkspace(){
  if(S.mode!=='me')return;
  const d=makePersonalWorkspaceFromCurrent();
  if(S.name&&!d.name)d.name=S.name;
  S.personalName=d.name||S.personalName||'';
  S.personalData=d;
}
function loadPersonalWorkspace(){
  let d=S.personalData;
  if(!d||!Array.isArray(d.accounts))d=makePersonalWorkspaceFromCurrent();
  PERSONAL_DATA_KEYS.forEach(k=>{if(d[k]!==undefined){if(k==='name')S.personalName=d[k]||'';else S[k]=d[k]}});
  S.name=S.personalName||'';
  if(!Array.isArray(S.accounts))S.accounts=[];
  if(!Array.isArray(S.tx))S.tx=[];
  if(!Array.isArray(S.sources))S.sources=[];
  if(!Array.isArray(S.reqs))S.reqs=[];
  if(!Array.isArray(S.log))S.log=[];
}
function bizBundle(){
  const b={};BIZ_DATA_KEYS.forEach(k=>b[k]=S[k]);return b;
}
function saveActiveBusiness(){
  // Personal mode is a separate workspace; never serialize it into the selected business.
  if(S.mode!=='biz'||!S.activeBizId||!Array.isArray(S.businesses))return;
  const p=S.businesses.find(x=>x.id===S.activeBizId);if(p){p.data=bizBundle();p.name=String(S.bizName||S.bizAuth?.businessName||p.name||'').trim()||p.name||'Business name not set';p.auth=S.bizAuth||p.auth||null;}
}
function restoreBusiness(id){
  saveActiveBusiness();
  const p=(S.businesses||[]).find(x=>x.id===id);if(!p)return false;
  Object.assign(S,p.data||{});
  S.activeBizId=p.id;S.bizName=p.name||S.bizName||S.bizAuth?.businessName||p.data?.bizName||p.data?.bizAuth?.businessName||'';S.bizAuth=S.bizAuth||p.auth||p.data?.bizAuth||null;
  return true;
}
function ensureBusinessRegistry(){
  if(!Array.isArray(S.businesses))S.businesses=[];
  // Legacy migration: preserve any existing non-personal projects and their linked
  // transactions even when the owner never created a Business PIN/login.
  const hasLegacyBusiness=(S.accounts||[]).some(a=>a&&a.kind!=='personal');
  if(!S.activeBizId && (S.bizAuth || hasLegacyBusiness)){
    const id=uid();S.activeBizId=id;
    const legacyName=String(S.bizName||S.bizAuth?.businessName||'Existing business').trim();
    const snapshot=JSON.parse(JSON.stringify(bizBundle()));
    S.businesses.push({id,name:legacyName,auth:S.bizAuth||null,data:snapshot,legacyNeedsSetup:!S.bizAuth});
  }
  // Do not overwrite an existing registry entry with an empty in-memory view.
  if(S.mode==='biz')saveActiveBusiness();
}
function businessRegistryView(){
  AUTH_REQUIRED=false;
  ensureBusinessRegistry();
  const cards=(S.businesses||[]).map((b,i)=>{
    const d=b.data||{};
    // Numeric names such as '1' and '2' are valid business names; do not treat them as IDs.
    const candidates=[d.bizName,d.businessName,d.bizAuth?.businessName,b.auth?.businessName,b.name];
    const businessName=candidates.map(v=>String(v??'').trim()).find(v=>v&&!/^business(?: workspace)?$/i.test(v));
    const shownName=businessName||`Business ${i+1} · Name not set`;
    const admin=d.name||d.team?.find?.(m=>m.role==='admin')?.name||'';
    return `<button class="card" style="width:100%;text-align:left;background:#171717;border:1px solid #3b3b3b;color:#f5f5f5;padding:18px 16px" onclick="selectBusiness('${b.id}')"><div class="row" style="align-items:center;gap:10px"><b style="font-size:20px;line-height:1.35;font-weight:800;color:#ffffff;flex:1;display:block">${esc(shownName)}</b><span class="badge">${b.id===S.activeBizId?'Current':'Open'}</span></div>${admin?`<div style="color:#c8c8c8;margin-top:6px">Admin: ${esc(admin)}</div>`:''}<div style="color:#b5b5b5;margin-top:3px">Business workspace · Login required</div></button>`
  }).join('');
  openSheet(`<h2 style="margin-top:0">Your businesses</h2><p class="mute">Choose a business to sign in, or create another separate workspace.</p>${cards||'<div class="empty">No business workspaces yet.</div>'}<div class="acts"><button class="btn ghost" onclick="openChooser()">Back</button><button class="btn" onclick="newBusinessSetup()">+ Add business</button></div>`,null);
  $('sheet').classList.add('full');
}
function businessSwitcherSheet(){
  if(!BIZ_UNLOCKED)return businessGate();
  save();
  ensureBusinessRegistry();
  const rows=(S.businesses||[]).map((b,i)=>{
    const d=b.data||{};
    const candidates=[d.bizName,d.businessName,d.bizAuth?.businessName,b.auth?.businessName,b.name];
    const nm=candidates.map(v=>String(v??'').trim()).find(v=>v&&!/^business(?: workspace)?$/i.test(v))||`Business ${i+1} · Name not set`;
    const current=b.id===S.activeBizId;
    return `<button class="card" style="width:100%;text-align:left;${current?'border-color:var(--acc)':''}" ${current?'disabled':''} onclick="selectBusiness('${b.id}')"><div class="row" style="align-items:center"><b style="flex:1;color:#fff;font-size:18px;font-weight:800">${esc(nm)}</b><span class="badge">${current?'Current':'Switch'}</span></div></button>`;
  }).join('');
  openSheet(`<h2 style="margin-top:0">Switch business</h2><p class="mute">Choose a business workspace. Each business keeps its own records and team.</p>${rows||'<div class="empty">No other businesses yet.</div>'}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button><button class="btn" onclick="newBusinessSetup()">+ Add business</button></div>`,null);
  $('sheet').classList.add('full');
}
function selectBusiness(id){
  if(!restoreBusiness(id))return toast('Business workspace not found.');
  S.activeBizId=id;
  // A new business always needs its own sign-in; never carry over the previous session.
  BIZ_UNLOCKED=false;clearTimeout(BIZ_LOCK_TIMER);V.tab='home';V.acc=null;V.party=null;V.mat=null;render();
  if(!S.bizAuth){businessGate('legacy');return}
  openBusinessMemberLogin();
}
function openBusinessMemberLogin(){
  AUTH_REQUIRED=true;
  const members=S.team||[];
  openSheet(`<h2 style="margin-top:0">Business login</h2><div class="card"><b>${esc(S.bizName||S.bizAuth?.businessName||'Business')}</b></div><label>Team member</label><select id="bizUser">${members.map(m=>`<option value="${m.id}">${esc(m.name)} · ${RL[m.role]||m.role}</option>`).join('')}</select><label>PIN</label><div class="pin-entry"><input id="bizPin" type="password" inputmode="numeric" maxlength="8" placeholder="Enter your individual PIN"><button class="btn ghost pin-toggle" type="button" onclick="togglePinVisibility('bizPin',this)">Show PIN</button></div><div id="bizAuthMsg" class="mute" aria-live="polite"></div><div class="acts"><button class="btn ghost" onclick="businessRegistryView()">Change business</button><button class="btn" onclick="businessLogin()">Login</button></div>`,null);
  $('sheet').classList.add('full');
}
function newBusinessSetup(){
  openSheet(`<h2 style="margin-top:0">Add a business</h2><p class="mute">Each business has its own projects, transactions, team and reports.</p><label>Business name</label><input id="bizName" placeholder="Enter business name"><label>Admin name</label><input id="bizAdmin" placeholder="Enter Admin name"><label>Create Admin PIN</label><div class="pin-entry"><input id="bizPin" type="password" inputmode="numeric" maxlength="8" placeholder="4–8 digit PIN"><button class="btn ghost pin-toggle" type="button" onclick="togglePinVisibility('bizPin',this)">Show PIN</button></div><label>Confirm PIN</label><input id="bizPin2" type="password" inputmode="numeric" maxlength="8" placeholder="Re-enter PIN"><div id="bizAuthMsg" class="mute"></div><div class="acts"><button class="btn ghost" onclick="businessRegistryView()">Cancel</button><button class="btn" onclick="createAdditionalBusiness()">Create business</button></div>`,null);
  $('sheet').classList.add('full');
}
function createAdditionalBusiness(){
  const name=$('bizName').value.trim(),admin=$('bizAdmin').value.trim(),pin=$('bizPin').value,pin2=$('bizPin2').value,msg=$('bizAuthMsg');
  if(!name||!admin){msg.textContent='Enter the business and Admin names.';return}
  if(!/^\d{4,8}$/.test(pin)){msg.textContent='PIN must be 4–8 digits.';return}
  if(pin!==pin2){msg.textContent='PINs do not match.';return}
  saveActiveBusiness();
  const id=uid(),auth={businessName:name,adminId:'owner',adminPin:pin,createdAt:new Date().toISOString()};
  const fresh={id,name,auth,data:{accounts:[],sources:[],tx:[],reqs:[],log:[],parties:[],bills:[],labour:[],att:{},team:[{id:'owner',name:admin,role:'admin',pin}],mats:[],mm:[],bizAuth:auth,audit:[],bizName:name,name:admin,role:'admin',me:'owner'}};
  S.businesses.push(fresh);Object.assign(S,fresh.data);S.activeBizId=id;
  BIZ_UNLOCKED=true;AUDIT_SNAPSHOT=snapshotForAudit();S.mode='biz';S.setup=true;V.tab='home';V.acc=null;closeSheet();save();armBusinessLock();
}

function snapshotForAudit(){
  const groups={transactions:S.tx||[],projects:(S.accounts||[]).filter(a=>a.kind!=='personal'),
    team:S.team||[],vendors:S.parties||[],materials:S.mats||[],stockMovements:S.mm||[]};
  const out={};
  Object.entries(groups).forEach(([k,arr])=>out[k]=Object.fromEntries(arr.map(x=>[x.id,JSON.stringify(x)])));
  return out;
}
function auditChange(group,id,oldValue,newValue){
  if(!Array.isArray(S.audit))S.audit=[];
  const before=oldValue?JSON.parse(oldValue):null,after=newValue?JSON.parse(newValue):null;
  let action=before&&after?'Updated':before?'Deleted':'Created';
  let detail='';
  if(group==='transactions'){
    const t=after||before;action=before&&after?'Transaction edited':before?'Transaction deleted':'Transaction added';
    detail=`${t.type==='in'?'Cash In':'Cash Out'} · ${t.note||t.cat||'Transaction'} · ${money(t.amt||0)}${before&&after?' | Before: '+(before.note||'')+' '+money(before.amt||0)+' → After: '+(after.note||'')+' '+money(after.amt||0):''}`;
  }else if(group==='projects'){
    const x=after||before;action=`Project ${action.toLowerCase()}`;detail=x.name||'Project';
  }else if(group==='team'){
    const x=after||before;action=`Team member ${action.toLowerCase()}`;detail=(x.name||'Member')+' · '+(RL[x.role]||x.role||'');
  }else{
    const x=after||before;action=`${group} ${action.toLowerCase()}`;detail=x.name||x.note||id;
  }
  S.audit.push({id:uid(),at:new Date().toISOString(),who:S.name||'Unknown user',role:S.role||'unknown',group,action,detail,before,after});
  if(S.audit.length>2000)S.audit=S.audit.slice(-2000);
}
function recordAuditChanges(){
  if(!BIZ_UNLOCKED)return;
  const next=snapshotForAudit(),prev=AUDIT_SNAPSHOT||{};
  Object.keys(next).forEach(group=>{
    const a=prev[group]||{},b=next[group]||{};
    new Set([...Object.keys(a),...Object.keys(b)]).forEach(id=>{if(a[id]!==b[id])auditChange(group,id,a[id],b[id])});
  });
  AUDIT_SNAPSHOT=next;
}
function armBusinessLock(){
  clearTimeout(BIZ_LOCK_TIMER);
  if(!BIZ_UNLOCKED)return;
  BIZ_LOCK_TIMER=setTimeout(()=>lockNow('locked'),LOCK_AFTER_MS);
}
// Single place that locks the business: clears the session, hides all business
// data immediately (render shows the lock screen), then shows the right sheet.
const LOCK_AFTER_MS=5*60*1000;let HIDDEN_AT=0;
function lockNow(reason){
  BIZ_UNLOCKED=false;clearTimeout(BIZ_LOCK_TIMER);V.tab='home';V.acc=null;V.party=null;V.mat=null;
  render();
  if(reason==='locked'){AUTH_REQUIRED=true;businessGate('locked')}else openChooser();
}
function lockBusiness(){lockNow()}
function openChooser(){
  openSheet(`<div style="text-align:center;padding:12px 0"><h2>Welcome to Cash Book</h2><div class="mute">Choose where you want to go.</div></div><div class="grid" style="grid-template-columns:1fr 1fr"><button class="tile" onclick="enterPersonal()"><span class="ti">${appIcon('personal')}</span><b>Personal</b><small class="mute">Open without login</small></button><button class="tile" onclick="businessRegistryView()"><span class="ti">${appIcon('business')}</span><b>Business</b><small class="mute">Login or create</small></button></div>`,null);
  $('sheet').classList.add('full');
}
function ensurePersonalLedger(){
  let personal=(S.accounts||[]).filter(x=>x.kind==='personal');
  let a=personal.find(x=>x.personalLedger===true)||personal[0];
  if(!a){a={id:uid(),name:'Personal transactions',kind:'personal',shared:false,personalLedger:true};S.accounts.push(a)}
  else{
    a.personalLedger=true;
    if(!a.name||a.name==='Personal')a.name='Personal transactions';
    // Keep exactly one Personal ledger; move any older Personal entries into it.
    const duplicates=personal.filter(x=>x.id!==a.id),ids=new Set(duplicates.map(x=>x.id));
    if(ids.size){(S.tx||[]).forEach(t=>{if(ids.has(t.acc))t.acc=a.id});(S.reqs||[]).forEach(t=>{if(ids.has(t.acc))t.acc=a.id});(S.log||[]).forEach(t=>{if(ids.has(t.acc))t.acc=a.id});S.accounts=S.accounts.filter(x=>!ids.has(x.id));}
  }
  return a;
}
function enterPersonal(){
  if(AUTH_REQUIRED){toast('Sign in or return to the business list first.');return}
  // Preserve the currently open business before swapping the shared in-memory view.
  if(S.mode==='biz')saveActiveBusiness();
  BIZ_UNLOCKED=false;clearTimeout(BIZ_LOCK_TIMER);
  if(!S.personalData){S.personalData=makePersonalWorkspaceFromCurrent();}
  loadPersonalWorkspace();
  S.mode='me';V.tab='home';V.acc=ensurePersonalLedger().id;V.party=null;closeSheet();save();
}
function businessGate(reason=''){
  AUTH_REQUIRED=true;
  const title=S.bizAuth?'Business login':'Secure your business';
  const team=(S.team||[]).filter(m=>m.role!=='admin'||S.bizAuth);
  const hasBusiness=!!(S.bizAuth);
  const legacy=(S.accounts||[]).some(a=>a.kind!=='personal');
  const intro=hasBusiness?'Sign in with your individual team PIN.':legacy?'Set an Admin PIN to protect this existing business data.':'Create your business workspace and Admin login.';
  openSheet(`<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">${title}</h2><button class="link" onclick="businessRegistryView()">← Back to businesses</button></div><p class="mute">${intro}</p>${hasBusiness?`<label>Team member</label><select id="bizUser">${(S.team||[]).map(m=>`<option value="${m.id}">${esc(m.name)} · ${RL[m.role]||m.role}</option>`).join('')}</select><label>PIN</label><div class="pin-entry"><input id="bizPin" type="password" inputmode="numeric" maxlength="8" placeholder="Enter your PIN"><button class="btn ghost pin-toggle" type="button" onclick="togglePinVisibility('bizPin',this)">Show PIN</button></div><div id="bizAuthMsg" class="mute" aria-live="polite"></div><div class="acts"><button class="btn" onclick="businessLogin()">Login</button></div>`:
  `<label>Business name</label><input id="bizName" placeholder="Enter business name" value="${legacy?esc(S.bizName||''):''}"><label>Admin name</label><input id="bizAdmin" placeholder="Enter Admin name" value="${esc(S.name||'')}"><label>Create Admin PIN</label><div class="pin-entry"><input id="bizPin" type="password" inputmode="numeric" maxlength="8" placeholder="Create a 4–8 digit PIN"><button class="btn ghost pin-toggle" type="button" onclick="togglePinVisibility('bizPin',this)">Show PIN</button></div><label>Confirm Admin PIN</label><input id="bizPin2" type="password" inputmode="numeric" maxlength="8" placeholder="Re-enter PIN"><div id="bizAuthMsg" class="mute" aria-live="polite"></div><div class="acts"><button class="btn" onclick="createBusiness()">Save and continue</button></div>`}`,null);
  $('sheet').classList.add('full');
  if(reason==='locked')toast('Business locked after 5 minutes of inactivity. Please sign in again.');
}
function createBusiness(){
  const businessName=$('bizName').value.trim(),adminName=$('bizAdmin').value.trim(),pin=$('bizPin').value,pin2=$('bizPin2').value,msg=$('bizAuthMsg');
  if(!businessName||!adminName){msg.textContent='Enter both business name and Admin name.';return}
  if(!/^\d{4,8}$/.test(pin)){msg.textContent='PIN must contain 4 to 8 digits.';return}
  if(pin!==pin2){msg.textContent='The PINs do not match.';return}
  S.bizName=businessName;S.name=adminName;S.bizAuth={businessName,adminId:'owner',adminPin:pin,createdAt:new Date().toISOString()};
  if(!Array.isArray(S.team))S.team=[];
  let owner=S.team.find(m=>m.id==='owner');
  if(!owner){owner={id:'owner',name:adminName,role:'admin',pin};S.team.unshift(owner)}
  owner.name=adminName;owner.role='admin';owner.pin=pin;S.me='owner';S.role='admin';
  BIZ_UNLOCKED=true;AUDIT_SNAPSHOT=snapshotForAudit();S.audit=S.audit||[];
  S.audit.push({id:uid(),at:new Date().toISOString(),who:adminName,role:'admin',group:'security',action:'Business security setup',detail:`Created local business access for ${businessName}`});
  S.setup=true;S.mode='biz';AUTH_REQUIRED=false;V.tab='home';if(!Array.isArray(S.businesses))S.businesses=[];if(!S.activeBizId)S.activeBizId=uid();if(!S.businesses.some(b=>b.id===S.activeBizId))S.businesses.push({id:S.activeBizId,name:businessName,auth:S.bizAuth,data:bizBundle()});closeSheet();save();armBusinessLock();
}
function businessLogin(){
  const id=$('bizUser').value,pin=$('bizPin').value,m=S.team.find(x=>x.id===id),msg=$('bizAuthMsg');
  if(!m||!m.pin){msg.textContent='This member has no PIN. Ask the Admin to set one.';return}
  if(pin!==m.pin){msg.textContent='Incorrect PIN.';return}
  if(id==='owner'&&S.bizAuth&&S.bizAuth.adminPin!==m.pin){S.bizAuth.adminPin=m.pin;const bp=(S.businesses||[]).find(b=>b.id===S.activeBizId);if(bp){bp.auth=bp.auth||{};bp.auth.adminPin=m.pin}}
  S.me=m.id;S.role=m.role;S.name=m.name;S.mode='biz';AUTH_REQUIRED=false;BIZ_UNLOCKED=true;AUDIT_SNAPSHOT=snapshotForAudit();V.tab='home';V.acc=null;closeSheet();save();armBusinessLock();
}
function installBusinessSessionGuards(){
  ['pointerdown','keydown','touchstart','click'].forEach(ev=>window.addEventListener(ev,()=>{if(BIZ_UNLOCKED)armBusinessLock()},{passive:true}));
  // Phones pause timers in the background, so remember when the app was hidden
  // and check the elapsed time when it comes back.
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){if(BIZ_UNLOCKED)HIDDEN_AT=Date.now();return}
    if(BIZ_UNLOCKED&&HIDDEN_AT&&Date.now()-HIDDEN_AT>=LOCK_AFTER_MS)lockNow('locked');
    HIDDEN_AT=0;
  });
}
function auditSheet(){
  if(!isOwner())return toast('Only Admin can view the audit history.');
  const rows=(S.audit||[]).slice().reverse().slice(0,250);
  openSheet(`<h2 style="margin-top:0">Business activity history</h2><p class="mute">Changes recorded on this device, newest first.</p>${rows.length?rows.map(x=>`<div class="tx"><div class="row"><b>${esc(x.action)}</b><span class="mute">${new Date(x.at).toLocaleString()}</span></div><div>${esc(x.detail)}</div><div class="mute">by ${esc(x.who)} · ${esc(RL[x.role]||x.role||'')}</div>${x.before||x.after?`<details><summary>View before / after record</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px">${esc(JSON.stringify({before:x.before,after:x.after},null,2))}</pre></details>`:''}</div>`).join(''):'<div class="empty">No changes recorded yet.</div>'}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button></div>`,null);
}

function render(){
  document.documentElement.setAttribute('data-theme',S.theme==='dark'?'dark':'light');
  // Business data is only ever drawn while a member is signed in. Whatever sheet
  // gets closed (Back, Escape, tapping outside), a locked business shows nothing.
  if(S.mode!=='me'&&!BIZ_UNLOCKED){
    $('app').innerHTML=`<header><h1>Cash Book</h1></header><div class="card" style="text-align:center;padding:36px 16px"><span class="tile" style="display:inline-flex;border:0;box-shadow:none;min-height:0;padding:0;background:none"><span class="ti">${appIcon('business')}</span></span><h2>Business is locked</h2><div class="mute">Sign in to see projects and entries.</div><div class="acts" style="max-width:420px;margin:18px auto 0"><button class="btn ghost" onclick="enterPersonal()">Personal</button><button class="btn" onclick="businessRegistryView()">Sign in</button></div></div>`;
    return;
  }
  const t=V.tab,biz=S.mode!=='me';if(t==='acc'&&V.acc&&!S.accounts.find(a=>a.id===V.acc))V.acc=null;
  const T={home:'Cash Book',projectdash:'Project dashboard',acc:biz?'Projects':'Accounts',src:'Sources',req:'Approvals',hist:biz?'Payments':'History',reports:'Reports',split:'Split money',tools:'Tools',calc:'Calculator',meas:'Measurements',party:'Vendors',lab:'Labour attendance',team:'Team',mat:'Material stock'};
  const M={home:homeView,projectdash:projectDashboardView,acc:()=>V.acc?accView():accList(),src:srcView,req:reqView,hist:()=>listBlock(null),reports:reportView,split:splitView,tools:toolsView,calc:calcView,meas:measView,party:partyView,lab:labView,team:teamView,mat:matView};
  const back=t==='home'?'':t==='acc'&&V.acc?'acc':t==='party'&&V.party?'party':t==='mat'&&V.mat?'mat':['calc','meas'].includes(t)?'tools':'home';
  const ttl=t==='acc'&&V.acc?S.accounts.find(a=>a.id===V.acc).name:t==='party'&&V.party&&S.parties.find(p=>p.id===V.party)?S.parties.find(p=>p.id===V.party).name:T[t];
  $('app').innerHTML=`<header>${back?`<button class="link" style="font-size:26px" onclick="go('${back}')" aria-label="Back">←</button>`:''}<h1>${esc(ttl)}</h1><span style="flex:1"></span>${biz?`<button class="chip" onclick="auditSheet()">Activity</button><button class="chip" onclick="lockBusiness()">Lock</button>`:''}<button class="chip" onclick="settingsSheet()">${biz?(RL[S.role]||'Member'):'Personal'} ⚙</button></header>${M[t]()}`;
  if(t==='split')splitCalc();if(t==='meas')measInit();
}
function projectDashboardView(){
  const projects=acctsM().filter(a=>a.kind!=='personal').map(a=>{
    const tx=S.tx.filter(t=>t.acc===a.id&&t.status!=='pending');
    const inc=sumT(tx,'in'),out=sumT(tx,'out');
    const bills=S.bills.filter(b=>b.proj===a.id);
    const paid= S.tx.filter(t=>t.acc===a.id&&t.party&&t.type==='out'&&t.status!=='pending').reduce((n,t)=>n+t.amt,0);
    const outstanding=Math.max(0,bills.reduce((n,b)=>n+b.amt,0)-paid);
    return {id:a.id,name:a.name,inc,out,balance:inc-out,outstanding,count:tx.length};
  });
  const totals=projects.reduce((z,p)=>({inc:z.inc+p.inc,out:z.out+p.out,balance:z.balance+p.balance,outstanding:z.outstanding+p.outstanding}),{inc:0,out:0,balance:0,outstanding:0});
  return `<div class="report-grid"><div class="kpi"><span>Projects</span><b>${projects.length}</b></div><div class="kpi"><span>Total Cash In</span><b class="in">${money(totals.inc)}</b></div><div class="kpi"><span>Total Cash Out</span><b class="out">${money(totals.out)}</b></div><div class="kpi"><span>Vendor outstanding*</span><b>${money(totals.outstanding)}</b></div></div>
  <div class="card sum"><div class="mute">Net project cash balance</div><div class="big">${money(totals.balance)}</div><div class="mute">Approved transactions only</div></div>
  <h2>Project-wise summary</h2>
  ${projects.length?projects.map(p=>`<div class="card"><div class="row"><b>${esc(p.name)}</b><b>${money(p.balance)}</b></div><div class="row mute"><span class="in">${money(p.inc)} In</span><span class="out">${money(p.out)} Out</span></div><div class="row mute"><span>${p.count} approved entries</span><span>Vendor due ${money(p.outstanding)}</span></div><div class="acts"><button class="btn ghost" onclick="V.acc='${p.id}';go('acc')">Open project</button></div></div>`).join(''):'<div class="empty">No projects available yet.</div>'}
  <div class="mute" style="margin:10px 2px">*Vendor outstanding is calculated from recorded vendor bills less recorded payments. It is a simple ledger estimate, not a verified supplier statement.</div>
  <button class="btn" style="width:100%" onclick="go('reports')">Open reports</button>`;
}
function appIcon(key){
  const paths={
    business:'<path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-7h6v7M8 10h.01M16 10h.01"/>',
    personal:'<circle cx="12" cy="8" r="3.5"/><path d="M5 21c.5-4 3-6 7-6s6.5 2 7 6"/>',
    tools:'<path d="M14 6l4 4M5 19l7-7M14 4a4 4 0 0 0 5 5l-8 8-4-4 8-8a4 4 0 0 0-1-1z"/><path d="M4 20l2-2"/>',
    data:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 16v-4m4 4V8m4 8v-6"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="M19 13.5l2 1.2-2 3.4-2.2-1a8 8 0 0 1-2 .9l-.4 2.4h-4.8l-.4-2.4a8 8 0 0 1-2-.9l-2.2 1-2-3.4 2-1.2a8 8 0 0 1 0-2.3l-2-1.2 2-3.4 2.2 1a8 8 0 0 1 2-.9l.4-2.4h4.8l.4 2.4a8 8 0 0 1 2 .9l2.2-1 2 3.4-2 1.2a8 8 0 0 1 0 2.3z"/>',
    projects:'<path d="M3 20h18M5 20V9l7-5 7 5v11M9 20v-6h6v6"/>',
    payments:'<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    reports:'<path d="M4 20V10m5 10V4m5 16v-7m5 7V7"/>',
    vendors:'<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.3-4 2.2-6 6-6s5.7 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    labour:'<circle cx="12" cy="7" r="3"/><path d="M5 20c.4-4.5 2.7-7 7-7s6.6 2.5 7 7M4 5l2-2m12 0 2 2"/>',
    approvals:'<path d="M5 3h11l3 3v15H5zM8 11l2 2 4-4M8 17h8"/>',
    sources:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    materials:'<path d="M3 8l9-5 9 5-9 5-9-5zM3 8v9l9 4 9-4V8M12 13v8"/>',
    team:'<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.4-4 2.3-6 6-6s5.6 2 6 6m1-5c3 0 4.7 1.5 5 4"/>',
    accounts:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h4"/>',
    split:'<path d="M7 7h10l-3-3m3 3-3 3M17 17H7l3-3m-3 3 3 3"/>',
    history:'<path d="M4 12a8 8 0 1 0 2-5.3L4 9"/><path d="M4 4v5h5m3-1v4l3 2"/>',
    calculator:'<rect x="5" y="3" width="14" height="18" rx="2"/><rect x="8" y="6" width="8" height="3" rx="1"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"/>',
    measure:'<path d="M3 7h18v10H3z"/><path d="M7 7v4m4-4v2m4-2v4m4-4v2"/>'
  };
  const map={'calculator':'calculator','measure':'measure','🏗':'business','👤':'personal','🧮':'tools','📊':'data','⚙️':'settings','🏢':'projects','🧾':'payments','📈':'reports','🤝':'vendors','👷':'labour','✅':'approvals','💼':'sources','📦':'materials','👥':'team','👛':'accounts','➗':'split'};
  const k=map[key]||'reports';return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[k]||paths.reports}</svg>`;
}
function homeView(){
  const biz=S.mode!=='me',ids=acctsM().map(a=>a.id),l=S.tx.filter(t=>ids.includes(t.acc)&&t.status!=='pending'),i=sumT(l,'in'),o=sumT(l,'out');
  const tile=(ic,lb,act,b)=>`<button class="tile" onclick="${act}"><span class="ti">${appIcon(ic)}</span><span>${lb}</span>${b?`<span class="badge tb">${b}</span>`:''}</button>`;
  const sw=`<div class="mode-switch" role="group" aria-label="Choose account type"><button type="button" class="${biz?'on':''}" aria-pressed="${biz}" onclick="setMode('biz')"><span class="mode-icon">${appIcon('🏗')}</span><span>Business</span></button><button type="button" class="${!biz?'on':''}" aria-pressed="${!biz}" onclick="setMode('me')"><span class="mode-icon">${appIcon('👤')}</span><span>Personal</span></button></div>`;
  const businessPicker=biz?`<button class="card" type="button" onclick="businessSwitcherSheet()" style="width:100%;text-align:left;margin-top:10px"><div class="row" style="align-items:center"><div style="min-width:0;flex:1"><div class="mute">Current business</div><b style="display:block;color:var(--ink);font-size:18px;font-weight:800;line-height:1.35;letter-spacing:.1px;text-shadow:0 0 1px currentColor">${esc(S.bizName||S.bizAuth?.businessName||'Business workspace')}</b></div><span class="chip">Switch ▾</span></div></button>`:'';
  const common=tile('🧮','Tools',"go('tools')")+tile('📊','Excel and backup','dataSheet()')+tile('⚙️','Settings','settingsSheet()');
  return sw+businessPicker+`<div class="card sum"><div class="mute">${biz?'Business':'Personal'} balance</div><div class="big">${money(i-o)}</div>${three(i,o)}</div>${!biz?`<button class="btn" style="width:100%;margin:2px 0 12px" onclick="V.acc=ensurePersonalLedger().id;editTx()">＋ Add transaction</button>`:''}<div class="card"><div class="row"><b>Quick snapshot</b><button class="link" onclick="go('reports')">View reports →</button></div><div class="mute">${biz?acctsM().length+' active projects': 'Personal ledger'} · ${l.length} approved entries</div></div><div class="grid">`+(biz?tile('📊','Project dashboard',"go('projectdash')")+tile('🏢','Projects',"go('acc')")+tile('🧾','Payments',"go('hist')")+tile('📈','Reports',"go('reports')")+tile('🤝','Vendors',"go('party')")+tile('👷','Labour',"go('lab')")+tile('✅','Approvals',"go('req')",S.reqs.length+pendT().length)+tile('💼','Sources',"go('src')")+tile('📦','Materials',"go('mat')")+tile('👥','Team',"go('team')"):tile('➗','Split money',"go('split')")+tile('🧾','History',"go('hist')")+tile('📈','Reports',"go('reports')")+tile('💼','Sources',"go('src')"))+common+`</div>`;
}
function accList(){
  const L=acctsM(),w=S.mode==='me'?'account':'project';
  let h=L.length?'':`<div class="empty">No ${w}s yet.</div>`;
  L.forEach(a=>{const l=S.tx.filter(t=>t.acc===a.id&&t.status!=='pending');h+=`<div class="card" onclick="openAcc('${a.id}')" style="cursor:pointer"><div class="row"><b>${esc(a.name)}</b><b>${money(sumT(l,'in')-sumT(l,'out'))}</b></div><div class="row mute" style="margin-top:4px"><span class="in">${money(sumT(l,'in'))} In</span><span class="out">${money(sumT(l,'out'))} Out</span></div></div>`});
  return h+`<button class="btn fab" onclick="addAcc()">+ New ${w}</button>`;
}
function txRow(t,sa){
  const p=S.reqs.find(r=>r.tx===t.id),a=S.accounts.find(x=>x.id===t.acc)||{},pt=S.parties.find(x=>x.id===t.party),pd=t.status==='pending',lock=p||(pd&&!isAdmin());
  const dateText=fmtD(t.date),timeText=t.time?new Date(`2000-01-01T${t.time}`).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Time not recorded';
  const details=[sa?esc(a.name):'',t.cat?esc(t.cat):'',t.mode?esc(t.mode):'',pt&&t.note?esc(t.note):'',srcName(t.src)?esc(srcName(t.src)):''].filter(Boolean);
  return `<div class="tx" style="border-left-color:var(--${t.type==='in'?'acc':'bad'})"><div class="row"><div style="min-width:0;flex:1"><b>${t.type==='out'&&pt?'Paid to '+esc(pt.name):esc(t.note||(t.type==='in'?'Money in':'Money out'))}</b><div class="tx-meta"><span>${dateText}</span><span class="tx-time">◷ ${timeText}</span>${details.length?`<span>${details.join(' · ')}</span>`:''}<span>by ${esc(t.by)}</span></div></div><b class="${t.type} tx-amount">${t.type==='in'?'+':'−'}${money(t.amt)}</b></div><div class="row tx-actions">${pd?'<span class="tag p">Pending for approval</span>':p?`<span class="tag p">${p.action==='delete'?'Delete':'Edit'} waiting for approval</span>`:'<span></span>'}<span>${t.photo?`<button class="link" onclick="viewBill('${t.id}')">Bill</button>`:''}${lock?'':`<button class="link" onclick="editTx('${t.id}')">Edit</button><button class="link" onclick="copyTx('${t.id}')">Copy</button><button class="link" style="color:var(--bad)" onclick="delTx('${t.id}')">Delete</button>`}</span></div></div>`;
}
function copyTx(id){
  const t=S.tx.find(x=>x.id===id);
  if(!t||!canAccessProject(t.acc))return toast('You are not assigned to this project.');
  const allowed=S.accounts.filter(a=>canAccessProject(a.id));
  if(!allowed.length)return toast('No project available for copying.');
  const options=allowed.map(a=>`<option value="${a.id}" ${a.id===t.acc?'selected':''}>${esc(a.name)}${a.id===t.acc?' (same project)':''}</option>`).join('');
  openSheet(`<h2 style="margin-top:0">Copy transaction</h2>
    <div class="mute">A new transaction will be created. The original transaction will remain unchanged.</div>
    <div class="card"><b>${esc(t.note||(t.type==='in'?'Money in':'Money out'))}</b><div class="mute">${money(t.amt)} · ${fmtD(t.date)} · ${t.type==='in'?'Cash In':'Cash Out'}</div></div>
    <label>Copy to project</label><select id="copyProject">${options}</select>
    <div class="mute">Date, amount, category, notes and payment details will be copied. You can edit the new entry afterwards.</div>
    <div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="S._cb()">Copy transaction</button></div>`,()=>{
      const dest=$('copyProject').value;
      const target=S.accounts.find(a=>a.id===dest);
      if(!target||!canAccessProject(dest)){closeSheet();return toast('You are not assigned to the selected project.')}
      const d={type:t.type,amt:t.amt,note:t.note||'',cat:t.cat||'',src:t.src||'',date:t.date||today(),time:t.time||'',photo:t.photo||'',mode:t.mode||'',party:t.party||''};
      const status=(S.mode!=='me'&&!isAdmin()&&d.type==='out')?'pending':'ok';
      const copy=Object.assign({id:uid(),acc:dest,by:who(),status},d);
      S.tx.push(copy);
      logIt(dest,'Copied transaction',desc(copy)+' · copied from '+((S.accounts.find(a=>a.id===t.acc)||{}).name||'another project'));
      closeSheet();save();toast('Transaction copied.');
    });
}
function reqView(){
  const pt=pendT().filter(t=>canAccessProject(t.acc));if(!pt.length)return reqView0();
  return pt.map(t=>{const a=S.accounts.find(x=>x.id===t.acc)||{},pr=S.parties.find(x=>x.id===t.party);return `<div class="card"><div class="row"><b>Expense</b><b class="out">${money(t.amt)}</b></div><div class="mute">${esc(a.name)}${pr?' · '+esc(pr.name):''}${t.note?' · '+esc(t.note):''} · by ${esc(t.by)} · ${fmtD(t.date)}</div>${isAdmin()?`<div class="acts"><button class="btn ghost sm" onclick="decide('${t.id}',false)">Reject</button><button class="btn sm" onclick="decide('${t.id}',true)">Approve</button></div>`:''}</div>`}).join('')+(S.reqs.length?reqView0():'');
}
function decide(id,ok){
  if(!isAdmin())return;const t=S.tx.find(x=>x.id===id);if(!t||!canAccessProject(t.acc))return toast('You are not assigned to this project.');
  logIt(t.acc,ok?'Approved expense':'Rejected expense',desc(t)+' (by '+t.by+')');
  if(ok)t.status='ok';else S.tx=S.tx.filter(x=>x.id!==id);save();
}
function partyView(){
  const p=V.party&&S.parties.find(x=>x.id===V.party);
  if(!p){V.party=null;return (S.parties.length?S.parties.map(x=>`<div class="card" onclick="V.party='${x.id}';pushRoute();render();window.scrollTo(0,0)" style="cursor:pointer"><div class="row"><div><b>${esc(x.name)}</b><div class="mute">${x.type}</div></div><div><b class="out">${money(ptBill(x.id)-ptPaid(x.id))}</b><div class="mute" style="text-align:right">To pay</div></div></div></div>`).join(''):'<div class="empty">Add contractors and suppliers to track what you owe them.</div>')+`<button class="btn fab" onclick="addParty()">+ New vendor</button>`}
  const b=ptBill(p.id),d=ptPaid(p.id);
  const rows=[...S.bills.filter(x=>x.party===p.id&&(!x.proj||canAccessProject(x.proj))).map(x=>({d:x.date,l:'Bill'+(x.note?' · '+x.note:''),a:x.amt,c:'out'})),...S.tx.filter(t=>t.party===p.id&&t.type==='out'&&canAccessProject(t.acc)).map(t=>({d:t.date,l:'Paid'+(t.mode?' · '+t.mode:'')+(t.note?' · '+t.note:'')+(t.status==='pending'?' (pending)':''),a:t.amt,c:'in'}))].sort((x,y)=>y.d.localeCompare(x.d));
  return `<div class="card sum"><div class="mute">${p.type} · To pay</div><div class="big">${money(b-d)}</div><div class="three"><div><b>${money(b)}</b><div class="mute">Billed</div></div><div><b class="in">${money(d)}</b><div class="mute">Paid</div></div></div></div><div class="acts"><button class="btn ghost" onclick="addBill('${p.id}')">+ Bill</button><button class="btn" onclick="payParty('${p.id}')">Pay</button></div><div class="card">${rows.length?rows.map(r=>`<div class="tx"><div class="row"><div><b>${esc(r.l)}</b><div class="mute">${fmtD(r.d)}</div></div><b class="${r.c}">${money(r.a)}</b></div></div>`).join(''):'<div class="empty">No bills or payments yet.</div>'}</div>${isAdmin()?`<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delParty('${p.id}')">Remove vendor</button></div>`:''}`;
}
function addParty(){if(!canManage())return toast('Only managers and above can add this.');formSheet('New vendor',`<label>Name</label><input id="f1" placeholder="e.g. Mohanlal"><label>Type</label><select id="f2"><option>Contractor</option><option>Supplier</option><option>Other</option></select>`,'Add vendor',()=>{const n=$('f1').value.trim();if(!n)return $('f1').focus();S.parties.push({id:uid(),name:n,type:$('f2').value});closeSheet();save()})}
function delParty(id){if(!isAdmin())return toast('Only an admin can remove a vendor.');S.parties=S.parties.filter(p=>p.id!==id);S.bills=S.bills.filter(b=>b.party!==id);S.tx.forEach(t=>{if(t.party===id)t.party=''});V.party=null;save()}
function addBill(id){if(!canManage())return toast('Only managers and above can add a bill.');const projects=acctsM().filter(a=>a.kind!=='personal');formSheet('New bill',`<div class="mute">Work done or material taken that you still have to pay for.</div><label>Project</label><select id="f4">${projects.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><label>Amount</label><input id="f1" inputmode="decimal"><label>Note</label><input id="f2" placeholder="e.g. Cement 25 bags"><label>Date</label><input id="f3" type="date" value="${today()}">`,'Add bill',()=>{const a=ev($('f1').value);if(!(a>0))return $('f1').focus();if(!projects.length)return toast('Create or get access to a project first.');S.bills.push({id:uid(),party:id,proj:$('f4').value,amt:r2(a),note:$('f2').value.trim(),date:$('f3').value||today()});closeSheet();save()})}
function payParty(id){
  const L=acctsM();if(!L.length)return toast('Create a project first.');
  formSheet('Pay vendor',`<label>Amount</label><input id="f1" inputmode="decimal"><label>From project</label><select id="f2">${L.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><label>Payment mode</label><select id="f3">${MODES.map(m=>`<option>${m}</option>`).join('')}</select><label>Note</label><input id="f4"><label>Date</label><input id="f5" type="date" value="${today()}">`,isAdmin()?'Pay':'Send for approval',()=>{
    const a=ev($('f1').value);if(!(a>0))return $('f1').focus();const p=S.parties.find(x=>x.id===id),n=new Date();
    const t={id:uid(),acc:$('f2').value,type:'out',amt:r2(a),note:$('f4').value.trim(),cat:p.type==='Supplier'?'Suppliers payment':p.type==='Contractor'?'Contractor’s payment':'Other',mode:$('f3').value,party:id,date:$('f5').value||today(),time:String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0'),by:who(),status:isAdmin()?'ok':'pending'};
    S.tx.push(t);logIt(t.acc,'Added',desc(t));closeSheet();save()});
}
function labDay(n){const d=new Date(LD+'T12:00:00');d.setDate(d.getDate()+n);LD=ymd(d);render()}
function mark(id,k){if(!canManage())return toast('Only managers and above can update attendance.');const d=S.att[LD]=S.att[LD]||{};if(d[id]===k)delete d[id];else d[id]=k;save()}
function addLab(){if(!canManage())return toast('Only managers and above can add this.');formSheet('New worker',`<label>Name</label><input id="f1"><label>Daily wage</label><input id="f2" inputmode="decimal">`,'Add worker',()=>{const n=$('f1').value.trim(),r=ev($('f2').value);if(!n)return $('f1').focus();if(!(r>=0))return $('f2').focus();S.labour.push({id:uid(),name:n,rate:r});closeSheet();save()})}
function delLab(id){if(!isAdmin())return toast('Only the admin can remove a worker.');S.labour=S.labour.filter(l=>l.id!==id);save()}
function labView(){
  const day=S.att[LD]||{},ml=LD.slice(0,7);let P=0,A=0,H=0,pay=0;
  S.labour.forEach(l=>{const c=day[l.id];if(c==='P'||c==='OT')P++;else if(c==='A')A++;else if(c==='H')H++;pay+=wage(l,c)});
  const mon=l=>Object.keys(S.att).filter(d=>d.startsWith(ml)).reduce((s,d)=>s+wage(l,S.att[d][l.id]),0);
  return `<div class="card"><div class="drow"><button class="link" onclick="labDay(-1)">‹</button><input type="date" value="${LD}" onchange="LD=this.value||today();render()"><button class="link" onclick="labDay(1)">›</button></div></div><div class="card sum"><div class="three" style="margin:0;padding:0;border:0"><div><b class="in">${P}</b><div class="mute">Present</div></div><div><b class="out">${A}</b><div class="mute">Absent</div></div><div><b>${H}</b><div class="mute">Half day</div></div><div><b>${money(pay)}</b><div class="mute">To pay</div></div></div></div>`+(S.labour.length?S.labour.map(l=>{const c=day[l.id],b=k=>`<button class="${c===k?'on-'+k:''}" onclick="mark('${l.id}','${k}')">${k}</button>`;return `<div class="card"><div class="row"><b>${esc(l.name)}</b><b>${money(wage(l,c))}</b></div><div class="mute">${money(l.rate)} a day · this month ${money(mon(l))} <button class="link" onclick="delLab('${l.id}')">Remove</button></div><div class="chips">${b('P')}${b('A')}${b('H')}${b('OT')}</div></div>`}).join(''):'<div class="empty">No workers yet. Tap + Add worker.</div>')+`<div class="mute" style="text-align:center">P full day · H half day · OT full day plus overtime (1.5×)</div><button class="btn fab" onclick="addLab()">+ Add worker</button>`;
}
function ensureTeam(){
  let changed=false;
  if(!Array.isArray(S.team))S.team=[];
  let owner=S.team.find(m=>m.id==='owner');
  if(!owner){
    owner={id:'owner',name:S.name||'Owner',role:'admin',pin:''};
    S.team.unshift(owner);changed=true;
  }else{
    owner.role='admin';
    if(!owner.name)owner.name=S.name||'Owner';
  }
  if(!S.me){S.me='owner';changed=true;}
  if(changed){
    S.updatedAt=Date.now();
    try{localStorage.setItem(KEY,JSON.stringify(S));}catch(e){}
    persistDB();
  }
}
function switchSheet(){ensureTeam();openSheet(`<h2 style="margin-top:0">Switch user</h2>${S.team.map(m=>`<button class="card" style="width:100%;text-align:left;color:var(--ink);display:block" onclick="pickUser('${m.id}')"><b>${esc(m.name)}</b> <span class="mute">${RL[m.role]}${m.pin?' · PIN set':''}${m.id===S.me?' · you':''}</span></button>`).join('')}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Close</button></div>`,null)}
function togglePinVisibility(id,btn){
  const field=$(id);if(!field)return;
  const reveal=field.type==='password';field.type=reveal?'text':'password';
  if(btn){btn.textContent=reveal?'Hide PIN':'Show PIN';btn.setAttribute('aria-pressed',String(reveal));}
}
function pickUser(id){
  const m=S.team.find(x=>x.id===id);if(!m)return;
  if(id===S.me)return closeSheet();
  if(!m.pin)return toast('Ask the admin to set a PIN for '+m.name+' before switching to this account.');
  formSheet('PIN for '+esc(m.name),`<div class="pin-entry"><input id="f1" type="password" inputmode="numeric" maxlength="8" placeholder="Enter PIN" autocomplete="off"><button type="button" class="btn ghost pin-toggle" onclick="togglePinVisibility('f1',this)" aria-pressed="false">Show PIN</button></div>`,'Continue',()=>{
    if($('f1').value===m.pin)doSwitch(m);
    else{$('f1').value='';$('f1').placeholder='Wrong PIN, try again';$('f1').focus()}
  });
  setTimeout(()=>{const f=$('f1');if(f){f.focus({preventScroll:true});f.scrollIntoView({block:'center',behavior:'smooth'})}},180);
}
function doSwitch(m){S.me=m.id;S.role=m.role;S.name=m.name;V.tab='home';closeSheet();save()}

function manageProjectTeam(projectId){
  if(!isOwner())return toast('Only the admin can manage project assignments.');
  const a=S.accounts.find(x=>x.id===projectId);if(!a)return;
  const fields=S.team.filter(m=>m.role!=='admin').map(m=>`<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="projectmember" value="${m.id}" ${Array.isArray(m.projectIds)&&m.projectIds.includes(projectId)?'checked':''} style="width:auto">${esc(m.name)} <span class="mute">· ${RL[m.role]}</span></label>`).join('');
  openSheet(`<h2 style="margin-top:0">Team · ${esc(a.name)}</h2><div class="mute">Select the people who can access this project. Members may belong to multiple projects. Each selected person can see only their assigned projects.</div>${fields||'<div class="empty">No team members yet.</div>'}<div class="acts"><button class="btn ghost" onclick="closeSheet()">Cancel</button><button class="btn" onclick="saveProjectTeam('${projectId}')">Save assignments</button></div>`,null);
}
function saveProjectTeam(projectId){
  if(!isOwner())return toast('Only the admin can manage project assignments.');
  const selected=[...document.querySelectorAll('.projectmember:checked')].map(x=>x.value);
  S.team.forEach(m=>{if(m.role==='admin')return;if(!Array.isArray(m.projectIds))m.projectIds=[];m.projectIds=m.projectIds.filter(id=>id!==projectId);if(selected.includes(m.id))m.projectIds.push(projectId)});
  closeSheet();save();
}

function teamView(){
  ensureTeam();
  return S.team.map(m=>`<div class="card" ${isOwner()?`onclick="editMember('${m.id}')" style="cursor:pointer"`:''}><div class="row"><div><b>${esc(m.name)}</b><div class="mute">${RL[m.role]}${m.pin?' · PIN set':''}</div></div>${m.id===S.me?'<span class="tag">you</span>':''}</div></div>`).join('')+`<div class="mute" style="margin:10px 4px"><b>Security note:</b> PINs are a local app access gate, not device encryption. Anyone with direct access to this browser profile or its storage may be able to access the data. Keep the device locked and export backups safely.</div><div class="mute" style="margin:10px 4px"><b>Admin</b> does everything. <b>Accountant</b> approves expenses and edits directly. <b>Manager</b> adds projects, vendors, workers and materials. <b>Staff</b> adds entries only. Manager and Staff expenses wait for approval. Add members here to this existing business and assign their projects; they do not need to create another business on this device. Cross-phone invitations and approval require a shared cloud database and are not available in this offline file.</div><div style="text-align:center"><button class="link" onclick="switchSheet()">Switch user</button></div>${isOwner()?`<button class="btn fab" onclick="editMember()">+ New member</button>`:''}`;
}
function editMember(id){
  if(!isOwner())return toast('Only the admin can manage team members.');
  ensureTeam();const m=id?S.team.find(x=>x.id===id):null,own=m&&m.id==='owner';
  const assignments=S.accounts.filter(a=>a.kind!=='personal').map(a=>`<label class="row" style="justify-content:flex-start;color:var(--ink)"><input type="checkbox" class="memberproject" value="${a.id}" ${m&&(Array.isArray(m.projectIds)?m.projectIds.includes(a.id):true)?'checked':''} style="width:auto">${esc(a.name)}</label>`).join('');
  formSheet(m?'Edit member':'New member',`<label>Name</label><input id="f1" value="${esc(m?m.name:'')}">${own?'':`<label>Role</label><select id="f2">${['manager','accountant','staff','admin'].map(r=>`<option value="${r}" ${m&&m.role===r?'selected':''}>${RL[r]}</option>`).join('')}</select>`}<label>PIN (required to switch into this account)</label><div class="pin-entry"><input id="f3" type="password" inputmode="numeric" maxlength="8" autocomplete="off" value="${esc(m?m.pin:'')}"><button type="button" class="btn ghost pin-toggle" onclick="togglePinVisibility('f3',this)" aria-pressed="false">Show PIN</button></div>${!own&&m?.role!=='admin'?`<h3>Project access</h3><div class="mute">Select every project this person should access. The same person can be assigned to multiple projects.</div>${assignments||'<div class="mute">Create a project first.</div>'}`:''}${m&&!own?`<div style="margin-top:10px"><button class="link" style="color:var(--bad)" onclick="delMember('${m.id}')">Remove member</button></div>`:''}`,'Save',()=>{
    const n=$('f1').value.trim();if(!n)return $('f1').focus();const pin=$('f3').value.replace(/\D/g,'');
    const role=own?'admin':$('f2').value;
    if(!pin&&!(m&&m.pin))return toast('Set a PIN before saving this team member.');
    const projectIds=role==='admin'?[]:[...document.querySelectorAll('.memberproject:checked')].map(x=>x.value);
    if(m){m.name=n;m.pin=pin||m.pin||'';if(own&&S.bizAuth)S.bizAuth.adminPin=m.pin;if(own&&S.businesses){const bp=S.businesses.find(b=>b.id===S.activeBizId);if(bp){bp.auth=bp.auth||{};bp.auth.adminPin=m.pin;if(bp.data){bp.data.bizAuth=bp.data.bizAuth||{};bp.data.bizAuth.adminPin=m.pin;const owner=bp.data.team?.find(x=>x.id==='owner');if(owner)owner.pin=m.pin;}}}if(!own)m.role=role;if(role!=='admin')m.projectIds=projectIds;if(m.id===S.me){S.name=n;S.role=m.role}}
    else S.team.push({id:uid(),name:n,role,pin,projectIds});
    closeSheet();save()});
}
function delMember(id){if(!isOwner())return toast('Only the admin can remove team members.');if(id==='owner')return toast('The owner account cannot be removed.');S.team=S.team.filter(x=>x.id!==id);closeSheet();save()}
function matStock(id){const l=S.mm.filter(x=>x.mat===id&&(!x.proj||canAccessProject(x.proj)));return{r:l.filter(x=>x.kind==='in').reduce((s,x)=>s+x.qty,0),u:l.filter(x=>x.kind==='out').reduce((s,x)=>s+x.qty,0)}}
const nf=n=>(+n.toFixed(3)).toLocaleString();
function matView(){
  const m=V.mat&&S.mats.find(x=>x.id===V.mat);
  if(!m){V.mat=null;return (S.mats.length?S.mats.map(x=>{const k=matStock(x.id);return `<div class="card" onclick="V.mat='${x.id}';pushRoute();render();window.scrollTo(0,0)" style="cursor:pointer"><div class="row"><b>${esc(x.name)}</b><b class="${k.r-k.u<=0?'out':''}">${nf(k.r-k.u)} ${esc(x.unit)}</b></div><div class="row mute" style="margin-top:4px"><span>Received ${nf(k.r)}</span><span>Used ${nf(k.u)}</span></div></div>`}).join(''):'<div class="empty">Add materials like cement or steel to track what is on site.</div>')+`<button class="btn fab" onclick="addMat()">+ New material</button>`}
  const k=matStock(m.id),rows=S.mm.filter(x=>x.mat===m.id&&(!x.proj||canAccessProject(x.proj))).sort((a,b)=>b.date.localeCompare(a.date));
  return `<div class="card sum"><div class="mute">${esc(m.name)} in stock</div><div class="big">${nf(k.r-k.u)} ${esc(m.unit)}</div><div class="three"><div><b class="in">${nf(k.r)}</b><div class="mute">Received</div></div><div><b class="out">${nf(k.u)}</b><div class="mute">Used</div></div></div></div><div class="acts"><button class="btn ghost" onclick="moveMat('${m.id}','out')">− Used</button><button class="btn" onclick="moveMat('${m.id}','in')">+ Received</button></div><div class="card">${rows.length?rows.map(x=>{const pr=S.accounts.find(a=>a.id===x.proj);return `<div class="tx"><div class="row"><div><b>${x.kind==='in'?'Received':'Used'}${pr?' · '+esc(pr.name):''}</b><div class="mute">${fmtD(x.date)}${x.note?' · '+esc(x.note):''} · by ${esc(x.by)}</div></div><b class="${x.kind==='in'?'in':'out'}">${x.kind==='in'?'+':'−'}${nf(x.qty)}</b></div>${isAdmin()?`<div style="text-align:right"><button class="link" style="color:var(--bad)" onclick="delMove('${x.id}')">Delete</button></div>`:''}</div>`}).join(''):'<div class="empty">No movements yet.</div>'}</div>${isOwner()?`<div style="text-align:center"><button class="link" style="color:var(--bad)" onclick="delMat('${m.id}')">Remove material</button></div>`:''}`;
}
function addMat(){if(!canManage())return toast('Only managers and above can add materials.');formSheet('New material',`<label>Name</label><input id="f1" placeholder="Cement"><label>Unit</label><input id="f2" list="units" placeholder="bags, kg, tonne…"><datalist id="units"><option>bags</option><option>kg</option><option>tonne</option><option>pieces</option><option>sq ft</option><option>litre</option></datalist>`,'Add material',()=>{const n=$('f1').value.trim(),u=$('f2').value.trim()||'units';if(!n)return $('f1').focus();S.mats.push({id:uid(),name:n,unit:u});closeSheet();save()})}
function moveMat(id,kind){
  if(!canManage())return toast('Only managers and above can update material stock.');
  const m=S.mats.find(x=>x.id===id),L=acctsM().filter(a=>a.kind!=='personal');
  formSheet(kind==='in'?'Material received':'Material used',`<label>Quantity (${esc(m.unit)})</label><input id="f1" inputmode="decimal"><label>Project / site</label><select id="f2"><option value="">Not specified</option>${L.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><label>Note</label><input id="f3" placeholder="Supplier, challan no., use…"><label>Date</label><input id="f4" type="date" value="${today()}">`,'Save',()=>{
    const q=ev($('f1').value);if(!(q>0))return $('f1').focus();
    if(kind==='out'){const k=matStock(id);if(q>k.r-k.u+1e-9)return toast('Only '+nf(k.r-k.u)+' '+m.unit+' in stock.')}
    S.mm.push({id:uid(),mat:id,proj:$('f2').value,kind,qty:q,note:$('f3').value.trim(),date:$('f4').value||today(),by:who()});closeSheet();save()});
}
function delMove(id){if(!isAdmin())return toast('Only an admin can delete stock movements.');S.mm=S.mm.filter(x=>x.id!==id);save()}
function delMat(id){if(!isOwner())return toast('Only the admin can remove a material.');S.mats=S.mats.filter(x=>x.id!==id);S.mm=S.mm.filter(x=>x.mat!==id);V.mat=null;save()}

// Android browser/PWA Back handling.
(function installAndroidBackNavigation(){
  let exitingArmed = false;
  try { history.replaceState(routeSnapshot(), '', location.href); } catch(e) {}
  window.addEventListener('popstate', function(event){
    const sheet = $('sheet');
    if(sheet && !sheet.hidden){
      closeSheet();
      try { history.pushState(routeSnapshot(), '', '#cashbook'); } catch(e) {}
      return;
    }
    if(event.state && event.state.cashBookRoute){
      restoreRoute(event.state);
      exitingArmed = false;
      return;
    }
    if(V.tab !== 'home' || V.acc || V.party || V.mat){
      restoreRoute({cashBookRoute:true,tab:'home'});
      try { history.pushState(routeSnapshot(), '', '#cashbook'); } catch(e) {}
      exitingArmed = false;
      return;
    }
    if(!exitingArmed){
      exitingArmed = true;
      toast('Press Back again to exit Cash Book Pro.');
      try { history.pushState(routeSnapshot(), '', '#cashbook'); } catch(e) {}
      setTimeout(()=>{exitingArmed=false},2200);
    }
  });
  window.addEventListener('keydown', function(e){
    if(e.key!=='Escape' && e.key!=='Backspace') return;
    const target=e.target, editable=target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if(e.key==='Backspace' && editable) return;
    const sheet=$('sheet');
    if(AUTH_REQUIRED){e.preventDefault();e.stopPropagation();toast('Business login is required.');return;}
    if(sheet && !sheet.hidden){e.preventDefault();closeSheet();return;}
    if(V.tab!=='home' || V.acc || V.party || V.mat){e.preventDefault();restoreRoute({cashBookRoute:true,tab:'home'});}
  });
})();

render();
installBusinessSessionGuards();
// Restore IndexedDB before the first save. Saving the initial in-memory state
// before hydration completed could overwrite the user's previously saved data.
(async function bootCashBook(){
  await hydrateDB();
  // Skip the first-run Welcome/theme/currency/name sheet. Keep Night + INR defaults.
  // The Personal/Business chooser and Business member PIN login remain available.
  if(!S.setup){S.setup=true;S.theme='dark';S.cur='₹';S.code='INR';}
  if(S.mode==='me'&&!S.personalData)S.personalData=makePersonalWorkspaceFromCurrent();
  ensureBusinessRegistry();
  if(S.mode==='me'&&S.personalData)loadPersonalWorkspace();
  save();
  openChooser();
})().catch(e=>{
  console.error('Cash Book startup failed',e);
  toast('Could not restore saved data. Do not clear browser data; close and reopen the app.');
  openChooser();
});

