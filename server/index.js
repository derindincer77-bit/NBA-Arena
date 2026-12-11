require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const fs = require("fs");
const dbPromise = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "local-dev-secret-change-me";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const ESPN_CORE = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba";
const ESPN_V2 = "https://site.api.espn.com/apis/v2/sports/basketball/nba";
const ESPN_WEB = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba";
const CURRENT_CONTRACT_SEASON = 2027; // 2026-27 NBA sezonu
const CURRENT_STATS_SEASON = 2027; // 2026-27 NBA sezonu

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public"), {
  maxAge: "1d",
  etag: true,
  setHeaders(res, filePath) {
    if (path.basename(filePath) === "index.html") res.setHeader("Cache-Control", "no-cache");
    else if (/\.(?:css|js)$/i.test(filePath)) res.setHeader("Cache-Control", "public, max-age=604800, immutable");
  }
}));

const teams = [
  ["ATL","Atlanta Hawks","Eastern"],["BOS","Boston Celtics","Eastern"],["BKN","Brooklyn Nets","Eastern"],
  ["CHA","Charlotte Hornets","Eastern"],["CHI","Chicago Bulls","Eastern"],["CLE","Cleveland Cavaliers","Eastern"],
  ["DET","Detroit Pistons","Eastern"],["IND","Indiana Pacers","Eastern"],["MIA","Miami Heat","Eastern"],
  ["MIL","Milwaukee Bucks","Eastern"],["NYK","New York Knicks","Eastern"],["ORL","Orlando Magic","Eastern"],
  ["PHI","Philadelphia 76ers","Eastern"],["TOR","Toronto Raptors","Eastern"],["WAS","Washington Wizards","Eastern"],
  ["DAL","Dallas Mavericks","Western"],["DEN","Denver Nuggets","Western"],["GSW","Golden State Warriors","Western"],
  ["HOU","Houston Rockets","Western"],["LAC","LA Clippers","Western"],["LAL","Los Angeles Lakers","Western"],
  ["MEM","Memphis Grizzlies","Western"],["MIN","Minnesota Timberwolves","Western"],["NOP","New Orleans Pelicans","Western"],
  ["OKC","Oklahoma City Thunder","Western"],["PHX","Phoenix Suns","Western"],["POR","Portland Trail Blazers","Western"],
  ["SAC","Sacramento Kings","Western"],["SAS","San Antonio Spurs","Western"],["UTA","Utah Jazz","Western"]
].map(([abbr, name, conference]) => ({ abbr, name, conference }));

// Yalnızca ESPN roster servisine hiç erişilemediğinde gösterilen küçük yedek listedir.
// Bu listedeki sayısal istatistikler örnek veridir; aktif kadro kaynağı olarak kullanılmaz.
const fallbackPlayers = [
  {id:"lebron-james",name:"LeBron James",team:"Los Angeles Lakers",teamAbbr:"LAL",position:"F",number:23,ppg:null,rpg:null,apg:null,height:"6'9\"",weight:"250 lbs"},
  {id:"stephen-curry",name:"Stephen Curry",team:"Golden State Warriors",teamAbbr:"GSW",position:"G",number:30,ppg:null,rpg:null,apg:null,height:"6'2\"",weight:"185 lbs"},
  {id:"nikola-jokic",name:"Nikola Jokic",team:"Denver Nuggets",teamAbbr:"DEN",position:"C",number:15,ppg:null,rpg:null,apg:null,height:"6'11\"",weight:"284 lbs"},
  {id:"giannis-antetokounmpo",name:"Giannis Antetokounmpo",team:"Milwaukee Bucks",teamAbbr:"MIL",position:"F",number:34,ppg:null,rpg:null,apg:null,height:"6'11\"",weight:"243 lbs"},
  {id:"luka-doncic",name:"Luka Doncic",team:"Los Angeles Lakers",teamAbbr:"LAL",position:"G",number:77,ppg:null,rpg:null,apg:null,height:"6'6\"",weight:"230 lbs"},
  {id:"jayson-tatum",name:"Jayson Tatum",team:"Boston Celtics",teamAbbr:"BOS",position:"F",number:0,ppg:null,rpg:null,apg:null,height:"6'8\"",weight:"210 lbs"},
  {id:"shai-gilgeous-alexander",name:"Shai Gilgeous-Alexander",team:"Oklahoma City Thunder",teamAbbr:"OKC",position:"G",number:2,ppg:null,rpg:null,apg:null,height:"6'6\"",weight:"195 lbs"},
  {id:"victor-wembanyama",name:"Victor Wembanyama",team:"San Antonio Spurs",teamAbbr:"SAS",position:"C",number:1,ppg:null,rpg:null,apg:null,height:"7'4\"",weight:"210 lbs"}
];

let rosterCache = null;
let rosterCacheAt = 0;
let rosterFetchPromise = null;
let rosterProgress = { running: false, ready: false, done: 0, total: 30, successful: 0, failed: [], startedAt: null, updatedAt: null, error: null };
const ROSTER_CACHE_MS = 30 * 60 * 1000;
// Eski roster 7 güne kadar ekrana hemen verilir; yenileme arka planda yapılır.
const ROSTER_CACHE_STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
let lastRosterRefreshAttemptAt = 0;
const SALARY_CACHE_MS = 12 * 60 * 60 * 1000;
const contractSalaryCache = new Map();
const playerStatsCache = new Map();
const PLAYER_STATS_CACHE_MS = 8 * 60 * 60 * 1000;
// Player Development: geçmiş sezon istatistikleri ayrı önbellekte tutulur.
const playerDevelopmentCache = new Map();
const PLAYER_DEVELOPMENT_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const performanceCacheFile = path.join(__dirname, "..", "data", "nba-arena-performance-cache.json");
let salaryTaskPromise = null;
let salaryProgress = { running: false, ready: true, done: 0, total: 0, available: 0, updatedAt: null };
let playerStatsTaskPromise = null;
const playerStatsQueue = [];
const playerStatsQueuedIds = new Set();
let playerStatsProgress = { running: false, ready: true, done: 0, total: 0, available: 0, updatedAt: null };

function loadPerformanceCache() {
  try {
    if (!fs.existsSync(performanceCacheFile)) return;
    const saved = JSON.parse(fs.readFileSync(performanceCacheFile, "utf8"));
    if (saved.version !== 1) return;
    if (saved.rosterCache && Date.now() - Number(saved.rosterCacheAt || 0) <= ROSTER_CACHE_STALE_MAX_MS) {
      rosterCache = saved.rosterCache;
      rosterCacheAt = Number(saved.rosterCacheAt || Date.now());
    }
    for (const [id, value] of saved.salaryCache || []) {
      if (value && Date.now() - value.at < SALARY_CACHE_MS) contractSalaryCache.set(String(id), value);
    }
    for (const [id, value] of saved.statsCache || []) {
      if (value && Date.now() - value.at < PLAYER_STATS_CACHE_MS) playerStatsCache.set(String(id), value);
    }
    for (const [id, value] of saved.developmentCache || []) {
      if (value && value.data && Date.now() - value.at < PLAYER_DEVELOPMENT_CACHE_MS) playerDevelopmentCache.set(String(id), value);
    }
    for (const player of rosterCache?.players || []) {
      const salary = player.espnId && contractSalaryCache.get(String(player.espnId));
      if (salary && salary.salary != null && player.salary == null) {
        player.salary = salary.salary;
        player.salarySeason = "2026-27";
        player.salarySource = "ESPN Core Contracts";
      }
      const stats = player.espnId && playerStatsCache.get(String(player.espnId));
      if (stats?.stats) Object.assign(player, stats.stats, { statsSource: "ESPN Web API", statsSeason: "2026-27" });
    }
    rosterCache.salaryCount = (rosterCache.players || []).filter(p => p.salary != null).length;
    const cachedStats = (rosterCache.players || []).filter(p => p.ppg != null || p.rpg != null || p.apg != null).length;
    playerStatsProgress = { running: false, ready: true, done: 0, total: 0, available: cachedStats, updatedAt: new Date(rosterCacheAt).toISOString() };
  } catch (error) {
    console.warn("NBA Arena performans önbelleği okunamadı:", error.message);
  }
}

function savePerformanceCache() {
  try {
    fs.mkdirSync(path.dirname(performanceCacheFile), { recursive: true });
    const payload = {
      version: 1,
      rosterCacheAt,
      rosterCache,
      salaryCache: [...contractSalaryCache.entries()],
      statsCache: [...playerStatsCache.entries()],
      developmentCache: [...playerDevelopmentCache.entries()]
    };
    fs.writeFileSync(performanceCacheFile, JSON.stringify(payload));
  } catch (error) {
    console.warn("NBA Arena performans önbelleği kaydedilemedi:", error.message);
  }
}

loadPerformanceCache();
if (rosterCache?.players?.length) {
  rosterProgress = { running: false, ready: true, done: rosterCache.teamsLoaded || 30, total: 30, successful: rosterCache.teamsLoaded || 30, failed: rosterCache.failedTeams || [], startedAt: null, updatedAt: new Date(rosterCacheAt).toISOString(), error: null };
}

function slugifyPlayer(name) {
  return String(name || "player")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
}

function formatHeight(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "string" && value.includes("'")) return value;
  const inches = Number(value);
  if (!Number.isFinite(inches) || inches <= 0) return String(value);
  return `${Math.floor(inches / 12)}'${Math.round(inches % 12)}"`;
}

