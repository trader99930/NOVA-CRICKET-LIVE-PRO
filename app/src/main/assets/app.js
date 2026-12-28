// NOVA Cricket Live Studio - Complete Event-Sourced Cricket Engine
const STORE_KEY = "nova_cricket_live_v1";
let state = {
  mode: "single",
  theme: "international",
  roomId: "NOVA-" + Math.floor(1000 + Math.random() * 9000),
  pin: String(Math.floor(1000 + Math.random() * 9000)),
  settings: { lang: "hi-IN", auto: "on", rate: 1.0, pitch: 1.0, keepAwake: true, landscape: false, persona: "dual", geminiKey: "" },
  stream: { platform: "youtube", url: "rtmps://a.rtmps.youtube.com/live2", key: "", res: "720p", fps: "30", bitrate: "2500 kbps" },
  currentMatchId: null,
  matches: []
};

let camStream = null;
let camFacing = "environment";

function hasBridge() { return typeof window.NovaBridge !== "undefined"; }

function loadState() {
  try {
    let raw = hasBridge() ? window.NovaBridge.loadData(STORE_KEY) : localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = Object.assign(state, parsed);
    }
  } catch (e) {}
  if (!state.matches || state.matches.length === 0) {
    createDefaultDemoMatch();
  }
}

function saveState() {
  try {
    const raw = JSON.stringify(state);
    if (hasBridge()) window.NovaBridge.saveData(STORE_KEY, raw);
    localStorage.setItem(STORE_KEY, raw);
    if (state.mode === "controller" && state.masterIp && hasBridge() && typeof window.NovaBridge.pushSyncState === "function") {
      window.NovaBridge.pushSyncState(state.masterIp, state.masterPin || "", JSON.stringify(getMatch()));
    }
  } catch (e) {}
}

window.onRemoteStateBase64 = function(b64) {
  try {
    const json = decodeURIComponent(escape(atob(b64)));
    const incoming = JSON.parse(json);
    if (!incoming || !incoming.teams || !incoming.innings) return;
    const idx = state.matches.findIndex(x => x.id === incoming.id);
    if (idx >= 0) state.matches[idx] = incoming;
    else state.matches.unshift(incoming);
    state.currentMatchId = incoming.id;
    const raw = JSON.stringify(state);
    if (hasBridge()) window.NovaBridge.saveData(STORE_KEY, raw);
    localStorage.setItem(STORE_KEY, raw);
    renderAll();
    const s = document.getElementById("lblSyncStatus");
    if (s) s.textContent = "Status: Live update received @ " + new Date().toLocaleTimeString();
  } catch (e) {}
};

function startMasterSync() {
  state.mode = "master";
  saveState();
  if (hasBridge() && typeof window.NovaBridge.startSyncServer === "function") {
    window.NovaBridge.startSyncServer(state.pin);
    document.getElementById("lblSyncStatus").textContent = "Status: Master server ON (PIN: " + state.pin + ")";
  } else toast("Master server requires Android app");
}

function stopMasterSync() {
  if (hasBridge() && typeof window.NovaBridge.stopSyncServer === "function") {
    window.NovaBridge.stopSyncServer();
    document.getElementById("lblSyncStatus").textContent = "Status: Server stopped";
  }
}

function saveControllerTarget() {
  state.mode = "controller";
  state.masterIp = document.getElementById("inMasterIp").value.trim();
  state.masterPin = document.getElementById("inMasterPin").value.trim();
  saveState();
  document.getElementById("lblSyncStatus").textContent = state.masterIp ? ("Status: Auto-syncing to " + state.masterIp + ":8765") : "Status: Enter Master IP";
  toast("Controller auto-sync enabled!");
}

function toast(msg) {
  if (hasBridge()) window.NovaBridge.showToast(msg);
  else console.log("[NOVA]", msg);
}

function createDefaultDemoMatch() {
  const m = buildMatchObject({
    tournament: "NOVA Premier League",
    name: "Opening Live Match",
    team1: "NOVA WARRIORS",
    team2: "ROYAL STRIKERS",
    color1: "#0091ea",
    color2: "#ff3d57",
    overs: 20,
    playersCount: 11,
    toss: 0,
    batFirst: 0,
    t1Players: ["Aarav", "Rohit", "Virat", "Shubman", "Hardik", "Suryakumar", "Jadeja", "Kuldeep", "Bumrah", "Shami", "Siraj"],
    t2Players: ["Rahul", "Yashasvi", "Shreyas", "Rishabh", "Axar", "Rinku", "Ashwin", "Chahal", "Arshdeep", "Mukesh", "Umran"]
  });
  state.matches.unshift(m);
  state.currentMatchId = m.id;
  saveState();
}

