require("dotenv").config();
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "local-dev-secret-change-me";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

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
].map(([abbr,name,conference])=>({abbr,name,conference}));

const players = [
  {id:"lebron-james",name:"LeBron James",team:"Los Angeles Lakers",position:"Forward",number:23,ppg:22.0,rpg:5.8,apg:7.8},
  {id:"stephen-curry",name:"Stephen Curry",team:"Golden State Warriors",position:"Guard",number:30,ppg:23.4,rpg:4.5,apg:6.1},
  {id:"nikola-jokic",name:"Nikola Jokic",team:"Denver Nuggets",position:"Center",number:15,ppg:29.6,rpg:12.7,apg:10.2},
  {id:"giannis-antetokounmpo",name:"Giannis Antetokounmpo",team:"Milwaukee Bucks",position:"Forward",number:34,ppg:30.4,rpg:11.9,apg:6.5},
  {id:"luka-doncic",name:"Luka Doncic",team:"Los Angeles Lakers",position:"Guard",number:77,ppg:28.2,rpg:8.1,apg:7.9},
  {id:"jayson-tatum",name:"Jayson Tatum",team:"Boston Celtics",position:"Forward",number:0,ppg:26.8,rpg:8.7,apg:5.5},
  {id:"shai-gilgeous-alexander",name:"Shai Gilgeous-Alexander",team:"Oklahoma City Thunder",position:"Guard",number:2,ppg:32.7,rpg:5.0,apg:6.4},
  {id:"victor-wembanyama",name:"Victor Wembanyama",team:"San Antonio Spurs",position:"Center",number:1,ppg:24.3,rpg:11.0,apg:3.8}
];

async function espn(pathname) {
  const response = await fetch(`${ESPN}${pathname}`, { headers: { "User-Agent": "NBA-Arena/1.0" } });
  if (!response.ok) throw new Error(`Sports data provider returned ${response.status}`);
  return response.json();
}
function auth(req,res,next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({error:"Giriş yapmalısın."});
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({error:"Oturum süresi dolmuş. Tekrar giriş yap."}); }
}

app.get("/api/health", (req,res)=>res.json({ok:true,service:"NBA Arena API"}));
app.get("/api/teams", (req,res)=>res.json({teams}));
app.get("/api/players", (req,res)=>{
  const q=(req.query.q||"").toLowerCase();
  res.json({players:players.filter(p=>`${p.name} ${p.team}`.toLowerCase().includes(q))});
});
app.get("/api/scores", async (req,res)=>{
  try {
    const data=await espn(`/scoreboard${req.query.date ? `?dates=${encodeURIComponent(req.query.date)}` : ""}`);
    const events=(data.events||[]).map(e=>{
      const c=e.competitions?.[0], competitors=c?.competitors||[];
      const home=competitors.find(t=>t.homeAway==="home")||competitors[0];
      const away=competitors.find(t=>t.homeAway==="away")||competitors[1];
      return {id:e.id,name:e.name,date:e.date,status:e.status?.type?.description||"Scheduled",
        state:e.status?.type?.state||"pre",clock:e.status?.displayClock||"",
        period:e.status?.period||0,venue:c?.venue?.fullName||"",
        home:home?{name:home.team?.displayName,abbr:home.team?.abbreviation,logo:home.team?.logo,score:home.score||"0"}:null,
        away:away?{name:away.team?.displayName,abbr:away.team?.abbreviation,logo:away.team?.logo,score:away.score||"0"}:null};
    });
    res.json({events,source:"ESPN",date:data.day?.date||null});
  } catch(e) { res.status(502).json({error:"Maç verileri şu anda alınamıyor.",details:e.message}); }
});
app.get("/api/standings", async (req,res)=>{
  try {
    const data=await espn("/standings");
    const entries=[];
    function walk(node) {
      if (!node || typeof node!=="object") return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (node.team && node.stats) {
        const stat={}; node.stats.forEach(s=>stat[s.name]=s.displayValue||s.value);
        entries.push({id:node.team.id,name:node.team.displayName,abbr:node.team.abbreviation,logo:node.team.logos?.[0]?.href,
          wins:stat.wins||"—",losses:stat.losses||"—",winPct:stat.winPercent||"—",streak:stat.streak||"—"});
      }
      Object.values(node).forEach(v=>{if(v&&typeof v==="object")walk(v);});
    }
    walk(data);
    const unique=[...new Map(entries.map(x=>[x.id,x])).values()];
    res.json({standings:unique,source:"ESPN"});
  } catch(e) { res.status(502).json({error:"Sıralama verileri şu anda alınamıyor.",details:e.message}); }
});
app.post("/api/register", async (req,res)=>{
  const {name,email,password}=req.body||{};
  if(!name||!email||!password||password.length<6) return res.status(400).json({error:"Ad, e-posta ve en az 6 karakterli şifre gerekli."});
  try {
    const hash=await bcrypt.hash(password,10);
    const info=db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name.trim(),email.trim().toLowerCase(),hash);
    const user={id:info.lastInsertRowid,name:name.trim(),email:email.trim().toLowerCase()};
    const token=jwt.sign(user,JWT_SECRET,{expiresIn:"7d"});
    res.json({token,user});
  } catch(e) { res.status(409).json({error:"Bu e-posta adresi zaten kayıtlı olabilir."}); }
});
app.post("/api/login", async (req,res)=>{
  const {email,password}=req.body||{};
  const user=db.prepare("SELECT * FROM users WHERE email=?").get((email||"").trim().toLowerCase());
  if(!user || !(await bcrypt.compare(password||"",user.password_hash))) return res.status(401).json({error:"E-posta veya şifre hatalı."});
  const safe={id:user.id,name:user.name,email:user.email};
  res.json({token:jwt.sign(safe,JWT_SECRET,{expiresIn:"7d"}),user:safe});
});
app.get("/api/me",auth,(req,res)=>res.json({user:req.user}));
app.get("/api/favorites",auth,(req,res)=>{
  res.json({favorites:db.prepare("SELECT item_type as type,item_id as id,item_name as name FROM favorites WHERE user_id=? ORDER BY created_at DESC").all(req.user.id)});
});
app.post("/api/favorites",auth,(req,res)=>{
  const {type,id,name}=req.body||{};
  if(!["team","player"].includes(type)||!id||!name) return res.status(400).json({error:"Geçersiz favori."});
  try {
    db.prepare("INSERT INTO favorites(user_id,item_type,item_id,item_name) VALUES(?,?,?,?)").run(req.user.id,type,String(id),String(name));
    res.json({ok:true});
  } catch { res.status(409).json({error:"Bu kayıt zaten favorilerinde."}); }
});
app.delete("/api/favorites/:type/:id",auth,(req,res)=>{
  db.prepare("DELETE FROM favorites WHERE user_id=? AND item_type=? AND item_id=?").run(req.user.id,req.params.type,req.params.id);
  res.json({ok:true});
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"..","public","index.html")));
app.listen(PORT,()=>console.log(`NBA Arena running at http://localhost:${PORT}`));