function flattenRosterAthletes(input, output = []) {
  if (!Array.isArray(input)) return output;
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item.items)) flattenRosterAthletes(item.items, output);
    else if (Array.isArray(item.athletes)) flattenRosterAthletes(item.athletes, output);
    else if (item.displayName || item.fullName || item.id) output.push(item);
  }
  return output;
}

function parseSalary(value) {
  if (value == null || value === "") return null;
  if (typeof value === "object") {
    return parseSalary(value.value ?? value.amount ?? value.displayValue ?? value.display ?? null);
  }
  const parsed = typeof value === "number"
    ? value
    : Number(String(value).replace(/[$,\s]/g, ""));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
}

function salaryFromRosterAthlete(athlete) {
  const contract = athlete.contract || athlete.contracts || {};
  const candidates = [
    athlete.contractSalary, athlete.contract_salary, athlete.salary,
    contract.salary, contract.contractSalary, contract.contract_salary,
    athlete.salaryInfo?.salary
  ];
  for (const candidate of candidates) {
    const salary = parseSalary(candidate);
    if (salary !== null) return salary;
  }
  return null;
}

async function fetchCurrentContractSalary(espnId) {
  if (!espnId) return null;
  const cached = contractSalaryCache.get(String(espnId));
  if (cached && Date.now() - cached.at < SALARY_CACHE_MS) return cached.salary;

  let salary = null;
  try {
    const url = `${ESPN_CORE}/athletes/${encodeURIComponent(espnId)}/contracts/${CURRENT_CONTRACT_SEASON}?lang=en&region=us`;
    const response = await fetch(url, {
      headers: { "User-Agent": "NBA-Arena/1.0", "Accept": "application/json" },
      signal: AbortSignal.timeout(8000)
    });
    if (response.ok) {
      const contract = await response.json();
      salary = parseSalary(
        contract.salary ?? contract.contractSalary ?? contract.contract_salary ??
        contract.compensation ?? contract.value
      );
    }
  } catch {
    // Maaş kaynağı geçici olarak erişilemiyorsa kadro yüklemesini durdurma.
  }
  contractSalaryCache.set(String(espnId), { salary, at: Date.now() });
  return salary;
}

function startPlayerSalaryEnrichment(players, force = false) {
  if (salaryTaskPromise) return salaryTaskPromise;
  const targets = (players || []).filter(p => p.espnId);
  if (force) {
    for (const player of targets) {
      contractSalaryCache.delete(String(player.espnId));
      if (player.salarySource === "ESPN Core Contracts") {
        player.salary = null;
        player.salarySource = null;
        player.salarySeason = null;
      }
    }
  }
  const pending = [];
  for (const player of targets) {
    const cached = contractSalaryCache.get(String(player.espnId));
    if (cached && Date.now() - cached.at < SALARY_CACHE_MS) {
      if (cached.salary != null && player.salary == null) {
        player.salary = cached.salary;
        player.salarySeason = "2026-27";
        player.salarySource = "ESPN Core Contracts";
      }
      continue;
    }
    if (player.salary == null) pending.push(player);
  }
  salaryProgress = { running: pending.length > 0, ready: pending.length === 0, done: targets.length - pending.length, total: targets.length, available: targets.filter(p => p.salary != null).length, updatedAt: pending.length ? null : new Date().toISOString() };
  if (!pending.length) return Promise.resolve();

  salaryTaskPromise = (async () => {
    let nextIndex = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (nextIndex < pending.length) {
        const player = pending[nextIndex++];
        const salary = await fetchCurrentContractSalary(player.espnId);
        if (salary !== null) {
          player.salary = salary;
          player.salarySeason = "2026-27";
          player.salarySource = "ESPN Core Contracts";
        }
        salaryProgress.done++;
        salaryProgress.available = targets.filter(p => p.salary != null).length;
      }
    });
    await Promise.all(workers);
    salaryProgress = { running: false, ready: true, done: targets.length, total: targets.length, available: targets.filter(p => p.salary != null).length, updatedAt: new Date().toISOString() };
    if (rosterCache) rosterCache.salaryCount = (rosterCache.players || []).filter(p => p.salary != null).length;
    savePerformanceCache();
  })().catch(error => {
    salaryProgress = { ...salaryProgress, running: false, ready: true, error: error.message, updatedAt: new Date().toISOString() };
    savePerformanceCache();
  }).finally(() => { salaryTaskPromise = null; });
  return salaryTaskPromise;
}

function finiteStat(value) {
  if (value == null || value === "") return null;
  if (typeof value === "object") value = value.displayValue ?? value.value ?? value.total ?? null;
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").replace(/%/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

function statKeyToField(key, averageContext = false) {
  const k = String(key || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (["avgpoints", "avgpointspergame", "pointspergame", "ppg"].includes(k) || (averageContext && ["pts", "points"].includes(k))) return "ppg";
  if (["avgrebounds", "avgreboundspergame", "reboundspergame", "rpg"].includes(k) || (averageContext && ["reb", "rebs", "rebounds"].includes(k))) return "rpg";
  if (["avgassists", "avgassistspergame", "assistspergame", "apg"].includes(k) || (averageContext && ["ast", "assists"].includes(k))) return "apg";
  if (["gamesplayed", "gp"].includes(k)) return "gp";
  if (["fieldgoalpercentage", "fieldgoalpct", "fgpercentage", "fgpct", "fgpercent"].includes(k) || (averageContext && ["fg"].includes(k))) return "fgPct";
  if (["threepointpercentage", "threepointpct", "threepointfieldgoalpercentage", "threepointfieldgoalpct", "3ptpercentage", "3ptpct", "3ppercentage", "3ppct"].includes(k) || (averageContext && ["3p", "3pt"].includes(k))) return "threePct";
  if (["freethrowpercentage", "freethrowpct", "ftpct", "ftpercentage"].includes(k) || (averageContext && ["ft"].includes(k))) return "ftPct";
  if (["minutespergame", "avgminutespergame", "avgminutes", "mpg"].includes(k) || (averageContext && ["min", "minutes"].includes(k))) return "mpg";
  if (["stealspergame", "avgsteals", "spg"].includes(k) || (averageContext && ["stl", "steals"].includes(k))) return "spg";
  if (["blockspergame", "avgblocks", "bpg"].includes(k) || (averageContext && ["blk", "blocks"].includes(k))) return "bpg";
  if (["turnoverspergame", "avgturnovers", "tovpergame", "topg"].includes(k) || (averageContext && ["tov", "turnovers"].includes(k))) return "topg";
  return null;
}

// ESPN overview/stats yanıtlarının farklı şema sürümlerini ortak alanlara dönüştürür.
function parsePlayerSeasonStats(payload) {
  const best = { ppg: null, rpg: null, apg: null, gp: null, fgPct: null, threePct: null, ftPct: null, mpg: null, spg: null, bpg: null, topg: null };
  let bestScore = -1;
  const visited = new Set();

  function consider(key, value, score) {
    const field = statKeyToField(key, score >= 50);
    const parsed = finiteStat(value);
    if (!field || parsed === null) return;
    if (score > bestScore || best[field] === null) {
      best[field] = parsed;
      bestScore = Math.max(bestScore, score);
    }
  }

  function walk(node, context = "", depth = 0) {
    if (!node || typeof node !== "object" || depth > 12 || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item, context, depth + 1);
      return;
    }

    const ownContext = `${context} ${node.name || ""} ${node.displayName || ""} ${node.category || ""} ${node.type || ""}`.toLowerCase();
    const isAverage = /averag|per.game|all splits|regular season/.test(ownContext);
    const isStatsSnapshot = /statistics/.test(ownContext) && !/totals/.test(ownContext);
    const labelScore = isAverage ? 100 : isStatsSnapshot ? 85 : 10;

    // Direct named stat properties.
    for (const [key, value] of Object.entries(node)) {
      const norm = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (/^avg|pergame|^ppg$|^rpg$|^apg$|^gamesplayed$|^gp$|^fgpct$|^threepointpct$|^ftpct$|^mpg$|^spg$|^bpg$|^topg$/.test(norm)) consider(key, value, 110);
    }

    const labels = Array.isArray(node.labels) ? node.labels : null;
    const names = Array.isArray(node.names) ? node.names : null;
    const values = node.displayValues || node.values || node.totals || node.statsValues;
    if (Array.isArray(values)) {
      if (labels) labels.forEach((label, i) => consider(label, values[i], labelScore));
      if (names) names.forEach((name, i) => consider(name, values[i], Math.max(labelScore, 95)));
    }

    // Some ESPN responses ship statistics as named objects rather than parallel arrays.
    if (Array.isArray(node.stats)) {
      for (const stat of node.stats) {
        if (!stat || typeof stat !== "object") continue;
        consider(stat.name || stat.abbreviation || stat.label, stat.displayValue ?? stat.value, labelScore);
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object") walk(value, `${ownContext} ${key}`, depth + 1);
    }
  }

  walk(payload);
  return best;
}

async function fetchPlayerSeasonStats(espnId, force = false) {
  if (!espnId) return null;
  const key = String(espnId);
  const cached = playerStatsCache.get(key);
  if (!force && cached && Date.now() - cached.at < (cached.stats ? PLAYER_STATS_CACHE_MS : 20 * 60 * 1000)) return cached.stats;

  // Prefer the direct season-statistics endpoint; use overview only as a fallback.
  const urls = [
    `${ESPN_WEB}/athletes/${encodeURIComponent(key)}/stats?region=us&lang=en&contentorigin=espn&season=${CURRENT_STATS_SEASON}&seasontype=2`,
    `${ESPN_WEB}/athletes/${encodeURIComponent(key)}/overview?region=us&lang=en&contentorigin=espn`
  ];
  let gotSuccessfulResponse = false;
  let stats = { ppg: null, rpg: null, apg: null, gp: null, fgPct: null, threePct: null, ftPct: null, mpg: null, spg: null, bpg: null, topg: null };
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "NBA-Arena/1.0", "Accept": "application/json" },
        signal: AbortSignal.timeout(6500)
      });
      if (!response.ok) continue;
      gotSuccessfulResponse = true;
      const data = await response.json();
      const parsed = parsePlayerSeasonStats(data);
      for (const field of ["ppg", "rpg", "apg", "gp", "fgPct", "threePct", "ftPct", "mpg", "spg", "bpg", "topg"]) {
        if (parsed[field] !== null) stats[field] = parsed[field];
      }
      if (stats.ppg !== null || stats.rpg !== null || stats.apg !== null) break;
    } catch {
      // İstatistik servisi geçici olarak erişilemiyorsa oyuncu kadrosu çalışmaya devam eder.
    }
  }

  const hasStats = stats.ppg !== null || stats.rpg !== null || stats.apg !== null;
  // Boş sonuç yalnızca en az bir endpoint başarılı yanıt verdiyse önbelleğe alınır.
  if (hasStats || gotSuccessfulResponse) playerStatsCache.set(key, { stats: hasStats ? stats : null, at: Date.now() });
  return hasStats ? stats : null;
}

