const API="/api";
const PLAYER_CACHE_KEY="nba_arena_players_cache_v2";
function readLocalPlayerSnapshot(){try{const raw=localStorage.getItem(PLAYER_CACHE_KEY);if(!raw)return null;const saved=JSON.parse(raw);if(!Array.isArray(saved.players)||!saved.players.length)return null;if(Date.now()-Number(saved.savedAt||0)>7*24*60*60*1000)return null;return saved}catch{return null}}
const localPlayerSnapshot=readLocalPlayerSnapshot();
function saveLocalPlayerSnapshot(payload){if(!payload||payload.source!=="ESPN"||!Array.isArray(payload.players)||payload.players.length<100)return;try{localStorage.setItem(PLAYER_CACHE_KEY,JSON.stringify({savedAt:Date.now(),players:payload.players,meta:payload}))}catch(error){console.warn("Oyuncu yerel önbelleği kaydedilemedi:",error.message)}}
const state={page:"home",token:localStorage.getItem("nba_token"),user:null,teams:[],players:localPlayerSnapshot?.players||[],favorites:[],playersMeta:localPlayerSnapshot?.meta||null,rosterSyncStarted:false,authMode:"login",playerLimit:48,gmTeam:"NBA Arena",gmRoster:JSON.parse(localStorage.getItem("nba_gm_roster")||"[]"),gmAssignments:JSON.parse(localStorage.getItem("nba_gm_assignments")||"{}"),comparePlayerA:localStorage.getItem("nba_compare_player_a")||null,comparePlayerB:localStorage.getItem("nba_compare_player_b")||null,gmManualSalaries:JSON.parse(localStorage.getItem("nba_gm_manual_salaries")||"{}"),shotZoneRows:[],shotZoneSeason:"2026-27",shotZoneLoadState:"idle",shotSelectedPlayerId:null,shotPlayerLimit:36,shotZoneRequest:null,shotSelectedZone:"restrictedArea",developmentSelectedId:null,developmentData:null,developmentLoading:false,developmentError:"",developmentLimit:48,developmentSearch:"",developmentTeam:"",developmentPosition:"",developmentSort:"ppg",developmentRequest:0};
const $=s=>document.querySelector(s);
const content=$("#content");
const logo=abbr=>`https://a.espncdn.com/i/teamlogos/nba/500/${String(abbr||"").toLowerCase()}.png`;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const apiMemoryCache=new Map();
const apiInflight=new Map();
const statsRequested=new Set();
const salaryRequested=new Set();
let statsQueueTimer=null;
function apiTtl(path){if(path.startsWith("/players/stats-status")||path.startsWith("/players/salary-status")||path.includes("refresh="))return 0;if(path==="/players"||path.startsWith("/players?"))return 0;if(path==="/teams")return 24*60*60*1000;if(path.startsWith("/scores"))return 60*1000;if(path==="/standings")return 2*60*1000;if(path==="/news")return 3*60*1000;if(path.startsWith("/shot-zones"))return 6*60*60*1000;if(path.includes("/development"))return 24*60*60*1000;return 0}
function invalidateApiCache(prefix){for(const key of apiMemoryCache.keys())if(key.endsWith(":"+prefix)||key.includes(":"+prefix+"?"))apiMemoryCache.delete(key)}
async function api(path,opts={}){const method=(opts.method||"GET").toUpperCase(),useCache=method==="GET"&&!opts.noCache&&!path.startsWith("/favorites")&&apiTtl(path)>0,key=method+":"+path,ttl=apiTtl(path);if(useCache){const hit=apiMemoryCache.get(key);if(hit&&Date.now()-hit.at<ttl)return hit.data;if(apiInflight.has(key))return apiInflight.get(key)}const fetchOpts={...opts};delete fetchOpts.noCache;const request=(async()=>{const r=await fetch(API+path,{...fetchOpts,headers:{"Content-Type":"application/json",...(state.token?{Authorization:`Bearer ${state.token}`}:{}) ,...(opts.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Bir hata oluştu.");if(useCache)apiMemoryCache.set(key,{data:d,at:Date.now()});return d})();if(useCache)apiInflight.set(key,request);try{return await request}finally{if(useCache)apiInflight.delete(key)}}
function applyPlayersPayload(payload,saveLocal=true){if(!payload||!Array.isArray(payload.players))return;state.players=payload.players;state.playersMeta=payload;if(saveLocal)saveLocalPlayerSnapshot(payload)}
let rosterPollActive=false;
function redrawAfterRosterSync(){
 if(state.page==="home"){
  const host=$("#featuredPlayers");if(host){const featured=state.players.slice(0,4);host.innerHTML=featured.length?featured.map(playerCard).join(""):`<div class="empty-card">Oyuncu bulunamadı.</div>`;scheduleVisiblePlayerStats(featured.slice(0,4))}
 }else if(state.page==="players"){
  if($("#playersMeta"))$("#playersMeta").textContent=playersMetaText();drawPlayers(true,true);
 }else{renderPage().catch(error=>console.warn("Sayfa roster yenilemesi:",error.message))}
}
async function watchRosterUpdates(){
 if(rosterPollActive)return;rosterPollActive=true;let partialRosterShown=false;
 try{
  for(let i=0;i<120;i++){
   const status=await api("/players/roster-status",{noCache:true});
   const meta=$("#playersMeta");
   if(meta&&state.page==="players"&&status.running)meta.textContent=`NBA kadroları hazırlanıyor: ${status.done}/${status.total} takım tamamlandı · ${status.successful} takım yanıt verdi.`;
   if(status.hasRoster&&!partialRosterShown){const partial=await api("/players",{noCache:true});if(partial.source==="ESPN"&&partial.players?.length>100){applyPlayersPayload(partial,true);redrawAfterRosterSync();partialRosterShown=true}}
   if(status.ready){
    if(status.hasRoster){const payload=await api("/players",{noCache:true});if(payload.source==="ESPN"&&payload.players?.length>100){applyPlayersPayload(payload,true);redrawAfterRosterSync()}}
    else if(meta&&state.page==="players")meta.textContent=`NBA kadroları alınamadı: ${status.error||"ESPN erişimi başarısız."} Daha sonra KADROYU YENİLE ile tekrar deneyebilirsin.`;
    break;
   }
   await new Promise(resolve=>setTimeout(resolve,1500));
  }
 }catch(error){console.warn("Roster durum kontrolü:",error.message)}
 finally{rosterPollActive=false}
}
function startRosterSync(){
 if(state.rosterSyncStarted)return;state.rosterSyncStarted=true;
 api("/players",{noCache:true}).then(payload=>{
  if(payload.source==="ESPN"&&payload.players?.length>100){applyPlayersPayload(payload,true);redrawAfterRosterSync();if(payload.rosterLoading)watchRosterUpdates()}
  else if(payload.rosterLoading)watchRosterUpdates();
 }).catch(error=>{console.warn("Arka plan kadro senkronizasyonu:",error.message);state.rosterSyncStarted=false});
}

function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
const pageTitles={home:"GENEL BAKIŞ",scores:"MAÇ MERKEZİ",teams:"TAKIMLAR",players:"OYUNCULAR",standings:"PUAN DURUMU",compare:"OYUNCU KARŞILAŞTIRMA",favorites:"FAVORİLER",favoritePlayers:"FAVORİ OYUNCULAR",news:"NBA HABERLERİ",gm:"GM LAB",simulation:"MAÇ SİMÜLATÖRÜ",budget:"MAAŞ & KADRO",shotzone:"SHOT ZONE ANALYZER",development:"PLAYER DEVELOPMENT"};
function go(page){state.page=page;document.querySelectorAll(".nav-link").forEach(a=>a.classList.toggle("active",a.dataset.page===page));$("#pageName").textContent=pageTitles[page]||"NBA ARENA";$("#sidebar").classList.remove("open");renderPage()}
function header(title,desc,extra=""){return `<div class="page-heading"><div><div class="eyebrow">NBA ARENA / ${title}</div><h1>${title}</h1><p>${desc}</p></div>${extra}</div>`}
function teamScore(t){if(!t)return "";return `<div class="team-row"><img loading="lazy" decoding="async" width="28" height="28" src="${esc(t.logo||logo(t.abbr))}" onerror="this.style.visibility='hidden'"><b>${esc(t.name)}</b><strong>${esc(t.score)}</strong></div>`}
function scoreCard(g){const live=g.state==="in";const date=new Date(g.date);return `<article class="score-card score-click" data-game="${esc(g.id)}"><div class="score-top"><span>${live?'<b class="status-live">● CANLI</b>':esc((g.status||"").toUpperCase())}</span><span>${live?(g.clock||"")+(g.period?` · ${g.period}. ÇEYREK`:""):date.toLocaleString("tr-TR",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"})}</span></div>${teamScore(g.away)}<div class="score-divider"></div>${teamScore(g.home)}<div class="score-foot"><span>${esc(g.venue||"NBA")}</span><span>${g.state==="post"?"MAÇ SONU":g.state==="in"?"DEVAM EDİYOR":"DETAYLAR →"}</span></div></article>`}
const SCORE_LOCAL_CACHE_PREFIX = "nba_arena_score_snapshot_v1:";
const scoreRefreshInFlight = new Set();
function scoreSnapshotKey(date){return SCORE_LOCAL_CACHE_PREFIX + (date || "today")}
function readScoreSnapshot(key){
 try {
  const saved = JSON.parse(localStorage.getItem(key) || "null");
  if (!saved || !Array.isArray(saved.events) || Date.now() - Number(saved.savedAt || 0) > 24 * 60 * 60 * 1000) return null;
  return saved;
 } catch { return null; }
}
function saveScoreSnapshot(key, payload){
 if (!payload || !Array.isArray(payload.events)) return;
 try { localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), events: payload.events, date: payload.date || null })); }
 catch (error) { console.warn("Score snapshot could not be saved:", error.message); }
}
function refreshScoreSnapshot(route, key, dateKey){
 if (scoreRefreshInFlight.has(key)) return;
 scoreRefreshInFlight.add(key);
 api(route, { noCache: true }).then(payload => {
  if (!Array.isArray(payload.events)) return;
  saveScoreSnapshot(key, payload);
  const dateInput = $("#scoreDate");
  const selectedDate = dateInput?.value ? dateInput.value.replaceAll("-", "") : "";
  if (state.page === "scores" && $("#allScores") && (!selectedDate || selectedDate === dateKey)) {
   $("#allScores").innerHTML = payload.events.length ? payload.events.map(scoreCard).join("") : `<div class="empty-card">Seçilen tarihte maç bulunamadı.</div>`;
  }
  if (state.page === "home" && $("#homeScores")) {
   $("#homeScores").innerHTML = payload.events.length ? payload.events.slice(0, 3).map(scoreCard).join("") : `<div class="empty-card">Bugün için maç verisi bulunamadı.</div>`;
  }
 }).catch(error => console.warn("Scoreboard refresh skipped:", error.message)).finally(() => scoreRefreshInFlight.delete(key));
}
async function loadScores(date=""){
 const dateKey = (date || new Date().toISOString().slice(0, 10)).replaceAll("-", "");
 const route = `/scores?date=${encodeURIComponent(dateKey)}`;
 const key = scoreSnapshotKey(dateKey);
 const snapshot = readScoreSnapshot(key);
 if (snapshot) {
  if (Date.now() - Number(snapshot.savedAt || 0) > 15000) refreshScoreSnapshot(route, key, dateKey);
  return snapshot.events;
 }
 try {
  const payload = await api(route);
  saveScoreSnapshot(key, payload);
  return payload.events || [];
 } catch (error) {
  if (snapshot) return snapshot.events;
  toast(error.message);
  return [];
 }
}
function statText(v){return v===null||v===undefined||v===""||!Number.isFinite(Number(v))?"—":Number(v).toFixed(1)}
function rosterMetaText(){const m=state.playersMeta;if(!m)return "Oyuncu kadrosu yükleniyor...";if(m.source==="ESPN")return `${m.total||m.count} oyuncu · ESPN takım kadroları · ${m.teamsLoaded||0}/${m.totalTeams||30} takım · ${m.updatedAt?new Date(m.updatedAt).toLocaleString("tr-TR"):""}`;return "ESPN kadrosu alınamadı; yedek örnek liste gösteriliyor."}
function isFavorite(type,id){return state.favorites.some(f=>f.type===type&&String(f.id)===String(id))}
function favoriteButton(type,id,name,label="☆ Favorile"){const saved=isFavorite(type,id);return `<button class="fav-btn ${saved?"is-favorite":""}" data-fav="${esc(type)}" data-id="${esc(id)}" data-name="${esc(name)}">${saved?"✓ Favorilerde · KALDIR":label}</button>`}
async function refreshFavorites(){if(!state.token){state.favorites=[];return []}try{const d=await api("/favorites");state.favorites=d.favorites||[];return state.favorites}catch(e){return state.favorites}}
function playerCard(p){return `<article class="player-card" data-player="${esc(p.id)}"><span class="player-number">${esc(p.number??"—")}</span><div class="player-position">${esc(p.position||"NBA PLAYER").toUpperCase()}</div><h3>${esc(p.name)}</h3><div class="player-team">${esc(p.team)}</div><div class="mini-stats"><div><b>${statText(p.ppg)}</b><small>SAYI</small></div><div><b>${statText(p.rpg)}</b><small>RİBAUND</small></div><div><b>${statText(p.apg)}</b><small>ASİST</small></div></div>${favoriteButton("player",p.id,p.name)}</article>`}
function homeMarkup(){return `<section class="hero"><div class="hero-copy"><div class="eyebrow"><span class="eyebrow-line"></span> BASKETBOLUN MERKEZİ</div><h1>THE GAME<br><em>NEVER</em> STOPS.</h1><p>NBA dünyasındaki her şey tek sahada. Maçlar, yıldızlar, istatistikler ve çok daha fazlası.</p><div class="hero-actions"><button class="btn-primary" data-go="scores">MAÇLARI KEŞFET <span>→</span></button><button class="btn-ghost" data-go="teams">TAKIMLARI GÖR</button></div></div><div class="hero-art"><div class="hero-ring ring-one"></div><div class="hero-ring ring-two"></div><div class="hero-ball">🏀</div><div class="hero-stamp">BUILT<br>FOR THE<br><b>GAME</b></div><div class="hero-number">01</div></div><div class="hero-watermark">NBA</div></section><section class="section-block"><div class="section-head"><div><div class="eyebrow">SAHADAN HABERLER</div><h2>BUGÜNÜN <em>MAÇLARI</em></h2></div><button class="text-link" data-go="scores">TÜM MAÇLAR →</button></div><div id="homeScores" class="score-grid"><div class="loading-card">Maç programı yükleniyor <span class="loader"></span></div></div></section><section class="section-block"><div class="section-head"><div><div class="eyebrow">NBA EVRENİ · SON 7 GÜN</div><h2>OYUNUN <em>YILDIZLARI</em></h2></div><button class="text-link" data-go="players">TÜM OYUNCULAR →</button></div><p id="weeklyLeadersMeta" class="weekly-leaders-meta">SON 7 GÜN · TAMAMLANAN MAÇLAR</p><div id="featuredPlayers" class="player-grid weekly-leaders-grid"></div></section><section class="section-block"><div class="section-head"><div><div class="eyebrow">SON GELİŞMELER</div><h2>NBA <em>HABERLERİ</em></h2></div><button class="text-link" data-go="news">HABER MERKEZİ →</button></div><div id="homeNews" class="news-grid"></div></section><footer class="footer"><span>© 2026 NBA ARENA</span><span>MADE FOR THE LOVE OF THE GAME <b>●</b></span></footer>`}
async function renderHome(){
 const paintWeekly=(payload)=>{
  const host=$("#featuredPlayers"),meta=$("#weeklyLeadersMeta");if(!host)return;
  const leaders=payload?.leaders||[];
  if(!leaders.length){host.innerHTML=`<div class="empty-card">${esc(payload?.warning||"Son 7 günde tamamlanan maçlar için haftalık oyuncu istatistiği bulunamadı.")}</div>`;if(meta)meta.textContent="SON 7 GÜN · TAMAMLANAN MAÇLAR";return}
  if(meta)meta.textContent=`SON 7 GÜN · ${payload.range?.from||""} – ${payload.range?.to||""} · MAÇ BAŞINA SAYI ORTALAMASI`;
  host.innerHTML=leaders.slice(0,5).map((p,index)=>`<article class="weekly-leader-card" data-player="${esc(p.id)}"><div class="weekly-leader-rank">${String(index+1).padStart(2,"0")}</div><div class="weekly-leader-photo"><img loading="lazy" decoding="async" src="${esc(p.headshot||logo(p.teamAbbr))}" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='${logo(p.teamAbbr)}'"></div><div class="weekly-leader-body"><div class="weekly-leader-label">${index===0?"HAFTANIN SKOR LİDERİ":"HAFTALIK LİDERLİK SIRALAMASI"}</div><h3>${esc(p.name)}</h3><div class="weekly-leader-team"><img loading="lazy" decoding="async" src="${logo(p.teamAbbr)}" alt=""><span>${esc(p.team||p.teamAbbr||"NBA")}</span><i>${esc(p.position||"NBA")}</i></div><div class="weekly-leader-score"><b>${Number(p.ppg).toFixed(1)}</b><span>SAYI / MAÇ</span></div><div class="weekly-leader-foot"><span>${Number(p.games)||0} MAÇ</span><span>${Number(p.points)||0} TOPLAM SAYI</span><b>OYUNCUYU İNCELE ↗</b></div></div></article>`).join("");
 };
 const featured=$("#featuredPlayers");
 if(featured&&!featured.children.length)featured.innerHTML=`<div class="loading-card">Haftanın sayı liderleri yükleniyor <span class="loader"></span></div>`;
 // Visible home content is no longer held back by ESPN requests.
 loadScores().then(games=>{if(state.page==="home"){const host=$("#homeScores");if(host)host.innerHTML=games.length?games.slice(0,3).map(scoreCard).join(""):`<div class="empty-card">Bugün için maç verisi bulunamadı.</div>`}}).catch(error=>console.warn("Ana sayfa maçları:",error.message));
 api("/news").then(n=>{if(state.page==="home"){const host=$("#homeNews");if(host)host.innerHTML=(n.articles||[]).slice(0,3).map(newsCard).join("")||`<div class="empty-card">Haber verisi alınamadı.</div>`}}).catch(error=>console.warn("Ana sayfa haberleri:",error.message));
 api("/players/weekly-leaders",{noCache:true}).then(p=>{if(state.page==="home")paintWeekly(p)}).catch(error=>{if(state.page==="home"){const host=$("#featuredPlayers");if(host)host.innerHTML=`<div class="empty-card">Haftalık sayı liderleri şu anda alınamıyor. Biraz sonra tekrar deneyebilirsin.</div>`}console.warn("Haftalık skor liderleri:",error.message)});
 // Cached/local players stay visible immediately; fresh rosters continue loading in the background.
 if(state.players.length&&featured)featured.innerHTML=`<div class="loading-card">Haftanın skor liderleri hesaplanıyor <span class="loader"></span></div>`;
 api("/players",{noCache:true}).then(p=>{if(p.source==="ESPN"&&p.players?.length>100)applyPlayersPayload(p,true);else if(!state.players.length)applyPlayersPayload(p,false);if(p.rosterLoading)watchRosterUpdates()}).catch(error=>console.warn("Oyuncu ön yüklemesi:",error.message));
}
function drawTeams(){const q=$("#teamSearch").value.toLowerCase(),c=$("#conference").value;const list=state.teams.filter(t=>(t.name+" "+t.abbr).toLowerCase().includes(q)&&(!c||t.conference===c));$("#teamGrid").innerHTML=list.map(t=>`<article class="team-card" data-team="${esc(t.abbr)}"><img class="team-logo" loading="lazy" decoding="async" src="${logo(t.abbr)}" onerror="this.style.opacity='.15'"><h3>${esc(t.name)}</h3><p>${t.conference.toUpperCase()} CONFERENCE</p>${favoriteButton("team",t.abbr,t.name,"☆ FAVORİYE EKLE")}<span class="detail-hint">TAKIMI İNCELE →</span></article>`).join("")}
function drawPlayers(reset=false,queueStats=true){if(reset)state.playerLimit=48;const q=( $("#playerSearch")?.value||"").trim().toLocaleLowerCase("tr-TR");const filtered=state.players.filter(p=>(p.name+" "+p.team+" "+p.teamAbbr+" "+p.position).toLocaleLowerCase("tr-TR").includes(q));const visible=filtered.slice(0,state.playerLimit);const grid=$("#playerGrid");if(!grid)return;grid.innerHTML=visible.map(playerCard).join("")||`<div class="empty-card">Oyuncu bulunamadı.</div>`;if(filtered.length>visible.length){grid.insertAdjacentHTML("beforeend",`<div class="players-load-more-wrap"><button class="btn-ghost" id="loadMorePlayers">DAHA FAZLA OYUNCU GÖSTER · ${filtered.length-visible.length} KALDI</button></div>`);$("#loadMorePlayers").onclick=()=>{state.playerLimit+=48;drawPlayers(false)}}if(queueStats)scheduleVisiblePlayerStats(visible)}
function scheduleVisiblePlayerStats(players){const ids=players.filter(p=>p.espnId&&(p.ppg==null||p.rpg==null||p.apg==null)&&!statsRequested.has(String(p.id))).map(p=>String(p.id)).slice(0,12);if(!ids.length)return;clearTimeout(statsQueueTimer);statsQueueTimer=setTimeout(async()=>{ids.forEach(id=>statsRequested.add(id));try{await api("/players/stats/queue",{method:"POST",noCache:true,body:JSON.stringify({ids})});watchPlayerStats()}catch(e){ids.forEach(id=>statsRequested.delete(id))}},250)}
function metric(label,val){return `<div class="compare-metric"><span>${label}</span><b>${val}</b></div>`}

// Maaşlar ESPN Core Contracts API'den gelen 2026-27 sezonluk ABD doları tutarlarıdır.
// Sözleşme verisi yayımlanmayan oyuncular için uydurma tutar gösterilmez.
const officialSalaryOf=p=>p.salary!=null&&Number.isFinite(Number(p.salary))?Number(p.salary)/1000000:null;
const salaryOf=p=>officialSalaryOf(p)??(Number(state.gmManualSalaries[p.id])>0?Number(state.gmManualSalaries[p.id]):null);
const salaryLabel=p=>officialSalaryOf(p)!==null?`$${officialSalaryOf(p).toFixed(2)}M · ESPN`:salaryOf(p)!==null?`~$${salaryOf(p).toFixed(2)}M · MANUEL`:"SÖZLEŞME MAAŞI YOK";
let salaryPolling=false,salaryPollButton=null;
async function watchSalaryUpdates(button=null){if(button){salaryPollButton=button;button.disabled=true}if(salaryPolling)return;salaryPolling=true;try{for(let i=0;i<90;i++){const status=await api('/players/salary-status',{noCache:true});if(!status.running)break;if(salaryPollButton)salaryPollButton.textContent=`YÜKLENİYOR ${status.done}/${status.total}`;await new Promise(resolve=>setTimeout(resolve,1500))}const d=await api('/players',{noCache:true});apiMemoryCache.set('GET:/players',{data:d,at:Date.now()});if(d.source==="ESPN"&&d.players?.length>100)applyPlayersPayload(d,true);if(state.page==='gm')gmPage();if(state.page==='compare')renderPlayerComparePage();toast(`Maaş verisi güncellendi: ${d.salaryCount||0} oyuncuda kayıt var.`)}catch(e){toast(e.message)}finally{salaryPolling=false;if(salaryPollButton){salaryPollButton.disabled=false;salaryPollButton.textContent='MAAŞLARI YENİLE ↻';salaryPollButton=null}}}
async function queueRosterSalaries(ids,force=false,button=null){const list=(ids||[]).filter(id=>id&&(force||!salaryRequested.has(String(id))));if(!list.length){if(button){button.disabled=false;button.textContent='MAAŞLARI YENİLE ↻'}return}list.forEach(id=>salaryRequested.add(String(id)));try{const result=await api('/players/salaries/refresh',{method:'POST',noCache:true,body:JSON.stringify({ids:list,force})});if(result.running)watchSalaryUpdates(button);else{const d=await api('/players',{noCache:true});apiMemoryCache.set('GET:/players',{data:d,at:Date.now()});if(d.source==="ESPN"&&d.players?.length>100)applyPlayersPayload(d,true);if(state.page==='gm')gmPage();if(state.page==='compare')renderPlayerComparePage();if(button){button.disabled=false;button.textContent='MAAŞLARI YENİLE ↻'}}}catch(e){list.forEach(id=>salaryRequested.delete(String(id)));if(button){button.disabled=false;button.textContent='MAAŞLARI YENİLE ↻'}toast(e.message)}}
function saveGM(){localStorage.setItem("nba_gm_roster",JSON.stringify(state.gmRoster));localStorage.setItem("nba_gm_assignments",JSON.stringify(state.gmAssignments));localStorage.setItem("nba_gm_manual_salaries",JSON.stringify(state.gmManualSalaries))}
let statsPolling=false;
function playersMetaText(){const m=state.playersMeta||{};const base=rosterMetaText();const count=m.statsCount||0;const total=m.total||m.count||state.players.length;return `${base} · 2026-27 sayı/ribaund/asist verisi: ${count}/${total}`}
function watchPlayerStats(){
 if(statsPolling)return;
 statsPolling=true;
 let tries=0;
 const poll=async()=>{
  tries++;
  try{
   const status=await api("/players/stats-status",{noCache:true});
   const metaEl=$("#playersMeta");
   if(metaEl&&state.page==="players"&&status.running)metaEl.textContent=`İstatistikler yükleniyor: ${status.done}/${status.total} işlem · ${status.available} oyuncuda veri hazır`;
   if(status.ready){
    const d=await api("/players",{noCache:true});
    if(d.source==="ESPN"&&d.players?.length>100)applyPlayersPayload(d,true);
    else if(!state.players.length)applyPlayersPayload(d,false);
    if(state.page==="players"&&$("#playerGrid")){
     if($("#playersMeta"))$("#playersMeta").textContent=playersMetaText();
     drawPlayers(false,false);
    }else if(state.page==="favoritePlayers")drawFavoritePlayers();
    else if(state.page==="gm")gmPage();
    else if(state.page==="budget")budgetPage();
    else if(state.page==="compare")renderPage();
    else if(state.page==="shotzone"){drawShotPlayers();drawShotPlayerDetail()}
    else if(state.page==="development"){
     drawDevelopmentPlayers();
     if(state.developmentData?.player){
      const selected=state.players.find(p=>String(p.id)===String(state.developmentSelectedId));
      if(selected){
       state.developmentData.player.currentStats={ppg:selected.ppg,rpg:selected.rpg,apg:selected.apg,gp:selected.gp,fgPct:selected.fgPct,threePct:selected.threePct,ftPct:selected.ftPct};
       const host=$("#developmentDetail");
       if(host)host.innerHTML=developmentDetailMarkup(state.developmentData.player,state.developmentData);
      }
     }
    }
    statsPolling=false;
    if(state.page==="players"){
     const q=($("#playerSearch")?.value||"").trim().toLocaleLowerCase("tr-TR");
     const visible=state.players.filter(p=>!q||(p.name+" "+p.team+" "+p.teamAbbr+" "+p.position).toLocaleLowerCase("tr-TR").includes(q)).slice(0,state.playerLimit);
     scheduleVisiblePlayerStats(visible);
    }
    return;
   }
  }catch(error){console.warn("Oyuncu istatistik kontrolü:",error.message)}
  if(tries<120)setTimeout(poll,2000);else statsPolling=false;
 };
 poll();
}
async function ensurePlayers(force=false,forceRefresh=false){
 if(!state.players.length||!state.playersMeta||force){
  const d=await api("/players"+(forceRefresh?"?refresh=1":""),{noCache:true});
  if(d.source==="ESPN"&&d.players?.length>100)applyPlayersPayload(d,true);
  else if(!state.players.length)applyPlayersPayload(d,false);
  if(d.rosterLoading)watchRosterUpdates();
 }else if(!state.rosterSyncStarted){startRosterSync()}
 if(!state.teams.length){const d=await api("/teams");state.teams=d.teams||[]}
 if(state.playersMeta&&!state.playersMeta.statsReady)watchPlayerStats();
}
function gmPage(){
 const roster=state.gmRoster.map(id=>state.players.find(p=>p.id===id)).filter(Boolean);
 const slots=["PG","SG","SF","PF","C"];
 const assigned=Object.fromEntries(slots.map(s=>[s,state.gmAssignments[s]||""]));
 const options=state.players.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.team)} · ${esc(p.position)}</option>`).join("");
 const knownSalary=roster.filter(p=>salaryOf(p)!==null).reduce((n,p)=>n+salaryOf(p),0);
 const unknownSalary=roster.filter(p=>salaryOf(p)===null).length;
 content.innerHTML=header("GM LAB","Güncel NBA oyuncularından kendi kadronu kur ve ilk beşini belirle.")+`<div class="gm-layout"><section class="detail-panel"><div class="gm-top"><label>TAKIM ADI<input id="gmTeamName" class="search-input" value="${esc(state.gmTeam)}" maxlength="28"></label><span class="source-pill">TARAYICIDA SAKLANIR</span></div><div class="toolbar"><input id="gmPlayerSearch" class="search-input" placeholder="Oyuncu veya takım ara..."><select id="gmPlayerSelect" class="filter-select"><option value="">Oyuncu seç (${state.players.length})</option>${options}</select><button class="btn-primary" id="gmAdd">EKLE +</button><button class="btn-ghost" id="gmSalaryRefresh">MAAŞLARI YENİLE ↻</button></div><p class="form-note">${esc(rosterMetaText())} · ESPN maaş verisi: ${state.playersMeta?.salaryCount||0}/${state.players.length} oyuncu (2026-27)</p><div class="gm-roster">${roster.map(p=>`<div class="gm-player"><div><b>${esc(p.name)}</b><small>${esc(p.team)} · ${esc(p.position)} · #${esc(p.number??"—")}</small></div><strong>${salaryLabel(p)}</strong>${officialSalaryOf(p)===null?`<label class="gm-manual-salary"><input type="number" min="0.01" step="0.01" data-gm-salary="${esc(p.id)}" value="${state.gmManualSalaries[p.id]??""}" placeholder="Manuel $M" title="Yıllık maaşı milyon dolar olarak gir"></label>`:""}<button class="fav-btn" data-gm-remove="${esc(p.id)}">ÇIKAR</button></div>`).join("")||'<div class="empty-card">Henüz kadro kurmadın. Yukarıdan oyuncu seç.</div>'}</div></section><section class="detail-panel"><h2>İLK BEŞİN</h2><p class="form-note">Her pozisyon için kadrona eklediğin oyunculardan birini seç.</p><div class="starter-list">${slots.map(s=>`<label class="starter-slot"><b>${s}</b><select class="filter-select gm-slot" data-slot="${s}"><option value="">Oyuncu seç</option>${roster.map(p=>`<option value="${esc(p.id)}" ${assigned[s]===p.id?'selected':''}>${esc(p.name)}</option>`).join("")}</select></label>`).join("")}</div><div class="gm-summary"><span>KADRODAKİ OYUNCU</span><b>${roster.length}</b><span>TOPLAM KADRO MAAŞI</span><b>${unknownSalary?"KISMİ ":""}$${knownSalary.toFixed(2)}M</b></div></section></div><p class="form-note">Maaşlar ESPN Core Contracts API üzerinden 2026-27 sezonu için alınır. ESPN'de sözleşme tutarı bulunmayan bazı two-way, Exhibit 10 veya yeni sözleşmeli oyuncular yine kadroya eklenebilir. Bu oyuncular için yıllık maaşı milyon dolar cinsinden manuel girebilirsin; bu tutarlar MANUEL olarak işaretlenir.</p>`;
 $('#gmTeamName').onchange=e=>{state.gmTeam=e.target.value.trim()||'NBA Arena';saveGM()};
 $('#gmPlayerSearch').oninput=e=>{const q=e.target.value.toLocaleLowerCase('tr-TR');const filtered=state.players.filter(p=>`${p.name} ${p.team} ${p.teamAbbr}`.toLocaleLowerCase('tr-TR').includes(q));$('#gmPlayerSelect').innerHTML='<option value="">Oyuncu seç ('+filtered.length+')</option>'+filtered.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.team)} · ${esc(p.position)}</option>`).join('')};
 $('#gmAdd').onclick=()=>{const id=$('#gmPlayerSelect').value;if(!id)return toast('Önce oyuncu seç.');if(state.gmRoster.includes(id))return toast('Bu oyuncu zaten kadroda.');state.gmRoster.push(id);saveGM();gmPage()};
 $('#gmSalaryRefresh').onclick=()=>queueRosterSalaries(state.gmRoster,true,$('#gmSalaryRefresh'))
 document.querySelectorAll('[data-gm-salary]').forEach(el=>el.onchange=()=>{const value=Number(el.value);if(el.value!==''&&(!Number.isFinite(value)||value<=0)){toast('Maaşı milyon dolar olarak pozitif gir.');return}if(el.value==='')delete state.gmManualSalaries[el.dataset.gmSalary];else state.gmManualSalaries[el.dataset.gmSalary]=value;saveGM();gmPage()});
 document.querySelectorAll('.gm-slot').forEach(el=>el.onchange=()=>{state.gmAssignments[el.dataset.slot]=el.value;saveGM()});
 queueRosterSalaries(roster.filter(p=>salaryOf(p)===null).map(p=>p.id));
 scheduleVisiblePlayerStats(roster);
}
function compareTeamOptions(side){
 const teams=[...new Map(state.players.map(p=>[p.teamAbbr||p.team,{abbr:p.teamAbbr||p.team,name:p.team}])).values()].filter(t=>t.abbr).sort((a,b)=>a.name.localeCompare(b.name,"tr"));
 return `<option value="">TÜM TAKIMLAR</option>${teams.map(t=>`<option value="${esc(t.abbr)}">${esc(t.name)}</option>`).join("")}`;
}
function comparePositionOptions(){
 const positions=[...new Set(state.players.flatMap(p=>String(p.position||"").split("/").map(v=>v.trim()).filter(Boolean)))].sort();
 return `<option value="">TÜM POZİSYONLAR</option>${positions.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join("")}`;
}
function compareFilteredPlayers(side){
 const q=($(`#compareSearch${side}`)?.value||"").trim().toLocaleLowerCase("tr-TR"),team=$(`#compareTeam${side}`)?.value||"",position=$(`#comparePosition${side}`)?.value||"";
 return state.players.filter(p=>{const hay=`${p.name} ${p.team} ${p.teamAbbr} ${p.position}`.toLocaleLowerCase("tr-TR"),positions=String(p.position||"").split("/").map(v=>v.trim());return (!q||hay.includes(q))&&(!team||p.teamAbbr===team||p.team===team)&&(!position||positions.includes(position)||p.position===position)}).sort((a,b)=>a.name.localeCompare(b.name,"tr"));
}
function renderCompareOptions(side,preferredId=null){
 const select=$(`#comparePlayer${side}`);if(!select)return;const rows=compareFilteredPlayers(side),current=preferredId||select.value;
 select.innerHTML=rows.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.team)} · ${esc(p.position||"—")}</option>`).join("")||`<option value="">Oyuncu bulunamadı</option>`;
 if(rows.some(p=>String(p.id)===String(current)))select.value=current;else if(rows.length)select.value=rows[0].id;
 const count=$(`#compareCount${side}`);if(count)count.textContent=`${rows.length} oyuncu bulundu`;
}
function comparePlayerCard(p,side){
 if(!p)return `<div class="compare-rich-empty">Bu filtrelerde oyuncu bulunamadı.</div>`;
 const photo=p.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(p.espnId||"")}.png`,teamLogo=logo(p.teamAbbr);
 return `<article class="compare-athlete-card"><div class="compare-athlete-art"><img class="compare-athlete-photo" loading="lazy" decoding="async" src="${esc(photo)}" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='${teamLogo}'"><span class="compare-athlete-number">#${esc(p.number??"—")}</span><img class="compare-athlete-logo" loading="lazy" decoding="async" src="${teamLogo}" alt="${esc(p.team)}" onerror="this.style.display='none'"></div><div class="compare-athlete-info"><div class="eyebrow">${esc(p.position||"NBA OYUNCUSU")} · ${esc(p.teamAbbr||"")}</div><h2>${esc(p.name)}</h2><p>${esc(p.team||"Takım bilgisi yok")}</p><div class="compare-card-stats"><div><b>${statText(p.ppg)}</b><small>PPG</small></div><div><b>${statText(p.rpg)}</b><small>RPG</small></div><div><b>${statText(p.apg)}</b><small>APG</small></div></div><div class="compare-card-foot"><span>${esc(p.gp==null?"Maç sayısı yok":`${statText(p.gp)} maç`)}</span><span>${esc(salaryLabel(p))}</span></div>${favoriteButton("player",p.id,p.name,"☆ FAVORİYE EKLE")}</div></article>`;
}
function compareMetricRow(label,a,b,field,format="decimal",lowerBetter=false){
 const validA=a?.[field]!==null&&a?.[field]!==undefined&&Number.isFinite(Number(a[field])),validB=b?.[field]!==null&&b?.[field]!==undefined&&Number.isFinite(Number(b[field]));
 const av=validA?Number(a[field]):null,bv=validB?Number(b[field]):null;
 let aWin=false,bWin=false;if(validA&&validB&&av!==bv){aWin=lowerBetter?av<bv:av>bv;bWin=lowerBetter?bv<av:bv>av;}
 const fmt=v=>{if(v===null)return "—";if(format==="percent")return `${(v>0&&v<=1.0001?v*100:v).toFixed(1)}%`;if(format==="integer")return `${Math.round(v)}`;return v.toFixed(1)};
 return `<div class="compare-stat-row"><span class="compare-stat-label">${label}</span><b class="${aWin?"is-leader":""}">${fmt(av)}${aWin?` <i>ÖNDE</i>`:""}</b><span class="compare-stat-track"><i style="width:${validA&&validB?Math.max(2,Math.min(100,(av/(Math.max(av,bv)||1))*100)):0}%"></i></span><b class="${bWin?"is-leader":""}">${fmt(bv)}${bWin?` <i>ÖNDE</i>`:""}</b></div>`;
}
async function renderPlayerComparePage(){
 content.innerHTML=header("OYUNCU KARŞILAŞTIRMA","İki NBA oyuncusunu fotoğrafları, sezon ortalamaları ve gelişmiş istatistikleriyle yan yana karşılaştır.")+`<div class="compare-rich-toolbar"><div><span class="source-pill">● NBA PLAYER MATCHUP</span><p class="form-note">İsim, takım ve pozisyona göre oyuncu seç. İstatistiği olmayan alanlar boş gösterilir.</p></div><div class="compare-pool-count">${state.players.length} oyuncu havuzu</div></div><div class="compare-rich-controls"><section class="detail-panel compare-choice-panel"><div class="compare-choice-title"><span>01</span><div><h3>İLK OYUNCU</h3><small>Karşılaştırmanın sol tarafı</small></div></div><input class="search-input" id="compareSearchA" placeholder="Oyuncu adı ara..."><div class="compare-choice-filters"><select class="filter-select" id="compareTeamA">${compareTeamOptions("A")}</select><select class="filter-select" id="comparePositionA">${comparePositionOptions()}</select></div><p class="compare-filter-count" id="compareCountA"></p><select class="filter-select compare-player-select" id="comparePlayerA" aria-label="İlk oyuncuyu seç"></select></section><button class="compare-swap-btn" id="compareSwap" title="Oyuncuların yerini değiştir">⇄</button><section class="detail-panel compare-choice-panel"><div class="compare-choice-title"><span>02</span><div><h3>İKİNCİ OYUNCU</h3><small>Karşılaştırmanın sağ tarafı</small></div></div><input class="search-input" id="compareSearchB" placeholder="Oyuncu adı ara..."><div class="compare-choice-filters"><select class="filter-select" id="compareTeamB">${compareTeamOptions("B")}</select><select class="filter-select" id="comparePositionB">${comparePositionOptions()}</select></div><p class="compare-filter-count" id="compareCountB"></p><select class="filter-select compare-player-select" id="comparePlayerB" aria-label="İkinci oyuncuyu seç"></select></section></div><div class="compare-rich-cards" id="compareCards"></div><section class="detail-panel compare-stats-panel"><div class="trade-evaluation-heading"><div><div class="eyebrow">HEAD TO HEAD</div><h2>İSTATİSTİK KARŞILAŞTIRMASI</h2></div><span class="source-pill">2026–27 SEZONU</span></div><div class="compare-stat-table" id="compareStatTable"></div><p class="form-note" id="compareDataNote">İstatistikler ESPN sezon verilerinden gelir. Henüz oluşmamış veya kaynakta bulunmayan değerler — olarak gösterilir.</p></section><p class="form-note">Bu alan oyuncu performansını karşılaştırır; takas simülatörü ve takas geçmişi kaldırılmıştır. Veriler mevcut sezon için maç başına ortalamalardır.</p>`;
 const initialA=state.comparePlayerA||state.players[0]?.id,initialB=state.comparePlayerB||state.players.find(p=>String(p.id)!==String(initialA))?.id;
 renderCompareOptions("A",initialA);renderCompareOptions("B",initialB);
 const draw=()=>{
  const a=state.players.find(p=>String(p.id)===$("#comparePlayerA")?.value),b=state.players.find(p=>String(p.id)===$("#comparePlayerB")?.value);
  if(a){state.comparePlayerA=String(a.id);localStorage.setItem("nba_compare_player_a",String(a.id))}if(b){state.comparePlayerB=String(b.id);localStorage.setItem("nba_compare_player_b",String(b.id))}
  const cards=$("#compareCards"),table=$("#compareStatTable");if(cards)cards.innerHTML=[comparePlayerCard(a,"A"),comparePlayerCard(b,"B")].join(`<div class="compare-vs-divider"><span>VS</span></div>`);
  if(table)table.innerHTML=a&&b?[compareMetricRow("Sayı / maç",a,b,"ppg"),compareMetricRow("Ribaund / maç",a,b,"rpg"),compareMetricRow("Asist / maç",a,b,"apg"),compareMetricRow("Şut yüzdesi",a,b,"fgPct","percent"),compareMetricRow("Üçlük yüzdesi",a,b,"threePct","percent"),compareMetricRow("Serbest atış",a,b,"ftPct","percent"),compareMetricRow("Dakika / maç",a,b,"mpg"),compareMetricRow("Top çalma",a,b,"spg"),compareMetricRow("Blok",a,b,"bpg"),compareMetricRow("Top kaybı",a,b,"topg","decimal",true),compareMetricRow("Oynanan maç",a,b,"gp","integer")].join(""):`<div class="empty-card">Karşılaştırmak için iki farklı oyuncu seç.</div>`;
  const note=$("#compareDataNote");if(note)note.textContent=`${a?.name||"Oyuncu 1"}: ${a?.statsSource||"sezon verisi bekleniyor"} · ${b?.name||"Oyuncu 2"}: ${b?.statsSource||"sezon verisi bekleniyor"}. Alanlarda — görünmesi, ilgili değerin kaynakta henüz bulunmadığı anlamına gelir.`;
  scheduleVisiblePlayerStats([a,b].filter(Boolean));if(a&&b)queueRosterSalaries([a.id,b.id]);if(a&&b&&String(a.id)===String(b.id)&&state.players.length>1){const other=state.players.find(p=>String(p.id)!==String(a.id));if(other){$("#comparePlayerB").value=String(other.id);draw()}}
 };
 const refresh=side=>{const current=$("#comparePlayer"+side).value;renderCompareOptions(side,current);draw()};
 ["A","B"].forEach(side=>{$("#compareSearch"+side).oninput=()=>refresh(side);$("#compareTeam"+side).onchange=()=>refresh(side);$("#comparePosition"+side).onchange=()=>refresh(side);$("#comparePlayer"+side).onchange=draw});
 $("#compareSwap").onclick=()=>{const a=$("#comparePlayerA").value,b=$("#comparePlayerB").value;["A","B"].forEach(side=>{$("#compareSearch"+side).value="";$("#compareTeam"+side).value="";$("#comparePosition"+side).value=""});renderCompareOptions("A",b);renderCompareOptions("B",a);draw()};
 draw();
}