function buildMatchObject(cfg) {
  return {
    id: "M" + Date.now(),
    createdAt: new Date().toISOString(),
    status: "LIVE",
    tournament: cfg.tournament,
    name: cfg.name,
    oversLimit: Math.max(1, parseInt(cfg.overs, 10) || 20),
    playersCount: Math.max(2, Math.min(11, parseInt(cfg.playersCount, 10) || 11)),
    tossWinner: cfg.toss,
    batFirst: cfg.batFirst,
    teams: [
      { name: cfg.team1, color: cfg.color1, players: cfg.t1Players },
      { name: cfg.team2, color: cfg.color2, players: cfg.t2Players }
    ],
    inningsIndex: 0,
    innings: [
      { batTeam: cfg.batFirst, bowlTeam: cfg.batFirst === 0 ? 1 : 0, events: [], striker: cfg.batFirst === 0 ? cfg.t1Players[0] : cfg.t2Players[0], nonStriker: cfg.batFirst === 0 ? cfg.t1Players[1] : cfg.t2Players[1], bowler: cfg.batFirst === 0 ? cfg.t2Players[cfg.t2Players.length - 1] : cfg.t1Players[cfg.t1Players.length - 1] },
      { batTeam: cfg.batFirst === 0 ? 1 : 0, bowlTeam: cfg.batFirst, events: [], striker: cfg.batFirst === 0 ? cfg.t2Players[0] : cfg.t1Players[0], nonStriker: cfg.batFirst === 0 ? cfg.t2Players[1] : cfg.t1Players[1], bowler: cfg.batFirst === 0 ? cfg.t1Players[cfg.t1Players.length - 1] : cfg.t2Players[cfg.t2Players.length - 1] }
    ],
    commentary: [],
    result: ""
  };
}

function getMatch() {
  return state.matches.find(m => m.id === state.currentMatchId) || state.matches[0];
}

// Compute complete innings stats by replaying event history (supports exact Undo!)
function computeInnings(match, idx) {
  const inn = match.innings[idx];
  const batTeamObj = match.teams[inn.batTeam];
  const bowlTeamObj = match.teams[inn.bowlTeam];
  let runs = 0, wickets = 0, legalBalls = 0, extras = 0;
  let wides = 0, noBalls = 0, byes = 0, legByes = 0, penalties = 0;
  let striker = inn.events.length ? inn.events[0].striker : inn.striker;
  let nonStriker = inn.events.length ? inn.events[0].nonStriker : inn.nonStriker;
  let bowler = inn.events.length ? inn.events[0].bowler : inn.bowler;
  const batters = {};
  const bowlers = {};
  const fow = [];
  const lastBalls = [];

  const ensureBat = (name) => {
    if (!batters[name]) batters[name] = { name, r: 0, b: 0, f4: 0, f6: 0, out: "" };
    return batters[name];
  };
  const ensureBowl = (name) => {
    if (!bowlers[name]) bowlers[name] = { name, o: 0, r: 0, w: 0, wd: 0, nb: 0 };
    return bowlers[name];
  };

  inn.events.forEach(ev => {
    const bt = ensureBat(ev.striker);
    const bw = ensureBowl(ev.bowler);
    bowler = ev.bowler;
    striker = ev.striker;
    nonStriker = ev.nonStriker;

    if (ev.extra === "WD") {
      runs += 1 + ev.runs; extras += 1 + ev.runs; wides += 1 + ev.runs;
      bw.r += 1 + ev.runs; bw.wd += 1;
      lastBalls.push(ev.runs > 0 ? ev.runs + "Wd" : "Wd");
    } else if (ev.extra === "NB") {
      runs += 1 + ev.runs; extras += 1; noBalls += 1;
      bt.r += ev.runs; bt.b += 1;
      if (ev.runs === 4) bt.f4 += 1;
      if (ev.runs === 6) bt.f6 += 1;
      bw.r += 1 + ev.runs; bw.nb += 1;
      lastBalls.push(ev.runs > 0 ? ev.runs + "Nb" : "Nb");
    } else if (ev.extra === "B") {
      runs += ev.runs; extras += ev.runs; byes += ev.runs;
      bt.b += 1; legalBalls += 1; bw.o += 1;
      lastBalls.push(ev.runs + "B");
    } else if (ev.extra === "LB") {
      runs += ev.runs; extras += ev.runs; legByes += ev.runs;
      bt.b += 1; legalBalls += 1; bw.o += 1;
      lastBalls.push(ev.runs + "Lb");
    } else if (ev.extra === "PEN") {
      runs += 5; extras += 5; penalties += 5;
      lastBalls.push("5P");
    } else if (ev.wicket) {
      runs += ev.runs;
      bt.r += ev.runs; bt.b += 1;
      bt.out = ev.wicketType + " b " + ev.bowler;
      wickets += 1; legalBalls += 1;
      bw.o += 1; bw.r += ev.runs;
      if (ev.wicketType !== "Run Out" && ev.wicketType !== "Retired Out") bw.w += 1;
      fow.push(wickets + "-" + runs + " (" + ev.striker + ", " + formatOvers(legalBalls) + ")");
      lastBalls.push("W");
      striker = ev.nextBatter || ev.striker;
    } else {
      runs += ev.runs;
      bt.r += ev.runs; bt.b += 1;
      if (ev.runs === 4) bt.f4 += 1;
      if (ev.runs === 6) bt.f6 += 1;
      legalBalls += 1;
      bw.o += 1; bw.r += ev.runs;
      lastBalls.push(String(ev.runs));
    }

    // Strike rotation on odd runs (except WD without run handled above)
    if (!ev.wicket && ev.extra !== "PEN" && (ev.runs % 2 === 1)) {
      const tmp = striker; striker = nonStriker; nonStriker = tmp;
    }
    // Over completion strike swap
    if (ev.extra !== "WD" && ev.extra !== "NB" && ev.extra !== "PEN" && legalBalls > 0 && legalBalls % 6 === 0) {
      const tmp = striker; striker = nonStriker; nonStriker = tmp;
    }
  });

  if (inn.events.length === 0) {
    ensureBat(striker); ensureBat(nonStriker); ensureBowl(bowler);
  } else {
    ensureBat(striker); ensureBat(nonStriker); ensureBowl(bowler);
  }

  const oversStr = formatOvers(legalBalls);
  const crr = legalBalls > 0 ? (runs / (legalBalls / 6)).toFixed(2) : "0.00";
  return {
    teamName: batTeamObj.name,
    bowlTeamName: bowlTeamObj.name,
    runs, wickets, legalBalls, oversStr, crr,
    extras, wides, noBalls, byes, legByes, penalties,
    batters, bowlers, fow,
    lastBalls: lastBalls.slice(-6),
    striker: inn.events.length ? striker : inn.striker,
    nonStriker: inn.events.length ? nonStriker : inn.nonStriker,
    bowler: inn.events.length ? bowler : inn.bowler
  };
}