function startPlayerStatsEnrichment(players, force = false) {
  const targets = (players || []).filter(p => p && p.espnId);
  let added = 0;
  for (const player of targets) {
    const id = String(player.espnId);
    if (force) playerStatsCache.delete(id);
    const cached = playerStatsCache.get(id);
    if (cached && Date.now() - cached.at < PLAYER_STATS_CACHE_MS) {
      if (cached.stats) Object.assign(player, cached.stats, { statsSource: "ESPN Web API", statsSeason: "2026-27" });
      continue;
    }
    if (!playerStatsQueuedIds.has(id)) {
      playerStatsQueuedIds.add(id);
      playerStatsQueue.push(player);
      added++;
    }
  }
  if (added) {
    playerStatsProgress.total += added;
    playerStatsProgress.running = true;
    playerStatsProgress.ready = false;
    playerStatsProgress.updatedAt = null;
    if (!playerStatsTaskPromise) runPlayerStatsQueue();
  }
  return added;
}

function runPlayerStatsQueue() {
  if (playerStatsTaskPromise) return playerStatsTaskPromise;
  playerStatsTaskPromise = (async () => {
    const workers = Array.from({ length: 4 }, async () => {
      while (playerStatsQueue.length) {
        const player = playerStatsQueue.shift();
        const id = String(player.espnId);
        try {
          const stats = await fetchPlayerSeasonStats(player.espnId);
          if (stats) {
            Object.assign(player, stats, { statsSource: "ESPN Web API", statsSeason: "2026-27" });
            playerStatsProgress.available++;
          }
        } catch {}
        playerStatsQueuedIds.delete(id);
        playerStatsProgress.done++;
        if (playerStatsProgress.done % 20 === 0) savePerformanceCache();
      }
    });
    await Promise.all(workers);
  })().catch(error => {
    playerStatsProgress.error = error.message;
  }).finally(() => {
    playerStatsTaskPromise = null;
    if (playerStatsQueue.length) {
      runPlayerStatsQueue();
      return;
    }
    playerStatsProgress = { ...playerStatsProgress, running: false, ready: true, updatedAt: new Date().toISOString() };
    savePerformanceCache();
  });
  return playerStatsTaskPromise;
}

function normaliseRosterAthlete(athlete, team) {
  const name = athlete.displayName || athlete.fullName || athlete.name;
  if (!name) return null;
  const pos = athlete.position || {};
  const height = athlete.heightDisplay || formatHeight(athlete.height);
  const weightValue = athlete.weightDisplay || athlete.weight;
  const weight = weightValue == null || weightValue === "" ? "—" : `${weightValue}${String(weightValue).toLowerCase().includes("lb") ? "" : " lbs"}`;
  const injuries = Array.isArray(athlete.injuries)
    ? athlete.injuries.map(x => x?.type?.description || x?.description || x?.status || "").filter(Boolean)
    : [];
  const rosterSalary = salaryFromRosterAthlete(athlete);
  return {
    id: slugifyPlayer(name),
    espnId: String(athlete.id || ""),
    name,
    team: team.name,
    teamAbbr: team.abbr,
    position: pos.abbreviation || pos.displayName || "—",
    number: athlete.jersey || "—",
    height,
    weight,
    birthDate: athlete.dateOfBirth || null,
    experience: athlete.experience?.years ?? null,
    headshot: athlete.headshot?.href || athlete.headshot?.url || "",
    rosterStatus: athlete.status?.name || athlete.status?.description || "Kadrodaki oyuncu",
    injuries,
    salary: rosterSalary,
    salarySeason: rosterSalary === null ? null : "2026-27",
    salarySource: rosterSalary === null ? null : "ESPN Roster",
    // ESPN roster endpoint'i sezon ortalamalarını her zaman sağlamaz; veri yoksa uydurulmaz.
    ppg: null,
    rpg: null,
    apg: null,
    statsSource: "not-provided-by-roster"
  };
}

function refreshCurrentPlayers() {
  if (rosterFetchPromise) return rosterFetchPromise;
  const previousRosterCache = rosterCache;
  lastRosterRefreshAttemptAt = Date.now();
  rosterProgress = { running: true, ready: false, done: 0, total: teams.length, successful: 0, failed: [], startedAt: new Date().toISOString(), updatedAt: null, error: null };

  const task = (async () => {
    let nextIndex = 0;
    let successfulTeams = 0;
    const failedTeams = [];
    const collected = [];
    // Higher concurrency shortens cold-start refresh; individual calls remain time-limited.
    const workers = Array.from({ length: 10 }, async () => {
      while (nextIndex < teams.length) {
        const team = teams[nextIndex++];
        try {
          const payload = await espn(`/teams/${team.abbr.toLowerCase()}/roster`);
          const athletes = flattenRosterAthletes(payload.athletes || payload.roster || []);
          successfulTeams++;
          for (const athlete of athletes) {
            const player = normaliseRosterAthlete(athlete, team);
            if (player) collected.push(player);
          }
          // Soğuk başlangıçta tüm 30 takımın bitmesini bekleme: 100+ oyuncuya ulaşınca
          // geçici kadroyu sun; kalan takımlar arka planda tamamlanmaya devam etsin.
          if (!previousRosterCache && collected.length >= 100) {
            const partialMap = new Map();
            for (const item of collected) partialMap.set(item.espnId || `${item.teamAbbr}:${item.id}`, item);
            const partialPlayers = [...partialMap.values()];
            if (partialPlayers.length > 100) {
              rosterCache = {
                players: partialPlayers, source: "ESPN", count: partialPlayers.length,
                salaryCount: partialPlayers.filter(p => p.salary != null).length,
                salarySeason: "2026-27", statsReady: false,
                statsCount: partialPlayers.filter(p => p.ppg != null || p.rpg != null || p.apg != null).length,
                teamsLoaded: successfulTeams, totalTeams: teams.length,
                failedTeams: failedTeams.map(x => x.abbr), updatedAt: new Date().toISOString(),
                salaryUpdatedAt: new Date().toISOString(), rosterLoading: true,
                warning: "NBA kadroları arka planda tamamlanıyor."
              };
              rosterCacheAt = Date.now();
            }
          }
        } catch (error) {
          failedTeams.push({ abbr: team.abbr, error: error.message });
        } finally {
          rosterProgress.done++;
          rosterProgress.successful = successfulTeams;
          rosterProgress.failed = failedTeams.map(x => x.abbr);
          rosterProgress.updatedAt = new Date().toISOString();
        }
      }
    });
    await Promise.all(workers);

    const uniqueByEspnId = new Map();
    for (const player of collected) {
      const key = player.espnId || `${player.teamAbbr}:${player.id}`;
      uniqueByEspnId.set(key, player);
    }
    const playersFromESPN = [...uniqueByEspnId.values()];

    // Reject a clearly incomplete response rather than replacing a known-good roster.
    if (previousRosterCache?.players?.length > 100 && (playersFromESPN.length < 100 || successfulTeams < 20)) {
      rosterProgress.ready = true;
      rosterProgress.error = "ESPN roster yanıtı eksik; son kayıtlı kadro korunuyor.";
      return { ...previousRosterCache, warning: "ESPN kadroları şu anda tam alınamadı; son kaydedilen kadro gösteriliyor." };
    }
    if (playersFromESPN.length < 100 || successfulTeams < 10) {
      if (previousRosterCache?.players?.length > 100) {
        rosterProgress.ready = true;
        rosterProgress.error = "ESPN roster yenilemesi tamamlanamadı; önbellek korunuyor.";
        return previousRosterCache;
      }
      rosterProgress.ready = true;
      rosterProgress.error = "ESPN kadrolarına ulaşılamadı. İnternet/API erişimini kontrol edin.";
      return {
        players: fallbackPlayers, source: "fallback", count: fallbackPlayers.length,
        salaryCount: 0, salarySeason: "2026-27", statsReady: true, statsCount: 0,
        statsProgress: { done: 0, total: 0, running: false },
        teamsLoaded: successfulTeams, totalTeams: teams.length,
        failedTeams: failedTeams.map(x => x.abbr), updatedAt: new Date().toISOString(),
        rosterLoading: false, warning: rosterProgress.error
      };
    }

    const slugCounts = new Map();
    for (const player of playersFromESPN) slugCounts.set(player.id, (slugCounts.get(player.id) || 0) + 1);
    for (const player of playersFromESPN) {
      if (slugCounts.get(player.id) > 1) player.id = `${player.id}-${player.espnId || player.teamAbbr.toLowerCase()}`;
    }

    for (const player of playersFromESPN) {
      const cachedSalary = player.espnId && contractSalaryCache.get(String(player.espnId));
      if (cachedSalary && Date.now() - cachedSalary.at < SALARY_CACHE_MS && cachedSalary.salary != null && player.salary == null) {
        player.salary = cachedSalary.salary;
        player.salarySeason = "2026-27";
        player.salarySource = "ESPN Core Contracts";
      }
      const cachedStats = player.espnId && playerStatsCache.get(String(player.espnId));
      if (cachedStats && Date.now() - cachedStats.at < PLAYER_STATS_CACHE_MS && cachedStats.stats) {
        Object.assign(player, cachedStats.stats, { statsSource: "ESPN Web API", statsSeason: "2026-27" });
      }
    }

    playerStatsProgress.available = playersFromESPN.filter(player => player.ppg != null || player.rpg != null || player.apg != null).length;
    const salaryCount = playersFromESPN.filter(player => player.salary !== null && player.salary !== undefined).length;
    const result = {
      players: playersFromESPN, source: "ESPN", count: playersFromESPN.length,
      salaryCount, salarySeason: "2026-27", statsReady: !playerStatsProgress.running && playerStatsQueue.length === 0,
      statsCount: playerStatsProgress.available || 0,
      statsProgress: { done: playerStatsProgress.done || 0, total: playerStatsProgress.total || 0, running: !!playerStatsProgress.running },
      teamsLoaded: successfulTeams, totalTeams: teams.length,
      failedTeams: failedTeams.map(x => x.abbr), updatedAt: new Date().toISOString(),
      salaryUpdatedAt: new Date().toISOString(), rosterLoading: false,
      warning: successfulTeams < teams.length ? `${teams.length - successfulTeams} takımın kadrosu alınamadı; liste kısmi olabilir.` : ""
    };
    rosterCache = result;
    rosterCacheAt = Date.now();
    savePerformanceCache();
    rosterProgress.ready = true;
    rosterProgress.error = null;
    return result;
  })();

  rosterFetchPromise = task;
  task.catch(error => {
    rosterProgress.ready = true;
    rosterProgress.error = error.message;
    console.warn("NBA roster yenilemesi başarısız:", error.message);
  }).finally(() => {
    if (rosterFetchPromise === task) rosterFetchPromise = null;
    rosterProgress.running = false;
    rosterProgress.updatedAt = new Date().toISOString();
  });
  return task;
}