function simulationTeamMetrics(abbr){
 const roster=state.players.filter(p=>p.teamAbbr===abbr);
 const rated=roster.filter(p=>p.ppg!==null&&p.ppg!==undefined&&Number.isFinite(Number(p.ppg))).sort((a,b)=>Number(b.ppg)-Number(a.ppg));
 const top=rated.slice(0,5);
 const sum=key=>top.reduce((total,p)=>total+(Number.isFinite(Number(p[key]))?Number(p[key]):0),0);
 const hasStats=top.length>0;
 const points=sum("ppg"),rebounds=sum("rpg"),assists=sum("apg");
 const rating=hasStats?(points*.55+assists*.55+rebounds*.12):60+Math.min(5,roster.length/8);
 return {roster,rated,top,hasStats,points,rebounds,assists,rating,topPlayer:top[0]||null};
}
function simulationTeamPreview(team,side){
 const host=$(side==="home"?"#simHomePreview":"#simAwayPreview");if(!host||!team)return;
 const m=simulationTeamMetrics(team.abbr);
 const leader=m.topPlayer?`${esc(m.topPlayer.name)} · ${statText(m.topPlayer.ppg)} SAYI`:`İstatistik verisi henüz yok`;
 host.innerHTML=`<div class="sim-preview-top"><img loading="lazy" decoding="async" src="${logo(team.abbr)}" alt="" onerror="this.style.opacity='.25'"><div><small>${side==="home"?"EV SAHİBİ":"DEPLASMAN"}</small><b>${esc(team.name)}</b></div></div><div class="sim-preview-leader"><span>ÖNE ÇIKAN SKORER</span><b>${leader}</b></div><div class="sim-preview-stats"><div><b>${m.roster.length}</b><small>KADRO</small></div><div><b>${m.hasStats?m.points.toFixed(1):"—"}</b><small>İLK 5 SAYI TOPLAMI</small></div><div><b>${m.hasStats?m.assists.toFixed(1):"—"}</b><small>İLK 5 ASİST</small></div></div><div class="sim-data-note">${m.hasStats?`${m.top.length} oyuncunun sezon ortalamaları modele dahil edildi.`:"Oyuncu istatistikleri eksik; takım kadro büyüklüğüyle temel simülasyon yapılacak."}</div>`;
}
function simulationQuarterScores(total){
 const weights=Array.from({length:4},()=>.85+Math.random()*.3),sum=weights.reduce((a,b)=>a+b,0);
 const parts=weights.map((w,i)=>i===3?0:Math.round(total*w/sum));parts[3]=total-parts[0]-parts[1]-parts[2];return parts;
}
function simulationPage(){
 const build=async()=>{
  try{if(!state.teams.length){const teamsData=await api("/teams");state.teams=teamsData.teams||[]}if(!state.players.length)await ensurePlayers()}catch(error){console.warn("Simülatör veri hazırlığı:",error.message)}
  if(state.page!=="simulation")return;
  const opts=state.teams.map(t=>`<option value="${esc(t.abbr)}">${esc(t.name)}</option>`).join("");
  content.innerHTML=header("MAÇ SİMÜLATÖRÜ","Takım kadrolarını ve oyuncu ortalamalarını kullanarak dört çeyreklik sanal NBA maçı oluştur.")+`<section class="sim-intro"><div><div class="eyebrow">NBA ARENA LAB</div><h2>SAHAYA ÇIK. <em>SONUCU GÖR.</em></h2><p>İki takım seç, oyun temposunu belirle ve kadro performanslarına dayalı bir maç simülasyonu çalıştır.</p></div><div class="sim-intro-mark">VS</div></section><div class="sim-workspace"><section class="detail-panel sim-controls"><div class="sim-panel-heading"><div><small>MAÇ AYARLARI</small><h2>KARŞILAŞMA</h2></div><span class="source-pill">SANAL MAÇ</span></div><div class="sim-select-grid"><label>EV SAHİBİ<select class="filter-select" id="simA">${opts}</select></label><label>DEPLASMAN<select class="filter-select" id="simB">${opts}</select></label></div><label class="sim-pace-label">OYUN TEMPOSU<select class="filter-select" id="simPace"><option value="normal">Normal tempo</option><option value="slow">Düşük tempo · Savunma ağırlıklı</option><option value="fast">Yüksek tempo · Hızlı hücum</option></select></label><div class="sim-preview-grid"><article class="sim-preview-card" id="simHomePreview"></article><article class="sim-preview-card" id="simAwayPreview"></article></div><button class="btn-primary sim-run-button" id="runSim">MAÇI SİMÜLE ET <span>▶</span></button><p class="form-note sim-disclaimer">Model, mevcut kadroda bulunan oyuncuların sezon ortalamalarını kullanır. Eksik istatistikler olduğunda kapsam sınırlı olabilir. Sonuçlar eğlence amaçlıdır; gerçek maç sonucu tahmini değildir.</p></section><section class="detail-panel sim-results-panel"><div class="sim-panel-heading"><div><small>COURTSIDE ENGINE</small><h2>MAÇ RAPORU</h2></div><span class="sim-live-indicator"><i></i> HAZIR</span></div><div id="simResult" class="simulation-result"><div class="sim-empty-state"><div class="sim-empty-ball">🏀</div><h3>MAÇ BAŞLAMAYA HAZIR</h3><p>Karşılaşmayı seçtikten sonra simülasyonu başlat. Skor, çeyrek sonuçları ve maçın öne çıkan oyuncusu burada gösterilecek.</p><div class="sim-empty-court"><span></span><span></span><span></span></div></div></div></section></div>`;
  const selectA=$("#simA"),selectB=$("#simB");if(state.teams.length>1)selectB.selectedIndex=1;
  const refreshPreviews=()=>{const a=state.teams.find(t=>t.abbr===selectA.value),b=state.teams.find(t=>t.abbr===selectB.value);simulationTeamPreview(a,"home");simulationTeamPreview(b,"away")};
  selectA.onchange=refreshPreviews;selectB.onchange=refreshPreviews;refreshPreviews();
  $("#runSim").onclick=()=>{
   const a=state.teams.find(t=>t.abbr===selectA.value),b=state.teams.find(t=>t.abbr===selectB.value);
   if(!a||!b||a.abbr===b.abbr)return toast("İki farklı takım seçmelisin.");
   const ma=simulationTeamMetrics(a.abbr),mb=simulationTeamMetrics(b.abbr),pace=$("#simPace").value;
   const paceFactor=pace==="fast"?1.07:pace==="slow"?.93:1;
   const randomSwing=()=>((Math.random()+Math.random())-1)*13;
   const expected=m=>m.hasStats?103+(m.points-95)*.42+(m.assists-24)*.12:100+Math.min(4,m.roster.length/10);
   let scoreA=Math.round((expected(ma)+2.4+randomSwing())*paceFactor),scoreB=Math.round((expected(mb)+randomSwing())*paceFactor);
   if(scoreA===scoreB){if(Math.random()>.5)scoreA+=2;else scoreB+=2}
   const winner=scoreA>scoreB?a:b,winningStats=scoreA>scoreB?ma:mb,loser=scoreA>scoreB?b:a,margin=Math.abs(scoreA-scoreB);
   const qa=simulationQuarterScores(scoreA),qb=simulationQuarterScores(scoreB);
   const paceLabel=pace==="fast"?"Yüksek tempo":pace==="slow"?"Düşük tempo":"Normal tempo";
   const mvp=winningStats.topPlayer;
   const narrative=margin>=15?`${winner.name} maç boyunca üstünlüğünü koruyarak farklı bir galibiyet aldı.`:margin>=7?`${winner.name} kritik anlarda daha etkili olarak karşılaşmayı kazandı.`:`Yakın geçen mücadelede ${winner.name} son bölümde fark yarattı.`;
   $("#simResult").innerHTML=`<div class="sim-final-banner"><div class="sim-final-team ${scoreA>scoreB?"winner":""}"><img src="${logo(a.abbr)}" alt=""><small>${esc(a.abbr)}</small><b>${scoreA}</b></div><div class="sim-final-center"><span>FINAL</span><b>VS</b><small>${paceLabel.toUpperCase()}</small></div><div class="sim-final-team ${scoreB>scoreA?"winner":""}"><img src="${logo(b.abbr)}" alt=""><small>${esc(b.abbr)}</small><b>${scoreB}</b></div></div><div class="sim-winner-strip"><span>GALİP</span><b>${esc(winner.name)}</b><small>${margin} sayı fark</small></div><div class="sim-quarter-wrap"><div class="sim-result-title">ÇEYREK SKORLARI</div><div class="sim-quarter-table"><div class="sim-quarter-row sim-quarter-head"><span>TAKIM</span><b>1Ç</b><b>2Ç</b><b>3Ç</b><b>4Ç</b><strong>TOP</strong></div><div class="sim-quarter-row"><span>${esc(a.abbr)}</span>${qa.map(v=>`<b>${v}</b>`).join("")}<strong>${scoreA}</strong></div><div class="sim-quarter-row"><span>${esc(b.abbr)}</span>${qb.map(v=>`<b>${v}</b>`).join("")}<strong>${scoreB}</strong></div></div></div><div class="sim-match-story"><div class="sim-result-title">MAÇIN HİKÂYESİ</div><p>${esc(narrative)} Seçilen tempo: <b>${paceLabel.toLowerCase()}</b>.</p>${mvp?`<div class="sim-mvp"><img loading="lazy" decoding="async" src="${esc(mvp.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(mvp.espnId||"")}.png`)}" alt="" onerror="this.style.display='none'"><div><small>ÖNE ÇIKAN OYUNCU · SEZON ORTALAMASI</small><b>${esc(mvp.name)}</b><span>${statText(mvp.ppg)} sayı · ${statText(mvp.rpg)} ribaund · ${statText(mvp.apg)} asist</span></div></div>`:`<p class="form-note">Oyuncu istatistikleri henüz tamamlanmadığı için öne çıkan oyuncu belirlenemedi.</p>`}<div class="sim-model-note">Takım modeli: ${ma.hasStats?"ESPN sezon ortalamaları":"sınırlı kadro verisi"} / ${mb.hasStats?"ESPN sezon ortalamaları":"sınırlı kadro verisi"}. Rastgele maç varyansı her simülasyonda farklı skor üretebilir.</div></div><button class="btn-ghost sim-again" id="simAgain">YENİDEN SİMÜLE ET ↻</button>`;
   $("#simAgain").onclick=()=>$("#runSim").click();
  };
 };
 build();
}
function budgetPage(){
 const roster=state.gmRoster.map(id=>state.players.find(p=>p.id===id)).filter(Boolean);
 const known=roster.filter(p=>salaryOf(p)!==null);
 const total=known.reduce((s,p)=>s+salaryOf(p),0);
 const unknown=roster.length-known.length;
 const limit=140;
 const avgStat=key=>{const vals=roster.filter(p=>p[key]!==null&&p[key]!==undefined&&p[key]!=="").map(p=>Number(p[key])).filter(Number.isFinite);return vals.length?(vals.reduce((a,b)=>a+b,0)/vals.length).toFixed(1):"—"};
 content.innerHTML=header("MAAŞ & KADRO ANALİZİ","Kurduğun kadronun 2026-27 sözleşme maaşlarını ve oyuncu dağılımını incele.")+`<div class="budget-cards"><div class="detail-panel"><small>TOPLAM KADRO MAAŞI</small><b>${known.length?`$${total.toFixed(2)}M`:"—"}</b></div><div class="detail-panel"><small>MAAŞ BİLGİSİ BULUNMAYAN</small><b>${unknown}</b></div><div class="detail-panel"><small>ROSTER OYUNCU SAYISI</small><b>${roster.length}</b></div></div><div class="detail-panel"><h2>MAAŞ DAĞILIMI</h2>${roster.length?roster.map(p=>{const salary=salaryOf(p);return `<div class="budget-row"><span>${esc(p.name)}</span><div class="budget-track"><i style="width:${salary!==null&&total?Math.min(100,salary/total*100):0}%"></i></div><b>${salary===null?"VERİ YOK":officialSalaryOf(p)!==null?`$${salary.toFixed(2)}M`:`~$${salary.toFixed(2)}M · MANUEL`}</b></div>`}).join(""):'<p class="form-note">Önce GM Lab bölümünde kadro oluştur.</p>'}</div><div class="detail-panel"><h2>KADRO ANALİZİ</h2><div class="info-grid"><div><small>OYUNCU SAYISI</small><b>${roster.length}</b></div><div><small>ORTALAMA SAYI / MAÇ</small><b>${avgStat("ppg")}</b></div><div><small>ORTALAMA RİBAUND / MAÇ</small><b>${avgStat("rpg")}</b></div><div><small>ORTALAMA ASİST / MAÇ</small><b>${avgStat("apg")}</b></div></div></div><p class="form-note">ESPN tutarları 2026-27 sezon sözleşme maaşlarıdır. ESPN'de maaşı bulunmayan oyuncular için GM Lab'de girilen manuel tutarlar yaklaşık değer olarak işaretlenir. Toplam; dead money, cap hold, vergi çizgisi ve apron kuralları dahil resmî takım payroll hesabı değildir.</p>`;
 scheduleVisiblePlayerStats(roster);
}
function shotZoneNameKey(value){return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("en").replace(/[^a-z0-9]/g,"")}
function hasPlayerAverages(p){return [p.ppg,p.rpg,p.apg].some(v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v)))}
function hasCompleteAverages(p){return [p.ppg,p.rpg,p.apg].every(v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v)))}
function shotZoneRecordFor(player){const key=shotZoneNameKey(player?.name);if(!key)return null;return state.shotZoneRows.find(r=>shotZoneNameKey(r.name)===key&&(!player.teamAbbr||!r.teamAbbr||String(player.teamAbbr).toUpperCase()===String(r.teamAbbr).toUpperCase()))||state.shotZoneRows.find(r=>shotZoneNameKey(r.name)===key)||null}
function shotZonePlayerRow(p,selected){const img=p.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(p.espnId||"")}.png`;return `<button class="shot-player-row ${selected?"selected":""}" data-shot-select="${esc(p.id)}"><img loading="lazy" decoding="async" src="${esc(img)}" alt="" onerror="this.onerror=null;this.src='${logo(p.teamAbbr)}'"><span class="shot-player-row-name"><b>${esc(p.name)}</b><small>${esc(p.team)} · ${esc(p.position||"—")}</small></span><span class="shot-player-row-stats"><b>${statText(p.ppg)}</b><small>PPG</small><b>${statText(p.rpg)}</b><small>RPG</small><b>${statText(p.apg)}</b><small>APG</small></span><span class="shot-data-dot ${hasPlayerAverages(p)?"available":"missing"}" title="${hasPlayerAverages(p)?"Ortalama verisi mevcut":"Ortalama verisi henüz yok"}"></span></button>`}
function drawShotPlayerDetail(){const host=$("#shotSelectedPlayer");if(!host)return;const p=state.players.find(x=>String(x.id)===String(state.shotSelectedPlayerId));if(!p){host.innerHTML=`<div class="empty-card">Detayları görmek için listeden bir oyuncu seç.</div>`;return;}const row=shotZoneRecordFor(p),img=p.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(p.espnId||"")}.png`,statCard=(value,label)=>`<div class="shot-average-card"><b>${statText(value)}</b><small>${label}</small></div>`;let zonesMarkup="";if(state.shotZoneLoadState==="loading")zonesMarkup=`<div class="loading-card">${esc(state.shotZoneSeason)} şut bölgeleri yükleniyor <span class="loader"></span></div>`;else if(state.shotZoneLoadState==="error")zonesMarkup=`<div class="empty-card">Bölgesel şut verisi şu anda alınamadı. Ortalama verileri aşağıda gösterilebilir; NBA Stats servisi erişime izin vermiyor olabilir.</div>`;else if(row&&Array.isArray(row.zones)&&row.zones.some(z=>z.fga>0)){zonesMarkup=`<div class="shot-zone-result-head"><b>${esc(row.name)}</b><span>${esc(state.shotZoneSeason)} · NBA Stats</span></div><div class="shot-zone-real-grid">${row.zones.filter(z=>z.key!=="backcourt").map(z=>`<article class="shot-zone-real-card"><div class="shot-zone-real-top"><span>${esc(z.label)}</span><b>${z.fgPct===null?"—":`${z.fgPct.toFixed(1)}%`}</b></div><div class="shot-zone-real-track"><i style="width:${z.fgPct===null?0:Math.max(0,Math.min(100,z.fgPct))}%"></i></div><small>${z.fgm} isabet / ${z.fga} deneme</small></article>`).join("")}</div><p class="form-note">Yüzde = bölgedeki isabet / deneme. Düşük deneme sayılarında yüzde oynak olabilir.</p>`;}else if(state.shotZoneLoadState==="ready")zonesMarkup=`<div class="empty-card">${esc(p.name)} için ${esc(state.shotZoneSeason)} sezonunda bölgesel şut kaydı bulunamadı. Demo veri gösterilmiyor.</div>`;else zonesMarkup=`<div class="loading-card">Şut bölgesi verisi bekleniyor...</div>`;host.innerHTML=`<div class="shot-selected-hero"><img loading="lazy" decoding="async" src="${esc(img)}" alt="${esc(p.name)}" onerror="this.onerror=null;this.src='${logo(p.teamAbbr)}'"><div><div class="eyebrow">${esc(p.teamAbbr||"")} · ${esc(p.position||"NBA OYUNCUSU")}</div><h2>${esc(p.name)}</h2><p>${esc(p.team)} · #${esc(p.number??"—")}</p></div><span class="shot-player-status ${hasPlayerAverages(p)?"has-data":"no-data"}">${hasPlayerAverages(p)?"ORTALAMA VERİSİ VAR":"ORTALAMA BEKLENİYOR"}</span></div><div class="shot-average-grid">${statCard(p.ppg,"SAYI / MAÇ · PPG")}${statCard(p.rpg,"RİBAUND / MAÇ · RPG")}${statCard(p.apg,"ASİST / MAÇ · APG")}</div><section class="shot-zone-data-panel"><div class="shot-zone-data-heading"><div><div class="eyebrow">ŞUT VERİMLİLİĞİ</div><h3>BÖLGESEL ŞUT YÜZDELERİ</h3></div><span class="source-pill">${state.shotZoneLoadState==="ready"?"NBA STATS":"NBA STATS"}</span></div>${zonesMarkup}</section>`;if(p.espnId&&!hasCompleteAverages(p))scheduleVisiblePlayerStats([p]);}
function drawShotPlayers(){const list=$("#shotPlayerList");if(!list)return;const q=($("#shotSearch")?.value||"").trim().toLocaleLowerCase("tr-TR"),team=$("#shotTeam")?.value||"",position=$("#shotPosition")?.value||"",availability=$("#shotAvailability")?.value||"all",sort=$("#shotSort")?.value||"ppg",direction=$("#shotDirection")?.value||"desc";let rows=state.players.filter(p=>{const hay=`${p.name} ${p.team} ${p.teamAbbr} ${p.position}`.toLocaleLowerCase("tr-TR"),has=hasPlayerAverages(p),complete=hasCompleteAverages(p);return (!q||hay.includes(q))&&(!team||p.teamAbbr===team||p.team===team)&&(!position||String(p.position||"").split("/").map(v=>v.trim()).includes(position)||p.position===position)&&(availability==="all"||(availability==="any"&&has)||(availability==="complete"&&complete)||(availability==="missing"&&!has));});rows.sort((a,b)=>{if(sort==="name")return String(a.name).localeCompare(String(b.name),"tr")*(direction==="asc"?1:-1);const av=a[sort],bv=b[sort],va=av!=null&&Number.isFinite(Number(av)),vb=bv!=null&&Number.isFinite(Number(bv));if(!va&&!vb)return 0;if(!va)return 1;if(!vb)return -1;return (Number(av)-Number(bv))*(direction==="asc"?1:-1)});const available=state.players.filter(hasPlayerAverages).length,complete=state.players.filter(hasCompleteAverages).length,count=$("#shotPlayerCount");if(count)count.textContent=`${rows.length} oyuncu listeleniyor · ${available}/${state.players.length} oyuncuda en az bir ortalama · ${complete} oyuncuda PPG/RPG/APG tam`;const visible=rows.slice(0,state.shotPlayerLimit);list.innerHTML=visible.length?visible.map(p=>shotZonePlayerRow(p,String(p.id)===String(state.shotSelectedPlayerId))).join(""):`<div class="empty-card">Bu filtrelere uygun oyuncu bulunamadı.</div>`;const more=$("#shotMore");if(more){more.hidden=rows.length<=visible.length;more.textContent=`DAHA FAZLA GÖSTER · ${rows.length-visible.length} KALDI`;}if(!visible.some(p=>String(p.id)===String(state.shotSelectedPlayerId))){state.shotSelectedPlayerId=visible[0]?.id||null;drawShotPlayerDetail()}}
async function loadShotZoneRows(season="2026-27",force=false){if(state.shotZoneRequest&&!force)return state.shotZoneRequest;state.shotZoneLoadState="loading";drawShotPlayerDetail();state.shotZoneRequest=api(`/shot-zones?season=${encodeURIComponent(season)}${force?"&refresh=1":""}`,{noCache:force}).then(data=>{state.shotZoneRows=data.players||[];state.shotZoneSeason=data.season||season;state.shotZoneLoadState="ready";drawShotPlayerDetail();const status=$("#shotZoneStatus");if(status)status.textContent=`${state.shotZoneRows.length} oyuncu için bölgesel şut verisi · ${state.shotZoneSeason} · NBA Stats${data.cached?" · ÖNBELLEK":""}`;return data;}).catch(error=>{state.shotZoneLoadState="error";drawShotPlayerDetail();const status=$("#shotZoneStatus");if(status)status.textContent=`Şut bölgeleri alınamadı: ${error.message}`;return null;}).finally(()=>{state.shotZoneRequest=null});return state.shotZoneRequest;}
async function shotZonePage(){state.shotZoneSeason="2026-27";state.shotPlayerLimit=36;const teams=[...new Map(state.players.map(p=>[p.teamAbbr,{abbr:p.teamAbbr,name:p.team}])).values()].filter(t=>t.abbr).sort((a,b)=>a.name.localeCompare(b.name,"tr")),positions=[...new Set(state.players.flatMap(p=>String(p.position||"").split("/").map(v=>v.trim()).filter(Boolean)))].sort();content.innerHTML=header("SHOT ZONE ANALYZER","Oyuncu ortalamalarını filtrele ve gerçek NBA şut bölgelerini karşılaştır.")+`<div class="shot-zone-intro"><div><div class="eyebrow">PLAYER SHOOTING LAB</div><h2>HANGİ OYUNCU, <em>HANGİ BÖLGEDE?</em></h2><p>İsim, takım, pozisyon ve istatistik durumuna göre filtrele. Oyuncu seçince gerçek şut bölgelerini incele.</p></div><div class="shot-zone-season-pill">2026–27 SEZONU</div></div><div class="shot-filters"><input id="shotSearch" class="search-input" placeholder="Oyuncu adı veya takım ara..."><select id="shotTeam" class="filter-select"><option value="">TÜM TAKIMLAR</option>${teams.map(t=>`<option value="${esc(t.abbr)}">${esc(t.name)}</option>`).join("")}</select><select id="shotPosition" class="filter-select"><option value="">TÜM POZİSYONLAR</option>${positions.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join("")}</select><select id="shotAvailability" class="filter-select"><option value="all">TÜM OYUNCULAR</option><option value="any">EN AZ BİR ORTALAMASI OLANLAR</option><option value="complete">PPG + RPG + APG TAM</option><option value="missing">ORTALAMASI OLMAYANLAR</option></select><select id="shotSort" class="filter-select"><option value="ppg">SAYI ORTALAMASINA GÖRE</option><option value="rpg">RİBAUND ORTALAMASINA GÖRE</option><option value="apg">ASİST ORTALAMASINA GÖRE</option><option value="name">İSME GÖRE</option></select><select id="shotDirection" class="filter-select"><option value="desc">YÜKSEKTEN DÜŞÜĞE</option><option value="asc">DÜŞÜKTEN YÜKSEĞE</option></select></div><p class="form-note" id="shotPlayerCount"></p><div class="shot-zone-layout"><section class="detail-panel shot-player-list-panel"><div class="shot-zone-data-heading"><div><div class="eyebrow">PLAYER DATABASE</div><h3>OYUNCU ORTALAMALARI</h3></div><span class="source-pill">ESPN SEZON VERİSİ</span></div><div class="shot-player-list" id="shotPlayerList"></div><button class="btn-ghost shot-more-btn" id="shotMore" hidden>DAHA FAZLA GÖSTER</button></section><section class="detail-panel shot-selected-panel"><div class="shot-zone-data-heading"><div><div class="eyebrow">PLAYER SCOUT</div><h3>OYUNCU ANALİZİ</h3></div><button class="btn-ghost" id="shotZoneRefresh">ŞUT VERİSİNİ YENİLE ↻</button></div><p class="form-note" id="shotZoneStatus">Bölgesel şut istatistikleri NBA Stats kaynağından yükleniyor...</p><div id="shotSelectedPlayer"><div class="loading-card">Oyuncu verileri hazırlanıyor...</div></div></section></div><p class="form-note">PPG/RPG/APG mevcut ESPN sezon ortalamalarıdır. Bölgesel FGM/FGA/FG% verileri NBA Stats LeagueDashPlayerShotLocations kaynağından çekilir. Veri sağlanmazsa demo yüzdesi gösterilmez.</p>`;state.shotSelectedPlayerId=state.players.find(hasPlayerAverages)?.id||state.players[0]?.id||null;$("#shotSearch").oninput=()=>{state.shotPlayerLimit=36;drawShotPlayers()};["#shotTeam","#shotPosition","#shotAvailability","#shotSort","#shotDirection"].forEach(sel=>$(sel).onchange=()=>{state.shotPlayerLimit=36;drawShotPlayers()});$("#shotMore").onclick=()=>{state.shotPlayerLimit+=36;drawShotPlayers()};$("#shotZoneRefresh").onclick=()=>{state.shotZoneRows=[];state.shotZoneRequest=null;loadShotZoneRows(state.shotZoneSeason,true)};drawShotPlayers();drawShotPlayerDetail();loadShotZoneRows(state.shotZoneSeason);}