function formatOvers(balls) {
  return Math.floor(balls / 6) + "." + (balls % 6);
}

// Hindi Commentary Generator
const COMM_LINES = {
  0: ["अच्छी गेंद, कोई रन नहीं।", "बल्लेबाज ने सम्मान दिया, डॉट बॉल।", "सटीक लाइन और लेंथ, कोई रन नहीं मिला।"],
  1: ["बल्लेबाज ने एक रन लिया।", "हल्के हाथों से खेलकर सिंगल चुराया।", "स्ट्राइक रोटेट हुई, एक रन मिला।"],
  2: ["दो रन आसानी से पूरे किए।", "अच्छी रनिंग, दो रन खाते में जुड़े।"],
  3: ["गैप में शॉट, तीन रन मिल गए।"],
  4: ["शानदार शॉट! गेंद सीमा रेखा के बाहर चार रन के लिए।", "करारा चौका! दर्शक झूम उठे।", "टाइमिंग कमाल की, सीधा चार रन।"],
  5: ["पांच रन! शानदार मौका।"],
  6: ["गगनचुंबी छक्का! गेंद सीधे दर्शकों के बीच।", "वाह! क्या जबरदस्त छक्का मारा है।", "छह रन! स्टेडियम गूंज उठा।"],
  WD: ["अंपायर का इशारा, वाइड बॉल। एक अतिरिक्त रन।"],
  NB: ["नो बॉल! फ्री हिट का मौका और एक अतिरिक्त रन।"],
  B: ["बाइ के रूप में अतिरिक्त रन मिला।"],
  LB: ["लेग बाइ का रन खाते में जुड़ा।"],
  PEN: ["पांच पेनल्टी रन बल्लेबाजी टीम को मिले।"],
  W: ["बल्लेबाज आउट! टीम को बड़ा झटका।", "विकेट! शानदार गेंदबाजी, पवेलियन लौटना होगा।"]
};

function pickLine(key) {
  const arr = COMM_LINES[key] || ["रोमांचक गेंद।"];
  return arr[Math.floor(Math.random() * arr.length)];
}

function addCommentary(text, type, overLabel, doSpeak) {
  const m = getMatch();
  const entry = { text, type, overLabel, time: new Date().toLocaleTimeString() };
  m.commentary.unshift(entry);
  if (m.commentary.length > 100) m.commentary.pop();
  document.getElementById("scoringCommPreview").textContent = (overLabel ? overLabel + " • " : "") + text;
  if (doSpeak !== false && state.settings.auto === "on") speakText(text);
}

function speakText(text) {
  if (hasBridge()) {
    window.NovaBridge.speak(text, state.settings.lang, parseFloat(state.settings.rate), parseFloat(state.settings.pitch));
  }
}

function speakDual(maleText, femaleText) {
  if (!hasBridge()) return;
  const r = parseFloat(state.settings.rate) || 1.0;
  if (maleText) window.NovaBridge.speak(maleText, state.settings.lang, r, 0.85);
  if (femaleText) window.NovaBridge.speak(femaleText, state.settings.lang, Math.min(1.5, r + 0.05), 1.25);
}

const DUAL_OFFLINE = {
  0: ["अच्छी गेंद, कोई रन नहीं।", "बिल्कुल, गेंदबाज ने बढ़िया लाइन पकड़ी है।"],
  1: ["हल्के हाथों से खेलकर एक रन लिया।", "स्मार्ट क्रिकेट, स्ट्राइक रोटेट करना जरूरी है।"],
  2: ["दो रन आसानी से पूरे किए।", "अच्छी रनिंग बिटवीन द विकेट्स!"],
  3: ["गैप में शॉट, तीन रन मिल गए।", "शानदार प्लेसमेंट, फील्डरों को काफी दौड़ाया।"],
  4: ["शानदार शॉट! गेंद सीमा रेखा के बाहर चार रन के लिए!", "कमाल की टाइमिंग, फील्डर के पास कोई मौका नहीं था!"],
  5: ["पांच रन मिल गए!", "बड़ा दिलचस्प पल है इस मैच का।"],
  6: ["गगनचुंबी छक्का! गेंद सीधे दर्शकों के बीच!", "वाह! क्या पावरफुल हिटिंग है, स्टेडियम गूंज उठा!"],
  WD: ["अंपायर का इशारा, वाइड बॉल।", "गेंदबाज को अपनी लाइन पर ध्यान देना होगा।"],
  NB: ["नो बॉल! फ्री हिट का मौका।", "बल्लेबाज के लिए यह बड़ा बोनस है।"],
  W: ["बल्लेबाज आउट! टीम को बड़ा झटका!", "विकेट गिरा, अब दबाव पूरी तरह बल्लेबाजी टीम पर है।"]
};