function startRosterRefresh() {
  if (rosterFetchPromise) return rosterFetchPromise;
  return refreshCurrentPlayers().catch(error => {
    console.warn("NBA roster arka plan yenilemesi başarısız:", error.message);
    return null;
  });
}

async function loadCurrentPlayers(force = false, waitForFresh = false) {
  const age = rosterCache ? Date.now() - rosterCacheAt : Infinity;
  if (rosterCache && !force && age < ROSTER_CACHE_MS) return rosterCache;

  // Never make the browser wait for all 30 remote roster calls. Serve saved data immediately.
  if (rosterCache) {
    if ((force || age >= ROSTER_CACHE_MS) && !rosterFetchPromise && (force || Date.now() - lastRosterRefreshAttemptAt > 5 * 60 * 1000)) startRosterRefresh();
    if (waitForFresh && rosterFetchPromise) return rosterFetchPromise;
    return { ...rosterCache, rosterLoading: !!rosterProgress.running };
  }

  if (!rosterFetchPromise) startRosterRefresh();
  if (waitForFresh && rosterFetchPromise) return rosterFetchPromise;
  return {
    players: fallbackPlayers, source: "fallback", count: fallbackPlayers.length,
    salaryCount: 0, salarySeason: "2026-27", statsReady: true, statsCount: 0,
    statsProgress: { done: 0, total: 0, running: false },
    teamsLoaded: rosterProgress.successful || 0, totalTeams: teams.length,
    failedTeams: rosterProgress.failed || [], updatedAt: null, rosterLoading: !!rosterProgress.running,
    warning: rosterProgress.running ? "NBA kadroları arka planda yükleniyor; bu sırada örnek liste gösteriliyor." : (rosterProgress.error || "NBA kadroları yeniden yüklenebilir.")
  };
}

async function espn(pathname) {
  const isRoster = /\/teams\/[^/]+\/roster/.test(pathname);
  const response = await fetch(`${ESPN}${pathname}`, {
    headers: { "User-Agent": "NBA-Arena/1.0" },
    signal: AbortSignal.timeout(isRoster ? 6500 : 8000)
  });
  if (!response.ok) throw new Error(`ESPN ${response.status} – ${pathname}`);
  return response.json();
}

async function espnV2(pathname) {
  const response = await fetch(`${ESPN_V2}${pathname}`, {
    headers: { "User-Agent": "NBA-Arena/1.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error(`ESPN ${response.status} – standings`);
  return response.json();
}

function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Giriş yapmalısın." });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Oturum süresi dolmuş. Tekrar giriş yap." });
  }
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "NBA Arena API" }));
app.get("/api/teams", (req, res) => res.json({ teams }));
app.get("/api/teams/:abbr", async (req, res) => {
  const team = teams.find(t => t.abbr.toLowerCase() === req.params.abbr.toLowerCase());
  if (!team) return res.status(404).json({ error: "Takım bulunamadı." });
  try {
    const rosterData = await loadCurrentPlayers();
    res.json({ team, roster: rosterData.players.filter(p => p.teamAbbr === team.abbr), rosterSource: rosterData.source, updatedAt: rosterData.updatedAt, warning: rosterData.warning });
  } catch (error) {
    res.status(502).json({ error: "Takım kadrosu şu anda alınamıyor.", details: error.message });
  }
});
app.get("/api/players", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers(req.query.refresh === "1");
    const q = String(req.query.q || "").toLocaleLowerCase("tr-TR");
    const filtered = rosterData.players.filter(p => `${p.name} ${p.team} ${p.teamAbbr} ${p.position}`.toLocaleLowerCase("tr-TR").includes(q));
    res.json({
      players: filtered,
      count: filtered.length,
      total: rosterData.count,
      source: rosterData.source,
      teamsLoaded: rosterData.teamsLoaded,
      totalTeams: rosterData.totalTeams,
      rosterLoading: !!rosterData.rosterLoading || !!rosterProgress.running,
      failedTeams: rosterData.failedTeams,
      updatedAt: rosterData.updatedAt,
      salaryCount: rosterData.salaryCount || 0,
      salarySeason: rosterData.salarySeason || "2026-27",
      statsReady: !playerStatsProgress.running && playerStatsQueue.length === 0,
      statsCount: rosterData.players.filter(p => p.ppg != null || p.rpg != null || p.apg != null).length,
      statsProgress: { done: playerStatsProgress.done || 0, total: playerStatsProgress.total || 0, running: !!playerStatsProgress.running || playerStatsQueue.length > 0 },
      statsSeason: "2026-27",
      warning: rosterData.warning
    });
  } catch (error) {
    res.status(502).json({ error: "NBA oyuncu kadroları şu anda alınamıyor.", details: error.message });
  }
});
app.get("/api/players/roster-status", (req, res) => {
  res.json({
    running: !!rosterProgress.running, ready: !!rosterProgress.ready,
    done: rosterProgress.done || 0, total: rosterProgress.total || teams.length,
    successful: rosterProgress.successful || 0, failed: rosterProgress.failed || [],
    hasRoster: !!rosterCache?.players?.length && rosterCache.players.length > 100,
    error: rosterProgress.error || null, updatedAt: rosterProgress.updatedAt || null
  });
});

app.post("/api/players/stats/queue", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers();
    const requested = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 80).map(String));
    const selected = rosterData.players.filter(p => requested.has(String(p.id)) || requested.has(String(p.espnId)));
    const queued = startPlayerStatsEnrichment(selected);
    res.json({ queued, running: playerStatsProgress.running, done: playerStatsProgress.done, total: playerStatsProgress.total, available: playerStatsProgress.available });
  } catch (error) {
    res.status(502).json({ error: "Oyuncu istatistikleri sıraya alınamadı.", details: error.message });
  }
});

