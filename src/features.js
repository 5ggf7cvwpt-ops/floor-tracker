/* ═══════════════ Features: floor state, alerts, watchlist, rare events, votes, summary, Record ═══════════════ */
const X = { uc: [], ucPending: null, clotureFiled: [], clotureInvoked: [], pcOrders: [], amendments: new Map(), lastAmend: null, rare: [], legDay: null, pid: null };
let CUR_PID = null;

/* ── extra detectors (run inside feedFloor; handled in onFeatureEvent) ── */
const RARE = [
  { id: "pointorder", re: /I (?:MAKE|RAISE) (?:A|THE) POINT OF ORDER/g, title: "Point of order raised", note: "Point of order" },
  { id: "ruling", re: /THE POINT OF ORDER IS (?:NOT )?(?:SUSTAINED|WELL TAKEN)/g, title: "Ruling on a point of order", note: "Ruling on a point of order" },
  { id: "appeal", re: /APPEALS? (?:FROM )?THE (?:RULING|DECISION) OF THE CHAIR/g, title: "Appeal from the ruling of the chair", note: "Appeal from the ruling of the chair" },
  { id: "appealq", re: /SHALL THE DECISION OF THE CHAIR STAND/g, title: "Vote on an appeal", note: "The question on an appeal" },
  { id: "tableappeal", re: /TABLE THE APPEAL/g, title: "Motion to table an appeal", note: "Motion to table" },
  { id: "rule19", re: /TAKE (?:HIS|HER|THEIR) SEAT|CALLED TO ORDER|TRANSGRESSED THE RULES|RULE (?:XIX|19)\b/g, title: "Rule XIX call to order", note: "Rule XIX call to order" },
  { id: "proceedorder", re: /PROCEED IN ORDER/g, title: "Motion to proceed in order", note: "Proceeding in order" },
  { id: "suspend", re: /MOVE TO SUSPEND|NOTICE IN WRITING/g, title: "Motion to suspend the rules", note: "Motion to suspend the rules" },
  { id: "closed", re: /DOORS BE CLOSED|CLOSED SESSION|GALLERIES BE CLEARED/g, title: "Closed session", note: "Closed session" },
  { id: "attendance", re: /SERGEANT AT ARMS (?:BE )?(?:INSTRUCTED|DIRECTED)|INSTRUCT THE SERGEANT AT ARMS|ATTENDANCE OF ABSENT SENATORS/g, title: "Compelling attendance", note: "Compelling attendance" },
  { id: "privilege", re: /QUESTION OF (?:PERSONAL )?PRIVILEGE/g, title: "Question of privilege", text: "A question affecting the rights of the Senate or of a Senator. It takes precedence over most other business." },
  { id: "submitted", re: /SUBMIT(?:S|TED)? THE QUESTION TO THE SENATE|CONSTITUTIONAL POINT OF ORDER/g, title: "Question submitted to the Senate", gloss: "Submitted question" },
  { id: "tie", re: /EQUALLY DIVIDED|THE VICE PRESIDENT VOTES/g, title: "Tie vote", text: "When the Senate is equally divided, the Vice President may cast the deciding vote (Constitution, Art. I, §3).", prec: [["2025", "vote-a-rama"]] },
  { id: "noquorum", re: /(?:A )?QUORUM IS NOT PRESENT/g, title: "No quorum present", text: "Without a quorum the Senate can do little beyond adjourning or acting to secure the attendance of absent Senators (Rule VI).", prec: [["1988", "arrests"]] },
  { id: "reconsider", re: /ENTER(?:ED|S)? (?:A )?MOTION TO RECONSIDER/g, title: "Motion to reconsider entered", note: "Motion to reconsider" }
];
DETECT.push(
  ["x_ucreq", /I ASK UNANIMOUS CONSENT (?:THAT )?((?:[^.]|(?<=\b[A-Z])\.){10,900}?)\.(?=\s|$)/g],
  ["x_ucgrant", /WITHOUT OBJECTION|IS SO ORDERED/g],
  ["x_ucobj", /OBJECTION IS HEARD|\bI OBJECT\b/g],
  ["x_cloturefile", /SEND A CLOTURE MOTION TO THE DESK|CLOTURE MOTION AT THE DESK/g],
  ["x_pcexpire", /POST-?CLOTURE TIME (?:BE |ON (?:THE )?[A-Z .,'-]{3,80}? )?(?:EXPIRED|EXPIRE|YIELDED BACK)(?: AT ([0-9:]+ ?[AP]\.? ?M\.?))?/g],
  ["x_amend", /(CALLS? UP|PROPOSES?|WITHDRAWS?|SET ASIDE)? ?(?:MY |HIS |HER |THE PENDING )?AMENDMENT (?:NO\.|NUMBER|NUMBERED) ?(\d{2,5})/g],
  ["x_amendres", /AMENDMENT (?:NO\.|NUMBER|NUMBERED)? ?(\d{2,5})?(?:,? AS (?:MODIFIED|AMENDED),?)? (?:IS|WAS) (NOT )?(AGREED TO|ADOPTED|WITHDRAWN|TABLED|REJECTED)/g],
  ["x_prayer", /THE CHAPLAIN:|LET US PRAY/g],
  ...RARE.map(r => ["r_" + r.id, r.re])
);
const RARE_BY = Object.fromEntries(RARE.map(r => [r.id, r]));

function onFeatureEvent(type, m, t) {
  const live = F.loadedInitial, pid = X.pid;
  switch (type) {
    case "x_ucreq": X.ucPending = { text: m[1], t, pid }; break;
    case "x_ucgrant": if (X.ucPending && t - X.ucPending.t < 240) { const u = Object.assign(X.ucPending, { ok: true }); X.uc.push(u); X.ucPending = null; if (live) fireAlert("uc", "Consent order entered", tidy(u.text).slice(0, 180), { pid: u.pid }); } break;
    case "x_ucobj": if (X.ucPending && t - X.ucPending.t < 240) { X.uc.push(Object.assign(X.ucPending, { ok: false })); X.ucPending = null; } break;
    case "x_cloturefile": X.clotureFileCtx = t; break;
    case "x_pcexpire": X.pcOrders.push({ t, at: m[1] ? m[1].replace(/\s/g, "").toLowerCase() : "", pid }); break;
    case "x_amend": {
      const no = m[2]; if (!no || +no < 10) break;
      const a = X.amendments.get(no) || { no, status: "Mentioned", t, pid }; const v = (m[1] || "").trim();
      if (/CALL|PROPOS/.test(v)) a.status = "Pending"; else if (/WITHDRAW/.test(v)) a.status = "Withdrawn"; else if (/SET ASIDE/.test(v)) a.status = "Set aside";
      a.last = t; X.amendments.set(no, a); X.lastAmend = no; break;
    }
    case "x_amendres": {
      const no = m[1] || X.lastAmend; if (!no) break;
      const a = X.amendments.get(no) || { no, t, pid }; a.status = (m[2] ? "Not " : "") + m[3].toLowerCase().replace(/^./, c => c.toUpperCase()); a.last = t; X.amendments.set(no, a); break;
    }
    case "x_prayer": if (X.legDay == null && t < 7200) X.legDay = { t, pid }; break;
    default:
      if (type.startsWith("r_")) {
        const r = RARE_BY[type.slice(2)]; const prev = X.rare[X.rare.length - 1];
        if (prev && prev.id === r.id && t - prev.t < 120) break;   // the same event echoed in the next caption window
        const ev = { id: r.id, title: r.title, t, pid, snip: m[0] }; X.rare.push(ev);
        if (live) showRare(ev);
      }
  }
}
function featureAfter(type, m, t) {
  const live = F.loadedInitial;
  if (type === "clotureRead") {
    const filed = X.clotureFileCtx != null && t - X.clotureFileCtx < 300;
    if (filed) { X.clotureFiled.push({ subj: tidy(m[1]), t, pid: X.pid }); X.clotureFileCtx = null; if (live) fireAlert("cloture", "Cloture filed", tidy(m[1]), { pid: X.pid }); }
  }
  if (type === "callroll" && FS.roll && live) fireAlert("roll", "Roll call vote", FS.roll.q || FS.q || "A roll call vote has begun.", { pid: X.pid });
  if (type === "outcome" && FS.result) {
    const h = FS.lastHist; const subj = (h && h.q) || FS.q || "";
    const fromVote = h && !h.counted && t - h.t < 7200;
    if (/Cloture invoked/.test(FS.result.label) || (fromVote && /^Agreed to/.test(FS.result.label) && /^Cloture on/.test(subj))) {
      const sj = subj.replace(/^Cloture on /, "");
      if (!X.clotureInvoked.some(c => c.subj === sj && Math.abs(c.t - t) < 900)) X.clotureInvoked.push({ subj: sj, t, pid: X.pid, at: streamStartMs ? streamStartMs + t * 1000 : Date.now() });
    }
    if (h) h.counted = true;
    if (live) fireAlert("result", FS.result.label + (FS.result.tally ? ", " + FS.result.tally : ""), subj, { pid: X.pid });
  }
}
function postClotureHours(subj) {
  const s = subj.toLowerCase();
  if (/nomination/.test(s) || /to be /.test(s)) return /circuit|court of appeals for the (?!veterans|armed)|supreme court|secretary of (?!the (?:army|navy|air force))|attorney general|director of national intelligence/.test(s) ? 30 : 2;
  return 30;
}

/* ── watchlist ── */
let WATCH = new Set(store.get("sfl:watch", []));
const MENTIONS = new Map();   // "b:hr1830" | "c:968" | "s:S001234" → Set of paragraph ids ("log" for the floor log)
function saveWatch() { store.set("sfl:watch", [...WATCH]); }
function isWatched(k) { return WATCH.has(k); }
function watchBtn(k) { return `<button data-watch="${k}">${WATCH.has(k) ? "★ Watching" : "☆ Watch"}</button>`; }
function noteMention(k, pid) {
  if (pid == null) return;
  if (!MENTIONS.has(k)) MENTIONS.set(k, new Set());
  const set = MENTIONS.get(k); if (set.has(pid)) return; set.add(pid);
  if (WATCH.has(k) && F.loadedInitial) fireAlert("watch", "Watchlist: " + watchLabel(k), pid === "log" ? "New entry in the floor log" : "Mentioned on the floor", { pid: pid === "log" ? null : pid });
}
function watchLabel(k) {
  const [kind, id] = [k[0], k.slice(2)];
  if (kind === "b") return billLabel(id);
  if (kind === "c") { const n = NOM_BY_CAL.get(id); const nm = n && /^([^,]+),/.exec(n.text); return nm ? nm[1] : "Executive Calendar No. " + id; }
  if (kind === "s") { const s = SEN.find(x => x.id === id); return s ? "Sen. " + senName(s) : id; }
  return k;
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-watch]"); if (!b) return;
  const k = b.dataset.watch; WATCH.has(k) ? WATCH.delete(k) : WATCH.add(k); saveWatch();
  b.textContent = WATCH.has(k) ? "★ Watching" : "☆ Watch";
  rerenderAll(); renderFloor(); refreshLive(true);
});

/* ── alerts ── */
const ALERT_KINDS = [["roll", "Roll call votes begin"], ["result", "Results announced"], ["cloture", "Cloture filed"], ["watch", "Watchlist mentions"], ["rare", "Rare procedural events"], ["uc", "Consent orders entered"]];
let ALERTS = Object.assign({ roll: true, result: true, cloture: true, watch: true, rare: true, uc: false, sound: true, desktop: false }, store.get("sfl:alerts", {}));
let titleFlash = 0; const baseTitle = document.title;
function chime() {
  try {
    const ac = chime.ac || (chime.ac = new (window.AudioContext || window.webkitAudioContext)());
    [[659.3, 0], [880, .16]].forEach(([f, d]) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.type = "sine"; g.gain.setValueAtTime(0, ac.currentTime + d); g.gain.linearRampToValueAtTime(.18, ac.currentTime + d + .02); g.gain.exponentialRampToValueAtTime(.0001, ac.currentTime + d + .5); o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + .55); });
  } catch {}
}
function fireAlert(kind, title, body, opts = {}) {
  if (!F.loadedInitial || !ALERTS[kind]) return;
  toast({ title, body, pid: opts.pid, html: opts.html, kind });
  if (ALERTS.sound) chime();
  if (document.hidden) { clearInterval(titleFlash); let on = false; titleFlash = setInterval(() => { document.title = (on = !on) ? "● " + title : baseTitle; }, 1000); }
  if (ALERTS.desktop && "Notification" in window && Notification.permission === "granted") { try { const n = new Notification(title, { body: body || "", tag: "sfl-" + kind }); n.onclick = () => { window.focus(); if (opts.pid != null) jumpToPara(opts.pid); }; } catch {} }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { clearInterval(titleFlash); document.title = baseTitle; } });