async function triggerDualCommentary(eventKey, summary, overLabel) {
  const pair = DUAL_OFFLINE[eventKey] || ["रोमांचक गेंद!", "मैच में जबरदस्त रोमांच बना हुआ है।"];
  if (state.settings.persona === "dual" && state.settings.geminiKey && state.settings.geminiKey.trim().length > 10) {
    try {
      const prompt = `You are two lively Indian Hindi cricket commentators: Rahul (male lead) and Priya (female expert). Write a short natural 2-line Hindi dialogue reacting to: ${summary}. Respond ONLY as valid JSON: {"male":"...","female":"..."}`;
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=" + encodeURIComponent(state.settings.geminiKey.trim()), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
      if (res.ok) {
        const data = await res.json();
        const raw = (((data.candidates || [])[0] || {}).content || {}).parts?.[0]?.text || "";
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) {
          const obj = JSON.parse(m[0]);
          if (obj.male && obj.female) {
            addCommentary("Rahul: " + obj.male, "boundary", overLabel, false);
            addCommentary("Priya: " + obj.female, "normal", overLabel, false);
            if (state.settings.auto === "on") speakDual(obj.male, obj.female);
            return;
          }
        }
      }
    } catch (e) {}
  }
  if (state.settings.persona === "dual") {
    addCommentary("Rahul: " + pair[0], eventKey === "W" ? "wicket" : "normal", overLabel, false);
    addCommentary("Priya: " + pair[1], "normal", overLabel, false);
    if (state.settings.auto === "on") speakDual(pair[0], pair[1]);
  } else {
    addCommentary(pair[0], eventKey === "W" ? "wicket" : "normal", overLabel, true);
  }
}

function testDualVoice() {
  speakDual(
    "नमस्कार दोस्तों! मैं राहुल हूँ, और नोवा क्रिकेट लाइव स्टूडियो में आपका स्वागत है।",
    "नमस्ते! मैं प्रिया हूँ, और आज का मुकाबला बेहद रोमांचक होने वाला है।"
  );
  toast("Playing Rahul (Male) + Priya (Female)");
}

function stopVoice() { if (hasBridge()) window.NovaBridge.stopSpeaking(); }
function testVoice() { testDualVoice(); }

function showBanner(text) {
  const el = document.getElementById("eventBanner");
  el.textContent = text;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 1300);
}

function scoreBall(runs) {
  const m = getMatch();
  if (m.status === "COMPLETED") { toast("Match already completed!"); return; }
  const inn = m.innings[m.inningsIndex];
  const stats = computeInnings(m, m.inningsIndex);
  inn.events.push({
    type: "RUN", runs, extra: null, wicket: false,
    striker: stats.striker, nonStriker: stats.nonStriker, bowler: stats.bowler
  });
  const after = computeInnings(m, m.inningsIndex);
  if (runs === 4) showBanner("FOUR! 4");
  else if (runs === 6) showBanner("SIX! 6");
  let line = pickLine(runs);
  if (m.inningsIndex === 1) {
    const target = computeInnings(m, 0).runs + 1;
    const remRuns = Math.max(0, target - after.runs);
    const remBalls = Math.max(0, m.oversLimit * 6 - after.legalBalls);
    if (remRuns > 0 && remBalls > 0 && runs >= 4) {
      line += " अब जीत के लिए " + remBalls + " गेंदों में " + remRuns + " रन चाहिए।";
    }
  }
  triggerDualCommentary(runs, `${after.teamName} ${after.runs}/${after.wickets} (${after.oversStr} ov). ${stats.striker} scored ${runs} run(s) off ${stats.bowler}.`, after.oversStr);
  if (after.legalBalls % 6 === 0) {
    addCommentary("ओवर समाप्त! स्कोर है " + after.runs + " रन " + after.wickets + " विकेट।", "normal", after.oversStr);
  }
  checkInningsOrMatchEnd(m);
  saveState();
  renderAll();
}

function scoreExtra(code) {
  const m = getMatch();
  if (m.status === "COMPLETED") return;
  const inn = m.innings[m.inningsIndex];
  const stats = computeInnings(m, m.inningsIndex);
  const runs = code === "PEN" ? 5 : (code === "B" || code === "LB" ? 1 : 0);
  inn.events.push({
    type: "EXTRA", runs, extra: code, wicket: false,
    striker: stats.striker, nonStriker: stats.nonStriker, bowler: stats.bowler
  });
  const after = computeInnings(m, m.inningsIndex);
  showBanner(code === "WD" ? "WIDE" : code === "NB" ? "NO BALL" : code);
  addCommentary(pickLine(code), "normal", after.oversStr);
  checkInningsOrMatchEnd(m);
  saveState();
  renderAll();
}