app.get("/api/players/salary-status", (req, res) => res.json(salaryProgress));
app.post("/api/players/salaries/refresh", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers();
    const requested = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 30).map(String));
    const selected = rosterData.players.filter(p => requested.has(String(p.id)) || requested.has(String(p.espnId)));
    if (!selected.length) return res.status(400).json({ error: "Maaşını yenilemek için kadrodan oyuncu seçilmedi." });
    startPlayerSalaryEnrichment(selected, req.body?.force === true);
    res.json({ started: true, selected: selected.length, ...salaryProgress });
  } catch (error) {
    res.status(502).json({ error: "Maaş güncellemesi başlatılamadı.", details: error.message });
  }
});

app.get("/api/players/stats-status", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers();
    res.json({
      running: !!playerStatsProgress.running || playerStatsQueue.length > 0,
      ready: !playerStatsProgress.running && playerStatsQueue.length === 0,
      done: playerStatsProgress.done || 0,
      total: playerStatsProgress.total || 0,
      available: playerStatsProgress.available || 0,
      season: "2026-27",
      updatedAt: playerStatsProgress.updatedAt || null
    });
  } catch (error) {
    res.status(502).json({ error: "Oyuncu istatistik durumu alınamadı.", details: error.message });
  }
});

app.get("/api/players/weekly-leaders", async (req, res) => {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
  const dateKey = d => d.toISOString().slice(0, 10).replace(/-/g, "");
  const days = Array.from({ length: 7 }, (_, index) => dateKey(new Date(start.getTime() + index * 24 * 60 * 60 * 1000)));
  const from = days[0], to = days[days.length - 1];
  const cacheKey = `weekly-player-leaders:${from}:${to}`;
  const cached = readEndpointCache(cacheKey, 5 * 60 * 1000);
  if (cached) return res.json(cached);

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const eventsById = new Map();
  const scoreboardErrors = [];
  try {
    // ESPN Site API is more reliable with one calendar date per scoreboard request.
    for (const date of days) {
      try {
        const board = await espn(`/scoreboard?dates=${date}&limit=100`);
        for (const event of board.events || []) {
          if (event.id && (event.status?.type?.state === "post" || event.status?.type?.completed === true)) {
            eventsById.set(String(event.id), event);
          }
        }
      } catch (error) {
        scoreboardErrors.push(`${date}: ${error.message}`);
      }
      await pause(180);
    }

    const events = [...eventsById.values()].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    const totals = new Map();
    let nextIndex = 0;
    let summariesRead = 0;
    let playerRowsRead = 0;

    const parseNumber = value => {
      if (value === null || value === undefined || value === "") return null;
      const parsed = Number(String(value).replace(/,/g, "").replace(/[^0-9.+-]/g, ""));
      return Number.isFinite(parsed) ? parsed : null;
    };
    const minutesPlayed = value => {
      const raw = String(value ?? "").trim().toUpperCase();
      if (!raw || raw.includes("DNP") || raw.includes("NWT") || raw.includes("INACTIVE")) return raw ? 0 : null;
      if (raw.includes(":")) {
        const parts = raw.split(":");
        const mins = Number(parts[0]), secs = Number(parts[1]);
        return Number.isFinite(mins) && Number.isFinite(secs) ? mins + secs / 60 : null;
      }
      return parseNumber(raw);
    };

    const workers = Array.from({ length: 3 }, async () => {
      while (nextIndex < events.length) {
        const event = events[nextIndex++];
        try {
          const summaryCacheKey = `weekly-event-summary:${event.id}`;
          let summary = readEndpointCache(summaryCacheKey, 6 * 60 * 60 * 1000);
          if (!summary) {
            summary = await espn(`/summary?event=${encodeURIComponent(event.id)}`);
            writeEndpointCache(summaryCacheKey, summary);
          }
          summariesRead++;
          const teamBlocks = Array.isArray(summary.boxscore?.players) ? summary.boxscore.players : [];
          const seenInGame = new Set();

          for (const block of teamBlocks) {
            const team = block.team || {};
            for (const group of block.statistics || []) {
              const headers = (group.names || group.labels || group.keys || []).map(value => String(value).trim().toUpperCase());
              const pointsIndex = headers.findIndex(value => value === "PTS" || value === "POINTS");
              const minutesIndex = headers.findIndex(value => value === "MIN" || value === "MINUTES");
              const rows = group.athletes || group.players || [];

              for (const row of rows) {
                const athlete = row.athlete || row.player || row;
                const name = athlete.displayName || athlete.fullName || athlete.name || "";
                const id = String(athlete.id || athlete.uid || "");
                const identity = id || name.toLowerCase();
                if (!identity || seenInGame.has(identity)) continue;

                const values = Array.isArray(row.stats) ? row.stats : (Array.isArray(row.values) ? row.values : (Array.isArray(row.displayValues) ? row.displayValues : []));
                let points = pointsIndex >= 0 ? parseNumber(values[pointsIndex]) : null;
                if (points === null && Array.isArray(row.statistics)) {
                  const pointStat = row.statistics.find(stat => /^(PTS|POINTS)$/i.test(String(stat.name || stat.abbreviation || stat.label || "")));
                  if (pointStat) points = parseNumber(pointStat.value ?? pointStat.displayValue);
                }
                if (points === null && row.stats && !Array.isArray(row.stats) && typeof row.stats === "object") {
                  const pointKey = Object.keys(row.stats).find(key => /^(PTS|POINTS)$/i.test(key));
                  if (pointKey) points = parseNumber(row.stats[pointKey]?.value ?? row.stats[pointKey]?.displayValue ?? row.stats[pointKey]);
                }
                if (points === null) continue;
                const played = minutesIndex >= 0 ? minutesPlayed(values[minutesIndex]) : null;
                if (played === 0 && points === 0) continue;
                seenInGame.add(identity);
                playerRowsRead++;

                const playerKey = id || name.toLowerCase();
                if (!totals.has(playerKey)) totals.set(playerKey, {
                  id: id || name, espnId: id || null, name,
                  team: team.displayName || team.name || "",
                  teamAbbr: team.abbreviation || "",
                  position: athlete.position?.abbreviation || athlete.position?.name || "NBA",
                  headshot: athlete.headshot?.href || athlete.headshot || (id ? `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png` : ""),
                  points: 0, games: 0
                });
                const item = totals.get(playerKey);
                item.points += points;
                item.games += 1;
                if (team.displayName || team.abbreviation) {
                  item.team = team.displayName || item.team;
                  item.teamAbbr = team.abbreviation || item.teamAbbr;
                }
              }
            }
          }
        } catch (error) {
          console.warn(`Haftalık lider özeti alınamadı (${event.id}):`, error.message);
        }
      }
    });
    await Promise.all(workers);

    const leaders = [...totals.values()]
      .map(item => ({ ...item, ppg: item.games ? item.points / item.games : 0 }))
      .filter(item => item.games > 0)
      .sort((a, b) => b.ppg - a.ppg || b.points - a.points)
      .slice(0, 10);

    const result = {
      leaders,
      source: "ESPN box score summaries",
      gamesIncluded: events.length,
      summariesRead,
      playerRowsRead,
      range: { from: `${from.slice(0,4)}-${from.slice(4,6)}-${from.slice(6,8)}`, to: `${to.slice(0,4)}-${to.slice(4,6)}-${to.slice(6,8)}` },
      warning: leaders.length ? "" : (events.length ? "ESPN maç özetlerinde oyuncu box score satırı alınamadı." : (scoreboardErrors.length ? `ESPN skor servisine erişilemedi: ${scoreboardErrors[0]}` : "Bu tarih aralığında tamamlanmış NBA maçı bulunamadı.")),
      scoreboardErrors,
      updatedAt: new Date().toISOString()
    };
    if (leaders.length) writeEndpointCache(cacheKey, result);
    res.json(result);
  } catch (error) {
    res.status(502).json({ error: "Haftalık oyuncu sayı ortalamaları şu anda alınamıyor.", details: error.message, scoreboardErrors });
  }
});
app.get("/api/players/:id", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers();
    const player = rosterData.players.find(p => p.id === req.params.id || p.espnId === req.params.id);
    if (!player) return res.status(404).json({ error: "Oyuncu güncel NBA kadrolarında bulunamadı." });
    if (player.espnId && player.ppg == null && player.rpg == null && player.apg == null) {
      const stats = await fetchPlayerSeasonStats(player.espnId);
      if (stats) { Object.assign(player, stats, { statsSource: "ESPN Web API", statsSeason: "2026-27" }); savePerformanceCache(); }
    }
    res.json({ player, statsType: player.statsSource || "season-stats-pending", source: rosterData.source, updatedAt: rosterData.updatedAt });
  } catch (error) {
    res.status(502).json({ error: "Oyuncu bilgisi şu anda alınamıyor.", details: error.message });
  }
});