function toastHost() { let h = $("toasts"); if (!h) { h = document.createElement("div"); h.id = "toasts"; h.setAttribute("aria-live", "polite"); document.body.appendChild(h); } return h; }
function toast({ title, body, pid, html, kind }) {
  const el = document.createElement("div"); el.className = "toast" + (kind === "rare" ? " rare" : "");
  el.innerHTML = `<button class="tx-x" aria-label="Dismiss">×</button><div class="tt">${esc(title)}</div>${body ? `<div class="tb">${esc(body)}</div>` : ""}${html || ""}<div class="ta">${pid != null ? `<button class="linkbtn" data-jump-para="${pid}">Show in transcript</button>` : ""}</div>`;
  el.querySelector(".tx-x").onclick = () => el.remove();
  toastHost().prepend(el);
  const host = toastHost(); while (host.children.length > 3) host.lastChild.remove();
  setTimeout(() => el.classList.add("out"), kind === "rare" ? 30000 : 12000); setTimeout(() => el.remove(), kind === "rare" ? 30800 : 12800);
}
function rareCard(ev) {
  const r = RARE_BY[ev.id]; const n = r.note ? NOTES.find(x => x.title === r.note) : null;
  const g = r.gloss ? GLOSS.find(x => x.t === r.gloss) : null;
  const text = r.text || (n && n.text) || (g && g.d) || "";
  const cases = n ? n.cases : (r.prec || []).map(([y, t]) => C(y, t)).filter(i => i >= 0);
  return { text, html: `${cases.length ? `<div class="tc">${caseButtons(cases.slice(0, 1))}</div>` : ""}` };
}
function showRare(ev) { const c = rareCard(ev); fireAlert("rare", ev.title, c.text, { pid: ev.pid, html: c.html }); }
function renderAlertsPanel() {
  const p = $("alertPanel");
  p.innerHTML = `<h4>Alert me when…</h4>${ALERT_KINDS.map(([k, l]) => `<label class="toggle"><input type="checkbox" data-alert="${k}"${ALERTS[k] ? " checked" : ""}> ${l}</label>`).join("")}
  <hr><label class="toggle"><input type="checkbox" data-alert="sound"${ALERTS.sound ? " checked" : ""}> Play a chime</label>
  <label class="toggle"><input type="checkbox" data-alert="desktop"${ALERTS.desktop ? " checked" : ""}> Desktop notifications</label>
  <p class="small" id="notifState"></p><button class="btn small" id="alertTest">Test alert</button>`;
  const st = $("notifState");
  st.textContent = !("Notification" in window) ? "This browser has no desktop notifications." : Notification.permission === "denied" ? "Desktop notifications are blocked for this page in your browser settings." : "";
  p.querySelectorAll("[data-alert]").forEach(cb => cb.onchange = async () => {
    ALERTS[cb.dataset.alert] = cb.checked;
    if (cb.dataset.alert === "desktop" && cb.checked && "Notification" in window && Notification.permission === "default") {
      const r = await Notification.requestPermission(); if (r !== "granted") { ALERTS.desktop = false; cb.checked = false; st.textContent = "Permission was not granted; alerts still show on the page."; }
    }
    store.set("sfl:alerts", ALERTS);
  });
  $("alertTest").onclick = () => { const was = F.loadedInitial; F.loadedInitial = true; fireAlert(ALERT_KINDS.find(([k]) => ALERTS[k]) ? ALERT_KINDS.find(([k]) => ALERTS[k])[0] : "result", "Test alert", "Alerts will look like this."); F.loadedInitial = was; };
}