function openWicketModal() {
  const m = getMatch();
  const stats = computeInnings(m, m.inningsIndex);
  const team = m.teams[m.innings[m.inningsIndex].batTeam].players;
  const sel = document.getElementById("selNextBatter");
  sel.innerHTML = "";
  team.forEach(p => {
    const opt = document.createElement("option");
    opt.value = p; opt.textContent = p + (p === stats.striker || p === stats.nonStriker ? " (batting)" : "");
    sel.appendChild(opt);
  });
  document.getElementById("wicketPanel").style.display = "block";
}
function closeWicketModal() { document.getElementById("wicketPanel").style.display = "none"; }

function confirmWicket() {
  const m = getMatch();
  const inn = m.innings[m.inningsIndex];
  const stats = computeInnings(m, m.inningsIndex);
  const wicketType = document.getElementById("selWicketType").value;
  const nextBatter = document.getElementById("selNextBatter").value;
  inn.events.push({
    type: "WICKET", runs: 0, extra: null, wicket: true, wicketType, nextBatter,
    striker: stats.striker, nonStriker: stats.nonStriker, bowler: stats.bowler
  });
  closeWicketModal();
  const after = computeInnings(m, m.inningsIndex);
  showBanner("WICKET! OUT");
  addCommentary(pickLine("W") + " (" + stats.striker + " - " + wicketType + ")", "wicket", after.oversStr);
  checkInningsOrMatchEnd(m);
  saveState();
  renderAll();
}

function undoBall() {
  const m = getMatch();
  const inn = m.innings[m.inningsIndex];
  if (inn.events.length === 0) { toast("Nothing to undo"); return; }
  inn.events.pop();
  if (m.status === "COMPLETED") { m.status = "LIVE"; m.result = ""; }
  toast("Last ball undone");
  saveState();
  renderAll();
}

function swapStrike() {
  const m = getMatch();
  const inn = m.innings[m.inningsIndex];
  const tmp = inn.striker; inn.striker = inn.nonStriker; inn.nonStriker = tmp;
  saveState();
  renderAll();
}

function updatePlayers() {
  const m = getMatch();
  const inn = m.innings[m.inningsIndex];
  inn.striker = document.getElementById("selStriker").value;
  inn.nonStriker = document.getElementById("selNonStriker").value;
  inn.bowler = document.getElementById("selBowler").value;
  saveState();
  renderScoreboardOnly();
}

function checkInningsOrMatchEnd(m) {
  const maxBalls = m.oversLimit * 6;
  const maxWkts = m.playersCount - 1;
  const s = computeInnings(m, m.inningsIndex);
  if (m.inningsIndex === 0) {
    if (s.wickets >= maxWkts || s.legalBalls >= maxBalls) {
      m.inningsIndex = 1;
      showBanner("INNINGS OVER");
      addCommentary("पहली पारी समाप्त! लक्ष्य है " + (s.runs + 1) + " रन।", "normal", s.oversStr);
    }
  } else {
    const target = computeInnings(m, 0).runs + 1;
    if (s.runs >= target) {
      m.status = "COMPLETED";
      const wkLeft = maxWkts - s.wickets;
      m.result = s.teamName + " won by " + wkLeft + " wickets!";
      showBanner("MATCH OVER");
      addCommentary("मैच समाप्त! " + s.teamName + " ने जीत हासिल की।", "boundary", s.oversStr);
    } else if (s.wickets >= maxWkts || s.legalBalls >= maxBalls) {
      m.status = "COMPLETED";
      const runDiff = (target - 1) - s.runs;
      m.result = runDiff === 0 ? "Match Tied!" : computeInnings(m, 0).teamName + " won by " + runDiff + " runs!";
      showBanner("MATCH OVER");
      addCommentary("मैच समाप्त! " + m.result, "boundary", s.oversStr);
    }
  }
}

function endInningsManual() {
  const m = getMatch();
  if (m.inningsIndex === 0) {
    m.inningsIndex = 1;
    toast("Switched to 2nd Innings");
  } else {
    const s1 = computeInnings(m, 0);
    const s2 = computeInnings(m, 1);
    m.status = "COMPLETED";
    if (s2.runs > s1.runs) m.result = s2.teamName + " won!";
    else if (s1.runs > s2.runs) m.result = s1.teamName + " won by " + (s1.runs - s2.runs) + " runs!";
    else m.result = "Match Tied!";
  }
  saveState();
  renderAll();
}

function renderScoreboardHtml(m) {
  const s = computeInnings(m, m.inningsIndex);
  const b1 = s.batters[s.striker] || { name: s.striker, r: 0, b: 0, f4: 0, f6: 0 };
  const b2 = s.batters[s.nonStriker] || { name: s.nonStriker, r: 0, b: 0, f4: 0, f6: 0 };
  const bw = s.bowlers[s.bowler] || { name: s.bowler, o: 0, r: 0, w: 0 };
  let rightInfo = "CRR " + s.crr;
  if (m.inningsIndex === 1) {
    const target = computeInnings(m, 0).runs + 1;
    const remBalls = Math.max(0, m.oversLimit * 6 - s.legalBalls);
    const remRuns = Math.max(0, target - s.runs);
    const rrr = remBalls > 0 ? (remRuns / (remBalls / 6)).toFixed(2) : "0.00";
    rightInfo = "Target " + target + "<br/>Need " + remRuns + " off " + remBalls + " • RRR " + rrr;
  }
  const chips = s.lastBalls.map(b => {
    let cls = "ball-chip";
    if (b === "4") cls += " four";
    else if (b === "6") cls += " six";
    else if (b === "W") cls += " wicket";
    else if (b.includes("Wd") || b.includes("Nb") || b.includes("B") || b.includes("P")) cls += " extra";
    return `<span class="${cls}">${b}</span>`;
  }).join("");

  return `
    <div class="sb-top">
      <div>
        <div class="sb-team">${s.teamName} <span style="color:#93a4c3;font-size:10px;">vs ${s.bowlTeamName}</span></div>
        <div class="sb-score">${s.runs}/${s.wickets} <span class="sb-overs">(${s.oversStr}/${m.oversLimit})</span></div>
      </div>
      <div class="sb-rates">${rightInfo}</div>
    </div>
    <div class="sb-body">
      <div class="sb-player striker"><span>* ${b1.name}</span><span>${b1.r} (${b1.b})</span></div>
      <div class="sb-player"><span>${b2.name}</span><span>${b2.r} (${b2.b})</span></div>
    </div>
    <div class="sb-bowler">
      <span>🎯 ${bw.name}: <b>${bw.w}-${bw.r}</b> (${formatOvers(bw.o)})</span>
      <div class="sb-balls">${chips}</div>
    </div>`;
}