// Oyuncu gelişimi için son altı sezonun normal sezon maç başı ortalamaları.
// ESPN sezon numarası bitiş yılıdır: 2022 = 2021-22.
async function fetchPlayerDevelopmentSeason(espnId, seasonEndYear) {
  const url = `${ESPN_WEB}/athletes/${encodeURIComponent(String(espnId))}/stats?region=us&lang=en&contentorigin=espn&season=${seasonEndYear}&seasontype=2`;
  const response = await fetch(url, {
    headers: { "User-Agent": "NBA-Arena/1.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error(`ESPN ${response.status}`);
  const payload = await response.json();
  const parsed = parsePlayerSeasonStats(payload);
  return {
    seasonEndYear,
    season: `${seasonEndYear - 1}-${String(seasonEndYear).slice(-2)}`,
    ppg: parsed.ppg,
    rpg: parsed.rpg,
    apg: parsed.apg,
    gp: parsed.gp,
    fgPct: parsed.fgPct,
    threePct: parsed.threePct,
    ftPct: parsed.ftPct,
    mpg: parsed.mpg,
    spg: parsed.spg,
    bpg: parsed.bpg,
    topg: parsed.topg
  };
}

async function loadPlayerDevelopment(espnId, player, force = false) {
  const id = String(espnId);
  const cached = playerDevelopmentCache.get(id);
  if (!force && cached && Date.now() - cached.at < PLAYER_DEVELOPMENT_CACHE_MS) {
    return { ...cached.data, cached: true };
  }
  const years = [2022, 2023, 2024, 2025, 2026, 2027];
  const records = new Array(years.length);
  let next = 0;
  let failures = 0;
  const workers = Array.from({ length: 3 }, async () => {
    while (next < years.length) {
      const index = next++;
      try { records[index] = await fetchPlayerDevelopmentSeason(id, years[index]); }
      catch { failures++; records[index] = null; }
    }
  });
  await Promise.all(workers);
  const seasons = records.filter(row => row && [row.ppg, row.rpg, row.apg, row.gp, row.fgPct, row.threePct, row.ftPct].some(v => v !== null));
  const data = {
    playerId: id,
    playerName: player.name,
    team: player.team,
    seasons,
    source: "ESPN Web API",
    seasonWindow: "2021-22–2026-27",
    updatedAt: new Date().toISOString(),
    failedSeasonRequests: failures,
    warning: seasons.length === 0
      ? "ESPN bu oyuncu için seçilen sezon aralığında geçmiş istatistik döndürmedi."
      : failures > 0 ? "Bazı sezonlar ESPN tarafından sağlanamadı; tabloda yalnızca bulunan sezonlar gösteriliyor." : ""
  };
  // Tüm istekler başarısız olduysa geçici ağ hatasını 7 gün önbelleğe alma.
  if (seasons.length > 0 || failures === 0) {
    playerDevelopmentCache.set(id, { at: Date.now(), data });
    savePerformanceCache();
  }
  return data;
}

app.get("/api/players/:id/development", async (req, res) => {
  try {
    const rosterData = await loadCurrentPlayers();
    const player = rosterData.players.find(p => p.id === req.params.id || p.espnId === req.params.id);
    if (!player || !player.espnId) return res.status(404).json({ error: "Oyuncunun ESPN kimliği bulunamadı." });
    const data = await loadPlayerDevelopment(player.espnId, player, req.query.refresh === "1");
    res.json({ ...data, player: {
      id: player.id, espnId: player.espnId, name: player.name, team: player.team,
      teamAbbr: player.teamAbbr, position: player.position, number: player.number,
      birthDate: player.birthDate, experience: player.experience, height: player.height,
      weight: player.weight, headshot: player.headshot,
      currentStats: { ppg: player.ppg, rpg: player.rpg, apg: player.apg, gp: player.gp, fgPct: player.fgPct, threePct: player.threePct, ftPct: player.ftPct }
    }});
  } catch (error) {
    res.status(502).json({ error: "Oyuncu gelişim verileri şu anda alınamıyor.", details: error.message });
  }
});

const endpointCache = new Map();
const endpointRefreshJobs = new Map();
const endpointCacheFile = path.join(__dirname, "..", "data", "nba-arena-endpoint-cache.json");
let endpointCachePersistTimer = null;
const ENDPOINT_CACHE_DISK_MAX_AGE = 48 * 60 * 60 * 1000;

function isPersistableEndpointKey(key) {
  return key.startsWith("scores:") || key.startsWith("game-summary:") || key.startsWith("weekly-player-leaders:") || key === "news" || key === "standings";
}

function loadEndpointCache() {
  try {
    if (!fs.existsSync(endpointCacheFile)) return;
    const saved = JSON.parse(fs.readFileSync(endpointCacheFile, "utf8"));
    if (saved.version !== 1 || !Array.isArray(saved.entries)) return;
    for (const item of saved.entries) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [key, entry] = item;
      if (typeof key !== "string" || !isPersistableEndpointKey(key) || !entry || !entry.data) continue;
      if (Date.now() - Number(entry.at || 0) <= ENDPOINT_CACHE_DISK_MAX_AGE) endpointCache.set(key, entry);
    }
  } catch (error) {
    console.warn("NBA Arena API cache could not be loaded:", error.message);
  }
}

function persistEndpointCacheNow() {
  if (endpointCachePersistTimer) {
    clearTimeout(endpointCachePersistTimer);
    endpointCachePersistTimer = null;
  }
  try {
    const entries = [...endpointCache.entries()]
      .filter(([key, entry]) => isPersistableEndpointKey(key) && Date.now() - Number(entry.at || 0) <= ENDPOINT_CACHE_DISK_MAX_AGE)
      .sort((a, b) => Number(b[1].at || 0) - Number(a[1].at || 0));
    const games = entries.filter(([key]) => key.startsWith("game-summary:")).slice(0, 12);
    const other = entries.filter(([key]) => !key.startsWith("game-summary:")).slice(0, 18);
    const payload = JSON.stringify({ version: 1, entries: [...games, ...other] });
    fs.mkdirSync(path.dirname(endpointCacheFile), { recursive: true });
    const tempPath = `${endpointCacheFile}.${process.pid}.tmp`;
    fs.writeFileSync(tempPath, payload, "utf8");
    try { fs.renameSync(tempPath, endpointCacheFile); }
    catch (renameError) {
      fs.copyFileSync(tempPath, endpointCacheFile);
      fs.unlinkSync(tempPath);
    }
  } catch (error) {
    console.warn("NBA Arena API cache could not be saved:", error.message);
  }
}

function scheduleEndpointCachePersist() {
  if (endpointCachePersistTimer) return;
  endpointCachePersistTimer = setTimeout(persistEndpointCacheNow, 700);
  if (typeof endpointCachePersistTimer.unref === "function") endpointCachePersistTimer.unref();
}

function readEndpointCache(key, ttl) {
  const entry = endpointCache.get(key);
  return entry && Date.now() - entry.at < ttl ? entry.data : null;
}

function writeEndpointCache(key, data) {
  endpointCache.set(key, { at: Date.now(), data });
  if (endpointCache.size > 100) {
    const oldest = [...endpointCache.entries()].sort((a, b) => Number(a[1].at || 0) - Number(b[1].at || 0));
    for (const [oldKey] of oldest.slice(0, endpointCache.size - 100)) endpointCache.delete(oldKey);
  }
  if (isPersistableEndpointKey(key)) scheduleEndpointCachePersist();
}

function runEndpointRefresh(key, task) {
  const active = endpointRefreshJobs.get(key);
  if (active) return active;
  const job = Promise.resolve().then(task).finally(() => {
    if (endpointRefreshJobs.get(key) === job) endpointRefreshJobs.delete(key);
  });
  endpointRefreshJobs.set(key, job);
  return job;
}

loadEndpointCache();
process.once("beforeExit", persistEndpointCacheNow);
process.on("exit", persistEndpointCacheNow);
// NBA Stats LeagueDashPlayerShotLocations: oyuncu bazında gerçek FGM/FGA/FG% bölge dökümü.
const shotZoneCache = new Map();
const shotZoneCacheTtl = 6 * 60 * 60 * 1000;
app.get("/api/shot-zones", async (req, res) => {
  const season = String(req.query.season || "2026-27");
  if (!/^20\d{2}-\d{2}$/.test(season)) return res.status(400).json({ error: "Geçersiz sezon." });
  const cached = shotZoneCache.get(season);
  if (req.query.refresh !== "1" && cached && Date.now() - cached.at < shotZoneCacheTtl) return res.json(cached.data);
  try {
    const params = new URLSearchParams({College:"",Conference:"",Country:"",DateFrom:"",DateTo:"",DistanceRange:"By Zone",Division:"",DraftPick:"",DraftYear:"",GameScope:"",GameSegment:"",Height:"",LastNGames:"0",LeagueID:"00",Location:"",MeasureType:"Base",Month:"0",OpponentTeamID:"0",Outcome:"",PORound:"0",PaceAdjust:"N",PerMode:"Totals",Period:"0",PlayerExperience:"",PlayerPosition:"",PlusMinus:"N",Rank:"N",Season:season,SeasonSegment:"",SeasonType:"Regular Season",ShotClockRange:"",StarterBench:"",TeamID:"0",VsConference:"",VsDivision:"",Weight:""});
    const response = await fetch(`https://stats.nba.com/stats/leaguedashplayershotlocations?${params.toString()}`, {
      headers:{"Accept":"application/json, text/plain, */*","Accept-Language":"en-US,en;q=0.9","Origin":"https://www.nba.com","Referer":"https://www.nba.com/","User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36","x-nba-stats-origin":"stats","x-nba-stats-token":"true"},
      signal:AbortSignal.timeout(15000)
    });
    if(!response.ok) throw new Error(`NBA Stats ${response.status}`);
    const payload=await response.json();
    let candidates=[];
    if(Array.isArray(payload.resultSets)) candidates=payload.resultSets;
    else if(payload.resultSets&&Array.isArray(payload.resultSets.rowSet)) candidates=[payload.resultSets];
    else if(payload.resultSet) candidates=Array.isArray(payload.resultSet)?payload.resultSet:[payload.resultSet];
    const set=candidates.find(x=>Array.isArray(x?.rowSet)&&Array.isArray(x?.headers))||candidates.find(x=>Array.isArray(x?.rowSet));
    if(!set) throw new Error("NBA Stats yanıtında oyuncu şut tablosu bulunamadı.");
    const headers=(set.headers||[]).map(x=>String(x).toUpperCase());
    const idx=(name,fallback)=>{const i=headers.indexOf(name);return i>=0?i:fallback;};
    const zones=[{key:"restrictedArea",label:"Potaya yakın · Restricted Area"},{key:"paint",label:"Boyalı alan · Paint (Non-RA)"},{key:"midRange",label:"Orta mesafe · Mid-Range"},{key:"leftCorner3",label:"Sol köşe üçlüğü"},{key:"rightCorner3",label:"Sağ köşe üçlüğü"},{key:"aboveBreak3",label:"Üçlük çizgisi üstü"},{key:"backcourt",label:"Arka saha"}];
    const players=set.rowSet.map(row=>{
      const name=row[idx("PLAYER_NAME",1)];if(!name)return null;
      const teamAbbr=row[idx("TEAM_ABBREVIATION",3)]||"";
      const zoneRows=zones.map((zone,i)=>{const offset=5+i*3,fgm=Number(row[offset]),fga=Number(row[offset+1]);let pct=Number(row[offset+2]);if(!Number.isFinite(fgm)||!Number.isFinite(fga))return {...zone,fgm:0,fga:0,fgPct:null};if(!Number.isFinite(pct))pct=fga>0?fgm/fga:null;if(pct!==null&&pct<=1.0001)pct*=100;return {...zone,fgm,fga,fgPct:pct===null?null:pct};});
      return {name:String(name),teamAbbr:String(teamAbbr),zones:zoneRows};
    }).filter(Boolean);
    const data={season,source:"NBA Stats LeagueDashPlayerShotLocations",players,count:players.length,updatedAt:new Date().toISOString()};
    shotZoneCache.set(season,{at:Date.now(),data});
    res.json(data);
  }catch(error){
    const stale=shotZoneCache.get(season);
    if(stale)return res.json({...stale.data,warning:`Güncel şut verisi alınamadı; ${season} için önbellekteki kayıt gösteriliyor.`,cached:true});
    res.status(502).json({error:"Bölgesel şut verisi şu anda alınamıyor.",details:error.message,season});
  }
});

async function fetchScoreboardResult(scoreDate, cacheKey) {
  const data = await espn(`/scoreboard${scoreDate ? `?dates=${encodeURIComponent(scoreDate)}&limit=100` : ""}`);
  const events = (data.events || []).map(event => {
    const competition = event.competitions?.[0];
    const competitors = competition?.competitors || [];
    const home = competitors.find(team => team.homeAway === "home") || competitors[0];
    const away = competitors.find(team => team.homeAway === "away") || competitors[1];
    return {
      id: event.id, name: event.name, date: event.date,
      status: event.status?.type?.description || "Scheduled",
      state: event.status?.type?.state || "pre",
      clock: event.status?.displayClock || "", period: event.status?.period || 0,
      venue: competition?.venue?.fullName || "",
      home: home ? { name: home.team?.displayName, abbr: home.team?.abbreviation, logo: home.team?.logo, score: home.score || "0" } : null,
      away: away ? { name: away.team?.displayName, abbr: away.team?.abbreviation, logo: away.team?.logo, score: away.score || "0" } : null
    };
  });
  const result = { events, source: "ESPN", date: data.day?.date || null, updatedAt: new Date().toISOString() };
  writeEndpointCache(cacheKey, result);
  return result;
}

app.get("/api/scores", async (req, res) => {
  const scoreDate = req.query.date || new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const cacheKey = `scores:${scoreDate}`;
  const fresh = req.query.refresh === "1" ? null : readEndpointCache(cacheKey, 60 * 1000);
  res.setHeader("Cache-Control", "public, max-age=20, stale-while-revalidate=120");
  if (fresh) return res.json(fresh);

  const staleEntry = endpointCache.get(cacheKey);
  const staleAge = staleEntry ? Date.now() - Number(staleEntry.at || 0) : Infinity;
  const fetchLatest = () => fetchScoreboardResult(scoreDate, cacheKey);

  if (req.query.refresh !== "1" && staleEntry && staleAge < 6 * 60 * 60 * 1000) {
    runEndpointRefresh(cacheKey, fetchLatest).catch(error => console.warn("Scoreboard background refresh:", error.message));
    return res.json(staleEntry.data);
  }

  try {
    const result = await runEndpointRefresh(cacheKey, fetchLatest);
    res.json(result);
  } catch (error) {
    if (staleEntry) return res.json(staleEntry.data);
    res.status(502).json({ error: "Maç verileri şu anda alınamıyor.", details: error.message });
  }
});
function unwrapEspnGamePackage(payload) {
  const candidates = [payload?.gamepackageJSON, payload?.content?.gamepackageJSON, payload?.content?.gamepackage, payload?.gamepackage, payload?.data?.gamepackageJSON, payload];
  for (let candidate of candidates) {
    if (typeof candidate === "string") {
      try { candidate = JSON.parse(candidate); } catch { continue; }
    }
    if (candidate && typeof candidate === "object" && (candidate.header || candidate.boxscore || candidate.leaders || candidate.game)) return candidate;
  }
  return payload || {};
}

async function fetchGameSummaryResult(eventId) {
  let primary = null;
  let primaryError = null;
  let fallbackError = null;
  try { primary = await espn(`/summary?event=${encodeURIComponent(eventId)}`); }
  catch (error) { primaryError = error; }

  const primaryState = primary?.header?.competitions?.[0]?.status?.type?.state;
  const hasPlayerBox = value => Array.isArray(value?.boxscore?.players) && value.boxscore.players.length > 0;
  const hasTeamBox = value => Array.isArray(value?.boxscore?.teams) && value.boxscore.teams.length > 0;

  if (!primary || (!hasPlayerBox(primary) && primaryState !== "pre")) {
    try {
      const response = await fetch(`https://cdn.espn.com/core/nba/game?xhr=1&gameId=${encodeURIComponent(eventId)}`, {
        headers: { "User-Agent": "NBA-Arena/1.0", "Accept": "application/json" },
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw new Error(`ESPN CDN ${response.status}`);
      const fallback = unwrapEspnGamePackage(await response.json());
      if (fallback && (hasPlayerBox(fallback) || hasTeamBox(fallback) || fallback.header || fallback.game?.header)) {
        if (!primary) primary = fallback;
        else {
          const fallbackBox = fallback.boxscore || fallback.game?.boxscore || {};
          const primaryBox = primary.boxscore || {};
          primary = {
            ...fallback, ...primary,
            header: primary.header || fallback.header || fallback.game?.header || null,
            boxscore: {
              ...fallbackBox, ...primaryBox,
              players: (primaryBox.players?.length ? primaryBox.players : fallbackBox.players) || [],
              teams: (primaryBox.teams?.length ? primaryBox.teams : fallbackBox.teams) || []
            },
            leaders: primary.leaders?.length ? primary.leaders : fallback.leaders || [],
            plays: primary.plays?.length ? primary.plays : fallback.plays || []
          };
        }
      }
    } catch (error) { fallbackError = error; }
  }

  if (!primary) {
    const details = [primaryError?.message, fallbackError?.message].filter(Boolean).join(" | ");
    throw new Error(details || "ESPN game summary unavailable");
  }

  const box = primary.boxscore || primary.game?.boxscore || {};
  const asItems = value => Array.isArray(value) ? value : (Array.isArray(value?.items) ? value.items : []);
  const header = primary.header || primary.game?.header || null;
  const result = {
    id: eventId, header,
    boxscore: { ...box, teams: box.teams || [], players: box.players || [] },
    leaders: primary.leaders || [],
    commentary: asItems(primary.commentary).slice(-20),
    plays: asItems(primary.plays).slice(-40),
    article: primary.article || null,
    broadcasts: primary.broadcasts || [],
    predictor: primary.predictor || null,
    source: hasPlayerBox({ boxscore: box }) ? "ESPN summary + box score" : (hasTeamBox({ boxscore: box }) ? "ESPN summary" : "ESPN summary · limited"),
    available: {
      header: !!header,
      teamStats: Array.isArray(box.teams) && box.teams.length > 0,
      playerStats: Array.isArray(box.players) && box.players.length > 0,
      plays: asItems(primary.plays).length > 0,
      leaders: (primary.leaders || []).length > 0
    },
    updatedAt: new Date().toISOString()
  };
  return result;
}

function gameSummaryFreshTtl(data) {
  const state = data?.header?.competitions?.[0]?.status?.type?.state;
  if (state === "post") return 6 * 60 * 60 * 1000;
  if (state === "pre") return 5 * 60 * 1000;
  if (state === "in") return 15 * 1000;
  return 60 * 1000;
}

function gameSummaryStaleLimit(data) {
  const state = data?.header?.competitions?.[0]?.status?.type?.state;
  if (state === "post") return 7 * 24 * 60 * 60 * 1000;
  if (state === "pre") return 24 * 60 * 60 * 1000;
  if (state === "in") return 3 * 60 * 1000;
  return 6 * 60 * 60 * 1000;
}

app.get("/api/games/:id", async (req, res) => {
  const eventId = String(req.params.id || "").trim();
  if (!/^\d{5,20}$/.test(eventId)) return res.status(400).json({ error: "Gecersiz mac kimligi." });
  const cacheKey = `game-summary:${eventId}`;
  const entry = endpointCache.get(cacheKey);
  const age = entry ? Date.now() - Number(entry.at || 0) : Infinity;
  const force = req.query.refresh === "1";
  res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=60");

  if (!force && entry && age < gameSummaryFreshTtl(entry.data)) return res.json(entry.data);
  if (!force && entry && age < gameSummaryStaleLimit(entry.data)) {
    runEndpointRefresh(cacheKey, async () => {
      const result = await fetchGameSummaryResult(eventId);
      writeEndpointCache(cacheKey, result);
      return result;
    }).catch(error => console.warn(`Game summary background refresh (${eventId}):`, error.message));
    return res.json(entry.data);
  }

  try {
    const result = await runEndpointRefresh(cacheKey, async () => {
      const latest = await fetchGameSummaryResult(eventId);
      writeEndpointCache(cacheKey, latest);
      return latest;
    });
    res.json(result);
  } catch (error) {
    if (entry) return res.json(entry.data);
    res.status(502).json({ error: "Mac detayi su anda alinamiyor.", details: error.message });
  }
});
app.get("/api/news", async (req, res) => {
  const cached = readEndpointCache("news", 5 * 60 * 1000);
  if (cached) return res.json(cached);
  try {
    const data = await espn("/news");
    const articles = (data.articles || []).map((a, i) => ({
      id: a.id || String(i),
      headline: a.headline || a.title || "NBA haberi",
      description: a.description || a.summary || "",
      published: a.published || a.lastModified || null,
      image: a.images?.[0]?.url || a.images?.[0]?.href || "",
      url: a.links?.web?.href || a.links?.api?.news?.href || "",
      byline: a.byline || ""
    }));
    const result = { articles, source: "ESPN" };
    writeEndpointCache("news", result);
    res.json(result);
  } catch (e) {
    res.status(502).json({ error: "NBA haberleri şu anda alınamıyor.", details: e.message });
  }
});

app.get("/api/standings", async (req, res) => {
  const cached = readEndpointCache("standings", 5 * 60 * 1000);
  if (cached) return res.json(cached);
  try {
    // /apis/site/v2/.../standings yalnızca stub döndürebilir; gerçek tablo v2 standings API'dedir.
    let data;
    try {
      data = await espnV2(`/standings?season=${CURRENT_STATS_SEASON}&type=by-conference`);
    } catch {
      data = await espnV2(`/standings?season=${CURRENT_STATS_SEASON}`);
    }

    const east = [];
    const west = [];
    const other = [];
    const seen = new Set();

    function normaliseEntry(entry, groupName = "") {
      const team = entry?.team || entry?.teamRecord?.team || {};
      const stats = Array.isArray(entry?.stats) ? entry.stats : Array.isArray(entry?.statistics) ? entry.statistics : [];
      const stat = {};
      for (const item of stats) {
        if (!item) continue;
        const key = item.name || item.abbreviation || item.type?.name || item.type?.abbreviation;
        if (key) stat[String(key).toLowerCase()] = item.displayValue ?? item.value ?? item.summary ?? "—";
      }
      const id = String(team.id || entry?.id || "");
      const abbr = team.abbreviation || team.shortDisplayName || entry?.teamAbbreviation || "";
      const fallbackTeam = teams.find(t => t.abbr === abbr);
      const name = team.displayName || team.name || team.shortDisplayName || fallbackTeam?.name || "";
      if (!id && !abbr) return null;
      const wins = stat.wins ?? stat.win ?? entry?.wins ?? "—";
      const losses = stat.losses ?? stat.loss ?? entry?.losses ?? "—";
      const winPct = stat.winpercent ?? stat.win_pct ?? stat.winpct ?? stat.percent ?? entry?.winPercent ?? "—";
      const teamData = {
        id: id || abbr, name, abbr,
        logo: team.logos?.[0]?.href || team.logo || fallbackTeam?.logo || null,
        wins, losses, winPct,
        streak: stat.streak ?? "—",
        conference: groupName
      };
      return teamData;
    }

    function addEntry(entry, groupName = "") {
      const item = normaliseEntry(entry, groupName);
      if (!item) return;
      const key = item.id || item.abbr;
      if (seen.has(key)) return;
      seen.add(key);
      const confText = `${groupName} ${item.conference}`.toLowerCase();
      if (/east/.test(confText)) east.push(item);
      else if (/west/.test(confText)) west.push(item);
      else other.push(item);
    }

    function walk(node, groupName = "", depth = 0) {
      if (!node || depth > 10) return;
      if (Array.isArray(node)) {
        node.forEach(child => walk(child, groupName, depth + 1));
        return;
      }
      if (typeof node !== "object") return;
      const ownGroup = node.name || node.displayName || node.abbreviation || groupName;
      const entries = node.standings?.entries || node.entries || node.standings?.records || null;
      if (Array.isArray(entries)) entries.forEach(entry => addEntry(entry, ownGroup));
      if (node.team && (node.stats || node.statistics)) addEntry(node, ownGroup);
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === "object" && key !== "entries") walk(value, ownGroup, depth + 1);
      }
    }

    walk(data);

    // Bazı ESPN yanıtlarında konferans adı entry'nin içinde yer almaz; takım kısaltmasıyla eşleştir.
    for (const item of other.splice(0)) {
      const known = teams.find(t => t.abbr === item.abbr);
      if (known?.conference === "Eastern") east.push({ ...item, conference: "Eastern" });
      else if (known?.conference === "Western") west.push({ ...item, conference: "Western" });
      else other.push(item);
    }

    const sortConference = list => list.sort((a, b) => {
      const aw = Number(a.wins), bw = Number(b.wins);
      if (Number.isFinite(bw - aw) && bw !== aw) return bw - aw;
      const ap = Number(a.winPct), bp = Number(b.winPct);
      if (Number.isFinite(bp - ap) && bp !== ap) return bp - ap;
      return Number(a.losses) - Number(b.losses);
    });
    sortConference(east);
    sortConference(west);
    const standings = [...east, ...west, ...other];
    if (!standings.length) throw new Error("ESPN standings yanıtında takım kayıtları bulunamadı.");
    const result = { standings, east, west, source: "ESPN", season: "2026-27", updatedAt: new Date().toISOString() };
    writeEndpointCache("standings", result);
    res.json(result);
  } catch (e) {
    res.status(502).json({ error: "Sıralama verileri şu anda alınamıyor.", details: e.message });
  }
});

app.post("/api/register", async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || password.length < 6)
    return res.status(400).json({ error: "Ad, e-posta ve en az 6 karakterli şifre gerekli." });
  try {
    const db = await dbPromise;
    const hash = await bcrypt.hash(password, 10);
    const info = db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)")
      .run(name.trim(), email.trim().toLowerCase(), hash);
    const user = { id:info.lastInsertRowid, name:name.trim(), email:email.trim().toLowerCase() };
    res.json({ token:jwt.sign(user, JWT_SECRET, { expiresIn:"7d" }), user });
  } catch {
    res.status(409).json({ error: "Bu e-posta adresi zaten kayıtlı olabilir." });
  }
});

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body || {};
  try {
    const db = await dbPromise;
    const user = db.prepare("SELECT * FROM users WHERE email=?").get((email || "").trim().toLowerCase());
    if (!user || !(await bcrypt.compare(password || "", user.password_hash)))
      return res.status(401).json({ error: "E-posta veya şifre hatalı." });
    const safe = { id:user.id, name:user.name, email:user.email };
    res.json({ token:jwt.sign(safe, JWT_SECRET, { expiresIn:"7d" }), user:safe });
  } catch {
    res.status(500).json({ error: "Giriş sırasında bir hata oluştu." });
  }
});