/* ── Floor State tab ── */
const fmtT = t => streamStartMs ? fmtClock(streamStartMs + t * 1000) : fmtElapsed(t);
const jumpBtn = pid => pid != null ? `<button class="jumpbtn" data-jump-para="${pid}">↗</button>` : "";
function renderState() {
  const el = document.querySelector('[data-pane="state"]');
  const now = Date.now();
  const inv = X.clotureInvoked.map(c => {
    const hrs = postClotureHours(c.subj); const end = c.at + hrs * 3600e3; const order = X.pcOrders.find(o => o.t > (c.at - (streamStartMs || 0)) / 1000 - 60);
    const left = end - now;
    return `<li class="entry"><div class="row"><span class="tag yes">Invoked ${fmtClock(c.at)}</span>${jumpBtn(c.pid)}</div><div>${esc(c.subj)}</div>
      <div class="small">Post-cloture time: up to ${hrs} hour${hrs > 1 ? "s" : ""} (${hrs === 2 ? "2019 precedent for district judges and most sub-cabinet nominations" : "Rule XXII"}) · ${left > 0 ? `about ${fmtElapsed(left / 1000)} left if fully used, ending near ${fmtClock(end)}` : "time would have run by now"}${order ? ` · a consent order set it to expire${order.at ? " at " + esc(order.at) : ""}` : ""}. Time yielded back or set by consent usually ends it sooner.</div></li>`;
  }).join("");
  const filed = X.clotureFiled.map(c => `<li class="entry"><div class="row"><span class="tag">Filed ${fmtT(c.t)}</span>${jumpBtn(c.pid)}</div><div>${esc(c.subj)}</div><div class="small">Ripens one hour after the Senate convenes on the second day of session after filing, unless a consent order sets the vote.</div></li>`).join("");
  const ucs = X.uc.slice().reverse().map(u => `<li class="entry"><div class="row"><span class="tag ${u.ok ? "yes" : "red"}">${u.ok ? "Entered" : "Objection"} ${fmtT(u.t)}</span>${jumpBtn(u.pid)}</div><div>${annotate(tidy("I ask unanimous consent that " + u.text) + ".", false)}</div></li>`).join("");
  const amends = [...X.amendments.values()].sort((a, b) => b.last - a.last).map(a => `<li class="entry"><div class="row"><b>Amendment No. ${a.no}</b><span class="tag">${esc(a.status)}</span><span class="small">${fmtT(a.last)}</span>${jumpBtn(a.pid)}</div></li>`).join("");
  const rare = X.rare.slice().reverse().map(r => `<li class="entry"><div class="row"><span class="tag red">${esc(r.title)}</span><span class="small">${fmtT(r.t)}</span>${jumpBtn(r.pid)}</div><div class="small">${esc(tidy(r.snip))}</div></li>`).join("");
  const calUC = [...EXEC.uc.map(u => ({ head: u.head, text: u.text })), ...COB.uc.map(u => ({ head: u.head, text: u.text }))];
  el.innerHTML = `<h2>Floor State</h2><p class="sub">The procedural situation as of ${fmtClock(now)} ET, worked out from the captions and today's calendars.</p>
  <dl class="statebox"><dt>Before the Senate</dt><dd>${esc(FS.item || "—")}</dd><dt>Question</dt><dd>${esc(FS.result ? FS.result.label + (FS.result.tally ? ", " + FS.result.tally : "") : FS.q || "—")}</dd><dt>Status</dt><dd>${esc(FS.state || "In session")}${FS.roll ? " · roll call open" : ""}</dd>
  <dt>Legislative day</dt><dd>${X.legDay ? `New legislative day: the session opened with the Chaplain's prayer, which follows an adjournment (a recess continues the same legislative day). ${jumpBtn(X.legDay.pid)}` : "Not determined from the captions yet."}</dd></dl>
  <h3>Cloture · post-cloture time</h3><ul class="list">${inv || '<li class="small">No cloture invoked yet today.</li>'}</ul>
  <h3>Cloture motions filed today</h3><ul class="list">${filed || '<li class="small">None heard in the captions.</li>'}</ul>
  <h3>Consent requests today · ${X.uc.length}</h3><ul class="list">${ucs || '<li class="small">None yet.</li>'}</ul>
  <h3>Amendments</h3><ul class="list">${amends || '<li class="small">No amendments called up or disposed of today.</li>'}</ul>
  <h3>Notable procedural events</h3><ul class="list">${rare || '<li class="small">None today. Points of order, appeals, Rule XIX calls to order, tie votes and similar events appear here and as alerts.</li>'}</ul>
  <h3>Consent agreements in force (today's calendars)</h3>${calUC.map(u => `<div class="uc"><b>${annotate(u.head, false, false, true)}</b><p>${annotate(u.text, false, false, true)}</p></div>`).join("")}`;
}

/* ── Votes tab ── */
function rollStats(votes) {
  const p = { R: { y: 0, n: 0 }, D: { y: 0, n: 0 }, I: { y: 0, n: 0 } };
  votes.forEach((v, id) => { const s = SEN.find(x => x.id === id); if (s && p[s.p]) p[s.p][v ? "y" : "n"]++; });
  const maj = k => p[k].y + p[k].n ? (p[k].y >= p[k].n) : null;
  const cross = []; votes.forEach((v, id) => { const s = SEN.find(x => x.id === id); if (!s) return; const mj = maj(s.p === "I" ? "D" : s.p); if (mj != null && v !== mj && s.p !== "I") cross.push([s, v]); });
  return { p, cross };
}
function hemicycle(votes) {
  const order = SEN.slice().sort((a, b) => ({ D: 0, I: 1, R: 2 }[a.p] - { D: 0, I: 1, R: 2 }[b.p]) || strip(a.last).localeCompare(strip(b.last)));
  const rows = [16, 22, 28, 34], radii = [70, 100, 130, 160]; const seats = [];
  rows.forEach((n, ri) => { for (let i = 0; i < n; i++) seats.push({ a: Math.PI - (Math.PI * (i + .5)) / n, r: radii[ri] }); });
  seats.sort((s1, s2) => s2.a - s1.a || s1.r - s2.r);
  const dots = order.map((s, i) => { const st = seats[i]; const x = 200 + st.r * Math.cos(st.a), y = 185 - st.r * Math.sin(st.a); const v = votes.get(s.id);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.6" class="seat ${v === true ? "y" : v === false ? "n" : "u"} p${s.p}" data-open-sen="${s.id}"><title>${esc(senName(s))} (${esc(senAff(s))}): ${v === true ? "aye" : v === false ? "no" : "not recorded"}</title></circle>`; }).join("");
  return `<svg class="hemi" viewBox="0 0 400 200" role="img" aria-label="Schematic chamber: each dot is a Senator, Democrats and independents on the left, Republicans on the right">${dots}<text x="200" y="196" text-anchor="middle" class="hemi-l">Schematic, not desk assignments · D/I left · R right</text></svg>`;
}
function renderVotes() {
  const el = document.querySelector('[data-pane="votes"]');
  const all = FS.history.slice(); if (FS.roll) all.push({ q: FS.roll.q || FS.q || "Roll call in progress", t: FS.roll.started, votes: FS.roll.votes, nv: FS.roll.nv, open: true });
  const fl = (lastFloor ? lastFloor.rows : []).map(r => /^(.*?),?\s*(\d{1,3})\s*-\s*(\d{1,3})\s*:\s*(.*)$/.exec(r.text)).filter(Boolean);
  el.innerHTML = `<h2>Votes</h2><p class="sub">Roll calls today, counted from the clerk's calls and recaps in the captions. Official tallies come from the chair or the Press Gallery log.</p>
  ${fl.length ? `<h3>Official results (Press Gallery)</h3><ul class="list">${fl.map(m => `<li class="entry"><div class="row"><span class="tag ${/not|rejected|failed/i.test(m[1]) ? "red" : "yes"}">${esc(m[1])}</span><b class="num">${m[2]}–${m[3]}</b></div><div>${annotate(m[4], false)}</div></li>`).join("")}</ul>` : ""}
  <h3>Roll calls in the captions · ${all.length}</h3>
  ${all.length ? all.slice().reverse().map((h, i) => {
    const y = [...h.votes.values()].filter(Boolean).length, n = h.votes.size - y; const { p, cross } = rollStats(h.votes);
    return `<details class="vote"${i === 0 ? " open" : ""}><summary><span class="small">${fmtT(h.t)}</span> <b>${esc(h.q)}</b> <span class="tag ${h.open ? "navy" : h.result && /^Not|Rejected/.test(h.result) ? "red" : "yes"}">${h.open ? "Open" : esc(h.result || "Closed")}</span></summary>
      <div class="vrow"><div><div class="tally2"><span class="y">${y}</span> yea · <span class="n">${n}</span> nay${h.nv && h.nv.size ? ` · ${h.nv.size} absent` : ""}${h.tally ? ` <span class="small">· chair announced ${esc(h.tally)}</span>` : ""}</div>
      <table class="ptab"><thead><tr><th></th><th>Yea</th><th>Nay</th></tr></thead><tbody>${["R", "D", "I"].map(k => `<tr><th>${{ R: "Republicans", D: "Democrats", I: "Independents" }[k]}</th><td>${p[k].y}</td><td>${p[k].n}</td></tr>`).join("")}</tbody></table>
      ${cross.length ? `<div class="small">Voted against their party's majority: ${cross.map(([s, v]) => `<button class="linkbtn" data-open-sen="${s.id}">${esc(s.last)}</button> (${v ? "aye" : "no"})`).join(", ")}</div>` : `<div class="small">No party crossovers recorded.</div>`}
      </div>${hemicycle(h.votes)}</div></details>`; }).join("") : '<p class="small">No roll call votes yet today.</p>'}`;
}

/* ── Summary tab ── */
function summaryData() {
  const rows = lastFloor ? lastFloor.rows.map(r => r.text) : [];
  const votes = rows.filter(t => /\d{1,3}\s*-\s*\d{1,3}\s*:/.test(t));
  const passed = rows.filter(t => !/\d{1,3}\s*-\s*\d{1,3}\s*:/.test(t) && /passed|adopted|agreed to|confirmed|unanimous consent/i.test(t));
  const conv = rows.find(t => /convened/i.test(t)), adj = rows.find(t => /adjourned|recess/i.test(t));
  const speakers = [...SPOKE.entries()].map(([id, set]) => [SEN.find(s => s.id === id), [...set].sort((a, b) => a - b)]).filter(x => x[0]).sort((a, b) => a[1][0] - b[1][0]);
  return { rows, votes, passed, conv, adj, speakers };
}
function renderSummary() {
  const el = document.querySelector('[data-pane="summary"]'); const d = summaryData();
  el.innerHTML = `<h2>Summary of the Day</h2><p class="sub">${esc(day.label)}. Results from the Press Gallery floor log; consent orders, cloture filings and events from the captions (unofficial).</p>
  <div class="tools"><button class="btn small" id="sumTxt">Download .txt</button><button class="btn small" id="sumDoc">Download for Word (.doc)</button></div>
  <dl class="statebox"><dt>Convened</dt><dd>${esc(d.conv || "—")}</dd><dt>Adjourned</dt><dd>${esc(d.adj || "Still in session")}</dd><dt>Roll calls</dt><dd>${d.votes.length} (Press Gallery) · ${FS.history.length} counted in the captions</dd><dt>Consent orders</dt><dd>${X.uc.filter(u => u.ok).length} entered${X.uc.some(u => !u.ok) ? ` · ${X.uc.filter(u => !u.ok).length} objected to` : ""}</dd></dl>
  <h3>Votes</h3><ul class="list">${d.votes.map(t => `<li class="entry">${annotate(t, false)}</li>`).join("") || '<li class="small">None.</li>'}</ul>
  <h3>Passed, adopted or confirmed without a roll call</h3><ul class="list">${d.passed.map(t => `<li class="entry">${annotate(t, false)}</li>`).join("") || '<li class="small">None.</li>'}</ul>
  <h3>Cloture</h3><ul class="list">${X.clotureFiled.map(c => `<li class="entry">Filed ${fmtT(c.t)}: ${esc(c.subj)}</li>`).join("")}${X.clotureInvoked.map(c => `<li class="entry">Invoked ${fmtClock(c.at)}: ${esc(c.subj)}</li>`).join("") || (X.clotureFiled.length ? "" : '<li class="small">None.</li>')}</ul>
  <h3>Notable procedural events</h3><ul class="list">${X.rare.map(r => `<li class="entry">${fmtT(r.t)} · ${esc(r.title)} ${jumpBtn(r.pid)}</li>`).join("") || '<li class="small">None.</li>'}</ul>
  <h3>Senators who spoke · ${d.speakers.length}</h3><ul class="list">${d.speakers.map(([s, ps]) => `<li class="entry"><b>${esc(senName(s))}</b> <span class="small">(${esc(senAff(s))})</span> ${ps.map(pid => `<button class="jumpbtn" data-jump-para="${pid}">${timeLabel(M.paras[pid])}</button>`).join(" ")}</li>`).join("") || '<li class="small">None yet.</li>'}</ul>`;
  $("sumTxt").onclick = () => download(`senate-floor-summary-${day.iso}.txt`, summaryText(d), "text/plain");
  $("sumDoc").onclick = () => download(`senate-floor-summary-${day.iso}.doc`, summaryDoc(d), "application/msword");
}
function summaryText(d) {
  const L = [`SENATE FLOOR SUMMARY · ${day.label}`, "Unofficial. Results: Senate Periodical Press Gallery floor log. Other items: closed captions.", "", `Convened: ${d.conv || "-"}`, `Adjourned: ${d.adj || "still in session"}`, "", "VOTES", ...d.votes.map(t => "  • " + t), "", "PASSED, ADOPTED OR CONFIRMED WITHOUT A ROLL CALL", ...d.passed.map(t => "  • " + t), "", "CLOTURE",
    ...X.clotureFiled.map(c => `  • Filed ${fmtT(c.t)}: ${c.subj}`), ...X.clotureInvoked.map(c => `  • Invoked ${fmtClock(c.at)}: ${c.subj}`), "", "CONSENT REQUESTS",
    ...X.uc.map(u => `  • ${fmtT(u.t)} ${u.ok ? "Entered" : "Objection heard"}: ${tidy(u.text)}`), "", "NOTABLE PROCEDURAL EVENTS", ...X.rare.map(r => `  • ${fmtT(r.t)} ${r.title}`), "", "SENATORS WHO SPOKE",
    ...d.speakers.map(([s, ps]) => `  • ${senName(s)} (${senAff(s)}): ${ps.map(p => timeLabel(M.paras[p])).join(", ")}`)];
  return L.join("\n");
}
function summaryDoc(d) {
  const li = a => a.length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "<p><i>None.</i></p>";
  return `<html><head><meta charset="utf-8"><title>Senate Floor Summary</title><style>body{font-family:'Times New Roman',serif;font-size:12pt}h1{font-size:18pt}h2{font-size:13pt;border-bottom:1px solid #000;margin-top:18pt}</style></head><body>
  <h1>Senate Floor Summary</h1><p><b>${esc(day.label)}</b><br><i>Unofficial. Results from the Senate Periodical Press Gallery floor log; other items from the closed captions of the Senate floor stream.</i></p>
  <p>Convened: ${esc(d.conv || "—")}<br>Adjourned: ${esc(d.adj || "still in session")}</p>
  <h2>Votes</h2>${li(d.votes)}<h2>Passed, adopted or confirmed without a roll call</h2>${li(d.passed)}
  <h2>Cloture</h2>${li([...X.clotureFiled.map(c => `Filed ${fmtT(c.t)}: ${c.subj}`), ...X.clotureInvoked.map(c => `Invoked ${fmtClock(c.at)}: ${c.subj}`)])}
  <h2>Consent requests</h2>${li(X.uc.map(u => `${fmtT(u.t)} ${u.ok ? "Entered" : "Objection heard"}: ${tidy(u.text)}`))}
  <h2>Notable procedural events</h2>${li(X.rare.map(r => `${fmtT(r.t)} ${r.title}`))}
  <h2>Senators who spoke</h2>${li(d.speakers.map(([s, ps]) => `${senName(s)} (${senAff(s)}): ${ps.map(p => timeLabel(M.paras[p])).join(", ")}`))}</body></html>`;
}
function download(name, data, type) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

/* ── Watchlist tab ── */
function renderWatch() {
  const el = document.querySelector('[data-pane="watch"]');
  const items = [...WATCH];
  el.innerHTML = `<h2>Watchlist</h2><p class="sub">Star a measure, nominee or Senator from its hover card (☆ Watch). Watched items are highlighted in the transcript and trigger alerts when they come up.</p>
  ${items.length ? `<ul class="list">${items.map(k => {
    const m = [...(MENTIONS.get(k) || [])]; const paras = m.filter(x => x !== "log").sort((a, b) => a - b);
    const kind = k[0], id = k.slice(2);
    const extra = kind === "b" ? (BILLS[id] ? esc(BILLS[id].la || "") : "Not on today's calendar") : kind === "c" ? (NOM_BY_CAL.get(id) ? esc(NOM_BY_CAL.get(id).text.slice(0, 160)) : "") : (() => { const s = SEN.find(x => x.id === id); return s ? `${esc(s.party)} · ${esc(s.state)}` : ""; })();
    const open = kind === "b" ? `data-open-bill="${id}"` : kind === "c" ? `data-open-nom="${id}"` : `data-open-sen="${id}"`;
    return `<li class="entry"><div class="row"><button class="linkbtn" ${open}>${esc(watchLabel(k))}</button>${watchBtn(k)}</div><div class="small">${extra}</div>
      <div class="acts">${paras.length ? `<span class="small">Mentioned today:</span> ${paras.map(pid => `<button class="jumpbtn" data-jump-para="${pid}">${timeLabel(M.paras[pid])}</button>`).join(" ")}` : '<span class="small">Not mentioned on the floor yet today.</span>'}${m.includes("log") ? ' <span class="tag navy">In the floor log</span>' : ""}</div></li>`; }).join("")}</ul>` : '<p class="small">Nothing watched yet.</p>'}`;
}

/* ── Congressional Record cross-check ── */
const RECORD = { issues: null, arts: {}, texts: {} };
function saveTranscript() {
  if (!day || !M.paras.length) return;
  const paras = M.paras.map(p => [Math.round(p.t), p.who, paraText(p)]).filter(x => x[2]);
  try {
    localStorage.setItem("sfl:tx:" + day.iso, JSON.stringify({ label: day.label, start: streamStartMs, paras }));
    const keys = Object.keys(localStorage).filter(k => k.startsWith("sfl:tx:")).sort(); while (keys.length > 7) localStorage.removeItem(keys.shift());
  } catch {}
}
setInterval(() => { if (!F.saved) saveTranscript(); }, 60000); window.addEventListener("pagehide", () => { if (!F.saved) saveTranscript(); });
// After adjournment the Senate removes the day's caption playlist, so rebuild the day from the copy saved in this browser.
function loadSaved() {
  if (F.saved) return true;
  let iso = day.iso, sv = store.get("sfl:tx:" + iso, null);
  if (!sv) { const keys = Object.keys(localStorage).filter(k => k.startsWith("sfl:tx:")).sort(); if (keys.length) { iso = keys.pop().slice(7); sv = store.get("sfl:tx:" + iso, null); } }
  if (!sv || !sv.paras || !sv.paras.length) return false;
  F.saved = iso; streamStartMs = sv.start || null;
  for (const [t, who, text] of sv.paras) {
    const p = startPara(t, who || ""); const raw = (who ? who + ": " : "") + text;
    M.lines.push({ t, text, para: p.id, _raw: raw }); p.lines.push(M.lines.length - 1); UI.dirty.add(p.id);
    feedFloor(raw, t, p.id);
  }
  if (FS.roll) endRoll(); FS.state = "Adjourned";
  F.loadedInitial = true; loadingNote = "";
  errorNote = `<b>Adjourned.</b> The Senate has taken down the live caption stream; showing the transcript saved in this browser for ${esc(sv.label)}.`;
  setStatus("", "Adjourned · saved transcript"); updateStrip(); flush(true); renderBanner(); offerBookmark();
  return true;
}
function savedTranscript(iso) { if (day && iso === day.iso) return { label: day.label, start: streamStartMs, paras: M.paras.map(p => [p.t, p.who, paraText(p)]) }; return store.get("sfl:tx:" + iso, null); }
async function api(path) {
  const key = apiKey(); if (!key) throw new Error("no key");
  const r = await fetch(`https://api.congress.gov/v3/${path}${path.includes("?") ? "&" : "?"}format=json&api_key=${encodeURIComponent(key)}`);
  if (!r.ok) throw new Error("HTTP " + r.status); return r.json();
}
async function renderRecord() {
  const el = document.querySelector('[data-pane="record"]');
  el.innerHTML = `<h2>Congressional Record</h2><p class="sub">The official Senate text from Congress.gov, published the morning after each day of session. Open an article to read it and see the matching passages of that day's transcript (this page keeps the last seven days of transcripts in your browser).</p>
  <div class="tools"><select id="recIssue" aria-label="Issue"><option>Loading issues…</option></select><input type="search" id="recQ" placeholder="Filter Senate articles"></div><div id="recBody" class="small">Loading…</div>`;
  if (!apiKey()) { $("recBody").innerHTML = "Add a Congress.gov API key in the Bills tab to load the Record."; return; }
  try {
    if (!RECORD.issues) RECORD.issues = (await api("daily-congressional-record?limit=7")).dailyCongressionalRecord || [];
    const sel = $("recIssue"); const saved = new Set(Object.keys(localStorage).filter(k => k.startsWith("sfl:tx:")).map(k => k.slice(7)));
    sel.innerHTML = RECORD.issues.map((r, i) => { const iso = r.issueDate.slice(0, 10); return `<option value="${i}">${iso} · Vol. ${r.volumeNumber}, No. ${r.issueNumber}${saved.has(iso) ? " · transcript saved" : ""}</option>`; }).join("");
    sel.onchange = () => loadIssue(+sel.value); $("recQ").oninput = () => filterList($("recBody"), $("recQ").value);
    loadIssue(0);
  } catch (e) { $("recBody").textContent = `Couldn't load the Record from the Congress.gov API (${e.message}).`; }
}
async function loadIssue(i) {
  const r = RECORD.issues[i], body = $("recBody"); body.textContent = "Loading articles…";
  const k = r.volumeNumber + "/" + r.issueNumber;
  try {
    if (!RECORD.arts[k]) RECORD.arts[k] = (await api(`daily-congressional-record/${k}/articles?limit=250`)).articles || [];
    const sen = (RECORD.arts[k].find(s => /^Senate/.test(s.name)) || { sectionArticles: [] }).sectionArticles.slice().sort((a, b) => parseInt(a.startPage.slice(1)) - parseInt(b.startPage.slice(1)));
    const iso = r.issueDate.slice(0, 10), tx = savedTranscript(iso);
    body.innerHTML = `<p class="small">${sen.length} Senate articles, pages ${sen[0] ? sen[0].startPage : ""}–${sen.length ? sen[sen.length - 1].endPage : ""}. ${tx ? `Transcript for ${esc(tx.label)} available for matching.` : "No saved transcript for this day, so passages can't be matched."}</p>
    <ul class="list">${sen.map((a, j) => { const txt = (a.text || []).find(x => /Formatted/.test(x.type)), pdf = (a.text || []).find(x => /PDF/.test(x.type));
      return `<li class="entry rec"><div class="row"><span class="calno">${esc(a.startPage)}${a.endPage !== a.startPage ? "–" + esc(a.endPage) : ""}</span><button class="linkbtn" data-rec="${k}|${j}|${iso}">${esc(a.title.replace(/; Congressional Record Vol\..*$/, ""))}</button>${pdf ? `<a class="small" href="${pdf.url}" target="_blank" rel="noopener">PDF</a>` : ""}${txt ? `<a class="small" href="${txt.url}" target="_blank" rel="noopener">Text</a>` : ""}</div><div class="recx" hidden></div></li>`; }).join("")}</ul>`;
    body.querySelectorAll("[data-rec]").forEach(b => b.onclick = () => openArticle(b, sen[+b.dataset.rec.split("|")[1]], iso));
  } catch (e) { body.textContent = `Couldn't load this issue (${e.message}).`; }
}
const words = s => strip(s).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
function shingles(ws, n = 5) { const out = new Set(); for (let i = 0; i + n <= ws.length; i++) out.add(ws.slice(i, i + n).join(" ")); return out; }
async function openArticle(btn, a, iso) {
  const box = btn.closest(".entry").querySelector(".recx"); if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false; box.innerHTML = '<p class="small">Loading the Record text…</p>';
  const src = (a.text || []).find(x => /Formatted/.test(x.type));
  try {
    const html = RECORD.texts[src.url] || (RECORD.texts[src.url] = await (await fetch(src.url)).text());
    const text = new DOMParser().parseFromString(html, "text/html").body.textContent.replace(/\[\[Page S\d+\]\]/g, m => "\n" + m + "\n").replace(/\n{3,}/g, "\n\n").trim();
    const body = text.replace(/^[\s\S]*?\[www\.gpo\.gov\]\s*/, "");
    const tx = savedTranscript(iso); let matches = "";
    if (tx) {
      const sh = shingles(words(body));
      const scored = tx.paras.map((p, i) => { const s = shingles(words(p[2])); let n = 0; s.forEach(x => sh.has(x) && n++); return [i, n]; }).filter(x => x[1] >= 3).sort((x, y) => y[1] - x[1]).slice(0, 4).sort((x, y) => x[0] - y[0]);
      const label = t => tx.start ? fmtClock(tx.start + t * 1000) : fmtElapsed(t);
      matches = scored.length ? `<div class="recm"><b>Matching transcript passages</b>${scored.map(([i, n]) => { const p = tx.paras[i];
        return `<div class="rm"><div class="row"><span class="tag navy">${label(p[0])}</span>${p[1] ? `<span class="small">${esc(smartCase(p[1]))}</span>` : ""}<span class="small">${n} shared phrases</span>${iso === day.iso ? `<button class="jumpbtn" data-jump-para="${i}">↗</button>` : ""}</div><div class="small">${esc(smartCase(p[2]).slice(0, 320))}…</div></div>`; }).join("")}</div>` : `<p class="small">No matching passage in the ${esc(tx.label)} transcript (inserted material is often not spoken on the floor).</p>`;
    }
    box.innerHTML = `${matches}<pre class="rectext">${esc(body.slice(0, 20000))}${body.length > 20000 ? "\n…" : ""}</pre>`;
  } catch (e) { box.innerHTML = `<p class="small">Couldn't load the text (${esc(e.message)}). <a href="${src ? src.url : "#"}" target="_blank" rel="noopener">Open on Congress.gov</a></p>`; }
}

/* ── wiring ── */
function refreshLive(force) {
  if (!F.loadedInitial && !force) return;
  if (["state", "votes", "summary", "watch"].includes(panelTab) && !$("panes").dataset.busy) {
    const sc = $("deskScroll"), top = sc.scrollTop; RENDER[panelTab](); sc.scrollTop = top;
  }
}
setInterval(() => refreshLive(), 15000);
$("alertBtn").onclick = e => { const p = $("alertPanel"); p.hidden = !p.hidden; if (!p.hidden) renderAlertsPanel(); e.stopPropagation(); };
document.addEventListener("click", e => { const p = $("alertPanel"); if (!p.hidden && !e.target.closest("#alertPanel, #alertBtn")) p.hidden = true; });


/* ═══════════════ Mobile viewer ═══════════════ */
const ICON = {
  tx: '<path d="M4 6h16M4 10h16M4 14h11M4 18h8"/>',
  state: '<path d="M3 20h18M5 20v-9M9.5 20v-9M14.5 20v-9M19 20v-9M3 10.5 12 4l9 6.5z"/>',
  votes: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 3 3 5-6"/>',
  log: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'
};
function setupMobile() {
  const nav = $("mtabs"); nav.classList.add("bnav"); document.body.appendChild(nav);
  nav.innerHTML = [["tx", "Transcript"], ["state", "Floor"], ["votes", "Votes"], ["log", "Log"]].map(([k, l]) =>
    `<button role="tab" data-tab="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg><span>${l}</span>${k === "log" ? '<span class="badge" data-badge></span>' : ""}</button>`).join("")
    + `<button data-more aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.more}</svg><span>More</span></button>`;
  const sheet = document.createElement("div"); sheet.className = "sheet"; sheet.id = "sheet"; sheet.hidden = true;
  const groups = ["Live", "Calendars", "Reference"].map(g => `<h4>${g}</h4><div class="sheet-grid">${TABS.filter(t => t[2] === g && !["state", "votes", "log"].includes(t[0])).map(([k, l]) => `<button class="sbtn" data-sheet-tab="${k}">${l}</button>`).join("")}</div>`).join("");
  sheet.innerHTML = `<div class="sheet-back" data-close></div><div class="sheet-card" role="dialog" aria-label="More"><div class="grab"></div>${groups}<h4>Settings</h4><div class="sheet-set" id="sheetSet"></div><p class="small sheet-foot">Senate Floor Live · mobile viewer. Captions are unofficial; the Congressional Record is the official text.</p></div>`;
  document.body.appendChild(sheet);
  const set = $("sheetSet");
  ["notesToggle", "capsToggle"].forEach(id => set.appendChild($(id).closest("label")));
  set.appendChild(document.querySelector(".sizer")); set.appendChild($("saveBtn")); set.appendChild($("key"));
  set.appendChild(document.querySelector(".alertwrap"));
  document.querySelector(".mast").insertBefore($("rc"), $("status"));
  $("videoBtn").innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg><span>Video</span>';
  $("catchBtn").textContent = "Live ↓";
  const open = () => { sheet.hidden = false; document.body.classList.add("sheet-open"); };
  const close = () => { sheet.hidden = true; document.body.classList.remove("sheet-open"); };
  nav.addEventListener("click", e => { hideTip(true); if (e.target.closest("[data-more]")) { sheet.hidden ? open() : close(); } else close(); });
  document.addEventListener("click", e => { if (e.target.closest(".tipx")) hideTip(true); });
  sheet.addEventListener("click", e => {
    const b = e.target.closest("[data-sheet-tab]"); if (b) { close(); openTab(b.dataset.sheetTab); return; }
    if (e.target.closest("[data-close]")) close();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !sheet.hidden) close(); });
  $("banner").addEventListener("click", () => $("banner").classList.toggle("open"));
  // links inside panes that open other tabs should close the sheet and any card
  document.addEventListener("click", e => { if (e.target.closest("[data-open-note],[data-open-bill],[data-open-nom],[data-open-sen],[data-open-rule],[data-prec],[data-jump-para]")) close(); }, true);
  setView("tx");
}
if (MOBILE) setupMobile();