function renderScoreboardOnly() {
  const m = getMatch();
  const sb = document.getElementById("liveScoreboard");
  sb.className = "scoreboard theme-" + state.theme;
  sb.style.setProperty("--team1-color", m.teams[0].color || "#0091ea");
  sb.innerHTML = renderScoreboardHtml(m);

  const prev = document.getElementById("themePreview");
  if (prev) { prev.className = "scoreboard theme-" + state.theme; prev.innerHTML = renderScoreboardHtml(m); }

  const s = computeInnings(m, m.inningsIndex);
  document.getElementById("camScoreText").textContent = `${s.teamName} ${s.runs}/${s.wickets} (${s.oversStr})`;
  document.getElementById("camRightText").textContent = `CRR ${s.crr}`;
  if (hasBridge() && typeof window.NovaBridge.updateStreamOverlay === "function") {
    const b1 = s.batters[s.striker] || { name: s.striker, r: 0, b: 0 };
    const bw = s.bowlers[s.bowler] || { name: s.bowler, w: 0, r: 0 };
    window.NovaBridge.updateStreamOverlay(
      `${s.teamName} vs ${s.bowlTeamName}`,
      `${s.runs}/${s.wickets} (${s.oversStr})`,
      `CRR ${s.crr} • *${b1.name} ${b1.r}(${b1.b})`
    );
  }
}

function populatePlayerSelectors(m) {
  const inn = m.innings[m.inningsIndex];
  const stats = computeInnings(m, m.inningsIndex);
  const batPlayers = m.teams[inn.batTeam].players;
  const bowlPlayers = m.teams[inn.bowlTeam].players;
  const fill = (id, list, val) => {
    const sel = document.getElementById(id);
    sel.innerHTML = list.map(p => `<option value="${p}" ${p === val ? "selected" : ""}>${p}</option>`).join("");
  };
  fill("selStriker", batPlayers, stats.striker);
  fill("selNonStriker", batPlayers, stats.nonStriker);
  fill("selBowler", bowlPlayers, stats.bowler);
}

function renderScorecard() {
  const m = getMatch();
  let html = `<div style="margin-bottom:10px;"><b>${m.tournament}</b> — ${m.name}<br/><span class="muted">${m.result || "Match In Progress"}</span></div>`;
  m.innings.forEach((inn, idx) => {
    const s = computeInnings(m, idx);
    if (idx === 1 && inn.events.length === 0) return;
    html += `<h4 style="margin:10px 0 6px;color:var(--primary);">${s.teamName} — ${s.runs}/${s.wickets} (${s.oversStr} ov)</h4>`;
    html += `<table><tr><th>Batter</th><th class="num">R</th><th class="num">B</th><th class="num">4s</th><th class="num">6s</th><th class="num">SR</th></tr>`;
    Object.values(s.batters).forEach(b => {
      const sr = b.b > 0 ? ((b.r / b.b) * 100).toFixed(1) : "0.0";
      html += `<tr><td><b>${b.name}</b><div class="muted" style="font-size:10px;">${b.out || "not out"}</div></td><td class="num">${b.r}</td><td class="num">${b.b}</td><td class="num">${b.f4}</td><td class="num">${b.f6}</td><td class="num">${sr}</td></tr>`;
    });
    html += `</table><div class="muted" style="margin:6px 0;">Extras: ${s.extras} (Wd ${s.wides}, Nb ${s.noBalls}, B ${s.byes}, Lb ${s.legByes}, Pen ${s.penalties})</div>`;
    html += `<table><tr><th>Bowler</th><th class="num">O</th><th class="num">R</th><th class="num">W</th><th class="num">Econ</th></tr>`;
    Object.values(s.bowlers).forEach(bw => {
      const ec = bw.o > 0 ? (bw.r / (bw.o / 6)).toFixed(2) : "0.00";
      html += `<tr><td>${bw.name}</td><td class="num">${formatOvers(bw.o)}</td><td class="num">${bw.r}</td><td class="num">${bw.w}</td><td class="num">${ec}</td></tr>`;
    });
    html += `</table>`;
  });
  document.getElementById("scorecardContent").innerHTML = html;
}