app.get("/api/me", auth, (req, res) => res.json({ user:req.user }));
app.get("/api/favorites", auth, async (req, res) => {
  try {
    const db = await dbPromise;
    res.json({ favorites:db.prepare("SELECT item_type as type,item_id as id,item_name as name FROM favorites WHERE user_id=? ORDER BY created_at DESC").all(req.user.id) });
  } catch { res.status(500).json({ error:"Favoriler alınamadı." }); }
});
app.post("/api/favorites", auth, async (req, res) => {
  const { type, id, name } = req.body || {};
  if (!["team","player"].includes(type) || !id || !name)
    return res.status(400).json({ error:"Geçersiz favori." });
  try {
    const db = await dbPromise;
    db.prepare("INSERT INTO favorites(user_id,item_type,item_id,item_name) VALUES(?,?,?,?)")
      .run(req.user.id, type, String(id), String(name));
    res.json({ ok:true });
  } catch { res.status(409).json({ error:"Bu kayıt zaten favorilerinde." }); }
});
app.delete("/api/favorites/:type/:id", auth, async (req, res) => {
  try {
    const db = await dbPromise;
    db.prepare("DELETE FROM favorites WHERE user_id=? AND item_type=? AND item_id=?")
      .run(req.user.id, req.params.type, req.params.id);
    res.json({ ok:true });
  } catch { res.status(500).json({ error:"Favori silinemedi." }); }
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));
app.listen(PORT, () => console.log(`NBA Arena running at http://localhost:${PORT}`));