// PLAYER DEVELOPMENT — tarihsel sezon verileri ESPN'den gelir; eğilim tahminleri açıkça tahmin olarak etiketlenir.
function developmentAge(birthDate, seasonEndYear=null){
 if(!birthDate)return "—";
 const dob=new Date(birthDate);if(Number.isNaN(dob.getTime()))return "—";
 const at=seasonEndYear?new Date(seasonEndYear,5,30):new Date();let age=at.getFullYear()-dob.getFullYear();
 if(at.getMonth()<dob.getMonth()||(at.getMonth()===dob.getMonth()&&at.getDate()<dob.getDate()))age--;
 return age>=15&&age<60?String(age):"—";
}
function developmentNumber(v,suffix=""){
 if(v===null||v===undefined||v===""||!Number.isFinite(Number(v)))return "—";
 const n=Number(v);return `${n.toFixed(1)}${suffix}`;
}
function developmentPercent(v){if(v===null||v===undefined||v===""||!Number.isFinite(Number(v)))return null;let n=Number(v);if(n>0&&n<=1.00001)n*=100;return n;}
function developmentChart(rows,key,label){
 const points=rows.filter(r=>r[key]!==null&&r[key]!==undefined&&Number.isFinite(Number(r[key])));
 if(points.length<2)return `<div class="dev-chart-empty">${points.length?`${label}: ${developmentNumber(points[0][key])}`:"Bu istatistik için yeterli sezon verisi yok."}</div>`;
 const w=520,h=150,pad=24,values=points.map(x=>Number(x[key])),min=Math.min(...values),max=Math.max(...values),span=Math.max(max-min,1),firstYear=Number(points[0].seasonEndYear),lastYear=Number(points[points.length-1].seasonEndYear),yearSpan=Math.max(1,lastYear-firstYear);
 const xy=points.map(r=>({x:pad+((Number(r.seasonEndYear)-firstYear)/yearSpan)*(w-pad*2),y:h-pad-((Number(r[key])-min)/span)*(h-pad*2),r}));
 const path=xy.map((p,i)=>`${i?"L":"M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
 const circles=xy.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="4" fill="#ff8a45" stroke="#111720" stroke-width="2"><title>${esc(p.r.season)}: ${developmentNumber(p.r[key])}</title></circle>`).join("");
 const labels=xy.map(p=>`<text x="${p.x}" y="${h-5}" text-anchor="middle">${esc(p.r.season.slice(2))}</text>`).join("");
 return `<div class="dev-chart-wrap"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)} sezon grafiği"><line x1="${pad}" y1="${h-pad}" x2="${w-pad}" y2="${h-pad}" stroke="#667080" stroke-opacity=".55"/><line x1="${pad}" y1="${pad}" x2="${w-pad}" y2="${pad}" stroke="#667080" stroke-opacity=".2"/><path d="${path}" fill="none" stroke="#f28a48" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${circles}${labels}</svg><div class="dev-chart-range"><span>Min ${developmentNumber(min)}</span><span>Max ${developmentNumber(max)}</span></div></div>`;
}
function developmentProjection(rows,key){
 const points=rows.filter(r=>r[key]!==null&&r[key]!==undefined&&Number.isFinite(Number(r[key]))).slice(-4);
 if(points.length<2)return null;
 const vals=points.map(r=>({x:Number(r.seasonEndYear),y:Number(r[key])})),n=vals.length;
 const sx=vals.reduce((s,p)=>s+p.x,0),sy=vals.reduce((s,p)=>s+p.y,0),sxx=vals.reduce((s,p)=>s+p.x*p.x,0),sxy=vals.reduce((s,p)=>s+p.x*p.y,0);
 const den=n*sxx-sx*sx;if(!den)return null;
 const slope=(n*sxy-sx*sy)/den,intercept=(sy-slope*sx)/n;
 const estimate=Math.max(0,intercept+slope*(vals[n-1].x+1));return {value:estimate,last:vals[n-1].y,change:estimate-vals[n-1].y,samples:n};
}
function developmentPercentile(player,key){
 const rows=state.players.map(p=>Number(p[key])).filter(v=>Number.isFinite(v));
 if(rows.length<8||player[key]===null||player[key]===undefined||!Number.isFinite(Number(player[key])))return null;
 const below=rows.filter(v=>v<Number(player[key])).length+(rows.filter(v=>v===Number(player[key])).length-1)/2;
 return Math.round(below/Math.max(1,rows.length-1)*100);
}
function developmentInsights(player){
 const metrics=[{key:"ppg",name:"Sayı üretimi",good:"Hücum üretimi yüksek",low:"Sayı üretimi gelişebilir"},{key:"rpg",name:"Ribaund",good:"Ribaund katkısı güçlü",low:"Ribaund katkısı görece düşük"},{key:"apg",name:"Oyun kurma",good:"Oyun kurma katkısı yüksek",low:"Asist katkısı gelişebilir"}];
 const ranked=metrics.map(m=>({...m,pct:developmentPercentile(player,m.key)})).filter(m=>m.pct!==null).sort((a,b)=>b.pct-a.pct);
 if(!ranked.length)return `<p class="form-note">Oyuncunun güçlü ve gelişime açık alanlarını karşılaştırmak için yeterli aktif oyuncu istatistiği henüz bulunmuyor.</p>`;
 const strengths=ranked.filter(x=>x.pct>=70),growth=ranked.filter(x=>x.pct<=30);
 return `<div class="dev-insight-grid">${strengths.map(x=>`<div class="dev-insight strength"><span>GÜÇLÜ ALAN</span><b>${x.name}</b><small>Verisi bulunan aktif oyuncuların yaklaşık üst %${100-x.pct} diliminde.</small></div>`).join("")}${growth.map(x=>`<div class="dev-insight growth"><span>GELİŞİME AÇIK</span><b>${x.name}</b><small>Verisi bulunan aktif oyuncular arasında alt %${x.pct} diliminde.</small></div>`).join("")}${!strengths.length&&!growth.length?`<div class="dev-insight neutral"><span>GENEL DEĞERLENDİRME</span><b>Dengeli profil</b><small>Mevcut ortalamaları aktif oyuncu havuzunun orta aralığında.</small></div>`:""}</div><p class="form-note">Karşılaştırma, NBA Arena'da istatistik verisi bulunan aktif oyuncular arasındaki yüzdelik konumdur; pozisyon ve dakika etkisi için düzeltilmiş bir scout notu değildir.</p>`;
}
function developmentDetailMarkup(player,data){
 const seasons=(data?.seasons||[]).slice().sort((a,b)=>a.seasonEndYear-b.seasonEndYear),current=player.currentStats||{},latest=seasons[seasons.length-1]||{};
 const value=(k)=>latest[k]??current[k]??player[k]??null;
 const age=developmentAge(player.birthDate),photo=player.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(player.espnId||"")}.png`;
 const forecast=[{key:"ppg",label:"SAYI / MAÇ"},{key:"rpg",label:"RİBAUND / MAÇ"},{key:"apg",label:"ASİST / MAÇ"}].map(m=>({...m,projection:developmentProjection(seasons,m.key)}));
 const forecastHtml=forecast.map(m=>`<div class="dev-projection-card"><small>${m.label}</small><b>${m.projection?developmentNumber(m.projection.value):"—"}</b><span>${m.projection?`${m.projection.change>=0?"+":""}${developmentNumber(m.projection.change)} sonraki sezon eğilimi`:"Yeterli geçmiş veri yok"}</span></div>`).join("");
 const tableRows=seasons.slice().reverse().map(r=>`<tr><td><b>${esc(r.season)}</b></td><td>${developmentAge(player.birthDate,r.seasonEndYear)}</td><td>${developmentNumber(r.gp)}</td><td>${developmentNumber(r.ppg)}</td><td>${developmentNumber(r.rpg)}</td><td>${developmentNumber(r.apg)}</td><td>${developmentPercent(r.fgPct)===null?"—":`${developmentPercent(r.fgPct).toFixed(1)}%`}</td><td>${developmentPercent(r.threePct)===null?"—":`${developmentPercent(r.threePct).toFixed(1)}%`}</td></tr>`).join("");
 return `<section class="dev-player-hero"><img src="${esc(photo)}" alt="${esc(player.name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${logo(player.teamAbbr)}'"><div class="dev-player-main"><div class="eyebrow">${esc(player.teamAbbr||"")} · ${esc(player.position||"NBA OYUNCUSU")}</div><h2>${esc(player.name)}</h2><p>${esc(player.team||"")} · #${esc(player.number??"—")} · ${age==="—"?"Yaş bilgisi yok":`${age} yaş`}${player.experience!=null?` · ${player.experience} sezon deneyim` : ""}</p></div><div class="dev-current-averages"><div><b>${developmentNumber(value("ppg"))}</b><small>PPG</small></div><div><b>${developmentNumber(value("rpg"))}</b><small>RPG</small></div><div><b>${developmentNumber(value("apg"))}</b><small>APG</small></div></div></section>
 ${data?.warning?`<p class="dev-warning">${esc(data.warning)}</p>`:""}
 <div class="dev-chart-grid"><section class="detail-panel dev-chart-card"><div class="eyebrow">SCORING TREND</div><h3>SAYI ORTALAMASI · PPG</h3>${developmentChart(seasons,"ppg","Sayı / maç")}</section><section class="detail-panel dev-chart-card"><div class="eyebrow">REBOUND TREND</div><h3>RİBAUND · RPG</h3>${developmentChart(seasons,"rpg","Ribaund / maç")}</section><section class="detail-panel dev-chart-card"><div class="eyebrow">PLAYMAKING TREND</div><h3>ASİST · APG</h3>${developmentChart(seasons,"apg","Asist / maç")}</section></div>
 <section class="detail-panel dev-history-panel"><div class="dev-section-heading"><div><div class="eyebrow">SEASON BY SEASON</div><h3>SEZON GEÇMİŞİ</h3></div><span class="source-pill">${esc(data?.source||"ESPN")}</span></div><div class="dev-table-scroll"><table class="dev-history-table"><thead><tr><th>SEZON</th><th>YAŞ</th><th>GP</th><th>PPG</th><th>RPG</th><th>APG</th><th>FG%</th><th>3P%</th></tr></thead><tbody>${tableRows||`<tr><td colspan="8">ESPN'den bu oyuncu için geçmiş sezon verisi gelmedi.</td></tr>`}</tbody></table></div><p class="form-note">Sezon sonu yaşı 30 Haziran tarihine göre hesaplanır. Boş hücreler ESPN'in ilgili sezon için istatistik sağlamadığı anlamına gelir.</p></section>
 <section class="detail-panel dev-insights-panel"><div class="dev-section-heading"><div><div class="eyebrow">PLAYER SCOUT</div><h3>GÜÇLÜ YÖNLER & GELİŞİM ALANLARI</h3></div></div>${developmentInsights(player.currentStats?{...player,...player.currentStats}:player)}</section>
 <section class="detail-panel dev-projection-panel"><div class="dev-section-heading"><div><div class="eyebrow">NEXT SEASON</div><h3>SONRAKİ SEZON EĞİLİM TAHMİNİ</h3></div><span class="source-pill">MODEL TAHMİNİ</span></div><div class="dev-projection-grid">${forecastHtml}</div><p class="form-note">Bu değerler son mevcut sezon eğiliminden hesaplanan basit doğrusal tahminlerdir. Gerçek performans beklentisi veya garanti değildir; takım rolü, sakatlık, dakika ve yaş etkileri ayrıca modellenmez.</p></section>`;
}
function drawDevelopmentPlayers(){
 const host=$("#developmentPlayerList");if(!host)return;
 const q=state.developmentSearch.trim().toLocaleLowerCase("tr-TR"),team=state.developmentTeam,pos=state.developmentPosition,sort=state.developmentSort;
 let rows=state.players.filter(p=>{const hay=`${p.name} ${p.team} ${p.teamAbbr} ${p.position}`.toLocaleLowerCase("tr-TR");return(!q||hay.includes(q))&&(!team||p.teamAbbr===team)&&(!pos||String(p.position||"").split("/").map(x=>x.trim()).includes(pos));});
 rows.sort((a,b)=>sort==="name"?a.name.localeCompare(b.name,"tr"):(Number(b[sort]??-Infinity)-Number(a[sort]??-Infinity)));
 const visible=rows.slice(0,state.developmentLimit);host.innerHTML=visible.length?visible.map(p=>`<button class="dev-player-row ${String(p.id)===String(state.developmentSelectedId)?"selected":""}" data-development-player="${esc(p.id)}"><img src="${esc(p.headshot||`https://a.espncdn.com/i/headshots/nba/players/full/${encodeURIComponent(p.espnId||"")}.png`)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${logo(p.teamAbbr)}'"><span><b>${esc(p.name)}</b><small>${esc(p.team)} · ${esc(p.position||"—")}</small></span><strong>${statText(p.ppg)} <small>PPG</small></strong></button>`).join(""):`<div class="empty-card">Filtrelere uygun oyuncu bulunamadı.</div>`;
 const count=$("#developmentPlayerCount");if(count)count.textContent=`${rows.length} oyuncu · ${visible.length} gösteriliyor`;
 const more=$("#developmentMore");if(more){more.hidden=rows.length<=visible.length;more.textContent=`DAHA FAZLA OYUNCU · ${rows.length-visible.length} KALDI`;}
}
let developmentLoadToken=0;
async function loadDevelopmentPlayer(id,force=false){
 const p=state.players.find(x=>String(x.id)===String(id));if(!p)return;
 state.developmentSelectedId=p.id;state.developmentLoading=true;state.developmentError="";state.developmentData=null;drawDevelopmentPlayers();
 const host=$("#developmentDetail");if(host)host.innerHTML=`<div class="loading-card">${esc(p.name)} için son altı sezonun istatistikleri alınıyor <span class="loader"></span><small>Bu işlem yalnızca seçtiğin oyuncu için yapılır ve sonraki açılışlarda önbellekten yüklenir.</small></div>`;
 const token=++developmentLoadToken;
 try{const data=await api(`/players/${encodeURIComponent(p.id)}/development${force?"?refresh=1":""}`,{noCache:force});if(token!==developmentLoadToken||state.page!=="development")return;state.developmentData=data;state.developmentLoading=false;if(host)host.innerHTML=developmentDetailMarkup(data.player||p,data);scheduleVisiblePlayerStats([p]);}
 catch(error){if(token!==developmentLoadToken)return;state.developmentLoading=false;state.developmentError=error.message;if(host)host.innerHTML=`<div class="empty-card">${esc(error.message)}<button class="btn-ghost" id="developmentRetry">TEKRAR DENE ↻</button></div>`;$("#developmentRetry").onclick=()=>loadDevelopmentPlayer(p.id,true);}
}
async function playerDevelopmentPage(){
 state.developmentLimit=48;state.developmentSearch="";state.developmentTeam="";state.developmentPosition="";state.developmentSort="ppg";
 const players=state.players||[],teamOptions=[...new Map(players.map(p=>[p.teamAbbr,{abbr:p.teamAbbr,name:p.team}])).values()].filter(t=>t.abbr).sort((x,y)=>x.name.localeCompare(y.name,"tr")),positions=[...new Set(players.flatMap(p=>String(p.position||"").split("/").map(x=>x.trim()).filter(Boolean)))].sort();
 const initial=players.find(p=>p.ppg!=null||p.rpg!=null||p.apg!=null)||players[0];state.developmentSelectedId=initial?.id||null;
 content.innerHTML=header("PLAYER DEVELOPMENT","Oyuncuların sezonlar arası gelişimini, güçlü yönlerini ve performans eğilimlerini incele.")+`<div class="dev-intro"><div><div class="eyebrow">PLAYER GROWTH CENTER</div><h2>GELİŞİMİNİ <em>TAKİP ET.</em></h2><p>Son altı sezonun ESPN istatistiklerini incele. Sezonlar arası değişimi, yaşını ve aktif oyuncu havuzundaki göreli performansını gör.</p></div><span class="dev-season-label">2021–22 → 2026–27</span></div><div class="dev-filters"><input id="developmentSearch" class="search-input" placeholder="Oyuncu ara..."><select id="developmentTeam" class="filter-select"><option value="">TÜM TAKIMLAR</option>${teamOptions.map(t=>`<option value="${esc(t.abbr)}">${esc(t.name)}</option>`).join("")}</select><select id="developmentPosition" class="filter-select"><option value="">TÜM POZİSYONLAR</option>${positions.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join("")}</select><select id="developmentSort" class="filter-select"><option value="ppg">SAYI ORTALAMASINA GÖRE</option><option value="rpg">RİBAUND ORTALAMASINA GÖRE</option><option value="apg">ASİST ORTALAMASINA GÖRE</option><option value="name">İSME GÖRE</option></select></div><p id="developmentPlayerCount" class="form-note"></p><div class="dev-layout"><section class="detail-panel dev-roster-panel"><div class="dev-section-heading"><div><div class="eyebrow">ACTIVE PLAYER DATABASE</div><h3>OYUNCU SEÇ</h3></div><span class="source-pill">ESPN ROSTERS</span></div><div id="developmentPlayerList" class="dev-player-list"></div><button class="btn-ghost" id="developmentMore" hidden>DAHA FAZLA OYUNCU</button></section><section class="dev-detail-column"><div class="detail-panel dev-detail-panel"><div class="dev-section-heading"><div><div class="eyebrow">PLAYER DEVELOPMENT REPORT</div><h3>OYUNCU RAPORU</h3></div><button class="btn-ghost" id="developmentRefresh">VERİYİ YENİLE ↻</button></div><div id="developmentDetail"><div class="loading-card">Oyuncu seçiliyor...</div></div></div></section></div><p class="form-note">Kaynak: ESPN Web API. Verisi bulunmayan sezonlar boş bırakılır; örnek veya uydurma istatistik üretilmez. Gelecek sezon değerleri yalnızca eğilim tahminidir.</p>`;
 drawDevelopmentPlayers();
 $("#developmentSearch").oninput=e=>{state.developmentSearch=e.target.value;state.developmentLimit=48;drawDevelopmentPlayers()};
 $("#developmentTeam").onchange=e=>{state.developmentTeam=e.target.value;state.developmentLimit=48;drawDevelopmentPlayers()};
 $("#developmentPosition").onchange=e=>{state.developmentPosition=e.target.value;state.developmentLimit=48;drawDevelopmentPlayers()};
 $("#developmentSort").onchange=e=>{state.developmentSort=e.target.value;drawDevelopmentPlayers()};
 $("#developmentMore").onclick=()=>{state.developmentLimit+=48;drawDevelopmentPlayers()};
 $("#developmentRefresh").onclick=()=>{if(state.developmentSelectedId)loadDevelopmentPlayer(state.developmentSelectedId,true)};
 if(initial)await loadDevelopmentPlayer(initial.id);else $("#developmentDetail").innerHTML=`<div class="empty-card">Oyuncu kadrosu bulunamadı. Oyuncular sayfasından tekrar yüklemeyi dene.</div>`;
}

function favoritePlayerCard(f,p){
 const x=p||{id:f.id,name:f.name,team:"Güncel kadroda bulunamadı",position:"—",number:"—",ppg:null,rpg:null,apg:null};
 return `<article class="player-card favorite-player-card" data-player="${esc(x.id)}"><span class="player-number">${esc(x.number??"—")}</span><div class="player-position">${esc(x.position||"NBA PLAYER").toUpperCase()}</div><h3>${esc(x.name||f.name)}</h3><div class="player-team">${esc(x.team||"Takım bilgisi yok")}</div><div class="mini-stats"><div><b>${statText(x.ppg)}</b><small>SAYI</small></div><div><b>${statText(x.rpg)}</b><small>RİBAUND</small></div><div><b>${statText(x.apg)}</b><small>ASİST</small></div></div><button class="fav-remove-btn" data-remove="player" data-id="${esc(f.id)}">★ FAVORİLERDEN KALDIR</button></article>`
}
function drawFavoritePlayers(){
 const host=$("#favoritePlayerGrid");if(!host)return;
 const search=($("#favoritePlayerSearch")?.value||"").trim().toLocaleLowerCase("tr-TR");
 const teamFilter=$("#favoritePlayerTeam")?.value||"";
 const posFilter=$("#favoritePlayerPosition")?.value||"";
 const sort=$("#favoritePlayerSort")?.value||"added";
 const direction=$("#favoritePlayerDirection")?.value||"desc";
 const favs=state.favorites.filter(f=>f.type==="player");
 const rows=favs.map((f,index)=>{const p=state.players.find(x=>String(x.id)===String(f.id))||state.players.find(x=>x.name?.toLocaleLowerCase("tr-TR")===String(f.name).toLocaleLowerCase("tr-TR"));return {f,p,index,x:p||{id:f.id,name:f.name,team:"Güncel kadroda bulunamadı",position:"—",ppg:null,rpg:null,apg:null}}});
 const filtered=rows.filter(r=>{
  const hay=`${r.x.name||r.f.name} ${r.x.team||""} ${r.x.position||""}`.toLocaleLowerCase("tr-TR");
  return (!search||hay.includes(search))&&(!teamFilter||r.x.team===teamFilter)&&(!posFilter||String(r.x.position||"").split("/").map(v=>v.trim()).includes(posFilter)||r.x.position===posFilter);
 });
 if(sort!=="added")filtered.sort((a,b)=>{let av,bv;if(sort==="name"||sort==="team"){av=String(sort==="name"?a.x.name:a.x.team).toLocaleLowerCase("tr-TR");bv=String(sort==="name"?b.x.name:b.x.team).toLocaleLowerCase("tr-TR");return av.localeCompare(bv,"tr")*(direction==="asc"?1:-1)}const rawA=a.x[sort],rawB=b.x[sort],hasA=rawA!==null&&rawA!==undefined&&rawA!==""&&Number.isFinite(Number(rawA)),hasB=rawB!==null&&rawB!==undefined&&rawB!==""&&Number.isFinite(Number(rawB));if(!hasA&&!hasB)return 0;if(!hasA)return 1;if(!hasB)return -1;av=Number(rawA);bv=Number(rawB);return (av-bv)*(direction==="asc"?1:-1)});
 host.innerHTML=filtered.length?filtered.map(r=>favoritePlayerCard(r.f,r.p)).join(""):`<div class="empty-card">${favs.length?"Filtrelerine uygun favori oyuncu bulunamadı.":"Henüz favori oyuncun yok. Oyuncular sayfasında ☆ Favorile düğmesini kullan."}</div>`;
 const count=$("#favoritePlayerCount");if(count)count.textContent=`${favs.length} favori oyuncu · ${filtered.length} gösteriliyor`;
}
async function favoritePlayersPage(){
 content.innerHTML=header("FAVORİ OYUNCULAR","Favoriye eklediğin oyuncular burada görünür. İsim, takım ve pozisyona göre filtrele; sayı, ribaund ve asist ortalamasına göre sırala.")+`<div class="favorite-player-toolbar"><input class="search-input" id="favoritePlayerSearch" placeholder="Oyuncu, takım veya pozisyon ara..."><select class="filter-select" id="favoritePlayerTeam"><option value="">Tüm takımlar</option></select><select class="filter-select" id="favoritePlayerPosition"><option value="">Tüm pozisyonlar</option></select><select class="filter-select" id="favoritePlayerSort"><option value="added">Eklenme sırası</option><option value="ppg">Sayı ortalaması</option><option value="rpg">Ribaund ortalaması</option><option value="apg">Asist ortalaması</option><option value="name">Oyuncu adı</option><option value="team">Takım</option></select><select class="filter-select" id="favoritePlayerDirection"><option value="desc">Azalan / yüksekten düşüğe</option><option value="asc">Artan / düşükten yükseğe</option></select></div><p class="form-note" id="favoritePlayerCount">Favoriler yükleniyor...</p><div class="player-grid" id="favoritePlayerGrid"><div class="loading-card">Favori oyuncular yükleniyor <span class="loader"></span></div></div>`;
 if(!state.token){$("#favoritePlayerGrid").innerHTML=`<div class="empty-card">Favori oyuncularını görmek için <button class="fav-btn" id="favoritePlayerLogin">giriş yap</button>.</div>`;$("#favoritePlayerLogin").onclick=openAuth;$("#favoritePlayerCount").textContent="Üyelik gerekli";return}
 await Promise.all([refreshFavorites(),ensurePlayers()]);
 const players=state.favorites.filter(f=>f.type==="player").map(f=>state.players.find(p=>String(p.id)===String(f.id))||state.players.find(p=>String(p.name||"").toLocaleLowerCase("tr-TR")===String(f.name||"").toLocaleLowerCase("tr-TR"))).filter(Boolean);
 const teams=[...new Set(players.map(p=>p.team).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"tr"));
 const positions=[...new Set(players.flatMap(p=>String(p.position||"").split("/").map(v=>v.trim()).filter(Boolean)))].sort();
 $("#favoritePlayerTeam").innerHTML=`<option value="">Tüm takımlar</option>`+teams.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join("");
 $("#favoritePlayerPosition").innerHTML=`<option value="">Tüm pozisyonlar</option>`+positions.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join("");
 ["#favoritePlayerSearch"].forEach(sel=>$(sel).oninput=drawFavoritePlayers);
 ["#favoritePlayerTeam","#favoritePlayerPosition","#favoritePlayerSort","#favoritePlayerDirection"].forEach(sel=>$(sel).onchange=drawFavoritePlayers);
 drawFavoritePlayers();
 scheduleVisiblePlayerStats(state.players.filter(p=>state.favorites.some(f=>f.type==="player"&&String(f.id)===String(p.id))).slice(0,8));
 if(state.playersMeta&&!state.playersMeta.statsReady)watchPlayerStats();
}

async function renderPage(){
 if(state.page==="home"){content.innerHTML=homeMarkup();await renderHome();return}
 if(state.page==="scores"){content.innerHTML=header("MAÇ MERKEZİ","NBA maç programı, canlı skorlar ve maç sonuçları.")+`<div class="toolbar"><input class="search-input" id="scoreDate" type="date" value="${new Date().toISOString().slice(0,10)}"><button class="btn-primary" id="loadDate">MAÇLARI GETİR →</button><button class="btn-ghost" id="todayScores">BUGÜN</button></div><div class="score-grid" id="allScores"><div class="loading-card">Maçlar yükleniyor <span class="loader"></span></div></div><p class="form-note">Bir maça tıklayarak maç detayını açabilirsin. Canlı skorlar ESPN verisine bağlıdır.</p>`;const draw=async(date="")=>{const events=await loadScores(date);$("#allScores").innerHTML=events.length?events.map(scoreCard).join(""):`<div class="empty-card">Seçilen tarihte maç bulunamadı veya veriye ulaşılamadı.</div>`};await draw();$("#loadDate").onclick=()=>draw($("#scoreDate").value);$("#todayScores").onclick=()=>{const d=new Date();$("#scoreDate").value=d.toISOString().slice(0,10);draw()};return}
 if(state.page==="teams"){content.innerHTML=header("TAKIMLAR","30 takım. İki konferans. Tek hedef: şampiyonluk.")+`<div class="toolbar"><input class="search-input" id="teamSearch" placeholder="Takım ara..."><select class="filter-select" id="conference"><option value="">Tüm konferanslar</option><option>Eastern</option><option>Western</option></select></div><div class="team-grid" id="teamGrid"></div>`;const d=await api("/teams");state.teams=d.teams;drawTeams();$("#teamSearch").oninput=drawTeams;$("#conference").onchange=drawTeams;return}
 if(state.page==="players"){
 content.innerHTML=header("OYUNCULAR","30 NBA takımının güncel kadrolarını ara ve 2026-27 sayı, ribaund, asist ortalamalarını incele.",`<div class="players-header-actions"><button class="btn-primary" data-go="favoritePlayers">★ FAVORİ OYUNCULARIM</button><button class="btn-ghost" id="refreshPlayers">KADROYU YENİLE ↻</button></div>`)+`<div class="toolbar"><input class="search-input" id="playerSearch" placeholder="Oyuncu, takım veya pozisyon ara..."></div><p class="form-note" id="playersMeta">NBA kadroları ESPN üzerinden yükleniyor. İlk bağlantı biraz sürebilir...</p><div class="player-grid" id="playerGrid"><div class="loading-card">Oyuncular yükleniyor <span class="loader"></span></div></div><p class="form-note">Sayı, ribaund ve asist değerleri ESPN'in 2026-27 sezon istatistiklerinden maç başına ortalamalardır. Sezonda henüz istatistik kaydı oluşmayan veya veri sağlayıcısında bulunmayan oyuncularda alan boş gösterilir.</p>`;
 try{await ensurePlayers()}catch(error){$("#playersMeta").textContent=`Oyuncular yüklenemedi: ${error.message}`;$("#playerGrid").innerHTML=`<div class="empty-card">ESPN kadro servisine ulaşılamadı.<br><button class="btn-primary" id="retryPlayers" style="margin-top:14px">TEKRAR DENE ↻</button></div>`;$("#retryPlayers").onclick=()=>{apiMemoryCache.delete("GET:/players");go("players")};return}
 await refreshFavorites();$("#playersMeta").textContent=playersMetaText()+(state.playersMeta?.warning?` · ${state.playersMeta.warning}`:"");if(state.playersMeta?.rosterLoading)watchRosterUpdates();drawPlayers(true);$("#playerSearch").oninput=()=>drawPlayers(true);if(!state.playersMeta?.statsReady&&state.players.length===0)watchPlayerStats();$("#refreshPlayers").onclick=async()=>{const b=$("#refreshPlayers");b.disabled=true;b.textContent="YENİLENİYOR...";try{await ensurePlayers(true,true);if($("#playersMeta")){$("#playersMeta").textContent=playersMetaText()+(state.playersMeta?.warning?` · ${state.playersMeta.warning}`:"");drawPlayers()}if(!state.playersMeta?.statsReady)watchPlayerStats()}catch(error){toast(error.message)}finally{b.disabled=false;b.textContent="KADROYU YENİLE ↻"}};return
}
 if(state.page==="standings"){content.innerHTML=header("PUAN DURUMU","2026-27 sezonunda Doğu ve Batı konferanslarının güncel lig tablosu.",`<button class="btn-ghost" id="refreshStandings">TABLOYU YENİLE ↻</button>`)+`<div id="standings" class="standings-wrap"><div class="loading-card">Sıralama yükleniyor <span class="loader"></span></div></div><p class="form-note">Sıralama ESPN'in NBA konferans tablosundan alınır. Son güncelleme sunucudan gelen zaman damgasına göre gösterilir.</p>`;const drawStandings=async()=>{try{const d=await api("/standings"),rows=d.standings||[],east=d.east?.length?d.east:rows.slice(0,15),west=d.west?.length?d.west:rows.slice(15,30);const make=(title,list)=>`<div class="table-panel"><div class="table-title">${title}</div><table><thead><tr><th>TAKIM</th><th>G</th><th>M</th><th>%</th></tr></thead><tbody>${list.map((t,i)=>`<tr><td><div class="rank-team"><span>${i+1}</span><img src="${esc(t.logo||logo(t.abbr))}" onerror="this.style.display='none'">${esc(t.name)}</div></td><td>${esc(t.wins)}</td><td>${esc(t.losses)}</td><td>${esc(t.winPct)}</td></tr>`).join("")||`<tr><td colspan="4">Veri bulunamadı.</td></tr>`}</tbody></table></div>`;$("#standings").innerHTML=make("EASTERN CONFERENCE",east)+make("WESTERN CONFERENCE",west)}catch(e){$("#standings").innerHTML=`<div class="empty-card">${esc(e.message)}</div>`}};await drawStandings();$("#refreshStandings").onclick=async()=>{const b=$("#refreshStandings");b.disabled=true;b.textContent="YENİLENİYOR...";await drawStandings();b.disabled=false;b.textContent="TABLOYU YENİLE ↻"};return}
 if(state.page==="compare"){await ensurePlayers();renderPlayerComparePage();return}
 if(state.page==="news"){content.innerHTML=header("NBA HABER MERKEZİ","NBA dünyasından son haberler ve gelişmeler.")+`<div class="news-toolbar"><span class="source-pill">● ESPN HABER AKIŞI</span><button class="btn-ghost" id="refreshNews">YENİLE ↻</button></div><div id="newsGrid" class="news-grid"><div class="loading-card">Haberler yükleniyor <span class="loader"></span></div></div>`;const draw=async()=>{try{const d=await api("/news");$("#newsGrid").innerHTML=(d.articles||[]).map(newsCard).join("")||`<div class="empty-card">Şu anda haber bulunamadı.</div>`}catch(e){$("#newsGrid").innerHTML=`<div class="empty-card">${esc(e.message)}</div>`}};await draw();$("#refreshNews").onclick=draw;return}
 if(["gm","simulation","budget","shotzone","development"].includes(state.page)){await ensurePlayers();if(state.page==="gm")gmPage();if(state.page==="simulation")simulationPage();if(state.page==="budget")budgetPage();if(state.page==="shotzone")shotZonePage();if(state.page==="development")playerDevelopmentPage();return}
 if(state.page==="favorites"){content.innerHTML=header("FAVORİLER","Takip ettiğin takımlar ve oyuncular burada.",`<button class="btn-primary" data-go="favoritePlayers">FAVORİ OYUNCULARIM →</button>`)+`<div id="favList" class="fav-list"></div>`;if(!state.token){$("#favList").innerHTML=`<div class="empty-card">Favorilerini görmek için <button class="fav-btn" id="favLogin">giriş yap</button>.</div>`;$("#favLogin").onclick=openAuth;return}try{await refreshFavorites();$("#favList").innerHTML=state.favorites.length?state.favorites.map(f=>`<div class="fav-item"><span>${f.type==="team"?"▦":"♟"}</span><b>${esc(f.name)}</b><small>${f.type==="team"?"TAKIM":"OYUNCU"}</small>${f.type==="player"?`<button class="text-link" data-go="favoritePlayers">OYUNCU FAVORİLERİ →</button>`:""}<button class="fav-btn" data-remove="${esc(f.type)}" data-id="${esc(f.id)}">Kaldır</button></div>`).join(""):`<div class="empty-card">Henüz favori eklemedin.</div>`}catch(e){$("#favList").innerHTML=`<div class="empty-card">${esc(e.message)}</div>`}return}
 if(state.page==="favoritePlayers"){await favoritePlayersPage();return}
}
function newsCard(a){const date=a.published?new Date(a.published).toLocaleDateString("tr-TR",{day:"numeric",month:"long",year:"numeric"}):"NBA";return `<article class="news-card">${a.image?`<img loading="lazy" decoding="async" src="${esc(a.image)}" alt="" onerror="this.style.display='none'">`:`<div class="news-placeholder">NBA</div>`}<div class="news-copy"><div class="eyebrow">NBA NEWS · ${esc(date)}</div><h3>${esc(a.headline)}</h3><p>${esc(a.description)}</p>${a.url?`<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">HABERİ OKU ↗</a>`:`<span class="news-source">ESPN</span>`}</div></article>`}
async function showPlayer(id){try{const d=await api(`/players/${encodeURIComponent(id)}`),p=d.player;content.innerHTML=`<button class="back-link" data-back="players">← OYUNCULARA DÖN</button><section class="profile-hero"><div class="profile-number">${p.number}</div><div><div class="eyebrow">${esc(p.position).toUpperCase()} · ${esc(p.team)}</div><h1>${esc(p.name)}</h1><p>NBA ARENA OYUNCU PROFİLİ</p>${favoriteButton("player",p.id,p.name,"☆ FAVORİLERE EKLE")}</div><img src="${esc(p.headshot||logo(p.teamAbbr))}" alt="" onerror="this.onerror=null;this.src='${logo(p.teamAbbr)}'"></section><div class="profile-stats"><div><b>${statText(p.ppg)}</b><span>SAYI / MAÇ</span></div><div><b>${statText(p.rpg)}</b><span>RİBAUND / MAÇ</span></div><div><b>${statText(p.apg)}</b><span>ASİST / MAÇ</span></div></div><div class="detail-panel"><h2>OYUNCU BİLGİLERİ</h2><div class="info-grid"><div><small>TAKIM</small><b>${esc(p.team)}</b></div><div><small>FORMA NUMARASI</small><b>#${p.number}</b></div><div><small>POZİSYON</small><b>${esc(p.position)}</b></div><div><small>BOY</small><b>${esc(p.height||"—")}</b></div><div><small>KİLO</small><b>${esc(p.weight||"—")}</b></div></div><p class="form-note">Sayı, ribaund ve asist ortalamaları ESPN'in 2026-27 sezon istatistiklerinden alınır. Sezonda henüz kaydı oluşmayan oyuncularda değerler boş gösterilir.</p></div>`}catch(e){toast(e.message);go("players")}}
async function showTeam(abbr){try{const d=await api(`/teams/${encodeURIComponent(abbr)}`),t=d.team;content.innerHTML=`<button class="back-link" data-back="teams">← TAKIMLARA DÖN</button><section class="profile-hero team-profile"><img src="${logo(t.abbr)}" alt="${esc(t.name)}" onerror="this.style.display='none'"><div><div class="eyebrow">${t.conference.toUpperCase()} CONFERENCE</div><h1>${esc(t.name)}</h1><p>${t.abbr} · NBA TAKIM PROFİLİ</p>${favoriteButton("team",t.abbr,t.name,"☆ FAVORİLERE EKLE")}</div></section><div class="detail-panel"><h2>TAKIM KADROSU</h2><div class="roster-grid">${d.roster.length?d.roster.map(p=>`<article class="roster-card" data-player="${esc(p.id)}"><b>#${p.number} ${esc(p.name)}</b><span>${esc(p.position)}</span></article>`).join(""):`<p class="form-note">ESPN servisinden bu takım için oyuncu kadrosu alınamadı.</p>`}</div></div>`}catch(e){toast(e.message);go("teams")}}
async function showGame(id,refresh=false){
 const back=`<button class="back-link" data-back="scores">← MAÇ MERKEZİNE DÖN</button>`;
 content.innerHTML=back+header("MAÇ DETAYI","Skor, takım istatistikleri, oyuncu box score'u ve maç akışı.")+`<div class="loading-card">Maçın ayrıntılı box score verileri yükleniyor <span class="loader"></span></div>`;
 try{
  const d=await api(`/games/${encodeURIComponent(id)}${refresh?"?refresh=1":""}`,{noCache:true});
  const comp=d.header?.competitions?.[0]||{};
  const competitors=comp.competitors||[];
  const away=competitors.find(x=>x.homeAway==="away")||competitors[1];
  const home=competitors.find(x=>x.homeAway==="home")||competitors[0];
  const teamName=x=>x?.team?.displayName||x?.team?.name||"Takım";
  const statLabel=value=>({"fieldGoalPct":"ŞUT %","threePointPct":"3 SAYI %","freeThrowPct":"SERBEST ATIŞ %","rebounds":"RİBAUND","offensiveRebounds":"HÜCUM RİBAUNDU","defensiveRebounds":"SAVUNMA RİBAUNDU","assists":"ASİST","steals":"TOP ÇALMA","blocks":"BLOK","turnovers":"TOP KAYBI","fouls":"FAUL","points":"SAYI"}[String(value||"").replace(/[^a-zA-Z]/g,"")]||String(value||"").replace(/([a-z])([A-Z])/g,"$1 $2").toUpperCase());
  const teamCard=x=>x?`<div class="game-team"><img loading="lazy" decoding="async" src="${esc(x.team?.logo||"")}" alt="" onerror="this.style.display='none'"><h2>${esc(teamName(x))}</h2><strong>${esc(x.score??"—")}</strong><div class="game-period-scores">${(x.linescores||[]).map((line,index)=>`<span>${index+1}Ç <b>${esc(line.displayValue??line.value??"—")}</b></span>`).join("")}</div></div>`:"<div class=\"game-team\"><h2>Takım bilgisi bekleniyor</h2></div>";
  const allLines=[away,home].filter(Boolean).flatMap(x=>x.linescores||[]);
  const periodCount=Math.max(0,...[away,home].filter(Boolean).map(x=>(x.linescores||[]).length));
  const status=comp.status?.type?.detail||comp.status?.type?.description||d.header?.season?.name||"NBA karşılaşması";
  const dateValue=comp.date||d.header?.competitions?.[0]?.date||null;
  const dateText=dateValue?new Date(dateValue).toLocaleString("tr-TR",{weekday:"long",day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"}):"";
  const venue=comp.venue?.fullName||comp.venue?.address?.city||"NBA";
  const teamStats=d.boxscore?.teams||[];
  const teamStatsMarkup=teamStats.length?`<section class="detail-panel game-section"><div class="game-section-head"><div><small>TEAM BOX SCORE</small><h2>TAKIM İSTATİSTİKLERİ</h2></div></div><div class="game-team-stats-grid">${teamStats.map(block=>{const stats=block.statistics||[];const selected=stats.filter(s=>/^(fieldGoalPct|threePointPct|freeThrowPct|rebounds|assists|turnovers|steals|blocks|offensiveRebounds|defensiveRebounds|points)$/i.test(String(s.name||s.abbreviation||"")));return `<article class="game-team-stat-card"><div class="game-team-stat-title"><b>${esc(block.team?.displayName||block.team?.name||"Takım")}</b><span>${esc(block.team?.abbreviation||"")}</span></div><div class="game-team-stat-items">${selected.map(s=>`<div><span>${esc(statLabel(s.name||s.abbreviation))}</span><b>${esc(s.displayValue??s.value??"—")}</b></div>`).join("")||`<p class="form-note">Takım istatistiği sağlanmadı.</p>`}</div></article>`}).join("")}</div></section>`:"";
  const statColumns=["MIN","FG","3PT","FT","REB","AST","STL","BLK","TO","PTS","+/-"];
  const findIndex=(names,header)=>names.findIndex(name=>String(name).trim().toUpperCase()===header);
  const playerTables=(d.boxscore?.players||[]).map(block=>{
   const groups=block.statistics||[];
   const group=groups.find(g=>Array.isArray(g.athletes)&&g.athletes.length)||groups[0];
   if(!group)return "";
   const names=group.names||group.labels||group.keys||[];
   const rows=group.athletes||group.players||[];
   if(!rows.length)return "";
   const indexes=statColumns.map(column=>findIndex(names,column));
   const tableRows=rows.map(row=>{const athlete=row.athlete||row.player||row;const values=Array.isArray(row.stats)?row.stats:(Array.isArray(row.values)?row.values:[]);const playerName=athlete.displayName||athlete.fullName||athlete.name||"Oyuncu";const position=athlete.position?.abbreviation||"";return `<tr><td class="game-player-name"><b>${esc(playerName)}</b><small>${esc(position)}</small></td>${indexes.map((index,i)=>`<td>${index>=0?esc(values[index]??"—"):"—"}</td>`).join("")}</tr>`}).join("");
   return `<section class="detail-panel game-section"><div class="game-section-head"><div><small>PLAYER BOX SCORE</small><h2>${esc(block.team?.displayName||block.team?.name||"TAKIM")}</h2></div><span class="source-pill">${esc(block.team?.abbreviation||"NBA")}</span></div><div class="game-table-scroll"><table class="game-player-table"><thead><tr><th>OYUNCU</th>${statColumns.map(column=>`<th>${column}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table></div></section>`;
  }).join("");
  const leaderGroups=(d.leaders||[]).filter(group=>(group.leaders||[]).length);
  const leadersMarkup=leaderGroups.length?`<section class="detail-panel game-section"><div class="game-section-head"><div><small>GAME LEADERS</small><h2>MAÇIN LİDERLERİ</h2></div></div><div class="game-leaders-grid">${leaderGroups.map(group=>`<article class="game-leader-card"><span>${esc(group.displayName||group.name||"LİDER")}</span>${(group.leaders||[]).slice(0,2).map(leader=>`<div><b>${esc(leader.athlete?.displayName||leader.athlete?.fullName||"Oyuncu")}</b><strong>${esc(leader.displayValue??leader.value??"—")}</strong></div>`).join("")}</article>`).join("")}</div></section>`:"";
  const playItems=(d.plays||[]).filter(play=>play.text||play.shortText||play.scoringPlay).slice(-10).reverse();
  const playsMarkup=playItems.length?`<section class="detail-panel game-section"><div class="game-section-head"><div><small>PLAY BY PLAY</small><h2>MAÇ AKIŞI</h2></div></div><div class="game-play-feed">${playItems.map(play=>`<div class="game-play-row ${play.scoringPlay?"scoring":""}"><span>${esc(play.period?.number?`${play.period.number}. ÇEYREK`:"")}</span><b>${esc(play.clock?.displayValue||play.clock||"")}</b><p>${esc(play.text||play.shortText||"Maç aksiyonu")}</p>${play.scoreValue?`<strong>+${esc(play.scoreValue)}</strong>`:""}</div>`).join("")}</div></section>`:"";
  const dateAndVenue=[dateText,venue,comp.attendance?`Seyirci: ${Number(comp.attendance).toLocaleString("tr-TR")}`:""].filter(Boolean).join(" · ");
  const hasBox=!!(d.available?.playerStats||d.available?.teamStats||teamStats.length||playerTables);
  let noStats="";
  if(!hasBox){
   const isPre=comp.status?.type?.state==="pre";
   noStats=`<div class="empty-card">${isPre?"Karşılaşma henüz başlamadı. Oyuncu box score ve maç istatistikleri maç başladıktan sonra yayınlanacak.":"ESPN bu karşılaşma için şu anda ayrıntılı box score sağlamadı. Maç durumunu yenileyerek tekrar kontrol edebilirsin."}<button class="btn-ghost" id="retryGameDetails" style="margin-top:12px">VERİLERİ TEKRAR YÜKLE ↻</button></div>`;
  }else if(!playerTables){
   noStats=`<div class="empty-card">Takım özeti mevcut ancak ESPN oyuncu bazlı box score satırlarını bu maç için henüz yayınlamadı.<button class="btn-ghost" id="retryGameDetails" style="margin-top:12px">VERİLERİ TEKRAR YÜKLE ↻</button></div>`;
  }
  const periodSummary=periodCount?`<div class="game-period-summary"><b>ÇEYREK DAĞILIMI</b><span>1Ç–4Ç skorları takım kartlarında gösterilir.</span></div>`:"";
  const gameHero=`<section class="game-detail game-detail-enhanced"><div class="eyebrow">${esc(status)}</div><div class="game-scoreline">${teamCard(away)}<div class="game-vs">VS</div>${teamCard(home)}</div><div class="game-meta-line">${esc(dateAndVenue)}</div>${periodSummary}</section>`;
  const sourceMarkup=`<section class="detail-panel game-section game-source-note"><div class="game-section-head"><div><small>DATA SOURCE</small><h2>VERİ BİLGİSİ</h2></div><span class="source-pill">${esc(d.source||"ESPN")}</span></div><p class="form-note">Maç özeti ve box score ESPN servislerinden alınır. Canlı maçlarda istatistikler oyun devam ederken güncellenebilir; başlamamış maçlarda oyuncu istatistikleri bulunmaz.</p></section>`;
  content.innerHTML=[back,gameHero,teamStatsMarkup,leadersMarkup,playerTables||noStats,playsMarkup,sourceMarkup].join("");
  const retry=$("#retryGameDetails");if(retry)retry.onclick=()=>showGame(id,true);
 }catch(error){content.innerHTML=`${back}${header("MAÇ DETAYI","Maç verisi yeniden denenebilir.")}<div class="empty-card">Maç bilgileri şu anda yüklenemedi: ${esc(error.message)}<br><button class="btn-primary" id="retryGameDetails" style="margin-top:14px">TEKRAR DENE ↻</button></div>`;const retry=$("#retryGameDetails");if(retry)retry.onclick=()=>showGame(id,true)}
}
function openAuth(){if(state.user){if(confirm("Oturumu kapatmak istiyor musun?")){state.token=null;state.user=null;state.favorites=[];localStorage.removeItem("nba_token");updateUser();go(state.page)}return}$("#authModal").classList.add("open")}
function updateUser(){const el=$("#userMini");el.innerHTML=state.user?`<div class="avatar">${esc(state.user.name[0].toUpperCase())}</div><div><b>${esc(state.user.name)}</b><small>NBA ARENA ÜYESİ</small></div><button class="icon-btn" id="authOpen" title="Çıkış yap">↗</button>`:`<div class="avatar">G</div><div><b>Misafir</b><small>Hesabına giriş yap</small></div><button class="icon-btn" id="authOpen">↗</button>`;$("#authOpen").onclick=openAuth;$("#topAuth").textContent=state.user?"Çıkış Yap ↗":"Giriş Yap ↗"}
function setAuthMode(mode){state.authMode=mode;document.querySelectorAll("[data-auth-mode]").forEach(b=>b.classList.toggle("selected",b.dataset.authMode===mode));$("#nameWrap").classList.toggle("hidden",mode==="login");$("#authTitle").innerHTML=mode==="login"?'OYUNA <em>GERİ DÖN.</em>':'OYUNA <em>KATIL.</em>';$("#authSubmit").innerHTML=(mode==="login"?"GİRİŞ YAP":"HESAP OLUŞTUR")+' <span>→</span>'}
document.addEventListener("click",async e=>{
 const fav=e.target.closest("[data-fav]");if(fav){e.preventDefault();e.stopPropagation();if(!state.token){toast("Favoriye eklemek için giriş yapmalısın.");openAuth();return}const type=fav.dataset.fav,id=fav.dataset.id,name=fav.dataset.name;try{const existing=state.favorites.find(x=>x.type===type&&String(x.id)===String(id));if(existing){await api(`/favorites/${type}/${encodeURIComponent(id)}`,{method:"DELETE"});toast("Favorilerinden kaldırıldı.")}else{await api("/favorites",{method:"POST",body:JSON.stringify({type,id,name})});toast("Favorilerine eklendi.")}await refreshFavorites();if(state.page==="favoritePlayers")drawFavoritePlayers();if(state.page==="favorites")go("favorites");document.querySelectorAll("[data-fav]").forEach(btn=>{if(btn.dataset.fav===type&&String(btn.dataset.id)===String(id)){const saved=isFavorite(type,id);btn.classList.toggle("is-favorite",saved);btn.textContent=saved?"✓ Favorilerde · KALDIR":"☆ Favorile"}})}catch(err){toast(err.message)}return}
 const rem=e.target.closest("[data-remove]");if(rem){e.preventDefault();e.stopPropagation();try{await api(`/favorites/${rem.dataset.remove}/${encodeURIComponent(rem.dataset.id)}`,{method:"DELETE"});await refreshFavorites();toast("Favorilerinden kaldırıldı.");if(state.page==="favoritePlayers")drawFavoritePlayers();else go("favorites")}catch(err){toast(err.message)}return}
 const zonePick=e.target.closest("[data-zone-select]");if(zonePick){state.shotSelectedZone=zonePick.dataset.zoneSelect;drawShotPlayerDetail();return}
 const shotPick=e.target.closest("[data-shot-select]");if(shotPick){state.shotSelectedPlayerId=shotPick.dataset.shotSelect;drawShotPlayers();drawShotPlayerDetail();return}
 const devPick=e.target.closest("[data-development-player]");if(devPick){loadDevelopmentPlayer(devPick.dataset.developmentPlayer);return}
 const nav=e.target.closest("[data-page],[data-go]");if(nav){e.preventDefault();go(nav.dataset.page||nav.dataset.go);return}
 const back=e.target.closest("[data-back]");if(back){go(back.dataset.back);return}
 const player=e.target.closest("[data-player]");if(player){showPlayer(player.dataset.player);return}
 const team=e.target.closest("[data-team]");if(team){showTeam(team.dataset.team);return}
 const game=e.target.closest("[data-game]");if(game){showGame(game.dataset.game);return}
 const gmRemove=e.target.closest("[data-gm-remove]");if(gmRemove){state.gmRoster=state.gmRoster.filter(id=>id!==gmRemove.dataset.gmRemove);for(const k of Object.keys(state.gmAssignments))if(state.gmAssignments[k]===gmRemove.dataset.gmRemove)delete state.gmAssignments[k];saveGM();gmPage();return}
});
$("#authOpen").onclick=openAuth;$("#topAuth").onclick=openAuth;$("#authClose").onclick=()=>$("#authModal").classList.remove("open");$("#authModal").onclick=e=>{if(e.target.id==="authModal")$("#authModal").classList.remove("open")};document.querySelectorAll("[data-auth-mode]").forEach(b=>b.onclick=()=>setAuthMode(b.dataset.authMode));$("#authForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);try{const d=await api("/"+state.authMode,{method:"POST",body:JSON.stringify(Object.fromEntries(f))});state.token=d.token;state.user=d.user;localStorage.setItem("nba_token",d.token);await refreshFavorites();$("#authModal").classList.remove("open");e.target.reset();updateUser();toast("NBA Arena'ya hoş geldin!");go(state.page)}catch(err){$("#authMessage").textContent=err.message}};
$("#menuToggle").onclick=()=>$("#sidebar").classList.toggle("open");
(async()=>{try{if(state.token){const d=await api("/me");state.user=d.user;await refreshFavorites()}}catch{state.token=null;state.favorites=[];localStorage.removeItem("nba_token")}updateUser();go("home");setTimeout(()=>startRosterSync(),600)})();