function renderLists() {
  const mkItem = m => {
    const s = computeInnings(m, m.inningsIndex);
    return `<div class="list-item" onclick="openMatch('${m.id}')" style="cursor:pointer;">
      <div>
        <div style="font-weight:800;">${m.teams[0].name} vs ${m.teams[1].name}</div>
        <div class="muted">${m.tournament} • ${s.runs}/${s.wickets} (${s.oversStr})</div>
      </div>
      <span class="tag ${m.status === "COMPLETED" ? "done" : "live"}">${m.status}</span>
    </div>`;
  };
  document.getElementById("homeMatchCount").textContent = state.matches.length;
  document.getElementById("homeMatchList").innerHTML = state.matches.slice(0, 4).map(mkItem).join("");
  document.getElementById("historyList").innerHTML = state.matches.map(mkItem).join("");
}

function renderCommentary() {
  const m = getMatch();
  document.getElementById("commFeed").innerHTML = m.commentary.length
    ? m.commentary.map(c => `<div class="comm-item ${c.type}"><div class="comm-meta">${c.overLabel || "LIVE"} • ${c.time}</div>${c.text}</div>`).join("")
    : `<div class="muted">No commentary yet. Score a ball or write custom commentary above.</div>`;
}

function renderAll() {
  const m = getMatch();
  document.getElementById("pillMode").textContent = state.mode.toUpperCase();
  if (hasBridge()) {
    const bat = window.NovaBridge.getBatteryLevel();
    if (bat >= 0) document.getElementById("pillBat").textContent = "BAT " + bat + "%";
    document.getElementById("lblLocalIp").textContent = window.NovaBridge.getLocalIp();
    document.getElementById("pillNet").textContent = window.NovaBridge.isNetworkConnected() ? "ONLINE" : "OFFLINE READY";
  } else {
    document.getElementById("lblLocalIp").textContent = "Web / Emulator";
  }
  document.getElementById("lblRoomId").textContent = state.roomId;
  document.getElementById("lblPairPin").textContent = state.pin;
  document.getElementById("scoringContext").textContent = (m.inningsIndex === 0 ? "1st Innings" : "2nd Innings") + " • " + m.oversLimit + " Ov";
  const lblOv = document.getElementById("lblOversLimit");
  if (lblOv) lblOv.textContent = m.oversLimit + " OV";
  const inMan = document.getElementById("inManualOvers");
  if (inMan) inMan.value = m.oversLimit;
  document.getElementById("selTheme").value = state.theme;
  const resCard = document.getElementById("matchResultCard");
  if (m.status === "COMPLETED") {
    resCard.style.display = "block";
    document.getElementById("matchResultText").textContent = "RESULT: " + m.result;
  } else {
    resCard.style.display = "none";
  }
  renderScoreboardOnly();
  populatePlayerSelectors(m);
  renderScorecard();
  renderLists();
  renderCommentary();
}

function nav(screen) {
  if (screen !== "studio" && camStream) stopCamera();
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById("screen-" + screen).classList.add("active");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === screen));
  renderAll();
}

function adjustOvers(delta) {
  const m = getMatch();
  m.oversLimit = Math.max(1, Math.min(100, m.oversLimit + delta));
  if (m.status === "COMPLETED") { m.status = "LIVE"; m.result = ""; }
  saveState();
  renderAll();
  toast("Match overs: " + m.oversLimit);
}

function setManualOvers() {
  const val = parseInt(document.getElementById("inManualOvers").value, 10);
  if (isNaN(val) || val < 1 || val > 100) { toast("Enter overs between 1 and 100"); return; }
  const m = getMatch();
  m.oversLimit = val;
  if (m.status === "COMPLETED") { m.status = "LIVE"; m.result = ""; }
  saveState();
  renderAll();
  toast("Match overs set to " + val);
}

function openMatch(id) { state.currentMatchId = id; saveState(); nav("scoring"); }
function setMode(mode) { state.mode = mode; saveState(); renderAll(); toast("Mode: " + mode.toUpperCase()); }
function changeTheme(t) { state.theme = t; saveState(); renderScoreboardOnly(); }
function onFormatChange() {
  const v = document.getElementById("inFormat").value;
  if (v !== "custom") document.getElementById("inOvers").value = v;
}

function startNewMatch() {
  const t1 = document.getElementById("inTeam1").value.trim() || "TEAM 1";
  const t2 = document.getElementById("inTeam2").value.trim() || "TEAM 2";
  const parseList = (str, fallbackPrefix) => {
    const arr = str.split(",").map(s => s.trim()).filter(Boolean);
    return arr.length >= 2 ? arr : [fallbackPrefix + " 1", fallbackPrefix + " 2", fallbackPrefix + " 3", fallbackPrefix + " 4"];
  };
  const m = buildMatchObject({
    tournament: document.getElementById("inTournament").value.trim() || "Local Tournament",
    name: document.getElementById("inMatchName").value.trim() || "Match",
    team1: t1, team2: t2,
    color1: document.getElementById("inColor1").value,
    color2: document.getElementById("inColor2").value,
    overs: document.getElementById("inOvers").value,
    playersCount: document.getElementById("inPlayersCount").value,
    toss: parseInt(document.getElementById("inToss").value, 10),
    batFirst: parseInt(document.getElementById("inBatFirst").value, 10),
    t1Players: parseList(document.getElementById("inT1Players").value, "P1"),
    t2Players: parseList(document.getElementById("inT2Players").value, "P2")
  });
  state.matches.unshift(m);
  state.currentMatchId = m.id;
  saveState();
  toast("Match Created!");
  nav("scoring");
}

function sendManualComm() {
  const txt = document.getElementById("inManualComm").value.trim();
  if (!txt) return;
  addCommentary(txt, "normal", "LIVE");
  document.getElementById("inManualComm").value = "";
  saveState();
  renderCommentary();
}

function saveSettings() {
  state.settings.lang = document.getElementById("ttsLang").value;
  state.settings.auto = document.getElementById("ttsAuto").value;
  state.settings.rate = document.getElementById("ttsRate").value;
  state.settings.pitch = document.getElementById("ttsPitch").value;
  const pEl = document.getElementById("commPersona");
  if (pEl) state.settings.persona = pEl.value;
  const kEl = document.getElementById("inGeminiKey");
  if (kEl) state.settings.geminiKey = kEl.value.trim();
  saveState();
}

function toggleKeepAwake() {
  state.settings.keepAwake = !state.settings.keepAwake;
  if (hasBridge()) window.NovaBridge.setKeepScreenOn(state.settings.keepAwake);
  toast("Keep Screen On: " + (state.settings.keepAwake ? "ON" : "OFF"));
}

function toggleLandscape() {
  state.settings.landscape = !state.settings.landscape;
  if (hasBridge()) window.NovaBridge.setLandscape(state.settings.landscape);
  toast("Orientation: " + (state.settings.landscape ? "Landscape" : "Auto"));
}

// Native Android Camera Preview
function startCamera() {
  const box = document.getElementById("camBox");
  if (hasBridge() && typeof window.NovaBridge.startNativeCamera === "function") {
    camStream = true;
    document.body.classList.add("cam-active");
    if (box) box.classList.add("live-native");
    document.getElementById("camBadge").textContent = camFacing === "user" ? "FRONT CAM" : "LIVE CAM";
    window.NovaBridge.startNativeCamera(camFacing === "user");
  } else {
    toast("Native camera requires the Android app");
  }
}
function stopCamera() {
  const box = document.getElementById("camBox");
  camStream = null;
  document.body.classList.remove("cam-active");
  if (box) box.classList.remove("live-native");
  document.getElementById("camBadge").textContent = "PREVIEW";
  if (hasBridge() && typeof window.NovaBridge.stopNativeCamera === "function") {
    window.NovaBridge.stopNativeCamera();
  }
}
function switchCamera() {
  camFacing = camFacing === "environment" ? "user" : "environment";
  startCamera();
}

function onStreamPlatformChange() {
  const p = document.getElementById("streamPlatform").value;
  const url = document.getElementById("streamUrl");
  if (p === "youtube") url.value = "rtmps://a.rtmps.youtube.com/live2";
  else if (p === "facebook") url.value = "rtmps://live-api-s.facebook.com:443/rtmp/";
}

function saveStreamConfig() {
  state.stream = {
    platform: document.getElementById("streamPlatform").value,
    url: document.getElementById("streamUrl").value.trim(),
    key: document.getElementById("streamKey").value.trim(),
    res: document.getElementById("streamRes").value,
    fps: document.getElementById("streamFps").value,
    bitrate: document.getElementById("streamBitrate").value
  };
  saveState();
  toast("Stream configuration saved locally");
}

function regenerateRoom() {
  state.roomId = "NOVA-" + Math.floor(1000 + Math.random() * 9000);
  state.pin = String(Math.floor(1000 + Math.random() * 9000));
  saveState();
  renderAll();
}

function exportMatchJson() {
  const data = JSON.stringify(getMatch(), null, 2);
  if (hasBridge()) window.NovaBridge.shareText("NOVA Match JSON", data);
  else alert(data.slice(0, 250) + "...");
}

function toggleImportBox() {
  const b = document.getElementById("importBox");
  b.style.display = b.style.display === "none" ? "block" : "none";
}

function importMatchJson() {
  try {
    const obj = JSON.parse(document.getElementById("inImportJson").value);
    if (!obj.teams || !obj.innings) throw new Error("Invalid");
    obj.id = "M" + Date.now();
    state.matches.unshift(obj);
    state.currentMatchId = obj.id;
    saveState();
    toggleImportBox();
    toast("Match imported!");
    nav("scoring");
  } catch (e) {
    toast("Invalid match JSON");
  }
}

function exportCsv() {
  const m = getMatch();
  const s = computeInnings(m, m.inningsIndex);
  let csv = "Batter,Runs,Balls,4s,6s,Status\n";
  Object.values(s.batters).forEach(b => {
    csv += `"${b.name}",${b.r},${b.b},${b.f4},${b.f6},"${b.out || "not out"}"\n`;
  });
  if (hasBridge()) window.NovaBridge.shareText(m.name + " CSV", csv);
  else toast("CSV ready");
}

function shareSummary() {
  const m = getMatch();
  const s = computeInnings(m, m.inningsIndex);
  const txt = `${m.tournament} - ${m.name}\n${s.teamName}: ${s.runs}/${s.wickets} (${s.oversStr} ov) CRR: ${s.crr}\n${m.result || "LIVE on NOVA Cricket Live Studio"}`;
  if (hasBridge()) window.NovaBridge.shareText("Match Scorecard", txt);
  else toast(txt);
}

loadState();
renderAll();
